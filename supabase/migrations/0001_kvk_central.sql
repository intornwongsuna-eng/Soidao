-- =====================================================================
-- KVK สอยดาวคริสต์มาส · central database (Supabase / PostgreSQL)
--
-- Design:
--  * Tables are closed to clients (RLS on, no policies). Every read and write goes
--    through the kvk_* functions below (SECURITY DEFINER), which check who is calling.
--  * Who is calling = Supabase Auth user -> kvk_profile row (role 'branch' + branch_id, or 'hq').
--  * The draw (eligibility -> odds -> random pick -> stock -1 -> insert) runs in ONE
--    transaction under an advisory lock, so two devices can never give out the same unit.
--  * Random numbers come from the server (gen_random_bytes). Staff and manager PINs are
--    checked here against the same SHA-256 hashes the app uses.
--  * kvk_draw and kvk_audit are append-only and SHA-256 hash-chained; kvk_verify() checks.
--  * Functions named kvk__* are internal helpers and are not executable by clients.
-- =====================================================================

create extension if not exists pgcrypto;

create table if not exists kvk_branch  (id text primary key, doc jsonb not null);
create table if not exists kvk_campaign(id text primary key, doc jsonb not null);
create table if not exists kvk_prize   (id text primary key, doc jsonb not null);
create table if not exists kvk_stock (
  prize_id text not null, branch_id text not null,
  initial int not null check (initial >= 0),
  remaining int not null check (remaining >= 0 and remaining <= initial),
  primary key (prize_id, branch_id)
);
create table if not exists kvk_draw (
  id bigint primary key,
  branch_id text not null,
  round int not null,
  bill_norm text not null,
  status text not null check (status in ('committed','revealed','redeemed','void')),
  created_at bigint not null,
  device_id text,
  prev_hash text not null,
  hash text not null,
  doc jsonb not null
);
create index if not exists kvk_draw_bill on kvk_draw(bill_norm);
create index if not exists kvk_draw_branch_round on kvk_draw(branch_id, round);
create index if not exists kvk_draw_status on kvk_draw(status);
create table if not exists kvk_audit (
  id bigint primary key, at bigint not null, actor text, action text, target text,
  before jsonb, after jsonb, reason text, prev_hash text not null, hash text not null
);
create table if not exists kvk_asset (id text primary key, mime text not null, data text not null, width int, height int, created_at bigint not null);
create table if not exists kvk_meta  (key text primary key, value jsonb);
create table if not exists kvk_profile (
  user_id uuid primary key,
  role text not null check (role in ('branch','hq')),
  branch_id text,
  label text
);

alter table kvk_branch   enable row level security;
alter table kvk_campaign enable row level security;
alter table kvk_prize    enable row level security;
alter table kvk_stock    enable row level security;
alter table kvk_draw     enable row level security;
alter table kvk_audit    enable row level security;
alter table kvk_asset    enable row level security;
alter table kvk_meta     enable row level security;
alter table kvk_profile  enable row level security;

-- ---------------------------------------------------------------- helpers
create or replace function kvk__now() returns bigint language sql volatile as
$$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

create or replace function kvk__day_start(ms bigint) returns bigint language sql immutable as
$$ select (extract(epoch from ((date_trunc('day', to_timestamp(ms / 1000.0) at time zone 'Asia/Bangkok')) at time zone 'Asia/Bangkok')) * 1000)::bigint $$;

create or replace function kvk__sha(t text) returns text language sql immutable
set search_path = public, extensions as
$$ select encode(digest(convert_to(t, 'UTF8'), 'sha256'), 'hex') $$;

-- same as the app: sha256('kvk-soi-dao/pin/v1:' + pin)
create or replace function kvk__pin_hash(pin text) returns text language sql immutable as
$$ select kvk__sha('kvk-soi-dao/pin/v1:' || coalesce(pin, '')) $$;

create or replace function kvk__norm_bill(t text) returns text language sql immutable as
$$ select upper(regexp_replace(normalize(coalesce(t, ''), NFKC), '\s', '', 'g')) $$;

create or replace function kvk__campaign() returns jsonb language sql stable as
$$ select doc from kvk_campaign where id = 'xmas-2569' $$;

create or replace function kvk__fail(code text) returns void language plpgsql as
$$ begin raise exception 'KVK:%', code using errcode = 'P0001'; end $$;

