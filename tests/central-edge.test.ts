// Edge cases of the central database: ticket mode, head office on every branch, refusals, network trouble.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { makeDb, as, call, fakeClient, USERS } from './pg';
import { OfflineError, SupabaseStorage, type RpcClient } from '../src/data/supabaseStorage';
import { DexieStorage } from '../src/data/dexieStorage';
import { DrawBlocked } from '../src/data/storage';
import { hashPin } from '../src/lib/pin';
import type { Draw } from '../src/data/types';

let db: PGlite;
const PIN = '135790';
const req = (bill: string, branchId: 'b1' | 'b3' | 'siam' | 'bangna' = 'b3', amount = 15000) => ({
  branchId, billNo: bill, billAmount: amount, customerName: '', phoneLast4: '', staffId: 'st1', starSlot: 0, source: 'web' as const,
});
const left = async (b: string) => (await call<{ remaining: number }[]>(db, 'kvk_list_stock', { p_branch: b })).reduce((a, x) => a + x.remaining, 0);

describe('central database: edge cases', () => {
  beforeAll(async () => {
    db = await makeDb();
    await as(db, USERS.b3);
    await call(db, 'kvk_init_pins', { p_admin_hash: hashPin(PIN), p_staff: [{ id: 'st1', name: 'ทดสอบ', pinHash: hashPin('2468') }] });
  }, 60_000);

  it('1 bill = 1 draw by default, whatever the amount; below the minimum gets nothing', async () => {
    const s = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await s.init();
    for (const [amount, rights] of [[14999, 0], [15000, 1], [150000, 1]] as const)
      expect((await s.checkEligibility('b3', 'E-' + amount, amount)).rights).toBe(rights);
    await s.performDraw(req('E-1', 'b3', 150000));
    await expect(s.performDraw(req('E-1', 'b3', 150000))).rejects.toMatchObject({ code: 'dup_bill' });
    await expect(s.performDraw(req('E-2', 'b3', 14999))).rejects.toMatchObject({ code: 'below_min' });
  });

  it('ticket mode gives exactly the prize on the ticket, and refuses an empty one', async () => {
    const s = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await s.init();
    const empty = (await s.listStock('b3')).find((x) => x.initial === 0)!;
    const some = (await s.listStock('b3')).find((x) => x.remaining > 0)!;
    const d = await s.performDraw({ ...req('TK-1'), source: 'ticket', ticketPrizeId: some.prizeId, ticketNo: 'A-77' });
    expect(d.prizeId).toBe(some.prizeId);
    expect(d.probabilityAtDraw).toBe(1);
    expect(d.ticketNo).toBe('A-77');
    await expect(s.performDraw({ ...req('TK-2'), source: 'ticket', ticketPrizeId: empty.prizeId })).rejects.toMatchObject({ code: 'ticket_empty' });
  });

  it('head office draws on all four branches with each branch code and stock', async () => {
    await as(db, USERS.hq);
    const hq = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await hq.init();
    const codes: Record<string, string> = { b1: 'S1', b3: 'S3', siam: 'SM', bangna: 'BN' };
    for (const b of ['b1', 'b3', 'siam', 'bangna'] as const) {
      const before = await left(b);
      await hq.setDevice({ branchId: b });
      const d = await hq.performDraw(req('HQ-' + b, b));
      expect(d.branchId).toBe(b);
      expect(d.prizeCode.startsWith(codes[b] + '-')).toBe(true);
      expect(await left(b)).toBe(before - 1);
    }
    // unopened draws come back one bill at a time (like after a reload) until none are left
    // (earlier tests here share this test device, so their unopened draws come back too)
    for (let n = 0; n < 10; n++) {
      const pend = await hq.pendingReveals();
      if (!pend.length) break;
      expect(new Set(pend.map((d) => d.billNorm)).size).toBe(1);
      for (const d of pend) await hq.markRevealed(d.id);
    }
    expect(await hq.pendingReveals()).toEqual([]);
    await expect(call(db, 'kvk_perform_draw', { p_req: { ...req('HQ-x'), branchId: 'nowhere' } })).rejects.toThrow('not_found');
    expect((await hq.verifyChains()).ok).toBe(true);
  });

  it('clearing all history from a branch device resets every branch, also while live', async () => {
    await as(db, USERS.b1);
    const s = new SupabaseStorage(fakeClient(db), new DexieStorage());
    await s.init();
    s.setManagerPin(PIN);
    await s.updateCampaign({ status: 'live', startAt: Date.now() - 1000 }, 'manager');
    await s.resetAll('manager');
    for (const [b, n] of [['b1', 149], ['b3', 194], ['siam', 174], ['bangna', 164]] as const) expect(await left(b)).toBe(n);
    expect((await s.getCampaign()).status).toBe('live');
    await as(db, USERS.hq);
    expect(await call<Draw[]>(db, 'kvk_list_draws', { p_filter: {} })).toEqual([]);
    // the same bill can be used again in the new round
    await as(db, USERS.b3);
    expect((await call<{ ok: boolean }>(db, 'kvk_check_eligibility', { p_branch: 'b3', p_bill: 'E-1', p_amount: 15000 })).ok).toBe(true);
  });

  it('shared settings are read once and refreshed by the device that changes them', async () => {
    await as(db, USERS.b3);
    let calls = 0;
    const base = fakeClient(db);
    const counting: RpcClient = { rpc: (fn, a) => { if (fn === 'kvk_get_meta') calls++; return base.rpc(fn, a); } };
    const s = new SupabaseStorage(counting, new DexieStorage());
    await s.init();
    for (let i = 0; i < 5; i++) await s.getMeta('cardBackId');
    expect(calls).toBe(1);
    s.setManagerPin(PIN);
    await s.setMeta('cardBackId', 'card_x');
    expect(await s.getMeta('cardBackId')).toBe('card_x');
  });

  it('network trouble: no internet -> OfflineError, expired sign-in -> clear message, nothing written', async () => {
    await as(db, USERS.b3);
    const before = await left('b3');
    const offline = new SupabaseStorage({ rpc: async () => { throw new TypeError('Failed to fetch'); } }, new DexieStorage());
    await expect(offline.performDraw(req('NET-1'))).rejects.toBeInstanceOf(OfflineError);
    const expired = new SupabaseStorage({ rpc: async () => ({ data: null, error: { message: 'JWT expired' } }) }, new DexieStorage());
    await expect(expired.getCampaign()).rejects.toThrow('หมดเวลาเข้าสู่ระบบ');
    const old = new SupabaseStorage({ rpc: async () => ({ data: null, error: { message: 'Could not find the function public.kvk_reset_all(p_pin) in the schema cache' } }) }, new DexieStorage());
    old.setManagerPin(PIN);
    await expect(old.resetAll()).rejects.toThrow('รันไฟล์ SQL ใหม่');
    expect(await left('b3')).toBe(before);
    expect(new DrawBlocked('offline').code).toBe('offline');
  });
});
