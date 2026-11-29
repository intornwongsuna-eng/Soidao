import { useEffect, useState } from 'react';
import type { AdminProps } from './Admin';
import { PageHead } from './Admin';
import { th } from '../i18n/th';
import { Card, reasonIfLive, Toast, useReason } from './Admin';
import { storage } from '../data/store';
import type { Prize } from '../data/types';
import { toBackdropWebp, toCardWebp } from '../lib/image';
import { BG_ASSET, BG_META } from '../ui/Backdrop';
import { CardBack, PrizeCard } from '../ui/PrizeCard';

const ICONS = ['★', '✦', '❄', '🎁', '💎', '✨', '🎄', '🔔'];

/** A3: per-prize card art (upload 2:3, auto WebP <= 300 KB) or tier template with colour / icon / title + live preview. */
export default function Cards({ data, refresh }: AdminProps) {
  const [sel, setSel] = useState<Prize | null>(null);
  const [draft, setDraft] = useState<Prize | null>(null);
  const [msg, setMsg] = useState('');
  const [backKey, setBackKey] = useState(0);
  const { ask, dialog } = useReason();
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); };
  useEffect(() => { setDraft(sel ? { ...sel, template: { ...sel.template } } : null); }, [sel]);

  const upload = async (f: File) => {
    if (!draft) return;
    try {
      const { blob, width, height } = await toCardWebp(f);
      const id = await storage.putCard(blob, width, height);
      setDraft({ ...draft, cardImageId: id });
      flash('อัปโหลดภาพการ์ดแล้ว');
    } catch (e) { flash(String((e as Error).message)); }
  };
  const uploadBack = async (f: File) => {
    try {
      const { blob, width, height } = await toCardWebp(f);
      await storage.putCard(blob, width, height, 'card_back');
      await storage.setMeta('cardBackId', 'card_back');
      await storage.audit('manager', 'card.back', 'card_back', null, { width, height });
      setBackKey((k) => k + 1);
      flash('อัปเดตหลังการ์ดแล้ว');
    } catch (e) { flash(String((e as Error).message)); }
  };
  const [bgUrl, setBgUrl] = useState<string | null>(null);
  const loadBg = async () => {
    const id = await storage.getMeta<string>(BG_META);
    const a = id ? await storage.getCard(id) : undefined;
    setBgUrl((old) => { if (old) URL.revokeObjectURL(old); return a ? URL.createObjectURL(a.blob) : null; });
  };
  useEffect(() => { void loadBg(); }, []);
  const uploadBg = async (f: File) => {
    try {
      const { blob, width, height } = await toBackdropWebp(f);
      await storage.putCard(blob, width, height, BG_ASSET);
      await storage.setMeta(BG_META, BG_ASSET);
      await storage.audit('manager', 'backdrop.set', BG_ASSET, null, { width, height, kb: Math.round(blob.size / 1024) });
      await loadBg();
      flash('ตั้งภาพพื้นหลังแล้ว');
    } catch (e) { flash(String((e as Error).message)); }
  };
  const clearBg = async () => {
    await storage.setMeta(BG_META, null);
    await storage.audit('manager', 'backdrop.clear', BG_ASSET, null, null);
    await loadBg();
    flash('กลับไปใช้พื้นหลังแบบเดิม');
  };

  const save = async () => {
    if (!draft) return;
    const reason = await reasonIfLive(data, ask);
    if (reason === null) return;
    await storage.savePrize(draft, 'manager', reason);
    await refresh();
    setSel(null);
    flash('บันทึกลายการ์ดแล้ว');
  };

  return (
    <div className="adm-grid">
      <PageHead title={th.admin.tabs.cards} desc={th.admin.pages.cards} />
      <Card title="ภาพพื้นหลังหน้าต้นไม้" right={
        <div className="row-gap">
          <label className="btn-sm">อัปโหลดภาพ<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadBg(f); e.target.value = ''; }} /></label>
          {bgUrl && <button className="btn-sm danger" onClick={clearBg}>ใช้พื้นหลังแบบเดิม</button>}
        </div>}>
        <p className="muted small">ใช้ภาพที่มีสิทธิ์ใช้งาน (ถ่ายเองหรือซื้อลิขสิทธิ์) แนะนำภาพบรรยากาศคริสต์มาสโทนอุ่น เช่น ไฟประดับเบลอ ห้องตกแต่ง หิมะ ไม่ต้องมีต้นคริสต์มาสในภาพ
          ระบบย่อขนาดไฟล์และลงโทนแดงให้ตัวหนังสืออ่านง่ายอัตโนมัติ เห็นผลเมื่อกลับหน้าต้นไม้</p>
        {bgUrl ? <img className="bg-preview" src={bgUrl} alt="" /> : <p className="muted">ยังไม่มีภาพ ใช้พื้นหลังแดงไฟเบลอแบบเดิม</p>}
      </Card>
      <Card title="หลังการ์ด (ใช้ร่วมทุกรางวัล)" right={
        <label className="btn-sm">อัปโหลดภาพ 2:3<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadBack(f); e.target.value = ''; }} /></label>}>
        <div className="card-thumb" key={backKey}><CardBack /></div>
      </Card>
      <Card title="หน้าการ์ดต่อรางวัล">
        <p className="muted small">ภาพแนวตั้งสัดส่วน 2:3 (เช่น 1080×1620) ระบบตัดกลางและย่อขนาดให้อัตโนมัติ รางวัลที่ไม่มีภาพจะใช้การ์ดสำเร็จรูปตามระดับรางวัล</p>
        <div className="card-grid">
          {data.prizes.map((p) => (
            <button key={p.id} className="card-pick" onClick={() => setSel(p)}>
              <div className="card-thumb sm"><PrizeCard name={p.name} tier={p.tier} template={p.template} imageId={p.cardImageId} cond={p.conditionText} /></div>
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      </Card>
      {draft && (
        <div className="modal-back">
          <div className="modal wide">
            <h3>ลายการ์ด · {draft.name}</h3>
            <div className="card-edit">
              <div className="card-thumb lg"><PrizeCard name={draft.name} tier={draft.tier} template={draft.template} imageId={draft.cardImageId} cond={draft.conditionText} /></div>
              <div className="form-col">
                <label className="btn-sm">อัปโหลดภาพหน้าการ์ด<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} /></label>
                {draft.cardImageId && <button className="btn-sm" onClick={() => setDraft({ ...draft, cardImageId: null })}>ใช้การ์ดสำเร็จรูปแทนภาพ</button>}
                <h4>การ์ดสำเร็จรูป</h4>
                <label>สีป้าย/เหรียญ<input type="color" value={draft.template?.accent || '#E6192B'} onChange={(e) => setDraft({ ...draft, template: { ...draft.template, accent: e.target.value } })} /></label>
                <label>ไอคอน<div className="icon-row">{ICONS.map((i) => (
                  <button key={i} className={(draft.template?.icon || '★') === i ? 'on' : ''} onClick={() => setDraft({ ...draft, template: { ...draft.template, icon: i } })}>{i}</button>))}</div></label>
                <label>ชื่อบนการ์ด (ว่าง = ใช้ชื่อรางวัล)<input className="input" value={draft.template?.title || ''} onChange={(e) => setDraft({ ...draft, template: { ...draft.template, title: e.target.value } })} /></label>
              </div>
            </div>
            <div className="row-end">
              <button className="btn-sm" onClick={() => setSel(null)}>ยกเลิก</button>
              <button className="btn-sm primary" onClick={save}>บันทึก</button>
            </div>
          </div>
        </div>
      )}
      {dialog}
      <Toast msg={msg} />
    </div>
  );
}
