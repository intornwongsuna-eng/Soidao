import { useState, type ReactNode } from 'react';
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
const TAB_ICON: Record<Tab, string> = { dash: '📊', prizes: '🎁', cards: '🖼️', settings: '⚙️', logs: '📋', backup: '💾' };
export interface AdminProps { data: AppData; refresh: () => Promise<AppData>; go: (t: Tab) => void }

export default function Admin({ data, refresh, onExit, initialTab = 'dash' }: { data: AppData; refresh: () => Promise<AppData>; onExit: () => void; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const props: AdminProps = { data, refresh, go: setTab };
  const st = data.campaign.status;
  return (
    <div className="admin">
      <header className="adm-head">
        <div><b>{th.admin.title}</b> <span className={'pill st-' + st}>{th.admin.campaignStatus[st]}</span> <small className="ver">v{__APP_VERSION__}</small></div>
        <div className="row-gap">
          <button className="btn-sm head-btn" onClick={async () => { const r = await checkForUpdate(); if (r !== 'updating') alert(r === 'latest' ? th.admin.upToDate(__APP_VERSION__) : th.admin.updateOffline); }}>{th.admin.checkUpdate}</button>
          <button className="btn-sm head-btn exit" onClick={onExit}>← {th.admin.exit}</button>
        </div>
      </header>
      <nav className="adm-tabs">
        {(Object.keys(th.admin.tabs) as Tab[]).map((k) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><span className="tab-ic" aria-hidden>{TAB_ICON[k]}</span>{th.admin.tabs[k]}</button>
        ))}
      </nav>
      <main className="adm-main">
        {tab === 'dash' && <Dashboard {...props} />}
        {tab === 'prizes' && <Prizes {...props} />}
        {tab === 'cards' && <Cards {...props} />}
        {tab === 'settings' && <Settings {...props} />}
        {tab === 'logs' && <Logs {...props} />}
        {tab === 'backup' && <Backup {...props} />}
      </main>
    </div>
  );
}

// ---------- shared admin bits ----------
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
