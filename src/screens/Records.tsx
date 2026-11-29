import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppData } from '../App';
import type { Draw } from '../data/types';
import { storage, centralProfile } from '../data/store';
import { localDayKey } from '../data/rules';
import { hashPin } from '../lib/pin';
import { fmtDate, fmtDateTime, fmtNum } from '../lib/format';
import { downloadBlob } from '../lib/download';
import { cardPng } from '../ui/PrizeCard';
import { th } from '../i18n/th';

type Tab = 'waiting' | 'today' | 'redeemed' | 'all';

/**
 * Staff records: find a customer's past draws (bill, name, last 4 digits, prize code) and hand over
 * prizes that were kept for later. Needs a staff PIN; every hand-over is logged with that staff id.
 */
export default function Records({ data, onBack }: { data: AppData; onBack: () => void }) {
  const [staffId, setStaffId] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [pinErr, setPinErr] = useState('');
  const [tab, setTab] = useState<Tab>('waiting');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Draw[]>([]);
  const [armed, setArmed] = useState<number | null>(null);
  const [flash, setFlash] = useState('');
  const armTimer = useRef<number | undefined>(undefined);
  // head office sees every branch's records; a branch device only its own
  const branchId = data.device.mode === 'branch' && centralProfile()?.role !== 'hq' ? data.device.branchId : undefined;

  const load = async () => {
    const list = await storage.listDraws({ branchId, q: q.trim() || undefined });
    setRows(list.filter((d) => d.status !== 'committed'));
  };
  useEffect(() => { if (staffId) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [staffId, q]);

  const today = localDayKey(Date.now());
  const shown = useMemo(() => rows.filter((d) =>
    tab === 'all' ? true : tab === 'waiting' ? d.status === 'revealed' : tab === 'redeemed' ? d.status === 'redeemed' : localDayKey(d.createdAt) === today), [rows, tab, today]);
  const waiting = rows.filter((d) => d.status === 'revealed').length;

  const login = () => {
    const s = data.campaign.staffPins.find((x) => x.pinHash === hashPin(pin));
    if (!s) { setPinErr(th.staff.badPin); setPin(''); return; }
    setStaffId(s.id);
  };

  const give = async (d: Draw) => {
    if (armed !== d.id) { // first tap arms, second tap within 3 s confirms
      setArmed(d.id);
      clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setArmed(null), 3000);
      return;
    }
    setArmed(null);
    await storage.markRedeemed(d.id, staffId!);
    setFlash(th.records.given(d.prizeName, d.customerName || d.billNo));
    setTimeout(() => setFlash(''), 3000);
    await load();
  };

  const savePng = async (d: Draw) => {
    const p = data.prizes.find((x) => x.id === d.prizeId);
    const b = data.branches.find((x) => x.id === d.branchId)!;
    const blob = await cardPng({ name: d.prizeName, tier: d.tierAtDraw, template: p?.template, imageId: p?.cardImageId, cond: p?.conditionText, code: d.prizeCode,
      valid: p?.validUntil ? fmtDate(p.validUntil) : '—', branch: b.name, customer: d.customerName });
    downloadBlob(blob, `KVK-${d.prizeCode}.png`);
  };

  return (
    <div className="screen records">
      <div className="s2-head">
        <button className="icon-btn" onClick={onBack} aria-label={th.common.back}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <div><h2>{th.records.title}</h2><p>{th.records.sub}</p></div>
      </div>

      {!staffId ? (
        <div className="form">
          <label className="field"><span className="lbl">{th.staff.pin}</span>
            <input className="input pin-input" type="password" inputMode="numeric" maxLength={4} autoFocus value={pin}
              onChange={(e) => { setPinErr(''); setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && pin.length === 4) login(); }} />
          </label>
          {pinErr && <div className="alert">{pinErr}</div>}
          <button className="btn btn-red" disabled={pin.length !== 4} onClick={login}>{th.records.open}</button>
        </div>
      ) : (
        <>
          <div className="rec-tools">
            <input className="input" placeholder={th.records.search} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
            <div className="seg">
              {(['waiting', 'today', 'redeemed', 'all'] as const).map((k) => (
                <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                  {th.records.tabs[k]}{k === 'waiting' && waiting > 0 ? ` (${waiting})` : ''}
                </button>
              ))}
            </div>
          </div>
          <div className="rec-list">
            {shown.length === 0 && <p className="rec-empty">{th.records.empty}</p>}
            {shown.map((d) => {
              const p = data.prizes.find((x) => x.id === d.prizeId);
              const expired = !!p?.validUntil && new Date(p.validUntil + 'T23:59:59').getTime() < Date.now();
              return (
                <article key={d.id} className={`rec-item t-${d.tierAtDraw} st-${d.status}`}>
                  <div className="rec-main">
                    <div className="rec-top">
                      <span className={`rec-tier tier-${d.tierAtDraw}`}>{th.tierLong[d.tierAtDraw]}</span>
                      <span className={'rec-status st-' + d.status}>{th.status[d.status]}</span>
                    </div>
                    <b className="rec-prize">{d.prizeName}</b>
                    <div className="rec-code">{d.prizeCode}</div>
                    <div className="rec-meta">
                      <span>{d.customerName || '—'}{d.phoneLast4 ? ` · ${d.phoneLast4}` : ''}</span>
                      <span>{th.records.bill} {d.billNo} · {fmtNum(d.billAmount)} ฿</span>
                      <span>{fmtDateTime(d.createdAt)}</span>
                      {p?.validUntil && <span className={expired ? 'bad' : ''}>{expired ? th.records.expired : th.summary.valid} {fmtDate(p.validUntil)}</span>}
                      {d.status === 'redeemed' && d.redeemedAt && <span className="ok">{th.records.givenAt(fmtDateTime(d.redeemedAt))}</span>}
                      {d.status === 'void' && <span className="bad">{d.voidReason}</span>}
                    </div>
                  </div>
                  <div className="rec-actions">
                    {d.status === 'revealed' && (
                      <button className={'btn ' + (armed === d.id ? 'btn-gold' : 'btn-red')} onClick={() => give(d)}>
                        {armed === d.id ? th.records.confirm : th.summary.redeem}
                      </button>
                    )}
                    {d.status !== 'void' && <button className="btn btn-outline" onClick={() => savePng(d)}>⤓ {th.records.png}</button>}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
      {flash && <div className="toast">{flash}</div>}
    </div>
  );
}
