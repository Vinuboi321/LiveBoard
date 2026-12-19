-- ===== Classmate challenges: Summit and Pair Up (also in supabase/schema.sql) =====
-- Two new Pro review games can be played against a classmate. The challenges table's game check and challenge_send
-- accept 'summit' and 'pairup' as well. Scores stay within challenge_finish's existing bound for games (a right answer
-- is worth at most 300 in either: a Summit step on Thin air is 150, a Pair Up match that clears the board 300).
-- Safe to run more than once.

alter table public.challenges drop constraint if exists challenges_game_check;
alter table public.challenges add constraint challenges_game_check check (game in ('quiz', 'siege', 'fleet', 'rush', 'summit', 'pairup'));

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

revoke all on function public.challenge_send(uuid, uuid, boolean, text, jsonb, text) from public;
grant execute on function public.challenge_send(uuid, uuid, boolean, text, jsonb, text) to authenticated;
