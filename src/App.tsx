import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { centralProfile, isCentral, NeedLogin, storage } from './data/store';
import type { Branch, BranchId, Campaign, DeviceConfig, Draw, Prize, Stock } from './data/types';
import { hasWebGL, keepAwake, perfTier, persistStorage, reducedMotion } from './ui/device';
import { setMuted, sfx, unlockAudio } from './ui/sound';
import { th } from './i18n/th';
import type { TreeApi } from './three/TreeScene';
import Tree2D from './three/Tree2D';
import Backdrop from './ui/Backdrop';
import ErrorBoundary from './ui/ErrorBoundary';
import { applyUpdate, justOpened, onUpdateReady, updateReady } from './ui/update';
import { MAX_STARS } from './data/rules';
import Idle from './screens/Idle';
import StaffForm, { type Session } from './screens/StaffForm';
import Pick, { type Pos } from './screens/Pick';
import Records from './screens/Records';
import Reveal from './screens/Reveal';
import Summary from './screens/Summary';
import OddsSheet from './screens/OddsSheet';
import Setup from './screens/Setup';
import Connect from './screens/Connect';
import { ManagerPin } from './ui/PinPad';

const TreeScene = lazy(() => import('./three/TreeScene'));
const Admin = lazy(() => import('./admin/Admin'));
type Tab = 'dash' | 'prizes' | 'cards' | 'settings' | 'logs' | 'backup';

export type Screen =
  | { name: 'loading' }
  | { name: 'setup' }
  | { name: 'connect'; signedOut: boolean }
  | { name: 'idle' }
  | { name: 'staff' }
  | { name: 'pick'; session: Session }
  | { name: 'reveal'; draws: Draw[]; from: Pos[] | null; session: Session | null; demo: boolean }
  | { name: 'summary'; draws: Draw[]; session: Session | null; demo: boolean }
  | { name: 'records' }
  | { name: 'admin'; tab?: Tab };

