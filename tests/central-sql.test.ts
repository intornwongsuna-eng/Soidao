import { describe, it, expect, beforeAll } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { makeDb, as, call, USERS } from './pg';
import { computeOdds } from '../src/engine/odds';
import { hashPin } from '../src/lib/pin';
import type { Campaign, Draw } from '../src/data/types';

let db: PGlite;
const PIN = '2468';
const req = (bill: string, amount = 18500, branchId = 'b3') => ({
  branchId, billNo: bill, billAmount: amount, customerName: 'ทดสอบ', phoneLast4: '1234',
  staffId: 'st1', starSlot: 0, source: 'web', deviceId: 'dev-a',
});
const remaining = async (b = 'b3') =>
  (await call<{ remaining: number }[]>(db, 'kvk_list_stock', { p_branch: b })).reduce((a, x) => a + x.remaining, 0);
const fails = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return String((e as Error).message).replace(/^.*KVK:/, ''); } };

describe('central database (SQL)', () => {
  beforeAll(async () => {
    db = await makeDb();
    await as(db, USERS.b3);
    await call(db, 'kvk_init_pins', { p_admin_hash: hashPin(PIN), p_staff: [{ id: 'st1', name: 'ทดสอบ', pinHash: hashPin('1357') }] });
    const c0 = await call<Campaign>(db, 'kvk_get_campaign');
    expect(c0.maxDrawsPerBill).toBe(1); // default: 1 bill = 1 draw
    expect(c0.showRates).toBe(false);
    expect((await call<{ rights: number }>(db, 'kvk_check_eligibility', { p_branch: 'b3', p_bill: 'ONE', p_amount: 47000 })).rights).toBe(1);
    // the rest also covers the optional "1 draw per 15,000" mode
    await call(db, 'kvk_update_campaign', { p_pin: PIN, p_patch: { pacing: { enabled: false, phases: [], dailyCapGold: 0 }, maxDrawsPerBill: 20 }, p_reason: '' });
  }, 60_000);

  it('seeds the same stock as the local app', async () => {
    expect(await remaining('b3')).toBe(194);
    expect(await remaining('b1')).toBe(149);
    expect(await remaining('siam')).toBe(174);
    expect(await remaining('bangna')).toBe(164);
    const me = await call<{ role: string; branchId: string }>(db, 'kvk_whoami');
    expect(me).toMatchObject({ role: 'branch', branchId: 'b3' });
  });

  it('refuses callers without a profile and a second PIN setup', async () => {
    await as(db, '00000000-0000-0000-0000-000000000999');
    expect(await fails(call(db, 'kvk_get_campaign'))).toBe('no_profile');
    await as(db, USERS.b3);
    expect(await fails(call(db, 'kvk_init_pins', { p_admin_hash: 'x', p_staff: [] }))).toBe('pins_already_set');
    expect(await fails(call(db, 'kvk_update_campaign', { p_pin: '0000', p_patch: { name: 'x' }, p_reason: '' }))).toBe('bad_pin');
  });

  it('counts rights per 15,000 and blocks extra draws on the same bill', async () => {
    const el = await call<{ ok: boolean; rights: number }>(db, 'kvk_check_eligibility', { p_branch: 'b3', p_bill: 'R-1', p_amount: 47000 });
    expect(el).toMatchObject({ ok: true, rights: 3 });
    for (let i = 0; i < 3; i++) await call(db, 'kvk_perform_draw', { p_req: req(' r-1 ', 47000) });
    expect(await fails(call(db, 'kvk_perform_draw', { p_req: req('R-1', 47000) }))).toBe('dup_bill');
    expect(await fails(call(db, 'kvk_perform_draw', { p_req: req('LOW', 9000) }))).toBe('below_min');
    expect(await remaining()).toBe(191);
  });

  it('a draw takes one unit, writes a hash-chained row, and keeps the branch fenced', async () => {
    const before = await remaining();
    const d = await call<Draw>(db, 'kvk_perform_draw', { p_req: req('A-1') });
    expect(d.status).toBe('committed');
    expect(d.prizeCode).toMatch(/^S3-\d{4}-\d{4}$/);
    expect(d.randomValue).toBeGreaterThanOrEqual(0);
    expect(d.randomValue).toBeLessThan(1);
    expect(await remaining()).toBe(before - 1);
    // branch 3 device cannot draw for branch 1
    expect(await fails(call(db, 'kvk_perform_draw', { p_req: req('A-2', 18500, 'b1') }))).toBe('wrong_branch');
    // unknown staff
    expect(await fails(call(db, 'kvk_perform_draw', { p_req: { ...req('A-3'), staffId: 'nobody' } }))).toBe('bad_staff');
    // pending reveal for this device, then revealed / redeemed
    const pend = await call<Draw[]>(db, 'kvk_pending', { p_device: 'dev-a' });
    expect(pend.map((x) => x.billNorm)).toEqual(['R-1', 'R-1', 'R-1']);
    for (const x of await call<Draw[]>(db, 'kvk_list_draws', { p_filter: { status: 'committed' } })) await call(db, 'kvk_mark_revealed', { p_id: x.id });
    await call(db, 'kvk_mark_redeemed', { p_id: d.id, p_actor: 'st1' });
    expect((await call<Draw>(db, 'kvk_get_draw', { p_id: d.id })).status).toBe('redeemed');
    expect(await call<Draw[]>(db, 'kvk_pending', { p_device: 'dev-a' })).toEqual([]);
    const v = await call<{ ok: boolean; draws: number }>(db, 'kvk_verify');
    expect(v.ok).toBe(true);
    expect(v.draws).toBe(4);
  });

  it('server odds match the app engine (pacing, daily cap, modes)', async () => {
    const now = Date.now();
    for (const pacing of [
      { enabled: false, phases: [], dailyCapGold: 0 },
      { enabled: true, phases: [{ startAt: now - 1000, share: 0.25 }, { startAt: now + 1e9, share: 1 }], dailyCapGold: 3 },
    ]) for (const drawMode of ['stock', 'weight'] as const) {
      await call(db, 'kvk_update_campaign', { p_pin: PIN, p_patch: { pacing }, p_reason: 'test' });
      await db.query(`update kvk_campaign set doc = doc || jsonb_build_object('drawMode', $1::text)`, [drawMode]);
      const server = await call<{ rows: { prizeId: string; p: number; available: number }[]; share: number }>(db, 'kvk_odds', { p_branch: 'b3' });
      const prizes = await call<{ id: string; tier: 'gold'; weight: number; percent: number; active: boolean }[]>(db, 'kvk_list_prizes');
      const stock = await call<{ prizeId: string; initial: number; remaining: number }[]>(db, 'kvk_list_stock', { p_branch: 'b3' });
      const c = await call<Campaign>(db, 'kvk_get_campaign');
      const local = computeOdds(prizes.map((p) => { const s = stock.find((x) => x.prizeId === p.id)!; return { prizeId: p.id, tier: p.tier, initial: s.initial, remaining: s.remaining, weight: p.weight, percent: p.percent, active: p.active }; }),
        c, { now: Date.now(), goldDrawnToday: 0 });
      expect(server.share).toBeCloseTo(local.share);
      for (const r of local.rows) {
        const s = server.rows.find((x) => x.prizeId === r.prizeId)!;
        expect(s.available, r.prizeId).toBe(r.available);
        expect(s.p).toBeCloseTo(r.p, 10);
      }
    }
    await call(db, 'kvk_update_campaign', { p_pin: PIN, p_patch: { pacing: { enabled: false, phases: [], dailyCapGold: 0 } }, p_reason: 'test' });
    await db.query(`update kvk_campaign set doc = doc || '{"drawMode":"stock"}'`);
  });

  it('void with restore gives the unit back; stock cannot go below drawn', async () => {
    const d = await call<Draw>(db, 'kvk_perform_draw', { p_req: req('V-1') });
    const before = await remaining();
    expect(await fails(call(db, 'kvk_void_draw', { p_pin: PIN, p_id: d.id, p_reason: '', p_restore: true }))).toBe('reason_required');
    await call(db, 'kvk_void_draw', { p_pin: PIN, p_id: d.id, p_reason: 'ลูกค้ายกเลิก', p_restore: true });
    expect(await remaining()).toBe(before + 1);
    expect((await call<Draw>(db, 'kvk_get_draw', { p_id: d.id })).status).toBe('void');
    // the voided bill can draw again
    expect(await fails(call(db, 'kvk_perform_draw', { p_req: req('V-1') }))).toBe('ok');
    const s = (await call<{ prizeId: string; initial: number; remaining: number }[]>(db, 'kvk_list_stock', { p_branch: 'b3' })).find((x) => x.initial > x.remaining)!;
    expect(await fails(call(db, 'kvk_set_stock_initial', { p_pin: PIN, p_prize: s.prizeId, p_branch: 'b3', p_initial: s.initial - s.remaining - 1, p_reason: 'x' }))).toBe('below_drawn');
    expect((await call<{ ok: boolean }>(db, 'kvk_verify')).ok).toBe(true);
  });

  it('detects rows edited outside the functions', async () => {
    await db.query(`update kvk_draw set doc = jsonb_set(doc, '{prizeName}', '"แก้มือ"') where id = 1`);
    const v = await call<{ ok: boolean; drawBreaks: number[] }>(db, 'kvk_verify');
    expect(v.ok).toBe(false);
    expect(v.drawBreaks).toContain(1);
    await db.query(`update kvk_draw set doc = jsonb_set(doc, '{prizeName}', to_jsonb((select doc->>'name' from kvk_prize where id = kvk_draw.doc->>'prizeId'))) where id = 1`);
    expect((await call<{ ok: boolean }>(db, 'kvk_verify')).ok).toBe(true);
  });

  it('never gives out more than the stock (drains branch 1 to zero)', async () => {
    await as(db, USERS.b1);
    let n = 0;
    for (;;) {
      const r = await fails(call(db, 'kvk_perform_draw', { p_req: { ...req('D-' + n, 15000, 'b1'), deviceId: 'dev-b1' } }));
      if (r !== 'ok') { expect(r).toBe('no_stock'); break; }
      n++;
    }
    expect(n).toBe(149);
    expect(await remaining('b1')).toBe(0);
    expect((await call<{ ok: boolean; draws: number }>(db, 'kvk_verify')).ok).toBe(true);
  }, 120_000);

  it('hq sees every branch; branch devices only their own', async () => {
    await as(db, USERS.hq);
    const all = await call<Draw[]>(db, 'kvk_list_draws', { p_filter: {} });
    expect(new Set(all.map((d) => d.branchId))).toEqual(new Set(['b1', 'b3']));
    await as(db, USERS.b3);
    const mine = await call<Draw[]>(db, 'kvk_list_draws', { p_filter: {} });
    expect(mine.every((d) => d.branchId === 'b3')).toBe(true);
    expect(await fails(call(db, 'kvk_reset_branch', { p_pin: PIN, p_branch: 'b1' }))).toBe('wrong_branch');
    await call(db, 'kvk_reset_branch', { p_pin: PIN, p_branch: 'b3' });
    expect(await remaining('b3')).toBe(194);
    expect((await call<Campaign>(db, 'kvk_get_campaign')).rounds.b3).toBe(2);
  });

  it('reset all: any branch device with the manager PIN clears every branch, history kept as previous round', async () => {
    await as(db, USERS.b3);
    expect(await fails(call(db, 'kvk_reset_all', { p_pin: '000000' }))).toBe('bad_pin');
    const before = await call<Campaign>(db, 'kvk_get_campaign');
    await call(db, 'kvk_reset_all', { p_pin: PIN });
    const c = await call<Campaign>(db, 'kvk_get_campaign');
    expect(c.rounds.b1).toBe(before.rounds.b1 + 1);
    expect(c.status).toBe(before.status);
    expect(await remaining('b1')).toBe(149);
    expect(await remaining('b3')).toBe(194);
    await as(db, USERS.hq);
    expect(await call<Draw[]>(db, 'kvk_list_draws', { p_filter: {} })).toEqual([]);
    expect((await call<Draw[]>(db, 'kvk_list_draws', { p_filter: { allRounds: true } })).length).toBeGreaterThan(150);
    expect((await call<{ ok: boolean }>(db, 'kvk_verify')).ok).toBe(true);
  });
});
