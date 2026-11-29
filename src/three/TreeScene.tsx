import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Billboard, PerformanceMonitor } from '@react-three/drei';
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import type { Branch } from '../data/types';
import type { PerfTier } from '../ui/device';
import { secureInt } from '../lib/random';

export const SPACING = 11;
// Slim continuous fir (about 2.3 : 1 height to width), branches in whorls from bottom to top.
const Y0 = 0.62, Y1 = 5.35, R_BASE = 1.78;
const radiusAt = (y: number) => R_BASE * Math.max(0, 1 - (y - Y0) / (Y1 - Y0 + 0.25)) + 0.06;
const HIT = 22; // half of the 44 x 44 px touch target
const BASE_R = 0.1;
const MAX_SLOTS = 110;

interface BranchDef { theta: number; y: number; len: number; droop: number; w: number; slot: number }
interface Slot { id: number; theta: number; y: number; r: number }
const { BRANCHES, SLOTS } = (() => {
  const r = seeded(2024);
  const branches: BranchDef[] = [], slots: Slot[] = [];
  const WH = 24;
  for (let k = 0; k < WH; k++) {
    const t = k / (WH - 1), y = Y0 + t * (Y1 - Y0 - 0.2), R = radiusAt(y);
    const n = Math.max(4, Math.round(5 + R * 8));
    const off = k * 2.399;
    // stars hang on branch tips in every ring except the very top, spread evenly round the ring
    const nSlot = k < WH - 2 ? Math.max(2, Math.round(R * 6)) : 0;
    for (let i = 0; i < n; i++) {
      const theta = (i / n) * Math.PI * 2 + off + (r() - 0.5) * 0.25;
      const want = nSlot > 0 && Math.floor((i * nSlot) / n) !== Math.floor(((i - 1) * nSlot) / n);
      const sLen = (R - BASE_R) * 1.02, sY = y - Math.sin(0.3) * sLen + 0.05, sR = BASE_R + Math.cos(0.3) * sLen + 0.04;
      const sp = new THREE.Vector3(Math.cos(theta) * sR, sY, Math.sin(theta) * sR);
      const isSlot = want && slots.length < MAX_SLOTS && slots.every((s) => sp.distanceTo(new THREE.Vector3(Math.cos(s.theta) * s.r, s.y, Math.sin(s.theta) * s.r)) > 0.36);
      const droop = isSlot ? 0.3 : 0.24 + t * 0.15 + r() * 0.16;
      const len = isSlot ? sLen : (R - BASE_R) * (0.88 + r() * 0.18);
      const b: BranchDef = { theta, y, len, droop, w: 0.32 + R * 0.12, slot: -1 };
      if (isSlot) {
        b.slot = slots.length;
        slots.push({ id: slots.length, theta, y: sY, r: sR });
      }
      branches.push(b);
    }
  }
  return { BRANCHES: branches, SLOTS: slots };
})();
export const SLOT_COUNT = SLOTS.length;

function seeded(seed: number) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}
function initialSlots(seed: number, n: number) {
  const r = seeded(seed);
  const ids = SLOTS.map((s) => s.id);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  return ids.slice(0, n);
}

const starShape = (() => {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 0.42 : 1;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  return s;
})();
const starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.35, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 1 });
starGeo.center();

const NONE: number[] = [];

export interface TreeApi { randomFront: () => { slot: number; x: number; y: number } | null }

export interface TreeSceneProps {
  branches: Branch[];
  activeIndex: number;
  counts: number[]; // visible stars per branch (same order as branches)
  pickEnabled: boolean;
  selectedSlots: number[];
  removed: { index: number; slots: number[]; nonce: number } | null;
  onPick: (slot: number, x: number, y: number) => void;
  perf: PerfTier;
  reduced: boolean;
  api: MutableRefObject<TreeApi | null>;
  paused?: boolean;
}

interface Gesture { rot: number; vel: number; zoom: number; lastInput: number; dragging: boolean; tap: { x: number; y: number } | null }

