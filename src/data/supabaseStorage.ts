// Central-database implementation of Storage (Supabase / PostgreSQL).
// Every read and write is a kvk_* database function (supabase/migrations/0001_kvk_central.sql):
// the draw itself (rights check, random pick, stock -1, hash chain) runs on the server in one transaction.
// Kept on this device only: device settings, the PIN-pad lock, and a cache of card images.
import type { OddsResult, OddsRow } from '../engine/odds';
import { DexieStorage } from './dexieStorage';
import {
  DrawBlocked, type BackupFile, type BlockCode, type ChainReport, type DrawFilter, type DrawRequest, type Eligibility,
  type PrizeConfigFile, type Storage,
} from './storage';
import type { AuditLog, Branch, BranchId, Campaign, CardAsset, DeviceConfig, Draw, Prize, Stock } from './types';

/** The part of supabase-js this class uses (lets tests pass a stand-in). */
export interface RpcClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export interface Profile { role: 'branch' | 'hq'; branchId: BranchId | null; label: string | null; serverTime: number }

/** Thrown when the internet is down: the draw is refused, nothing was written. */
export class OfflineError extends Error {
  constructor() { super('ไม่มีอินเทอร์เน็ต ต่อเน็ตแล้วลองใหม่ (ยังไม่ได้บันทึกอะไร)'); }
}

const MESSAGES: Record<string, string> = {
  bad_pin: 'PIN ผู้จัดการไม่ถูกต้อง',
  need_pin: 'กรุณาใส่ PIN ผู้จัดการอีกครั้ง',
  wrong_branch: 'บัญชีของเครื่องนี้ใช้ได้เฉพาะสาขาของตัวเอง',
  no_profile: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา แจ้งผู้ดูแลระบบ',
  reason_required: 'ต้องใส่เหตุผล',
  below_drawn: 'ตั้งจำนวนต่ำกว่าที่แจกไปแล้วไม่ได้',
  prize_used: 'รางวัลนี้เคยถูกสุ่มออกแล้ว ลบไม่ได้ ใช้ "ปิด" แทน',
  draw_mode_locked: 'เปลี่ยนโหมดสุ่มได้เฉพาะตอนแคมเปญยังเป็นร่าง',
  campaign_live: 'ต้องปิดแคมเปญก่อน',
  pins_already_set: 'ตั้ง PIN ไปแล้วจากเครื่องอื่น เปิดแอปใหม่อีกครั้ง',
  asset_too_big: 'รูปใหญ่เกินไป',
  not_allowed: 'ทำรายการนี้ไม่ได้',
  bad_staff: 'ไม่พบพนักงานคนนี้ในระบบ',
  not_found: 'ไม่พบรายการ',
};
const BLOCK_CODES = new Set<string>(['campaign_closed', 'not_started', 'ended', 'dup_bill', 'below_min', 'no_stock', 'ticket_empty']);
const LOCAL_META = new Set(['device', 'pinLock']);

const isNetwork = (m: string) => /fetch|network|load failed|timed? ?out|ECONN|offline/i.test(m);

export class SupabaseStorage implements Storage {
  readonly backend = 'central' as const;
  profile: Profile | null = null;
  private managerPin = '';
  private cards = new Map<string, CardAsset>();
  /** Shared settings (card back, background photo) rarely change: read once per app start. */
  private meta = new Map<string, unknown>();

  constructor(private client: RpcClient, readonly local: DexieStorage = new DexieStorage(), private onSignOut?: () => Promise<void>) {}