-- the calling device's profile (role + branch)
create or replace function kvk__me() returns kvk_profile language plpgsql stable
security definer set search_path = public, extensions as $$
declare p kvk_profile;
begin
  select * into p from kvk_profile where user_id = auth.uid();
  if not found then perform kvk__fail('no_profile'); end if;
  return p;
end $$;

create or replace function kvk__audit(p_actor text, p_action text, p_target text, p_before jsonb, p_after jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare last_id bigint; last_hash text; nid bigint; v_row jsonb; h text; t bigint := kvk__now();
begin
  perform pg_advisory_xact_lock(7302);
  select id, hash into last_id, last_hash from kvk_audit order by id desc limit 1;
  nid := coalesce(last_id, 0) + 1;
  last_hash := coalesce(last_hash, repeat('0', 64));
  v_row := jsonb_build_object('id', nid, 'at', t, 'actor', p_actor, 'action', p_action, 'target', p_target,
    'before', p_before, 'after', p_after, 'reason', coalesce(p_reason, ''), 'prevHash', last_hash);
  h := kvk__sha(last_hash || v_row::text);
  insert into kvk_audit values (nid, t, p_actor, p_action, p_target, p_before, p_after, coalesce(p_reason, ''), last_hash, h);
end $$;

-- manager PIN check (the app's PIN pad locks after 5 wrong tries)
create or replace function kvk__require_manager(p_pin text) returns void language plpgsql stable
security definer set search_path = public, extensions as $$
declare c jsonb := kvk__campaign();
begin
  if coalesce(c->>'adminPinHash', '') = '' or kvk__pin_hash(p_pin) <> c->>'adminPinHash' then
    perform kvk__fail('bad_pin');
  end if;
end $$;

-- branch devices may only touch their own branch; hq may touch any
create or replace function kvk__require_branch(p_branch text) returns kvk_profile language plpgsql
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me();
begin
  if me.role = 'branch' and me.branch_id is distinct from p_branch then perform kvk__fail('wrong_branch'); end if;
  return me;
end $$;

-- ---------------------------------------------------------------- odds (port of src/engine/odds.ts)
create or replace function kvk__odds(p_branch text, p_now bigint) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare
  c jsonb := kvk__campaign();
  pc jsonb := coalesce(c->'pacing', '{}'::jsonb);
  enabled boolean := coalesce((pc->>'enabled')::boolean, false);
  v_share numeric := 1;
  ph_idx int := -1;
  cap int := coalesce((pc->>'dailyCapGold')::int, 0);
  rnd int := coalesce((c->'rounds'->>p_branch)::int, 1);
  v_mode text := coalesce(c->>'drawMode', 'stock');
  gold_today int; daily_hit boolean;
  r record; v_tier text; v_active boolean; avail int; v_lock text;
  v_rows jsonb := '[]'::jsonb; out_rows jsonb := '[]'::jsonb;
  any_avail boolean := false; any_rem boolean := false; v_auto boolean := false;
  total_rem int := 0; sum_w float8 := 0; w float8; e jsonb;
begin
  if enabled and jsonb_array_length(coalesce(pc->'phases', '[]'::jsonb)) > 0 then
    with ph as (
      select (x->>'startAt')::bigint s, (x->>'share')::numeric sh,
             (row_number() over (order by (x->>'startAt')::bigint) - 1)::int i
      from jsonb_array_elements(pc->'phases') x)
    select i, sh into ph_idx, v_share from ph where s <= p_now order by s desc limit 1;
    if not found then
      with ph as (
        select (x->>'startAt')::bigint s, (x->>'share')::numeric sh,
               (row_number() over (order by (x->>'startAt')::bigint) - 1)::int i
        from jsonb_array_elements(pc->'phases') x)
      select i, sh into ph_idx, v_share from ph order by s asc limit 1;
    end if;
    v_share := least(1, greatest(0, v_share));
  end if;

  select count(*) into gold_today from kvk_draw d
   where d.branch_id = p_branch and d.round = rnd and d.status <> 'void'
     and d.doc->>'source' = 'web' and d.doc->>'tierAtDraw' = 'gold'
     and d.created_at >= kvk__day_start(p_now);
  daily_hit := enabled and cap > 0 and gold_today >= cap;

  for r in
    select p.id, p.doc, s.initial, s.remaining from kvk_stock s join kvk_prize p on p.id = s.prize_id
     where s.branch_id = p_branch order by coalesce((p.doc->>'order')::int, 0), p.id
  loop
    v_tier := r.doc->>'tier';
    v_active := coalesce((r.doc->>'active')::boolean, true);
    avail := 0; v_lock := null;
    if not v_active then v_lock := 'inactive';
    elsif r.remaining <= 0 then v_lock := 'empty';
    elsif enabled and v_tier = 'gold' then
      if daily_hit then v_lock := 'daily';
      else
        avail := greatest(0, least(r.remaining, floor(r.initial * v_share + 1e-9)::int - (r.initial - r.remaining)));
        if avail = 0 then v_lock := 'phase'; end if;
      end if;
    else avail := r.remaining;
    end if;
    if avail > 0 then any_avail := true; end if;
    if v_active and r.remaining > 0 then any_rem := true; end if;
    if v_active then total_rem := total_rem + r.remaining; end if;
    v_rows := v_rows || jsonb_build_object(
      'prizeId', r.id, 'tier', v_tier, 'initial', r.initial, 'remaining', r.remaining,
      'weight', coalesce((r.doc->>'weight')::float8, 1), 'percent', coalesce((r.doc->>'percent')::float8, 0),
      'active', v_active, 'available', avail, 'lockReason', v_lock);
  end loop;

  -- nothing drawable while stock remains: lift every v_lock so stock is never stuck
  if not any_avail and any_rem then
    v_auto := true;
    select coalesce(jsonb_agg(case when (x->>'active')::boolean and (x->>'remaining')::int > 0
                                   then x || jsonb_build_object('available', (x->>'remaining')::int, 'lockReason', null)
                                   else x end order by o), '[]'::jsonb)
      into v_rows from jsonb_array_elements(v_rows) with ordinality t(x, o);
  end if;

  -- weights
  for e in select x from jsonb_array_elements(v_rows) x loop
    if (e->>'available')::int <= 0 then w := 0;
    elsif v_mode = 'weight' then w := (e->>'available')::int * greatest(0, (e->>'weight')::float8);
    elsif v_mode = 'percent' then w := greatest(0, (e->>'percent')::float8);
    else w := (e->>'available')::int;
    end if;
    sum_w := sum_w + w;
    out_rows := out_rows || (e || jsonb_build_object('w', w));
  end loop;
  if sum_w = 0 and exists (select 1 from jsonb_array_elements(out_rows) x where (x->>'available')::int > 0) then
    sum_w := 0;
    select coalesce(jsonb_agg(x || jsonb_build_object('w', (x->>'available')::int) order by o), '[]'::jsonb)
      into out_rows from jsonb_array_elements(out_rows) with ordinality t(x, o);
    select coalesce(sum((x->>'w')::float8), 0) into sum_w from jsonb_array_elements(out_rows) x;
  end if;
  select coalesce(jsonb_agg(x || jsonb_build_object('p', case when sum_w > 0 then (x->>'w')::float8 / sum_w else 0 end) order by o), '[]'::jsonb)
    into out_rows from jsonb_array_elements(out_rows) with ordinality t(x, o);

  return jsonb_build_object('rows', out_rows, 'totalRemaining', total_rem, 'autoUnlocked', v_auto, 'phaseIndex', ph_idx, 'share', v_share);
end $$;

create or replace function kvk__pick(p_rows jsonb, p_r float8) returns jsonb language plpgsql immutable as $$
declare acc float8 := 0; x jsonb; v_last jsonb := null;
begin
  for x in select e from jsonb_array_elements(p_rows) e where (e->>'p')::float8 > 0 loop
    acc := acc + (x->>'p')::float8;
    v_last := x;
    if p_r < acc then return x; end if;
  end loop;
  return v_last; -- float rounding guard (null when nothing is drawable)
end $$;

-- uniform float in [0,1) with 48 bits from the server's CSPRNG
create or replace function kvk__random() returns float8 language sql volatile
set search_path = public, extensions as
$$ select (('x' || encode(gen_random_bytes(6), 'hex'))::bit(48)::bigint)::float8 / 281474976710656.0 $$;

-- ---------------------------------------------------------------- eligibility
create or replace function kvk__eligibility(p_branch text, p_bill text, p_amount numeric, p_now bigint) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  c jsonb := kvk__campaign();
  min_spend numeric := coalesce((c->>'minSpend')::numeric, 15000);
  max_draws int := coalesce((c->>'maxDrawsPerBill')::int, 1);
  rights int; bn text := kvk__norm_bill(p_bill); hist jsonb; used int; base jsonb; st text := c->>'status';
begin
  rights := case when coalesce(p_amount, 0) >= min_spend then least(max_draws, floor(p_amount / min_spend)::int) else 0 end;
  select coalesce(jsonb_agg(d.doc order by d.id), '[]'::jsonb), count(*) filter (where d.status <> 'void')
    into hist, used
    from kvk_draw d
   where bn <> '' and d.bill_norm = bn and d.round = coalesce((c->'rounds'->>d.branch_id)::int, 1);
  base := jsonb_build_object('rights', rights, 'used', used, 'history', hist, 'shortBy', greatest(0, min_spend - coalesce(p_amount, 0)));
  if st = 'closed' then return base || '{"ok":false,"code":"campaign_closed"}'; end if;
  if st = 'live' and p_now < (c->>'startAt')::bigint then return base || '{"ok":false,"code":"not_started"}'; end if;
  if st = 'live' and p_now > (c->>'endAt')::bigint then return base || '{"ok":false,"code":"ended"}'; end if;
  if rights = 0 then return base || '{"ok":false,"code":"below_min"}'; end if;
  if used >= rights then return base || '{"ok":false,"code":"dup_bill"}'; end if;
  if not exists (select 1 from kvk_stock s join kvk_prize p on p.id = s.prize_id
                  where s.branch_id = p_branch and s.remaining > 0 and coalesce((p.doc->>'active')::boolean, true)) then
    return base || '{"ok":false,"code":"no_stock"}';
  end if;
  return base || '{"ok":true}';
end $$;

-- ---------------------------------------------------------------- draw status changes
create or replace function kvk__set_status(p_id bigint, p_patch jsonb, p_actor text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare old_status text;
begin
  select status into old_status from kvk_draw where id = p_id for update;
  if not found then perform kvk__fail('not_found'); end if;
  update kvk_draw set doc = doc || p_patch, status = p_patch->>'status' where id = p_id;
  perform kvk__audit(p_actor, 'draw.status', 'draw:' || p_id, jsonb_build_object('status', old_status),
                     jsonb_build_object('status', p_patch->>'status'), p_reason);
end $$;

-- =====================================================================
-- Client API (granted to signed-in devices)
-- =====================================================================

create or replace function kvk_whoami() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me();
begin
  return jsonb_build_object('role', me.role, 'branchId', me.branch_id, 'label', me.label, 'serverTime', kvk__now());
end $$;

create or replace function kvk_get_campaign() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me(); return kvk__campaign(); end $$;

create or replace function kvk_list_branches() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me();
  return (select coalesce(jsonb_agg(doc order by (doc->>'order')::int), '[]'::jsonb) from kvk_branch);
end $$;

create or replace function kvk_list_prizes() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me();
  return (select coalesce(jsonb_agg(doc order by (doc->>'order')::int, id), '[]'::jsonb) from kvk_prize);
end $$;

create or replace function kvk_list_stock(p_branch text default null) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me();
  return (select coalesce(jsonb_agg(jsonb_build_object('prizeId', prize_id, 'branchId', branch_id, 'initial', initial, 'remaining', remaining)), '[]'::jsonb)
            from kvk_stock where p_branch is null or branch_id = p_branch);
end $$;

create or replace function kvk_odds(p_branch text) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me(); return kvk__odds(p_branch, kvk__now()); end $$;

create or replace function kvk_check_eligibility(p_branch text, p_bill text, p_amount numeric) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform kvk__require_branch(p_branch);
  return kvk__eligibility(p_branch, p_bill, p_amount, kvk__now());
end $$;

-- One transaction: check rights -> odds -> server random pick -> stock -1 -> append draw (hash-chained).
create or replace function kvk_perform_draw(p_req jsonb) returns jsonb language plpgsql volatile
security definer set search_path = public, extensions as $$
declare
  me kvk_profile; c jsonb; now_ms bigint; el jsonb; staff jsonb; v_branch text := p_req->>'branchId';
  odds jsonb; hit jsonb; rnd float8 := null; prob float8; pid text; prize jsonb; br jsonb;
  seq int; last_id bigint; last_hash text; v_doc jsonb; core jsonb; h text; n int;
begin
  me := kvk__me();
  if me.role <> 'branch' or me.branch_id is distinct from v_branch then perform kvk__fail('wrong_branch'); end if;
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

create or replace function kvk_pending(p_device text) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); v_first record;
begin
  select * into v_first from kvk_draw
   where status = 'committed' and (me.role = 'hq' or branch_id = me.branch_id) and device_id = p_device
   order by id limit 1;
  if not found then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(doc order by id), '[]'::jsonb) from kvk_draw
           where status = 'committed' and device_id = p_device and bill_norm = v_first.bill_norm and branch_id = v_first.branch_id);
