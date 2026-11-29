import { useState } from 'react';
import type { AppData } from '../App';
import type { Draw } from '../data/types';
import type { Session } from './StaffForm';
import { storage } from '../data/store';
import { cardPng, PrizeCard } from '../ui/PrizeCard';
import { downloadBlob } from '../lib/download';
import { fmtDate } from '../lib/format';
import { th } from '../i18n/th';

/** S5: one prize (big card + details) or several (grid with a code under each), PNG for the customer, staff closes the round. */
export default function Summary({ data, draws, session, demo, onNext, onDone }: {
  data: AppData; draws: Draw[]; session: Session | null; demo: boolean; onNext: (s: Session) => void; onDone: () => void;
}) {
  const first = draws[0];
  const branch = data.branches.find((b) => b.id === first.branchId)!;
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const left = session ? session.rights - session.used - draws.length : 0;
  const multi = draws.length > 1;
  const prizeOf = (d: Draw) => data.prizes.find((p) => p.id === d.prizeId);
  const validOf = (d: Draw) => { const p = prizeOf(d); return p?.validUntil ? fmtDate(p.validUntil) : '—'; };

  const save = async () => {
    setSaving(true);
    try {
      const files: File[] = [];
      for (const d of draws) {
        const p = prizeOf(d);
        const blob = await cardPng({ name: d.prizeName, tier: d.tierAtDraw, template: p?.template, imageId: p?.cardImageId, cond: p?.conditionText,
          code: d.prizeCode, valid: validOf(d), branch: branch.name, customer: d.customerName, demo });
        files.push(new File([blob], `KVK-${d.prizeCode}.png`, { type: 'image/png' }));
      }
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      const dl = () => files.forEach((f, i) => setTimeout(() => downloadBlob(f, f.name), i * 300));
      if (nav.canShare?.({ files })) await navigator.share({ files, title: 'KVK สอยดาวคริสต์มาส' }).catch(dl);
      else dl();
    } finally { setSaving(false); }
  };

  const close = async (redeem: boolean) => {
    if (busy) return;
    setBusy(true);
    if (!demo && redeem) for (const d of draws) await storage.markRedeemed(d.id, d.staffId);
    if (session && left > 0) onNext({ ...session, used: session.used + draws.length });
    else onDone();
  };

  const p0 = prizeOf(first);
  return (
    <div className={'screen summary' + (multi ? ' multi' : '')}>
      <div className="sum-top">
        <h2>{th.summary.congrats(first.customerName)}</h2>
        {multi ? (
          <>
            <p className="sum-count">{th.summary.gotN(draws.length)}</p>
            <div className="sum-grid" style={{ ['--cols' as string]: draws.length <= 3 ? draws.length : draws.length === 4 ? 2 : 3 }}>
              {draws.map((d) => {
                const p = prizeOf(d);
                return (
                  <div key={d.id} className="sum-item">
                    <div className="cardbox sm"><PrizeCard name={d.prizeName} tier={d.tierAtDraw} template={p?.template} imageId={p?.cardImageId} cond={p?.conditionText} demo={demo} /></div>
                    <span className="code">{d.prizeCode}</span>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="cardbox"><PrizeCard name={first.prizeName} tier={first.tierAtDraw} template={p0?.template} imageId={p0?.cardImageId} cond={p0?.conditionText} demo={demo} /></div>
        )}
      </div>
      <div className="sum-body">
        {demo && <div className="alert soft">{th.summary.demoNote}</div>}
        {multi ? (
          <div className="info">
            {draws.map((d) => (
              <div key={d.id} className="r"><span>{d.prizeName}</span><b>{th.summary.valid} {validOf(d)}</b></div>
            ))}
            <div className="r"><span>{th.summary.cond}</span><b>{th.summary.condDefault(branch.name)}</b></div>
          </div>
        ) : (
          <div className="info">
            <div className="r"><span>{th.summary.code}</span><b className="code">{first.prizeCode}</b></div>
            <div className="r"><span>{th.summary.valid}</span><b>{validOf(first)}</b></div>
            <div className="r"><span>{th.summary.cond}</span><b>{p0?.conditionText || th.summary.condDefault(branch.name)}</b></div>
          </div>
        )}
        <button className="btn btn-outline" onClick={save} disabled={saving}>⤓ {multi ? th.summary.saveAll(draws.length) : th.summary.save}</button>
      </div>
      <div className="staff-bar">
        <div className="lbl">🔒 {th.summary.staffOnly}</div>
        <div className="two">
          <button className="btn btn-red" disabled={busy} onClick={() => close(true)}>{multi ? th.summary.redeemAll : th.summary.redeem}{left > 0 ? ' →' : ''}</button>
          <button className="btn btn-outline" disabled={busy} onClick={() => close(false)}>{multi ? th.summary.keepAll : th.summary.keep}</button>
        </div>
        {left > 0 && <div className="note-dark">{th.summary.next(left)}</div>}
      </div>
    </div>
  );
}
