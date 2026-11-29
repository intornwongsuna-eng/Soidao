import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppData } from '../App';
import { th } from '../i18n/th';
import { checkForUpdate } from '../ui/update';
import Dashboard from './Dashboard';
import Prizes from './Prizes';
import Cards from './Cards';
import Settings from './Settings';
import Logs from './Logs';
import Backup from './Backup';

export type Tab = 'dash' | 'prizes' | 'cards' | 'settings' | 'logs' | 'backup';
const TABS: Tab[] = ['dash', 'prizes', 'logs', 'settings', 'cards', 'backup'];
const TAB_ICON: Record<Tab, string> = { dash: '📊', prizes: '🎁', cards: '🖼️', settings: '⚙️', logs: '📋', backup: '💾' };
export interface AdminProps { data: AppData; refresh: () => Promise<AppData>; go: (t: Tab) => void }

/**
 * Back-office shell. Phones: compact header + bottom menu bar. Tablet landscape / desktop: side menu.
 * Every page starts with the same PageHead (title, one-line help, actions) so pages look alike.
 */
export default function Admin({ data, refresh, onExit, initialTab = 'dash' }: { data: AppData; refresh: () => Promise<AppData>; onExit: () => void; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const mainRef = useRef<HTMLElement>(null);
  const go = (t: Tab) => { setTab(t); mainRef.current?.scrollTo({ top: 0 }); };
  const props: AdminProps = { data, refresh, go };
  const st = data.campaign.status;
  const checkUpdate = async () => {
    const r = await checkForUpdate();
    if (r !== 'updating') alert(r === 'latest' ? th.admin.upToDate(__APP_VERSION__) : th.admin.updateOffline);
  };
  return (
    <div className="admin adm2">
      <header className="adm2-head">
        <div className="adm2-brand">
          <b>{th.admin.title}</b>
          <span className={'pill st-' + st}>{th.admin.campaignStatus[st]}</span>
        </div>
        <div className="adm2-head-actions">
          <button className="adm2-icon" onClick={checkUpdate} title={th.admin.checkUpdate} aria-label={th.admin.checkUpdate}>⟳<span className="lbl">{th.admin.checkUpdate}</span></button>
          <button className="adm2-exit" onClick={onExit}>{th.admin.exitShort}</button>
        </div>
      </header>
      <div className="adm2-body">
        <nav className="adm2-nav" aria-label="เมนูหลังบ้าน">
          {TABS.map((k) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => go(k)} aria-current={tab === k ? 'page' : undefined}>
              <span className="ic" aria-hidden>{TAB_ICON[k]}</span>
              <span className="full">{th.admin.tabs[k]}</span>
              <span className="short">{th.admin.tabsShort[k]}</span>
            </button>
          ))}
        </nav>
        <main className="adm2-main" ref={mainRef}>
          <div className="adm2-page">
            {tab === 'dash' && <Dashboard {...props} />}
            {tab === 'prizes' && <Prizes {...props} />}
            {tab === 'cards' && <Cards {...props} />}
            {tab === 'settings' && <Settings {...props} />}
            {tab === 'logs' && <Logs {...props} />}
            {tab === 'backup' && <Backup {...props} />}
          </div>
        </main>
      </div>
    </div>
  );
}

// ---------- shared admin bits ----------
/** Title + one-line help + main action(s) at the top of every page. */
export function PageHead({ title, desc, children }: { title: string; desc?: string; children?: ReactNode }) {
  return (
    <div className="adm2-pagehead">
      <div><h2>{title}</h2>{desc && <p>{desc}</p>}</div>
      {children && <div className="adm2-pageactions">{children}</div>}
    </div>
  );
}

/** "⋯" menu for secondary actions, closes on outside click. */
export function MoreMenu({ children, label = 'เพิ่มเติม' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="adm2-more" ref={ref}>
      <button className="btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>⋯ {label}</button>
      {open && <div className="adm2-more-pop" onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

/** Single-line, horizontally scrollable filter chips. */
export function Chips<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="adm2-chips" role="tablist">
      {options.map((o) => <button key={o.id} role="tab" aria-selected={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

export function Card({ title, children, right }: { title?: string; children: ReactNode; right?: ReactNode }) {
  return <section className="adm-card">{(title || right) && <div className="adm-card-h"><h3>{title}</h3>{right}</div>}{children}</section>;
}

/** Modal asking for a reason (required once the campaign is live). Resolves null on cancel. */
export function useReason() {
  const [state, setState] = useState<{ title: string; resolve: (v: string | null) => void } | null>(null);
  const [text, setText] = useState('');
  const ask = (title: string) => new Promise<string | null>((resolve) => { setText(''); setState({ title, resolve }); });
  const dialog = state && (
    <div className="modal-back">
      <div className="modal">
        <h3>{state.title}</h3>
        <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        <div className="row-end">
          <button className="btn-sm" onClick={() => { state.resolve(null); setState(null); }}>{th.common.cancel}</button>
          <button className="btn-sm primary" disabled={!text.trim()} onClick={() => { state.resolve(text.trim()); setState(null); }}>{th.common.confirm}</button>
        </div>
      </div>
    </div>
  );
  return { ask, dialog };
}

/** Reason only when live/closed; draft edits need none. */
export async function reasonIfLive(data: AppData, ask: (t: string) => Promise<string | null>) {
  if (data.campaign.status === 'draft') return '';
  return ask(th.admin.reasonPrompt);
}

export function Toast({ msg }: { msg: string }) { return msg ? <div className="toast">{msg}</div> : null; }
