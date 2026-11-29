import { useRef, useState } from 'react';
import type { AdminProps } from './Admin';
import { Card, Toast } from './Admin';
import { storage } from '../data/dexieStorage';
import type { BackupFile, PrizeConfigFile } from '../data/storage';
import type { BranchId } from '../data/types';
import { downloadBlob, downloadJson, readFileText, stamp } from '../lib/download';
import { drawsCsv } from '../lib/csv';
import { hashPin } from '../lib/pin';
import { localDayKey } from '../data/rules';
import { th } from '../i18n/th';

type Level = 1 | 2 | 3;

/** A6: backup / restore JSON, prize-config file for other branches, and the 3 reset levels. */
export default function Backup({ data, refresh }: AdminProps) {
  const [msg, setMsg] = useState('');
  const [reset, setReset] = useState<Level | null>(null);
  const [branch, setBranch] = useState<BranchId>(data.device.branchId);
  const [word, setWord] = useState('');
  const [pin, setPin] = useState('');
  const [backedUp, setBackedUp] = useState(false);
  const restoreRef = useRef<HTMLInputElement>(null);
  const configRef = useRef<HTMLInputElement>(null);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 4000); };
  const live = data.campaign.status === 'live';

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

  const doReset = async () => {
    if (word.trim() !== th.admin.resetWord) return flash('พิมพ์คำว่า รีเซ็ต ให้ถูก');
    if (hashPin(pin) !== data.campaign.adminPinHash) return flash('PIN ผู้จัดการไม่ถูกต้อง');
    try {
      await backup(`auto-before-reset${reset}`); // always back up first
      if (reset === 1) await storage.resetBranch(branch, 'manager');
      if (reset === 2) await storage.resetCampaign('manager');
      if (reset === 3) { await storage.wipeDevice(); location.reload(); return; }
      setReset(null); setWord(''); setPin('');
      await refresh();
      flash('รีเซ็ตแล้ว ไฟล์สำรองอัตโนมัติถูกดาวน์โหลดไว้');
    } catch (e) { flash(String((e as Error).message)); }
  };

  return (
    <div className="adm-grid">
      <Card title="สำรองข้อมูล">
        <p className="muted small">ไฟล์ JSON รวมทุกตารางและภาพการ์ด ใช้ย้ายเครื่องเมื่อมือถือเสีย ควรสำรองทุกวันหลังปิดร้าน</p>
        <div className="row-gap">
          <button className="btn-sm primary" onClick={() => backup()}>ดาวน์โหลดไฟล์สำรอง (JSON)</button>
          <button className="btn-sm" onClick={async () => { const day = localDayKey(Date.now()); downloadBlob(drawsCsv(await storage.listDraws({ day }), data.branches), `soi-dao-${day}.csv`); }}>CSV วันนี้</button>
          <button className="btn-sm" onClick={() => restoreRef.current?.click()}>กู้คืนจากไฟล์</button>
          <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void restore(f); e.target.value = ''; }} />
        </div>
      </Card>

      <Card title="ไฟล์ตั้งค่ารางวัล (ใช้กับเครื่องสาขาอื่น)">
        <p className="muted small">มีรางวัล สต็อกตั้งต้น ลายการ์ด ตั้งค่าแคมเปญ และ PIN (แบบ hash) ไม่มีบันทึกการสุ่ม ตั้งครั้งเดียวแล้วนำเข้าอีก 3 เครื่อง</p>
        <div className="row-gap">
          <button className="btn-sm" onClick={async () => downloadJson(await storage.exportPrizeConfig(), `soi-dao-prize-config-${stamp()}.json`)}>ส่งออกไฟล์ตั้งค่า</button>
          <button className="btn-sm" disabled={data.campaign.status !== 'draft'} onClick={() => configRef.current?.click()}>นำเข้าไฟล์ตั้งค่า</button>
          <input ref={configRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importConfig(f); e.target.value = ''; }} />
        </div>
      </Card>

      <Card title="รีเซ็ต">
        <div className="reset-list">
          <div className="reset-item">
            <b>1. รีเซ็ตสาขา</b><p className="muted small">คืนสต็อกสาขาเดียวกลับค่าตั้งต้น บันทึกเดิมย้ายไป "รอบที่ผ่านมา" ไม่หาย ใช้ล้างการซ้อมก่อนเปิดงาน</p>
            <div className="row-gap">
              <select className="input sm" value={branch} onChange={(e) => setBranch(e.target.value as BranchId)}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
              <button className="btn-sm danger" onClick={() => setReset(1)}>รีเซ็ตสาขา</button>
            </div>
          </div>
          {live ? <p className="muted small">ระดับ 2–3 ถูกซ่อนขณะแคมเปญเปิดใช้งาน ต้องปิดแคมเปญก่อน</p> : (
            <>
              <div className="reset-item"><b>2. รีเซ็ตแคมเปญ</b><p className="muted small">ทุกสาขาเริ่มรอบใหม่ สถานะกลับเป็นร่าง รายการรางวัลและการ์ดยังอยู่</p>
                <button className="btn-sm danger" onClick={() => setReset(2)}>รีเซ็ตแคมเปญ</button></div>
              <div className="reset-item"><b>3. ล้างเครื่อง</b><p className="muted small">ลบทุกอย่างรวมภาพการ์ด ต้องดาวน์โหลดไฟล์สำรองในรอบนี้ก่อน</p>
                <button className="btn-sm danger" disabled={!backedUp} onClick={() => setReset(3)}>ล้างเครื่อง</button>
                {!backedUp && <small className="muted"> (กด "ดาวน์โหลดไฟล์สำรอง" ก่อน)</small>}</div>
            </>
          )}
        </div>
      </Card>

      {reset && (
        <div className="modal-back">
          <div className="modal">
            <h3>{reset === 1 ? `รีเซ็ตสาขา ${data.branches.find((b) => b.id === branch)?.name}` : reset === 2 ? 'รีเซ็ตแคมเปญ' : 'ล้างเครื่อง'}</h3>
            <p className="muted small">ระบบจะดาวน์โหลดไฟล์สำรองอัตโนมัติก่อนรีเซ็ต</p>
            <label>พิมพ์คำว่า "{th.admin.resetWord}"<input className="input" value={word} onChange={(e) => setWord(e.target.value)} /></label>
            <label>PIN ผู้จัดการอีกครั้ง<input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
            <div className="row-end"><button className="btn-sm" onClick={() => setReset(null)}>ยกเลิก</button><button className="btn-sm danger" onClick={doReset}>ยืนยันรีเซ็ต</button></div>
          </div>
        </div>
      )}
      <Toast msg={msg} />
    </div>
  );
}