export interface AppData { device: DeviceConfig; campaign: Campaign; branches: Branch[]; prizes: Prize[]; stock: Stock[] }

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [screen, setScreen] = useState<Screen>({ name: 'loading' });
  const [view, setView] = useState<BranchId>('b3');
  const [selected, setSelected] = useState<number[]>([]);
  const [removed, setRemoved] = useState<{ index: number; slots: number[]; nonce: number } | null>(null);
  const [oddsOpen, setOddsOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState<false | Tab>(false);
  const [fatal, setFatal] = useState('');
  const treeApi = useRef<TreeApi | null>(null);
  const pickPos = useRef(new Map<number, Pos>());
  if (import.meta.env.DEV) (window as unknown as { __tree: typeof treeApi }).__tree = treeApi; // test hook, dev builds only
  const perf = useMemo(perfTier, []);
  const gl = useMemo(hasWebGL, []);
  const reduced = useMemo(reducedMotion, []);

  const refresh = useCallback(async () => {
    const [device, campaign, branches, prizes, stock] = await Promise.all([
      storage.getDevice(), storage.getCampaign(), storage.listBranches(), storage.listPrizes(), storage.listStock(),
    ]);
    setMuted(!device.soundOn);
    const d = { device, campaign, branches, prizes, stock };
    setData(d);
    return d;
  }, []);

  // ---------- boot: seed, persist, resume an unrevealed draw ----------
  useEffect(() => {
    (async () => {
      try {
        await storage.init();
        const d = await refresh();
        void persistStorage();
        setView(d.device.branchId);
        // also when the central database has no manager PIN yet (a device that was set up before it joined)
        if (!d.device.setupDone || !d.campaign.adminPinHash) return setScreen({ name: 'setup' });
        const pending = await storage.pendingReveals();
        if (pending.length) {
          setView(pending[0].branchId);
          return setScreen({ name: 'reveal', draws: pending, from: null, session: null, demo: false });
        }
        setScreen({ name: 'idle' });
      } catch (e) {
        if (e instanceof NeedLogin) return setScreen({ name: 'connect', signedOut: true });
        setFatal(String((e as Error)?.message ?? e));
      }
    })();
  }, [refresh]);

  // ---------- wake lock, first-tap audio, back-button trap ----------
  useEffect(() => {
    const first = () => { unlockAudio(); void keepAwake(); };
    const vis = () => { if (document.visibilityState === 'visible') void keepAwake(); };
    window.addEventListener('pointerdown', first);
    document.addEventListener('visibilitychange', vis);
    history.pushState({ trap: 1 }, '', location.href);
    const pop = () => history.pushState({ trap: 1 }, '', location.href);
    window.addEventListener('popstate', pop);
    return () => { window.removeEventListener('pointerdown', first); document.removeEventListener('visibilitychange', vis); window.removeEventListener('popstate', pop); };
  }, []);

  useEffect(() => { if (screen.name === 'idle') { sfx.chime(); setSelected([]); } }, [screen.name]);

  // central database: other devices change stock, so the idle tree re-reads it every 30 s
  useEffect(() => {
    if (!isCentral() || screen.name !== 'idle') return;
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh().catch(() => undefined); }, 30_000);
    return () => clearInterval(t);
  }, [screen.name, refresh]);

  // apply a downloaded update only while the tree screen sits idle (never mid-draw)
  const [hasUpdate, setHasUpdate] = useState(updateReady());
  useEffect(() => onUpdateReady(() => setHasUpdate(true)), []);
  useEffect(() => {
    if (!hasUpdate || oddsOpen || pinOpen) return;
    const safe = screen.name === 'idle' || screen.name === 'setup' || (screen.name === 'loading' && justOpened());
    if (!safe) return;
    const t = window.setTimeout(applyUpdate, justOpened() ? 300 : 1500);
    return () => clearTimeout(t);
  }, [hasUpdate, screen.name, oddsOpen, pinOpen]);

  const counts = useMemo(() => {
    if (!data) return [];
    const active = new Set(data.prizes.filter((p) => p.active).map((p) => p.id));
    return data.branches.map((b) => Math.min(data.campaign.visibleStars, MAX_STARS, data.stock.filter((s) => s.branchId === b.id && active.has(s.prizeId)).reduce((a, s) => a + s.remaining, 0)));
  }, [data]);
  const remainingOf = useCallback((b: BranchId) => {
    if (!data) return 0;
    const active = new Set(data.prizes.filter((p) => p.active).map((p) => p.id));
    return data.stock.filter((s) => s.branchId === b && active.has(s.prizeId)).reduce((a, s) => a + s.remaining, 0);
  }, [data]);

  if (fatal) return (
    <div className="fatal"><h2>{th.common.error}</h2><p>{fatal}</p>
      <button className="btn btn-white" style={{ maxWidth: 320, margin: '16px auto 0' }} onClick={() => location.reload()}>{th.common.retry}</button></div>
  );
  if (screen.name === 'connect') return <Connect signedOut={screen.signedOut} onCancel={() => setScreen({ name: 'setup' })} />;
  if (!data || screen.name === 'loading') return <div className="boot"><div className="boot-star">★</div><p>{th.common.loading}</p></div>;

  const { device, campaign, branches } = data;
  const viewIndex = Math.max(0, branches.findIndex((b) => b.id === view));
  const demo = device.mode === 'demo';
  const showTree = ['idle', 'pick', 'staff', 'records', 'reveal', 'summary'].includes(screen.name);
  const treeLive = screen.name === 'idle' || screen.name === 'pick';

  if (screen.name === 'setup') return <Setup data={data} onConnect={() => setScreen({ name: 'connect', signedOut: false })} onDone={async () => { const d = await refresh(); setView(d.device.branchId); setScreen({ name: 'idle' }); }} />;
  if (screen.name === 'admin') {
    return (
      <Suspense fallback={<div className="boot"><p>{th.common.loading}</p></div>}>
        <Admin data={data} refresh={refresh} initialTab={screen.tab} onExit={async () => { const d = await refresh(); setView(d.device.branchId); setScreen({ name: 'idle' }); }} />
      </Suspense>
    );
  }

  // tap toggles a star; with one right a new tap replaces the choice, with several it adds up to the number of rights
  const maxSel = screen.name === 'pick' ? Math.max(1, screen.session.ticketPrizeId ? 1 : screen.session.rights - screen.session.used) : 1;
  const onPick = (slot: number, x: number, y: number) => {
    if (screen.name !== 'pick') return;
    pickPos.current.set(slot, { x, y });
    sfx.tap();
    setSelected((cur) => (cur.includes(slot) ? cur.filter((s) => s !== slot) : maxSel === 1 ? [slot] : cur.length < maxSel ? [...cur, slot] : cur));
  };

  return (
    <div className={'app scr-' + screen.name + (demo ? ' is-demo' : '') + (campaign.showOdds ? ' odds-side' : '')}>
      <Backdrop />
      {showTree && (
        <div className={'stage-layer' + (treeLive ? '' : ' stage-dim')} aria-hidden={!treeLive}>
          {gl ? (
            <ErrorBoundary fallback={<Tree2D count={counts[viewIndex] ?? 0} pickEnabled={screen.name === 'pick'} selectedSlots={selected} onPick={onPick} api={treeApi} />}>
            <Suspense fallback={null}>
              <TreeScene branches={branches} activeIndex={viewIndex} counts={counts} pickEnabled={screen.name === 'pick'}
                selectedSlots={selected} removed={removed} onPick={onPick} perf={perf} reduced={reduced} api={treeApi} paused={!treeLive} />
            </Suspense>
            </ErrorBoundary>
          ) : (
            <Tree2D count={counts[viewIndex] ?? 0} pickEnabled={screen.name === 'pick'} selectedSlots={selected} onPick={onPick} api={treeApi} />
          )}
        </div>
      )}

      {screen.name === 'idle' && (
        <Idle data={data} view={view} setView={setView} remaining={remainingOf(view)} anyBranch={centralProfile()?.role === 'hq'}
          onStart={async () => {
            if (demo) return setScreen({ name: 'pick', session: demoSession(view) });
            // head office draws for the branch shown on the tree
            if (centralProfile()?.role === 'hq' && view !== device.branchId) { await storage.setDevice({ branchId: view }); await refresh(); }
            setScreen({ name: 'staff' });
          }}
          onOdds={() => setOddsOpen(true)} onAdmin={() => setPinOpen('dash')}
          onToggleSound={async () => { await storage.setDevice({ soundOn: !device.soundOn }); await refresh(); }} />
      )}

      {screen.name === 'staff' && (
        <StaffForm data={data} onCancel={() => setScreen({ name: 'idle' })} onRecords={() => setScreen({ name: 'records' })} onManage={() => setPinOpen('prizes')}
          onReady={(session) => { setView(device.branchId); setSelected([]); pickPos.current.clear(); setScreen({ name: 'pick', session }); }} />
      )}

      {screen.name === 'records' && (
        <Records data={data} onBack={async () => { await refresh(); setScreen({ name: 'staff' }); }} />
      )}

      {screen.name === 'pick' && (
        <Pick data={data} session={screen.session} selected={selected} treeApi={treeApi} pickPos={pickPos} demo={demo}
          onSelect={(slots) => setSelected(slots)}
          onDrawn={(draws, from) => setScreen({ name: 'reveal', draws, from, session: screen.session, demo })}
          onAbort={async () => { await refresh(); setScreen({ name: 'idle' }); }} />
      )}

      {screen.name === 'reveal' && (
        <Reveal data={data} draws={screen.draws} from={screen.from} demo={screen.demo} reduced={reduced}
          onDone={async () => {
            const ds = screen.draws;
            if (!screen.demo) for (const d of ds) await storage.markRevealed(d.id);
            setRemoved({ index: Math.max(0, branches.findIndex((b) => b.id === ds[0].branchId)), slots: ds.map((d) => d.starSlot), nonce: Date.now() });
            setSelected([]);
            await refresh();
            setScreen({ name: 'summary', draws: ds.map((d) => ({ ...d, status: screen.demo ? 'committed' : 'revealed' })), session: screen.session, demo: screen.demo });
          }} />
      )}

      {screen.name === 'summary' && (
        <Summary data={data} draws={screen.draws} session={screen.session} demo={screen.demo}
          onNext={(session) => { setSelected([]); pickPos.current.clear(); setScreen({ name: 'pick', session }); }}
          onDone={async () => { await refresh(); setScreen({ name: 'idle' }); }} />
      )}

      {oddsOpen && <OddsSheet data={data} branchId={view} onClose={() => setOddsOpen(false)} />}
      {pinOpen && <ManagerPin onCancel={() => setPinOpen(false)} title={pinOpen === 'prizes' ? th.staff.managePin : undefined} onOk={async () => { const tab = pinOpen || 'dash'; setPinOpen(false); await storage.audit('manager', 'admin.enter', 'admin', null, { tab }); setScreen({ name: 'admin', tab }); }} />}
      <div className="rotate-msg"><span>⟲</span>{th.rotate}</div>
    </div>
  );
}

function demoSession(branchId: BranchId): Session {
  return { branchId, billNo: 'DEMO', billAmount: 0, customerName: '', phoneLast4: '', staffId: 'demo', rights: 1, used: 0, ticketPrizeId: null, ticketNo: '' };
}