  // ---------- plumbing ----------
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError();
    let res;
    try { res = await this.client.rpc(fn, args); }
    catch (e) { if (isNetwork(String((e as Error)?.message ?? e))) throw new OfflineError(); throw e; }
    if (res.error) {
      const m = res.error.message || '';
      const code = /KVK:(\w+)/.exec(m)?.[1];
      if (code && BLOCK_CODES.has(code)) throw new DrawBlocked(code as BlockCode);
      if (code) throw new Error(MESSAGES[code] ?? code);
      if (isNetwork(m)) throw new OfflineError();
      if (/JWT|refresh token|not authenticated/i.test(m)) throw new Error('หมดเวลาเข้าสู่ระบบ ปิดแอปแล้วเปิดใหม่ หรือเข้าสู่ระบบอีกครั้ง');
      if (/Could not find the function/i.test(m)) throw new Error('ฐานข้อมูลกลางยังไม่ได้อัปเดต: รันไฟล์ SQL ใหม่ใน supabase/migrations (ดูคู่มือตั้งค่า)');
      throw new Error(m);
    }
    return res.data as T;
  }
  private pin() {
    if (!this.managerPin) throw new Error(MESSAGES.need_pin);
    return this.managerPin;
  }
  /** The manager PIN typed on this device, kept in memory only, sent with manager actions. */
  setManagerPin(pin: string) { this.managerPin = pin; }

  // ---------- boot / device ----------
  async init() {
    await this.local.init();
    this.profile = await this.rpc<Profile>('kvk_whoami');
    const dev = await this.local.getDevice();
    // a branch account decides the branch; head office (main admin) may draw for any branch
    if (this.profile.role === 'branch' && this.profile.branchId && (dev.branchId !== this.profile.branchId || dev.mode !== 'branch')) {
      await this.local.setDevice({ branchId: this.profile.branchId, mode: 'branch' });
    } else if (this.profile.role === 'hq' && dev.mode !== 'branch') {
      await this.local.setDevice({ mode: 'branch' }); // head office: main admin, draws for any branch
    }
  }
  getDevice() { return this.local.getDevice(); }
  async setDevice(patch: Partial<DeviceConfig>, actor?: string) {
    const p = { ...patch };
    if (this.profile?.role === 'branch') { delete p.branchId; if (p.mode === 'demo') delete p.mode; }
    const next = await this.local.setDevice(p);
    const keys = Object.keys(p).filter((k) => k !== 'lastBackupAt' && k !== 'soundOn');
    if (actor && keys.length) await this.audit(actor, 'device.update', 'device', null, Object.fromEntries(keys.map((k) => [k, (next as unknown as Record<string, unknown>)[k]])));
    return next;
  }

  // ---------- campaign / prizes / stock ----------
  getCampaign() { return this.rpc<Campaign>('kvk_get_campaign'); }
  async updateCampaign(patch: Partial<Campaign>, _actor: string, reason = ''): Promise<Campaign> {
    const cur = await this.getCampaign();
    if (!cur.adminPinHash && patch.adminPinHash) {
      // first device to finish setup sets the PINs for everyone
      await this.rpc('kvk_init_pins', { p_admin_hash: patch.adminPinHash, p_staff: patch.staffPins ?? [] });
      const rest = { ...patch };
      delete rest.adminPinHash; delete rest.staffPins;
      return Object.keys(rest).length ? this.updateCampaign(rest, _actor, reason) : this.getCampaign();
    }
    return this.rpc<Campaign>('kvk_update_campaign', { p_pin: this.pin(), p_patch: patch, p_reason: reason });
  }
  listBranches() { return this.rpc<Branch[]>('kvk_list_branches'); }
  listPrizes() { return this.rpc<Prize[]>('kvk_list_prizes'); }
  async savePrize(p: Prize, _actor: string, reason = '') { await this.rpc('kvk_save_prize', { p_pin: this.pin(), p_prize: p, p_reason: reason }); }
  async deletePrize(id: string) { await this.rpc('kvk_delete_prize', { p_pin: this.pin(), p_id: id }); }
  listStock(branchId?: BranchId) { return this.rpc<Stock[]>('kvk_list_stock', { p_branch: branchId ?? null }); }
  async setStockInitial(prizeId: string, branchId: BranchId, initial: number, _actor: string, reason = '') {
    await this.rpc('kvk_set_stock_initial', { p_pin: this.pin(), p_prize: prizeId, p_branch: branchId, p_initial: initial, p_reason: reason });
  }

  // ---------- drawing ----------
  async odds(branchId: BranchId): Promise<OddsResult> {
    const r = await this.rpc<OddsResult & { rows: (OddsRow & { lockReason: OddsRow['lockReason'] | null })[] }>('kvk_odds', { p_branch: branchId });
    return { ...r, rows: r.rows.map((x) => ({ ...x, lockReason: x.lockReason ?? undefined })) };
  }
  checkEligibility(branchId: BranchId, billNo: string, amount: number) {
    return this.rpc<Eligibility>('kvk_check_eligibility', { p_branch: branchId, p_bill: billNo, p_amount: amount });
  }
  async performDraw(req: DrawRequest): Promise<Draw> {
    const device = await this.local.getDevice();
    if (device.mode === 'demo') throw new DrawBlocked('demo');
    try {
      return await this.rpc<Draw>('kvk_perform_draw', { p_req: { ...req, deviceId: device.deviceId } });
    } catch (e) {
      if (e instanceof DrawBlocked && (e.code === 'dup_bill' || e.code === 'below_min')) {
        const el = await this.checkEligibility(req.branchId, req.billNo, req.billAmount).catch(() => null);
        if (el) throw new DrawBlocked(e.code, { history: el.history, shortBy: el.shortBy });
      }
      throw e;
    }
  }
  async pendingReveals() { return this.rpc<Draw[]>('kvk_pending', { p_device: (await this.local.getDevice()).deviceId }); }
  async pendingReveal() { return (await this.pendingReveals())[0]; }
  async markRevealed(id: number) { await this.rpc('kvk_mark_revealed', { p_id: id }); }
  async markRedeemed(id: number, actor: string) { await this.rpc('kvk_mark_redeemed', { p_id: id, p_actor: actor }); }
  async voidDraw(id: number, reason: string, restoreStock: boolean) {
    if (!reason.trim()) throw new Error('ต้องใส่เหตุผล');
    await this.rpc('kvk_void_draw', { p_pin: this.pin(), p_id: id, p_reason: reason, p_restore: restoreStock });
  }
  async getDraw(id: number) { return (await this.rpc<Draw | null>('kvk_get_draw', { p_id: id })) ?? undefined; }
  listDraws(f: DrawFilter = {}) { return this.rpc<Draw[]>('kvk_list_draws', { p_filter: f }); }
  listAudit() { return this.rpc<AuditLog[]>('kvk_list_audit'); }
  async audit(actor: string, action: string, target: string, before: unknown, after: unknown, reason = '') {
    await this.rpc('kvk_audit', { p_actor: actor, p_action: action, p_target: target, p_before: before ?? null, p_after: after ?? null, p_reason: reason });
  }
  verifyChains() { return this.rpc<ChainReport>('kvk_verify'); }
  lastDrawAt() { return this.rpc<number>('kvk_last_draw_at'); }

  // ---------- shared settings and pictures ----------
  async getMeta<T>(key: string) {
    if (LOCAL_META.has(key)) return this.local.getMeta<T>(key);
    if (this.meta.has(key)) return this.meta.get(key) as T | undefined;
    const v = ((await this.rpc<T | null>('kvk_get_meta', { p_key: key })) ?? undefined) as T | undefined;
    this.meta.set(key, v);
    return v;
  }
  async setMeta(key: string, value: unknown) {
    if (LOCAL_META.has(key)) return this.local.setMeta(key, value);
    await this.rpc('kvk_set_meta', { p_pin: this.pin(), p_key: key, p_value: value ?? null });
    this.meta.set(key, value ?? undefined);
  }
  async putCard(blob: Blob, width: number, height: number, fixedId?: string) {
    const id = fixedId ?? 'card_' + Math.random().toString(16).slice(2) + Date.now().toString(16);
    this.cards.delete(fixedId ?? '');
    await this.rpc('kvk_put_asset', { p_pin: this.pin(), p_id: id, p_mime: blob.type || 'image/webp', p_data: await blobToBase64(blob), p_w: width, p_h: height });
    const asset = { id, blob, width, height, createdAt: Date.now() };
    this.cards.set(id, asset);
    await this.local.putCard(blob, width, height, id).catch(() => undefined);
    return id;
  }
  /** Server first (pictures can change from another device), then this device's copy when offline. */
  async getCard(id: string): Promise<CardAsset | undefined> {
    const hit = this.cards.get(id);
    if (hit) return hit;
    try {
      const a = await this.rpc<{ id: string; mime: string; data: string; width: number; height: number; createdAt: number } | null>('kvk_get_asset', { p_id: id });
      if (!a) return undefined;
      const asset = { id, blob: base64ToBlob(a.data, a.mime), width: a.width, height: a.height, createdAt: a.createdAt };
      this.cards.set(id, asset);
      await this.local.putCard(asset.blob, asset.width, asset.height, id).catch(() => undefined);
      return asset;
    } catch (e) {
      if (e instanceof OfflineError) return this.local.getCard(id);
      throw e;
    }
  }

  // ---------- backup / config files ----------
  async exportBackup(): Promise<BackupFile> {
    type Asset = { id: string; mime: string; width: number; height: number; createdAt: number; data: string };
    const t = await this.rpc<Record<string, unknown[]>>('kvk_export', { p_pin: this.pin() });
    const device = await this.local.getDevice();
    const assets = (t.asset ?? []) as Asset[];
    return {
      format: 'kvk-soi-dao-backup', version: 1, exportedAt: Date.now(), deviceId: device.deviceId,
      tables: {
        campaign: t.campaign, branch: t.branch, prize: t.prize, stock: t.stock, draw: t.draw, audit_log: t.audit_log,
        meta: [{ key: 'device', value: device }],
        card_asset: assets.map((a) => ({ id: a.id, width: a.width, height: a.height, createdAt: a.createdAt, dataUrl: `data:${a.mime};base64,${a.data}` })),
      },
    };
  }
  async importBackup(): Promise<void> {
    throw new Error('โหมดฐานข้อมูลกลาง: ข้อมูลอยู่บนเซิร์ฟเวอร์แล้ว นำไฟล์สำรองกลับเข้าจากเครื่องไม่ได้ (ติดต่อผู้ดูแลระบบ)');
  }
  async exportPrizeConfig(): Promise<PrizeConfigFile> {
    const { status: _s, rounds: _r, ...campaign } = await this.getCampaign();
    const prizes = await this.listPrizes();
    const ids = new Set([...prizes.map((p) => p.cardImageId).filter(Boolean) as string[], 'card_back']);
    const cards: PrizeConfigFile['cards'] = [];
    for (const id of ids) {
      const c = await this.getCard(id);
      if (c) cards.push({ id, width: c.width, height: c.height, createdAt: c.createdAt, dataUrl: `data:${c.blob.type};base64,${await blobToBase64(c.blob)}` });
    }
    return {
      format: 'kvk-soi-dao-prizes', version: 1, exportedAt: Date.now(), campaign, prizes,
      stock: (await this.listStock()).map((s) => ({ prizeId: s.prizeId, branchId: s.branchId, initial: s.initial })), cards,
    };
  }
  async importPrizeConfig(f: PrizeConfigFile, actor: string) {
    if (f?.format !== 'kvk-soi-dao-prizes') throw new Error('ไฟล์นี้ไม่ใช่ไฟล์ตั้งค่ารางวัล');
    const c = await this.getCampaign();
    if (c.status !== 'draft') throw new Error('นำเข้าไฟล์ตั้งค่าได้เฉพาะตอนแคมเปญเป็นร่าง');
    if ((await this.listDraws({})).length) throw new Error('มีบันทึกการสุ่มในรอบปัจจุบัน ให้รีเซ็ตแคมเปญก่อนนำเข้า');
    for (const card of f.cards) {
      const blob = await (await fetch(card.dataUrl)).blob();
      await this.putCard(blob, card.width, card.height, card.id);
    }
    // PINs stay as they are on the server (changing them here would lock this device out mid-import)
    const { adminPinHash: _a, staffPins: _p, ...campaign } = f.campaign;
    await this.updateCampaign(campaign, actor, 'นำเข้าไฟล์ตั้งค่า');
    const keep = new Set(f.prizes.map((p) => p.id));
    for (const p of await this.listPrizes()) if (!keep.has(p.id)) await this.deletePrize(p.id);
    for (const p of f.prizes) await this.savePrize(p, actor, 'นำเข้าไฟล์ตั้งค่า');
    for (const s of f.stock) await this.setStockInitial(s.prizeId, s.branchId, s.initial, actor, 'นำเข้าไฟล์ตั้งค่า');
    await this.audit(actor, 'config.import', 'prizes', null, { prizes: f.prizes.length, exportedAt: f.exportedAt });
  }

  // ---------- resets ----------
  async resetBranch(branchId: BranchId) { await this.rpc('kvk_reset_branch', { p_pin: this.pin(), p_branch: branchId }); }
  async resetCampaign() { await this.rpc('kvk_reset_campaign', { p_pin: this.pin() }); }
  async resetAll(_actor?: string) { await this.rpc('kvk_reset_all', { p_pin: this.pin() }); }
  /** Signs this device out and clears it. The data stays on the server. */
  async wipeDevice() {
    await this.onSignOut?.();
    await this.local.wipeDevice();
  }
}

async function blobToBase64(b: Blob) {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ToBlob(data: string, mime: string) {
  const s = atob(data);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