export default function TreeScene(p: TreeSceneProps) {
  const [dpr, setDpr] = useState(p.perf === 'high' ? 1.75 : p.perf === 'mid' ? 1.5 : 1);
  const g = useRef<Gesture>({ rot: 0, vel: 0, zoom: 1, lastInput: 0, dragging: false, tap: null });
  const pointers = useRef(new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>());
  const pinch0 = useRef<{ d: number; zoom: number } | null>(null);
  const multi = useRef(false);
  const wrap = useRef<HTMLDivElement>(null);

  // Reset spin when the active tree changes
  useEffect(() => { g.current.rot = 0; g.current.vel = 0; g.current.zoom = 1; }, [p.activeIndex]);

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
    if (pointers.current.size === 2) {
      multi.current = true;
      const [a, b] = [...pointers.current.values()];
      pinch0.current = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: g.current.zoom };
    }
    g.current.vel = 0;
    g.current.dragging = true;
    g.current.lastInput = performance.now();
  };
  const onMove = (e: React.PointerEvent) => {
    const pt = pointers.current.get(e.pointerId);
    if (!pt) return;
    const dx = e.clientX - pt.x;
    pt.x = e.clientX; pt.y = e.clientY;
    g.current.lastInput = performance.now();
    if (pointers.current.size >= 2 && pinch0.current) {
      const [a, b] = [...pointers.current.values()];
      g.current.zoom = THREE.MathUtils.clamp(pinch0.current.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch0.current.d), 1, 1.8);
      return;
    }
    const w = wrap.current?.clientWidth || 360;
    const dRot = (dx / w) * Math.PI * 1.2;
    g.current.rot += dRot;
    g.current.vel = dRot * 60;
  };
  const onUp = (e: React.PointerEvent) => {
    const pt = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch0.current = null;
    if (!pt) return;
    const moved = Math.hypot(e.clientX - pt.sx, e.clientY - pt.sy);
    const isTap = !multi.current && moved < 10 && performance.now() - pt.t < 450;
    if (pointers.current.size === 0) { multi.current = false; g.current.dragging = false; }
    if (isTap && p.pickEnabled) {
      g.current.tap = { x: e.clientX, y: e.clientY }; // viewport coordinates
      g.current.vel = 0;
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    g.current.zoom = THREE.MathUtils.clamp(g.current.zoom * (e.deltaY < 0 ? 1.08 : 0.93), 1, 1.8);
  };

  return (
    <div ref={wrap} className="tree-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
      <Canvas frameloop={p.paused ? 'never' : 'always'} dpr={dpr} gl={{ antialias: p.perf !== 'low', alpha: true, powerPreference: 'high-performance' }}
        camera={{ position: [0, 3, 10], fov: 40, near: 0.5, far: 60 }}>
        <PerformanceMonitor onDecline={() => setDpr((d) => Math.max(1, d - 0.5))} />
        <ambientLight intensity={0.55} color="#ffe2c4" />
        <hemisphereLight args={['#fff1d6', '#5e0710', 0.7]} />
        <directionalLight position={[3, 8, 6]} intensity={1.8} color="#fff4e0" />
        <directionalLight position={[-5, 3, -4]} intensity={0.9} color="#ff9e7a" />
        <CameraRig index={p.activeIndex} g={g} />
        {p.branches.map((b, i) => (
          <ChristmasTree key={b.id} index={i} color={b.color} count={p.counts[i] ?? 0} active={i === p.activeIndex}
            g={g} perf={p.perf} reduced={p.reduced} autoSpin={!p.pickEnabled} selectedSlots={i === p.activeIndex ? p.selectedSlots : NONE}
            removed={p.removed && p.removed.index === i ? p.removed : null} onPick={p.onPick} api={p.api} />
        ))}
        {!p.reduced && <Snow count={p.perf === 'high' ? 300 : p.perf === 'mid' ? 200 : 100} />}
      </Canvas>
    </div>
  );
}

