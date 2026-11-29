/**
 * Draw simulation: 10,000 full campaigns per branch, never touches the real database.
 * Run: npm run simulate   (writes reports/simulation.md)
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import seed from '../src/data/seed.json';
import { computeOdds, pick, type OddsInput } from '../src/engine/odds';
import { evenPhases } from '../src/data/rules';
import { secureRandom } from '../src/lib/random';
import type { Campaign } from '../src/data/types';

const RUNS = Number(process.env.RUNS ?? 10000);
const DAY = 86_400_000;
const branches = ['b3', 'b1', 'siam', 'bangna'] as const;
const names: Record<string, string> = { b1: 'สาขา 1', b3: 'สาขา 3', siam: 'SIAM', bangna: 'บางนา' };
const prizesFor = (b: string): OddsInput[] =>
  seed.prizes.map((p) => {
    const n = (p.stock as Record<string, number>)[b] ?? 0;
    return { prizeId: p.id, tier: p.tier as OddsInput['tier'], initial: n, remaining: n, weight: 1, percent: 0, active: true };
  });

const lines: string[] = [];
const out = (s = '') => { lines.push(s); console.log(s); };
let allPass = true;
const check = (ok: boolean, label: string) => { if (!ok) allPass = false; out(`- ${ok ? 'ผ่าน' : '**ไม่ผ่าน**'} · ${label}`); };

out(`# รายงานจำลองการสุ่ม KVK สอยดาว`);
out(`\nรัน ${new Date().toISOString()} · ${RUNS.toLocaleString()} แคมเปญเต็มต่อสาขา · สุ่มด้วย crypto.getRandomValues\n`);

for (const b of branches) {
  const base = prizesFor(b);
  const total = base.reduce((s, p) => s + p.initial, 0);
  out(`## ${names[b]} (${total} ดวง)`);

  // ---- 1) Mode A, pacing off ----
  const cA = { drawMode: 'stock', pacing: { enabled: false, phases: [], dailyCapGold: 0 } } as Pick<Campaign, 'drawMode' | 'pacing'>;
  const firstHits = new Map<string, number>();
  let exact = 0, negative = 0, drawsTotal = 0;
  for (let r = 0; r < RUNS; r++) {
    const rows = base.map((p) => ({ ...p }));
    let n = 0;
    for (;;) {
      const o = computeOdds(rows, cA, { now: 0, goldDrawnToday: 0 });
      const hit = pick(o.rows, secureRandom());
      if (!hit) break;
      const row = rows.find((x) => x.prizeId === hit.prizeId)!;
      row.remaining--;
      if (row.remaining < 0) negative++;
      if (n === 0) firstHits.set(hit.prizeId, (firstHits.get(hit.prizeId) ?? 0) + 1);
      n++;
    }
    drawsTotal += n;
    if (n === total && rows.every((x) => x.remaining === 0)) exact++;
  }
  out(`\n**โหมด A ไม่เปิด pacing**`);
  check(exact === RUNS && negative === 0, `แจกครบพอดี ${exact.toLocaleString()}/${RUNS.toLocaleString()} รอบ · ${total} ดวงต่อรอบ · สต็อกติดลบ ${negative} ครั้ง`);
  let maxDev = 0, worst = '';
  for (const p of base) {
    if (!p.initial) continue;
    const expected = p.initial / total, actual = (firstHits.get(p.prizeId) ?? 0) / RUNS;
    const dev = Math.abs(actual - expected) * 100;
    if (dev > maxDev) { maxDev = dev; worst = `${seed.prizes.find((x) => x.id === p.prizeId)!.name} คาด ${(expected * 100).toFixed(2)}% ได้ ${(actual * 100).toFixed(2)}%`; }
  }
  check(maxDev <= 1, `สิทธิ์แรกออกตรงสัดส่วนสต็อก คลาดสูงสุด ${maxDev.toFixed(2)} จุด% (${worst})`);

  // ---- 2) Mode A + pacing (4 phases, 3 gold/day), draws spread over 31 days ----
  const start = 0, end = 31 * DAY;
  const cP = { drawMode: 'stock', pacing: { enabled: true, phases: evenPhases(start, end, 4), dailyCapGold: 3 } } as Pick<Campaign, 'drawMode' | 'pacing'>;
  let paceExact = 0, phaseViol = 0, dayViol = 0, autoUnlockRuns = 0, autoUnlockDraws = 0;
  const goldFirstDay: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const rows = base.map((p) => ({ ...p }));
    const times = Array.from({ length: total }, () => start + secureRandom() * (end - start)).sort((a, b) => a - b);
    const goldByDay = new Map<number, number>();
    let unlockedThisRun = false;
    for (const t of times) {
      const day = Math.floor(t / DAY);
      const o = computeOdds(rows, cP, { now: t, goldDrawnToday: goldByDay.get(day) ?? 0 });
      const hit = pick(o.rows, secureRandom())!;
      const row = rows.find((x) => x.prizeId === hit.prizeId)!;
      row.remaining--;
      if (o.autoUnlocked) { unlockedThisRun = true; autoUnlockDraws++; }
      else if (row.tier === 'gold') {
        const drawn = row.initial - row.remaining;
        if (drawn > Math.floor(row.initial * o.share + 1e-9)) phaseViol++;
        if ((goldByDay.get(day) ?? 0) + 1 > 3) dayViol++;
      }
      if (row.tier === 'gold') goldByDay.set(day, (goldByDay.get(day) ?? 0) + 1);
    }
    if (unlockedThisRun) autoUnlockRuns++;
    if (rows.every((x) => x.remaining === 0)) paceExact++;
    goldFirstDay.push(goldByDay.get(0) ?? 0);
  }
  out(`\n**โหมด A + pacing (4 ช่วง, ทองไม่เกิน 3 ดวง/วัน, สิทธิ์กระจาย 31 วัน)**`);
  check(paceExact === RUNS, `แจกครบทุกชิ้นเมื่อสิทธิ์ครบ ${paceExact.toLocaleString()}/${RUNS.toLocaleString()} รอบ`);
  check(phaseViol === 0, `รางวัลทองออกเกินสัดส่วนช่วง ${phaseViol} ครั้ง`);
  check(dayViol === 0, `รางวัลทองออกเกินเพดานรายวัน ${dayViol} ครั้ง (ไม่นับการปลดล็อกอัตโนมัติ)`);
  out(`- ข้อมูล · ปลดล็อกอัตโนมัติเกิดใน ${autoUnlockRuns.toLocaleString()} รอบ (${autoUnlockDraws.toLocaleString()} ครั้งรวม) ทุกครั้งเขียน audit log ในแอปจริง`);
  out(`- ข้อมูล · รางวัลทองวันแรกเฉลี่ย ${(goldFirstDay.reduce((s, x) => s + x, 0) / RUNS).toFixed(2)} ดวง`);
  out(`- ข้อมูล · สิทธิ์รวม ${drawsTotal.toLocaleString()} ครั้งในชุดแรก`);
  out('');
}
out(`\n**สรุป: ${allPass ? 'ผ่านทุกข้อ' : 'มีข้อไม่ผ่าน'}**`);
mkdirSync('reports', { recursive: true });
writeFileSync('reports/simulation.md', '﻿' + lines.join('\n'));
process.exit(allPass ? 0 : 1);
