import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { makeDb, as, fakeClient, USERS } from './pg';
import { SupabaseStorage } from '../src/data/supabaseStorage';
import { DexieStorage } from '../src/data/dexieStorage';
import { DrawBlocked } from '../src/data/storage';
import { hashPin } from '../src/lib/pin';

let db: PGlite;
let s: SupabaseStorage;
const req = (bill: string, amount = 18500) => ({
  branchId: 'b3' as const, billNo: bill, billAmount: amount, customerName: 'ทดสอบ', phoneLast4: '1234',
  staffId: 'st1', starSlot: 0, source: 'web' as const,
});

describe('SupabaseStorage (app <-> central database)', () => {
  beforeAll(async () => {
    db = await makeDb();
    await as(db, USERS.b3);
    s = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await s.init();
  }, 60_000);

  it('takes the branch from the account', async () => {
    expect(s.profile).toMatchObject({ role: 'branch', branchId: 'b3' });
    expect((await s.getDevice()).branchId).toBe('b3');
    await s.setDevice({ branchId: 'b1' });
    expect((await s.getDevice()).branchId).toBe('b3');
  });

  it('first setup sets the PINs; later manager actions need the PIN in memory', async () => {
    await s.updateCampaign({ adminPinHash: hashPin('135790'), staffPins: [{ id: 'st1', name: 'ทดสอบ', pinHash: hashPin('1357') }] }, 'setup');
    const c = await s.getCampaign();
    expect(c.adminPinHash).toBe(hashPin('135790'));
    await expect(s.updateCampaign({ name: 'x' }, 'manager')).rejects.toThrow('PIN');
    s.setManagerPin('000000');
    await expect(s.updateCampaign({ name: 'x' }, 'manager')).rejects.toThrow('PIN ผู้จัดการไม่ถูกต้อง');
    s.setManagerPin('135790');
    await s.updateCampaign({ pacing: { enabled: false, phases: [], dailyCapGold: 0 } }, 'manager');
    expect((await s.getCampaign()).pacing.enabled).toBe(false);
  });

  it('draws on the server and maps refusals to DrawBlocked', async () => {
    const before = (await s.listStock('b3')).reduce((a, x) => a + x.remaining, 0);
    const d = await s.performDraw(req('B-1'));
    expect(d.branchId).toBe('b3');
    expect((await s.listStock('b3')).reduce((a, x) => a + x.remaining, 0)).toBe(before - 1);
    const err = await s.performDraw(req('B-1')).catch((e) => e);
    expect(err).toBeInstanceOf(DrawBlocked);
    expect(err.code).toBe('dup_bill');
    expect((err.info.history as unknown[]).length).toBe(1);
    expect((await s.pendingReveals()).map((x) => x.id)).toEqual([d.id]);
    await s.markRevealed(d.id);
    expect(await s.pendingReveals()).toEqual([]);
    const odds = await s.odds('b3');
    expect(odds.rows.every((r) => r.lockReason === undefined || typeof r.lockReason === 'string')).toBe(true);
    expect(odds.rows.reduce((a, r) => a + r.p, 0)).toBeCloseTo(1, 9);
    expect((await s.verifyChains()).ok).toBe(true);
  });

  it('stores card pictures on the server and exports a backup in the usual format', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 250, 251])], { type: 'image/webp' });
    const id = await s.putCard(blob, 10, 20, 'card_test');
    const fresh = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await fresh.init();
    const got = await fresh.getCard(id);
    expect(got?.width).toBe(10);
    expect(new Uint8Array(await got!.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 250, 251]));
    await s.setMeta('cardBackId', 'card_test');
    expect(await fresh.getMeta('cardBackId')).toBe('card_test');
    const b = await s.exportBackup();
    expect(b.format).toBe('kvk-soi-dao-backup');
    expect(b.tables.draw.length).toBe(1);
    expect((b.tables.card_asset[0] as { dataUrl: string }).dataUrl).toMatch(/^data:image\/webp;base64,/);
  });

  it('the head-office account (main admin) draws for any branch it picks', async () => {
    await as(db, USERS.hq);
    const hq = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await hq.init();
    expect((await hq.getDevice()).mode).toBe('branch');
    await hq.setDevice({ branchId: 'b1' });
    expect((await hq.getDevice()).branchId).toBe('b1');
    const d = await hq.performDraw({ ...req('H-1'), branchId: 'b1' });
    expect(d.branchId).toBe('b1');
    expect(d.prizeCode).toMatch(/^S1-/);
    expect((await hq.listDraws({})).map((x) => x.branchId).sort()).toEqual(['b1', 'b3']);
    // a branch account still cannot
    await as(db, USERS.b3);
    await expect(s.performDraw({ ...req('H-2'), branchId: 'b1' })).rejects.toThrow('สาขาของตัวเอง');
  });
});
