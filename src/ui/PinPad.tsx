import { useEffect, useState } from 'react';
import { rememberManagerPin, storage } from '../data/store';
import { hashPin } from '../lib/pin';
import { th } from '../i18n/th';

interface Lock { fails: number; until: number }

/** Manager PIN (6 digits). 5 wrong tries lock the pad for 5 minutes. */
export function ManagerPin({ title, onOk, onCancel }: { title?: string; onOk: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [lock, setLock] = useState<Lock>({ fails: 0, until: 0 });
  useEffect(() => { void storage.getMeta<Lock>('pinLock').then((l) => l && setLock(l)); }, []);
  const locked = lock.until > Date.now();

  const press = async (d: string) => {
    if (locked) return;
    const next = (pin + d).slice(0, 6);
    setPin(next);
    setErr('');
    if (next.length < 6) return;
    const c = await storage.getCampaign();
    if (c.adminPinHash && hashPin(next) === c.adminPinHash) {
      await storage.setMeta('pinLock', { fails: 0, until: 0 });
      rememberManagerPin(next);
      onOk();
    } else {
      const fails = lock.fails + 1;
      const l = fails >= 5 ? { fails: 0, until: Date.now() + 5 * 60_000 } : { fails, until: 0 };
      setLock(l);
      await storage.setMeta('pinLock', l);
      await storage.audit('unknown', 'admin.pinFail', 'admin', null, { fails }, '');
      setErr(th.pin.wrong);
      setPin('');
    }
  };
  return (
    <div className="modal-back" onClick={onCancel}>
      <div className="pinpad" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title ?? th.pin.manager}>
        <h3>{title ?? th.pin.manager}</h3>
        <div className="pin-dots">{Array.from({ length: 6 }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <div className="pin-err">{locked ? th.pin.locked(Math.ceil((lock.until - Date.now()) / 60000)) : err}</div>
        <Keypad onKey={press} onDel={() => setPin(pin.slice(0, -1))} disabled={locked} />
        <button className="btn btn-ghost-dark" onClick={onCancel}>{th.common.cancel}</button>
      </div>
    </div>
  );
}

export function Keypad({ onKey, onDel, disabled }: { onKey: (d: string) => void; onDel: () => void; disabled?: boolean }) {
  return (
    <div className="keypad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) =>
        k === '' ? <span key={i} /> : (
          <button key={i} disabled={disabled} onClick={() => (k === '⌫' ? onDel() : onKey(k))} aria-label={k === '⌫' ? 'ลบ' : k}>{k}</button>
        ))}
    </div>
  );
}
