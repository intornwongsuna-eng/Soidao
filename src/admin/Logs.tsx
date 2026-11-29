import { useEffect, useState } from 'react';
import type { AdminProps } from './Admin';
import { Card, Toast } from './Admin';
import { storage } from '../data/dexieStorage';
import type { ChainReport, DrawFilter } from '../data/storage';
import type { AuditLog, BranchId, Draw } from '../data/types';
import { th } from '../i18n/th';
import { fmtDateTime, fmtNum, fmtPct } from '../lib/format';
import { drawsCsv } from '../lib/csv';
import { downloadBlob, stamp } from '../lib/download';
import { localDayKey } from '../data/rules';

/** A5: every draw. Search, filter, mark given, void with reason. Nothing can be deleted. */
export default function Logs({ data, refresh }: AdminProps) {
  const [f, setF] = useState<DrawFilter>({});
  const [rows, setRows] = useState<Draw[]>([]);
  const [audit, setAudit] = useState<AuditLog[] | null>(null);
  const [chain, setChain] = useState<ChainReport | null>(null);
  const [voiding, setVoiding] = useState<Draw | null>(null);
  const [reason, setReason] = useState('');
  const [restore, setRestore] = useState(false);
  const [msg, setMsg] = useState('');
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); };
  const load = () => storage.listDraws(f).then(setRows);
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [f, data]);
  const bname = (b: BranchId) => data.branches.find((x) => x.id === b)?.name;

  const doVoid = async () => {
    if (!voiding || !reason.trim()) return;
    await storage.voidDraw(voiding.id, reason, restore, 'manager');
    setVoiding(null); setReason(''); setRestore(false);
    await refresh(); await load(); flash('ยกเลิกรายการแล้ว (รายการยังอยู่ในประวัติพร้อมเหตุผล)');
  };

  return (
    <div className="adm-grid">
      <Card title="ตรวจความถูกต้องของข้อมูล" right={<button className="btn-sm" onClick={async () => setChain(await storage.verifyChains())}>ตรวจตอนนี้</button>}>
        {chain ? (chain.ok
          ? <p className="ok">✓ ข้อมูลถูกต้อง ไม่มีการแก้ไขนอกระบบ · สอยทั้งหมด {fmtNum(chain.draws)} ครั้ง · ตรวจเมื่อ {fmtDateTime(chain.checkedAt)}</p>
          : <div className="bad"><b>⚠ พบข้อมูลถูกแก้ไขนอกระบบ</b> แจ้งผู้ดูแลระบบ
            {chain.drawBreaks.length > 0 && <div>รายการสอยลำดับที่: {chain.drawBreaks.join(', ')}</div>}
            {chain.auditBreaks.length > 0 && <div>ประวัติการแก้ไขลำดับที่: {chain.auditBreaks.join(', ')}</div>}
            {chain.statusMismatch.length > 0 && <div>สถานะไม่ตรงกับประวัติ: {chain.statusMismatch.join(', ')}</div>}</div>)
          : <p className="muted">กด "ตรวจตอนนี้" ระบบจะเช็กว่าทุกรายการไม่ถูกแก้ไขนอกระบบ</p>}
      </Card>

      <Card title={`บันทึกการสุ่ม (${rows.length})`} right={
        <div className="row-gap">
          <button className="btn-sm" onClick={() => downloadBlob(drawsCsv(rows, data.branches), `soi-dao-log-${stamp()}.csv`)}>⤓ ดาวน์โหลดรายการนี้ (Excel)</button>
          <button className="btn-sm" onClick={() => setAudit(audit ? null : [])}>{audit ? 'ซ่อนประวัติการแก้ไข' : 'ดูประวัติการแก้ไขในหลังบ้าน'}</button>
        </div>}>
        <div className="filters">
          <input className="input sm" placeholder="เลขบิล / ชื่อ / รหัสรางวัล" value={f.q ?? ''} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <select className="input sm" value={f.branchId ?? ''} onChange={(e) => setF({ ...f, branchId: (e.target.value || undefined) as BranchId })}>
            <option value="">ทุกสาขา</option>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <input className="input sm" type="date" value={f.day ?? ''} onChange={(e) => setF({ ...f, day: e.target.value || undefined })} />
          <select className="input sm" value={f.tier ?? ''} onChange={(e) => setF({ ...f, tier: e.target.value || undefined })}>
            <option value="">ทุกระดับ</option><option value="gold">ทอง</option><option value="silver">เงิน</option><option value="green">เขียว</option></select>
          <select className="input sm" value={f.status ?? ''} onChange={(e) => setF({ ...f, status: e.target.value || undefined })}>
            <option value="">ทุกสถานะ</option>{Object.entries(th.status).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <label className="check"><input type="checkbox" checked={!!f.allRounds} onChange={(e) => setF({ ...f, allRounds: e.target.checked })} /> รวมผลรอบซ้อม / รอบก่อน</label>
          <button className="btn-sm" onClick={() => setF({ ...f, day: localDayKey(Date.now()) })}>วันนี้</button>
        </div>
        <div className="tbl-scroll">
          <table className="tbl small">
            <thead><tr><th>#</th><th>เวลา</th><th>สาขา</th><th>บิล</th><th>ยอด</th><th>ลูกค้า</th><th>รางวัล</th><th>โอกาสตอนสุ่ม</th><th>รหัส</th><th>สถานะ</th><th>พนักงาน</th><th /></tr></thead>
            <tbody>{rows.map((d) => (
              <tr key={d.id} className={d.status === 'void' ? 'void' : ''}>
                <td>{d.id}</td><td>{fmtDateTime(d.createdAt)}</td><td>{bname(d.branchId)}{d.round > 1 ? ` r${d.round}` : ''}</td><td>{d.billNo}</td><td>{fmtNum(d.billAmount)}</td>
                <td>{d.customerName} {d.phoneLast4}</td><td><span className={'tier-dot t-' + d.tierAtDraw} />{d.prizeName}</td>
                <td>{d.source === 'ticket' ? 'สลาก ' + d.ticketNo : fmtPct(d.probabilityAtDraw)}</td>
                <td className="mono">{d.prizeCode}</td><td>{th.status[d.status]}{d.voidReason ? ` · ${d.voidReason}` : ''}</td><td>{d.staffId}</td>
                <td className="nowrap">
                  {(d.status === 'revealed' || d.status === 'committed') && <button className="btn-sm" onClick={async () => { await storage.markRedeemed(d.id, 'manager'); await load(); }}>มอบแล้ว</button>}
                  {d.status !== 'void' && <button className="btn-sm danger" onClick={() => setVoiding(d)}>ยกเลิกรายการ</button>}
                </td>
              </tr>))}</tbody>
          </table>
        </div>
      </Card>

      {audit && <AuditView />}

      {voiding && (
        <div className="modal-back">
          <div className="modal">
            <h3>ยกเลิกรายการ #{voiding.id} · {voiding.prizeName}</h3>
            <p className="muted small">แถวนี้จะยังอยู่ในบันทึกพร้อมเหตุผล ลบไม่ได้</p>
            <textarea className="input" rows={3} placeholder="เหตุผล (บังคับ)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <label className="check"><input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} /> คืนสต็อกรางวัลนี้ 1 ชิ้น</label>
            <div className="row-end"><button className="btn-sm" onClick={() => setVoiding(null)}>ยกเลิก</button><button className="btn-sm danger" disabled={!reason.trim()} onClick={doVoid}>ยืนยันยกเลิก</button></div>
          </div>
        </div>
      )}
      <Toast msg={msg} />
    </div>
  );
}

