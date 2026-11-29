import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { DexieStorage } from '../src/data/dexieStorage';
import { DrawBlocked } from '../src/data/storage';

const s = new DexieStorage();
const req = (bill: string, amount = 18500) => ({
  branchId: 'b3' as const, billNo: bill, billAmount: amount, customerName: 'ทดสอบ', phoneLast4: '1234',
  staffId: 'st1', starSlot: 0, source: 'web' as const,
});
const sum = async () => (await s.listStock('b3')).reduce((a, x) => a + x.remaining, 0);

describe('storage', () => {
  beforeAll(async () => {
    await s.init();
    expect((await s.getCampaign()).maxDrawsPerBill).toBe(1); // default: 1 bill = 1 draw
    expect((await s.checkEligibility('b3', 'ONE', 47000)).rights).toBe(1);
    // the rest also covers the optional "1 draw per 15,000" mode (max draws per bill > 1)
    await s.updateCampaign({ pacing: { enabled: false, phases: [], dailyCapGold: 0 }, maxDrawsPerBill: 20 }, 'test');
  });

  it('seeds 194 stars for branch 3', async () => {
    expect(await sum()).toBe(194);
  });

  it('commits draw and cuts stock in one step', async () => {
    const d = await s.performDraw(req('INV-1'));
    expect(d.status).toBe('committed');
    expect(d.prizeCode).toMatch(/^S3-\d{4}-0001$/);
    expect(await sum()).toBe(193);
    expect((await s.pendingReveal())?.id).toBe(d.id);
    await s.markRevealed(d.id);
    expect(await s.pendingReveal()).toBeUndefined();
  });

  it('blocks duplicate bill after normalising case and spaces', async () => {
    await expect(s.performDraw(req(' inv-1 '))).rejects.toBeInstanceOf(DrawBlocked);
    const e = await s.checkEligibility('b3', 'i n v-1', 20000);
    expect(e.code).toBe('dup_bill');
    expect(e.history.length).toBe(1);
  });

  it('blocks bills under minimum spend', async () => {
    const e = await s.checkEligibility('b3', 'INV-LOW', 14999);
    expect(e.code).toBe('below_min');
    expect(e.shortBy).toBe(1);
  });

  it('keeps stock and log consistent across 20 interrupted rounds', async () => {
    for (let i = 0; i < 20; i++) {
      await s.performDraw(req('CRASH-' + i));
      // app "closed" before reveal: next launch must find the same committed draw, never draw again
      const p = await s.pendingReveal();
      expect(p?.billNo).toBe('CRASH-' + i);
      await s.markRevealed(p!.id);
    }
    const draws = await s.listDraws({ branchId: 'b3' });
    expect(194 - (await sum())).toBe(draws.length);
  });

  it('hash chain is intact, then detects a hand edit', async () => {
    expect((await s.verifyChains()).ok).toBe(true);
    const d = (await s.listDraws())[0];
    await s.db.draw.update(d.id, { prizeName: 'Ulthera Prime 300 line' });
    const r = await s.verifyChains();
    expect(r.ok).toBe(false);
    expect(r.drawBreaks).toContain(d.id);
    await s.db.draw.update(d.id, { prizeName: d.prizeName });
    await s.db.draw.update(d.id, { status: 'redeemed' }); // status changed without an audit row
    expect((await s.verifyChains()).statusMismatch).toContain(d.id);
    await s.db.draw.update(d.id, { status: d.status });
    expect((await s.verifyChains()).ok).toBe(true);
  });

  it('void keeps the row and only restores stock when asked', async () => {
    const d = await s.performDraw(req('VOID-1'));
    await s.markRevealed(d.id);
    const before = await sum();
    await s.voidDraw(d.id, 'กรอกบิลผิด', false, 'mgr');
    expect((await s.getDraw(d.id))?.status).toBe('void');
    expect(await sum()).toBe(before);
    expect((await s.verifyChains()).ok).toBe(true);
  });

  it('refuses to lower stock below what was given out, and to delete a drawn prize', async () => {
    const d = (await s.listDraws())[0];
    await expect(s.setStockInitial(d.prizeId, 'b3', 0, 'mgr')).rejects.toThrow();
    await expect(s.deletePrize(d.prizeId, 'mgr')).rejects.toThrow();
  });

  it('branch reset starts a new round but keeps old draws', async () => {
    const n = (await s.listDraws({ allRounds: true })).length;
    await s.resetBranch('b3', 'mgr');
    expect((await s.listDraws()).filter((d) => d.branchId === 'b3').length).toBe(0);
    expect((await s.listDraws({ allRounds: true })).length).toBe(n);
    expect(await sum()).toBe(194);
    expect((await s.checkEligibility('b3', 'INV-1', 18500)).ok).toBe(true);
  });

  it('backup round-trips every row', async () => {
    const b = await s.exportBackup();
    const n = b.tables.draw.length;
    await s.importBackup(JSON.parse(JSON.stringify(b)), 'mgr');
    expect((await s.listDraws({ allRounds: true })).length).toBe(n);
    expect((await s.verifyChains()).ok).toBe(true);
  });

  it('multi-open: one bill with 3 rights commits 3 draws, all resumed together after a reload', async () => {
    const r = { ...req('MULTI-47', 47000) };
    expect((await s.checkEligibility('b3', r.billNo, 47000)).rights).toBe(3);
    const ds = [await s.performDraw({ ...r, starSlot: 1 }), await s.performDraw({ ...r, starSlot: 2 }), await s.performDraw({ ...r, starSlot: 3 })];
    await expect(s.performDraw({ ...r, starSlot: 4 })).rejects.toBeInstanceOf(DrawBlocked);
    const pend = await s.pendingReveals();
    expect(pend.map((d) => d.id)).toEqual(ds.map((d) => d.id));
    for (const d of ds) await s.markRevealed(d.id);
    expect(await s.pendingReveals()).toEqual([]);
  });

  it('draws the whole branch to zero and then blocks', async () => {
    const left = await sum();
    for (let i = 0; i < left; i++) await s.performDraw(req('ALL-' + i));
    expect((await s.listStock('b3')).every((x) => x.remaining === 0)).toBe(true);
    expect((await s.checkEligibility('b3', 'ALL-X', 18500)).code).toBe('no_stock');
  });

  it('reset all refills every branch and hides old results, keeping the chain valid', async () => {
    await s.resetAll('test');
    expect(await sum()).toBe(194);
    expect(await s.listDraws()).toEqual([]);
    expect((await s.listDraws({ allRounds: true })).length).toBeGreaterThan(0);
    expect((await s.checkEligibility('b3', 'ALL-0', 18500)).ok).toBe(true);
    expect((await s.verifyChains()).ok).toBe(true);
  });
});
