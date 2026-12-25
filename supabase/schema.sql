-- LiveBoard database schema for Supabase.
-- Run this whole file in the Supabase SQL editor (Project → SQL Editor → New query → paste → Run).
-- It is safe to run again: upgrades add what is missing. supabase/migrations/ holds each upgrade on its own.

-- Each synced record is stored whole as JSON; the newest updated_at wins.
create table if not exists public.notes (
  id text primary key,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  data jsonb not null,
  updated_at bigint not null,
  deleted boolean not null default false
);
create table if not exists public.markers (
  id text primary key,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  data jsonb not null,
  updated_at bigint not null,
  deleted boolean not null default false
);
create table if not exists public.courses (
  id text primary key,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  data jsonb not null,
  updated_at bigint not null,
  deleted boolean not null default false
);

create index if not exists notes_user_updated on public.notes (user_id, updated_at);
create index if not exists markers_user_updated on public.markers (user_id, updated_at);
create index if not exists courses_user_updated on public.courses (user_id, updated_at);

create table if not exists public.profiles (
  user_id uuid primary key references auth.users on delete cascade default auth.uid(),
  data jsonb not null default '{}',
  updated_at bigint not null default 0
);

alter table public.notes enable row level security;
alter table public.markers enable row level security;
alter table public.courses enable row level security;
alter table public.profiles enable row level security;

do $$
declare t text;
begin
  foreach t in array array['notes','markers','courses','profiles'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- Classes: a course a teacher or student shares with a join code. Powers the class leaderboard.
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  owner uuid not null references auth.users on delete cascade default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.class_members (
  class_id uuid references public.classes on delete cascade,
  user_id uuid references auth.users on delete cascade default auth.uid(),
  display_name text not null,
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id)
);
create table if not exists public.recall_events (
  id bigserial primary key,
  class_id uuid not null references public.classes on delete cascade,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  points int not null check (points between 0 and 20),
  at timestamptz not null default now()
);
alter table public.classes enable row level security;
alter table public.class_members enable row level security;
alter table public.recall_events enable row level security;

drop policy if exists "members read class" on public.classes;
create policy "members read class" on public.classes for select
  using (exists (select 1 from public.class_members m where m.class_id = id and m.user_id = auth.uid()));
drop policy if exists "own membership" on public.class_members;
create policy "own membership" on public.class_members for select using (user_id = auth.uid());
drop policy if exists "log own points" on public.recall_events;
create policy "log own points" on public.recall_events for insert
  with check (user_id = auth.uid() and exists (select 1 from public.class_members m where m.class_id = recall_events.class_id and m.user_id = auth.uid()));

create or replace function public.create_class(p_name text, p_display text)
returns table (id uuid, code text) language plpgsql security definer set search_path = public as $$
declare v_code text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  loop
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.classes c where c.code = v_code);
  end loop;
  insert into public.classes (code, name, owner) values (v_code, left(p_name, 60), auth.uid()) returning classes.id into v_id;
  insert into public.class_members (class_id, user_id, display_name) values (v_id, auth.uid(), left(coalesce(nullif(p_display, ''), 'Student'), 40));
  return query select v_id, v_code;
end $$;

-- join_class is defined with the teacher-class sections at the end of this file.

create or replace function public.class_leaderboard(p_class uuid)
returns table (display_name text, points bigint, is_me boolean) language sql security definer set search_path = public as $$
  select m.display_name,
         coalesce((select sum(e.points) from public.recall_events e where e.class_id = m.class_id and e.user_id = m.user_id and e.at > now() - interval '7 days'), 0) as points,
         m.user_id = auth.uid() as is_me
  from public.class_members m
  where m.class_id = p_class
    and exists (select 1 from public.class_members me where me.class_id = p_class and me.user_id = auth.uid())
  order by points desc, m.display_name
  limit 50;
$$;

-- Daily AI usage counter used by /api/marker to enforce the free-tier cap.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
drop policy if exists "read own usage" on public.ai_usage;
create policy "read own usage" on public.ai_usage for select using (user_id = auth.uid());

create or replace function public.bump_ai_usage()
returns int language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  insert into public.ai_usage (user_id, day, count) values (auth.uid(), current_date, 1)
    on conflict (user_id, day) do update set count = ai_usage.count + 1
    returning count into v;
  return v;
end $$;

grant execute on function public.create_class(text, text) to authenticated;
grant execute on function public.class_leaderboard(uuid) to authenticated;
grant execute on function public.bump_ai_usage() to authenticated;

-- ===================================================================================
-- Sync revisions (added 2026-11-03). Every write goes through push_rows, which only
-- applies a change when the device saw the latest server revision. Pulls follow a
-- server-assigned sequence number, so device clocks never decide what is "new".
-- ===================================================================================
create sequence if not exists public.liveboard_seq;
grant usage on sequence public.liveboard_seq to authenticated;

do $$
declare t text;
begin
  foreach t in array array['notes','markers','courses'] loop
    execute format('alter table public.%I add column if not exists rev bigint not null default 0', t);
    execute format('alter table public.%I add column if not exists seq bigint not null default 0', t);
    execute format('create index if not exists %I on public.%I (user_id, seq)', t || '_user_seq', t);
  end loop;
end $$;

-- Records saved before revisions existed have seq = 0, which a fresh device (asking for seq > 0) would never download.
-- Give each one a sequence number. The table locks keep uploads out while this runs; it does nothing once done.
do $$
declare t text;
begin
  foreach t in array array['notes','markers','courses'] loop
    execute format('lock table public.%I in share row exclusive mode', t);
    execute format('update public.%I set seq = nextval(''public.liveboard_seq'') where seq = 0', t);
  end loop;
end $$;

-- p_rows: [{ id, base_rev (number, or null = "apply only if newer"), data, updated_at, deleted }]
-- Returns one result per row: { id, status: ok | conflict | stale | invalid, rev, data?, deleted? }
create or replace function public.push_rows(p_kind text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb; out jsonb := '[]'::jsonb; v_rev bigint; v_base bigint;
  c_rev bigint; c_data jsonb; c_deleted boolean; c_updated bigint;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if p_kind not in ('notes', 'markers', 'courses') then raise exception 'unknown kind'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then raise exception 'rows must be an array of at most 200'; end if;
  -- One writer per account at a time keeps seq order equal to commit order, so pulls never skip a row.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'id', '') !~ '^[A-Za-z0-9_-]{1,64}$' or jsonb_typeof(r->'data') <> 'object' or pg_column_size(r->'data') > 2000000 then
      out := out || jsonb_build_object('id', r->>'id', 'status', 'invalid'); continue;
    end if;
    c_rev := null; c_data := null; c_deleted := null; c_updated := null;
    execute format('select rev, data, deleted, updated_at from public.%I where id = $1 and user_id = $2 for update', p_kind) into c_rev, c_data, c_deleted, c_updated using r->>'id', auth.uid();
    v_base := case when r ? 'base_rev' and jsonb_typeof(r->'base_rev') = 'number' then (r->>'base_rev')::bigint else null end;
    if c_rev is null then
      begin
        execute format('insert into public.%I (id, user_id, data, updated_at, deleted, rev, seq) values ($1, auth.uid(), $2, $3, $4, 1, nextval(''public.liveboard_seq''))', p_kind)
          using r->>'id', r->'data', coalesce((r->>'updated_at')::bigint, 0), coalesce((r->>'deleted')::boolean, false);
        out := out || jsonb_build_object('id', r->>'id', 'status', 'ok', 'rev', 1);
      exception when unique_violation then
        out := out || jsonb_build_object('id', r->>'id', 'status', 'invalid'); -- the id belongs to someone else
      end;
    elsif (v_base is not null and c_rev = v_base) or (v_base is null and coalesce((r->>'updated_at')::bigint, 0) > c_updated) then
      v_rev := c_rev + 1;
      execute format('update public.%I set data = $2, updated_at = $3, deleted = $4, rev = $5, seq = nextval(''public.liveboard_seq'') where id = $1 and user_id = $6', p_kind)
        using r->>'id', r->'data', coalesce((r->>'updated_at')::bigint, 0), coalesce((r->>'deleted')::boolean, false), v_rev, auth.uid();
      out := out || jsonb_build_object('id', r->>'id', 'status', 'ok', 'rev', v_rev);
    else
      out := out || jsonb_build_object('id', r->>'id', 'status', case when v_base is null then 'stale' else 'conflict' end,
                                       'rev', c_rev, 'data', c_data, 'deleted', c_deleted);
    end if;
  end loop;
  return out;
end $$;
grant execute on function public.push_rows(text, jsonb) to authenticated;

