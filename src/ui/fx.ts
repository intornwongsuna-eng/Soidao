import type { Tier } from '../data/types';

/** Tier colours used as the "hint" before a card opens (gacha style): gold, silver-blue, emerald. */
export const TIER_FX: Record<Tier, { core: string; glow: string; rgb: [number, number, number] }> = {
  gold: { core: '#fff6d0', glow: '#ffc93c', rgb: [255, 201, 60] },
  silver: { core: '#f4f8ff', glow: '#9fc2ff', rgb: [159, 194, 255] },
  green: { core: '#effff4', glow: '#5fe39a', rgb: [95, 227, 154] },
};
export const tierRank: Record<Tier, number> = { gold: 3, silver: 2, green: 1 };

interface P { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; rgb: [number, number, number]; drag: number; grav: number; spin?: number }
interface Ring { x: number; y: number; r: number; v: number; life: number; max: number; rgb: [number, number, number]; w: number }
interface Meteor { x0: number; y0: number; x1: number; y1: number; t0: number; dur: number; rgb: [number, number, number]; core: string; onHit?: () => void; hit: boolean; size: number }
interface Pillar { x: number; life: number; max: number; rgb: [number, number, number]; w: number }

/** Small 2D particle engine on one full-screen canvas (additive blending). Only runs during the reveal. */
export class Fx {
  private ctx: CanvasRenderingContext2D;
  private ps: P[] = [];
  private rings: Ring[] = [];
  private meteors: Meteor[] = [];
  private pillars: Pillar[] = [];
  private flash = { a: 0, rgb: [255, 255, 255] as [number, number, number] };
  private raf = 0;
  private last = performance.now();
  private W = 0; private H = 0;
  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = window.innerWidth; this.H = window.innerHeight;
    this.canvas.width = this.W * dpr; this.canvas.height = this.H * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  destroy() { cancelAnimationFrame(this.raf); }

  meteor(tier: Tier, delayMs: number, target: { x: number; y: number }, onHit?: () => void, big = true) {
    const c = TIER_FX[tier];
    const fromRight = Math.random() < 0.5;
    this.meteors.push({
      x0: fromRight ? this.W + 60 : -60, y0: -80 - Math.random() * 60, x1: target.x, y1: target.y,
      t0: performance.now() + delayMs, dur: big ? 900 : 650, rgb: c.rgb, core: c.core, onHit, hit: false, size: big ? 1 : 0.6,
    });
  }
  impact(x: number, y: number, tier: Tier, strength = 1) {
    const c = TIER_FX[tier].rgb;
    this.flash = { a: 0.55 * strength, rgb: c };
    this.rings.push({ x, y, r: 10, v: 900 * strength, life: 0, max: 0.7, rgb: c, w: 10 * strength });
    this.rings.push({ x, y, r: 4, v: 520 * strength, life: 0, max: 0.9, rgb: [255, 255, 255], w: 4 });
    this.sparks(x, y, c, Math.round(60 * strength), 520 * strength);
  }
  burst(x: number, y: number, tier: Tier) {
    const c = TIER_FX[tier].rgb;
    if (tier === 'gold') {
      this.pillars.push({ x, life: 0, max: 1.4, rgb: c, w: 90 });
      this.rings.push({ x, y, r: 20, v: 700, life: 0, max: 0.8, rgb: c, w: 8 });
      this.sparks(x, y, c, 110, 640);
      this.confetti(x, y, 70);
      this.flash = { a: 0.45, rgb: c };
    } else if (tier === 'silver') {
      this.rings.push({ x, y, r: 16, v: 480, life: 0, max: 0.7, rgb: c, w: 5 });
      this.sparks(x, y, c, 55, 380);
    } else {
      this.sparks(x, y, c, 30, 260);
      this.snow(x, y, 40);
    }
  }
  private sparks(x: number, y: number, rgb: [number, number, number], n: number, speed: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      this.ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.6 + Math.random() * 0.8, size: 1.5 + Math.random() * 3, rgb, drag: 2.2, grav: 160 });
    }
  }
  private confetti(x: number, y: number, n: number) {
    const cols: [number, number, number][] = [[255, 209, 92], [255, 255, 255], [230, 25, 43], [255, 231, 163]];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 300 + Math.random() * 500;
      this.ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 1.4 + Math.random() * 0.8, size: 4 + Math.random() * 4, rgb: cols[i % 4], drag: 1.2, grav: 520, spin: Math.random() * 10 });
    }
  }
  private snow(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 180;
      this.ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0, max: 1.2 + Math.random(), size: 2 + Math.random() * 3, rgb: [255, 255, 255], drag: 1.4, grav: 60 });
    }
  }

  private loop(now: number) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const x = this.ctx, W = this.W, H = this.H;
    x.clearRect(0, 0, W, H);
    x.globalCompositeOperation = 'lighter';

    // meteors with trails
    for (const m of this.meteors) {
      const k = (now - m.t0) / m.dur;
      if (k < 0) continue;
      const e = Math.min(1, k), ee = 1 - Math.pow(1 - e, 2);
      const px = m.x0 + (m.x1 - m.x0) * ee, py = m.y0 + (m.y1 - m.y0) * ee;
      if (k < 1) {
        const dx = m.x1 - m.x0, dy = m.y1 - m.y0, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
        const tl = 260 * m.size;
        const g = x.createLinearGradient(px, py, px - ux * tl, py - uy * tl);
        g.addColorStop(0, `rgba(${m.rgb},.95)`); g.addColorStop(1, `rgba(${m.rgb},0)`);
        x.strokeStyle = g; x.lineWidth = 10 * m.size; x.lineCap = 'round';
        x.beginPath(); x.moveTo(px, py); x.lineTo(px - ux * tl, py - uy * tl); x.stroke();
        const hg = x.createRadialGradient(px, py, 0, px, py, 34 * m.size);
        hg.addColorStop(0, m.core); hg.addColorStop(0.3, `rgba(${m.rgb},.9)`); hg.addColorStop(1, `rgba(${m.rgb},0)`);
        x.fillStyle = hg; x.beginPath(); x.arc(px, py, 34 * m.size, 0, Math.PI * 2); x.fill();
        if (Math.random() < 0.8) this.ps.push({ x: px, y: py, vx: (Math.random() - 0.5) * 80, vy: (Math.random() - 0.5) * 80, life: 0, max: 0.5, size: 2 * m.size + Math.random() * 2, rgb: m.rgb, drag: 1, grav: 40 });
      } else if (!m.hit) {
        m.hit = true;
        m.onHit?.();
      }
    }
    this.meteors = this.meteors.filter((m) => !m.hit);

    for (const pl of this.pillars) {
      pl.life += dt;
      const a = Math.sin(Math.min(1, pl.life / pl.max) * Math.PI) * 0.6;
      const g = x.createLinearGradient(pl.x - pl.w, 0, pl.x + pl.w, 0);
      g.addColorStop(0, `rgba(${pl.rgb},0)`); g.addColorStop(0.5, `rgba(${pl.rgb},${a})`); g.addColorStop(1, `rgba(${pl.rgb},0)`);
      x.fillStyle = g; x.fillRect(pl.x - pl.w, 0, pl.w * 2, H);
    }
    this.pillars = this.pillars.filter((p) => p.life < p.max);

    for (const r of this.rings) {
      r.life += dt; r.r += r.v * dt; r.v *= Math.exp(-dt * 3);
      const a = Math.max(0, 1 - r.life / r.max);
      x.strokeStyle = `rgba(${r.rgb},${a * 0.9})`; x.lineWidth = r.w * a + 1;
      x.beginPath(); x.arc(r.x, r.y, r.r, 0, Math.PI * 2); x.stroke();
    }
    this.rings = this.rings.filter((r) => r.life < r.max);

    for (const p of this.ps) {
      p.life += dt;
      p.vx *= Math.exp(-dt * p.drag); p.vy *= Math.exp(-dt * p.drag); p.vy += p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = Math.max(0, 1 - p.life / p.max);
      if (p.spin !== undefined) {
        x.globalCompositeOperation = 'source-over';
        x.save(); x.translate(p.x, p.y); x.rotate(p.life * p.spin);
        x.fillStyle = `rgba(${p.rgb},${a})`; x.fillRect(-p.size / 2, -p.size, p.size, p.size * 2);
        x.restore();
        x.globalCompositeOperation = 'lighter';
      } else {
        x.fillStyle = `rgba(${p.rgb},${a})`;
        x.beginPath(); x.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, Math.PI * 2); x.fill();
      }
    }
    this.ps = this.ps.filter((p) => p.life < p.max);

    if (this.flash.a > 0.01) {
      x.fillStyle = `rgba(${this.flash.rgb},${this.flash.a})`; x.fillRect(0, 0, W, H);
      this.flash.a *= Math.exp(-dt * 6);
    }
    x.globalCompositeOperation = 'source-over';
    this.raf = requestAnimationFrame(this.loop);
  }
}