end $$;

create or replace function kvk_get_draw(p_id bigint) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); d jsonb;
begin
  select doc into d from kvk_draw where id = p_id and (me.role = 'hq' or branch_id = me.branch_id);
  return d;
end $$;

create or replace function kvk_mark_revealed(p_id bigint) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); st text; b text;
begin
  select status, branch_id into st, b from kvk_draw where id = p_id;
  if not found then return; end if;
  if me.role = 'branch' and b <> me.branch_id then perform kvk__fail('wrong_branch'); end if;
  if st = 'committed' then
    perform kvk__set_status(p_id, jsonb_build_object('status', 'revealed', 'revealedAt', kvk__now()), 'customer', '');
  end if;
end $$;

create or replace function kvk_mark_redeemed(p_id bigint, p_actor text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); st text; b text; rev bigint;
begin
  select status, branch_id, (doc->>'revealedAt')::bigint into st, b, rev from kvk_draw where id = p_id;
  if not found or st in ('void', 'redeemed') then return; end if;
  if me.role = 'branch' and b <> me.branch_id then perform kvk__fail('wrong_branch'); end if;
  perform kvk__set_status(p_id, jsonb_build_object('status', 'redeemed', 'redeemedAt', kvk__now(), 'revealedAt', coalesce(rev, kvk__now())), coalesce(p_actor, 'staff'), '');