function CameraRig({ index, g }: { index: number; g: MutableRefObject<Gesture> }) {
  const { camera, size, gl } = useThree();
  const anim = useRef({ from: index * SPACING, to: index * SPACING, t0: 0 });
  const bandBottom = useRef(150);
  useEffect(() => {
    const host = gl.domElement.closest('.stage-layer') as HTMLElement | null;
    bandBottom.current = host ? parseFloat(getComputedStyle(host).getPropertyValue('--band-bottom')) || 150 : 150;
  }, [gl, size.width, size.height]);
  useEffect(() => {
    anim.current = { from: camera.position.x, to: index * SPACING, t0: performance.now() };
  }, [index, camera]);
  useFrame(() => {
    const a = anim.current;
    const k = Math.min(1, (performance.now() - a.t0) / 600); // 0.6 s
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const x = a.from + (a.to - a.from) * e;
    // The canvas runs to the bottom of the screen (so the snow never gets cut off), but the tree is framed
    // in the band above the bottom buttons: render the band's view and let it extend downward.
    const band = Math.max(200, size.height - bandBottom.current);
    const cam = camera as THREE.PerspectiveCamera;
    const aspect = size.width / band;
    const fit = aspect < 0.75 ? 0.75 / aspect : 1; // narrow screens step back to fit the tree
    const dist = (10.2 * fit) / g.current.zoom;
    camera.position.set(x, 3 + (g.current.zoom - 1) * 0.6, dist);
    camera.lookAt(x, 2.75 + (g.current.zoom - 1) * 0.5, 0);
    // off-centre frustum: same framing as a band-tall view, extended downward to the bottom of the canvas
    const top = cam.near * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const right = top * aspect;
    cam.projectionMatrix.makePerspective(-right, right, top, top - 2 * top * (size.height / band), cam.near, cam.far);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  });
  return null;
}

// ---------- realistic fir from needle cards (same technique as game-ready trees: alpha-tested sprig textures) ----------
let _glow: THREE.Texture | null = null, _shadow: THREE.Texture | null = null, _sprig: THREE.Texture | null = null;
function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glowTex = () => (_glow ??= canvasTex(64, 64, (x) => {
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.22, 'rgba(255,235,190,.8)'); g.addColorStop(1, 'rgba(255,200,120,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
}));
/** Alpha for the snow ground: solid in the middle, fading out so it never shows a hard edge. */
let _snowEdge: THREE.Texture | null = null;
const snowEdgeTex = () => (_snowEdge ??= (() => {
  const t = canvasTex(128, 128, (x) => {
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#fff'); g.addColorStop(0.55, '#fff'); g.addColorStop(0.8, '#999'); g.addColorStop(1, '#000');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  });
  t.colorSpace = THREE.NoColorSpace;
  return t;
})());
const shadowTex = () => (_shadow ??= canvasTex(128, 128, (x) => {
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(40,10,10,.55)'); g.addColorStop(0.55, 'rgba(40,10,10,.25)'); g.addColorStop(1, 'rgba(40,10,10,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
}));
/** Fir sprig painted once: twig from left (base) to right (tip), needles both sides, lighter new growth at the tip. */
const sprigTex = () => (_sprig ??= (() => {
  const W = 512, H = 192, cy = H / 2;
  const t = canvasTex(W, H, (x) => {
    const r = seeded(77);
    x.lineCap = 'round';
    const needles = (x0: number, y0: number, ang: number, len: number, maxN: number, scale: number) => {
      const steps = Math.floor(len / 2.6);
      for (let i = 0; i < steps; i++) {
        const f = i / steps, px = x0 + Math.cos(ang) * len * f, py = y0 + Math.sin(ang) * len * f;
        const nl = maxN * (1 - f * 0.55) * (0.75 + r() * 0.4) * scale;
        for (const side of [-1, 1]) {
          const a = ang + side * (0.85 + r() * 0.35);
          const tip = f > 0.78;
          x.strokeStyle = `hsl(${(tip ? 92 : 108) + r() * 18}, ${45 + r() * 20}%, ${(tip ? 40 : 22) + r() * 16}%)`;
          x.lineWidth = 2.2 * scale;
          x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * nl, py + Math.sin(a) * nl); x.stroke();
        }
      }
      x.strokeStyle = '#4a3a1e'; x.lineWidth = 3 * scale;
      x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len); x.stroke();
    };
    // side twigs first, main twig on top
    for (const [fx, s] of [[0.22, -1], [0.34, 1], [0.48, -1], [0.6, 1], [0.72, -1]] as const) {
      needles(W * fx, cy, s * 0.62, W * (0.3 - fx * 0.18), 22, 0.8);
    }
    needles(8, cy, 0, W - 20, 34, 1);
  });
  t.anisotropy = 4;
  return t;
})());

/** Card along +x from 0 (twig base) to 1 (tip), bending down toward the tip. horizontal: bends along local z; vertical: along local y. */
const cardCache = new Map<string, THREE.BufferGeometry>();
function cardGeo(kind: 'h' | 'v') {
  const hit = cardCache.get(kind);
  if (hit) return hit;
  const g = new THREE.PlaneGeometry(1, 1, 4, 1);
  g.translate(0.5, 0, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const xx = p.getX(i), bend = 0.35 * xx * xx;
    if (kind === 'h') p.setZ(i, -bend); else p.setY(i, p.getY(i) - bend);
  }
  g.computeVertexNormals();
  cardCache.set(kind, g);
  return g;
}

const topperGeo = (() => {
  const s = new THREE.Shape();
  for (let i = 0; i < 16; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 8, rr = i % 2 ? 0.3 : i % 4 === 0 ? 1 : 0.62;
    if (i === 0) s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.03, bevelSegments: 1 });
  g.center();
  return g;
})();

