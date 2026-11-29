import { useMemo, useRef, useState } from 'react';
import type { AdminProps } from './Admin';
import { Card, Chips, MoreMenu, PageHead, reasonIfLive, Toast, useReason } from './Admin';
import { storage } from '../data/store';
import type { BranchId, Prize, Tier } from '../data/types';
import { th } from '../i18n/th';
import { parseCsv, prizesCsv, PRIZE_CSV_HEAD } from '../lib/csv';
import { downloadBlob, readFileText, stamp } from '../lib/download';
import { fmtNum } from '../lib/format';
import { PrizeCard } from '../ui/PrizeCard';

const BR: BranchId[] = ['b1', 'b3', 'siam', 'bangna'];
type TierFilter = 'all' | Tier | 'off';

/** A2: prizes + stock per branch. Drawn prizes can only be closed, never deleted. Live campaign: every change needs a reason. */
export default function Prizes({ data, refresh }: AdminProps) {
  const { prizes, stock, branches, campaign } = data;
  const [edit, setEdit] = useState<Prize | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [stockEdit, setStockEdit] = useState<Record<BranchId, number>>({ b1: 0, b3: 0, siam: 0, bangna: 0 });
  const [q, setQ] = useState('');
  const [tf, setTf] = useState<TierFilter>('all');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useReason();
  const fileRef = useRef<HTMLInputElement>(null);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); };
  const st = (p: string, b: BranchId) => stock.find((s) => s.prizeId === p && s.branchId === b);
  const drawnOf = (p: string, b: BranchId) => { const s = st(p, b); return s ? s.initial - s.remaining : 0; };
  const totals = BR.map((b) => stock.filter((s) => s.branchId === b).reduce((a, s) => [a[0] + s.initial, a[1] + s.remaining], [0, 0]));
  const value = prizes.reduce((a, p) => a + p.valueTHB * BR.reduce((x, b) => x + (st(p.id, b)?.initial ?? 0), 0), 0);
  const nextId = () => 'p' + String(Math.max(0, ...prizes.map((p) => Number(p.id.replace(/\D/g, '')) || 0)) + 1).padStart(2, '0');

  const shown = useMemo(() => prizes.filter((p) =>
    (tf === 'all' || (tf === 'off' ? !p.active : p.tier === tf)) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()))), [prizes, tf, q]);

  const open = (p: Prize, fresh = false) => {
    setEdit({ ...p, template: { ...p.template } });
    setIsNew(fresh);
    setStockEdit(Object.fromEntries(BR.map((b) => [b, fresh ? 0 : st(p.id, b)?.initial ?? 0])) as Record<BranchId, number>);
  };
  const add = () => open({ id: nextId(), name: '', tier: 'green', valueTHB: 0, conditionText: '', validUntil: '2027-01-31', weight: 1, percent: 0, cardImageId: null, active: true, order: prizes.length + 1 }, true);
  const duplicate = () => {
    if (!edit) return;
    const copy = { ...edit, id: nextId(), name: edit.name + ' (สำเนา)', order: prizes.length + 1 };
    const keep = { ...stockEdit };
    open(copy, true);
    setStockEdit(keep);
  };

  // validation shown in the dialog; save stays disabled until clean
  const problems: string[] = [];
  if (edit) {
    if (!edit.name.trim()) problems.push('ใส่ชื่อรางวัล');
    if (prizes.some((p) => p.id !== edit.id && p.name.trim() === edit.name.trim())) problems.push('มีรางวัลชื่อนี้อยู่แล้ว');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(edit.validUntil)) problems.push('ใส่วันหมดอายุ');
    for (const b of BR) if (!isNew && stockEdit[b] < drawnOf(edit.id, b)) problems.push(`${branches.find((x) => x.id === b)?.name}: ต่ำกว่าที่แจกไปแล้ว (${drawnOf(edit.id, b)})`);
  }

  const save = async () => {
    if (!edit || problems.length || busy) return;
    const reason = await reasonIfLive(data, ask);
    if (reason === null) return;
    setBusy(true);
    try {
      await storage.savePrize({ ...edit, name: edit.name.trim(), conditionText: edit.conditionText.trim() }, 'manager', reason);
      for (const b of BR) {
        if (stockEdit[b] !== (st(edit.id, b)?.initial ?? 0)) await storage.setStockInitial(edit.id, b, stockEdit[b], 'manager', reason);
      }
      setEdit(null);
      await refresh();
      flash(isNew ? 'เพิ่มรางวัลแล้ว' : 'บันทึกการแก้ไขแล้ว');
    } catch (e) { flash(String((e as Error).message)); await refresh(); }
    finally { setBusy(false); }
  };
  const remove = async (p: Prize) => {
    if (!confirm(`ลบ "${p.name}" ถาวร?\nลบได้เฉพาะรางวัลที่ยังไม่เคยมีใครได้ ถ้าเคยออกแล้วให้ปิดรางวัลแทน`)) return;
    try { await storage.deletePrize(p.id, 'manager'); setEdit(null); await refresh(); flash('ลบแล้ว'); } catch (e) { flash(String((e as Error).message)); }
  };
  const toggleActive = async (p: Prize) => {
    const reason = await reasonIfLive(data, ask);
    if (reason === null) return;
    try { await storage.savePrize({ ...p, active: !p.active }, 'manager', reason); await refresh(); flash(p.active ? 'ปิดรางวัลแล้ว' : 'เปิดรางวัลแล้ว'); }
    catch (e) { flash(String((e as Error).message)); }
  };

  const importCsv = async (f: File) => {
    try {
      const rows = parseCsv(await readFileText(f));
      const head = rows.shift()!.map((h) => h.trim());
      if (PRIZE_CSV_HEAD.some((h) => !head.includes(h))) throw new Error('หัวคอลัมน์ไม่ครบ: ' + PRIZE_CSV_HEAD.join(','));
      const reason = await reasonIfLive(data, ask);
      if (reason === null) return;
      let n = 0;
      for (const r of rows) {
        const o = Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]));
        const cur = prizes.find((p) => p.id === o.id);
        const tier = (['gold', 'silver', 'green'].includes(o.tier) ? o.tier : cur?.tier ?? 'green') as Tier;
        await storage.savePrize({
          ...(cur ?? { cardImageId: null, order: prizes.length + n + 1 }), id: o.id, name: o.name, tier, valueTHB: Number(o.valueTHB) || 0,
          conditionText: o.conditionText, validUntil: o.validUntil, weight: Number(o.weight) || 0, percent: Number(o.percent) || 0, active: o.active !== '0',
        } as Prize, 'manager', reason || 'นำเข้าไฟล์ Excel');
        for (const b of BR) if (o[b] !== '' && Number(o[b]) !== (stock.find((s) => s.prizeId === o.id && s.branchId === b)?.initial ?? 0)) {
          await storage.setStockInitial(o.id, b, Number(o[b]), 'manager', reason || 'นำเข้าไฟล์ Excel');
        }
        n++;
      }
      await refresh();
      flash(`นำเข้า ${n} รายการ`);
    } catch (e) { flash(String((e as Error).message)); await refresh(); }
  };

  const percentSum = prizes.filter((p) => p.active).reduce((a, p) => a + p.percent, 0);
  const bump = (b: BranchId, d: number) => setStockEdit((s) => ({ ...s, [b]: Math.max(0, s[b] + d) }));
  return (
    <div className="adm-grid">
      <PageHead title={`${th.admin.tabs.prizes} (${prizes.length})`} desc={th.admin.pages.prizes}>
        <MoreMenu>
          <button onClick={() => downloadBlob(prizesCsv(prizes, stock), `prizes-${stamp()}.csv`)}>⤓ ส่งออกเป็นไฟล์ Excel</button>
          <button onClick={() => fileRef.current?.click()}>⤒ นำเข้าจากไฟล์ Excel (.csv)</button>
        </MoreMenu>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ''; }} />
        <button className="btn-sm primary" onClick={add}>+ เพิ่มรางวัล</button>
      </PageHead>

      <Card>
        <div className="adm2-search">
          <input className="input" placeholder="ค้นหาชื่อรางวัล" value={q} onChange={(e) => setQ(e.target.value)} />
          <Chips value={tf} onChange={setTf} options={[
            { id: 'all', label: `ทั้งหมด ${prizes.length}` },
            { id: 'gold', label: `ทอง ${prizes.filter((p) => p.tier === 'gold').length}` },
            { id: 'silver', label: `เงิน ${prizes.filter((p) => p.tier === 'silver').length}` },
            { id: 'green', label: `เขียว ${prizes.filter((p) => p.tier === 'green').length}` },
            { id: 'off', label: `ที่ปิดไว้ ${prizes.filter((p) => !p.active).length}` },
          ]} />
          <p className="muted small">วิธีสุ่ม: {campaign.drawMode === 'stock' ? 'ตามจำนวนรางวัลที่เหลือ' : campaign.drawMode === 'weight' ? 'กำหนดน้ำหนักเอง' : `กำหนดเปอร์เซ็นต์ (รวม ${percentSum}%)`} · มูลค่ารางวัลรวม {fmtNum(value)} บาท
            {campaign.status !== 'draft' && ' · ใช้งานจริงอยู่ ทุกการแก้ต้องใส่เหตุผล'}</p>
        </div>
      </Card>

      {/* phones: one tappable row per prize */}
      <div className="adm2-list only-narrow">
        {shown.length === 0 && <p className="muted">ไม่พบรางวัล</p>}
        {shown.map((p) => {
          const tot = BR.reduce((a, b) => { const x = st(p.id, b); return [a[0] + (x?.initial ?? 0), a[1] + (x?.remaining ?? 0)]; }, [0, 0]);
          return (
            <button key={p.id} className={`adm2-row t-${p.tier}` + (p.active ? '' : ' off')} onClick={() => open(p)}>
              <div className="main">
                <span className="title">{p.name}</span>
                <span className="sub"><span className={'adm2-tag ' + (p.tier === 'gold' ? 'gold' : p.tier === 'green' ? 'green' : '')}>{th.tier[p.tier]}</span>{!p.active && <> <span className="adm2-tag red">ปิดอยู่</span></>}
                  {' '}{branches.map((b) => { const x = st(p.id, b.id); return x && x.initial > 0 ? `${b.name} ${x.remaining}/${x.initial}` : null; }).filter(Boolean).join(' · ') || 'ยังไม่ได้ตั้งจำนวน'}</span>
              </div>
              <div className="side"><span className="big">{tot[1]}</span><span className="sub">จาก {tot[0]}</span></div>
              <span className="chev" aria-hidden>›</span>
            </button>
          );
        })}
      </div>

      {/* tablets / desktop: full table */}
      <Card>
        <div className="tbl-scroll only-wide">
          <table className="tbl prize-tbl">
            <thead><tr><th>#</th><th>รางวัล</th><th>ระดับ</th><th>มูลค่า</th>{branches.map((b) => <th key={b.id}>{b.name}<br /><small className="muted">เหลือ/ตั้ง</small></th>)}<th /></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={(p.active ? '' : 'off') + ' clickable'} onClick={() => open(p)}>
                  <td>{p.order}</td>
                  <td><b>{p.name}</b>{!p.active && <span className="tag-off">ปิด</span>}{p.conditionText && <><br /><small className="muted">{p.conditionText}</small></>}</td>
                  <td><span className={'tier-dot t-' + p.tier} />{th.tier[p.tier]}</td><td>{fmtNum(p.valueTHB)}</td>
                  {BR.map((b) => { const s = st(p.id, b); return <td key={b} className={s && s.initial > 0 && s.remaining === 0 ? 'bad' : ''}>{s ? `${s.remaining}/${s.initial}` : '-'}</td>; })}
                  <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                    <button className="btn-sm" onClick={() => toggleActive(p)}>{p.active ? 'ปิด' : 'เปิด'}</button>
                  </td>
                </tr>
              ))}
              <tr className="sum"><td /><td>รวมทุกรางวัล</td><td /><td />{totals.map(([i, r], k) => <td key={k}>{r}/{i}</td>)}<td /></tr>
            </tbody>
          </table>
        </div>
        <p className="muted small only-narrow">รวมทุกรางวัล: {branches.map((b, k) => `${b.name} ${totals[k][1]}/${totals[k][0]}`).join(' · ')}</p>
      </Card>

      {edit && (
        <div className="modal-back">
          <div className="modal wide prize-edit">
            <h3>{isNew ? 'เพิ่มรางวัล' : 'แก้ไขรางวัล'} <span className="muted">{edit.id}</span></h3>
            <div className="pe-body">
              <div className="pe-preview">
                <div className="card-thumb lg"><PrizeCard name={edit.name || 'ชื่อรางวัล'} tier={edit.tier} template={edit.template} imageId={edit.cardImageId} cond={edit.conditionText} /></div>
                <small className="muted">ตัวอย่างการ์ด · เปลี่ยนลายได้ที่แท็บ "ลายการ์ด"</small>
              </div>
              <div className="pe-form">
                <div className="form-grid">
                  <label className="span2">ชื่อรางวัล<input className="input" value={edit.name} autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                  <label>ระดับรางวัล<select className="input" value={edit.tier} onChange={(e) => setEdit({ ...edit, tier: e.target.value as Tier })}>
                    <option value="gold">ทอง</option><option value="silver">เงิน</option><option value="green">เขียว</option></select></label>
                  <label>มูลค่าต่อหน่วย (บาท)<input className="input" inputMode="numeric" value={edit.valueTHB} onChange={(e) => setEdit({ ...edit, valueTHB: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
                  <label>ใช้ได้ถึง<input className="input" type="date" value={edit.validUntil} onChange={(e) => setEdit({ ...edit, validUntil: e.target.value })} /></label>
                  <label>ลำดับในรายการ<input className="input" inputMode="numeric" value={edit.order} onChange={(e) => setEdit({ ...edit, order: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
                  <label className="span2">เงื่อนไขการใช้ (แสดงบนการ์ดรางวัล หน้าสรุป และรายการรางวัล)<input className="input" value={edit.conditionText} placeholder="เช่น ใช้กับบิลถัดไปที่มียอด 10,000 บาทขึ้นไป" onChange={(e) => setEdit({ ...edit, conditionText: e.target.value })} /></label>
                  {campaign.drawMode === 'weight' && <label>น้ำหนัก (ยิ่งมากยิ่งออกง่าย)<input className="input" inputMode="decimal" value={edit.weight} onChange={(e) => setEdit({ ...edit, weight: Number(e.target.value) || 0 })} /></label>}
                  {campaign.drawMode === 'percent' && <label>โอกาสออก (%)<input className="input" inputMode="decimal" value={edit.percent} onChange={(e) => setEdit({ ...edit, percent: Number(e.target.value) || 0 })} /></label>}
                  <label className="check span2"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> เปิดใช้รางวัลนี้ (ปิดแล้วจะไม่ถูกสุ่ม แต่ประวัติยังอยู่)</label>
                </div>
                <h4>จำนวนรางวัลต่อสาขา</h4>
                <div className="stock-grid">
                  {branches.map((b) => {
                    const drawn = isNew ? 0 : drawnOf(edit.id, b.id);
                    const low = stockEdit[b.id] < drawn;
                    return (
                      <div key={b.id} className={'stock-cell' + (low ? ' bad' : '')}>
                        <span className="sc-name">{b.name}</span>
                        <div className="stepper">
                          <button onClick={() => bump(b.id, -1)} aria-label="ลด">−</button>
                          <input inputMode="numeric" value={stockEdit[b.id]} onChange={(e) => setStockEdit({ ...stockEdit, [b.id]: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
                          <button onClick={() => bump(b.id, 1)} aria-label="เพิ่ม">+</button>
                        </div>
                        <small className="muted">แจกแล้ว {drawn} · เหลือ {Math.max(0, stockEdit[b.id] - drawn)}</small>
                      </div>
                    );
                  })}
                </div>
                {problems.length > 0 && <ul className="pe-problems">{problems.map((p) => <li key={p}>⚠ {p}</li>)}</ul>}
                {campaign.status !== 'draft' && <p className="muted small">ใช้งานจริงอยู่ ระบบจะถามเหตุผลก่อนบันทึก และเก็บค่าก่อน-หลังไว้ในประวัติการแก้ไข</p>}
              </div>
            </div>
            <div className="row-end">
              {!isNew && <button className="btn-sm danger" onClick={() => remove(edit)}>ลบ</button>}
              {!isNew && <button className="btn-sm" onClick={duplicate}>คัดลอกเป็นรางวัลใหม่</button>}
              <span className="grow" />
              <button className="btn-sm" onClick={() => setEdit(null)}>{th.common.cancel}</button>
              <button className="btn-sm primary" disabled={problems.length > 0 || busy} onClick={save}>{busy ? 'กำลังบันทึก…' : th.common.save}</button>
            </div>
          </div>
        </div>
      )}
      {dialog}
      <Toast msg={msg} />
    </div>
  );
}
