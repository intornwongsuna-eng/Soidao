import { describe, it, expect } from 'vitest';
import { computeOdds, pick } from '../src/engine/odds';
import { rightsBreakdown } from '../src/data/rules';

const rows = [
  { prizeId: 'g', tier: 'gold' as const, initial: 4, remaining: 4, weight: 1, percent: 10, active: true },
  { prizeId: 's', tier: 'silver' as const, initial: 6, remaining: 6, weight: 1, percent: 90, active: true },
];
const off = { enabled: false, phases: [], dailyCapGold: 0 };

describe('odds', () => {
  it('mode A = remaining / total', () => {
    const o = computeOdds(rows, { drawMode: 'stock', pacing: off }, { now: 0, goldDrawnToday: 0 });
    expect(o.rows[0].p).toBeCloseTo(0.4);
  });
  it('mode B = weight x remaining, normalised', () => {
    const o = computeOdds([{ ...rows[0], weight: 0.5 }, rows[1]], { drawMode: 'weight', pacing: off }, { now: 0, goldDrawnToday: 0 });
    expect(o.rows[0].p).toBeCloseTo(2 / 8);
  });
  it('mode C spreads the % of a prize that ran out', () => {
    const o = computeOdds([{ ...rows[0], remaining: 0 }, rows[1]], { drawMode: 'percent', pacing: off }, { now: 0, goldDrawnToday: 0 });
    expect(o.rows[1].p).toBe(1);
  });
  it('pacing releases a share of each gold prize; daily cap locks gold', () => {
    const pacing = { enabled: true, phases: [{ startAt: 0, share: 0.5 }, { startAt: 100, share: 1 }], dailyCapGold: 2 };
    let o = computeOdds(rows, { drawMode: 'stock', pacing }, { now: 10, goldDrawnToday: 0 });
    expect(o.rows[0].available).toBe(2);
    o = computeOdds(rows, { drawMode: 'stock', pacing }, { now: 10, goldDrawnToday: 2 });
    expect(o.rows[0].p).toBe(0);
    expect(o.rows[0].lockReason).toBe('daily');
  });
  it('auto-unlocks when only locked prizes remain', () => {
    const pacing = { enabled: true, phases: [{ startAt: 0, share: 0.25 }], dailyCapGold: 0 };
    const o = computeOdds([{ ...rows[0], initial: 1, remaining: 1 }, { ...rows[1], remaining: 0 }], { drawMode: 'stock', pacing }, { now: 0, goldDrawnToday: 0 });
    expect(o.autoUnlocked).toBe(true);
    expect(pick(o.rows, 0.99)?.prizeId).toBe('g');
  });
});

describe('rights by amount', () => {
  const c = { minSpend: 15000, maxDrawsPerBill: 20 };
  it('gives one entitlement per full 15,000 (rounded down)', () => {
    expect(rightsBreakdown(c, 14999).rights).toBe(0);
    expect(rightsBreakdown(c, 15000).rights).toBe(1);
    expect(rightsBreakdown(c, 29999).rights).toBe(1);
    expect(rightsBreakdown(c, 47000).rights).toBe(3);
    expect(rightsBreakdown(c, 47000).toNext).toBe(13000);
  });
  it('respects the per-bill cap', () => {
    const b = rightsBreakdown({ minSpend: 15000, maxDrawsPerBill: 2 }, 100000);
    expect(b.rights).toBe(2);
    expect(b.capped).toBe(true);
  });
});
