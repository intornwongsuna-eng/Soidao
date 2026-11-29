import { useRef, useState } from 'react';
import type { AdminProps } from './Admin';
import { PageHead } from './Admin';
import { Card, Toast } from './Admin';
import { centralProfile, disconnectCentral, isCentral, rememberManagerPin, signOutCentral, storage } from '../data/store';
import Connect from '../screens/Connect';
import type { BackupFile, PrizeConfigFile } from '../data/storage';
import type { BranchId } from '../data/types';
import { downloadBlob, downloadJson, readFileText, stamp } from '../lib/download';
import { drawsCsv } from '../lib/csv';
import { hashPin } from '../lib/pin';
import { localDayKey } from '../data/rules';
import { th } from '../i18n/th';

type Level = 0 | 1 | 2 | 3; // 0 = clear every branch's history

/** A6: backup / restore JSON, prize-config file for other branches, and the 3 reset levels. */
export default function Backup({ data, refresh }: AdminProps) {
  const [msg, setMsg] = useState('');
  const [reset, setReset] = useState<Level | null>(null);
  const [branch, setBranch] = useState<BranchId>(data.device.branchId);
  const [word, setWord] = useState('');
  const [resetErr, setResetErr] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [pin, setPin] = useState('');
  const [backedUp, setBackedUp] = useState(false);
  const restoreRef = useRef<HTMLInputElement>(null);
  const configRef = useRef<HTMLInputElement>(null);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 4000); };
  const live = data.campaign.status === 'live';
  const central = isCentral();
  const profile = centralProfile();
  const [connect, setConnect] = useState(false);

  const backup = async (tag = 'backup') => {
    const b = await storage.exportBackup();
    downloadJson(b, `soi-dao-${tag}-${data.device.deviceId}-${stamp()}.json`);
    await storage.setDevice({ lastBackupAt: Date.now() });
    await storage.audit('manager', 'backup.export', 'all', null, { draws: b.tables.draw.length, tag });
    setBackedUp(true);
    await refresh();
  };
  const restore = async (f: File) => {
    try {
      const json = JSON.parse(await readFileText(f)) as BackupFile;
      if (!confirm(`กู้คืนจากไฟล์ที่สำรองเมื่อ ${new Date(json.exportedAt).toLocaleString('th-TH')}? ข้อมูลปัจจุบันในเครื่องจะถูกแทนที่ (ระบบจะสำรองของเดิมให้ก่อน)`)) return;
      await backup('before-restore');
      await storage.importBackup(json, 'manager');
      await refresh();
      flash(`กู้คืนแล้ว ${json.tables.draw.length} การสุ่ม`);
    } catch (e) { flash(String((e as Error).message)); }
  };
  const importConfig = async (f: File) => {
    try {
      const json = JSON.parse(await readFileText(f)) as PrizeConfigFile;
      await storage.importPrizeConfig(json, 'manager');
      await refresh();
      flash(`นำเข้ารางวัล ${json.prizes.length} รายการ`);
    } catch (e) { flash(String((e as Error).message)); }
  };

  // the confirm word, typed loosely on a phone keyboard (รีเซ็ต / รีเซต / รีเซ็ท / reset, spaces ignored)
  const wordOk = /^(รีเซ็?[ตท]|reset)$/i.test(word.replace(/\s+/g, '').normalize('NFC'));
  const doReset = async () => {
    setResetErr('');
    (document.activeElement as HTMLElement | null)?.blur(); // close the phone keyboard so messages are visible
    if (!wordOk) return setResetErr(`พิมพ์คำว่า "${th.admin.resetWord}" ในช่องแรก`);
    if (hashPin(pin) !== data.campaign.adminPinHash) return setResetErr('PIN ผู้จัดการไม่ถูกต้อง');
    rememberManagerPin(pin);
    setResetBusy(true);
    try {
      await backup(`auto-before-reset${reset}`); // always back up first
      if (reset === 0) await storage.resetAll('manager');
      if (reset === 1) await storage.resetBranch(branch, 'manager');
      if (reset === 2) await storage.resetCampaign('manager');
      if (reset === 3) { await storage.wipeDevice(); location.reload(); return; }
      setReset(null); setWord(''); setPin('');
      await refresh();
      flash('ล้างแล้ว ไฟล์สำรองอัตโนมัติถูกดาวน์โหลดไว้');
    } catch (e) { setResetErr(String((e as Error).message)); }
    finally { setResetBusy(false); }
  };

  return (
    <div className="adm-grid">
      <PageHead title={th.admin.tabs.backup} desc={th.admin.pages.backup} />
      <Card title="ฐานข้อมูลกลาง">
        {central ? (
          <>
            <p className="central-badge" style={{ margin: 0 }}>✓ {th.central.badge(profile?.label ?? '')}</p>
            <p className="muted small">สต็อก ประวัติการสอย และภาพการ์ดอยู่บนเซิร์ฟเวอร์ ทุกเครื่องเห็นข้อมูลชุดเดียวกัน · ตอนสอยต้องมีอินเทอร์เน็ต</p>
            <div className="row-gap">
              <button className="btn-sm primary" onClick={async () => { if (!confirm(th.central.logoutQ(profile?.label ?? ''))) return; await signOutCentral(); location.reload(); }}>{th.central.logout}</button>
              <button className="btn-sm" onClick={async () => { if (!confirm('เลิกใช้ฐานข้อมูลกลางบนเครื่องนี้ และกลับไปใช้ข้อมูลในเครื่อง? ข้อมูลบนเซิร์ฟเวอร์ยังอยู่ครบ')) return; await disconnectCentral(); location.reload(); }}>เลิกใช้ฐานข้อมูลกลาง</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted small">ตอนนี้เก็บข้อมูลในเครื่องนี้เท่านั้น ถ้าต้องการให้หลายเครื่อง/หลายสาขาใช้สต็อกร่วมกันและสำนักงานใหญ่ดูยอดสดได้ ให้เข้าสู่ระบบด้วยบัญชีสาขา (ข้อมูลในเครื่องนี้จะไม่ถูกย้ายขึ้นไปอัตโนมัติ)</p>
            <div className="row-gap"><button className="btn-sm primary" onClick={() => setConnect(true)}>เชื่อมฐานข้อมูลกลาง</button></div>
          </>
        )}
      </Card>
      {connect && <div className="modal-back connect-modal"><Connect onCancel={() => setConnect(false)} /></div>}
      <Card title="สำรองข้อมูล">
        <p className="muted small">เก็บข้อมูลทั้งหมดของเครื่องนี้ (การสอย รางวัล ภาพการ์ด) ไว้ในไฟล์เดียว ใช้ย้ายไปเครื่องใหม่ถ้ามือถือเสีย ควรกดทุกวันหลังปิดร้าน แล้วส่งไฟล์เก็บไว้นอกเครื่อง</p>
        <div className="row-gap">
          <button className="btn-sm primary" onClick={() => backup()}>⤓ ดาวน์โหลดไฟล์สำรอง</button>
          <button className="btn-sm" onClick={async () => { const day = localDayKey(Date.now()); downloadBlob(drawsCsv(await storage.listDraws({ day }), data.branches), `soi-dao-${day}.csv`); }}>⤓ รายงานวันนี้ (เปิดใน Excel)</button>
          {!central && <button className="btn-sm" onClick={() => restoreRef.current?.click()}>กู้คืนจากไฟล์สำรอง</button>}
          <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void restore(f); e.target.value = ''; }} />
        </div>
      </Card>

      <Card title="คัดลอกการตั้งค่าไปเครื่องสาขาอื่น">
        <p className="muted small">มีรายการรางวัล จำนวนต่อสาขา ภาพการ์ด ค่าตั้งกิจกรรม และ PIN (เข้ารหัสไว้) แต่ไม่มีผลการสอย ตั้งค่าที่เครื่องแรกแล้วนำไฟล์นี้ไปใส่อีก 3 สาขา</p>
        <div className="row-gap">
          <button className="btn-sm" onClick={async () => downloadJson(await storage.exportPrizeConfig(), `soi-dao-prize-config-${stamp()}.json`)}>⤓ ส่งออกไฟล์ตั้งค่า</button>
          <button className="btn-sm" disabled={data.campaign.status !== 'draft'} onClick={() => configRef.current?.click()}>นำเข้าไฟล์ตั้งค่า</button>
          <input ref={configRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importConfig(f); e.target.value = ''; }} />
        </div>
      </Card>

      <Card title="ล้างข้อมูล">
        <div className="reset-list">
          <div className="reset-item reset-all">
            <b>🗑 ล้างประวัติการสอยทั้งหมด (ทุกสาขา)</b>
            <p className="muted small">ประวัติการสอยของทุกสาขาจะหายจากหน้าประวัติ และจำนวนรางวัลทุกสาขากลับเป็นค่าเต็ม ใช้ได้ทุกเวลา ระบบดาวน์โหลดไฟล์สำรองให้ก่อนเสมอ (ผลเดิมไม่ถูกลบทิ้ง แต่ย้ายไปเป็น "รอบก่อน" ดูย้อนหลังได้ที่หน้าประวัติ → ตัวกรองเพิ่มเติม → รวมผลรอบก่อน){central ? ' · มีผลกับทุกเครื่องทุกสาขาทันที' : ''}</p>
            <button className="btn-sm danger" onClick={() => setReset(0)}>ล้างประวัติทั้งหมด</button>
          </div>
          <div className="reset-item">
            <b>1. ล้างผลการสอยของสาขา</b><p className="muted small">คืนจำนวนรางวัลของสาขาที่เลือกกลับเป็นค่าเต็ม ผลเดิมไม่ถูกลบ แต่ย้ายไปเก็บเป็น "รอบก่อน" (ปกติใช้ปุ่ม "เริ่มใช้งานจริง" ในหน้าภาพรวมแทนได้)</p>
            <div className="row-gap">
              <select className="input sm" value={branch} onChange={(e) => setBranch(e.target.value as BranchId)}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
              <button className="btn-sm danger" onClick={() => setReset(1)}>ล้างผลของสาขานี้</button>
            </div>
          </div>
          {live ? <p className="muted small">ข้อ 2–3 ซ่อนไว้ระหว่างใช้งานจริง ต้องปิดกิจกรรมก่อน (กันการล้างข้อมูลกลางกิจกรรม)</p> : (
            <>
              <div className="reset-item"><b>2. เริ่มกิจกรรมใหม่ทั้งหมด</b><p className="muted small">ทุกสาขากลับเป็นค่าเต็มและกลับเป็นโหมดซ้อม รายการรางวัลและภาพการ์ดยังอยู่</p>
                <button className="btn-sm danger" onClick={() => setReset(2)}>เริ่มกิจกรรมใหม่</button></div>
              <div className="reset-item"><b>3. ล้างเครื่อง</b><p className="muted small">ลบทุกอย่างรวมภาพการ์ด ต้องดาวน์โหลดไฟล์สำรองในรอบนี้ก่อน</p>
                <button className="btn-sm danger" disabled={!backedUp} onClick={() => setReset(3)}>ล้างเครื่อง</button>
                {!backedUp && <small className="muted"> (กด "ดาวน์โหลดไฟล์สำรอง" ก่อน)</small>}</div>
            </>
          )}
        </div>
      </Card>

      {reset !== null && (
        <div className="modal-back">
          <div className="modal">
            <h3>{reset === 0 ? 'ล้างประวัติการสอยทั้งหมด (ทุกสาขา)' : reset === 1 ? `ล้างผลการสอยของ ${data.branches.find((b) => b.id === branch)?.name}` : reset === 2 ? 'เริ่มกิจกรรมใหม่ทั้งหมด' : 'ล้างเครื่อง'}</h3>
            <p className="muted small">ระบบจะดาวน์โหลดไฟล์สำรองอัตโนมัติก่อนรีเซ็ต</p>
            <label>พิมพ์คำว่า "{th.admin.resetWord}"<input className="input" value={word} autoComplete="off" onChange={(e) => { setWord(e.target.value); setResetErr(''); }} /></label>
            <label>PIN ผู้จัดการอีกครั้ง<input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
            {resetErr && <div className="alert" role="alert">{resetErr}</div>}
            <div className="row-end">
              <button className="btn-sm" disabled={resetBusy} onClick={() => { setReset(null); setResetErr(''); setWord(''); setPin(''); }}>ยกเลิก</button>
              <button className="btn-sm danger" disabled={resetBusy || !word.trim() || pin.length < 6} onClick={doReset}>{resetBusy ? 'กำลังล้าง…' : 'ยืนยัน'}</button>
            </div>
          </div>
        </div>
      )}
      <Toast msg={msg} />
    </div>
  );
}
