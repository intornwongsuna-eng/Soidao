import { useState } from 'react';
import type { AppData } from '../App';
import type { BranchId, Tier } from '../data/types';
import { th } from '../i18n/th';
import OddsList from './OddsList';

export default function OddsSheet({ data, branchId, onClose }: { data: AppData; branchId: BranchId; onClose: () => void }) {
  const [tab, setTab] = useState<'all' | Tier>('all');
  const b = data.branches.find((x) => x.id === branchId)!;
  const active = new Set(data.prizes.filter((p) => p.active).map((p) => p.id));
  const remaining = data.stock.filter((s) => s.branchId === branchId && active.has(s.prizeId)).reduce((a, s) => a + s.remaining, 0);
  const title = data.campaign.showRates ? th.odds.title : th.idle.prizes;
  return (
    <>
      <div className="dim" onClick={onClose} />
      <div className="bsheet" role="dialog" aria-label={title}>
        <div className="grab" />
        <div className="bs-head">
          <div><h3>{title}</h3><p>{th.odds.sub(b.name, remaining)}</p></div>
          <button className="x" onClick={onClose} aria-label={th.common.close}>
            <svg width="18" height="18" viewBox="0 0 24 24" stroke="#333" strokeWidth="2.5" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="seg">
          {(['all', 'gold', 'silver', 'green'] as const).map((k) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{th.odds.tabs[k]}</button>
          ))}
        </div>
        <div className="list"><OddsList data={data} branchId={branchId} filter={tab} /></div>
        <div className="bs-foot">
          {data.campaign.showRates && <>{th.odds.footer}<br /></>}
          {data.campaign.termsText && <>{data.campaign.termsText}<br /></>}
          {th.odds.permit(data.campaign.permitNo)} · {th.odds.ad(data.campaign.adApprovalNo)}
        </div>
      </div>
    </>
  );
}
