import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppData } from '../App';
import type { Draw, Tier } from '../data/types';
import { CardBack, PrizeCard } from '../ui/PrizeCard';
import { sfx } from '../ui/sound';
import { vibrate } from '../ui/device';
import { Fx, tierRank } from '../ui/fx';
import { th } from '../i18n/th';
import type { Pos } from './Pick';

type Phase = 'gather' | 'meteor' | 'cards' | 'done';
// gather 0-0.8 s · meteors fall in the tier colour (the hint) · impact 1.75 s · cards glow face-down · auto-open
const T = { meteor: 800, impact: 1750, autoOpen: 2700, skipAfter: 1500 };

/**
 * S4 gacha-style reveal. Every result was committed before this screen mounts; this is only the show.
 * The meteor and the glow around each face-down card use the tier colour, so the customer gets a hint before it flips.
 */
export default function Reveal({ data, draws, from, demo, reduced, onDone }: {
  data: AppData; draws: Draw[]; from: Pos[] | null; demo: boolean; reduced: boolean; onDone: () => void;
}) {
  const n = draws.length;
  const [phase, setPhase] = useState<Phase>(reduced ? 'cards' : 'gather');
  const [go, setGo] = useState(false);
  const [open, setOpen] = useState<boolean[]>(() => draws.map(() => reduced));
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const fx = useRef<Fx | null>(null);
  const cardEls = useRef<(HTMLDivElement | null)[]>([]);
  const t0 = useRef(performance.now());
  const finished = useRef(false);
  const best: Tier = draws.reduce<Tier>((b, d) => (tierRank[d.tierAtDraw] > tierRank[b] ? d.tierAtDraw : b), 'green');

  // grid that keeps every card 2:3 and fits the screen
  const layout = useMemo(() => {
    const W = window.innerWidth, H = window.innerHeight;
    const cols = n === 1 ? 1 : n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : n <= 8 ? 4 : 5;
    const rows = Math.ceil(n / cols), gap = n === 1 ? 0 : 14;
    const availW = Math.min(W - 32, 1100), availH = H - 230;
    const byW = (availW - gap * (cols - 1)) / cols, byH = ((availH - gap * (rows - 1)) / rows) * (2 / 3);
    const w = Math.max(90, Math.min(n === 1 ? 360 : 230, byW, byH, n === 1 ? Math.max(180, Math.min(W * 0.56, H * 0.38)) : 999));
    return { cols, w, gap };
  }, [n]);

  const finish = () => { if (!finished.current) { finished.current = true; onDone(); } };
  const openRef = useRef<boolean[]>(draws.map(() => reduced));
  const flip = (i: number) => {
    if (openRef.current[i]) return;
    openRef.current[i] = true;
    setOpen([...openRef.current]);
    const tier = draws[i].tierAtDraw;
    sfx.open(tier);
    if (tier === 'gold') vibrate([80, 60, 160]);
    const el = cardEls.current[i]?.getBoundingClientRect();
    if (el && !reduced) fx.current?.burst(el.left + el.width / 2, el.top + el.height / 2, tier);
  };
  const flipAll = () => draws.forEach((_, i) => window.setTimeout(() => flip(i), i * 170));
  const allOpen = open.every(Boolean);

  useEffect(() => {
    if (fxCanvas.current && !reduced) fx.current = new Fx(fxCanvas.current);
    const onResize = () => fx.current?.resize();
    window.addEventListener('resize', onResize);
    const timers: number[] = [];
    const at = (ms: number, f: () => void) => timers.push(window.setTimeout(f, ms));
    if (!reduced) {
      sfx.fly();
      requestAnimationFrame(() => requestAnimationFrame(() => setGo(true)));
      at(T.meteor, () => {
        setPhase('meteor');
        const target = { x: window.innerWidth / 2, y: window.innerHeight * 0.46 };
        // one meteor per card in its own tier colour, the best one last and biggest
        const order = draws.map((d, i) => ({ d, i })).sort((a, b) => tierRank[a.d.tierAtDraw] - tierRank[b.d.tierAtDraw]);
        order.forEach(({ d }, k) => {
          const last = k === order.length - 1;
          fx.current?.meteor(d.tierAtDraw, last ? 0 : k * 110, last ? target : { x: target.x + (Math.random() - 0.5) * 220, y: target.y + (Math.random() - 0.5) * 140 },
            last ? () => { fx.current?.impact(target.x, target.y, best, best === 'gold' ? 1.3 : 1); setPhase('cards'); } : undefined, last);
        });
      });
      at(T.impact + 400, () => setPhase((p) => (p === 'meteor' ? 'cards' : p))); // safety if a frame was dropped
      at(T.autoOpen, () => (n === 1 ? flip(0) : flipAll()));
    }
    return () => { timers.forEach(clearTimeout); window.removeEventListener('resize', onResize); fx.current?.destroy(); fx.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // after everything is open: short hold, then the summary (single) or wait for the button (multi, auto after a few seconds)
  useEffect(() => {
    if (!allOpen) return;
    setPhase('done');
    const t = window.setTimeout(finish, n === 1 ? 1700 : 3200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allOpen]);

  const skip = () => {
    if (performance.now() - t0.current < T.skipAfter) return;
    if (!allOpen) { setPhase('cards'); draws.forEach((_, i) => flip(i)); } else finish();
  };

  const cx = window.innerWidth / 2, cy = window.innerHeight * 0.12;
  return (
    <div className={`screen reveal gacha best-${best} phase-${phase}`} onClick={skip}>
      <div className="rv-bg" />
      <div className="rv-rays" />
      <canvas ref={fxCanvas} className="fx-canvas" aria-hidden />
      {phase === 'gather' && from && from.map((f, i) => (
        <div key={i} className="fly-star" style={{ transform: go ? `translate(${cx}px, ${cy}px) scale(2.2)` : `translate(${f.x}px, ${f.y}px) scale(1)`, transitionDelay: `${i * 60}ms` }}>
          <svg viewBox="-12 -12 24 24"><path d="M0 -10 L2.4 -3.3 9.5 -3.1 3.9 1.3 5.9 8.1 0 4.1 -5.9 8.1 -3.9 1.3 -9.5 -3.1 -2.4 -3.3Z" fill="#FFD75E" stroke="#B8861B" strokeWidth=".6" /></svg>
        </div>
      ))}
      {(phase === 'cards' || phase === 'done') && (
        <div className={'rv-grid' + (n === 1 ? ' single' : '')} style={{ gridTemplateColumns: `repeat(${layout.cols}, ${layout.w}px)`, gap: layout.gap }}>
          {draws.map((d, i) => {
            const prize = data.prizes.find((p) => p.id === d.prizeId);
            return (
              <div key={d.id} ref={(el) => { cardEls.current[i] = el; }} className={`rv-card hint-${d.tierAtDraw}` + (open[i] ? ' is-open' : '')}
                style={{ width: layout.w, animationDelay: `${i * 70}ms` }}
                onClick={(e) => { e.stopPropagation(); if (!open[i]) flip(i); }}>
                <div className={'card3d' + (open[i] ? ' flipped' : '')}>
                  <div className="face back"><CardBack /><i className="hint-ring" /></div>
                  <div className="face front"><PrizeCard name={d.prizeName} tier={d.tierAtDraw} template={prize?.template} imageId={prize?.cardImageId} cond={prize?.conditionText} demo={demo} /></div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="rv-foot" onClick={(e) => e.stopPropagation()}>
        {(phase === 'cards' || phase === 'done') && !allOpen && n > 1 && <button className="btn btn-gold" onClick={flipAll}>{th.reveal.openAll(n)}</button>}
        {(phase === 'cards' || phase === 'done') && !allOpen && n === 1 && <div className="skip">{th.reveal.tapCard}</div>}
        {allOpen && <button className="btn btn-white" onClick={finish}>{th.reveal.toSummary}</button>}
        {phase !== 'done' && phase !== 'cards' && <div className="skip">{th.reveal.skip}</div>}
      </div>
    </div>
  );
}
