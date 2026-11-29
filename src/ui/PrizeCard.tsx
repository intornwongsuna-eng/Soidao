import { useEffect, useState } from 'react';
import { storage } from '../data/store';
import type { CardTemplate, Tier } from '../data/types';
import { th } from '../i18n/th';

export const TIER_STYLE: Record<Tier, { bg: [string, string, string]; border: string; ink: string; accent: string }> = {
  gold: { bg: ['#FFF6D8', '#FFE3A0', '#F2C14E'], border: '#B8861B', ink: '#4A2F00', accent: '#E6192B' },
  silver: { bg: ['#FFFFFF', '#EEF1F5', '#C9CED6'], border: '#8B939E', ink: '#23262B', accent: '#E6192B' },
  green: { bg: ['#F1FBF4', '#CDEFD9', '#7FCB9B'], border: '#1F7A45', ink: '#0B3A21', accent: '#1F9D55' },
};

export function useCardUrl(id: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null, live = true;
    if (id) void storage.getCard(id).then((c) => { if (c && live) { u = URL.createObjectURL(c.blob); setUrl(u); } }, () => undefined);
    else setUrl(null);
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url;
}

export function PrizeCard({ name, tier, template, imageId, demo, cond }: { name: string; tier: Tier; template?: CardTemplate; imageId?: string | null; demo?: boolean; cond?: string }) {
  const img = useCardUrl(imageId);
  const st = TIER_STYLE[tier];
  const accent = template?.accent || st.accent;
  if (img) return <div className="pcard pcard-img"><img src={img} alt={name} />{demo && <span className="demo-stamp">{th.reveal.demo}</span>}</div>;
  const [title, sub] = splitName(template?.title || name);
  return (
    <div className={`pcard pcard-${tier}`} style={{ background: `linear-gradient(160deg, ${st.bg[0]} 0%, ${st.bg[1]} 45%, ${st.bg[2]} 100%)`, borderColor: st.border, color: st.ink }}>
      <span className="pc-ribbon" style={{ background: accent }}><span className="rb-long">{th.tierLong[tier]}</span><span className="rb-short">{th.tier[tier]}</span></span>
      <div className="pc-medal" style={{ background: accent, borderColor: st.border }}>
        <span>{template?.icon || '★'}</span>
      </div>
      <div className="pc-name" style={{ ['--lw' as string]: longestWord(title) }}>{title}</div>
      {sub && <div className="pc-sub">{sub}</div>}
      {cond && <div className="pc-cond">({cond})</div>}
      <div className="pc-foot">★ KVK สอยดาวคริสต์มาส</div>
      {demo && <span className="demo-stamp">{th.reveal.demo}</span>}
    </div>
  );
}

export function CardBack() {
  const [backId, setBackId] = useState<string | null>(null);
  useEffect(() => { void storage.getMeta<string>('cardBackId').then((v) => setBackId(v ?? null), () => undefined); }, []);
  const img = useCardUrl(backId);
  if (img) return <div className="pcard pcard-img"><img src={img} alt="" /></div>;
  return (
    <div className="pcard pcard-back">
      <svg width="70" height="70" viewBox="0 0 24 24"><path fill="#F2C14E" d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z" /></svg>
      <b>KVK</b><small>Christmas Star</small>
    </div>
  );
}

/** Length of the longest space-separated word (min 6), so the name font can shrink until that word fits on one line. */
export function longestWord(t: string) {
  // Thai above/below marks (U+0E31, U+0E34-0E3A, U+0E47-0E4E) take no width, so they are not counted
  return Math.max(6, ...t.split(/\s+/).map((w) => [...w].filter((ch) => !/[ัิ-ฺ็-๎]/.test(ch)).length));
}

/** "Pico 755/532/1064 nm 1 ครั้ง" -> ["Pico 755/532/1064 nm", "1 ครั้ง"] so the quantity sits on its own line. */
export function splitName(n: string): [string, string] {
  const m = n.match(/^(.*?)\s+(\d+\s*(ครั้ง|syringe|u|shot|shots|line))$/i);
  return m && m[1].length > 3 ? [m[1], m[2]] : [n, ''];
}

