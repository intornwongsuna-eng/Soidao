import { useEffect, useMemo, useState } from 'react';
import type { AppData } from '../App';
import type { BranchId } from '../data/types';
import { centralProfile, isCentral, signOutCentral, storage } from '../data/store';
import type { Eligibility } from '../data/storage';
import { th } from '../i18n/th';
import { fmtDateTime, fmtNum } from '../lib/format';
import { hashPin } from '../lib/pin';
import { drawsCsv } from '../lib/csv';
import { downloadBlob } from '../lib/download';
import { localDayKey, rightsBreakdown } from '../data/rules';

export interface Session {
  branchId: BranchId;
  billNo: string;
  billAmount: number;
  customerName: string;
  phoneLast4: string;
  staffId: string;
  rights: number;
  used: number;
  ticketPrizeId: string | null;
  ticketNo: string;
}

export default function StaffForm({ data, onCancel, onReady, onRecords, onManage }: { data: AppData; onCancel: () => void; onReady: (s: Session) => void; onRecords: () => void; onManage: () => void }) {
  const { device, campaign, branches, prizes, stock } = data;
  const branch = branches.find((b) => b.id === device.branchId)!;
  const ticket = device.source === 'ticket';
  const [bill, setBill] = useState('');
  const [amountRaw, setAmountRaw] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [ticketPrize, setTicketPrize] = useState('');
  const [ticketNo, setTicketNo] = useState('');
  const [el, setEl] = useState<Eligibility | null>(null);
  const [err, setErr] = useState('');
  const amount = Number(amountRaw.replace(/[^\d]/g, '')) || 0;

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { void storage.checkEligibility(device.branchId, bill || '__empty__', amount).then((e) => live && setEl(e), () => live && setEl({ ok: false, code: 'offline', rights: 0, used: 0, history: [], shortBy: 0 })); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [bill, amount, device.branchId]);

  const ticketOptions = useMemo(() => prizes.filter((p) => p.active)
    .map((p) => ({ p, left: stock.find((s) => s.prizeId === p.id && s.branchId === device.branchId)?.remaining ?? 0 }))
    .filter((x) => x.left > 0), [prizes, stock, device.branchId]);

  const billOk = bill.trim().length > 0;
  const amountOk = amount >= campaign.minSpend;
  const phoneOk = phone === '' || /^\d{4}$/.test(phone);
  const pinOk = /^\d{4}$/.test(pin);
  const blocked = el && !el.ok && el.code !== 'below_min' ? el.code : null;
  const canGo = billOk && amountOk && phoneOk && pinOk && !blocked && (!ticket || ticketPrize) && el?.ok;

  const submit = async () => {
    setErr('');
    const staff = campaign.staffPins.find((s) => s.pinHash === hashPin(pin));
    if (!staff) { setErr(th.staff.badPin); setPin(''); return; }
    let e: Eligibility;
    try { e = await storage.checkEligibility(device.branchId, bill, amount); }
    catch (x) { setErr(String((x as Error).message)); return; }
    if (!e.ok) { setEl(e); return; }
    onReady({
      branchId: device.branchId, billNo: bill.trim(), billAmount: amount, customerName: name.trim(), phoneLast4: phone, staffId: staff.id,
      rights: e.rights, used: e.used, ticketPrizeId: ticket ? ticketPrize : null, ticketNo: ticketNo.trim(),
    });
  };

  const dailyCsv = async () => {
    const day = localDayKey(Date.now());
    const draws = await storage.listDraws({ branchId: device.branchId, day });
    downloadBlob(drawsCsv(draws, branches), `soi-dao-${branch.code}-${day}.csv`);
  };

  const rb = rightsBreakdown(campaign, amount);
  const last = el?.history.filter((h) => h.status !== 'void').slice(-1)[0];
  return (
    <div className="screen staff">
      <div className="s2-head">
        <button className="icon-btn" onClick={onCancel} aria-label={th.common.back}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <div><h2>{th.staff.title}</h2><p>{th.staff.sub(branch.name)}</p></div>
      </div>
      <div className="form">
        <label className="field"><span className="lbl">{th.staff.bill} <em>*</em></span>
          <input className="input" value={bill} onChange={(e) => setBill(e.target.value)} autoComplete="off" autoCapitalize="characters" enterKeyHint="next" />
        </label>
        <label className="field"><span className="lbl">{th.staff.amount} <em>*</em></span>
          <span className="input-wrap">
            <input className={'input' + (amountRaw && !amountOk ? ' bad' : '')} inputMode="numeric" value={amountRaw}
              onChange={(e) => { const n = e.target.value.replace(/[^\d]/g, ''); setAmountRaw(n ? fmtNum(Number(n)) : ''); }} />
            <span className="unit">{th.common.baht}</span>
          </span>
          {amountRaw && (amountOk
            ? <span className="hint ok">{th.staff.ok(fmtNum(campaign.minSpend))}</span>
            : <span className="hint bad">{th.staff.short(fmtNum(campaign.minSpend - amount))}</span>)}
        </label>
        <label className="field"><span className="lbl">{th.staff.name} <span className="opt">{th.staff.nameOpt}</span></span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={40} />
        </label>
        <div className="row2">
          <label className="field"><span className="lbl">{th.staff.phone}</span>
            <input className={'input' + (phoneOk ? '' : ' bad')} inputMode="numeric" maxLength={4} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 4))} />
          </label>
          <label className="field"><span className="lbl">{th.staff.pin} <em>*</em></span>
            <input className="input pin-input" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} autoComplete="off" />
          </label>
        </div>
        {ticket && (
          <div className="row2">
            <label className="field" style={{ flex: 2 }}><span className="lbl">{th.staff.ticketPrize} <em>*</em></span>
              <select className="input" value={ticketPrize} onChange={(e) => setTicketPrize(e.target.value)}>
                <option value="">{th.staff.ticketPick}</option>
                {ticketOptions.map(({ p, left }) => <option key={p.id} value={p.id}>{String(p.order).padStart(2, '0')} · {p.name} ({left})</option>)}
              </select>
            </label>
            <label className="field"><span className="lbl">{th.staff.ticketNo}</span>
              <input className="input" value={ticketNo} onChange={(e) => setTicketNo(e.target.value)} />
            </label>
          </div>
        )}
        {err && <div className="alert">{err}</div>}
      </div>

      <div className={'right-box' + (blocked ? ' bad' : '')}>
        {blocked ? (
          <div>
            <b>{th.staff.blocked[blocked]}</b>
            {blocked === 'dup_bill' && last && <small>{th.staff.dupAt(fmtDateTime(last.createdAt), last.prizeName, last.prizeCode)}</small>}
            {blocked === 'clock' && <small>{th.staff.clock}</small>}
          </div>
        ) : el && amountOk ? (
          <div><b>{el.rights - el.used < el.rights ? th.staff.rightsLeft(el.rights - el.used, el.rights) : th.staff.rights(el.rights)}</b>
            {campaign.maxDrawsPerBill > 1 && <>
              <small>{th.staff.calc(fmtNum(amount), fmtNum(campaign.minSpend), rb.raw)}</small>
              {rb.capped ? <small>{th.staff.capped(campaign.maxDrawsPerBill)}</small> : rb.toNext > 0 && <small>{th.staff.toNext(fmtNum(rb.toNext))}</small>}
            </>}
            {billOk && el.used === 0 && <small>{th.staff.billNew}</small>}</div>
        ) : <div><small>{th.staff.rule(campaign.maxDrawsPerBill, fmtNum(campaign.minSpend))}</small></div>}
      </div>

      <div className="bottom">
        <button className="btn btn-red" disabled={!canGo} onClick={submit}>{th.staff.handOver}</button>
        <div className="link-row">
          <button className="btn btn-link" onClick={onRecords}>{th.staff.records}</button>
          <button className="btn btn-link" onClick={dailyCsv}>{th.staff.dailyCsv}</button>
          <button className="btn btn-link" onClick={onManage}>{th.staff.manage}</button>
        </div>
        {isCentral() && (
          <div className="account-line">
            <span>{th.central.signedInAs(centralProfile()?.label ?? '')}</span>
            <button className="btn btn-link" onClick={async () => { if (!confirm(th.central.logoutQ(centralProfile()?.label ?? ''))) return; await signOutCentral(); location.reload(); }}>{th.central.logout}</button>
          </div>
        )}
        <div className="ver-line">v{__APP_VERSION__}</div>
      </div>
    </div>
  );
}
