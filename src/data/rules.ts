import type { Campaign, Draw, PacingPhase } from './types';

export const normBill = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase();

/** Most stars a tree can show (the 3D tree has at least this many branch-tip slots). */
export const MAX_STARS = 80;
export const DEFAULT_STARS = 60;

/** One entitlement per full minSpend (rounded down), capped by maxDrawsPerBill. 47,000 at 15,000 = 3. */
export function rightsForAmount(c: Pick<Campaign, 'minSpend' | 'maxDrawsPerBill'>, amount: number) {
  return rightsBreakdown(c, amount).rights;
}
export function rightsBreakdown(c: Pick<Campaign, 'minSpend' | 'maxDrawsPerBill'>, amount: number) {
  const raw = amount >= c.minSpend ? Math.floor(amount / c.minSpend) : 0;
  const rights = Math.min(c.maxDrawsPerBill, raw);
  const capped = raw > rights;
  const toNext = capped || raw === 0 ? 0 : c.minSpend - (amount % c.minSpend);
  return { raw, rights, capped, toNext };
}

export function localDayKey(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function prizeCode(branchCode: string, t: number, seq: number) {
  const d = new Date(t);
  return `${branchCode}-${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(seq).padStart(4, '0')}`;
}

export function evenPhases(startAt: number, endAt: number, n = 4): PacingPhase[] {
  const span = Math.max(1, endAt - startAt);
  return Array.from({ length: n }, (_, i) => ({ startAt: Math.round(startAt + (span * i) / n), share: (i + 1) / n }));
}

export const isCountable = (d: Draw) => d.status !== 'void';

/** Fields covered by a draw row's hash: everything except the status fields that change later (those go to audit_log). */
export function drawCore(d: Draw) {
  const { status: _s, revealedAt: _r, redeemedAt: _rd, voidReason: _v, hash: _h, ...core } = d;
  return core;
}