// ---------- PNG export ----------
export async function cardPng(opts: {
  name: string; tier: Tier; template?: CardTemplate; imageId?: string | null; cond?: string; code: string; valid: string; branch: string; customer: string; demo?: boolean;
}): Promise<Blob> {
  await document.fonts?.ready;
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  const font = (w: number, s: number) => `${w} ${s}px "IBM Plex Sans Thai", sans-serif`;
  const bg = x.createRadialGradient(W / 2, H * 0.4, 50, W / 2, H * 0.4, H * 0.8);
  bg.addColorStop(0, '#F23A48'); bg.addColorStop(0.4, '#E6192B'); bg.addColorStop(1, '#5E0710');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fff'; x.textAlign = 'center';
  x.font = font(700, 64); x.fillText('KVK สอยดาวคริสต์มาส', W / 2, 150);
  x.font = font(500, 44); x.fillText(opts.customer ? `ยินดีด้วยค่ะ คุณ${opts.customer}` : 'ยินดีด้วยค่ะ', W / 2, 230);
  const cw = 680, ch = 1020, cx = (W - cw) / 2, cy = 300;
  const st = TIER_STYLE[opts.tier];
  const rr = (X: number, Y: number, w: number, h: number, r: number) => { x.beginPath(); x.roundRect(X, Y, w, h, r); };
  const card = opts.imageId ? await storage.getCard(opts.imageId) : undefined;
  if (card) {
    const bmp = await createImageBitmap(card.blob);
    x.save(); rr(cx, cy, cw, ch, 40); x.clip(); x.drawImage(bmp, cx, cy, cw, ch); x.restore();
  } else {
    const g = x.createLinearGradient(cx, cy, cx + cw, cy + ch);
    g.addColorStop(0, st.bg[0]); g.addColorStop(0.45, st.bg[1]); g.addColorStop(1, st.bg[2]);
    rr(cx, cy, cw, ch, 40); x.fillStyle = g; x.fill(); x.lineWidth = 12; x.strokeStyle = st.border; x.stroke();
    const accent = opts.template?.accent || st.accent;
    x.font = font(700, 40); const tl = th.tierLong[opts.tier], tw = x.measureText(tl).width + 60;
    rr(W / 2 - tw / 2, cy + 60, tw, 70, 35); x.fillStyle = accent; x.fill();
    x.fillStyle = '#fff'; x.fillText(tl, W / 2, cy + 110);
    x.beginPath(); x.arc(W / 2, cy + 330, 140, 0, Math.PI * 2); x.fillStyle = accent; x.fill(); x.lineWidth = 12; x.strokeStyle = st.border; x.stroke();
    x.font = font(700, 150); x.fillStyle = '#FFE08A'; x.fillText(opts.template?.icon || '★', W / 2, cy + 385);
    const [t1, t2] = splitName(opts.template?.title || opts.name);
    x.fillStyle = st.ink; x.font = font(700, 72);
    const lines = wrap(x, t1, cw - 80);
    lines.forEach((l, i) => x.fillText(l, W / 2, cy + 600 + i * 90));
    let ny = cy + 600 + lines.length * 90;
    if (t2) { x.font = font(500, 52); x.fillText(t2, W / 2, ny + 20); ny += 80; }
    if (opts.cond) { x.font = font(500, 38); wrap(x, `(${opts.cond})`, cw - 100).forEach((l, i) => x.fillText(l, W / 2, ny + 20 + i * 52)); }
    x.font = font(500, 36); x.globalAlpha = 0.75; x.fillText('★ KVK สอยดาวคริสต์มาส', W / 2, cy + ch - 60); x.globalAlpha = 1;
  }
  const iy = cy + ch + 60;
  rr(90, iy, W - 180, 380, 32); x.fillStyle = '#fff'; x.fill();
  x.textAlign = 'left'; x.fillStyle = '#55565E'; x.font = font(500, 40);
  [['รหัสรางวัล', 0], ['ใช้ได้ถึง', 1], ['สาขา', 2]].forEach(([l, i]) => x.fillText(l as string, 140, iy + 90 + (i as number) * 110));
  x.textAlign = 'right'; x.fillStyle = '#E6192B'; x.font = '700 52px ui-monospace, Consolas, monospace'; x.fillText(opts.code, W - 140, iy + 92);
  x.fillStyle = '#1B1B1F'; x.font = font(700, 44); x.fillText(opts.valid, W - 140, iy + 200); x.fillText(opts.branch, W - 140, iy + 310);
  if (opts.demo) { x.textAlign = 'center'; x.fillStyle = '#fff'; x.font = font(700, 48); x.fillText(th.reveal.demo, W / 2, H - 80); }
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
}

function wrap(x: CanvasRenderingContext2D, text: string, max: number) {
  const words = text.split(/(\s+)/), lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (x.measureText(cur + w).width > max && cur.trim()) { lines.push(cur.trim()); cur = w.trimStart(); } else cur += w;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.slice(0, 3);
}