end $$;

create or replace function kvk_void_draw(p_pin text, p_id bigint, p_reason text, p_restore boolean) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); d record; s record;
begin
  perform kvk__require_manager(p_pin);
  if coalesce(btrim(p_reason), '') = '' then perform kvk__fail('reason_required'); end if;
  select * into d from kvk_draw where id = p_id;
  if not found or d.status = 'void' then return; end if;
  if me.role = 'branch' and d.branch_id <> me.branch_id then perform kvk__fail('wrong_branch'); end if;
  perform kvk__set_status(p_id, jsonb_build_object('status', 'void', 'voidReason', p_reason), 'manager', p_reason);
  if p_restore then
    select * into s from kvk_stock where prize_id = d.doc->>'prizeId' and branch_id = d.branch_id for update;
    if found and s.remaining < s.initial then
      update kvk_stock set remaining = remaining + 1 where prize_id = s.prize_id and branch_id = s.branch_id;
      perform kvk__audit('manager', 'stock.restore', s.prize_id || '@' || s.branch_id,
        jsonb_build_object('initial', s.initial, 'remaining', s.remaining),
        jsonb_build_object('initial', s.initial, 'remaining', s.remaining + 1), 'คืนสต็อกจากโมฆะ draw:' || p_id);
    end if;
  end if;
