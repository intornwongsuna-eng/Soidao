/**
 * Every on-screen text lives here. Customer-facing lines (marked AD) must match the wording
 * approved for advertising (สบส./สสจ.) before go-live; edit them here only.
 */
export const th = {
  brand: { name: 'KVK', sub: 'CENTER CLINIC' },
  common: {
    cancel: 'ยกเลิก', save: 'บันทึก', close: 'ปิด', back: 'กลับ', next: 'ถัดไป', confirm: 'ยืนยัน', yes: 'ใช่', no: 'ไม่',
    baht: 'บาท', stars: 'ดวง', loading: 'กำลังโหลด…', error: 'เกิดข้อผิดพลาด', reason: 'เหตุผล', required: 'จำเป็น',
    all: 'ทั้งหมด', search: 'ค้นหา', export: 'ส่งออก', import: 'นำเข้า', edit: 'แก้ไข', add: 'เพิ่ม', delete: 'ลบ',
  },
  tier: { gold: 'ทอง', silver: 'เงิน', green: 'เขียว' },
  tierLong: { gold: 'รางวัลระดับทอง', silver: 'รางวัลระดับเงิน', green: 'รางวัลระดับเขียว' },
  status: { committed: 'รอเปิดการ์ด', revealed: 'เปิดแล้ว (ยังไม่มอบ)', redeemed: 'มอบแล้ว', void: 'โมฆะ' },
  rotate: 'กรุณาหมุนเครื่องเป็นแนวตั้ง',

  // ---------- S1 ----------
  idle: {
    title: 'สอยดาวคริสต์มาส', // AD
    subtitle: (min: string) => `ทุกยอดซื้อ ${min} บาท สอยได้ 1 ดวง`, // AD
    remaining: (n: number) => `ดาวคงเหลือ ${n} ดวง`,
    start: 'เริ่มสอยดาว',
    viewOnly: 'ดูอย่างเดียว',
    odds: 'รายการรางวัลและโอกาส',
    soldOut: 'ดาวหมดแล้ว ขอบคุณที่ร่วมสนุก', // AD
    closed: 'กิจกรรมสิ้นสุดแล้ว ขอบคุณที่ร่วมสนุก', // AD
    notStarted: 'กิจกรรมยังไม่เริ่ม',
    demoBadge: 'โหมดสาธิต · ไม่ใช่การสุ่มจริง',
    draftBadge: 'โหมดซ้อม · แคมเปญยังเป็นร่าง',
    ticketBadge: 'โหมดสลากจริง',
    tapToStart: 'แตะเพื่อเริ่ม',
    soundOn: 'เปิดเสียง', soundOff: 'ปิดเสียง',
  },

  // ---------- S2 ----------
  staff: {
    title: 'เปิดสิทธิ์สอยดาว',
    sub: (b: string) => `สำหรับพนักงาน · ${b}`,
    bill: 'เลขบิล', amount: 'ยอดบิล', name: 'ชื่อลูกค้า', nameOpt: '(ไม่บังคับ)', phone: 'เบอร์ 4 ตัวท้าย', pin: 'PIN พนักงาน',
    ticketPrize: 'รางวัลตามสลาก', ticketNo: 'เลขสลาก', ticketPick: 'เลือกรางวัลที่เขียนบนสลาก',
    ok: (min: string) => `✓ ครบเกณฑ์ ${min} บาท`,
    short: (n: string) => `ยังขาดอีก ${n} บาท`,
    rights: (n: number) => `ได้ ${n} สิทธิ์`,
    rightsLeft: (left: number, total: number) => `เหลือ ${left} จาก ${total} สิทธิ์`,
    rule: (max: number) => `1 บิล สอยได้สูงสุด ${max} ดวง`,
    calc: (amount: string, min: string, n: number) => `${amount} ÷ ${min} = ${n} สิทธิ์ (ปัดเศษลง)`,
    capped: (max: number) => `ครบเพดาน ${max} สิทธิ์ต่อบิล`,
    toNext: (n: string) => `ซื้อเพิ่มอีก ${n} บาท ได้เพิ่ม 1 สิทธิ์`,
    billNew: 'เลขบิลนี้ยังไม่เคยใช้',
    dup: 'เลขบิลนี้ใช้สิทธิ์ครบแล้ว',
    dupAt: (when: string, prize: string, code: string) => `${when} · ${prize} · ${code}`,
    badPin: 'PIN พนักงานไม่ถูกต้อง',
    handOver: 'ส่งเครื่องให้ลูกค้า',
    dailyCsv: 'สรุปประจำวัน (CSV)',
    records: 'ประวัติ / มอบรางวัลภายหลัง',
    manage: 'จัดการรางวัล (ผู้จัดการ)',
    managePin: 'PIN ผู้จัดการ · จัดการรางวัล',
    clock: 'เวลาของเครื่องย้อนหลังกว่ารายการล่าสุด ตั้งเวลาเครื่องให้ถูกก่อน',
    blocked: {
      campaign_closed: 'แคมเปญปิดแล้ว', not_started: 'แคมเปญยังไม่เริ่ม', ended: 'หมดเขตแคมเปญแล้ว',
      no_stock: 'ดาวของสาขานี้หมดแล้ว', ticket_empty: 'รางวัลนี้หมดแล้ว ตรวจเลขบนสลากอีกครั้ง', demo: 'เครื่องนี้อยู่ในโหมดสาธิต',
      below_min: 'ยอดบิลไม่ถึงเกณฑ์', dup_bill: 'เลขบิลนี้ใช้สิทธิ์ครบแล้ว', clock: 'เวลาเครื่องไม่ถูกต้อง',
    } as Record<string, string>,
  },

  // ---------- S3 ----------
  pick: {
    hello: (name: string) => (name ? `คุณ ${name}` : 'ยินดีต้อนรับ'),
    hasRights: (n: number) => `มีสิทธิ์สอยดาว ${n} ดวง`, // AD
    hint: 'ปัดหมุนต้นไม้ แล้วแตะดาวที่ชอบ',
    hintTicket: 'แตะดาวเพื่อเปิดรางวัลจากสลากของคุณ',
    confirm: 'ยืนยันดาวดวงนี้',
    openN: (n: number) => `เปิดดาว ${n} ดวงพร้อมกัน`,
    hintMulti: (n: number) => `แตะเลือกดาวได้ ${n} ดวง แล้วเปิดพร้อมกัน`,
    selected: (n: number, max: number) => `เลือกแล้ว ${n}/${max}`,
    fillAll: 'สุ่มเลือกให้ครบ',
    clear: 'ล้าง',
    chooseFirst: 'แตะดาวบนต้นไม้ก่อน',
    timeout: 'หมดเวลาแล้วระบบจะเลือกดาวให้',
    working: 'กำลังสอยดาว…',
  },

  // ---------- S4 ----------
  reveal: { skip: 'แตะเพื่อข้าม', demo: 'สาธิต · ไม่ใช่รางวัลจริง', openAll: (n: number) => `เปิดทั้งหมด ${n} ใบ`, tapCard: 'แตะการ์ดเพื่อเปิด', toSummary: 'ดูสรุปรางวัล' },

  // ---------- S5 ----------
  records: {
    title: 'ประวัติการสอย / มอบรางวัลภายหลัง',
    sub: 'สำหรับพนักงาน · ค้นหาแล้วกดมอบรางวัล',
    open: 'เปิดประวัติ',
    search: 'ค้นหาเลขบิล ชื่อ เบอร์ 4 ตัว หรือรหัสรางวัล',
    tabs: { waiting: 'รอมอบ', today: 'วันนี้', redeemed: 'มอบแล้ว', all: 'ทั้งหมด' },
    empty: 'ไม่พบรายการ',
    bill: 'บิล',
    expired: 'หมดอายุ',
    confirm: 'แตะอีกครั้งเพื่อยืนยัน',
    png: 'ภาพการ์ด',
    given: (prize: string, who: string) => `มอบ ${prize} ให้ ${who} แล้ว`,
    givenAt: (when: string) => `มอบเมื่อ ${when}`,
  },
  summary: {
    congrats: (name: string) => (name ? `ยินดีด้วยค่ะ คุณ${name}` : 'ยินดีด้วยค่ะ'), // AD
    code: 'รหัสรางวัล', valid: 'ใช้ได้ถึง', cond: 'เงื่อนไข', branch: 'สาขา',
    condDefault: (b: string) => `ใช้ที่${b} · โอนสิทธิ์ไม่ได้`,
    save: 'บันทึกภาพการ์ด', saveAll: (n: number) => `บันทึกภาพการ์ดทั้ง ${n} ใบ`, staffOnly: 'สำหรับพนักงาน',
    gotN: (n: number) => `ได้รับ ${n} รางวัล`, redeemAll: 'มอบทั้งหมดแล้ว', keepAll: 'เก็บสิทธิ์ไว้ทั้งหมด',
    redeem: 'มอบรางวัลแล้ว', keep: 'เก็บสิทธิ์ไว้', next: (n: number) => `สอยดวงถัดไป (เหลือ ${n})`, done: 'เสร็จ กลับหน้าต้นไม้',
    demoNote: 'นี่คือการสาธิต ไม่มีการตัดสต็อกหรือบันทึกรางวัล',
  },

  // ---------- S6 ----------
  odds: {
    title: 'รายการรางวัลและโอกาส',
    sub: (b: string, n: number) => `${b} · คงเหลือ ${n} ดวง · อัปเดตทุกครั้งที่สอย`,
    left: (n: number) => `คงเหลือ ${n}`,
    lockedPhase: 'ยังไม่เปิดในรอบนี้',
    lockedDaily: 'ครบจำนวนของวันนี้แล้ว',
    inactive: 'ปิดรางวัลแล้ว',
    out: 'หมดแล้ว',
    openNow: (n: number) => `เปิดแล้ว ${n}`,
    footer: 'โอกาส = คงเหลือของรางวัลที่เปิดอยู่ ÷ คงเหลือที่เปิดอยู่ทั้งหมด คำนวณใหม่ทุกครั้งที่มีการสอย',
    permit: (n: string) => `เลขที่อนุญาต ${n || '—'}`,
    ad: (n: string) => `เลขที่อนุมัติโฆษณา ${n || '—'}`,
    tabs: { all: 'ทั้งหมด', gold: 'ทอง', silver: 'เงิน', green: 'เขียว' },
  },

  // ---------- PIN / setup ----------
  pin: {
    manager: 'PIN ผู้จัดการ 6 หลัก', wrong: 'PIN ไม่ถูกต้อง', locked: (m: number) => `ใส่ผิดเกิน 5 ครั้ง ลองใหม่ใน ${m} นาที`,
  },
  setup: {
    title: 'ตั้งค่าเครื่องครั้งแรก',
    branchQ: 'เครื่องนี้ใช้ที่สาขาไหน', demo: 'โหมดสาธิตทุกสาขา (สุ่มจริงไม่ได้)',
    mgrPin: 'ตั้ง PIN ผู้จัดการ 6 หลัก', mgrPin2: 'ยืนยัน PIN ผู้จัดการ', staffName: 'ชื่อพนักงานคนแรก', staffPin: 'PIN พนักงาน 4 หลัก',
    pinMismatch: 'PIN ทั้งสองช่องไม่ตรงกัน', start: 'เริ่มใช้งาน',
    a2hs: 'แนะนำ: กด "เพิ่มลงหน้าจอหลัก" ในเมนูเบราว์เซอร์ เพื่อเปิดเต็มจอและใช้งานได้แม้เน็ตหลุด',
  },

  // ---------- admin ----------
  admin: {
    title: 'หลังบ้าน', exit: 'ออก',
    tabs: { dash: 'แดชบอร์ด', prizes: 'รางวัล', cards: 'ลายการ์ด', settings: 'ตั้งค่า', logs: 'บันทึก', backup: 'สำรอง/รีเซ็ต' },
    campaignStatus: { draft: 'ร่าง', live: 'เปิดใช้งาน', closed: 'ปิดแล้ว' },
    warn: {
      backup: 'ไม่ได้สำรองข้อมูลเกิน 24 ชั่วโมง', storage: 'พื้นที่เก็บข้อมูลใกล้เต็ม', chain: 'ห่วงโซ่ขาด: มีการแก้ข้อมูลนอกระบบ',
      clock: 'เวลาเครื่องย้อนหลังกว่ารายการล่าสุด', lowStock: (b: string, pct: string) => `${b} สต็อกเหลือ ${pct}`,
      persist: 'เบราว์เซอร์ยังไม่ยืนยันการเก็บข้อมูลถาวร ติดตั้งเป็นแอปบนหน้าจอหลักแล้วเปิดอีกครั้ง',
      draft: 'แคมเปญยังเป็นร่าง การสุ่มตอนนี้ถือเป็นการซ้อม ให้รีเซ็ตสาขาก่อนเปิดงานจริง',
    },
    reasonPrompt: 'แคมเปญเปิดใช้งานแล้ว ใส่เหตุผลของการแก้ไขนี้',
    resetWord: 'รีเซ็ต',
    checkUpdate: 'ตรวจหาอัปเดต',
    upToDate: (v: string) => `ใช้เวอร์ชันล่าสุดอยู่แล้ว (v${v})`,
    updateOffline: 'ตรวจไม่ได้ ตอนนี้ออฟไลน์อยู่',
  },
};
export type Th = typeof th;
