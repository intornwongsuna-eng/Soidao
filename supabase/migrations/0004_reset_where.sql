-- =====================================================================
-- 0004 · Fix "UPDATE requires a WHERE clause" on the clear buttons.
-- Run once in Supabase → SQL Editor, after 0001–0003.
--
-- Supabase blocks UPDATE statements without WHERE (safeupdate). The "refill every branch"
-- step of "ล้างประวัติทั้งหมด" and "เริ่มกิจกรรมใหม่ทั้งหมด" had none, so both were refused
-- (nothing was changed: the whole step is rolled back). Same functions, now with a WHERE.
-- =====================================================================

create or replace function kvk_reset_campaign(p_pin text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare c jsonb; nr jsonb;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  perform pg_advisory_xact_lock(7301);
  c := kvk__campaign();
  if c->>'status' = 'live' then perform kvk__fail('campaign_live'); end if;
  select jsonb_object_agg(k, (v::text)::int + 1) into nr from jsonb_each(c->'rounds') t(k, v);
  update kvk_campaign set doc = doc || jsonb_build_object('rounds', nr, 'status', 'draft') where id = 'xmas-2569';
  update kvk_stock set remaining = initial where remaining <> initial;
  perform kvk__audit('manager', 'reset.campaign', 'xmas-2569', jsonb_build_object('rounds', c->'rounds', 'status', c->>'status'),
    jsonb_build_object('rounds', nr, 'status', 'draft'), 'รีเซ็ตแคมเปญ');
end $$;

create or replace function kvk_reset_all(p_pin text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare c jsonb; nr jsonb;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  perform pg_advisory_xact_lock(7301); -- same lock as drawing: no draw can slip in between
  c := kvk__campaign();
  select jsonb_object_agg(k, (v::text)::int + 1) into nr from jsonb_each(c->'rounds') t(k, v);
  update kvk_campaign set doc = jsonb_set(doc, '{rounds}', nr) where id = 'xmas-2569';
  update kvk_stock set remaining = initial where remaining <> initial;
  perform kvk__audit('manager', 'reset.all', 'xmas-2569', jsonb_build_object('rounds', c->'rounds'),
    jsonb_build_object('rounds', nr), 'ล้างประวัติการสอยทั้งหมด');
end $$;