end $$;

create or replace function kvk_list_draws(p_filter jsonb) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me(); c jsonb := kvk__campaign(); q text := upper(btrim(coalesce(p_filter->>'q', '')));
begin
  return (select coalesce(jsonb_agg(d.doc order by d.id desc), '[]'::jsonb) from kvk_draw d
   where (me.role = 'hq' or d.branch_id = me.branch_id)
     and (p_filter->>'branchId' is null or d.branch_id = p_filter->>'branchId')
     and (coalesce((p_filter->>'allRounds')::boolean, false) or d.round = coalesce((c->'rounds'->>d.branch_id)::int, 1))
     and (p_filter->>'day' is null or to_char(to_timestamp(d.created_at / 1000.0) at time zone 'Asia/Bangkok', 'YYYY-MM-DD') = p_filter->>'day')
     and (p_filter->>'tier' is null or d.doc->>'tierAtDraw' = p_filter->>'tier')
     and (p_filter->>'status' is null or d.status = p_filter->>'status')
     and (q = '' or d.bill_norm like '%' || kvk__norm_bill(q) || '%' or upper(d.doc->>'customerName') like '%' || q || '%'
          or d.doc->>'prizeCode' like '%' || q || '%'));
end $$;

create or replace function kvk_last_draw_at() returns bigint language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me(); return coalesce((select created_at from kvk_draw order by id desc limit 1), 0); end $$;