-- Writes go only through push_rows (which checks the owner itself); clients can read their own rows and nothing else.
-- Direct upserts from older app versions are refused, so they can't skip the revision check.
do $$
declare t text;
begin
  foreach t in array array['notes','markers','courses'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('drop policy if exists "read own rows" on public.%I', t);
    execute format('create policy "read own rows" on public.%I for select using (user_id = auth.uid())', t);
  end loop;
end $$;
revoke execute on function public.push_rows(text, jsonb) from public;

-- ===================================================================================
-- AI limits (added 2026-11-03). One atomic call per AI request: per-user daily,
-- per-user per-minute, and an app-wide daily cap. /api/marker refuses to call the
-- model unless this returns allowed = true.
-- ===================================================================================
create table if not exists public.ai_minute (
  user_id uuid not null references auth.users on delete cascade,
  minute timestamptz not null,
  count int not null default 0,
  primary key (user_id, minute)
);
create table if not exists public.ai_global (
  day date primary key,
  count int not null default 0
);
alter table public.ai_minute enable row level security;
alter table public.ai_global enable row level security;

create or replace function public.begin_ai_request(p_daily int, p_per_minute int, p_global int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_day int; v_min int; v_glob int; v_now timestamptz := date_trunc('minute', now());
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  -- Server-side ceilings, so a misconfigured environment variable can't remove the limits.
  p_daily := least(greatest(coalesce(p_daily, 60), 1), 1000);
  p_per_minute := least(greatest(coalesce(p_per_minute, 8), 1), 60);
  p_global := least(greatest(coalesce(p_global, 5000), 1), 1000000);

  insert into public.ai_global (day, count) values (current_date, 0) on conflict (day) do nothing;
  select count into v_glob from public.ai_global where day = current_date for update;
  if v_glob >= p_global then return jsonb_build_object('allowed', false, 'reason', 'global'); end if;

  insert into public.ai_usage (user_id, day, count) values (auth.uid(), current_date, 0) on conflict (user_id, day) do nothing;
  select count into v_day from public.ai_usage where user_id = auth.uid() and day = current_date for update;
  if v_day >= p_daily then return jsonb_build_object('allowed', false, 'reason', 'daily', 'used', v_day); end if;

  insert into public.ai_minute (user_id, minute, count) values (auth.uid(), v_now, 0) on conflict (user_id, minute) do nothing;
  select count into v_min from public.ai_minute where user_id = auth.uid() and minute = v_now for update;
  if v_min >= p_per_minute then return jsonb_build_object('allowed', false, 'reason', 'minute'); end if;

  update public.ai_global set count = count + 1 where day = current_date;
  update public.ai_usage set count = count + 1 where user_id = auth.uid() and day = current_date;
  update public.ai_minute set count = count + 1 where user_id = auth.uid() and minute = v_now;
  delete from public.ai_minute where user_id = auth.uid() and minute < v_now - interval '1 hour';
  return jsonb_build_object('allowed', true, 'used', v_day + 1);
end $$;
revoke all on function public.begin_ai_request(int, int, int) from public;
grant execute on function public.begin_ai_request(int, int, int) to authenticated;
revoke execute on function public.bump_ai_usage() from authenticated;

-- ===================================================================================
-- Recall points (added 2026-11-03). The server decides the points, and each marker
-- scores at most once per day, so the leaderboard can't be inflated by replays.
-- ===================================================================================
alter table public.recall_events add column if not exists marker_id text;
alter table public.recall_events add column if not exists day date not null default current_date;
create unique index if not exists recall_events_once_a_day on public.recall_events (user_id, class_id, marker_id, day);
drop policy if exists "log own points" on public.recall_events;

create or replace function public.log_recall(p_class uuid, p_marker text, p_got boolean)
returns int language plpgsql security definer set search_path = public as $$
declare v_pts int := case when p_got then 10 else 3 end;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if coalesce(p_marker, '') !~ '^[A-Za-z0-9_-]{1,64}$' then raise exception 'bad marker id'; end if;
  if not exists (select 1 from public.class_members m where m.class_id = p_class and m.user_id = auth.uid()) then return 0; end if;
  insert into public.recall_events (class_id, user_id, points, marker_id, day) values (p_class, auth.uid(), v_pts, p_marker, current_date)
    on conflict (user_id, class_id, marker_id, day) do nothing;
  return case when found then v_pts else 0 end;
end $$;
grant execute on function public.log_recall(uuid, text, boolean) to authenticated;

-- ===================================================================================
-- Deletion barrier (added 2026-11-05). Each account has a data generation. Deleting the
-- account's data bumps it; uploads made under an older generation are refused, so a
-- device that was offline during the deletion can't put the deleted notes back.
-- ===================================================================================
create table if not exists public.sync_generation (
  user_id uuid primary key references auth.users on delete cascade,
  gen bigint not null default 0
);
alter table public.sync_generation enable row level security;
drop policy if exists "read own generation" on public.sync_generation;
create policy "read own generation" on public.sync_generation for select using (user_id = auth.uid());

create or replace function public.sync_state()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('gen', coalesce((select gen from public.sync_generation where user_id = auth.uid()), 0));
$$;
revoke all on function public.sync_state() from public;
grant execute on function public.sync_state() to authenticated;

-- Uploads now carry the generation. The two-argument version is removed so nothing can skip the check.
drop function if exists public.push_rows(text, jsonb);
create or replace function public.push_rows(p_kind text, p_rows jsonb, p_gen bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb; out jsonb := '[]'::jsonb; v_rev bigint; v_base bigint; v_gen bigint;
  c_rev bigint; c_data jsonb; c_deleted boolean; c_updated bigint;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if p_kind not in ('notes', 'markers', 'courses') then raise exception 'unknown kind'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then raise exception 'rows must be an array of at most 200'; end if;
  -- One writer per account at a time (deletion takes the same lock), and seq order equals commit order.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  v_gen := coalesce((select gen from public.sync_generation where user_id = auth.uid()), 0);
  if p_gen is distinct from v_gen then
    return (select coalesce(jsonb_agg(jsonb_build_object('id', e->>'id', 'status', 'erased')), '[]'::jsonb) from jsonb_array_elements(p_rows) e);
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'id', '') !~ '^[A-Za-z0-9_-]{1,64}$' or jsonb_typeof(r->'data') <> 'object' or pg_column_size(r->'data') > 2000000 then
      out := out || jsonb_build_object('id', r->>'id', 'status', 'invalid'); continue;
    end if;
    c_rev := null; c_data := null; c_deleted := null; c_updated := null;
    execute format('select rev, data, deleted, updated_at from public.%I where id = $1 and user_id = $2 for update', p_kind) into c_rev, c_data, c_deleted, c_updated using r->>'id', auth.uid();
    v_base := case when r ? 'base_rev' and jsonb_typeof(r->'base_rev') = 'number' then (r->>'base_rev')::bigint else null end;
    if c_rev is null then
      begin
        execute format('insert into public.%I (id, user_id, data, updated_at, deleted, rev, seq) values ($1, auth.uid(), $2, $3, $4, 1, nextval(''public.liveboard_seq''))', p_kind)
          using r->>'id', r->'data', coalesce((r->>'updated_at')::bigint, 0), coalesce((r->>'deleted')::boolean, false);
        out := out || jsonb_build_object('id', r->>'id', 'status', 'ok', 'rev', 1);
      exception when unique_violation then
        out := out || jsonb_build_object('id', r->>'id', 'status', 'invalid'); -- the id belongs to someone else
      end;
    elsif (v_base is not null and c_rev = v_base) or (v_base is null and coalesce((r->>'updated_at')::bigint, 0) > c_updated) then
      v_rev := c_rev + 1;
      execute format('update public.%I set data = $2, updated_at = $3, deleted = $4, rev = $5, seq = nextval(''public.liveboard_seq'') where id = $1 and user_id = $6', p_kind)
        using r->>'id', r->'data', coalesce((r->>'updated_at')::bigint, 0), coalesce((r->>'deleted')::boolean, false), v_rev, auth.uid();
      out := out || jsonb_build_object('id', r->>'id', 'status', 'ok', 'rev', v_rev);
    else
      out := out || jsonb_build_object('id', r->>'id', 'status', case when v_base is null then 'stale' else 'conflict' end,
                                       'rev', c_rev, 'data', c_data, 'deleted', c_deleted);
    end if;
  end loop;
  return out;
end $$;
revoke all on function public.push_rows(text, jsonb, bigint) from public;
grant execute on function public.push_rows(text, jsonb, bigint) to authenticated;

-- Profile (streak, points, name, deadlines) is written through the same barrier; clients can only read it directly.
-- Deadlines are merged, not replaced: for each one the copy changed last wins, so a device that hasn't yet seen
-- another device's deadlines can't erase them. Deleted ones are kept as tombstones for 45 days, then dropped.
create or replace function public.push_profile(p_data jsonb, p_gen bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_merged jsonb; v_cut numeric := (extract(epoch from now()) * 1000) - 45 * 86400000::numeric;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 100000 then return jsonb_build_object('status', 'invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  if p_gen is distinct from coalesce((select gen from public.sync_generation where user_id = auth.uid()), 0) then
    return jsonb_build_object('status', 'erased');
  end if;
  v_old := coalesce((select data->'deadlines' from public.profiles where user_id = auth.uid()), '[]'::jsonb);
  v_new := coalesce(p_data->'deadlines', '[]'::jsonb);
  if jsonb_typeof(v_old) <> 'array' then v_old := '[]'::jsonb; end if;
  if jsonb_typeof(v_new) <> 'array' then v_new := '[]'::jsonb; end if;
  select coalesce(jsonb_agg(x.d order by x.d->>'date', x.d->>'id'), '[]'::jsonb) into v_merged from (
    select distinct on (d->>'id') d from jsonb_array_elements(v_old || v_new) d
    where jsonb_typeof(d) = 'object' and jsonb_typeof(d->'id') = 'string' and d->>'date' ~ '^\d{4}-\d\d-\d\d$'
    order by d->>'id', case when jsonb_typeof(d->'updatedAt') = 'number' then (d->>'updatedAt')::numeric else 0 end desc
  ) x where not (coalesce(x.d->'deleted', 'false'::jsonb) = 'true'::jsonb
                 and (case when jsonb_typeof(x.d->'updatedAt') = 'number' then (x.d->>'updatedAt')::numeric else 0 end) < v_cut);
  if jsonb_array_length(v_merged) > 400 then return jsonb_build_object('status', 'invalid'); end if;
  p_data := p_data || jsonb_build_object('deadlines', v_merged);
  insert into public.profiles (user_id, data, updated_at) values (auth.uid(), p_data, (extract(epoch from now()) * 1000)::bigint)
    on conflict (user_id) do update set data = excluded.data, updated_at = excluded.updated_at;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.push_profile(jsonb, bigint) from public;
grant execute on function public.push_profile(jsonb, bigint) to authenticated;
drop policy if exists "own rows" on public.profiles;
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select using (user_id = auth.uid());

-- Deleting takes the account's write lock, removes everything, and bumps the generation in one transaction.
drop function if exists public.delete_my_data();
create or replace function public.delete_my_data()
returns bigint language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); v_gen bigint;
begin
  if v is null then raise exception 'sign in required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v::text, 0));
  delete from public.notes where user_id = v;
  delete from public.markers where user_id = v;
  delete from public.courses where user_id = v;
  delete from public.profiles where user_id = v;
  delete from public.recall_events where user_id = v;
  delete from public.quiz_results where user_id = v;
  delete from public.class_members where user_id = v;
  delete from public.ai_usage where user_id = v;
  delete from public.ai_minute where user_id = v;
  delete from public.feedback where user_id = v;
  delete from public.challenges where from_user = v or to_user = v;
  delete from public.classes c where c.owner = v and (c.kind = 'teacher' or not exists (select 1 from public.class_members m where m.class_id = c.id));
  insert into public.sync_generation (user_id, gen) values (v, 1)
    on conflict (user_id) do update set gen = sync_generation.gen + 1
    returning gen into v_gen;
  return v_gen;
end $$;
revoke all on function public.delete_my_data() from public;
grant execute on function public.delete_my_data() to authenticated;

-- ===== Live classes (see supabase/migrations/20261115_live_rooms.sql) =====
-- Live classes move into LiveBoard (they used to run on a separate Cloudflare site with its own D1 database).
-- A room holds a copy of the deck while a class is live. Students join with the room code and never sign in;
-- the teacher's control comes from the room secret returned when the room is made. Nothing here is readable
-- directly: RLS is on with no policies, and every read or write goes through the room_* functions below.
-- A room is deleted when the teacher ends the class, and any room older than 12 hours is deleted the next time
-- a room is made, so lecture slides don't sit on the server after class.

create table if not exists public.live_rooms (
  id text primary key,
  secret uuid not null,
  title text not null,
  slides jsonb not null,
  current int not null default 0,
  until bigint not null default 0,
  student_markers boolean not null default true,
  created timestamptz not null default now()
);
create table if not exists public.live_markers (
  id uuid primary key default gen_random_uuid(),
  room text not null references public.live_rooms on delete cascade,
  slide int not null,
  x real not null,
  y real not null,
  kind text not null,
  author text not null,
  body text not null,
  resolved boolean not null default false,
  region jsonb,
  screenshot text,
  owner text,
  created timestamptz not null default now()
);
create index if not exists live_markers_room on public.live_markers (room, created);
create table if not exists public.live_replies (
  id uuid primary key default gen_random_uuid(),
  marker uuid not null references public.live_markers on delete cascade,
  author text not null,
  body text not null,
  created timestamptz not null default now()
);
create index if not exists live_replies_marker on public.live_replies (marker, created);
alter table public.live_rooms add column if not exists student_markers boolean not null default true;
alter table public.live_rooms enable row level security;
alter table public.live_markers enable row level security;
alter table public.live_replies enable row level security;
revoke all on public.live_rooms, public.live_markers, public.live_replies from anon, authenticated;

create or replace function public.room_ms(t timestamptz) returns bigint language sql immutable as $$ select (extract(epoch from t) * 1000)::bigint $$;

-- Who is asking: the host (right secret), or a participant (a random id kept in their browser).
create or replace function public.room_author(p_name text, p_teacher boolean) returns text language sql immutable as $$
  select case when p_teacher then 'Teacher'
              when lower(trim(coalesce(p_name, ''))) = 'teacher' then 'Student'
              else coalesce(nullif(left(trim(coalesce(p_name, '')), 40), ''), 'Student') end
$$;

create or replace function public.room_create(p_title text, p_slides jsonb, p_student_markers boolean default true)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id text; v_secret uuid := gen_random_uuid(); s jsonb; e jsonb;
begin
  if jsonb_typeof(p_slides) is distinct from 'array' or jsonb_array_length(p_slides) not between 1 and 40 or octet_length(p_slides::text) > 5000000 then
    raise exception 'Use 1–40 slides, under 5 MB.';
  end if;
  for s in select * from jsonb_array_elements(p_slides) loop
    if jsonb_typeof(s) <> 'object'
       or exists (select 1 from unnest(array['title','kicker','body','detail','visual','notes']) k where jsonb_typeof(s->k) is distinct from 'string')
       or (s ? 'image' and s->>'image' is not null and s->>'image' !~ '^data:image/(png|jpeg|webp);base64,') then
      raise exception 'Use 1–40 slides, under 5 MB.';
    end if;
    -- objects placed with the slide editor: a bounded list, and pictures must be embedded images, never a link to another site
    if s ? 'elements' and jsonb_typeof(s->'elements') <> 'null' then
      if jsonb_typeof(s->'elements') <> 'array' or jsonb_array_length(s->'elements') > 80 then raise exception 'A slide has too many objects.'; end if;
      for e in select * from jsonb_array_elements(s->'elements') loop
        if jsonb_typeof(e) <> 'object' or (e ? 'src' and e->>'src' is not null and e->>'src' !~ '^data:image/(png|jpeg|webp|svg\+xml)[;,]') then
          raise exception 'Slide pictures must be embedded images.';
        end if;
      end loop;
    end if;
  end loop;
  delete from live_rooms where created < now() - interval '12 hours';
  -- anyone can start a class, so cap how many can exist at once: a flood can't fill the database
  if (select count(*) from live_rooms) >= 300 then raise exception 'Too many live classes are running right now. Please try again in a little while.'; end if;
  loop
    v_id := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from live_rooms where id = v_id);
  end loop;
  insert into live_rooms (id, secret, title, slides, student_markers) values (v_id, v_secret, coalesce(nullif(left(trim(coalesce(p_title, '')), 100), ''), 'Untitled lesson'), p_slides, coalesce(p_student_markers, true));
  return jsonb_build_object('id', v_id, 'secret', v_secret);
end $$;

-- Which markers a viewer may see: the host sees all; a projector and students see the teacher's; a student also sees their own.
create or replace function public.room_may_see(m public.live_markers, p_teacher boolean, p_projector boolean, p_participant text)
returns boolean language sql immutable as $$
  select (p_teacher and not p_projector) or m.author = 'Teacher' or (not p_projector and coalesce(p_participant, '') <> '' and m.owner = p_participant)
$$;

create or replace function public.room_get(p_id text, p_secret uuid default null, p_participant text default null, p_projector boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r live_rooms; v_teacher boolean; v_marks jsonb; v_replies jsonb;
begin
  select * into r from live_rooms where id = upper(trim(coalesce(p_id, '')));
  if r.id is null then raise exception 'Room not found. Check the code with your teacher.'; end if;
  v_teacher := p_secret is not null and p_secret = r.secret;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'slide', m.slide, 'x', m.x, 'y', m.y, 'kind', m.kind, 'author', m.author, 'body', m.body,
           'resolved', case when m.resolved then 1 else 0 end, 'created', room_ms(m.created), 'region', m.region, 'has_screenshot', m.screenshot is not null) order by m.created), '[]')
    into v_marks from live_markers m where m.room = r.id and room_may_see(m, v_teacher, p_projector, p_participant);
  if p_projector then v_replies := '[]';
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'marker', x.marker, 'author', x.author, 'body', x.body) order by x.created), '[]')
      into v_replies from live_replies x join live_markers m on m.id = x.marker
      where m.room = r.id and room_may_see(m, v_teacher, p_projector, p_participant);
  end if;
  return jsonb_build_object('id', r.id, 'title', r.title, 'current', r.current, 'until', r.until, 'studentMarkers', case when r.student_markers then 1 else 0 end,
    'slides', case when v_teacher and not p_projector then r.slides
                   else (select jsonb_agg(s || '{"notes":""}' order by i) from jsonb_array_elements(r.slides) with ordinality t(s, i)) end,
    'markers', v_marks, 'replies', v_replies);
end $$;

create or replace function public.room_screenshot(p_room text, p_marker uuid, p_secret uuid default null, p_participant text default null)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select m.screenshot from live_markers m join live_rooms r on r.id = m.room
  where r.id = upper(trim(coalesce(p_room, ''))) and m.id = p_marker
    and room_may_see(m, p_secret is not null and p_secret = r.secret, false, p_participant)
$$;

