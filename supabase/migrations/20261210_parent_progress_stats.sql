-- ===== Parents: struggle stats and the map (see supabase/migrations/20261210_parent_progress_stats.sql) =====
-- Replaces parent_progress (same arguments and grants) with per-subject stuck/behind/new/questions counts and, per
-- star, a note number, type and due flag, so the parent side can draw the same map a student sees.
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