create or replace function kvk_list_audit() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'actor', actor, 'action', action, 'target', target,
    'before', before, 'after', after, 'reason', reason, 'prevHash', prev_hash, 'hash', hash) order by id desc), '[]'::jsonb) from kvk_audit);
end $$;

-- app-side events worth keeping (admin entered, backup exported ...)
create or replace function kvk_audit(p_actor text, p_action text, p_target text, p_before jsonb, p_after jsonb, p_reason text)
returns void language plpgsql volatile security definer set search_path = public, extensions as $$
declare me kvk_profile := kvk__me();
begin
  if p_action like 'draw.%' or p_action like 'stock.%' or p_action like 'prize.%' or p_action like 'campaign.%' or p_action like 'reset.%' then
    perform kvk__fail('not_allowed');
  end if;
  perform kvk__audit(coalesce(me.branch_id, me.role) || ':' || coalesce(p_actor, ''), p_action, p_target, p_before, p_after, p_reason);
end $$;

create or replace function kvk_verify() returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
declare prev text := repeat('0', 64); r record; draw_breaks bigint[] := '{}'; audit_breaks bigint[] := '{}'; mism bigint[] := '{}';
  last_status jsonb := '{}'::jsonb; core jsonb; v_row jsonb; nd int := 0; na int := 0;
begin
  perform kvk__me();
  for r in select * from kvk_draw order by id loop
    nd := nd + 1;
    core := r.doc - 'status' - 'revealedAt' - 'redeemedAt' - 'voidReason' - 'hash';
    if r.prev_hash <> prev or r.doc->>'prevHash' <> prev or kvk__sha(r.prev_hash || core::text) <> r.hash or r.doc->>'hash' <> r.hash
       or r.status <> r.doc->>'status' then
      draw_breaks := draw_breaks || r.id;
    end if;
    prev := r.hash;
  end loop;
  prev := repeat('0', 64);
  for r in select * from kvk_audit order by id loop
    na := na + 1;
    v_row := jsonb_build_object('id', r.id, 'at', r.at, 'actor', r.actor, 'action', r.action, 'target', r.target,
      'before', r.before, 'after', r.after, 'reason', r.reason, 'prevHash', r.prev_hash);
    if r.prev_hash <> prev or kvk__sha(r.prev_hash || v_row::text) <> r.hash then audit_breaks := audit_breaks || r.id; end if;
    prev := r.hash;
    if r.action = 'draw.status' then last_status := last_status || jsonb_build_object(split_part(r.target, ':', 2), r.after->>'status'); end if;
  end loop;
  for r in select id, status from kvk_draw loop
    if coalesce(last_status->>(r.id::text), 'committed') <> r.status then mism := mism || r.id; end if;
  end loop;
  return jsonb_build_object('ok', cardinality(draw_breaks) = 0 and cardinality(audit_breaks) = 0 and cardinality(mism) = 0,
    'draws', nd, 'audits', na, 'drawBreaks', to_jsonb(draw_breaks), 'auditBreaks', to_jsonb(audit_breaks),
    'statusMismatch', to_jsonb(mism), 'checkedAt', kvk__now());
end $$;

-- ---------------------------------------------------------------- manager (PIN-checked) API
-- First run only: set the manager PIN and first staff while no manager PIN exists yet.
create or replace function kvk_init_pins(p_admin_hash text, p_staff jsonb) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare c jsonb;
begin
  perform kvk__me();
  perform pg_advisory_xact_lock(7303);
  c := kvk__campaign();
  if coalesce(c->>'adminPinHash', '') <> '' then perform kvk__fail('pins_already_set'); end if;
  update kvk_campaign set doc = doc || jsonb_build_object('adminPinHash', p_admin_hash, 'staffPins', p_staff) where id = 'xmas-2569';
  perform kvk__audit('setup', 'campaign.update', 'xmas-2569', null, jsonb_build_object('adminPinHash', '(set)'), 'ตั้ง PIN ครั้งแรก');
