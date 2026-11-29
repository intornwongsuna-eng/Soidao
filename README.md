# KVK สอยดาวคริสต์มาส (PWA)

เว็บสุ่มรางวัลหน้าเคาน์เตอร์ 4 สาขา ทำงานออฟไลน์ 100% บนมือถือเครื่องเดียวต่อสาขา

## คำสั่ง

| คำสั่ง | ทำอะไร |
| --- | --- |
| `npm install` | ติดตั้งครั้งแรก |
| `npm run dev` | เปิดเครื่องพัฒนาที่ http://localhost:5173 |
| `npm run build` | สร้างไฟล์ขึ้นโฮสต์ในโฟลเดอร์ `dist/` (โฮสต์แบบ static ที่ไหนก็ได้ ต้องเป็น HTTPS) |
| `npm test` | ทดสอบระบบสุ่ม/บันทึก/ห่วงโซ่ hash (16 ข้อ) |
| `npm run simulate` | จำลองสุ่ม 10,000 แคมเปญเต็มต่อสาขา เขียนผลที่ `reports/simulation.md` |
| `node scripts/make-icons.mjs` | สร้างไอคอน PNG ใหม่จากโค้ด |
| `node scripts/serve-prod.mjs` | เปิดเวอร์ชัน production (หลัง build) ที่ http://localhost:4173 พร้อมเฮดเดอร์เดียวกับ Render |

เปิดดูแบบไม่มี WebGL (ต้นไม้ 2D) ได้ด้วย `?nogl`

## โครงสร้าง

- `src/data/seed.json` ข้อมูลตั้งต้น 29 รางวัล 4 สาขา (194 / 149 / 174 / 164)
- `src/data/storage.ts` interface `Storage` ที่หน้าจอทุกหน้าเรียกใช้ · `dexieStorage.ts` ตัวจริงบน IndexedDB (สลับเป็น Supabase ได้โดยเขียน class ใหม่ตาม interface)
- `src/engine/odds.ts` คำนวณโอกาส โหมด A/B/C + pacing + ปลดล็อกอัตโนมัติ (ไม่มี side effect ใช้ร่วมกับสคริปต์จำลอง)
- `src/lib/sha256.ts` SHA-256 แบบ sync ใช้ทำ hash chain ภายใน transaction เดียวกับการสุ่ม
- `src/i18n/th.ts` ข้อความบนจอทุกบรรทัด บรรทัดที่มี `// AD` ต้องตรงกับข้อความที่ได้รับอนุมัติโฆษณา
- `src/three/TreeScene.tsx` ต้นไม้ 3D (React Three Fiber) · `Tree2D.tsx` ภาพนิ่งสำรอง
- `src/screens/` S1–S6 · `src/admin/` A1–A6
- `docs/staff-manual.html` คู่มือพนักงาน 1 หน้า (พิมพ์ A4)
- `docs/go-live.md` เช็กลิสต์ก่อนเปิดใช้งานจริง
- `docs/central-db-setup.md` ตั้งค่าฐานข้อมูลกลาง (Supabase Free) ให้หลายเครื่อง/หลายสาขาใช้ข้อมูลร่วมกัน
- `supabase/` SQL ของฐานข้อมูลกลาง (ตาราง, ฟังก์ชันสุ่มบนเซิร์ฟเวอร์, seed) · `src/data/store.ts` เลือกใช้ข้อมูลในเครื่องหรือฐานข้อมูลกลาง

## ลำดับการสุ่ม (ห้ามเปลี่ยน)

ลูกค้ากดยืนยันดาว → `performDraw()` เปิด transaction เดียว: ตรวจสิทธิ์ → อ่านสต็อก → คำนวณโอกาส → `crypto.getRandomValues` → ตัดสต็อก → เขียน `draw` สถานะ committed พร้อม hash → แล้วจึงเล่นแอนิเมชัน
เปิดแอปมาเจอ draw ที่ยัง committed → ไปเปิดการ์ดใบนั้นทันที

## ก่อนเปิดงานจริง

1. ติดตั้งบนมือถือแต่ละสาขา (เปิดเว็บ → เพิ่มลงหน้าจอหลัก) → เลือกสาขา → ตั้ง PIN
2. ตั้งค่ารางวัล/การ์ดในเครื่องแรก → A6 ส่งออก "ไฟล์ตั้งค่ารางวัล" → นำเข้าอีก 3 เครื่อง
3. ซ้อมสุ่มได้ตอนแคมเปญเป็น "ร่าง" → A6 รีเซ็ตสาขา → A4 กด "เปิดใช้งานแคมเปญ"
4. แก้ข้อความ `// AD` ใน `src/i18n/th.ts` ให้ตรงกับที่ยื่นอนุมัติ และกรอกเลขที่อนุญาต/อนุมัติโฆษณาใน A4

## ขึ้นโฮสต์บน Render (Static Site ฟรี)

1. เอาโฟลเดอร์ `app` นี้ขึ้น GitHub เป็น repo แบบ **Private** (`.gitignore` กัน `node_modules`, `dist` และ `dev-test-pins.md` ไว้แล้ว)
2. Render → New → **Blueprint** → เลือก repo → Render อ่าน `render.yaml` แล้วสร้าง Static Site ให้เอง
   (หรือ New → Static Site: Build Command `npm ci && npm test && npm run build`, Publish Directory `dist`, เพิ่ม Rewrite `/*` → `/index.html`)
3. ได้ลิงก์ `https://kvk-soi-dao.onrender.com` (ใส่โดเมนตัวเองได้ที่ Settings → Custom Domains)
4. เปิดลิงก์บนมือถือแต่ละสาขา → เพิ่มลงหน้าจอหลัก → ตั้งค่าเครื่อง

ข้อควรรู้
- ข้อมูลการสุ่มยังอยู่ในเครื่องแต่ละสาขาเหมือนเดิม Render เก็บแค่ไฟล์เว็บ ไม่มีฐานข้อมูล
- push ใหม่ = เครื่องทุกสาขาอัปเดตเองตอนเปิดแอปครั้งถัดไป ระหว่างแคมเปญเปิดใช้งาน ให้ deploy เฉพาะที่ทดสอบแล้ว
- `render.yaml` สั่งรันเทสต์ก่อน build ถ้าเทสต์ไม่ผ่านจะไม่ขึ้นเว็บ และตั้ง noindex ไว้ ไม่ให้ขึ้นผลค้นหา