function ChristmasTree(props: {
  index: number; color: string; count: number; active: boolean; g: MutableRefObject<Gesture>; perf: PerfTier; reduced: boolean; autoSpin: boolean;
  selectedSlots: number[]; removed: { slots: number[]; nonce: number } | null; onPick: TreeSceneProps['onPick']; api: MutableRefObject<TreeApi | null>;
}) {
  const { index, count, active, g, perf, reduced } = props;
  const outer = useRef<THREE.Group>(null);
  const group = useRef<THREE.Group>(null);
  const rot = useRef(index * 0.9);
  const { camera, size, gl } = useThree();
  const low = perf === 'low';

  // ---------- star slots: visible = min(maxStars, remaining); a picked star disappears and a new one grows ----------
  const [slots, setSlots] = useState<{ id: number; born: number }[]>(() => initialSlots(index * 97 + 13, count).map((id) => ({ id, born: 0 })));
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    setSlots((cur) => {
      let next = cur;
      if (props.removed && props.removed.nonce !== lastNonce.current) {
        lastNonce.current = props.removed.nonce;
        next = next.filter((s) => !props.removed!.slots.includes(s.id));
      }
      if (next.length > count) next = next.slice(0, count);
      const free = SLOTS.map((s) => s.id).filter((id) => !next.some((s) => s.id === id) && !props.removed?.slots.includes(id));
      const add: { id: number; born: number }[] = [];
      while (next.length + add.length < count && free.length) add.push({ id: free.splice(secureInt(free.length), 1)[0], born: performance.now() + 900 });
      return add.length || next !== cur ? [...next, ...add] : cur;
    });
  }, [count, props.removed]);

  // ---------- needle cards, ornaments, lights: built once per tree ----------
  const parts = useMemo(() => {
    const r = seeded(index * 131 + 9);
    const up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4();
    const H: THREE.Matrix4[] = [], HC: THREE.Color[] = [], V: THREE.Matrix4[] = [], VC: THREE.Color[] = [];
    const tint = (y: number, inner: number) => {
      const t = (y - Y0) / (Y1 - Y0), k = (0.78 + r() * 0.3) * (0.86 + t * 0.14) * inner;
      return new THREE.Color(k * (0.96 + r() * 0.08), k, k * (0.9 + r() * 0.1));
    };
    const card = (list: THREE.Matrix4[], cols: THREE.Color[], base: THREE.Vector3, d: THREE.Vector3, side: THREE.Vector3, len: number, w: number, y: number, inner = 1) => {
      const n = new THREE.Vector3().crossVectors(d, side).normalize();
      m.makeBasis(d.clone().multiplyScalar(len), side.clone().multiplyScalar(w), n.multiplyScalar(w)).setPosition(base);
      list.push(m.clone()); cols.push(tint(y, inner));
    };
    for (const b of BRANCHES) {
      const d = new THREE.Vector3(Math.cos(b.theta) * Math.cos(b.droop), -Math.sin(b.droop), Math.sin(b.theta) * Math.cos(b.droop));
      const xA = new THREE.Vector3().crossVectors(up, d).normalize(), zA = new THREE.Vector3().crossVectors(xA, d).normalize();
      const base = new THREE.Vector3(Math.cos(b.theta) * BASE_R, b.y, Math.sin(b.theta) * BASE_R);
      card(H, HC, base, d, xA, b.len, b.w, b.y);                        // flat spray (seen from above / front)
      card(V, VC, base, d, zA, b.len * 0.96, b.w * 0.7, b.y, 0.9);      // crossed card (volume from the side)
      if (!low) {
        for (const s of [-1, 1]) {                                      // side sprigs fill the gaps between branches
          const d2 = d.clone().applyAxisAngle(up, s * (0.5 + r() * 0.2)).normalize();
          const x2 = new THREE.Vector3().crossVectors(up, d2).normalize();
          const b2 = base.clone().addScaledVector(d, b.len * (0.3 + r() * 0.12));
          card(H, HC, b2, d2, x2, b.len * (0.5 + r() * 0.12), b.w * 0.75, b.y, 0.95);
        }
      }
    }
    // leader at the very top
    for (let i = 0; i < 3; i++) {
      const th = (i / 3) * Math.PI;
      const d = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
      card(V, VC, new THREE.Vector3(0, Y1 - 0.45, 0), d, side, 0.65, 0.32, Y1);
    }

    const orn: { p: THREE.Vector3; c: THREE.Color; s: number }[] = [];
    for (let i = 0; i < (low ? 34 : 56); i++) {
      const u = (i + r()) / (low ? 34 : 56);
      const y = Y0 + 0.15 + (1 - Math.sqrt(1 - u)) * (Y1 - Y0 - 0.75), th = i * 2.399 + r() * 0.6, rad = radiusAt(y) * (0.84 + r() * 0.08);
      const gold = r() < 0.14;
      orn.push({ p: new THREE.Vector3(Math.cos(th) * rad, y - 0.08, Math.sin(th) * rad), c: new THREE.Color(gold ? '#d9a43a' : r() < 0.5 ? '#c40d23' : '#a8091c'), s: 0.085 + r() * 0.035 });
    }
    const nL = low ? 60 : 110, lp = new Float32Array(nL * 3), lc = new Float32Array(nL * 3);
    for (let i = 0; i < nL; i++) {
      const k = i / nL, y = Y0 + 0.1 + k * (Y1 - Y0 - 0.4), th = k * Math.PI * 2 * 7 + r() * 0.5, rad = radiusAt(y) * (0.74 + r() * 0.12);
      lp.set([Math.cos(th) * rad, y - 0.1, Math.sin(th) * rad], i * 3);
      lc.set([1, 0.8, 0.45], i * 3);
    }
    const lights = new THREE.BufferGeometry();
    lights.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    lights.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    return { H, HC, V, VC, orn, lights, nL };
  }, [index, low]);

  const topper = useRef<THREE.Group>(null);
  const hRef = useRef<THREE.InstancedMesh>(null), vRef = useRef<THREE.InstancedMesh>(null), ornRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const fill = (im: THREE.InstancedMesh | null, ms: THREE.Matrix4[], cs: THREE.Color[]) => {
      if (!im) return;
      ms.forEach((mm, i) => { im.setMatrixAt(i, mm); im.setColorAt(i, cs[i]); });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
    };
    fill(hRef.current, parts.H, parts.HC);
    fill(vRef.current, parts.V, parts.VC);
    const om = new THREE.Matrix4();
    fill(ornRef.current, parts.orn.map((o) => om.makeScale(o.s, o.s, o.s).setPosition(o.p).clone()), parts.orn.map((o) => o.c));
  }, [parts]);

  const needleMat = useMemo(() => new THREE.MeshLambertMaterial({ map: sprigTex(), alphaTest: 0.45, side: THREE.DoubleSide }), []);

  const starRefs = useRef(new Map<number, THREE.Object3D>());
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const warm = useMemo(() => [[1, 0.8, 0.45], [1, 0.58, 0.25], [1, 0.93, 0.8], [0.3, 0.18, 0.08]], []);
  const frame = useRef(0);

  const frontStars = () => {
    const out: { slot: number; x: number; y: number }[] = [];
    const rect = gl.domElement.getBoundingClientRect();
    for (const s of slots) {
      if (Math.sin(SLOTS[s.id].theta - rot.current) < 0.3) continue; // behind the tree: not tappable
      const obj = starRefs.current.get(s.id);
      if (!obj) continue;
      obj.getWorldPosition(tmp).project(camera);
      out.push({ slot: s.id, x: rect.left + (tmp.x * 0.5 + 0.5) * size.width, y: rect.top + (-tmp.y * 0.5 + 0.5) * size.height });
    }
    return out;
  };
  useEffect(() => {
    if (active) props.api.current = { randomFront: () => { const f = frontStars(); return f.length ? f[secureInt(f.length)] : null; } };
  });

  useFrame((_, dt) => {
    const visible = Math.abs(camera.position.x - index * SPACING) < SPACING * 0.85; // off-screen trees are not drawn
    if (outer.current) outer.current.visible = visible;
    if (!visible && !active) return;
    const now = performance.now(), G = g.current;
    if (active) {
      if (!G.dragging && Math.abs(G.vel) > 0.001) { G.rot += G.vel * dt; G.vel *= Math.exp(-dt * 2.6); }
      if (props.autoSpin && !reduced && now - G.lastInput > 2500 && Math.abs(G.vel) < 0.05) G.rot += 0.14 * dt;
      rot.current = G.rot;
      if (G.tap) {
        const tap = G.tap; G.tap = null;
        let best: { slot: number; x: number; y: number; d: number } | null = null;
        for (const f of frontStars()) {
          const dx = Math.abs(f.x - tap.x), dy = Math.abs(f.y - tap.y);
          if (dx <= HIT && dy <= HIT) { const d = dx * dx + dy * dy; if (!best || d < best.d) best = { ...f, d }; }
        }
        if (best) props.onPick(best.slot, best.x, best.y);
      }
    } else if (!reduced) rot.current += 0.08 * dt;
    if (group.current) group.current.rotation.y = rot.current;
    if (topper.current) topper.current.rotation.y = -rot.current; // topper always faces the viewer

    for (const s of slots) {
      const obj = starRefs.current.get(s.id) as THREE.Mesh | undefined;
      if (!obj) continue;
      const front = Math.sin(SLOTS[s.id].theta - rot.current) >= 0.3;
      const grow = s.born ? THREE.MathUtils.clamp((now - s.born) / 800, 0, 1) : 1;
      const sel = props.selectedSlots.includes(s.id);
      obj.scale.setScalar(Math.max(0.0001, 0.14 * (sel ? 1.45 : 1) * (grow < 1 ? 1 - Math.pow(1 - grow, 3) : 1)));
      obj.rotation.set(0, -rot.current, sel && !reduced ? Math.sin(now / 70) * 0.25 : 0); // always face the viewer
      (obj.material as THREE.MeshStandardMaterial).emissiveIntensity = sel ? 1.4 : front ? 0.7 : 0.12;
    }
    if (++frame.current % 6 === 0 && !reduced) {
      const a = parts.lights.attributes.color as THREE.BufferAttribute, arr = a.array as Float32Array, tt = Math.floor(now / 400);
      for (let i = 0; i < parts.nL; i++) { const c = warm[(i * 7 + tt) % 11 === 0 ? 3 : i % 3]; arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2]; }
      a.needsUpdate = true;
    }
  });

  return (
    <group ref={outer} position={[index * SPACING, 0, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <circleGeometry args={[5.2, 48]} />
        <meshLambertMaterial color="#fff7f2" alphaMap={snowEdgeTex()} transparent depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <planeGeometry args={[4.8, 4.8]} />
        <meshBasicMaterial map={shadowTex()} transparent depthWrite={false} />
      </mesh>
      {/* round red stand under the tree */}
      <mesh position={[0, 0.09, 0]}>
        <cylinderGeometry args={[0.95, 1.05, 0.18, 32]} />
        <meshPhongMaterial color="#7e1420" shininess={40} />
      </mesh>
      <mesh position={[0, 0.185, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.86, 0.95, 40]} />
        <meshLambertMaterial color="#d9a43a" />
      </mesh>
      <Gifts />
      <group ref={group}>
        <mesh position={[0, 0.45, 0]}>
          <cylinderGeometry args={[0.09, 0.14, 0.9, 8]} />
          <meshLambertMaterial color="#4a2f22" />
        </mesh>
        {/* dark inner volume so no sky shows through the needles */}
        <mesh position={[0, (Y0 + Y1) / 2 - 0.1, 0]}>
          <coneGeometry args={[R_BASE * 0.68, Y1 - Y0 + 0.2, 14]} />
          <meshLambertMaterial color="#18361a" />
        </mesh>
        <instancedMesh ref={vRef} args={[cardGeo('v'), needleMat, parts.V.length]} />
        <instancedMesh ref={hRef} args={[cardGeo('h'), needleMat, parts.H.length]} />
        <instancedMesh ref={ornRef} args={[undefined, undefined, parts.orn.length]}>
          <sphereGeometry args={[1, low ? 10 : 16, low ? 8 : 12]} />
          <meshPhongMaterial shininess={110} specular="#ffffff" />
        </instancedMesh>
        <points geometry={parts.lights}>
          <pointsMaterial map={glowTex()} size={0.16} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </points>
        {slots.map((s) => {
          const sl = SLOTS[s.id];
          return (
            <mesh key={s.id} ref={(o) => { if (o) starRefs.current.set(s.id, o); else starRefs.current.delete(s.id); }}
              geometry={starGeo} position={[Math.cos(sl.theta) * sl.r, sl.y, Math.sin(sl.theta) * sl.r]} scale={0.14}>
              <meshStandardMaterial color="#f7c948" emissive="#f2b33a" emissiveIntensity={0.7} metalness={0.45} roughness={0.3} />
            </mesh>
          );
        })}
        {props.selectedSlots.filter((id) => slots.some((s) => s.id === id)).map((id) => (
          <Halo key={id} slot={SLOTS[id]} reduced={reduced} />
        ))}
        <group ref={topper} position={[0, Y1 + 0.32, 0]}>
          <mesh scale={0.34} geometry={topperGeo}>
            <meshStandardMaterial color="#ffd75e" emissive="#e0a020" emissiveIntensity={0.8} metalness={0.8} roughness={0.25} toneMapped={false} />
          </mesh>
          <sprite scale={1.1}>
            <spriteMaterial map={glowTex()} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.55} toneMapped={false} />
          </sprite>
        </group>
      </group>
    </group>
  );
}

