import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AppData } from '../App';
import type { Draw } from '../data/types';
import type { TreeApi } from '../three/TreeScene';
import type { Session } from './StaffForm';
import { storage } from '../data/dexieStorage';
import { DrawBlocked } from '../data/storage';
import { pick } from '../engine/odds';
import { secureRandom } from '../lib/random';
import { th } from '../i18n/th';

const LIMIT = 30;
export type Pos = { x: number; y: number };

/**
 * S3. One right: tap a star, confirm. Several rights: tap up to N stars and open them all at once
 * (each star is its own draw, all committed before any animation starts).
 */
export default function Pick(p: {
  data: AppData; session: Session; selected: number[]; treeApi: MutableRefObject<TreeApi | null>; pickPos: MutableRefObject<Map<number, Pos>>; demo: boolean;
  onSelect: (slots: number[]) => void; onDrawn: (d: Draw[], from: Pos[]) => void; onAbort: () => void;
}) {
  const s = p.session;
  const maxSel = Math.max(1, s.ticketPrizeId ? 1 : s.rights - s.used);
  const [left, setLeft] = useState(LIMIT);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const lock = useRef(false);
  const selRef = useRef(p.selected);
  selRef.current = p.selected;

  const fillRandom = (have: number[], want: number) => {
    const out = [...have];
    for (let tries = 0; out.length < want && tries < 40; tries++) {
      const f = p.treeApi.current?.randomFront();
      if (f && !out.includes(f.slot)) { out.push(f.slot); p.pickPos.current.set(f.slot, { x: f.x, y: f.y }); }
    }
    return out;
  };

  const confirm = async (slotsArg?: number[]) => {
    const slots = slotsArg ?? selRef.current;
    if (lock.current || slots.length === 0) return;
    lock.current = true; // first press only
    setBusy(true);
    const draws: Draw[] = [];
    try {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (p.demo) {
          const odds = await storage.odds(s.branchId);
          const r = secureRandom(), hit = pick(odds.rows, r);
          if (!hit) throw new DrawBlocked('no_stock');
          const prize = p.data.prizes.find((x) => x.id === hit.prizeId)!;
          draws.push(demoDraw(s, prize.id, prize.name, prize.tier, slot, hit.p, r, i));
        } else {
          draws.push(await storage.performDraw({
            branchId: s.branchId, billNo: s.billNo, billAmount: s.billAmount, customerName: s.customerName, phoneLast4: s.phoneLast4,
            staffId: s.staffId, starSlot: slot, source: s.ticketPrizeId ? 'ticket' : 'web', ticketPrizeId: s.ticketPrizeId ?? undefined, ticketNo: s.ticketNo,
          }));
        }
      }
    } catch (e) {
      if (!draws.length) {
        lock.current = false;
        setBusy(false);
        const code = e instanceof DrawBlocked ? e.code : '';
        setErr(th.staff.blocked[code] ?? String((e as Error).message));
        setTimeout(p.onAbort, 2500);
        return;
      }
      // some stars were drawn before stock ran out: reveal those, the rest stays unused
    }
    const from = draws.map((d) => p.pickPos.current.get(d.starSlot) ?? centerOfStage());
    p.onDrawn(draws, from);
  };

  // 30-second decision timer: then the system completes the choice with front stars
  useEffect(() => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const l = Math.max(0, LIMIT - Math.floor((Date.now() - t0) / 1000));
      setLeft(l);
      if (l === 0) {
        clearInterval(iv);
        const chosen = selRef.current.length ? selRef.current : fillRandom([], 1);
        if (chosen.length) { p.onSelect(chosen); void confirm(chosen); }
      }
    }, 250);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const circ = 2 * Math.PI * 22;
  const n = p.selected.length;
  const label = busy ? th.pick.working : n === 0 ? th.pick.chooseFirst : maxSel === 1 ? th.pick.confirm : th.pick.openN(n);
  return (
    <div className="screen pick">
      <div className="cust-banner">
        <div className="txt">{th.pick.hello(s.customerName)}<br /><b>{th.pick.hasRights(maxSel)}</b></div>
        <div className="timer" aria-label={`${left}`}>
          <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="22" fill="none" stroke="#F3E3E5" strokeWidth="5" />
            <circle cx="26" cy="26" r="22" fill="none" stroke={left <= 10 ? '#E6192B' : '#1F9D55'} strokeWidth="5" strokeLinecap="round"
              strokeDasharray={circ} strokeDashoffset={circ * (1 - left / LIMIT)} style={{ transition: 'stroke-dashoffset .25s linear' }} /></svg>
          <b>{left}</b>
        </div>
      </div>
      <div className="stage-space">
        <div className="hint-pill"><span className="swipe-hand">👆</span>
          {s.ticketPrizeId ? th.pick.hintTicket : maxSel > 1 ? th.pick.hintMulti(maxSel) : th.pick.hint}</div>
      </div>
      <div className="bottom">
        {err ? <div className="alert">{err}</div> : null}
        {maxSel > 1 && (
          <div className="multi-row">
            <span className="sel-count">{th.pick.selected(n, maxSel)}</span>
            {n < maxSel && <button className="btn-mini" disabled={busy} onClick={() => p.onSelect(fillRandom(p.selected, maxSel))}>{th.pick.fillAll}</button>}
            {n > 0 && <button className="btn-mini ghost" disabled={busy} onClick={() => p.onSelect([])}>{th.pick.clear}</button>}
          </div>
        )}
        <button className="btn btn-gold" disabled={n === 0 || busy} onClick={() => void confirm()}>{label}</button>
        <div className="note-light">{th.pick.timeout}</div>
      </div>
    </div>
  );
}

const centerOfStage = () => ({ x: window.innerWidth / 2, y: window.innerHeight * 0.45 });

function demoDraw(s: Session, prizeId: string, prizeName: string, tier: Draw['tierAtDraw'], slot: number, p: number, r: number, i: number): Draw {
  const now = Date.now();
  return {
    id: -1 - i, campaignId: 'demo', branchId: s.branchId, round: 0, billNo: 'DEMO', billNorm: 'DEMO', billAmount: 0, customerName: '', phoneLast4: '',
    staffId: 'demo', prizeId, prizeName, prizeCode: `DEMO-000${i + 1}`, tierAtDraw: tier, valueAtDraw: 0, probabilityAtDraw: p, randomValue: r,
    source: 'web', ticketNo: '', starSlot: slot, status: 'committed', createdAt: now, revealedAt: null, redeemedAt: null, voidReason: null,
    deviceId: 'demo', prevHash: '', hash: '',
  };
}
