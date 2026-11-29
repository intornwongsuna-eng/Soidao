-- =====================================================================
-- 0003 · New rules (run once in Supabase → SQL Editor, after 0001 and 0002)
--  * 1 bill = 1 draw (no extra draws for bigger bills): maxDrawsPerBill = 1
--  * customers no longer see the % chance of each prize: showRates = false
--  * discount-voucher conditions in the short wording printed on the prize card
--  * the head-office account (main admin) may draw for any branch
-- =====================================================================

update kvk_campaign set doc = doc || '{"maxDrawsPerBill": 1, "showRates": false}'::jsonb where id = 'xmas-2569';

update kvk_prize set doc = jsonb_set(doc, '{conditionText}', to_jsonb(v.t))
from (values ('p26', 'เมื่อมียอดซื้อ 10,000.- ขึ้นไป'), ('p27', 'เมื่อมียอดซื้อ 15,000.- ขึ้นไป'),
             ('p28', 'เมื่อมียอดซื้อ 20,000.- ขึ้นไป'), ('p29', 'เมื่อมียอดซื้อ 35,000.- ขึ้นไป')) v(id, t)
where kvk_prize.id = v.id and coalesce(kvk_prize.doc->>'conditionText', '') like 'ใช้กับบิลถัดไปที่มียอดซื้อ%';

select kvk__audit('system', 'campaign.migrate', 'xmas-2569', null,
  '{"maxDrawsPerBill": 1, "showRates": false}'::jsonb, 'กติกาใหม่: 1 บิล 1 สิทธิ์ ซ่อนเปอร์เซ็นต์ และ HQ สอยได้ทุกสาขา');

create or replace function kvk_perform_draw(p_req jsonb) returns jsonb language plpgsql volatile
security definer set search_path = public, extensions as $$
declare
  me kvk_profile; c jsonb; now_ms bigint; el jsonb; staff jsonb; v_branch text := p_req->>'branchId';
  odds jsonb; hit jsonb; rnd float8 := null; prob float8; pid text; prize jsonb; br jsonb;
  seq int; last_id bigint; last_hash text; v_doc jsonb; core jsonb; h text; n int;
begin
  me := kvk__me();
  -- branch accounts draw for their own branch; head office (main admin) for any branch
  if me.role = 'branch' and me.branch_id is distinct from v_branch then perform kvk__fail('wrong_branch'); end if;
  if not exists (select 1 from kvk_branch where id = v_branch) then perform kvk__fail('not_found'); end if;
  perform pg_advisory_xact_lock(7301);
  now_ms := kvk__now();
  c := kvk__campaign();

  select x into staff from jsonb_array_elements(coalesce(c->'staffPins', '[]'::jsonb)) x
   where x->>'id' = p_req->>'staffId' limit 1;
  if staff is null then perform kvk__fail('bad_staff'); end if;

  el := kvk__eligibility(v_branch, p_req->>'billNo', (p_req->>'billAmount')::numeric, now_ms);
  if not (el->>'ok')::boolean then perform kvk__fail(el->>'code'); end if;

  if p_req->>'source' = 'ticket' then
    pid := p_req->>'ticketPrizeId';
    if not exists (select 1 from kvk_stock s join kvk_prize p on p.id = s.prize_id
                    where s.prize_id = pid and s.branch_id = v_branch and s.remaining > 0
                      and coalesce((p.doc->>'active')::boolean, true)) then
      perform kvk__fail('ticket_empty');
    end if;
    prob := 1;
  else
    odds := kvk__odds(v_branch, now_ms);
    rnd := kvk__random();
    hit := kvk__pick(odds->'rows', rnd);
    if hit is null then perform kvk__fail('no_stock'); end if;
    pid := hit->>'prizeId';
    prob := (hit->>'p')::float8;
    if (odds->>'autoUnlocked')::boolean then
      perform kvk__audit('system', 'pacing.autoUnlock', v_branch,
        jsonb_build_object('phaseIndex', odds->'phaseIndex', 'share', odds->'share'),
        jsonb_build_object('remaining', odds->'totalRemaining'), 'เหลือแต่รางวัลที่ถูกล็อก ระบบปลดล็อกอัตโนมัติ');
    end if;
  end if;

  update kvk_stock set remaining = remaining - 1 where prize_id = pid and kvk_stock.branch_id = v_branch and remaining > 0;
  get diagnostics n = row_count;
  if n = 0 then perform kvk__fail('no_stock'); end if;

  select doc into prize from kvk_prize where id = pid;
  select doc into br from kvk_branch where id = v_branch;
  select count(*) + 1 into seq from kvk_draw d where d.branch_id = v_branch;
  select id, hash into last_id, last_hash from kvk_draw order by id desc limit 1;
  last_hash := coalesce(last_hash, repeat('0', 64));

  v_doc := jsonb_build_object(
    'id', coalesce(last_id, 0) + 1, 'campaignId', c->>'id', 'branchId', v_branch,
    'round', coalesce((c->'rounds'->>v_branch)::int, 1),
    'billNo', btrim(p_req->>'billNo'), 'billNorm', kvk__norm_bill(p_req->>'billNo'),
    'billAmount', (p_req->>'billAmount')::numeric,
    'customerName', btrim(coalesce(p_req->>'customerName', '')), 'phoneLast4', coalesce(p_req->>'phoneLast4', ''),
    'staffId', staff->>'id', 'prizeId', pid, 'prizeName', prize->>'name',
    'prizeCode', (br->>'code') || '-' || to_char(to_timestamp(now_ms / 1000.0) at time zone 'Asia/Bangkok', 'MMDD') || '-' || lpad(seq::text, 4, '0'),
    'tierAtDraw', prize->>'tier', 'valueAtDraw', coalesce((prize->>'valueTHB')::numeric, 0),
    'probabilityAtDraw', prob, 'randomValue', rnd, 'source', coalesce(p_req->>'source', 'web'),
    'ticketNo', coalesce(p_req->>'ticketNo', ''), 'starSlot', coalesce((p_req->>'starSlot')::int, 0),
    'status', 'committed', 'createdAt', now_ms, 'revealedAt', null, 'redeemedAt', null, 'voidReason', null,
    'deviceId', coalesce(p_req->>'deviceId', ''), 'prevHash', last_hash, 'hash', '');
  core := v_doc - 'status' - 'revealedAt' - 'redeemedAt' - 'voidReason' - 'hash';
  h := kvk__sha(last_hash || core::text);
  v_doc := jsonb_set(v_doc, '{hash}', to_jsonb(h));
  insert into kvk_draw (id, branch_id, round, bill_norm, status, created_at, device_id, prev_hash, hash, doc)
  values ((v_doc->>'id')::bigint, v_branch, (v_doc->>'round')::int, v_doc->>'billNorm', 'committed', now_ms, v_doc->>'deviceId', last_hash, h, v_doc);
  return v_doc;
end $$;