end $$;

create or replace function kvk_update_campaign(p_pin text, p_patch jsonb, p_reason text) returns jsonb language plpgsql volatile
security definer set search_path = public, extensions as $$
declare cur jsonb; nxt jsonb; k text; b jsonb := '{}'::jsonb; a jsonb := '{}'::jsonb;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  cur := kvk__campaign();
  if p_patch ? 'drawMode' and p_patch->>'drawMode' <> cur->>'drawMode' and cur->>'status' <> 'draft' then perform kvk__fail('draw_mode_locked'); end if;
  nxt := cur || (p_patch - 'id' - 'rounds');
  update kvk_campaign set doc = nxt where id = 'xmas-2569';
  for k in select jsonb_object_keys(p_patch) loop
    if k = 'adminPinHash' then b := b || '{"adminPinHash":"(changed)"}'; a := a || '{"adminPinHash":"(changed)"}';
    elsif k = 'staffPins' then
      b := b || jsonb_build_object('staffPins', (select coalesce(jsonb_agg((x->>'id') || ':' || (x->>'name')), '[]'::jsonb) from jsonb_array_elements(cur->'staffPins') x));
      a := a || jsonb_build_object('staffPins', (select coalesce(jsonb_agg((x->>'id') || ':' || (x->>'name')), '[]'::jsonb) from jsonb_array_elements(nxt->'staffPins') x));
    else b := b || jsonb_build_object(k, cur->k); a := a || jsonb_build_object(k, nxt->k);
    end if;
  end loop;
  perform kvk__audit('manager', 'campaign.update', 'xmas-2569', b, a, p_reason);
  return nxt;
end $$;

