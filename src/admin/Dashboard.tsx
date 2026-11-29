import { useEffect, useState } from 'react';
import type { AdminProps } from './Admin';
import { Card, PageHead } from './Admin';
import { centralProfile, storage, isCentral } from '../data/store';
import type { ChainReport } from '../data/storage';
import type { Draw, Tier } from '../data/types';
import { evenPhases, localDayKey } from '../data/rules';
import { fmtDateTime, fmtNum } from '../lib/format';
import { drawsCsv } from '../lib/csv';
import { downloadBlob, downloadJson, stamp } from '../lib/download';
import { th } from '../i18n/th';

/** Overview: go-live button while practising, today / total per branch, stock by tier, gold winners, things to look after. */
export default function Dashboard({ data, go, refresh }: AdminProps) {
  const [draws, setDraws] = useState<Draw[]>([]);
  const [chain, setChain] = useState<ChainReport | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [lastAt, setLastAt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void storage.listDraws().then(setDraws);
    void storage.verifyChains().then(setChain);
    void storage.lastDrawAt().then(setLastAt);
    void navigator.storage?.estimate?.().then((e) => e.quota && setUsage((e.usage ?? 0) / e.quota));
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [data]);

  const today = localDayKey(Date.now());
  const { branches, stock, prizes, device, campaign } = data;
  const tierOf = new Map(prizes.map((p) => [p.id, p.tier]));
  const practiceDraws = draws.length; // current-round draws while the campaign is still a draft are practice
  const warns: string[] = [];
  if (!device.lastBackupAt || Date.now() - device.lastBackupAt > 24 * 3600_000) warns.push(th.admin.warn.backup);
  const central = isCentral();
  if (!central && usage !== null && usage > 0.9) warns.push(th.admin.warn.storage);
  if (chain && !chain.ok) warns.push(th.admin.warn.chain);
  if (lastAt && Date.now() < lastAt - 60_000) warns.push(th.admin.warn.clock);
  if (!central && persisted === false) warns.push(th.admin.warn.persist); // central: data lives on the server
  if (!campaign.adApprovalNo || !campaign.permitNo) warns.push(th.admin.warn.permits);
  for (const b of branches) {
    const st = stock.filter((s) => s.branchId === b.id);
    const init = st.reduce((a, s) => a + s.initial, 0), rem = st.reduce((a, s) => a + s.remaining, 0);
    if (init && rem / init < 0.1) warns.push(th.admin.warn.lowStock(b.name, `${rem}/${init}`));
  }
  const gold = draws.filter((d) => d.tierAtDraw === 'gold' && d.status !== 'void');

  // One step from practice to real use: back up, clear practice results on every branch, switch to live.
  const goLive = async () => {
    const msg = practiceDraws > 0
      ? th.admin.golive.confirmWithPractice(practiceDraws)
      : th.admin.golive.confirm;
    if (!confirm(msg)) return;
    setBusy(true);
    try {
      // central database: this device may not see other branches' practice results, so always clear all
      if (practiceDraws > 0 || isCentral()) {
        downloadJson(await storage.exportBackup(), `soi-dao-before-live-${device.deviceId}-${stamp()}.json`);
        await storage.setDevice({ lastBackupAt: Date.now() });
        await storage.resetAll('manager');
      }
      const start = Math.max(Date.now(), campaign.startAt);
      await storage.updateCampaign({
        status: 'live', startAt: start,
        ...(campaign.pacing.enabled ? { pacing: { ...campaign.pacing, phases: evenPhases(start, campaign.endAt, campaign.pacing.phases.length || 4) } } : {}),
      }, 'manager', 'เริ่มใช้งานจริงจากหน้าภาพรวม');
      await refresh();
      alert(th.admin.golive.done);
    } catch (e) { alert(String((e as Error).message)); }
    finally { setBusy(false); }
  };

  return (
    <div className="adm-grid">
      <PageHead title={th.admin.tabs.dash} desc={th.admin.pages.dash} />
      {campaign.status === 'draft' && (
        <section className="adm-card golive">
          <div>
            <h3>🧪 {th.admin.golive.title}</h3>
            <p>{th.admin.golive.body}</p>
            {practiceDraws > 0 && <p className="muted small">{th.admin.golive.practiceCount(practiceDraws)}</p>}
            <p className="muted small">{isCentral() ? th.admin.golive.central : th.admin.golive.perDevice}</p>
          </div>
          <button className="btn btn-red golive-btn" disabled={busy} onClick={goLive}>{busy ? th.common.loading : th.admin.golive.button}</button>
        </section>
      )}
      {campaign.status === 'live' && (
        <section className="adm-card live-ok"><b>✅ {th.admin.golive.liveNow}</b><span className="muted small">{th.admin.golive.liveSince(fmtDateTime(campaign.startAt), fmtDateTime(campaign.endAt))}</span></section>
      )}

      {warns.length > 0 && (
        <Card title={th.admin.dash.todo}>
          <ul className="warns">{warns.map((w) => <li key={w}>⚠ {w}</li>)}</ul>
          <div className="row-end">
            <button className="btn-sm" onClick={() => go('backup')}>{th.admin.dash.toBackup}</button>
            {(!campaign.adApprovalNo || !campaign.permitNo) && <button className="btn-sm" onClick={() => go('settings')}>{th.admin.dash.toSettings}</button>}
          </div>
        </Card>
      )}

      <Card title={th.admin.dash.perBranch} right={
        <button className="btn-sm" onClick={async () => downloadBlob(drawsCsv(await storage.listDraws({ day: today }), branches), `soi-dao-all-${today}.csv`)}>⤓ {th.admin.dash.todayReportShort}</button>}>
        <div className="adm2-stats">
          {branches.filter((b) => !central || centralProfile()?.role === 'hq' || b.id === device.branchId).map((b) => {
            const bd = draws.filter((d) => d.branchId === b.id && d.status !== 'void');
            const st = stock.filter((s) => s.branchId === b.id);
            const byTier = (t: Tier) => st.filter((s) => tierOf.get(s.prizeId) === t).reduce((a, s) => a + s.remaining, 0);
            const init = st.reduce((a, s) => a + s.initial, 0), rem = st.reduce((a, s) => a + s.remaining, 0);
            const mine = b.id === device.branchId && device.mode === 'branch';
            return (
              <div key={b.id} className={'adm2-stat' + (mine ? ' mine' : '')}>
                <div className="name"><span>{b.name}</span>{mine && <span className="adm2-tag gold">{th.admin.dash.thisDevice}</span>}</div>
                <div className="nums">
                  <span><b>{bd.filter((d) => localDayKey(d.createdAt) === today).length}</b>{th.admin.dash.today}</span>
                  <span><b>{bd.length}</b>{th.admin.dash.total}</span>
                  <span><b>{rem}</b>{th.admin.dash.leftOf(init)}</span>
                </div>
                <div className="adm2-bar" aria-hidden><i style={{ width: `${init ? (rem / init) * 100 : 0}%` }} /></div>
                <div className="adm2-tiers"><span>🟡 {byTier('gold')}</span><span>⚪ {byTier('silver')}</span><span>🟢 {byTier('green')}</span></div>
              </div>
            );
          })}
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>{th.admin.dash.onlyThisDevice}</p>
      </Card>

      <Card title={th.admin.dash.goldWinners(gold.length)}>
        {gold.length === 0 ? <p className="muted">{th.admin.dash.none}</p> : (
          <div className="adm2-list" style={{ display: 'flex' }}>
            {gold.map((d) => (
              <div key={d.id} className="adm2-row t-gold">
                <div className="main"><span className="title">{d.prizeName}</span>
                  <span className="sub">{d.customerName || '—'}{d.phoneLast4 ? ` · ${d.phoneLast4}` : ''} · {branches.find((b) => b.id === d.branchId)?.name} · {fmtDateTime(d.createdAt)}</span></div>
                <div className="side"><span className="mono">{d.prizeCode}</span></div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={th.admin.dash.system}>
        <ul className="kv">
          <li><span>{th.admin.dash.dataCheck}</span><b className={chain?.ok ? 'ok' : 'bad'}>{chain ? (chain.ok ? th.admin.dash.dataOk(fmtNum(chain.draws)) : th.admin.dash.dataBad) : '…'}</b></li>
          <li><span>{th.admin.dash.lastBackup}</span><b>{device.lastBackupAt ? fmtDateTime(device.lastBackupAt) : th.admin.dash.never}</b></li>
          <li><span>{th.admin.dash.space}</span><b>{usage === null ? '—' : (usage * 100).toFixed(1) + '%'}</b></li>
          <li><span>{th.admin.dash.installed}</span><b>{persisted === null ? '—' : persisted ? th.admin.dash.yes : th.admin.dash.notYet}</b></li>
          <li><span>{th.admin.dash.device}</span><b>{device.mode === 'demo' ? th.admin.dash.demoDevice : th.admin.dash.branchDevice(branches.find((b) => b.id === device.branchId)?.name ?? '')} · {device.source === 'ticket' ? th.admin.dash.srcTicket : th.admin.dash.srcWeb}</b></li>
          <li><span>{th.admin.dash.period}</span><b>{fmtDateTime(campaign.startAt)} – {fmtDateTime(campaign.endAt)}</b></li>
          <li><span>{th.admin.dash.version}</span><b>v{__APP_VERSION__}</b></li>
        </ul>
      </Card>
    </div>
  );
}