-- Everything that changes a room: control (host), marker, resolve (host), reply, end (host).
create or replace function public.room_act(p_room text, p_action text, p_data jsonb, p_secret uuid default null, p_participant text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r live_rooms; v_teacher boolean; v_part text := nullif(left(coalesce(p_participant, ''), 100), ''); v_count int;
  v_body text := left(trim(coalesce(p_data->>'body', '')), 2000); v_region jsonb := p_data->'region'; v_shot text := p_data->>'screenshot';
  v_mark live_markers; v_id uuid; n numeric;
begin
  select * into r from live_rooms where id = upper(trim(coalesce(p_room, ''))) for update;
  if r.id is null then raise exception 'Room not found'; end if;
  v_teacher := p_secret is not null and p_secret = r.secret;
  if p_action in ('control', 'resolve', 'end') and not v_teacher then raise exception 'Only the host can do this.'; end if;
  if p_action = 'control' then
    v_count := jsonb_array_length(r.slides);
    if jsonb_typeof(p_data->'current') = 'number' and (p_data->>'current')::numeric = floor((p_data->>'current')::numeric) then
      update live_rooms set current = greatest(0, least(v_count - 1, (p_data->>'current')::int)) where id = r.id;
    end if;
    if jsonb_typeof(p_data->'duration') = 'number' then
      n := (p_data->>'duration')::numeric;
      update live_rooms set until = case when n > 0 then room_ms(now()) + (least(900, n) * 1000)::bigint else 0 end where id = r.id;
    end if;
    if jsonb_typeof(p_data->'studentMarkers') = 'boolean' then
      update live_rooms set student_markers = (p_data->>'studentMarkers')::boolean where id = r.id;
    end if;
  elsif p_action = 'marker' then
    if not v_teacher and not r.student_markers then raise exception 'Your teacher has paused student markers.'; end if;
    if coalesce(p_data->>'kind', '') not in ('question', 'explain', 'idea') or v_body = '' then raise exception 'Write your request first.'; end if;
    if jsonb_typeof(p_data->'slide') <> 'number' or (p_data->>'slide')::numeric <> floor((p_data->>'slide')::numeric)
       or (p_data->>'slide')::int not between 0 and jsonb_array_length(r.slides) - 1
       or jsonb_typeof(p_data->'x') <> 'number' or jsonb_typeof(p_data->'y') <> 'number' then
      raise exception 'Select a spot on the slide.';
    end if;
    if (select count(*) from live_markers where room = r.id) >= 500 then raise exception 'This room has reached its marker limit.'; end if;
    if v_region is not null and jsonb_typeof(v_region) <> 'null' then
      if jsonb_typeof(v_region) <> 'object' or exists (select 1 from unnest(array['left','top','width','height']) k where jsonb_typeof(v_region->k) <> 'number')
         or (v_region->>'left')::numeric < 0 or (v_region->>'top')::numeric < 0 or (v_region->>'width')::numeric <= 0 or (v_region->>'height')::numeric <= 0
         or (v_region->>'left')::numeric + (v_region->>'width')::numeric > 100.001 or (v_region->>'top')::numeric + (v_region->>'height')::numeric > 100.001 then
        raise exception 'Select a region inside the slide.';
      end if;
      v_region := jsonb_build_object('left', v_region->'left', 'top', v_region->'top', 'width', v_region->'width', 'height', v_region->'height');
    else v_region := null; end if;
    if v_shot is not null and (v_region is null or length(v_shot) > 250000 or v_shot !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$') then
      raise exception 'Invalid slide screenshot.';
    end if;
    insert into live_markers (room, slide, x, y, kind, author, body, region, screenshot, owner)
      values (r.id, (p_data->>'slide')::int, greatest(2, least(98, (p_data->>'x')::real)), greatest(2, least(98, (p_data->>'y')::real)),
              p_data->>'kind', room_author(p_data->>'author', v_teacher), v_body, v_region, v_shot, v_part)
      returning id into v_id;
    return jsonb_build_object('id', v_id);
  elsif p_action = 'resolve' then
    update live_markers set resolved = coalesce((p_data->>'resolved')::boolean, false) where id = (p_data->>'id')::uuid and room = r.id;
  elsif p_action = 'reply' then
    select * into v_mark from live_markers where id = (p_data->>'id')::uuid and room = r.id;
    if v_mark.id is null or not room_may_see(v_mark, v_teacher, false, v_part) then raise exception 'Marker not found'; end if;
    if v_body = '' then raise exception 'Write a response first.'; end if;
    if (select count(*) from live_replies x join live_markers m on m.id = x.marker where m.room = r.id) >= 2000 then raise exception 'This room has reached its reply limit.'; end if;
    insert into live_replies (marker, author, body) values (v_mark.id, room_author(p_data->>'author', v_teacher), v_body);
  elsif p_action = 'end' then
    delete from live_rooms where id = r.id;
  else
    raise exception 'Unknown action';
  end if;
  return jsonb_build_object('ok', true);
exception when invalid_text_representation then raise exception 'Marker not found';
end $$;

revoke all on function public.room_create(text, jsonb, boolean), public.room_get(text, uuid, text, boolean), public.room_screenshot(text, uuid, uuid, text), public.room_act(text, text, jsonb, uuid, text) from public;
grant execute on function public.room_create(text, jsonb, boolean), public.room_get(text, uuid, text, boolean), public.room_screenshot(text, uuid, uuid, text), public.room_act(text, text, jsonb, uuid, text) to anon, authenticated;

-- ===== Teacher classes (see supabase/migrations/20261117_teacher_classes.sql) =====
-- Teacher classes. A teacher makes a class and students join it with its code. Joining a teacher's class links one
-- of the student's courses to it and shares that course's notes and markers with the teacher, read-only: the
-- student is told so before joining and can leave at any time, which ends the sharing straight away. Nothing else
-- of the student's is visible. Live lessons can be tied to a class, so its students see them start in LiveBoard.
-- Every read below is a security-definer function that checks the caller; the tables stay closed to direct reads.

alter table public.classes add column if not exists kind text not null default 'study';
alter table public.classes add column if not exists teacher_name text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classes_kind_check') then
    alter table public.classes add constraint classes_kind_check check (kind in ('study', 'teacher'));
  end if;
end $$;
alter table public.class_members add column if not exists course_id text;
alter table public.class_members add column if not exists shares_notes boolean not null default false;
alter table public.live_rooms add column if not exists class_id uuid references public.classes on delete set null;
create index if not exists live_rooms_class on public.live_rooms (class_id) where class_id is not null;
create index if not exists classes_owner on public.classes (owner);

-- A teacher's class: the teacher owns it and is not a member, so they never appear on its leaderboard.
create or replace function public.teacher_create_class(p_name text, p_teacher text)
returns table (id uuid, code text) language plpgsql security definer set search_path = public as $$
declare v_code text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to make a class.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the class a name.'; end if;
  if (select count(*) from public.classes c where c.owner = auth.uid() and c.kind = 'teacher') >= 50 then raise exception 'You already have 50 classes.'; end if;
  loop
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.classes c where c.code = v_code);
  end loop;
  insert into public.classes (code, name, owner, kind, teacher_name)
    values (v_code, left(trim(p_name), 60), auth.uid(), 'teacher', nullif(left(trim(coalesce(p_teacher, '')), 40), ''))
    returning classes.id into v_id;
  return query select v_id, v_code;
end $$;

-- The teacher's classes, with how many students and whether one of their live lessons is running for it.
create or replace function public.teacher_classes()
returns table (id uuid, name text, code text, students bigint, live_room text, live_title text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.code,
         (select count(*) from public.class_members m where m.class_id = c.id),
         r.id, r.title, c.created_at
  from public.classes c
  left join lateral (select lr.id, lr.title from public.live_rooms lr where lr.class_id = c.id and lr.created > now() - interval '12 hours' order by lr.created desc limit 1) r on true
  where c.owner = auth.uid() and c.kind = 'teacher'
  order by c.created_at desc;
$$;

create or replace function public.teacher_rename_class(p_class uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the class a name.'; end if;
  update public.classes set name = left(trim(p_name), 60) where id = p_class and owner = auth.uid() and kind = 'teacher';
end $$;

create or replace function public.teacher_delete_class(p_class uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.classes where id = p_class and owner = auth.uid() and kind = 'teacher';
$$;

-- Who is in a class and how they are doing. Counts come only from the course each student linked, and only while they
-- share it; a student who stopped sharing still shows by name, with nothing else.
create or replace function public.teacher_roster(p_class uuid)
returns table (user_id uuid, display_name text, joined_at timestamptz, shares boolean, notes bigint, markers bigint, mastered bigint, due bigint, points bigint, last_active bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  return query
  with mem as (select m.* from public.class_members m where m.class_id = p_class),
  ns as (
    select m.user_id, n.id, n.updated_at from mem m join public.notes n
      on n.user_id = m.user_id and m.shares_notes and m.course_id is not null and not n.deleted and n.data->>'courseId' = m.course_id
  ),
  ms as (
    select ns.user_id, k.data from ns join public.markers k on k.user_id = ns.user_id and not k.deleted and k.data->>'noteId' = ns.id
  )
  select m.user_id, m.display_name, m.joined_at, m.shares_notes,
    (select count(*) from ns where ns.user_id = m.user_id),
    (select count(*) from ms where ms.user_id = m.user_id),
    (select count(*) from ms where ms.user_id = m.user_id and ms.data->>'mastery' = '2'),
    (select count(*) from ms where ms.user_id = m.user_id and jsonb_typeof(ms.data->'due') = 'number' and (ms.data->>'due')::numeric <= extract(epoch from now()) * 1000),
    coalesce((select sum(e.points) from public.recall_events e where e.class_id = p_class and e.user_id = m.user_id and e.at > now() - interval '7 days'), 0),
    (select max(ns.updated_at) from ns where ns.user_id = m.user_id)
  from mem m
  order by m.display_name;
end $$;

-- One student's shared work: the notes in the course they linked and the markers on them. Read-only, text only.
create or replace function public.teacher_student_work(p_class uuid, p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_course text;
begin
  if not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  select m.course_id into v_course from public.class_members m where m.class_id = p_class and m.user_id = p_student and m.shares_notes;
  if v_course is null then raise exception 'This student is not sharing notes with this class.'; end if;
  return jsonb_build_object(
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'title', left(coalesce(n.data->>'title', ''), 200), 'kind', n.data->>'kind',
                'updated', n.updated_at, 'text', left(coalesce(n.data->>'plain', ''), 20000)) order by n.updated_at desc)
              from public.notes n where n.user_id = p_student and not n.deleted and n.data->>'courseId' = v_course), '[]'::jsonb),
    'markers', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'noteId', k.data->>'noteId', 'type', k.data->>'type',
                'text', left(coalesce(k.data->>'text', ''), 1000), 'mastery', k.data->'mastery', 'due', k.data->'due',
                'understanding', k.data->>'understanding') order by k.updated_at desc)
              from public.markers k join public.notes n on n.id = k.data->>'noteId' and n.user_id = p_student
              where k.user_id = p_student and not k.deleted and not n.deleted and n.data->>'courseId' = v_course), '[]'::jsonb));
end $$;

-- What a code is, before joining: so a student can see it is a teacher's class (and what joining shares) first.
create or replace function public.class_preview(p_code text)
returns table (name text, kind text, teacher_name text, students bigint)
language sql stable security definer set search_path = public as $$
  select c.name, c.kind, c.teacher_name, (select count(*) from public.class_members m where m.class_id = c.id)
  from public.classes c where auth.uid() is not null and c.code = upper(trim(p_code));
$$;

-- Joining. A teacher's class needs the student's agreement to share the linked course (p_share).
drop function if exists public.join_class(text, text);
create or replace function public.join_class(p_code text, p_display text, p_course text default null, p_share boolean default false)
returns table (id uuid, name text, code text, kind text) language plpgsql security definer set search_path = public as $$
declare v public.classes;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select * into v from public.classes c where c.code = upper(trim(p_code));
  if v.id is null then raise exception 'class not found'; end if;
  if v.kind = 'teacher' and v.owner = auth.uid() then raise exception 'This is your own class.'; end if;
  if v.kind = 'teacher' and not coalesce(p_share, false) then raise exception 'Joining a teacher''s class shares the notes in the course you link with them. Agree to that to join.'; end if;
  insert into public.class_members (class_id, user_id, display_name, course_id, shares_notes)
    values (v.id, auth.uid(), left(coalesce(nullif(p_display, ''), 'Student'), 40), left(p_course, 64), v.kind = 'teacher' and coalesce(p_share, false))
    on conflict (class_id, user_id) do update set display_name = excluded.display_name, course_id = excluded.course_id, shares_notes = excluded.shares_notes;
  return query select v.id, v.name, v.code, v.kind;
end $$;

