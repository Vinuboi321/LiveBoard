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
