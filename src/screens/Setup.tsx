import { useState } from 'react';
import type { AppData } from '../App';
import type { BranchId } from '../data/types';
import { centralProfile, isCentral, rememberManagerPin, storage } from '../data/store';
import { hashPin } from '../lib/pin';
import { th } from '../i18n/th';

/** First run on a device: pick the branch (locked afterwards) and set PINs. */
export default function Setup({ data, onDone, onConnect }: { data: AppData; onDone: () => void; onConnect: () => void }) {
  const needPins = !data.campaign.adminPinHash;
  const central = isCentral();
  const profile = centralProfile();
  const [mode, setMode] = useState<BranchId | 'demo'>(data.device.branchId);
  const [m1, setM1] = useState('');
  const [m2, setM2] = useState('');
  const [sName, setSName] = useState('');
  const [sPin, setSPin] = useState('');
  const [err, setErr] = useState('');
  const digits = (n: number) => (v: string) => v.replace(/\D/g, '').slice(0, n);
  const ok = !needPins || (m1.length === 6 && m2.length === 6 && sPin.length === 4 && sName.trim());

  const go = async () => {
    if (needPins && m1 !== m2) return setErr(th.setup.pinMismatch);
    try {
      if (needPins) {
        await storage.updateCampaign({ adminPinHash: hashPin(m1), staffPins: [{ id: 'st1', name: sName.trim(), pinHash: hashPin(sPin) }] }, 'setup');
        rememberManagerPin(m1);
      }
      if (central) await storage.setDevice({ setupDone: true }, 'setup'); // the account decides the branch
      else await storage.setDevice(mode === 'demo' ? { mode: 'demo', setupDone: true } : { mode: 'branch', branchId: mode, setupDone: true }, 'setup');
      onDone();
    } catch (e) { setErr(String((e as Error).message)); }
  };

  return (
    <div className="screen setup">
      <h1>{th.setup.title}</h1>
      {central ? (
        <p className="central-badge">{th.central.badge(profile?.label ?? '')}{profile?.role === 'hq' ? ` · ${th.central.hq}` : ''}</p>
      ) : (<>
      <p className="muted">{th.setup.branchQ}</p>
      <div className="choice">
        {data.branches.map((b) => (
          <button key={b.id} className={mode === b.id ? 'on' : ''} onClick={() => setMode(b.id)}><span className="dot" style={{ background: b.color }} />{b.name}</button>
        ))}
        <button className={'wide' + (mode === 'demo' ? ' on' : '')} onClick={() => setMode('demo')}>{th.setup.demo}</button>
      </div>
      <button className="link-btn" onClick={onConnect}>{th.setup.useCentral}</button>
      </>)}
      {needPins && (
        <div className="form">
          <label className="field"><span className="lbl">{th.setup.mgrPin}</span><input className="input" type="password" inputMode="numeric" value={m1} onChange={(e) => setM1(digits(6)(e.target.value))} /></label>
          <label className="field"><span className="lbl">{th.setup.mgrPin2}</span><input className="input" type="password" inputMode="numeric" value={m2} onChange={(e) => setM2(digits(6)(e.target.value))} /></label>
          <div className="row2">
            <label className="field"><span className="lbl">{th.setup.staffName}</span><input className="input" value={sName} onChange={(e) => setSName(e.target.value)} /></label>
            <label className="field"><span className="lbl">{th.setup.staffPin}</span><input className="input" type="password" inputMode="numeric" value={sPin} onChange={(e) => setSPin(digits(4)(e.target.value))} /></label>
          </div>
        </div>
      )}
      {err && <div className="alert">{err}</div>}
      <p className="muted small">{th.setup.a2hs}</p>
      <div className="bottom"><button className="btn btn-red" disabled={!ok} onClick={go}>{th.setup.start}</button></div>
    </div>
  );
}
