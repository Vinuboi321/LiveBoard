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

-- What a parent sees of one student: counts and days only.
create or replace function public.parent_progress(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid; v_prof jsonb; v_subjects jsonb; v_stars jsonb;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select l.student into v_student from public.parent_links l where l.id = p_id and l.parent = auth.uid() and l.status = 'active';
  if v_student is null then raise exception 'This student isn''t sharing with you right now.'; end if;
  select p.data into v_prof from public.profiles p where p.user_id = v_student;
  with mk as (
    select case when (m.data->>'mastery') in ('0', '1', '2') then (m.data->>'mastery')::int else 0 end as mastery,
           (m.data->>'closedAt') is not null and m.data->>'closedAt' <> 'null' as closed,
           public.lb_count(m.data->'createdAt', 1e15) as at,
           c.id as cid, coalesce(left(c.data->>'name', 60), 'Other') as cname, coalesce(left(c.data->>'color', 24), '') as ccolor
    from public.markers m
    left join public.notes n on n.user_id = v_student and n.id = m.data->>'noteId' and not n.deleted
    left join public.courses c on c.user_id = v_student and c.id = n.data->>'courseId' and not c.deleted
    where m.user_id = v_student and not m.deleted and coalesce(m.data->>'deleted', 'false') <> 'true'
  ), subj as (
    select cid, cname, ccolor, count(*) filter (where mastery = 0 and not closed) as unsure, count(*) filter (where mastery = 1 and not closed) as getting,
           count(*) filter (where mastery = 2 or closed) as mastered, count(*) as total, row_number() over (order by count(*) desc, cname) - 1 as i
    from mk group by cid, cname, ccolor
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', s.cname, 'color', case when s.ccolor ~ '^#[0-9A-Fa-f]{3,8}$' then s.ccolor else '' end,
           'unsure', s.unsure, 'getting', s.getting, 'mastered', s.mastered, 'total', s.total) order by s.i), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('s', s2.i, 'm', case when mk.closed then 2 else mk.mastery end, 'at', mk.at) order by mk.at desc)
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