create or replace function kvk_save_prize(p_pin text, p_prize jsonb, p_reason text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare cur jsonb; c jsonb := kvk__campaign(); b record;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  if c->>'status' <> 'draft' and coalesce(btrim(p_reason), '') = '' then perform kvk__fail('reason_required'); end if;
  select doc into cur from kvk_prize where id = p_prize->>'id';
  insert into kvk_prize (id, doc) values (p_prize->>'id', p_prize) on conflict (id) do update set doc = excluded.doc;
  if cur is null then
    for b in select id from kvk_branch loop
      insert into kvk_stock values (p_prize->>'id', b.id, 0, 0) on conflict do nothing;
    end loop;
  end if;
  perform kvk__audit('manager', case when cur is null then 'prize.create' else 'prize.update' end, p_prize->>'id', cur, p_prize, p_reason);
end $$;

create or replace function kvk_delete_prize(p_pin text, p_id text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare cur jsonb;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  if exists (select 1 from kvk_draw where doc->>'prizeId' = p_id) then perform kvk__fail('prize_used'); end if;
  select doc into cur from kvk_prize where id = p_id;
  delete from kvk_stock where prize_id = p_id;
  delete from kvk_prize where id = p_id;
  perform kvk__audit('manager', 'prize.delete', p_id, cur, null, '');
end $$;

create or replace function kvk_set_stock_initial(p_pin text, p_prize text, p_branch text, p_initial int, p_reason text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare c jsonb := kvk__campaign(); s record; drawn int;
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  if c->>'status' <> 'draft' and coalesce(btrim(p_reason), '') = '' then perform kvk__fail('reason_required'); end if;
  perform pg_advisory_xact_lock(7301); -- same lock as drawing: no draw can slip in between
  if not exists (select 1 from kvk_prize where id = p_prize) or not exists (select 1 from kvk_branch where id = p_branch) then
    perform kvk__fail('not_found');
  end if;
  select * into s from kvk_stock where prize_id = p_prize and branch_id = p_branch for update;
  if not found then
    insert into kvk_stock values (p_prize, p_branch, 0, 0);
    select * into s from kvk_stock where prize_id = p_prize and branch_id = p_branch;
  end if;
  drawn := s.initial - s.remaining;
  if p_initial is null or p_initial < drawn then perform kvk__fail('below_drawn'); end if;
  update kvk_stock set initial = p_initial, remaining = p_initial - drawn where prize_id = p_prize and branch_id = p_branch;
  perform kvk__audit('manager', 'stock.set', p_prize || '@' || p_branch,
    jsonb_build_object('initial', s.initial, 'remaining', s.remaining),
    jsonb_build_object('initial', p_initial, 'remaining', p_initial - drawn), p_reason);
end $$;

create or replace function kvk_reset_branch(p_pin text, p_branch text) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
declare c jsonb; old_round int;
begin
  perform kvk__require_branch(p_branch);
  perform kvk__require_manager(p_pin);
  perform pg_advisory_xact_lock(7301);
  c := kvk__campaign();
  old_round := coalesce((c->'rounds'->>p_branch)::int, 1);
  update kvk_campaign set doc = jsonb_set(doc, array['rounds', p_branch], to_jsonb(old_round + 1)) where id = 'xmas-2569';
  update kvk_stock set remaining = initial where branch_id = p_branch;
  perform kvk__audit('manager', 'reset.branch', p_branch, jsonb_build_object('round', old_round), jsonb_build_object('round', old_round + 1), 'รีเซ็ตสาขา');
end $$;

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
  update kvk_stock set remaining = initial;
  perform kvk__audit('manager', 'reset.campaign', 'xmas-2569', jsonb_build_object('rounds', c->'rounds', 'status', c->>'status'),
    jsonb_build_object('rounds', nr, 'status', 'draft'), 'รีเซ็ตแคมเปญ');
end $$;

-- card images and the background photo (base64), shared by every device
create or replace function kvk_put_asset(p_pin text, p_id text, p_mime text, p_data text, p_w int, p_h int) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  if length(p_data) > 1500000 then perform kvk__fail('asset_too_big'); end if;
  insert into kvk_asset values (p_id, p_mime, p_data, p_w, p_h, kvk__now())
    on conflict (id) do update set mime = excluded.mime, data = excluded.data, width = excluded.width, height = excluded.height, created_at = excluded.created_at;
end $$;

create or replace function kvk_get_asset(p_id text) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me();
  return (select jsonb_build_object('id', id, 'mime', mime, 'data', data, 'width', width, 'height', height, 'createdAt', created_at) from kvk_asset where id = p_id);
end $$;

create or replace function kvk_get_meta(p_key text) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin perform kvk__me(); return (select value from kvk_meta where key = p_key); end $$;

create or replace function kvk_set_meta(p_pin text, p_key text, p_value jsonb) returns void language plpgsql volatile
security definer set search_path = public, extensions as $$
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  insert into kvk_meta values (p_key, p_value) on conflict (key) do update set value = excluded.value;
end $$;

-- full export (manager): every table except auth/profile
create or replace function kvk_export(p_pin text) returns jsonb language plpgsql stable
security definer set search_path = public, extensions as $$
begin
  perform kvk__me();
  perform kvk__require_manager(p_pin);
  return jsonb_build_object(
    'campaign', (select coalesce(jsonb_agg(doc), '[]') from kvk_campaign),
    'branch', (select coalesce(jsonb_agg(doc), '[]') from kvk_branch),
    'prize', (select coalesce(jsonb_agg(doc), '[]') from kvk_prize),
    'stock', (select coalesce(jsonb_agg(jsonb_build_object('prizeId', prize_id, 'branchId', branch_id, 'initial', initial, 'remaining', remaining)), '[]') from kvk_stock),
    'draw', (select coalesce(jsonb_agg(doc order by id), '[]') from kvk_draw),
    'audit_log', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'actor', actor, 'action', action, 'target', target,
      'before', before, 'after', after, 'reason', reason, 'prevHash', prev_hash, 'hash', hash) order by id), '[]') from kvk_audit),
    'asset', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'mime', mime, 'width', width, 'height', height, 'createdAt', created_at, 'data', data)), '[]') from kvk_asset));
end $$;

-- ---------------------------------------------------------------- privileges
-- Clients (role "authenticated") may run kvk_* only; internal kvk__* and the tables stay closed.
do $$
declare f record;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname like 'kvk%' loop
      execute format('revoke all on function %s from public, anon', f.sig);
      if f.proname like 'kvk\_\_%' then
        execute format('revoke all on function %s from authenticated', f.sig);
      else
        execute format('grant execute on function %s to authenticated', f.sig);
      end if;
    end loop;
  end if;
end $$;
