-- =====================================================================
-- 0002 · "ล้างประวัติทั้งหมด": clear the draw history of every branch in one step.
-- Run once in Supabase → SQL Editor, after 0001_kvk_central.sql.
--
-- Nothing is deleted: every branch moves to a new round (old results stay in the hash chain
-- as "previous round" and in backups) and all stock goes back to full. Works while live too,
-- so the campaign status is not changed. Any device with the manager PIN may do it
-- (the manager PIN is shared by all branches), which also lets "เริ่มใช้งานจริง" clear
-- practice results of every branch from one device.
-- =====================================================================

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
  update kvk_stock set remaining = initial;
  perform kvk__audit('manager', 'reset.all', 'xmas-2569', jsonb_build_object('rounds', c->'rounds'),
    jsonb_build_object('rounds', nr), 'ล้างประวัติการสอยทั้งหมด');
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function kvk_reset_all(text) from public, anon;
    grant execute on function kvk_reset_all(text) to authenticated;
  end if;
end $$;
