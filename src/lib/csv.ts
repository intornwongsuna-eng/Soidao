import type { Branch, Draw, Prize, Stock } from '../data/types';
import { th } from '../i18n/th';

const esc = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
/** UTF-8 with BOM so Excel opens Thai correctly. */
export const toCsv = (rows: unknown[][]) => new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });

export function drawsCsv(draws: Draw[], branches: Branch[]) {
  const bn = new Map(branches.map((b) => [b.id, b.name]));
  return toCsv([
    ['วันเวลา', 'สาขา', 'เลขบิล', 'ยอด', 'ชื่อ', 'เบอร์ 4 ตัว', 'รางวัล', 'ระดับ', 'มูลค่า', 'รหัสรางวัล', 'สถานะ', 'พนักงาน', 'ที่มา', 'เหตุผลที่ยกเลิก', 'รอบ', 'รหัสตรวจสอบ'],
    ...[...draws].sort((a, b) => a.id - b.id).map((d) => [
      new Date(d.createdAt).toLocaleString('th-TH'), bn.get(d.branchId), d.billNo, d.billAmount, d.customerName, d.phoneLast4,
      d.prizeName, th.tier[d.tierAtDraw], d.valueAtDraw, d.prizeCode, th.status[d.status], d.staffId,
      d.source === 'ticket' ? 'สลาก ' + d.ticketNo : 'สุ่มในเว็บ', d.voidReason ?? '', d.round, d.hash,
    ]),
  ]);
}

export const PRIZE_CSV_HEAD = ['id', 'name', 'tier', 'valueTHB', 'conditionText', 'validUntil', 'weight', 'percent', 'active', 'b1', 'b3', 'siam', 'bangna'];
export function prizesCsv(prizes: Prize[], stock: Stock[]) {
  const st = (p: string, b: string) => stock.find((s) => s.prizeId === p && s.branchId === b)?.initial ?? 0;
  return toCsv([PRIZE_CSV_HEAD, ...prizes.map((p) => [p.id, p.name, p.tier, p.valueTHB, p.conditionText, p.validUntil, p.weight, p.percent, p.active ? 1 : 0, st(p.id, 'b1'), st(p.id, 'b3'), st(p.id, 'siam'), st(p.id, 'bangna')])]);
}

/** Minimal RFC-4180 parser (quotes, commas, newlines). */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
