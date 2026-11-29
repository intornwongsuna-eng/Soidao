import { useEffect, useState } from 'react';
import type { AdminProps } from './Admin';
import { Card } from './Admin';
import { storage } from '../data/dexieStorage';
import type { ChainReport } from '../data/storage';
import type { Draw, Tier } from '../data/types';
import { localDayKey } from '../data/rules';
import { fmtDateTime, fmtNum } from '../lib/format';
import { drawsCsv } from '../lib/csv';
import { downloadBlob } from '../lib/download';
import { th } from '../i18n/th';

/** A1: today / total per branch, stock by tier, gold winners, warnings. Read-only. */
export default function Dashboard({ data, go }: AdminProps) {
  const [draws, setDraws] = useState<Draw[]>([]);
  const [chain, setChain] = useState<ChainReport | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [lastAt, setLastAt] = useState(0);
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
  const warns: string[] = [];
  if (campaign.status === 'draft') warns.push(th.admin.warn.draft);
  if (!device.lastBackupAt || Date.now() - device.lastBackupAt > 24 * 3600_000) warns.push(th.admin.warn.backup);
  if (usage !== null && usage > 0.9) warns.push(th.admin.warn.storage);
  if (chain && !chain.ok) warns.push(th.admin.warn.chain);
  if (lastAt && Date.now() < lastAt - 60_000) warns.push(th.admin.warn.clock);
  if (persisted === false) warns.push(th.admin.warn.persist);
  for (const b of branches) {
    const st = stock.filter((s) => s.branchId === b.id);
    const init = st.reduce((a, s) => a + s.initial, 0), rem = st.reduce((a, s) => a + s.remaining, 0);
    if (init && rem / init < 0.1) warns.push(th.admin.warn.lowStock(b.name, `${rem}/${init}`));
  }
  const gold = draws.filter((d) => d.tierAtDraw === 'gold' && d.status !== 'void');

  return (
    <div className="adm-grid">
      {warns.length > 0 && (
        <Card title="คำเตือน">
          <ul className="warns">{warns.map((w) => <li key={w}>⚠ {w}</li>)}</ul>
          <div className="row-end"><button className="btn-sm" onClick={() => go('backup')}>ไปหน้าสำรองข้อมูล</button></div>
        </Card>
      )}
      <Card title="ภาพรวมต่อสาขา (รอบปัจจุบัน)" right={
        <button className="btn-sm" onClick={async () => downloadBlob(drawsCsv(await storage.listDraws({ day: today }), branches), `soi-dao-all-${today}.csv`)}>CSV วันนี้</button>}>
        <table className="tbl">
          <thead><tr><th>สาขา</th><th>วันนี้</th><th>ทั้งหมด</th><th>ทอง</th><th>เงิน</th><th>เขียว</th><th>คงเหลือ</th></tr></thead>
          <tbody>
            {branches.map((b) => {
              const bd = draws.filter((d) => d.branchId === b.id && d.status !== 'void');
              const st = stock.filter((s) => s.branchId === b.id);
              const byTier = (t: Tier) => st.filter((s) => tierOf.get(s.prizeId) === t).reduce((a, s) => a + s.remaining, 0);
              const init = st.reduce((a, s) => a + s.initial, 0), rem = st.reduce((a, s) => a + s.remaining, 0);
              return (
                <tr key={b.id} className={b.id === device.branchId ? 'mine' : ''}>
                  <td>{b.name}{b.id === device.branchId && device.mode === 'branch' ? ' (เครื่องนี้)' : ''}</td>
                  <td>{bd.filter((d) => localDayKey(d.createdAt) === today).length}</td>
                  <td>{bd.length}</td><td>{byTier('gold')}</td><td>{byTier('silver')}</td><td>{byTier('green')}</td>
                  <td>{rem}/{init}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">แต่ละเครื่องเห็นเฉพาะการสุ่มที่เกิดบนเครื่องตัวเอง (เฟส 1 ไม่ซิงก์ข้ามเครื่อง)</p>
      </Card>
      <Card title={`รางวัลทองที่ออกแล้ว (${gold.length})`}>
        {gold.length === 0 ? <p className="muted">ยังไม่มี</p> : (
          <table className="tbl"><thead><tr><th>เวลา</th><th>สาขา</th><th>รางวัล</th><th>ผู้ได้</th><th>รหัส</th></tr></thead>
            <tbody>{gold.map((d) => <tr key={d.id}><td>{fmtDateTime(d.createdAt)}</td><td>{branches.find((b) => b.id === d.branchId)?.name}</td><td>{d.prizeName}</td><td>{d.customerName || '—'} {d.phoneLast4 && `(${d.phoneLast4})`}</td><td className="mono">{d.prizeCode}</td></tr>)}</tbody></table>
        )}
      </Card>
      <Card title="สถานะระบบ">
        <ul className="kv">
          <li><span>ห่วงโซ่บันทึก</span><b className={chain?.ok ? 'ok' : 'bad'}>{chain ? (chain.ok ? `ครบ (${fmtNum(chain.draws)} สุ่ม / ${fmtNum(chain.audits)} audit)` : 'ห่วงโซ่ขาด') : '…'}</b></li>
          <li><span>สำรองล่าสุด</span><b>{device.lastBackupAt ? fmtDateTime(device.lastBackupAt) : 'ยังไม่เคย'}</b></li>
          <li><span>พื้นที่ใช้ไป</span><b>{usage === null ? '—' : (usage * 100).toFixed(1) + '%'}</b></li>
          <li><span>เก็บข้อมูลถาวร</span><b>{persisted === null ? '—' : persisted ? 'ใช่' : 'ยังไม่'}</b></li>
          <li><span>เครื่องนี้</span><b>{device.mode === 'demo' ? 'สาธิต' : branches.find((b) => b.id === device.branchId)?.name} · {device.source === 'ticket' ? 'สลากจริง' : 'สุ่มในเว็บ'} · {device.deviceId}</b></li>
          <li><span>แคมเปญ</span><b>{fmtDateTime(campaign.startAt)} – {fmtDateTime(campaign.endAt)}</b></li>
        </ul>
      </Card>
    </div>
  );
}