function Halo({ slot, reduced }: { slot: Slot; reduced: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => { if (ref.current && !reduced) ref.current.scale.setScalar(1 + Math.sin(performance.now() / 260) * 0.12); });
  const out = 1.08;
  return (
    <Billboard position={[Math.cos(slot.theta) * slot.r * out, slot.y, Math.sin(slot.theta) * slot.r * out]}>
      <mesh ref={ref}>
        <circleGeometry args={[0.34, 28]} />
        <meshBasicMaterial color="#fff1b8" transparent opacity={0.45} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </Billboard>
  );
}

function Gifts() {
  return (
    <group>
      {[[-1.5, 0.28, 1.4, 0.55, '#e6192b', 0.4], [1.35, 0.22, 1.5, 0.45, '#f2c14e', -0.3], [0.2, 0.18, 2.1, 0.36, '#ffffff', 0.2]].map(([x, y, z, s, c, r], i) => (
        <group key={i} position={[x as number, y as number, z as number]} rotation={[0, r as number, 0]}>
          <mesh><boxGeometry args={[s as number, (s as number) * 0.9, s as number]} /><meshStandardMaterial color={c as string} roughness={0.5} /></mesh>
          <mesh><boxGeometry args={[(s as number) * 1.02, (s as number) * 0.92, (s as number) * 0.18]} /><meshStandardMaterial color={c === '#f2c14e' ? '#e6192b' : '#f2c14e'} metalness={0.4} /></mesh>
        </group>
      ))}
    </group>
  );
}

function Snow({ count }: { count: number }) {
  const ref = useRef<THREE.Points>(null);
  const { camera } = useThree();
  const [geo, speeds] = useMemo(() => {
    const pos = new Float32Array(count * 3), sp = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 12; pos[i * 3 + 1] = Math.random() * 9; pos[i * 3 + 2] = (Math.random() - 0.5) * 8;
      sp[i] = 0.35 + Math.random() * 0.6;
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return [gg, sp] as const;
  }, [count]);
  const tex = useMemo(() => {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d')!, gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(c);
  }, []);
  useFrame((st, dt) => {
    const a = geo.attributes.position as THREE.BufferAttribute, arr = a.array as Float32Array, t = st.clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] -= speeds[i] * dt;
      arr[i * 3] += Math.sin(t + i) * 0.002;
      if (arr[i * 3 + 1] < 0) { arr[i * 3 + 1] = 9; }
    }
    a.needsUpdate = true;
    if (ref.current) ref.current.position.x = camera.position.x;
  });
  return (
    <points ref={ref} geometry={geo}>
      <pointsMaterial map={tex} size={0.12} transparent opacity={0.9} depthWrite={false} color="#ffffff" />
    </points>
  );
}
