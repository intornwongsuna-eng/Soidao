import type { Campaign, Tier } from '../data/types';

export interface OddsInput {
  prizeId: string;
  tier: Tier;
  initial: number;
  remaining: number;
  weight: number;
  percent: number;
  active: boolean;
}

export type LockReason = 'phase' | 'daily' | 'inactive' | 'empty';

export interface OddsRow extends OddsInput {
  available: number; // units that can be drawn right now
  w: number; // raw weight before normalising
  p: number; // probability for the next draw (0..1)
  lockReason?: LockReason;
}

export interface OddsResult {
  rows: OddsRow[];
  totalRemaining: number;
  autoUnlocked: boolean; // pacing locks lifted because nothing else was drawable
  phaseIndex: number; // -1 when pacing is off
  share: number;
}

type CampaignLike = Pick<Campaign, 'drawMode' | 'pacing'>;

export function currentShare(c: CampaignLike, now: number): { share: number; phaseIndex: number } {
  if (!c.pacing.enabled || c.pacing.phases.length === 0) return { share: 1, phaseIndex: -1 };
  const phases = [...c.pacing.phases].sort((a, b) => a.startAt - b.startAt);
  let idx = 0;
  phases.forEach((ph, i) => { if (ph.startAt <= now) idx = i; });
  return { share: Math.min(1, Math.max(0, phases[idx].share)), phaseIndex: idx };
}

function weigh(rows: OddsRow[], mode: Campaign['drawMode']) {
  for (const r of rows) {
    if (r.available <= 0) { r.w = 0; continue; }
    if (mode === 'weight') r.w = r.available * Math.max(0, r.weight);
    else if (mode === 'percent') r.w = Math.max(0, r.percent);
    else r.w = r.available;
  }
  let sum = rows.reduce((s, r) => s + r.w, 0);
  // percent / weight set to 0 everywhere that is still drawable -> fall back to stock so nothing gets stuck
  if (sum === 0 && rows.some((r) => r.available > 0)) {
    for (const r of rows) r.w = r.available;
    sum = rows.reduce((s, r) => s + r.w, 0);
  }
  for (const r of rows) r.p = sum > 0 ? r.w / sum : 0;
}

/**
 * Probability of every prize for the next draw at one branch.
 * Mode A (stock): p = available / totalAvailable.
 * Mode B (weight): weight x available, normalised.
 * Mode C (percent): fixed %, prizes that ran out drop out and the rest is re-normalised (spread proportionally).
 * Pacing: each gold prize releases floor(initial x phaseShare) units; daily gold cap locks all gold for the day.
 * If pacing leaves nothing drawable while stock remains, all locks lift (autoUnlocked) so stock is never stuck.
 */
export function computeOdds(input: OddsInput[], c: CampaignLike, ctx: { now: number; goldDrawnToday: number }): OddsResult {
  const { share, phaseIndex } = currentShare(c, ctx.now);
  const dailyHit = c.pacing.enabled && c.pacing.dailyCapGold > 0 && ctx.goldDrawnToday >= c.pacing.dailyCapGold;
  const rows: OddsRow[] = input.map((r) => {
    const row: OddsRow = { ...r, available: 0, w: 0, p: 0 };
    if (!r.active) { row.lockReason = 'inactive'; return row; }
    if (r.remaining <= 0) { row.lockReason = 'empty'; return row; }
    if (c.pacing.enabled && r.tier === 'gold') {
      if (dailyHit) { row.lockReason = 'daily'; return row; }
      const drawn = r.initial - r.remaining;
      const released = Math.floor(r.initial * share + 1e-9);
      row.available = Math.max(0, Math.min(r.remaining, released - drawn));
      if (row.available === 0) row.lockReason = 'phase';
      return row;
    }
    row.available = r.remaining;
    return row;
  });
  let autoUnlocked = false;
  const anyAvail = rows.some((r) => r.available > 0);
  const anyRemaining = rows.some((r) => r.active && r.remaining > 0);
  if (!anyAvail && anyRemaining) {
    autoUnlocked = true;
    for (const r of rows) if (r.active && r.remaining > 0) { r.available = r.remaining; r.lockReason = undefined; }
  }
  weigh(rows, c.drawMode);
  return { rows, totalRemaining: rows.reduce((s, r) => s + (r.active ? r.remaining : 0), 0), autoUnlocked, phaseIndex, share };
}

/** Pick a row with probability p using a uniform random value r in [0,1). */
export function pick(rows: OddsRow[], r: number): OddsRow | null {
  const cand = rows.filter((x) => x.p > 0);
  if (cand.length === 0) return null;
  let acc = 0;
  for (const x of cand) {
    acc += x.p;
    if (r < acc) return x;
  }
  return cand[cand.length - 1]; // float rounding guard
}
