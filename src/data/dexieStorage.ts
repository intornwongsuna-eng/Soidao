import Dexie, { type Table } from 'dexie';
import seed from './seed.json';
import { sha256, canonical, GENESIS } from '../lib/sha256';
import { secureRandom } from '../lib/random';
import { computeOdds, pick, type OddsResult } from '../engine/odds';
import { DEFAULT_STARS, drawCore, evenPhases, isCountable, localDayKey, normBill, prizeCode, rightsForAmount } from './rules';
import type { AuditLog, Branch, BranchId, Campaign, CardAsset, DeviceConfig, Draw, Meta, Prize, Stock } from './types';
import {
  DrawBlocked, type BackupFile, type ChainReport, type DrawFilter, type DrawRequest, type Eligibility,
  type PrizeConfigFile, type Storage,
} from './storage';

const DB_NAME = 'kvk-soi-dao';
export const CAMPAIGN_ID = 'xmas-2569';
const END_2569 = new Date('2026-12-31T23:59:59+07:00').getTime();
const BRANCH_IDS: BranchId[] = ['b1', 'b3', 'siam', 'bangna'];

class DB extends Dexie {
  campaign!: Table<Campaign, string>;
  branch!: Table<Branch, string>;
  prize!: Table<Prize, string>;
  stock!: Table<Stock, [string, string]>;
  draw!: Table<Draw, number>;
  card_asset!: Table<CardAsset, string>;
  audit_log!: Table<AuditLog, number>;
  meta!: Table<Meta, string>;
  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      campaign: 'id',
      branch: 'id',
      prize: 'id',
      stock: '[prizeId+branchId], branchId, prizeId',
      draw: 'id, branchId, billNorm, status, createdAt, prizeCode',
      card_asset: 'id',
      audit_log: 'id, at, action',
      meta: 'key',
    });
  }
}

const uid = () => {
  const u = new Uint8Array(8);
  crypto.getRandomValues(u);
  return Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
};

