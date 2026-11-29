import { useEffect, useRef } from 'react';
import { storage } from '../data/dexieStorage';

export const BG_META = 'bgImageId';
export const BG_ASSET = 'bg_photo';

/**
 * Christmas backdrop, painted once per resize onto a canvas (no per-frame cost).
 * With a background photo uploaded in the back office: the photo, cover-fitted, under a warm red grade so text stays readable.
 * Without one: deep velvet red, candle glow, golden bokeh and faint snowflakes.
 */
export default function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let photo: ImageBitmap | null = null;
    let alive = true;

    const paint = () => {
      const c = ref.current;
      if (!c) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth, H = window.innerHeight;
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      const x = c.getContext('2d')!;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      let seed = 1225;
      const r = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

      if (photo) {
        const s = Math.max(W / photo.width, H / photo.height);
        const pw = photo.width * s, ph = photo.height * s;
        x.drawImage(photo, (W - pw) / 2, (H - ph) / 2, pw, ph);
        // warm red grade: keeps the KVK colour and the white text readable on any photo
        const grade = x.createLinearGradient(0, 0, 0, H);
        grade.addColorStop(0, 'rgba(110,6,20,.72)'); grade.addColorStop(0.28, 'rgba(150,12,30,.38)');
        grade.addColorStop(0.62, 'rgba(120,8,24,.30)'); grade.addColorStop(1, 'rgba(70,4,12,.78)');
        x.fillStyle = grade; x.fillRect(0, 0, W, H);
      } else {
        const base = x.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.max(W, H) * 0.85);
        base.addColorStop(0, '#d01a2e'); base.addColorStop(0.35, '#a80f22'); base.addColorStop(0.7, '#6d0816'); base.addColorStop(1, '#3d040c');
        x.fillStyle = base; x.fillRect(0, 0, W, H);
      }

      // warm candle-light glow behind the tree
      const glow = x.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.min(W, H) * 0.75);
      glow.addColorStop(0, `rgba(255,196,120,${photo ? 0.22 : 0.3})`); glow.addColorStop(0.5, 'rgba(255,150,90,.10)'); glow.addColorStop(1, 'rgba(255,150,90,0)');
      x.fillStyle = glow; x.fillRect(0, 0, W, H);

      // soft out-of-focus fairy lights (fewer on a photo)
      x.globalCompositeOperation = 'lighter';
      const n = Math.round((W * H) / (photo ? 22000 : 9000));
      for (let i = 0; i < n; i++) {
        const px = r() * W, py = r() * H * 0.92, rad = 4 + Math.pow(r(), 2.2) * 34;
        const edge = Math.abs(px - W / 2) / (W / 2);
        const a = (0.05 + r() * 0.16) * (0.45 + edge * 0.7);
        const hue = r();
        const col = hue < 0.62 ? `255,${190 + r() * 40 | 0},${110 + r() * 50 | 0}` : hue < 0.85 ? `255,${120 + r() * 40 | 0},${110 + r() * 30 | 0}` : '255,250,235';
        const g = x.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(0.7, `rgba(${col},${a * 0.8})`); g.addColorStop(1, `rgba(${col},0)`);
        x.fillStyle = g; x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
      }
      x.globalCompositeOperation = 'source-over';

      if (!photo) {
        x.lineCap = 'round';
        for (let i = 0; i < Math.round(W / 16); i++) {
          const px = r() * W, py = r() * H * 0.8, s = 5 + r() * 12, rot = r() * Math.PI;
          x.strokeStyle = `rgba(255,255,255,${0.08 + r() * 0.16})`; x.lineWidth = 1.1;
          for (let k = 0; k < 6; k++) {
            const a = rot + (k * Math.PI) / 3, ex = px + Math.cos(a) * s, ey = py + Math.sin(a) * s;
            x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey); x.stroke();
            const bx = px + Math.cos(a) * s * 0.6, by = py + Math.sin(a) * s * 0.6;
            for (const d of [-0.6, 0.6]) { x.beginPath(); x.moveTo(bx, by); x.lineTo(bx + Math.cos(a + d) * s * 0.3, by + Math.sin(a + d) * s * 0.3); x.stroke(); }
          }
        }
      }

      const v = x.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.45, Math.max(W, H) * 0.8);
      v.addColorStop(0, 'rgba(20,0,4,0)'); v.addColorStop(1, 'rgba(20,0,4,.55)');
      x.fillStyle = v; x.fillRect(0, 0, W, H);
    };

    paint();
    void (async () => {
      const id = await storage.getMeta<string>(BG_META);
      const asset = id ? await storage.getCard(id) : undefined;
      if (asset && alive) { photo = await createImageBitmap(asset.blob); paint(); }
    })();
    let t: number | undefined;
    const onResize = () => { clearTimeout(t); t = window.setTimeout(paint, 150); };
    window.addEventListener('resize', onResize);
    return () => { alive = false; window.removeEventListener('resize', onResize); clearTimeout(t); photo?.close(); };
  }, []);
  return <canvas ref={ref} className="backdrop" aria-hidden />;
}
