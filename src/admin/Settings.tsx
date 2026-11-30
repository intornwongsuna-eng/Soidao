import { useEffect, useState } from 'react';
import type { AdminProps } from './Admin';
import { PageHead } from './Admin';
import { Card, reasonIfLive, Toast, useReason } from './Admin';
import { centralProfile, isCentral, rememberManagerPin, storage } from '../data/store';
import type { BranchId, Campaign, DrawMode } from '../data/types';
import { evenPhases, MAX_STARS } from '../data/rules';
import { fmtNum, fromLocalInput, toLocalInput } from '../lib/format';
import { hashPin } from '../lib/pin';
import { th } from '../i18n/th';

/** A4: campaign settings, status draft -> live -> closed, PINs, and this device's role. */
export default function Settings({ data, refresh }: AdminProps) {
  const [c, setC] = useState<Campaign>(data.campaign);
  const [msg, setMsg] = useState('');
  const [newStaff, setNewStaff] = useState({ name: '', pin: '' });
  const [mgr, setMgr] = useState({ a: '', b: '' });
  const { ask, dialog } = useReason();
  useEffect(() => setC(data.campaign), [data.campaign]);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); };
  const draft = data.campaign.status === 'draft';

  const save = async (patch: Partial<Campaign>, label = 'บันทึกแล้ว') => {
    const reason = await reasonIfLive(data, ask);
    if (reason === null) return;
    try { await storage.updateCampaign(patch, 'manager', reason); await refresh(); flash(label); }
    catch (e) { flash(String((e as Error).message)); }
  };
  const saveAll = () => {
    const { status: _s, rounds: _r, adminPinHash: _a, staffPins: _p, ...rest } = c;
    return save(rest);
  };
  const setStatus = async (status: Campaign['status']) => {
    const text = status === 'live'
      ? 'เริ่มใช้งานจริง?\n\nหลังจากนี้ทุกการสอยนับเป็นรางวัลจริง เปลี่ยนวิธีสุ่มไม่ได้ และการแก้รางวัลต้องใส่เหตุผล\n(ถ้ามีผลซ้อมค้างอยู่ ให้ใช้ปุ่มเริ่มใช้งานจริงในหน้าภาพรวมแทน ระบบจะล้างผลซ้อมให้)'
      : status === 'closed' ? 'ปิดกิจกรรม? เครื่องจะไม่รับสิทธิ์ใหม่ แต่ยังเปิดดูประวัติและมอบรางวัลได้' : 'กลับไปโหมดซ้อม?';
    if (!confirm(text)) return;
    const patch: Partial<Campaign> = { status };
    if (status === 'live') {
      const start = Math.max(Date.now(), data.campaign.startAt);
      patch.startAt = start;
      if (data.campaign.pacing.enabled) patch.pacing = { ...data.campaign.pacing, phases: evenPhases(start, data.campaign.endAt, data.campaign.pacing.phases.length || 4) };
    }
    await storage.updateCampaign(patch, 'manager', 'เปลี่ยนสถานะกิจกรรม');
    await refresh();
  };
  const addStaff = async () => {
    if (!newStaff.name.trim() || !/^\d{4}$/.test(newStaff.pin)) return flash('ใส่ชื่อและ PIN 4 หลัก');
    if (c.staffPins.some((s) => s.pinHash === hashPin(newStaff.pin))) return flash('PIN นี้มีคนใช้แล้ว');
    const id = 'st' + (Math.max(0, ...c.staffPins.map((s) => Number(s.id.replace(/\D/g, '')) || 0)) + 1);
    await save({ staffPins: [...c.staffPins, { id, name: newStaff.name.trim(), pinHash: hashPin(newStaff.pin) }] }, 'เพิ่มพนักงานแล้ว');
    setNewStaff({ name: '', pin: '' });
  };
  const changeMgr = async () => {
    if (!/^\d{6}$/.test(mgr.a) || mgr.a !== mgr.b) return flash('PIN ผู้จัดการต้องเป็นเลข 6 หลักและตรงกันทั้งสองช่อง');
    await storage.updateCampaign({ adminPinHash: hashPin(mgr.a) }, 'manager', 'เปลี่ยน PIN ผู้จัดการ');
    rememberManagerPin(mgr.a);
    setMgr({ a: '', b: '' });
    flash('เปลี่ยน PIN ผู้จัดการแล้ว');
  };
  const setDevice = async (patch: Parameters<typeof storage.setDevice>[0]) => {
    await storage.setDevice(patch, 'manager');
    await refresh();
    flash('ตั้งค่าเครื่องแล้ว');
  };
  const phases = c.pacing.phases;

  return (
    <div className="adm-grid">
      <PageHead title={th.admin.tabs.settings} desc={th.admin.pages.settings} />
      <Card title="สถานะกิจกรรม">
        <div className="status-row">
          {(['draft', 'live', 'closed'] as const).map((s, i) => <span key={s} className={'step' + (data.campaign.status === s ? ' on' : '')}>{i + 1}. {th.admin.campaignStatus[s]}</span>)}
        </div>
        <div className="row-gap">
          {data.campaign.status === 'draft' && <button className="btn-sm primary" onClick={() => setStatus('live')}>เริ่มใช้งานจริง</button>}
          {data.campaign.status === 'live' && <button className="btn-sm danger" onClick={() => setStatus('closed')}>ปิดกิจกรรม</button>}
          {data.campaign.status === 'closed' && <button className="btn-sm" onClick={() => setStatus('live')}>เปิดกิจกรรมอีกครั้ง</button>}
        </div>
      </Card>

      <Card title="ข้อมูลกิจกรรม" right={<button className="btn-sm primary" onClick={saveAll}>บันทึก</button>}>
        <div className="form-grid">
          <label className="span2">ชื่อกิจกรรม<input className="input" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
          <label className="span2">ข้อความใต้หัวข้อหน้าสอยดาว <small className="muted">(เว้นว่าง = ใช้ข้อความมาตรฐานตามยอดขั้นต่ำ)</small>
            <input className="input" value={c.tagline ?? ''} maxLength={90} placeholder={th.idle.subtitle(fmtNum(c.minSpend))} onChange={(e) => setC({ ...c, tagline: e.target.value })} />
            <small className="muted">ตัวอย่างที่ลูกค้าจะเห็น: {c.tagline?.trim() || th.idle.subtitle(fmtNum(c.minSpend))}</small></label>
          <label>เริ่ม<input className="input" type="datetime-local" value={toLocalInput(c.startAt)} onChange={(e) => setC({ ...c, startAt: fromLocalInput(e.target.value) })} /></label>
          <label>สิ้นสุด<input className="input" type="datetime-local" value={toLocalInput(c.endAt)} onChange={(e) => setC({ ...c, endAt: fromLocalInput(e.target.value) })} /></label>
          <label>ยอดขั้นต่ำต่อสิทธิ์ (บาท)<input className="input" inputMode="numeric" value={c.minSpend} onChange={(e) => setC({ ...c, minSpend: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
          <label>สิทธิ์สูงสุดต่อบิล (1 = บิลละ 1 สิทธิ์ ไม่คิดตามยอด)<input className="input" inputMode="numeric" value={c.maxDrawsPerBill} onChange={(e) => setC({ ...c, maxDrawsPerBill: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) })} /></label>
          <label>วิธีสุ่ม {!draft && <small className="muted">(เปลี่ยนไม่ได้ระหว่างใช้งานจริง)</small>}
            <select className="input" disabled={!draft} value={c.drawMode} onChange={(e) => setC({ ...c, drawMode: e.target.value as DrawMode })}>
              <option value="stock">ตามจำนวนรางวัลที่เหลือ (แนะนำ)</option><option value="weight">กำหนดน้ำหนักเอง</option><option value="percent">กำหนดเปอร์เซ็นต์ตายตัว</option>
            </select></label>
          <label>จำนวนดาวบนต้น (สูงสุด {MAX_STARS})<input className="input" inputMode="numeric" value={c.visibleStars} onChange={(e) => setC({ ...c, visibleStars: Math.min(MAX_STARS, Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1)) })} /></label>
          <label>เลขที่อนุญาตชิงโชค<input className="input" value={c.permitNo} onChange={(e) => setC({ ...c, permitNo: e.target.value })} /></label>
          <label>เลขที่อนุมัติโฆษณา<input className="input" value={c.adApprovalNo} onChange={(e) => setC({ ...c, adApprovalNo: e.target.value })} /></label>
          <label className="span2">ข้อความเงื่อนไขกิจกรรม (แสดงในรายการรางวัล)<textarea className="input" rows={3} value={c.termsText} onChange={(e) => setC({ ...c, termsText: e.target.value })} /></label>
          <label className="check span2"><input type="checkbox" checked={c.showOdds} onChange={(e) => setC({ ...c, showOdds: e.target.checked })} /> แสดงปุ่ม "รายการรางวัล" ให้ลูกค้า (แนะนำให้เปิด)</label>
          <label className="check span2"><input type="checkbox" checked={!!c.showRates} onChange={(e) => setC({ ...c, showRates: e.target.checked })} /> แสดงเปอร์เซ็นต์โอกาสได้รางวัลให้ลูกค้าเห็น</label>
        </div>
      </Card>

      <Card title="ทยอยปล่อยรางวัลทอง (กันรางวัลใหญ่ออกหมดตั้งแต่วันแรก)" right={<button className="btn-sm primary" onClick={saveAll}>บันทึก</button>}>
        <label className="check"><input type="checkbox" checked={c.pacing.enabled} onChange={(e) => setC({ ...c, pacing: { ...c.pacing, enabled: e.target.checked } })} /> เปิดใช้การทยอยปล่อย</label>
        <div className="form-grid">
          <label>เพดานทองต่อวันต่อสาขา (0 = ไม่จำกัด)<input className="input" inputMode="numeric" value={c.pacing.dailyCapGold} onChange={(e) => setC({ ...c, pacing: { ...c.pacing, dailyCapGold: Number(e.target.value.replace(/\D/g, '')) || 0 } })} /></label>
          <label>จำนวนช่วง<select className="input" value={phases.length} onChange={(e) => setC({ ...c, pacing: { ...c.pacing, phases: evenPhases(c.startAt, c.endAt, Number(e.target.value)) } })}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <table className="tbl">
          <thead><tr><th>ช่วง</th><th>เริ่ม</th><th>ปล่อยรางวัลทองสะสม (%)</th></tr></thead>
          <tbody>{phases.map((ph, i) => (
            <tr key={i}><td>{i + 1}</td>
              <td><input className="input sm" type="datetime-local" value={toLocalInput(ph.startAt)} onChange={(e) => { const ps = [...phases]; ps[i] = { ...ph, startAt: fromLocalInput(e.target.value) }; setC({ ...c, pacing: { ...c.pacing, phases: ps } }); }} /></td>
              <td><input className="input sm" inputMode="numeric" value={Math.round(ph.share * 100)} disabled={i === phases.length - 1} onChange={(e) => { const ps = [...phases]; ps[i] = { ...ph, share: Math.min(100, Number(e.target.value.replace(/\D/g, '')) || 0) / 100 }; setC({ ...c, pacing: { ...c.pacing, phases: ps } }); }} /></td></tr>
          ))}</tbody>
        </table>
        <div className="row-gap"><button className="btn-sm" onClick={() => setC({ ...c, pacing: { ...c.pacing, phases: evenPhases(c.startAt, c.endAt, phases.length) } })}>กระจายช่วงเท่าๆ กัน</button></div>
        <p className="muted small">แบ่งกิจกรรมเป็นช่วงๆ แต่ละช่วงปล่อยรางวัลทองได้ไม่เกิน % ที่ตั้ง (สะสม) ช่วงสุดท้ายปล่อยครบ 100% ถ้าเหลือแต่รางวัลทองที่ยังไม่ปล่อย ระบบจะปล่อยให้เองและบันทึกไว้ในประวัติ</p>
      </Card>

      <Card title="พนักงาน (PIN 4 หลัก)">
        <ul className="kv">{c.staffPins.map((s) => (
          <li key={s.id}><span>{s.id} · {s.name}</span>
            <button className="btn-sm danger" disabled={c.staffPins.length <= 1} onClick={() => save({ staffPins: c.staffPins.filter((x) => x.id !== s.id) }, 'ลบพนักงานแล้ว')}>ลบ</button></li>))}</ul>
        <div className="row-gap">
          <input className="input sm" placeholder="ชื่อ" value={newStaff.name} onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })} />
          <input className="input sm" placeholder="PIN 4 หลัก" type="password" inputMode="numeric" value={newStaff.pin} onChange={(e) => setNewStaff({ ...newStaff, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
          <button className="btn-sm primary" onClick={addStaff}>เพิ่ม</button>
        </div>
      </Card>

      <Card title="PIN ผู้จัดการ">
        <div className="row-gap">
          <input className="input sm" placeholder="PIN ใหม่ 6 หลัก" type="password" inputMode="numeric" value={mgr.a} onChange={(e) => setMgr({ ...mgr, a: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
          <input className="input sm" placeholder="ยืนยัน" type="password" inputMode="numeric" value={mgr.b} onChange={(e) => setMgr({ ...mgr, b: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
          <button className="btn-sm primary" onClick={changeMgr}>เปลี่ยน</button>
        </div>
      </Card>

      <Card title="เครื่องนี้">
        <div className="form-grid">
          {isCentral() && centralProfile()?.role === 'branch'
            ? <label>ใช้งานเป็น<input className="input" readOnly value={`${centralProfile()?.label ?? ''} (ตามบัญชีที่เข้าสู่ระบบ)`} /></label>
            : <label>ใช้งานเป็น<select className="input" value={data.device.mode === 'demo' ? 'demo' : data.device.branchId}
            onChange={(e) => void setDevice(e.target.value === 'demo' ? { mode: 'demo' } : { mode: 'branch', branchId: e.target.value as BranchId })}>
            {data.branches.map((b) => <option key={b.id} value={b.id}>เครื่องประจำ {b.name}</option>)}
            <option value="demo">โหมดสาธิตทุกสาขา (สุ่มจริงไม่ได้)</option></select></label>}
          <label>ที่มาของผลรางวัล<select className="input" value={data.device.source} onChange={(e) => void setDevice({ source: e.target.value as 'web' | 'ticket' })}>
            <option value="web">สุ่มในเว็บ</option><option value="ticket">สลากจริง (พนักงานกรอกรางวัลบนสลาก)</option></select></label>
        </div>
      </Card>
      {dialog}
      <Toast msg={msg} />
    </div>
  );
}