const ACTION_TH: Record<string, string> = {
  seed: 'ตั้งข้อมูลเริ่มต้น', 'campaign.update': 'แก้ค่ากิจกรรม', 'campaign.migrate': 'ปรับค่าเริ่มต้นอัตโนมัติ', 'device.update': 'ตั้งค่าเครื่อง',
  'prize.create': 'เพิ่มรางวัล', 'prize.update': 'แก้รางวัล', 'prize.delete': 'ลบรางวัล', 'stock.set': 'แก้จำนวนรางวัล', 'stock.restore': 'คืนจำนวนรางวัล',
  'draw.status': 'เปลี่ยนสถานะรางวัล', 'pacing.autoUnlock': 'ปล่อยรางวัลทองอัตโนมัติ', 'backup.export': 'สำรองข้อมูล', 'backup.import': 'กู้คืนข้อมูล',
  'config.import': 'นำเข้าการตั้งค่า', 'reset.branch': 'ล้างผลสาขา', 'reset.campaign': 'เริ่มกิจกรรมใหม่', 'admin.enter': 'เข้าหลังบ้าน', 'admin.pinFail': 'ใส่ PIN ผิด',
  'card.back': 'เปลี่ยนหลังการ์ด', 'backdrop.set': 'ตั้งภาพพื้นหลัง', 'backdrop.clear': 'ลบภาพพื้นหลัง',
};

function AuditView() {
  const [rows, setRows] = useState<AuditLog[]>([]);
  useEffect(() => { void storage.listAudit().then(setRows); }, []);
  return (
    <Card title={`ประวัติการแก้ไขในหลังบ้าน (${rows.length})`}>
      <div className="tbl-scroll">
        <table className="tbl small">
          <thead><tr><th>#</th><th>เวลา</th><th>ผู้ทำ</th><th>การกระทำ</th><th>เป้าหมาย</th><th>เหตุผล</th><th>ก่อน → หลัง</th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}><td>{a.id}</td><td>{fmtDateTime(a.at)}</td><td>{a.actor}</td><td>{ACTION_TH[a.action] ?? a.action}</td><td>{a.target}</td><td>{a.reason}</td>
              <td className="json">{JSON.stringify(a.before)?.slice(0, 120)} → {JSON.stringify(a.after)?.slice(0, 120)}</td></tr>))}</tbody>
        </table>
      </div>
    </Card>
  );
}
