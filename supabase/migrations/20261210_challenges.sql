-- ===== Classmate challenges and the study crew =====
-- Two classmates play the same questions and compare scores: live, at the same moment, or one after the other ("beat
-- my score"). Either way each plays once. The challenger's questions come from their own markers and are stored with
-- the challenge, so both get exactly the same ones in the same order. A challenge is played as a Quiz Duel or as one of
-- the Pro review games (Tower Siege, Fleet Hunt, Marker Rush), each on their own board, higher score winning. Only the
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
  game text not null default 'quiz' check (game in ('quiz', 'siege', 'fleet', 'rush')),
  title text not null default '',
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 3 and 30),
  from_score int, from_right int, from_detail jsonb,
  to_score int, to_right int, to_detail jsonb,
  declined boolean not null default false,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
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
  if v_game not in ('quiz', 'siege', 'fleet', 'rush') then raise exception 'Pick a game: quiz, siege, fleet or rush.'; end if;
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