-- Leaving a class removes the membership, which ends any sharing with its teacher at once.
create or replace function public.leave_class(p_class uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.class_members where class_id = p_class and user_id = auth.uid();
$$;

-- A student's classes, with the teacher's name and any live lesson running for it right now.
create or replace function public.my_classes()
returns table (id uuid, name text, code text, kind text, teacher_name text, students bigint, course_id text, shares boolean, live_room text, live_title text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.code, c.kind, c.teacher_name,
         (select count(*) from public.class_members x where x.class_id = c.id), m.course_id, m.shares_notes, r.id, r.title
  from public.class_members m join public.classes c on c.id = m.class_id
  left join lateral (select lr.id, lr.title from public.live_rooms lr where lr.class_id = c.id and lr.created > now() - interval '12 hours' order by lr.created desc limit 1) r on true
  where m.user_id = auth.uid()
  order by c.name;
$$;

-- A teacher ties a running live lesson to one of their classes (or unties it with null), so its students are told.
create or replace function public.room_for_class(p_room text, p_secret uuid, p_class uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_class is not null and not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  update public.live_rooms set class_id = p_class where id = upper(trim(coalesce(p_room, ''))) and secret = p_secret;
  if not found then raise exception 'Only the host can do this.'; end if;
end $$;

revoke all on function public.teacher_create_class(text, text), public.teacher_classes(), public.teacher_rename_class(uuid, text), public.teacher_delete_class(uuid),
  public.teacher_roster(uuid), public.teacher_student_work(uuid, uuid), public.class_preview(text), public.join_class(text, text, text, boolean),
  public.leave_class(uuid), public.my_classes(), public.room_for_class(text, uuid, uuid) from public;
grant execute on function public.teacher_create_class(text, text), public.teacher_classes(), public.teacher_rename_class(uuid, text), public.teacher_delete_class(uuid),
  public.teacher_roster(uuid), public.teacher_student_work(uuid, uuid), public.class_preview(text), public.join_class(text, text, text, boolean),
  public.leave_class(uuid), public.my_classes(), public.room_for_class(text, uuid, uuid) to authenticated;
-- A ping per class when its teacher starts a live lesson for it, pushed to students over Supabase Realtime instead
-- of students asking every so often. One row per class at most: made when the teacher tells the class (room_for_class),
-- gone when they untell it, end the lesson (the room is deleted) or delete the class. A student can read only the
-- rows for classes they're in (row level security, which Realtime applies before sending an insert or update).
create table if not exists public.class_pings (
  class_id uuid primary key references public.classes(id) on delete cascade,
  room text not null references public.live_rooms(id) on delete cascade,
  title text not null default '',
  at timestamptz not null default now()
);
create index if not exists class_pings_room on public.class_pings(room);
alter table public.class_pings enable row level security;
drop policy if exists "members read their class pings" on public.class_pings;
create policy "members read their class pings" on public.class_pings for select to authenticated
  using (exists (select 1 from public.class_members m where m.class_id = class_pings.class_id and m.user_id = auth.uid()));
revoke all on public.class_pings from anon;
revoke insert, update, delete on public.class_pings from authenticated;
grant select on public.class_pings to authenticated;

-- Realtime sends changes only for tables in its publication. Plain Postgres (the local test database) has none.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'class_pings') then
    alter publication supabase_realtime add table public.class_pings;
  end if;
end $$;

create or replace function public.room_for_class(p_room text, p_secret uuid, p_class uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.live_rooms;
begin
  if p_class is not null and not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  update public.live_rooms set class_id = p_class where id = upper(trim(coalesce(p_room, ''))) and secret = p_secret returning * into r;
  if not found then raise exception 'Only the host can do this.'; end if;
  delete from public.class_pings where room = r.id and class_id is distinct from p_class;
  if p_class is not null then
    insert into public.class_pings (class_id, room, title) values (p_class, r.id, left(r.title, 120))
      on conflict (class_id) do update set room = excluded.room, title = excluded.title, at = now();
  end if;
end $$;
revoke all on function public.room_for_class(text, uuid, uuid) from public;
grant execute on function public.room_for_class(text, uuid, uuid) to authenticated;
-- Pop quizzes: a teacher releases a set of questions (with their answers) to one of their classes, optionally required
-- and with a due time. Each student in the class gets it pushed (Supabase Realtime on class_quizzes, which row level
-- security limits to the class's members), takes it in the recall sheet, marks each answer Got it or Again against
-- the teacher's answer, and sends their result once. The teacher sees who has done it and how they did.
-- Self-graded like all recall: the answers reach the student's device to be compared, so this is practice and a
-- check-in, not a secure exam.
create table if not exists public.class_quizzes (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  title text not null check (length(title) between 1 and 80),
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 20),
  required boolean not null default false,
  due_at timestamptz,
  closed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists class_quizzes_class on public.class_quizzes(class_id, created_at desc);
alter table public.class_quizzes enable row level security;
drop policy if exists "members read their class quizzes" on public.class_quizzes;
create policy "members read their class quizzes" on public.class_quizzes for select to authenticated
  using (exists (select 1 from public.class_members m where m.class_id = class_quizzes.class_id and m.user_id = auth.uid()));
revoke all on public.class_quizzes from anon;
revoke insert, update, delete on public.class_quizzes from authenticated;
grant select on public.class_quizzes to authenticated;

create table if not exists public.quiz_results (
  quiz_id uuid not null references public.class_quizzes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  score int not null,
  total int not null,
  finished_at timestamptz not null default now(),
  primary key (quiz_id, user_id)
);
alter table public.quiz_results enable row level security;
drop policy if exists "read own quiz results" on public.quiz_results;
create policy "read own quiz results" on public.quiz_results for select to authenticated using (user_id = auth.uid());
revoke all on public.quiz_results from anon;
revoke insert, update, delete on public.quiz_results from authenticated;
grant select on public.quiz_results to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'class_quizzes') then
    alter publication supabase_realtime add table public.class_quizzes;
  end if;
end $$;

-- The teacher's side. Every function checks that the caller owns the class.
-- (teacher_release_quiz: defined below, with question kinds)


-- (teacher_quizzes: defined below, with question kinds)


create or replace function public.teacher_quiz_results(p_quiz uuid)
returns table (user_id uuid, display_name text, done boolean, score int, total int, finished_at timestamptz, answers jsonb)
language plpgsql stable security definer set search_path = public as $$
declare v_class uuid;
begin
  select q.class_id into v_class from public.class_quizzes q join public.classes c on c.id = q.class_id
    where q.id = p_quiz and c.owner = auth.uid() and c.kind = 'teacher';
  if v_class is null then raise exception 'Quiz not found.'; end if;
  return query select m.user_id, m.display_name, r.user_id is not null, r.score, r.total, r.finished_at, r.answers
    from public.class_members m left join public.quiz_results r on r.quiz_id = p_quiz and r.user_id = m.user_id
    where m.class_id = v_class order by (r.user_id is null), m.display_name;
end $$;

create or replace function public.teacher_close_quiz(p_quiz uuid, p_delete boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.class_quizzes q join public.classes c on c.id = q.class_id where q.id = p_quiz and c.owner = auth.uid()) then
    raise exception 'Quiz not found.';
  end if;
  if p_delete then delete from public.class_quizzes where id = p_quiz;
  else update public.class_quizzes set closed = true where id = p_quiz; end if;
end $$;

-- The student's side.
-- (my_quizzes: defined below, with question kinds)


-- (submit_quiz: defined below, with question kinds)


revoke all on function public.teacher_quiz_results(uuid) from public;
revoke all on function public.teacher_close_quiz(uuid, boolean) from public;
grant execute on function public.teacher_quiz_results(uuid) to authenticated;
grant execute on function public.teacher_close_quiz(uuid, boolean) to authenticated;

-- Pop quizzes get kinds of question and pictures. Each question is one of
--   short   answer from memory, then mark it Got it or Again against the teacher's answer (as before)
--   choice  multiple choice: 2 to 6 options and the index of the right one; marked by the server
--   tf      true or false: options True and False and the right one; marked by the server
-- and may carry a picture (a small image the teacher's device has already shrunk, kept inline as a data: URL, at most
-- about 200 KB each and 1.5 MB for the whole quiz), and an explanation shown after answering (`a`).
-- A quiz can also shuffle its questions and its options for each student.
alter table public.class_quizzes add column if not exists shuffle boolean not null default false;

drop function if exists public.teacher_release_quiz(uuid, text, jsonb, boolean, timestamptz);
create or replace function public.teacher_release_quiz(p_class uuid, p_title text, p_questions jsonb, p_required boolean default false, p_due timestamptz default null, p_shuffle boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_clean jsonb := '[]'::jsonb; x jsonb; v_n int := 0; v_type text; v_q text; v_opts jsonb; v_correct int; v_img text; v_item jsonb;
begin
  if not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  if jsonb_typeof(p_questions) <> 'array' then raise exception 'Add at least one question.'; end if;
  for x in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(x) <> 'object' then continue; end if;
    v_q := left(trim(coalesce(x->>'q', '')), 300);
    v_img := x->>'img';
    if v_img is not null and not (v_img ~ '^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$' and length(v_img) <= 280000) then
      raise exception 'Question %: that picture is too large or not an image.', v_n + 1;
    end if;
    if length(v_q) = 0 and v_img is null then continue; end if;
    v_n := v_n + 1;
    v_type := case x->>'type' when 'choice' then 'choice' when 'tf' then 'tf' else 'short' end;
    v_opts := null; v_correct := null;
    if v_type = 'tf' then
      v_opts := '["True","False"]'::jsonb;
      v_correct := case when (x->>'correct') in ('0', '1') then (x->>'correct')::int else null end;
      if v_correct is null then raise exception 'Question %: pick whether it''s true or false.', v_n; end if;
    elsif v_type = 'choice' then
      select coalesce(jsonb_agg(to_jsonb(left(trim(o), 120)) order by i), '[]'::jsonb) into v_opts
        from jsonb_array_elements_text(case when jsonb_typeof(x->'options') = 'array' then x->'options' else '[]'::jsonb end) with ordinality as t(o, i)
        where length(trim(o)) > 0;
      if jsonb_array_length(v_opts) < 2 or jsonb_array_length(v_opts) > 6 then raise exception 'Question %: give 2 to 6 options.', v_n; end if;
      v_correct := case when (x->>'correct') ~ '^\d$' then (x->>'correct')::int else null end;
      if v_correct is null or v_correct >= jsonb_array_length(v_opts) then raise exception 'Question %: mark the right option.', v_n; end if;
    end if;
    v_item := jsonb_strip_nulls(jsonb_build_object('type', v_type, 'q', v_q, 'a', left(trim(coalesce(x->>'a', '')), 600),
      'options', v_opts, 'correct', v_correct, 'img', v_img));
    v_clean := v_clean || jsonb_build_array(v_item);
  end loop;
  if v_n = 0 then raise exception 'Add at least one question.'; end if;
  if v_n > 20 then raise exception 'A pop quiz holds up to 20 questions.'; end if;
  if length(v_clean::text) > 1500000 then raise exception 'The pictures add up to too much. Use fewer or smaller ones.'; end if;
  if (select count(*) from public.class_quizzes q where q.class_id = p_class and q.created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of quizzes for one day. Try again tomorrow.';
  end if;
  insert into public.class_quizzes (class_id, title, questions, required, due_at, shuffle)
    values (p_class, coalesce(nullif(left(trim(p_title), 80), ''), 'Pop quiz'), v_clean, coalesce(p_required, false), p_due, coalesce(p_shuffle, false))
    returning id into v_id;
  return v_id;
end $$;

drop function if exists public.my_quizzes();
create or replace function public.my_quizzes()
returns table (id uuid, class_id uuid, class_name text, teacher_name text, title text, questions jsonb, required boolean, due_at timestamptz, created_at timestamptz, done boolean, score int, total int, shuffle boolean)
language sql stable security definer set search_path = public as $$
  select q.id, q.class_id, c.name, c.teacher_name, q.title, q.questions, q.required, q.due_at, q.created_at,
         r.user_id is not null, r.score, r.total, q.shuffle
    from public.class_quizzes q
    join public.class_members m on m.class_id = q.class_id and m.user_id = auth.uid()
    join public.classes c on c.id = q.class_id
    left join public.quiz_results r on r.quiz_id = q.id and r.user_id = auth.uid()
   where not q.closed or r.user_id is not null
   order by q.created_at desc limit 60
$$;

-- Results come back in the quiz's own order. A short answer is marked by the student; a choice or true/false one by
-- what they picked, here, whatever the device says.
create or replace function public.submit_quiz(p_quiz uuid, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_q public.class_quizzes; v_clean jsonb := '[]'::jsonb; v_n int; v_score int := 0; i int; v_item jsonb; v_ans jsonb; v_pick int; v_got boolean;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select q.* into v_q from public.class_quizzes q join public.class_members m on m.class_id = q.class_id and m.user_id = auth.uid() where q.id = p_quiz;
  if v_q.id is null then raise exception 'Quiz not found.'; end if;
  if v_q.closed then raise exception 'This quiz is closed.'; end if;
  v_n := jsonb_array_length(v_q.questions);
  if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> v_n then raise exception 'Answer every question.'; end if;
  for i in 0 .. v_n - 1 loop
    v_item := v_q.questions->i; v_ans := p_answers->i;
    v_pick := case when jsonb_typeof(v_ans->'pick') = 'number' then (v_ans->>'pick')::int else null end;
    if coalesce(v_item->>'type', 'short') in ('choice', 'tf') then
      v_got := v_pick is not null and v_pick = (v_item->>'correct')::int;
    else
      v_got := coalesce((v_ans->>'got')::boolean, false);
      v_pick := null;
    end if;
    if v_got then v_score := v_score + 1; end if;
    v_clean := v_clean || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('got', v_got, 'said', left(coalesce(v_ans->>'said', ''), 400), 'pick', v_pick)));
  end loop;
  -- one result per student: the first one sent stands
  insert into public.quiz_results (quiz_id, user_id, answers, score, total) values (p_quiz, auth.uid(), v_clean, v_score, v_n)
    on conflict (quiz_id, user_id) do nothing;
  return (select jsonb_build_object('score', r.score, 'total', r.total) from public.quiz_results r where r.quiz_id = p_quiz and r.user_id = auth.uid());
end $$;

-- the teacher's list says whether a quiz shuffles
drop function if exists public.teacher_quizzes(uuid);
create or replace function public.teacher_quizzes(p_class uuid)
returns table (id uuid, title text, questions int, required boolean, due_at timestamptz, closed boolean, created_at timestamptz, done bigint, students bigint, avg_pct int, shuffle boolean, items jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.classes c where c.id = p_class and c.owner = auth.uid() and c.kind = 'teacher') then
    raise exception 'Class not found.';
  end if;
  return query select q.id, q.title, jsonb_array_length(q.questions), q.required, q.due_at, q.closed, q.created_at,
    (select count(*) from public.quiz_results r join public.class_members m on m.class_id = q.class_id and m.user_id = r.user_id where r.quiz_id = q.id),
    (select count(*) from public.class_members m where m.class_id = q.class_id),
    (select round(100.0 * avg(r.score::numeric / nullif(r.total, 0)))::int from public.quiz_results r where r.quiz_id = q.id),
    q.shuffle,
    -- the questions without their pictures, so the results can name what each student picked
    (select coalesce(jsonb_agg(x - 'img' order by o), '[]'::jsonb) from jsonb_array_elements(q.questions) with ordinality as t(x, o))
    from public.class_quizzes q where q.class_id = p_class order by q.created_at desc limit 50;
end $$;

revoke all on function public.teacher_release_quiz(uuid, text, jsonb, boolean, timestamptz, boolean) from public;
revoke all on function public.my_quizzes() from public;
revoke all on function public.submit_quiz(uuid, jsonb) from public;
revoke all on function public.teacher_quizzes(uuid) from public;
grant execute on function public.teacher_release_quiz(uuid, text, jsonb, boolean, timestamptz, boolean) to authenticated;
grant execute on function public.my_quizzes() to authenticated;
grant execute on function public.submit_quiz(uuid, jsonb) to authenticated;
grant execute on function public.teacher_quizzes(uuid) to authenticated;
-- Quiz questions in a live lesson (classroom "Quiz +"). The host shares a question tied to a slide, or completes it into a
-- new question slide right after it; each participant answers a question once; the host reads every answer, a student only
-- learns whether they have answered. Same guards as room_act: the room code is normalised, only the host's secret can
-- share, and the room has caps (60 questions, 3000 answers) because participant ids come from the device.
-- `have` (ids the caller already holds) leaves those pictures out of quizList, so a 3.5 s poll doesn't resend images.
create table if not exists public.room_quizzes (
 room text references public.live_rooms on delete cascade, id uuid, slide int not null,
 prompt text not null, image text not null, created timestamptz default now(), primary key(room,id)
);
create table if not exists public.room_quiz_answers (
 room text, quiz uuid, participant text, name text not null, answer text not null,
 primary key(room,quiz,participant), foreign key(room,quiz) references public.room_quizzes on delete cascade
);
alter table public.room_quizzes add column if not exists credit text;
alter table public.room_quizzes enable row level security;
alter table public.room_quiz_answers enable row level security;
revoke all on public.room_quizzes,public.room_quiz_answers from public, anon, authenticated;
create or replace function public.room_quiz(p_room text,p_action text,p_data jsonb,p_secret uuid,p_participant text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.live_rooms; host boolean; q uuid; pos int; next_slides jsonb; v_slide jsonb;
  v_code text := upper(trim(coalesce(p_room,''))); v_part text := nullif(left(trim(coalesce(p_participant,'')),100),'');
  v_img text := coalesce(p_data->>'image',''); v_credit text := nullif(p_data->>'credit','');
  v_have jsonb := case when jsonb_typeof(p_data->'have')='array' then p_data->'have' else '[]'::jsonb end;
begin
 -- reading takes no lock: students poll this every few seconds
 if p_action='quizList' then select * into r from live_rooms where id=v_code;
 else select * into r from live_rooms where id=v_code for update; end if;
 if r.id is null then raise exception 'Room not found'; end if;
 host := p_secret is not null and p_secret=r.secret;
 if p_action='quizList' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'slide',s.slide,'prompt',s.prompt)
     || case when s.credit is not null then jsonb_build_object('credit',s.credit) else '{}'::jsonb end
     || case when v_have ? s.id::text then '{}'::jsonb else jsonb_build_object('image',s.image) end
     || case when host then jsonb_build_object('answers',(select coalesce(jsonb_agg(jsonb_build_object('name',a.name,'answer',a.answer) order by a.name),'[]'::jsonb) from room_quiz_answers a where a.room=r.id and a.quiz=s.id))
        else jsonb_build_object('answered',exists(select 1 from room_quiz_answers a where a.room=r.id and a.quiz=s.id and a.participant=v_part)) end
     order by s.created),'[]'::jsonb) from room_quizzes s where s.room=r.id);
 end if;
 begin q := (p_data->>'id')::uuid; exception when invalid_text_representation then q := null; end;
 if q is null then raise exception 'Question unavailable'; end if;
 if p_action in ('quizShare','quizComplete') then
   if not host then raise exception 'Only the host can share a question.'; end if;
   if coalesce(p_data->>'slide','') !~ '^\d{1,3}$' or (p_data->>'slide')::int >= jsonb_array_length(r.slides)
      or length(trim(coalesce(p_data->>'prompt',''))) not between 1 and 1100
      or length(v_img)>400000 or (v_img<>'' and v_img !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$')
      or (v_credit is not null and (length(v_credit) > 440 or v_credit !~ '^https://commons\.wikimedia\.org/wiki/File:[^\s"<>]+$'))
      then raise exception 'Invalid question or picture'; end if;
   if p_action='quizComplete' then
     if exists(select 1 from jsonb_array_elements(r.slides) s where s->>'questionId'=q::text) then return '{"ok":true}'::jsonb; end if;
     pos := (p_data->>'slide')::int+1;
     v_slide := jsonb_build_object('questionId',q,'orientation',case when p_data->>'orientation'='vertical' then 'vertical' else 'horizontal' end,
       'title',trim(p_data->>'prompt'),'image',v_img,'kicker','Q / QUESTION','body','','detail','','notes','','visual','none')
       || case when v_credit is not null then jsonb_build_object('credit',v_credit) else '{}'::jsonb end;
     next_slides := jsonb_insert(r.slides,array[pos::text],v_slide);
     if jsonb_array_length(next_slides)>40 or octet_length(next_slides::text)>5000000 then raise exception 'Room slide limit reached'; end if;
     update live_markers set slide=slide+1 where room=r.id and slide>=pos;
     update room_quizzes set slide=case when id=q then pos else slide+1 end where room=r.id and (id=q or slide>=pos);
     update live_rooms set slides=next_slides,current=current+case when current>=pos then 1 else 0 end where id=r.id;
     return '{"ok":true}'::jsonb;
   end if;
   if not exists(select 1 from room_quizzes where room=r.id and id=q) and (select count(*) from room_quizzes where room=r.id)>=60 then
     raise exception 'This lesson has reached its question limit.'; end if;
   insert into room_quizzes(room,id,slide,prompt,image,credit) values(r.id,q,(p_data->>'slide')::int,trim(p_data->>'prompt'),v_img,v_credit) on conflict do nothing;
 elsif p_action='quizAnswer' then
   if v_part is null or length(trim(coalesce(p_data->>'answer',''))) not between 1 and 2000 then raise exception 'Enter an answer.'; end if;
   if not exists(select 1 from room_quizzes where room=r.id and id=q) then raise exception 'Question unavailable'; end if;
   if (select count(*) from room_quiz_answers where room=r.id)>=3000 then raise exception 'This lesson has reached its answer limit.'; end if;
   insert into room_quiz_answers(room,quiz,participant,name,answer) values(r.id,q,v_part,left(coalesce(nullif(trim(p_data->>'name'),''),'Student'),40),trim(p_data->>'answer')) on conflict do nothing;
 else raise exception 'Question action unavailable'; end if;
 return '{"ok":true}'::jsonb;
end $$;
revoke all on function public.room_quiz(text,text,jsonb,uuid,text) from public;
grant execute on function public.room_quiz(text,text,jsonb,uuid,text) to anon,authenticated;

-- ===== Feedback from testers (see supabase/migrations/20261202_feedback.sql) =====
-- The in-app Feedback form. Signed-in only, so each answer sits next to that account's usage. Only known questions are
-- kept, each trimmed; at most 10 a day per account. Nobody can read it through the API: you read it in the Supabase
-- Table editor. "Delete my data" removes it, and deleting the sign-in record cascades.
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  answers jsonb not null,
  app text
);
create index if not exists feedback_user_day on public.feedback (user_id, created_at);
alter table public.feedback enable row level security;
revoke all on public.feedback from public, anon, authenticated;

-- send_feedback is defined once, below ("Feedback without an account").

-- ===== Feedback without an account (see supabase/migrations/20261204_feedback_anon.sql) =====
-- The pilot can run with sign-in turned off, so feedback also comes from devices with no account. Those rows carry a
-- random id the device made for itself (no name, no email) instead of a user_id, and are capped per device and across
-- the whole app. Signed-in feedback is unchanged. A `usage` line (counts the app adds: notes, markers, days used) is
-- kept so anonymous answers can still be read against how much someone used LiveBoard.
alter table public.feedback alter column user_id drop not null;
alter table public.feedback add column if not exists device text;
create index if not exists feedback_device_day on public.feedback (device, created_at);
drop function if exists public.send_feedback(jsonb, text);
create or replace function public.send_feedback(p_answers jsonb, p_app text default null, p_device text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); v_dev text := nullif(trim(coalesce(p_device, '')), ''); v_clean jsonb := '{}'::jsonb; k text; v_val text;
begin
  if v is null and (v_dev is null or v_dev !~ '^[A-Za-z0-9_-]{12,64}$') then raise exception 'sign in required'; end if;
  if jsonb_typeof(p_answers) <> 'object' then raise exception 'Nothing to send.'; end if;
  foreach k in array array['used', 'best', 'annoyed', 'recall', 'recall_why', 'without', 'switch', 'other', 'usage'] loop
    v_val := left(trim(coalesce(p_answers->>k, '')), case when k in ('recall', 'without') then 20 when k = 'usage' then 300 else 1500 end);
    if length(v_val) > 0 then v_clean := v_clean || jsonb_build_object(k, v_val); end if;
  end loop;
  if (v_clean - 'usage') = '{}'::jsonb then raise exception 'Answer at least one question.'; end if;
  if v is not null then
    if (select count(*) from public.feedback f where f.user_id = v and f.created_at > now() - interval '1 day') >= 10 then
      raise exception 'Thanks, that''s plenty for today. Try again tomorrow.';
    end if;
  else
    if (select count(*) from public.feedback f where f.device = v_dev and f.created_at > now() - interval '1 day') >= 10 then
      raise exception 'Thanks, that''s plenty for today. Try again tomorrow.';
    end if;
    if (select count(*) from public.feedback f where f.user_id is null and f.created_at > now() - interval '1 day') >= 500 then
      raise exception 'Feedback is closed for today. Try again tomorrow.';
    end if;
  end if;
  insert into public.feedback (user_id, device, answers, app) values (v, case when v is null then v_dev end, v_clean, left(p_app, 40));
end $$;
revoke all on function public.send_feedback(jsonb, text, text) from public;
grant execute on function public.send_feedback(jsonb, text, text) to anon, authenticated;

-- ===== Parents (see supabase/migrations/20261209_parents.sql) =====
-- A parent can follow how a student is doing: whether recall got done each day and how it went, the streak, Focus
-- time, and markers per subject by how well they're known, with the learning map drawn as stars. Never notes, marker
-- text, questions, answers or grades. Either side can start a link: the student shares a code, or the parent asks by
-- the student's email. Either way nothing is shared until the student allows it, and the student can end it at any
-- time. All access goes through the functions below; the table itself is closed to every client.
create table if not exists public.parent_links (
  id uuid primary key default gen_random_uuid(),
  student uuid not null references auth.users on delete cascade,
  parent uuid references auth.users on delete cascade,
  code text unique,
  status text not null default 'open' check (status in ('open', 'asked', 'active')),
  started_by text not null default 'student' check (started_by in ('student', 'parent')),
  parent_name text not null default '',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists parent_links_student on public.parent_links (student);
create index if not exists parent_links_parent on public.parent_links (parent);
create unique index if not exists parent_links_pair on public.parent_links (student, parent) where parent is not null;
alter table public.parent_links enable row level security;
revoke all on public.parent_links from public, anon, authenticated;

-- The student: a code to give a parent (one at a time, good for 7 days; a new one replaces the old).
create or replace function public.parent_invite()
returns table (code text, expires_at timestamptz) language plpgsql security definer set search_path = public as $$
declare v_code text; v_exp timestamptz := now() + interval '7 days';
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  delete from public.parent_links l where l.student = auth.uid() and l.status = 'open';
  loop
    v_code := upper(translate(substr(encode(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), 1, 8), '+/=01OIl', 'XYZ23456')); -- built in, unlike pgcrypto, which Supabase keeps outside public
    exit when not exists (select 1 from public.parent_links l where l.code = v_code);
  end loop;
  insert into public.parent_links (student, code, status, started_by, expires_at) values (auth.uid(), v_code, 'open', 'student', v_exp);
  return query select v_code, v_exp;
end $$;

-- The parent enters the code. It becomes a request the student still has to allow.
create or replace function public.parent_redeem(p_code text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v public.parent_links;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select * into v from public.parent_links l where l.code = upper(trim(coalesce(p_code, ''))) and l.status = 'open' and l.expires_at > now() for update;
  if v.id is null then raise exception 'That code didn''t work. Codes last 7 days: ask for a new one.'; end if;
  if v.student = auth.uid() then raise exception 'That''s your own code. Give it to your parent to enter on their account.'; end if;
  if exists (select 1 from public.parent_links l where l.student = v.student and l.parent = auth.uid()) then
    delete from public.parent_links l where l.id = v.id;
    return 'already';
  end if;
  update public.parent_links l set parent = auth.uid(), parent_name = left(coalesce(nullif(trim(p_name), ''), 'A parent'), 40), status = 'asked', code = null, expires_at = null where l.id = v.id;
  return 'asked';
end $$;

-- The parent asks by the student's email. The answer is the same whether or not that email has an account, so this
-- can't be used to find out who uses LiveBoard; at most 10 asks a day.
create or replace function public.parent_request(p_email text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if (select count(*) from public.parent_links l where l.parent = auth.uid() and l.started_by = 'parent' and l.created_at > now() - interval '1 day') >= 10 then
    raise exception 'That''s a lot of requests for one day. Try again tomorrow, or ask your student for a code.';
  end if;
  select u.id into v_student from auth.users u where lower(u.email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if v_student is not null and v_student <> auth.uid()
     and not exists (select 1 from public.parent_links l where l.student = v_student and l.parent = auth.uid()) then
    insert into public.parent_links (student, parent, status, started_by, parent_name)
      values (v_student, auth.uid(), 'asked', 'parent', left(coalesce(nullif(trim(p_name), ''), 'A parent'), 40));
  end if;
  return 'sent';
end $$;

-- The student's list: who is connected or asking (with the account's email, so they know who it really is) and any
-- open code.
create or replace function public.my_parents()
returns table (id uuid, parent_name text, parent_email text, status text, started_by text, code text, expires_at timestamptz, created_at timestamptz)
language sql security definer set search_path = public as $$
  select l.id, l.parent_name, (select u.email::text from auth.users u where u.id = l.parent), l.status, l.started_by, l.code, l.expires_at, l.created_at
  from public.parent_links l
  where l.student = auth.uid() and (l.status <> 'open' or l.expires_at > now())
  order by l.created_at;
$$;

create or replace function public.parent_answer(p_id uuid, p_allow boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if p_allow then
    update public.parent_links l set status = 'active', answered_at = now() where l.id = p_id and l.student = auth.uid() and l.status = 'asked';
  else
    delete from public.parent_links l where l.id = p_id and l.student = auth.uid();
  end if;
end $$;

-- Either side ends a link (or the student cancels a code); it stops sharing at once.
create or replace function public.parent_unlink(p_id uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.parent_links l where l.id = p_id and (l.student = auth.uid() or l.parent = auth.uid());
$$;

-- The parent's list. A student shows by the name they go by in LiveBoard; until they allow it, only as waiting.
create or replace function public.my_students()
returns table (id uuid, name text, status text, created_at timestamptz)
language sql security definer set search_path = public as $$
  select l.id,
         case when l.status = 'active' then coalesce(nullif((select left(p.data->>'displayName', 40) from public.profiles p where p.user_id = l.student), ''), 'Your student') else '' end,
         l.status, l.created_at
  from public.parent_links l
  where l.parent = auth.uid() and l.status in ('asked', 'active')
  order by l.created_at;
$$;

-- A number from synced JSON, kept between 0 and a cap (anything that isn't a number counts as 0).
create or replace function public.lb_count(p jsonb, p_cap numeric)
returns bigint language sql immutable as $$
  select case when jsonb_typeof(p) = 'number' then floor(least(p_cap, greatest(0, p::text::numeric)))::bigint else 0 end;
$$;

-- What a parent sees of one student: counts and days only. Each marker comes back as a star with its subject, a note
-- number (which markers share a note, never the note itself), its type, how well it's known and whether it's waiting for
-- review. Per subject: how many are unsure, stuck (unsure for over a week), behind on review, new this week, and open
-- questions, so a parent can see where help is needed.
create or replace function public.parent_progress(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid; v_prof jsonb; v_subjects jsonb; v_stars jsonb; v_now numeric := extract(epoch from now()) * 1000;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select l.student into v_student from public.parent_links l where l.id = p_id and l.parent = auth.uid() and l.status = 'active';
  if v_student is null then raise exception 'This student isn''t sharing with you right now.'; end if;
  select p.data into v_prof from public.profiles p where p.user_id = v_student;
  with mk as (
    select case when (m.data->>'mastery') in ('0', '1', '2') then (m.data->>'mastery')::int else 0 end as mastery,
           (m.data->>'closedAt') is not null and m.data->>'closedAt' <> 'null' as closed,
           public.lb_count(m.data->'createdAt', 1e15) as at,
           public.lb_count(m.data->'due', 1e15) as due,
           coalesce(m.data->>'recallOff', 'false') = 'true' as off,
           case when m.data->>'type' in ('question', 'explain', 'math', 'visual', 'link', 'reminder', 'writing') then m.data->>'type' else 'explain' end as typ,
           dense_rank() over (order by n.id) as nn,
           c.id as cid, coalesce(left(c.data->>'name', 60), 'Other') as cname, coalesce(left(c.data->>'color', 24), '') as ccolor
    from public.markers m
    left join public.notes n on n.user_id = v_student and n.id = m.data->>'noteId' and not n.deleted
    left join public.courses c on c.user_id = v_student and c.id = n.data->>'courseId' and not c.deleted
    where m.user_id = v_student and not m.deleted and coalesce(m.data->>'deleted', 'false') <> 'true'
  ), subj as (
    select cid, cname, ccolor,
           count(*) filter (where mastery = 0 and not closed) as unsure, count(*) filter (where mastery = 1 and not closed) as getting,
           count(*) filter (where mastery = 2 or closed) as mastered, count(*) as total,
           count(*) filter (where mastery = 0 and not closed and at > 0 and at < v_now - 7 * 86400000) as stuck,
           count(*) filter (where not closed and not off and mastery < 2 and due > 0 and due < v_now - 86400000) as behind,
           count(*) filter (where at >= v_now - 7 * 86400000) as fresh,
           count(*) filter (where typ = 'question' and mastery < 2 and not closed) as questions,
           row_number() over (order by count(*) desc, cname) - 1 as i
    from mk group by cid, cname, ccolor
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', s.cname, 'color', case when s.ccolor ~ '^#[0-9A-Fa-f]{3,8}$' then s.ccolor else '' end,
           'unsure', s.unsure, 'getting', s.getting, 'mastered', s.mastered, 'total', s.total,
           'stuck', s.stuck, 'behind', s.behind, 'fresh', s.fresh, 'questions', s.questions) order by s.i), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('s', s2.i, 'm', case when mk.closed then 2 else mk.mastery end, 'at', mk.at, 'n', mk.nn, 't', mk.typ,
                     'd', not mk.closed and not mk.off and mk.mastery < 2 and mk.due > 0 and mk.due <= v_now) order by mk.at desc)
                   from (select * from mk order by at desc limit 800) mk join subj s2 on s2.cid is not distinct from mk.cid), '[]'::jsonb)
    into v_subjects, v_stars from subj s;
  return jsonb_build_object(
    'name', coalesce(nullif(left(v_prof->>'displayName', 40), ''), 'Your student'),
    'studyDays', coalesce((select jsonb_agg(d order by d) from (select d from jsonb_array_elements_text(case when jsonb_typeof(v_prof->'studyDays') = 'array' then v_prof->'studyDays' else '[]'::jsonb end) d
                   where d ~ '^\d{4}-\d\d-\d\d$' order by d desc limit 120) x), '[]'::jsonb),
    'days', coalesce((select jsonb_object_agg(k, jsonb_build_object('got', public.lb_count(v->'got', 999), 'again', public.lb_count(v->'again', 999), 'mins', public.lb_count(v->'mins', 1440)))
                   from jsonb_each(case when jsonb_typeof(v_prof->'progress') = 'object' then v_prof->'progress' else '{}'::jsonb end) e(k, v)
                   where k ~ '^\d{4}-\d\d-\d\d$' and jsonb_typeof(v) = 'object' and k >= to_char(now() - interval '120 days', 'YYYY-MM-DD')), '{}'::jsonb),
    'subjects', coalesce(v_subjects, '[]'::jsonb),
    'stars', coalesce(v_stars, '[]'::jsonb));
end $$;

do $$
declare f text;
begin
  foreach f in array array['parent_invite()', 'parent_redeem(text, text)', 'parent_request(text, text)', 'my_parents()', 'parent_answer(uuid, boolean)',
                           'parent_unlink(uuid)', 'my_students()', 'parent_progress(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ===== Classmate challenges and the study crew (see supabase/migrations/20261210_challenges.sql) =====
-- Two classmates play the same questions and compare scores: live, at the same moment, or one after the other ("beat
-- my score"). Either way each plays once. The challenger's questions come from their own markers and are stored with
-- the challenge, so both get exactly the same ones in the same order. A challenge is played as a Quiz Duel or as one of
-- the Pro review games (Tower Siege, Fleet Hunt, Marker Rush, Summit, Pair Up), each on their own board, higher score winning. Only the
-- two players can read a challenge (row level security, which Realtime also applies, so the one challenged hears about
-- it at once); every write goes through the functions below. Live play itself goes over a Realtime broadcast channel
-- named after the challenge's id.
create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  from_user uuid not null references auth.users on delete cascade,
  to_user uuid not null references auth.users on delete cascade,
  from_name text not null default '',
  to_name text not null default '',
  live boolean not null default false,
  game text not null default 'quiz' check (game in ('quiz', 'siege', 'fleet', 'rush', 'summit', 'pairup')),
  title text not null default '',
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 3 and 30),
  from_score int, from_right int, from_detail jsonb,
  to_score int, to_right int, to_detail jsonb,
  declined boolean not null default false,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
-- Summit and Pair Up joined the games (supabase/migrations/20261219_challenge_games.sql): the check takes the full list.
alter table public.challenges drop constraint if exists challenges_game_check;
alter table public.challenges add constraint challenges_game_check check (game in ('quiz', 'siege', 'fleet', 'rush', 'summit', 'pairup'));
create index if not exists challenges_to on public.challenges(to_user, created_at desc);
create index if not exists challenges_from on public.challenges(from_user, created_at desc);
alter table public.challenges enable row level security;
revoke all on public.challenges from public, anon, authenticated;
grant select on public.challenges to authenticated;
drop policy if exists "players read their challenges" on public.challenges;
create policy "players read their challenges" on public.challenges for select to authenticated
  using (auth.uid() = from_user or auth.uid() = to_user);
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'challenges') then
    alter publication supabase_realtime add table public.challenges;
  end if;
end $$;

-- Who you share a class with, and what they got done since p_since (the start of your week, in ms; at most 14 days
-- back, 7 when not given) in the course they linked to that class: pages finished (a note with real writing in it, not
-- an imported PDF, or any note with three markers), markers placed, and markers mastered. Counts only; never titles,
-- text or answers. Nothing is counted for a classmate who linked no course.
drop function if exists public.class_mates();
drop function if exists public.class_mates(bigint); -- the crews section below adds columns to it
create or replace function public.class_mates(p_since bigint default null)
returns table (class_id uuid, class_name text, user_id uuid, display_name text, pages bigint, markers bigint, mastered bigint)
language sql stable security definer set search_path = public as $$
  with mates as (
    select c.id as class_id, c.name as class_name, m.user_id, m.display_name, m.course_id
    from public.class_members me
    join public.classes c on c.id = me.class_id
    join public.class_members m on m.class_id = c.id and m.user_id <> me.user_id
    where me.user_id = auth.uid()
  ), since as (select greatest(coalesce(p_since, (extract(epoch from now()) * 1000)::bigint - 7 * 86400000), (extract(epoch from now()) * 1000)::bigint - 14 * 86400000) as t)
  select x.class_id, x.class_name, x.user_id, x.display_name,
    (select count(*) from public.notes n, since
      where x.course_id is not null and n.user_id = x.user_id and not n.deleted and n.data->>'courseId' = x.course_id and n.updated_at > since.t
        and ((length(coalesce(n.data->>'plain', '')) >= 400 and jsonb_typeof(n.data->'pdf') is distinct from 'object')
             or (select count(*) from public.markers k where k.user_id = x.user_id and not k.deleted and k.data->>'noteId' = n.id) >= 3)),
    (select count(*) from public.markers k join public.notes n on n.id = k.data->>'noteId' and n.user_id = x.user_id, since
      where x.course_id is not null and k.user_id = x.user_id and not k.deleted and not n.deleted and n.data->>'courseId' = x.course_id
        and (case when k.data->>'createdAt' ~ '^\d{1,16}$' then (k.data->>'createdAt')::bigint else 0 end) > since.t),
    (select count(*) from public.markers k join public.notes n on n.id = k.data->>'noteId' and n.user_id = x.user_id, since
      where x.course_id is not null and k.user_id = x.user_id and not k.deleted and not n.deleted and n.data->>'courseId' = x.course_id
        and k.data->>'mastery' = '2' and k.updated_at > since.t)
  from mates x
  order by x.class_name, x.display_name
  limit 200;
$$;

-- Send a challenge to a classmate. Only to someone in a class you're both in; multiple-choice questions, each with its
-- answer among its 2 to 4 options: 3 to 15 for a Quiz Duel, up to 30 for a game (which deals them round and round).
-- Only the question, answer, options and where it came from are kept.
drop function if exists public.challenge_send(uuid, uuid, boolean, text, jsonb);
create or replace function public.challenge_send(p_class uuid, p_to uuid, p_live boolean, p_title text, p_questions jsonb, p_game text default 'quiz')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me public.class_members; v_them public.class_members; v_id uuid; q jsonb; v_n int := 0; v_clean jsonb := '[]'::jsonb; ch jsonb;
  v_game text := coalesce(p_game, 'quiz'); v_max int;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if p_to is null or p_to = auth.uid() then raise exception 'Challenge a classmate, not yourself.'; end if;
  select * into v_me from public.class_members m where m.class_id = p_class and m.user_id = auth.uid();
  select * into v_them from public.class_members m where m.class_id = p_class and m.user_id = p_to;
  if v_me.user_id is null or v_them.user_id is null then raise exception 'You can only challenge someone in a class you share.'; end if;
  if v_game not in ('quiz', 'siege', 'fleet', 'rush', 'summit', 'pairup') then raise exception 'Pick a game: quiz, siege, fleet, rush, summit or pairup.'; end if;
  v_max := case when v_game = 'quiz' then 15 else 30 end;
  if jsonb_typeof(p_questions) is distinct from 'array' or jsonb_array_length(p_questions) not between 3 and v_max or octet_length(p_questions::text) > v_max * 2000 then
    raise exception 'A challenge needs 3 to % questions.', v_max;
  end if;
  for q in select * from jsonb_array_elements(p_questions) loop
    v_n := v_n + 1;
    if jsonb_typeof(q->'q') is distinct from 'string' or jsonb_typeof(q->'a') is distinct from 'string' or jsonb_typeof(q->'choices') is distinct from 'array'
       or length(q->>'q') not between 1 and 400 or jsonb_array_length(q->'choices') not between 2 and 4 or not ((q->'choices') @> jsonb_build_array(q->'a')) then
      raise exception 'Question % needs its answer among 2 to 4 options.', v_n;
    end if;
    for ch in select * from jsonb_array_elements(q->'choices') loop
      if jsonb_typeof(ch) is distinct from 'string' or length(ch #>> '{}') not between 1 and 200 then raise exception 'Question % has an option that is too long or empty.', v_n; end if;
    end loop;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('q', q->'q', 'a', q->'a', 'choices', q->'choices', 'from', left(coalesce(q->>'from', ''), 80)));
  end loop;
  if (select count(*) from public.challenges c where c.from_user = auth.uid() and c.created_at > now() - interval '1 day') >= 30 then
    raise exception 'That''s a lot of challenges for one day. Try again tomorrow.';
  end if;
  insert into public.challenges (class_id, from_user, to_user, from_name, to_name, live, game, title, questions)
    values (p_class, auth.uid(), p_to, v_me.display_name, v_them.display_name, coalesce(p_live, false), v_game, left(coalesce(p_title, ''), 80), v_clean)
    returning id into v_id;
  return v_id;
end $$;

-- Your challenges from the last 14 days, sent or received, seen from your side.
drop function if exists public.my_challenges();
create or replace function public.my_challenges()
returns table (id uuid, class_id uuid, game text, live boolean, title text, mine boolean, them text, questions jsonb,
  my_score int, my_right int, my_detail jsonb, their_score int, their_right int, their_detail jsonb, declined boolean, created_at timestamptz, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.class_id, c.game, c.live, c.title, c.from_user = auth.uid(),
         case when c.from_user = auth.uid() then c.to_name else c.from_name end,
         c.questions,
         case when c.from_user = auth.uid() then c.from_score else c.to_score end,
         case when c.from_user = auth.uid() then c.from_right else c.to_right end,
         case when c.from_user = auth.uid() then c.from_detail else c.to_detail end,
         case when c.from_user = auth.uid() then c.to_score else c.from_score end,
         case when c.from_user = auth.uid() then c.to_right else c.from_right end,
         case when c.from_user = auth.uid() then c.to_detail else c.from_detail end,
         c.declined, c.created_at, c.finished_at
  from public.challenges c
  where auth.uid() in (c.from_user, c.to_user) and c.created_at > now() - interval '14 days'
  order by c.created_at desc
  limit 50;
$$;

-- Record your one play of a challenge. A question is worth up to 200 points (100 for right, up to 100 more for speed).
create or replace function public.challenge_finish(p_id uuid, p_score int, p_right int, p_detail jsonb default null)
returns table (my_score int, their_score int) language plpgsql security definer set search_path = public as $$
declare c public.challenges; v_n int;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select * into c from public.challenges x where x.id = p_id for update;
  if c.id is null or auth.uid() not in (c.from_user, c.to_user) then raise exception 'Challenge not found.'; end if;
  v_n := jsonb_array_length(c.questions);
  if c.game = 'quiz' then
    if p_score is null or p_right is null or p_score not between 0 and v_n * 200 or p_right not between 0 and v_n then raise exception 'That score isn''t possible.'; end if;
    if p_detail is not null and (jsonb_typeof(p_detail) <> 'array' or jsonb_array_length(p_detail) > v_n or octet_length(p_detail::text) > 4000) then p_detail := null; end if;
  else
    -- a game deals the questions round and round; a right answer is worth at most 860 (Marker Rush at full combo), and
    -- winning the battle adds up to 1,250. The detail is the score every five seconds.
    if p_score is null or p_right is null or p_right not between 0 and 500 or p_score not between 0 and p_right * 900 + 2000 then raise exception 'That score isn''t possible.'; end if;
    if p_detail is not null and (jsonb_typeof(p_detail) <> 'array' or jsonb_array_length(p_detail) > 120 or octet_length(p_detail::text) > 4000) then p_detail := null; end if;
  end if;
  if auth.uid() = c.from_user then
    if c.from_score is not null then raise exception 'You already played this challenge.'; end if;
    update public.challenges set from_score = p_score, from_right = p_right, from_detail = p_detail where id = c.id;
  else
    if c.declined then raise exception 'You turned this challenge down.'; end if;
    if c.to_score is not null then raise exception 'You already played this challenge.'; end if;
    update public.challenges set to_score = p_score, to_right = p_right, to_detail = p_detail where id = c.id;
  end if;
  update public.challenges set finished_at = now() where id = c.id and from_score is not null and to_score is not null and finished_at is null;
  return query select case when auth.uid() = x.from_user then x.from_score else x.to_score end, case when auth.uid() = x.from_user then x.to_score else x.from_score end
    from public.challenges x where x.id = c.id;
end $$;

-- The one challenged can turn it down (before playing it).
create or replace function public.challenge_decline(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  update public.challenges set declined = true where id = p_id and to_user = auth.uid() and to_score is null;
  if not found then raise exception 'Challenge not found.'; end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['class_mates(bigint)', 'challenge_send(uuid, uuid, boolean, text, jsonb, text)', 'my_challenges()', 'challenge_finish(uuid, int, int, jsonb)', 'challenge_decline(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- "Delete my online data" now also removes your challenges, sent and received.
drop function if exists public.delete_my_data();
create or replace function public.delete_my_data()
returns bigint language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); v_gen bigint;
begin
  if v is null then raise exception 'sign in required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v::text, 0));
  delete from public.notes where user_id = v;
  delete from public.markers where user_id = v;
  delete from public.courses where user_id = v;
  delete from public.profiles where user_id = v;
  delete from public.recall_events where user_id = v;
  delete from public.quiz_results where user_id = v;
  delete from public.class_members where user_id = v;
  delete from public.ai_usage where user_id = v;
  delete from public.ai_minute where user_id = v;
  delete from public.feedback where user_id = v;
  delete from public.challenges where from_user = v or to_user = v;
  delete from public.classes c where c.owner = v and (c.kind = 'teacher' or not exists (select 1 from public.class_members m where m.class_id = c.id));
  insert into public.sync_generation (user_id, gen) values (v, 1)
    on conflict (user_id) do update set gen = sync_generation.gen + 1
    returning gen into v_gen;
  return v_gen;
end $$;
revoke all on function public.delete_my_data() from public;
grant execute on function public.delete_my_data() to authenticated;

-- ===== LiveBoard Pro: paid Pro and referrals (see supabase/migrations/20261221_pro_billing.sql) =====
--
-- pro_grants: each stretch of Pro an account has, from a Stripe subscription or a referral month. Written only by the
--   Stripe webhook (through pro_stripe_sync / pro_stripe_payment_failed, which only the service role may call) and by the
--   referral functions below. Each person reads only their own rows.
-- referral_codes: one code per account, made the first time they ask for their link.
-- referrals: who joined with whose link. A person can be referred once (by account, by email, by device). The month for
--   both people is given when the friend writes their first note (a trigger on notes), and the referrer's months are
--   capped by referral_cap(). Emails and device ids are kept only as hashes, and stay after an account is deleted, so
--   the same person can't be referred twice by deleting and remaking their account.

create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users on delete cascade,
  code text not null unique,
  email_hash text,
  device_hash text,
  created_at timestamptz not null default now()
);
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid references auth.users on delete set null,
  referee_id uuid unique references auth.users on delete set null,
  code text not null,
  email_hash text not null unique,
  device_hash text,
  status text not null default 'joined' check (status in ('joined', 'credited')),
  referrer_rewarded boolean not null default false,
  created_at timestamptz not null default now(),
  credited_at timestamptz
);
create unique index if not exists referrals_device on public.referrals (device_hash) where device_hash is not null;
create index if not exists referrals_referrer on public.referrals (referrer_id);
create table if not exists public.pro_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  source text not null check (source in ('stripe', 'referral')),
  reason text check (reason in ('referred', 'joined')), -- referral months: for referring a friend, or for joining with a link
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  status text not null default 'active',
  plan text check (plan in ('monthly', 'yearly')),
  cancel_at_period_end boolean not null default false,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  referral_id uuid references public.referrals on delete set null,
  event_at timestamptz, -- the newest Stripe event applied, so an older one arriving late can't undo it
  created_at timestamptz not null default now()
);
create index if not exists pro_grants_user on public.pro_grants (user_id, ends_at);

alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;
alter table public.pro_grants enable row level security;
drop policy if exists "read own" on public.referral_codes;
create policy "read own" on public.referral_codes for select using (user_id = auth.uid());
drop policy if exists "read own" on public.referrals;
create policy "read own" on public.referrals for select using (referrer_id = auth.uid() or referee_id = auth.uid());
drop policy if exists "read own" on public.pro_grants;
create policy "read own" on public.pro_grants for select using (user_id = auth.uid());
-- no insert, update or delete policies: nobody writes these directly. Reads only, and not the hashes or Stripe ids.
revoke all on public.referral_codes, public.referrals, public.pro_grants from anon, authenticated;
grant select (user_id, code, created_at) on public.referral_codes to authenticated;
grant select (id, referrer_id, referee_id, status, created_at, credited_at) on public.referrals to authenticated;
grant select (id, user_id, source, reason, starts_at, ends_at, status, plan, cancel_at_period_end, created_at) on public.pro_grants to authenticated;

-- The most free months one person can earn by referring friends. src/pro/plan.ts REFERRAL_CAP_MONTHS says the same.
create or replace function public.referral_cap() returns int language sql immutable as $$ select 3 $$;

-- One person's email, normalised (case, +tags, and Gmail's dots), then hashed.
create or replace function public.pro_email_hash(p_email text) returns text language plpgsql immutable as $$
declare e text := lower(btrim(coalesce(p_email, ''))); local text; dom text;
begin
  if position('@' in e) = 0 then return null; end if;
  local := split_part(e, '@', 1); dom := split_part(e, '@', 2);
  local := split_part(local, '+', 1);
  if dom in ('gmail.com', 'googlemail.com') then local := replace(local, '.', ''); dom := 'gmail.com'; end if;
  return encode(sha256(convert_to(local || '@' || dom, 'UTF8')), 'hex');
end $$;
create or replace function public.pro_device_hash(p_device text) returns text language sql immutable as $$
  select case when p_device ~ '^[A-Za-z0-9_-]{12,64}$' then encode(sha256(convert_to('lb-device:' || p_device, 'UTF8')), 'hex') end
$$;

-- What counts as "wrote their first note": a real note with some writing or ink, not a sample or the starter note.
create or replace function public.pro_counts_as_note(p_id text, p_data jsonb, p_deleted boolean) returns boolean language sql immutable as $$
  select not coalesce(p_deleted, false)
    and p_id not like 'demo-%'
    and coalesce(p_data->>'title', '') <> 'Start here: how markers work'
    and (length(regexp_replace(coalesce(p_data->>'plain', ''), '\s', '', 'g')) >= 20
         or (jsonb_typeof(p_data->'ink') = 'array' and jsonb_array_length(p_data->'ink') > 0))
$$;

-- A month of referral Pro, after any referral months this person already has (they stack).
create or replace function public.pro_add_referral_month(p_user uuid, p_referral uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s timestamptz;
begin
  select greatest(now(), coalesce(max(ends_at), now())) into s from public.pro_grants where user_id = p_user and source = 'referral';
  insert into public.pro_grants (user_id, source, reason, starts_at, ends_at, referral_id)
  values (p_user, 'referral', p_reason, s, s + interval '1 month', p_referral);
end $$;

-- The friend wrote their first note: a month each, the referrer's up to the cap. Runs once per referral.
create or replace function public.pro_credit_referral(p_referee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.referrals;
begin
  select * into r from public.referrals where referee_id = p_referee and status = 'joined' for update;
  if not found then return; end if;
  update public.referrals set status = 'credited', credited_at = now() where id = r.id;
  perform public.pro_add_referral_month(p_referee, r.id, 'joined');
  if r.referrer_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('referral:' || r.referrer_id::text, 0));
    if (select count(*) from public.pro_grants where user_id = r.referrer_id and reason = 'referred') < public.referral_cap() then
      perform public.pro_add_referral_month(r.referrer_id, r.id, 'referred');
      update public.referrals set referrer_rewarded = true where id = r.id;
    end if;
  end if;
end $$;

-- Never stands in the way of saving a note: if giving the months fails, the note is saved and the referral stays
-- 'joined', so the next note tries again.
create or replace function public.pro_note_written() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.pro_counts_as_note(new.id, new.data, new.deleted)
     and exists (select 1 from public.referrals where referee_id = new.user_id and status = 'joined') then
    begin
      perform public.pro_credit_referral(new.user_id);
    exception when others then
      raise warning 'referral month not given: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
drop trigger if exists pro_note_written on public.notes;
create trigger pro_note_written after insert or update of data, deleted on public.notes for each row execute function public.pro_note_written();

-- This account's referral code, made the first time it's asked for.
create or replace function public.my_referral_code(p_device text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); c text; em text;
begin
  if v is null then raise exception 'sign in required'; end if;
  select code into c from public.referral_codes where user_id = v;
  if c is not null then
    update public.referral_codes set device_hash = coalesce(device_hash, public.pro_device_hash(p_device)) where user_id = v;
    return c;
  end if;
  select email into em from auth.users where id = v;
  loop
    c := upper(substr(md5(random()::text || clock_timestamp()::text || v::text), 1, 8));
    begin
      insert into public.referral_codes (user_id, code, email_hash, device_hash) values (v, c, public.pro_email_hash(em), public.pro_device_hash(p_device));
      return c;
    exception when unique_violation then
      select code into c from public.referral_codes where user_id = v; -- made at the same moment on another device
      if c is not null then return c; end if;
    end;
  end loop;
end $$;

-- Someone signed in after arriving with a friend's link. Returns 'ok', or why it doesn't count:
-- unknown, self, already, device, old_account.
create or replace function public.claim_referral(p_code text, p_device text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); rc public.referral_codes; em text; eh text; dh text := public.pro_device_hash(p_device); made timestamptz;
begin
  if v is null then raise exception 'sign in required'; end if;
  select * into rc from public.referral_codes where code = upper(btrim(coalesce(p_code, '')));
  if not found then return 'unknown'; end if;
  select email, created_at into em, made from auth.users where id = v;
  eh := public.pro_email_hash(em);
  if rc.user_id = v or (eh is not null and eh = rc.email_hash) or (dh is not null and dh = rc.device_hash) then return 'self'; end if;
  if eh is null then return 'unknown'; end if;
  if exists (select 1 from public.referrals where referee_id = v or email_hash = eh) then return 'already'; end if;
  if dh is not null and exists (select 1 from public.referrals where device_hash = dh) then return 'device'; end if;
  if made is not null and made < now() - interval '14 days' then return 'old_account'; end if; -- it's for new accounts
  begin
    insert into public.referrals (referrer_id, referee_id, code, email_hash, device_hash) values (rc.user_id, v, rc.code, eh, dh);
  exception when unique_violation then return 'already';
  end;
  -- notes they wrote before signing in (moved into the account) count as their first note
  if exists (select 1 from public.notes n where n.user_id = v and public.pro_counts_as_note(n.id, n.data, n.deleted)) then
    perform public.pro_credit_referral(v);
  end if;
  return 'ok';
end $$;

-- Everything the app shows about this account's Pro. Security invoker: row-level security decides what it can see.
create or replace function public.my_pro()
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'grants', coalesce((select jsonb_agg(jsonb_build_object('source', g.source, 'reason', g.reason, 'starts_at', g.starts_at, 'ends_at', g.ends_at,
                 'status', g.status, 'plan', g.plan, 'cancels', g.cancel_at_period_end) order by g.ends_at desc)
               from public.pro_grants g where g.user_id = auth.uid() and g.ends_at > now()), '[]'::jsonb),
    'code', (select code from public.referral_codes where user_id = auth.uid()),
    'joined', (select count(*) from public.referrals where referrer_id = auth.uid()),
    'credited', (select count(*) from public.referrals where referrer_id = auth.uid() and status = 'credited'),
    'months', (select count(*) from public.pro_grants where user_id = auth.uid() and reason = 'referred'),
    'cap', public.referral_cap(),
    'referred', exists (select 1 from public.referrals where referee_id = auth.uid())
  )
$$;

-- Stripe webhook (api/stripe-webhook.ts, service role only): the subscription as Stripe last described it.
-- Active, trialing and past-due keep Pro to the end of the paid period plus a day (renewals land a little late);
-- anything else ends it now. An event older than the last one applied is ignored.
create or replace function public.pro_stripe_sync(p_user uuid, p_subscription text, p_customer text, p_plan text, p_status text,
  p_period_end timestamptz, p_cancel_at_period_end boolean, p_event_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
declare g public.pro_grants; v_end timestamptz;
begin
  if p_subscription is null or p_subscription = '' then return 'no subscription'; end if;
  v_end := case when p_status in ('active', 'trialing', 'past_due') then coalesce(p_period_end, now()) + interval '1 day' else least(now(), coalesce(p_period_end, now())) end;
  select * into g from public.pro_grants where stripe_subscription_id = p_subscription for update;
  if found then
    if g.event_at is not null and p_event_at is not null and p_event_at < g.event_at then return 'stale'; end if;
    update public.pro_grants set ends_at = v_end, status = coalesce(p_status, status), plan = coalesce(p_plan, plan),
      cancel_at_period_end = coalesce(p_cancel_at_period_end, false), stripe_customer_id = coalesce(p_customer, stripe_customer_id),
      event_at = coalesce(p_event_at, event_at)
    where id = g.id;
    return 'updated';
  end if;
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then return 'no user'; end if;
  insert into public.pro_grants (user_id, source, ends_at, status, plan, cancel_at_period_end, stripe_customer_id, stripe_subscription_id, event_at)
  values (p_user, 'stripe', v_end, coalesce(p_status, 'active'), p_plan, coalesce(p_cancel_at_period_end, false), p_customer, p_subscription, p_event_at);
  return 'created';
end $$;
-- A renewal payment failed: Pro carries on to the end of the period while Stripe retries; the app asks for a new card.
create or replace function public.pro_stripe_payment_failed(p_subscription text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.pro_grants set status = 'past_due' where stripe_subscription_id = p_subscription and status in ('active', 'trialing');
  return case when found then 'past_due' else 'unchanged' end;
end $$;

revoke all on function public.pro_add_referral_month(uuid, uuid, text) from public;
revoke all on function public.pro_credit_referral(uuid) from public;
revoke all on function public.pro_note_written() from public;
revoke all on function public.pro_stripe_sync(uuid, text, text, text, text, timestamptz, boolean, timestamptz) from public;
revoke all on function public.pro_stripe_payment_failed(text) from public;
grant execute on function public.pro_stripe_sync(uuid, text, text, text, text, timestamptz, boolean, timestamptz) to service_role;
grant execute on function public.pro_stripe_payment_failed(text) to service_role;
revoke all on function public.my_referral_code(text) from public;
revoke all on function public.claim_referral(text, text) from public;
revoke all on function public.my_pro() from public;
grant execute on function public.my_referral_code(text) to authenticated;
grant execute on function public.claim_referral(text, text) to authenticated;
grant execute on function public.my_pro() to authenticated;
-- the service role reads grants to find a customer for checkout and the billing portal
grant select on public.pro_grants to service_role;

-- ===== Study crews and marker maps (see supabase/migrations/20261219_crews.sql) =====
-- Study crews from an invite link, and marker maps between classmates.
--
-- A crew is a small group of friends: a class of kind 'crew', made the first time you ask for your invite link
-- (crew_invite). Its code (7 characters, unlike a class's 6 or a live lesson's 8) goes in the link (and the QR code beside it); a friend who opens it joins with join_class,
-- like any class. People in a crew see each other's week (pages finished, markers placed and mastered) across all
-- their courses, not just a linked one, since a crew isn't about one course. Crews stay out of the Classes screen
-- (my_classes). Only a crew's owner can remove someone from it; anyone else in it can leave (crew_remove).
--
-- Marker maps are opt-in, class by class (and crew by crew), off until you turn them on: then the people in that
-- class see your 60 most recent markers from the course you linked to it (from any course, in a crew), as a map: each
-- marker's passage (clipped), its kind, its note's title, when it was placed and which of them you linked. Never how
-- well you know them, your questions and answers, the AI threads or the notes themselves.

alter table public.classes drop constraint if exists classes_kind_check;
alter table public.classes add constraint classes_kind_check check (kind in ('study', 'teacher', 'crew'));
alter table public.class_members add column if not exists shares_map boolean not null default false;
create index if not exists classes_crew_owner on public.classes (owner) where kind = 'crew';

-- Who you share a class or crew with, and what they got done since p_since (the start of your week, in ms; at most 14
-- days back, 7 when not given): pages finished (a note with real writing in it, not an imported PDF, or any note with
-- three markers), markers placed, and markers mastered. In a class, in the course they linked to it (nothing is
-- counted for a classmate who linked none); in a crew, in all their courses. Counts only; never titles, text or
-- answers. `shares_map`: whether they let the people in it see their marker map (classmate_map below).
drop function if exists public.class_mates();
drop function if exists public.class_mates(bigint);
create or replace function public.class_mates(p_since bigint default null)
returns table (class_id uuid, class_name text, user_id uuid, display_name text, pages bigint, markers bigint, mastered bigint, shares_map boolean, class_kind text, class_owner uuid)
language sql stable security definer set search_path = public as $$
  with mates as (
    select c.id as class_id, c.name as class_name, c.kind, c.owner, m.user_id, m.display_name, m.course_id,
      m.shares_map and (m.course_id is not null or c.kind = 'crew') as shares_map,
      c.kind = 'crew' or m.course_id is not null as counted
    from public.class_members me
    join public.classes c on c.id = me.class_id
    join public.class_members m on m.class_id = c.id and m.user_id <> me.user_id
    where me.user_id = auth.uid()
  ), since as (select greatest(coalesce(p_since, (extract(epoch from now()) * 1000)::bigint - 7 * 86400000), (extract(epoch from now()) * 1000)::bigint - 14 * 86400000) as t)
  select x.class_id, x.class_name, x.user_id, x.display_name,
    (select count(*) from public.notes n, since
      where x.counted and n.user_id = x.user_id and not n.deleted and (x.kind = 'crew' or n.data->>'courseId' = x.course_id) and n.updated_at > since.t
        and ((length(coalesce(n.data->>'plain', '')) >= 400 and jsonb_typeof(n.data->'pdf') is distinct from 'object')
             or (select count(*) from public.markers k where k.user_id = x.user_id and not k.deleted and k.data->>'noteId' = n.id) >= 3)),
    (select count(*) from public.markers k join public.notes n on n.id = k.data->>'noteId' and n.user_id = x.user_id, since
      where x.counted and k.user_id = x.user_id and not k.deleted and not n.deleted and (x.kind = 'crew' or n.data->>'courseId' = x.course_id)
        and (case when k.data->>'createdAt' ~ '^\d{1,16}$' then (k.data->>'createdAt')::bigint else 0 end) > since.t),
    (select count(*) from public.markers k join public.notes n on n.id = k.data->>'noteId' and n.user_id = x.user_id, since
      where x.counted and k.user_id = x.user_id and not k.deleted and not n.deleted and (x.kind = 'crew' or n.data->>'courseId' = x.course_id)
        and k.data->>'mastery' = '2' and k.updated_at > since.t),
    x.shares_map, x.kind, x.owner
  from mates x
  order by x.class_name, x.display_name
  limit 200;
$$;

-- Your classes and crews, and whether you share your map with each (a class needs a linked course first).
create or replace function public.set_map_sharing(p_class uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v boolean;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  update public.class_members m set shares_map = coalesce(p_on, false) where m.class_id = p_class and m.user_id = auth.uid() returning m.shares_map into v;
  if v is null then raise exception 'You''re not in that class.'; end if;
  return v;
end $$;

drop function if exists public.my_map_sharing();
create or replace function public.my_map_sharing()
returns table (class_id uuid, class_name text, linked boolean, shares_map boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, m.course_id is not null or c.kind = 'crew', m.shares_map
  from public.class_members m join public.classes c on c.id = m.class_id
  where m.user_id = auth.uid()
  order by c.kind = 'crew' desc, c.name
  limit 100;
$$;

create or replace function public.classmate_map(p_class uuid, p_user uuid)
returns table (marker_id text, note_id text, note_title text, marker_text text, marker_type text, placed_at bigint, linked_to jsonb)
language plpgsql stable security definer set search_path = public as $$
declare v_them public.class_members; v_crew boolean;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if not exists (select 1 from public.class_members m where m.class_id = p_class and m.user_id = auth.uid()) then
    raise exception 'You can only see maps in a class you''re in.';
  end if;
  select c.kind = 'crew' into v_crew from public.classes c where c.id = p_class;
  select * into v_them from public.class_members m where m.class_id = p_class and m.user_id = p_user and m.user_id <> auth.uid();
  if v_them.user_id is null or not v_them.shares_map or (v_them.course_id is null and not v_crew) then return; end if;
  return query
    select k.id, n.id, left(coalesce(n.data->>'title', ''), 80), left(coalesce(k.data->>'text', ''), 160),
      case when k.data->>'type' in ('note', 'question', 'explain', 'math', 'visual', 'link', 'reminder') then k.data->>'type' else 'note' end,
      case when k.data->>'createdAt' ~ '^\d{1,16}$' then (k.data->>'createdAt')::bigint else k.updated_at end,
      case when jsonb_typeof(k.data->'links') = 'array' then (select coalesce(jsonb_agg(l), '[]'::jsonb) from (select l from jsonb_array_elements_text(k.data->'links') l limit 12) z) else '[]'::jsonb end
    from public.markers k
    join public.notes n on n.id = k.data->>'noteId' and n.user_id = k.user_id
    where k.user_id = p_user and not k.deleted and not n.deleted and (v_crew or n.data->>'courseId' = v_them.course_id)
      and jsonb_typeof(k.data->'detachedAt') is distinct from 'number'
    order by 6 desc
    limit 60;
end $$;

-- Your crew's invite code: made the first time you ask, and named after you ("Maya's crew"), with you in it.
create or replace function public.crew_invite(p_display text)
returns table (id uuid, code text) language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_code text; v_name text := left(coalesce(nullif(trim(p_display), ''), 'Student'), 40);
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select c.id, c.code into v_id, v_code from public.classes c where c.owner = auth.uid() and c.kind = 'crew' order by c.created_at limit 1;
  if v_id is null then
    loop
      v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
      exit when not exists (select 1 from public.classes c where c.code = v_code);
    end loop;
    insert into public.classes (code, name, owner, kind, teacher_name) values (v_code, v_name || '''s crew', auth.uid(), 'crew', v_name) returning classes.id into v_id;
  else
    update public.classes c set name = v_name || '''s crew', teacher_name = v_name where c.id = v_id;
  end if;
  insert into public.class_members (class_id, user_id, display_name) values (v_id, auth.uid(), v_name)
    on conflict (class_id, user_id) do update set display_name = excluded.display_name;
  return query select v_id, v_code;
end $$;

-- Takes someone out of a crew: the owner can remove anyone else from theirs; anyone else can only leave. Removing
-- someone gives the crew a new code, so the link they joined with doesn't let them straight back in.
create or replace function public.crew_remove(p_class uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.classes; v_code text;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select * into v from public.classes c where c.id = p_class and c.kind = 'crew';
  if v.id is null then raise exception 'Crew not found.'; end if;
  if p_user = auth.uid() then
    if v.owner = auth.uid() then raise exception 'This is your own crew.'; end if;
  elsif v.owner <> auth.uid() then
    raise exception 'Only the person whose crew it is can remove someone.';
  end if;
  delete from public.class_members where class_id = p_class and user_id = p_user;
  if found and p_user <> auth.uid() then
    loop
      v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
      exit when not exists (select 1 from public.classes c where c.code = v_code);
    end loop;
    update public.classes set code = v_code where id = p_class;
  end if;
end $$;

-- The Classes screen lists classes, not crews.
create or replace function public.my_classes()
returns table (id uuid, name text, code text, kind text, teacher_name text, students bigint, course_id text, shares boolean, live_room text, live_title text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.code, c.kind, c.teacher_name,
         (select count(*) from public.class_members x where x.class_id = c.id), m.course_id, m.shares_notes, r.id, r.title
  from public.class_members m join public.classes c on c.id = m.class_id
  left join lateral (select lr.id, lr.title from public.live_rooms lr where lr.class_id = c.id and lr.created > now() - interval '12 hours' order by lr.created desc limit 1) r on true
  where m.user_id = auth.uid() and c.kind <> 'crew'
  order by c.name;
$$;

do $$ declare f text; begin
  foreach f in array array['class_mates(bigint)', 'set_map_sharing(uuid, boolean)', 'my_map_sharing()', 'classmate_map(uuid, uuid)', 'crew_invite(text)', 'crew_remove(uuid, uuid)', 'my_classes()'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ===== PDFs on every device (see supabase/migrations/20261224_pdf_files.sql) =====
--
-- A signed-in student's imported PDFs are kept in a private Storage bucket, `pdfs`, as <their id>/<file id>.pdf, so their
-- other devices can open them. Only that account can list, read, add or delete them: there is no policy for anyone else,
-- no public address, and classes, crews, parents and links have no way in. The app starts using it when sync_state says
-- `files`, which it does once this has run; until then nothing about PDFs changes.
--
-- Room (the free plan holds 1 GB): 20 MB a file (the bucket refuses more), 50 MB a student, and no new files once
-- everything stored passes 900 MB. A file refused for room stays on the student's device, as before.
--
-- Files are deleted by the app through the Storage API, never here: deleting their rows in SQL would leave the files behind.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdfs', 'pdfs', false, 20971520, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- What the signed-in account has stored, in bytes.
create or replace function public.pdf_used()
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
  from storage.objects o where o.bucket_id = 'pdfs' and split_part(o.name, '/', 1) = auth.uid()::text;
$$;
revoke all on function public.pdf_used() from public, anon;
grant execute on function public.pdf_used() to authenticated;

-- May the signed-in account add this file? Only in its own folder, only a PDF one of its notes shows (so a device that
-- was away while the account was deleted can't put files back), and only while there's room.
create or replace function public.pdf_may_add(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and p_name ~ '^[0-9a-f-]{36}/pdf_[0-9a-f]{32}\.pdf$'
    and split_part(p_name, '/', 1) = auth.uid()::text
    and exists (select 1 from public.notes n where n.user_id = auth.uid() and not n.deleted
                and n.data->'pdf'->>'fileId' = split_part(split_part(p_name, '/', 2), '.', 1))
    and public.pdf_used() < 52428800
    and (select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0) from storage.objects o) < 943718400;
$$;
revoke all on function public.pdf_may_add(text) from public, anon;
grant execute on function public.pdf_may_add(text) to authenticated;

-- A file's name comes from its contents, so it never changes: there is no update policy.
drop policy if exists "read own pdfs" on storage.objects;
create policy "read own pdfs" on storage.objects for select to authenticated
  using (bucket_id = 'pdfs' and split_part(name, '/', 1) = (select auth.uid())::text);
drop policy if exists "add own pdfs" on storage.objects;
create policy "add own pdfs" on storage.objects for insert to authenticated
  with check (bucket_id = 'pdfs' and public.pdf_may_add(name));
drop policy if exists "delete own pdfs" on storage.objects;
create policy "delete own pdfs" on storage.objects for delete to authenticated
  using (bucket_id = 'pdfs' and split_part(name, '/', 1) = (select auth.uid())::text);

-- The app already asks this on every sync. `files` tells it PDFs can be kept online, and how much room there is.
create or replace function public.sync_state()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('gen', coalesce((select gen from public.sync_generation where user_id = auth.uid()), 0))
    || case when auth.uid() is not null and exists (select 1 from storage.buckets where id = 'pdfs')
       then jsonb_build_object('files', jsonb_build_object('used', public.pdf_used(), 'each', 20971520, 'student', 52428800)) else '{}'::jsonb end;
$$;
revoke all on function public.sync_state() from public;
grant execute on function public.sync_state() to authenticated;
