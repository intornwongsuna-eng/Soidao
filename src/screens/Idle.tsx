import { useRef, useState } from 'react';
import type { AppData } from '../App';
import type { BranchId } from '../data/types';
import { th } from '../i18n/th';
import { fmtNum } from '../lib/format';
import OddsList from './OddsList';
export function Logo({ onLongPress }: { onLongPress?: () => void }) {
  const timer = useRef<number | null>(null);
  const [pressing, setPressing] = useState(false);
  const start = () => {
    if (!onLongPress) return;
    setPressing(true);
    timer.current = window.setTimeout(() => { setPressing(false); onLongPress(); }, 3000);
  };
  const stop = () => { setPressing(false); if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return (
    <div className={'logo' + (pressing ? ' pressing' : '')} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}>
      <b>{th.brand.name}</b><small>{th.brand.sub}</small>
      <i className="press-ring" />
    </div>
  );
}

export function BranchTabs({ data, view, setView }: { data: AppData; view: BranchId; setView: (b: BranchId) => void }) {
  return (
    <div className="tabs" role="tablist">
      {data.branches.map((b) => (
        <button key={b.id} role="tab" aria-selected={b.id === view} className={'tab' + (b.id === view ? ' on' : '')} onClick={() => setView(b.id)}>
          <span className="dot" style={{ background: b.color }} />{b.name}
        </button>
      ))}
    </div>
  );
}

export default function Idle(p: {
  data: AppData; view: BranchId; setView: (b: BranchId) => void; remaining: number;
  onStart: () => void; onOdds: () => void; onAdmin: () => void; onToggleSound: () => void;
  /** Head office: may draw for whichever branch is shown. */
  anyBranch?: boolean;
}) {
  const { device, campaign, branches } = p.data;
  const now = Date.now();
  const demo = device.mode === 'demo';
  const own = demo || !!p.anyBranch || p.view === device.branchId;
  const ended = campaign.status === 'closed' || (campaign.status === 'live' && now > campaign.endAt);
  const notStarted = campaign.status === 'live' && now < campaign.startAt;
  const soldOut = p.remaining === 0;

  const branch = branches.find((b) => b.id === p.view)!;

  let label: string = th.idle.start, disabled = false, note = '';
  if (!own) { label = th.idle.viewOnly; disabled = true; }
  else if (ended) { disabled = true; note = th.idle.closed; }
  else if (notStarted) { disabled = true; note = th.idle.notStarted; }
  else if (soldOut) { disabled = true; note = th.idle.soldOut; }

  return (
    <div className="screen idle">
      <div className="topbar">
        <Logo onLongPress={p.onAdmin} />
        <div className="badges">
          {demo && <span className="badge">{th.idle.demoBadge}</span>}
          {!demo && campaign.status === 'draft' && <span className="badge">{th.idle.draftBadge}</span>}
          {!demo && device.source === 'ticket' && <span className="badge">{th.idle.ticketBadge}</span>}
        </div>
        <button className="icon-btn" onClick={p.onToggleSound} aria-label={device.soundOn ? th.idle.soundOff : th.idle.soundOn}>
          {device.soundOn ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M22 9l-6 6M16 9l6 6" /></svg>
          )}
        </button>
      </div>
      <BranchTabs data={p.data} view={p.view} setView={p.setView} />
      <div className="title-block">
        <h1>{th.idle.title}</h1>
        <p>{campaign.tagline?.trim() || th.idle.subtitle(fmtNum(campaign.minSpend))}</p>
      </div>
      <div className="stage-space">
        <span className="branch-label" style={{ borderColor: branch.color }}>{branch.name}{!own && ' · ' + th.idle.viewOnly}</span>
      </div>
      <div className="center-row">
        {note ? <span className="chip chip-note">{note}</span> : <span className="chip"><span className="star">★</span>{th.idle.remaining(p.remaining)}</span>}
      </div>
      <div className="bottom">
        <button className="btn btn-white" disabled={disabled} onClick={p.onStart}>{label}</button>
        {campaign.showOdds && <button className="btn btn-ghost" onClick={p.onOdds}>{campaign.showRates ? th.idle.odds : th.idle.prizes}</button>}
      </div>
      {campaign.showOdds && <aside className="side-odds"><OddsList data={p.data} branchId={p.view} /></aside>}
    </div>
  );
}
