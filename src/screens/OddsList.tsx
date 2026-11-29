import { useEffect, useState } from 'react';
import type { AppData } from '../App';
import type { BranchId, Tier } from '../data/types';
import { storage } from '../data/store';
import type { OddsResult } from '../engine/odds';
import { th } from '../i18n/th';
import { fmtPct } from '../lib/format';

const TIER_COLOR: Record<Tier, string> = { gold: '#E0A72E', silver: '#A9B0BA', green: '#1F9D55' };

/** Live odds for one branch: remaining stock and the real probability used for the next draw. */
export default function OddsList({ data, branchId, filter = 'all' }: { data: AppData; branchId: BranchId; filter?: 'all' | Tier }) {
  const [odds, setOdds] = useState<OddsResult | null>(null);
  useEffect(() => { void storage.odds(branchId).then(setOdds); }, [branchId, data]);
  if (!odds) return null;
  const names = new Map(data.prizes.map((p) => [p.id, p.name]));
  const rows = odds.rows.filter((r) => r.initial > 0 && (filter === 'all' || r.tier === filter));
  // drawable first inside each tier, so the list never opens on a block of 0 %
  const tiers: Tier[] = ['gold', 'silver', 'green'];
  return (
    <div className="odds-list">
      {tiers.map((t) => {
        const tr = rows.filter((r) => r.tier === t).sort((a, b) => Number(b.p > 0) - Number(a.p > 0));
        if (!tr.length) return null;
        return (
          <section key={t}>
            <div className="tier-h"><span className="sw" style={{ background: TIER_COLOR[t] }} />{th.tierLong[t]} · {tr.reduce((s, r) => s + r.remaining, 0)} {th.common.stars}</div>
            {tr.map((r) => {
              const locked = r.p === 0;
              const why = r.lockReason === 'phase' ? th.odds.lockedPhase : r.lockReason === 'daily' ? th.odds.lockedDaily
                : r.lockReason === 'inactive' ? th.odds.inactive : r.lockReason === 'empty' ? th.odds.out : '';
              const partial = !locked && r.available < r.remaining;
              const cond = data.prizes.find((p) => p.id === r.prizeId)?.conditionText;
              return (
                <div key={r.prizeId} className={'item' + (locked ? ' locked' : '')}>
                  <div className="nm">{names.get(r.prizeId)}
                    <small>{th.odds.left(r.remaining)}{partial ? ' · ' + th.odds.openNow(r.available) : ''}{why ? ' · ' + why : ''}{cond && !locked ? ' · ' + cond : ''}</small>
                  </div>
                  {data.campaign.showRates && <div className="pct">{fmtPct(r.p)}</div>}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