function defaultCampaign(now: number): Campaign {
  return {
    id: CAMPAIGN_ID,
    name: 'KVK สอยดาวคริสต์มาส 2569',
    startAt: now,
    endAt: END_2569,
    minSpend: 15000,
    maxDrawsPerBill: 1,
    drawMode: 'stock',
    pacing: { enabled: true, phases: evenPhases(now, END_2569, 4), dailyCapGold: 3 },
    visibleStars: DEFAULT_STARS,
    permitNo: '',
    adApprovalNo: '',
    termsText: '',
    status: 'draft',
    adminPinHash: '',
    staffPins: [],
    showOdds: true,
    showRates: false,
    rounds: { b1: 1, b3: 1, siam: 1, bangna: 1 },
  };
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlToBlob = async (u: string) => (await fetch(u)).blob();

export class DexieStorage implements Storage {
  db = new DB();

  private initP: Promise<void> | null = null;
  /** Idempotent: concurrent callers share one run, and the "already seeded?" check sits inside the write transaction. */
  init() { return (this.initP ??= this.doInit()); }
  private async doInit() {
    await this.db.open();
    const now = Date.now();
    await this.db.transaction('rw', [this.db.campaign, this.db.branch, this.db.prize, this.db.stock, this.db.meta, this.db.audit_log], async () => {
      const existing = await this.db.campaign.get(CAMPAIGN_ID);
      if (existing) {
        // one-time move to the current rules (runs once per device; later changes in the back office stay)
        if (!(await this.db.meta.get('rules-v3'))) {
          const next = { ...existing, maxDrawsPerBill: 1, showRates: false, visibleStars: existing.visibleStars === 36 ? DEFAULT_STARS : existing.visibleStars };
          await this.db.campaign.put(next);
          for (const sp of seed.prizes as { id: string; condition?: string }[]) {
            const p = await this.db.prize.get(sp.id);
            if (sp.condition && p && /^ใช้กับบิลถัดไปที่มียอดซื้อ/.test(p.conditionText)) await this.db.prize.put({ ...p, conditionText: sp.condition });
          }
          await this.db.meta.put({ key: 'rules-v3', value: Date.now() });
          await this.appendAudit('system', 'campaign.migrate', CAMPAIGN_ID, { maxDrawsPerBill: existing.maxDrawsPerBill, showRates: existing.showRates ?? true },
            { maxDrawsPerBill: 1, showRates: false }, 'กติกาใหม่: 1 บิล 1 สิทธิ์ และซ่อนเปอร์เซ็นต์โอกาส');
        }
        return;
      }
      await this.db.campaign.put(defaultCampaign(now));
      await this.db.branch.bulkPut(seed.branches as Branch[]);
      await this.db.prize.bulkPut(seed.prizes.map((p, i): Prize => ({
        id: p.id, name: p.name, tier: p.tier as Prize['tier'], valueTHB: 0,
        conditionText: (p as { condition?: string }).condition ?? '', validUntil: '2027-01-31',
        weight: p.tier === 'gold' ? 0.5 : 1, percent: 0, cardImageId: null, active: true, order: i + 1,
      })));
      const stock: Stock[] = [];
      for (const p of seed.prizes) for (const b of BRANCH_IDS) {
        const n = (p.stock as Record<string, number>)[b] ?? 0;
        stock.push({ prizeId: p.id, branchId: b, initial: n, remaining: n });
      }
      await this.db.stock.bulkPut(stock);
      const device: DeviceConfig = { deviceId: uid(), mode: 'branch', branchId: 'b3', source: 'web', soundOn: true, lastBackupAt: null, setupDone: false };
      await this.db.meta.put({ key: 'device', value: device });
      await this.db.meta.put({ key: 'rules-v3', value: now });
      await this.appendAudit('system', 'seed', 'all', null, { prizes: seed.prizes.length }, 'ข้อมูลตั้งต้น');
    });
  }

  // ---------- audit (append-only, hash chained) ----------
  private async appendAudit(actor: string, action: string, target: string, before: unknown, after: unknown, reason = '') {
    const last = await this.db.audit_log.orderBy('id').last();
    const row: Omit<AuditLog, 'hash'> = {
      id: (last?.id ?? 0) + 1, at: Date.now(), actor, action, target,
      before: before ?? null, after: after ?? null, reason, prevHash: last?.hash ?? GENESIS,
    };
    const hash = sha256(row.prevHash + canonical(row));
    await this.db.audit_log.add({ ...row, hash });
  }
  async audit(actor: string, action: string, target: string, before: unknown, after: unknown, reason = '') {
    await this.db.transaction('rw', this.db.audit_log, () => this.appendAudit(actor, action, target, before, after, reason));
  }
  listAudit() { return this.db.audit_log.orderBy('id').reverse().toArray(); }

  // ---------- device / campaign ----------
  async getDevice() { return (await this.db.meta.get('device'))!.value as DeviceConfig; }
  async setDevice(patch: Partial<DeviceConfig>, actor?: string) {
    return this.db.transaction('rw', [this.db.meta, this.db.audit_log], async () => {
      const cur = (await this.db.meta.get('device'))!.value as DeviceConfig;
      const next = { ...cur, ...patch };
      await this.db.meta.put({ key: 'device', value: next });
      const keys = Object.keys(patch).filter((k) => k !== 'lastBackupAt' && k !== 'soundOn');
      if (actor && keys.length) await this.appendAudit(actor, 'device.update', 'device', pickKeys(cur, keys), pickKeys(next, keys));
      return next;
    });
  }
  async getCampaign() { return (await this.db.campaign.get(CAMPAIGN_ID))!; }
  async updateCampaign(patch: Partial<Campaign>, actor: string, reason = '') {
    return this.db.transaction('rw', [this.db.campaign, this.db.audit_log], async () => {
      const cur = (await this.db.campaign.get(CAMPAIGN_ID))!;
      if (patch.drawMode && patch.drawMode !== cur.drawMode && cur.status !== 'draft') throw new Error('เปลี่ยนโหมดสุ่มได้เฉพาะตอนแคมเปญยังเป็นร่าง');
      const next = { ...cur, ...patch };
      await this.db.campaign.put(next);
      const keys = Object.keys(patch);
      const mask = (o: Campaign) => {
        const x = pickKeys(o, keys) as Record<string, unknown>;
        if ('adminPinHash' in x) x.adminPinHash = '(changed)';
        if ('staffPins' in x) x.staffPins = (o.staffPins || []).map((s) => s.id + ':' + s.name);
        return x;
      };
      await this.appendAudit(actor, 'campaign.update', CAMPAIGN_ID, mask(cur), mask(next), reason);
      return next;
    });
  }

  // ---------- prizes / stock ----------
  async listBranches() { return (await this.db.branch.toArray()).sort((a, b) => a.order - b.order); }
  async listPrizes() { return (await this.db.prize.toArray()).sort((a, b) => a.order - b.order); }
  async savePrize(p: Prize, actor: string, reason = '') {
    await this.db.transaction('rw', [this.db.prize, this.db.stock, this.db.campaign, this.db.audit_log], async () => {
      const cur = await this.db.prize.get(p.id);
      const c = (await this.db.campaign.get(CAMPAIGN_ID))!;
      if (c.status !== 'draft' && !reason.trim()) throw new Error('แคมเปญเปิดใช้งานแล้ว ต้องใส่เหตุผล');
      await this.db.prize.put(p);
      if (!cur) for (const b of BRANCH_IDS) await this.db.stock.put({ prizeId: p.id, branchId: b, initial: 0, remaining: 0 });
      await this.appendAudit(actor, cur ? 'prize.update' : 'prize.create', p.id, cur ?? null, p, reason);
    });
  }
  async deletePrize(id: string, actor: string) {
    await this.db.transaction('rw', [this.db.prize, this.db.stock, this.db.draw, this.db.audit_log], async () => {
      const used = await this.db.draw.filter((d) => d.prizeId === id).count();
      if (used > 0) throw new Error('รางวัลนี้เคยถูกสุ่มออกแล้ว ลบไม่ได้ ใช้ "ปิด" แทน');
      const cur = await this.db.prize.get(id);
      await this.db.prize.delete(id);
      await this.db.stock.where('prizeId').equals(id).delete();
      await this.appendAudit(actor, 'prize.delete', id, cur, null);
    });
  }
  listStock(branchId?: BranchId) {
    return branchId ? this.db.stock.where('branchId').equals(branchId).toArray() : this.db.stock.toArray();
  }
  async setStockInitial(prizeId: string, branchId: BranchId, initial: number, actor: string, reason = '') {
    await this.db.transaction('rw', [this.db.stock, this.db.campaign, this.db.audit_log], async () => {
      const c = (await this.db.campaign.get(CAMPAIGN_ID))!;
      if (c.status !== 'draft' && !reason.trim()) throw new Error('แคมเปญเปิดใช้งานแล้ว การแก้สต็อกต้องใส่เหตุผล');
      const s = (await this.db.stock.get([prizeId, branchId])) ?? { prizeId, branchId, initial: 0, remaining: 0 };
      const drawn = s.initial - s.remaining;
      if (!Number.isInteger(initial) || initial < drawn) throw new Error(`ตั้งต่ำกว่าจำนวนที่แจกไปแล้ว (${drawn}) ไม่ได้`);
      const next = { ...s, initial, remaining: initial - drawn };
      await this.db.stock.put(next);
      await this.appendAudit(actor, 'stock.set', `${prizeId}@${branchId}`, s, next, reason);
    });
  }

  // ---------- drawing ----------
  private async oddsInTx(branchId: BranchId, c: Campaign, now: number): Promise<OddsResult> {
    const [prizes, stock, todays] = await Promise.all([
      this.db.prize.toArray(),
      this.db.stock.where('branchId').equals(branchId).toArray(),
      this.db.draw.where('createdAt').aboveOrEqual(startOfDay(now)).toArray(),
    ]);
    const goldDrawnToday = todays.filter((d) => d.branchId === branchId && d.round === c.rounds[branchId] && d.source === 'web' && d.tierAtDraw === 'gold' && isCountable(d)).length;
    const byId = new Map(prizes.map((p) => [p.id, p]));
    const input = stock
      .filter((s) => byId.has(s.prizeId))
      .map((s) => { const p = byId.get(s.prizeId)!; return { prizeId: p.id, tier: p.tier, initial: s.initial, remaining: s.remaining, weight: p.weight, percent: p.percent, active: p.active, order: p.order }; })
      .sort((a, b) => a.order - b.order);
    return computeOdds(input, c, { now, goldDrawnToday });
  }
  async odds(branchId: BranchId, now = Date.now()) {
    return this.db.transaction('r', [this.db.prize, this.db.stock, this.db.draw, this.db.campaign], async () =>
      this.oddsInTx(branchId, (await this.db.campaign.get(CAMPAIGN_ID))!, now));
  }

  async lastDrawAt() { return (await this.db.draw.orderBy('id').last())?.createdAt ?? 0; }

  private async eligibilityInTx(c: Campaign, branchId: BranchId, billNo: string, amount: number, now: number): Promise<Eligibility> {
    const rights = rightsForAmount(c, amount);
    const bn = normBill(billNo);
    const history = bn ? (await this.db.draw.where('billNorm').equals(bn).toArray()).filter((d) => d.round === c.rounds[d.branchId]) : [];
    const used = history.filter(isCountable).length;
    const base = { rights, used, history, shortBy: Math.max(0, c.minSpend - (amount || 0)) };
    if (c.status === 'closed') return { ...base, ok: false, code: 'campaign_closed' };
    if (c.status === 'live' && now < c.startAt) return { ...base, ok: false, code: 'not_started' };
    if (now > c.endAt && c.status === 'live') return { ...base, ok: false, code: 'ended' };
    if (now < (await this.lastDrawAt()) - 60_000) return { ...base, ok: false, code: 'clock' };
    if (rights === 0) return { ...base, ok: false, code: 'below_min' };
    if (used >= rights) return { ...base, ok: false, code: 'dup_bill' };
    const st = await this.db.stock.where('branchId').equals(branchId).toArray();
    const prizes = new Map((await this.db.prize.toArray()).map((p) => [p.id, p]));
    if (!st.some((s) => s.remaining > 0 && prizes.get(s.prizeId)?.active)) return { ...base, ok: false, code: 'no_stock' };
    return { ...base, ok: true };
  }
  async checkEligibility(branchId: BranchId, billNo: string, amount: number) {
    return this.db.transaction('r', [this.db.campaign, this.db.draw, this.db.stock, this.db.prize], async () =>
      this.eligibilityInTx((await this.db.campaign.get(CAMPAIGN_ID))!, branchId, billNo, amount, Date.now()));
  }

  /** One transaction: read stock -> random pick -> decrement -> write draw(committed). Runs before any animation. */
  async performDraw(req: DrawRequest): Promise<Draw> {
    const t = this.db;
    return t.transaction('rw', [t.campaign, t.prize, t.stock, t.draw, t.audit_log, t.branch, t.meta], async () => {
      const now = Date.now();
      const c = (await t.campaign.get(CAMPAIGN_ID))!;
      const device = (await t.meta.get('device'))!.value as DeviceConfig;
      if (device.mode === 'demo') throw new DrawBlocked('demo');
      const el = await this.eligibilityInTx(c, req.branchId, req.billNo, req.billAmount, now);
      if (!el.ok) throw new DrawBlocked(el.code!, { history: el.history, shortBy: el.shortBy });

      let prizeId: string, probability: number, rnd: number | null = null;
      if (req.source === 'ticket') {
        const s = await t.stock.get([req.ticketPrizeId!, req.branchId]);
        const p = await t.prize.get(req.ticketPrizeId!);
        if (!s || !p || s.remaining <= 0 || !p.active) throw new DrawBlocked('ticket_empty');
        prizeId = p.id;
        probability = 1;
      } else {
        const odds = await this.oddsInTx(req.branchId, c, now);
        rnd = secureRandom();
        const hit = pick(odds.rows, rnd);
        if (!hit) throw new DrawBlocked('no_stock');
        prizeId = hit.prizeId;
        probability = hit.p;
        if (odds.autoUnlocked) {
          await this.appendAudit('system', 'pacing.autoUnlock', req.branchId, { phaseIndex: odds.phaseIndex, share: odds.share },
            { remaining: odds.totalRemaining }, 'เหลือแต่รางวัลที่ถูกล็อก ระบบปลดล็อกอัตโนมัติ');
        }
      }
      const prize = (await t.prize.get(prizeId))!;
      const s = (await t.stock.get([prizeId, req.branchId]))!;
      if (s.remaining <= 0) throw new DrawBlocked('no_stock');
      await t.stock.put({ ...s, remaining: s.remaining - 1 });

      const branch = (await t.branch.get(req.branchId))!;
      const last = await t.draw.orderBy('id').last();
      const seq = (await t.draw.where('branchId').equals(req.branchId).count()) + 1;
      const row: Draw = {
        id: (last?.id ?? 0) + 1,
        campaignId: c.id, branchId: req.branchId, round: c.rounds[req.branchId],
        billNo: req.billNo.trim(), billNorm: normBill(req.billNo), billAmount: req.billAmount,
        customerName: req.customerName.trim(), phoneLast4: req.phoneLast4, staffId: req.staffId,
        prizeId, prizeName: prize.name, prizeCode: prizeCode(branch.code, now, seq), tierAtDraw: prize.tier, valueAtDraw: prize.valueTHB,
        probabilityAtDraw: probability, randomValue: rnd, source: req.source, ticketNo: req.ticketNo ?? '', starSlot: req.starSlot,
        status: 'committed', createdAt: now, revealedAt: null, redeemedAt: null, voidReason: null,
        deviceId: device.deviceId, prevHash: last?.hash ?? GENESIS, hash: '',
      };
      row.hash = sha256(row.prevHash + canonical(drawCore(row)));
      await t.draw.add(row);
      return row;
    });
  }

  async pendingReveal() {
    return (await this.db.draw.where('status').equals('committed').sortBy('id'))[0];
  }
  async pendingReveals() {
    const all = await this.db.draw.where('status').equals('committed').sortBy('id');
    if (!all.length) return [];
    return all.filter((d) => d.billNorm === all[0].billNorm && d.branchId === all[0].branchId);
  }
  getDraw(id: number) { return this.db.draw.get(id); }

  private async setStatus(id: number, patch: Partial<Draw>, actor: string, reason = '') {
    await this.db.transaction('rw', [this.db.draw, this.db.audit_log, this.db.stock], async () => {
      const d = await this.db.draw.get(id);
      if (!d) throw new Error('ไม่พบรายการ');
      await this.db.draw.update(id, patch);
      await this.appendAudit(actor, 'draw.status', `draw:${id}`, { status: d.status }, { status: patch.status }, reason);
    });
  }
  async markRevealed(id: number) {
    const d = await this.db.draw.get(id);
    if (d?.status === 'committed') await this.setStatus(id, { status: 'revealed', revealedAt: Date.now() }, 'customer');
  }
  async markRedeemed(id: number, actor: string) {
    const d = await this.db.draw.get(id);
    if (!d || d.status === 'void' || d.status === 'redeemed') return;
    await this.setStatus(id, { status: 'redeemed', redeemedAt: Date.now(), revealedAt: d.revealedAt ?? Date.now() }, actor);
  }
  async voidDraw(id: number, reason: string, restoreStock: boolean, actor: string) {
    if (!reason.trim()) throw new Error('ต้องใส่เหตุผล');
    await this.db.transaction('rw', [this.db.draw, this.db.audit_log, this.db.stock], async () => {
      const d = await this.db.draw.get(id);
      if (!d || d.status === 'void') return;
      await this.setStatus(id, { status: 'void', voidReason: reason }, actor, reason);
      if (restoreStock) {
        const s = await this.db.stock.get([d.prizeId, d.branchId]);
        if (s && s.remaining < s.initial) {
          await this.db.stock.put({ ...s, remaining: s.remaining + 1 });
          await this.appendAudit(actor, 'stock.restore', `${d.prizeId}@${d.branchId}`, s, { ...s, remaining: s.remaining + 1 }, `คืนสต็อกจากโมฆะ draw:${id}`);
        }
      }
    });
  }

  async listDraws(f: DrawFilter = {}) {
    const c = await this.getCampaign();
    const q = (f.q ?? '').trim().toUpperCase();
    return (await this.db.draw.orderBy('id').reverse().toArray()).filter((d) =>
      (!f.branchId || d.branchId === f.branchId) &&
      (f.allRounds || d.round === c.rounds[d.branchId]) &&
      (!f.day || localDayKey(d.createdAt) === f.day) &&
      (!f.tier || d.tierAtDraw === f.tier) &&
      (!f.status || d.status === f.status) &&
      (!q || d.billNorm.includes(normBill(q)) || d.customerName.toUpperCase().includes(q) || d.prizeCode.includes(q)));
  }

  async verifyChains(): Promise<ChainReport> {
    const draws = await this.db.draw.orderBy('id').toArray();
    const audits = await this.db.audit_log.orderBy('id').toArray();
    const drawBreaks: number[] = [], auditBreaks: number[] = [], statusMismatch: number[] = [];
    let prev = GENESIS;
    for (const d of draws) {
      if (d.prevHash !== prev || sha256(d.prevHash + canonical(drawCore(d))) !== d.hash) drawBreaks.push(d.id);
      prev = d.hash;
    }
    prev = GENESIS;
    const lastStatus = new Map<number, string>();
    for (const a of audits) {
      const { hash, ...row } = a;
      if (a.prevHash !== prev || sha256(a.prevHash + canonical(row)) !== hash) auditBreaks.push(a.id);
      prev = hash;
      if (a.action === 'draw.status') lastStatus.set(Number(a.target.split(':')[1]), (a.after as { status: string }).status);
    }
    for (const d of draws) if ((lastStatus.get(d.id) ?? 'committed') !== d.status) statusMismatch.push(d.id);
    return { ok: !drawBreaks.length && !auditBreaks.length && !statusMismatch.length, draws: draws.length, audits: audits.length, drawBreaks, auditBreaks, statusMismatch, checkedAt: Date.now() };
  }

  // ---------- card images ----------
  async getMeta<T>(key: string) { return (await this.db.meta.get(key))?.value as T | undefined; }
  async setMeta(key: string, value: unknown) { await this.db.meta.put({ key, value }); }
  async putCard(blob: Blob, width: number, height: number, fixedId?: string) {
    const id = fixedId ?? 'card_' + uid();
    await this.db.card_asset.put({ id, blob, width, height, createdAt: Date.now() });
    return id;
  }
  getCard(id: string) { return this.db.card_asset.get(id); }

  // ---------- backup / restore ----------
  async exportBackup(): Promise<BackupFile> {
    const d = this.db;
    const cards = await d.card_asset.toArray();
    const device = await this.getDevice();
    return {
      format: 'kvk-soi-dao-backup', version: 1, exportedAt: Date.now(), deviceId: device.deviceId,
      tables: {
        campaign: await d.campaign.toArray(), branch: await d.branch.toArray(), prize: await d.prize.toArray(),
        stock: await d.stock.toArray(), draw: await d.draw.toArray(), audit_log: await d.audit_log.toArray(), meta: await d.meta.toArray(),
        card_asset: await Promise.all(cards.map(async (c) => ({ id: c.id, width: c.width, height: c.height, createdAt: c.createdAt, dataUrl: await blobToDataUrl(c.blob) }))),
      },
    };
  }
  async importBackup(f: BackupFile, actor: string) {
    if (f?.format !== 'kvk-soi-dao-backup') throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรองของระบบสอยดาว');
    const cards = await Promise.all((f.tables.card_asset as { id: string; width: number; height: number; createdAt: number; dataUrl: string }[])
      .map(async (c) => ({ id: c.id, width: c.width, height: c.height, createdAt: c.createdAt, blob: await dataUrlToBlob(c.dataUrl) })));
    const d = this.db;
    await d.transaction('rw', [d.campaign, d.branch, d.prize, d.stock, d.draw, d.audit_log, d.meta, d.card_asset], async () => {
      for (const tb of [d.campaign, d.branch, d.prize, d.stock, d.draw, d.audit_log, d.meta, d.card_asset]) await tb.clear();
      await d.campaign.bulkAdd(f.tables.campaign as Campaign[]);
      await d.branch.bulkAdd(f.tables.branch as Branch[]);
      await d.prize.bulkAdd(f.tables.prize as Prize[]);
      await d.stock.bulkAdd(f.tables.stock as Stock[]);
      await d.draw.bulkAdd(f.tables.draw as Draw[]);
      await d.audit_log.bulkAdd(f.tables.audit_log as AuditLog[]);
      await d.meta.bulkAdd(f.tables.meta as Meta[]);
      await d.card_asset.bulkAdd(cards);
      await this.appendAudit(actor, 'backup.import', 'all', null, { draws: f.tables.draw.length, exportedAt: f.exportedAt });
    });
  }
  async exportPrizeConfig(): Promise<PrizeConfigFile> {
    const { status: _s, rounds: _r, ...campaign } = await this.getCampaign();
    const prizes = await this.listPrizes();
    const ids = new Set(prizes.map((p) => p.cardImageId).filter(Boolean) as string[]);
    const cards = (await this.db.card_asset.toArray()).filter((c) => ids.has(c.id) || c.id === 'card_back');
    return {
      format: 'kvk-soi-dao-prizes', version: 1, exportedAt: Date.now(), campaign, prizes,
      stock: (await this.db.stock.toArray()).map((s) => ({ prizeId: s.prizeId, branchId: s.branchId, initial: s.initial })),
      cards: await Promise.all(cards.map(async (c) => ({ id: c.id, width: c.width, height: c.height, createdAt: c.createdAt, dataUrl: await blobToDataUrl(c.blob) }))),
    };
  }
  async importPrizeConfig(f: PrizeConfigFile, actor: string) {
    if (f?.format !== 'kvk-soi-dao-prizes') throw new Error('ไฟล์นี้ไม่ใช่ไฟล์ตั้งค่ารางวัล');
    const cards = await Promise.all(f.cards.map(async (c) => ({ id: c.id, width: c.width, height: c.height, createdAt: c.createdAt, blob: await dataUrlToBlob(c.dataUrl) })));
    const d = this.db;
    await d.transaction('rw', [d.campaign, d.prize, d.stock, d.draw, d.audit_log, d.card_asset], async () => {
      const c = (await d.campaign.get(CAMPAIGN_ID))!;
      if (c.status !== 'draft') throw new Error('นำเข้าไฟล์ตั้งค่าได้เฉพาะตอนแคมเปญเป็นร่าง');
      const active = (await d.draw.toArray()).filter((x) => x.round === c.rounds[x.branchId]);
      if (active.length) throw new Error('มีบันทึกการสุ่มในรอบปัจจุบัน ให้รีเซ็ตแคมเปญก่อนนำเข้า');
      await d.campaign.put({ ...c, ...f.campaign, id: CAMPAIGN_ID, status: c.status, rounds: c.rounds });
      await d.prize.clear(); await d.stock.clear();
      await d.prize.bulkPut(f.prizes);
      await d.stock.bulkPut(f.stock.map((s) => ({ ...s, remaining: s.initial })));
      await d.card_asset.bulkPut(cards);
      await this.appendAudit(actor, 'config.import', 'prizes', null, { prizes: f.prizes.length, exportedAt: f.exportedAt });
    });
  }

  // ---------- resets ----------
  async resetBranch(branchId: BranchId, actor: string) {
    const d = this.db;
    await d.transaction('rw', [d.campaign, d.stock, d.audit_log], async () => {
      const c = (await d.campaign.get(CAMPAIGN_ID))!;
      const rounds = { ...c.rounds, [branchId]: c.rounds[branchId] + 1 };
      await d.campaign.put({ ...c, rounds });
      const st = await d.stock.where('branchId').equals(branchId).toArray();
      await d.stock.bulkPut(st.map((s) => ({ ...s, remaining: s.initial })));
      await this.appendAudit(actor, 'reset.branch', branchId, { round: c.rounds[branchId] }, { round: rounds[branchId] }, 'รีเซ็ตสาขา');
    });
  }
  async resetCampaign(actor: string) {
    const d = this.db;
    await d.transaction('rw', [d.campaign, d.stock, d.audit_log], async () => {
      const c = (await d.campaign.get(CAMPAIGN_ID))!;
      if (c.status === 'live') throw new Error('ต้องปิดแคมเปญก่อน');
      const rounds = Object.fromEntries(Object.entries(c.rounds).map(([k, v]) => [k, v + 1])) as Campaign['rounds'];
      await d.campaign.put({ ...c, rounds, status: 'draft' });
      const st = await d.stock.toArray();
      await d.stock.bulkPut(st.map((s) => ({ ...s, remaining: s.initial })));
      await this.appendAudit(actor, 'reset.campaign', CAMPAIGN_ID, { rounds: c.rounds, status: c.status }, { rounds, status: 'draft' }, 'รีเซ็ตแคมเปญ');
    });
  }
  async resetAll(actor: string) {
    const d = this.db;
    await d.transaction('rw', [d.campaign, d.stock, d.audit_log], async () => {
      const c = (await d.campaign.get(CAMPAIGN_ID))!;
      const rounds = Object.fromEntries(Object.entries(c.rounds).map(([k, v]) => [k, v + 1])) as Campaign['rounds'];
      await d.campaign.put({ ...c, rounds });
      const st = await d.stock.toArray();
      await d.stock.bulkPut(st.map((s) => ({ ...s, remaining: s.initial })));
      await this.appendAudit(actor, 'reset.all', CAMPAIGN_ID, { rounds: c.rounds }, { rounds }, 'ล้างประวัติการสอยทั้งหมด');
    });
  }
  async wipeDevice() {
    const c = await this.getCampaign();
    if (c.status === 'live') throw new Error('ต้องปิดแคมเปญก่อน');
    this.db.close();
    await Dexie.delete(DB_NAME);
  }
}

function pickKeys<T extends object>(o: T, keys: string[]) {
  return Object.fromEntries(keys.map((k) => [k, (o as Record<string, unknown>)[k]]));
}
function startOfDay(t: number) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }

