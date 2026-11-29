import { useMemo, useEffect, type MutableRefObject } from 'react';
import type { TreeApi } from './TreeScene';
import { secureInt } from '../lib/random';

/** Still 2D tree for browsers without WebGL. Stars are real buttons; the draw logic is the same. */
const W = 300, H = 400, CX = 150;
const tiers = Array.from({ length: 6 }, (_, i) => { const top = 38 + (5 - i) * 44; return { top, bot: top + 92, hw: 34 + (5 - i) * 21 }; });
const TIPS = (() => {
  const out: { x: number; y: number }[] = [];
  tiers.forEach((t, ti) => {
    const n = 4 + (5 - ti) * 1 + 2;
    for (let k = 0; k < n; k++) out.push({ x: CX - t.hw + ((k + 0.5) / n) * 2 * t.hw, y: t.bot + 2 });
  });
  return out;
})();

export default function Tree2D(p: {
  count: number; pickEnabled: boolean; selectedSlots: number[]; onPick: (slot: number, x: number, y: number) => void;
  api: MutableRefObject<TreeApi | null>;
}) {
  const visible = useMemo(() => TIPS.map((_, i) => i).slice(0, Math.min(p.count, TIPS.length)), [p.count]);
  useEffect(() => {
    p.api.current = {
      randomFront: () => {
        if (!visible.length) return null;
        const s = visible[secureInt(visible.length)];
        const el = document.querySelector(`[data-slot="${s}"]`)?.getBoundingClientRect();
        return { slot: s, x: el ? el.left + el.width / 2 : 180, y: el ? el.top + el.height / 2 : 300 };
      },
    };
  });
  const star = (cx: number, cy: number, R: number) => {
    let d = '';
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? R * 0.42 : R; d += (i ? 'L' : 'M') + (cx + r * Math.cos(a)).toFixed(1) + ' ' + (cy + r * Math.sin(a)).toFixed(1); }
    return d + 'Z';
  };
  return (
    <div className="tree2d">
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <defs>
          <linearGradient id="t2g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1B6B3C" /><stop offset="1" stopColor="#0B3A21" /></linearGradient>
          <linearGradient id="t2s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFF4C2" /><stop offset=".5" stopColor="#F7C948" /><stop offset="1" stopColor="#D99A1E" /></linearGradient>
        </defs>
        <rect x={CX - 14} y={350} width={28} height={26} rx={3} fill="#5B3A22" />
        <rect x={CX - 34} y={372} width={68} height={22} rx={4} fill="#E6192B" stroke="#F2C14E" strokeWidth={2} />
        {tiers.map((t, i) => <path key={i} d={`M${CX} ${t.top} L${CX + t.hw} ${t.bot} Q${CX} ${t.bot + 14} ${CX - t.hw} ${t.bot} Z`} fill="url(#t2g)" />)}
        <path d={star(CX, 30, 22)} fill="url(#t2s)" stroke="#8A5A00" />
      </svg>
      {visible.map((i) => {
        const t = TIPS[i], sel = p.selectedSlots.includes(i);
        return (
          <button key={i} data-slot={i} className={'star2d' + (sel ? ' sel' : '')} disabled={!p.pickEnabled}
            style={{ left: `${(t.x / W) * 100}%`, top: `${(t.y / H) * 100}%` }}
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); p.onPick(i, r.left + r.width / 2, r.top + r.height / 2); }}
            aria-label="ดาว">
            <svg viewBox="-12 -12 24 24"><path d={star(0, 0, 10)} fill="url(#t2s)" stroke="#8A5A00" strokeWidth={0.8} /></svg>
          </button>
        );
      })}
    </div>
  );
}
