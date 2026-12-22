-- Classmate challenges and the study crew (supabase/migrations/20261210_challenges.sql). Plain SQL, so it also runs
-- outside psql. Included from check.sql; run as a superuser after the schema.
reset role;
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000f1'), ('00000000-0000-0000-0000-0000000000f2'), ('00000000-0000-0000-0000-0000000000f3');
set role authenticated;

-- f1 makes a study class; f2 joins it with their course fc1; f3 is in no class with them
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
select set_config('lb.cls', (select id::text from public.create_class('Study crew', 'Fran')), false);
select set_config('lb.code', (select code from public.classes where id = current_setting('lb.cls')::uuid), false);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
select count(*) from public.join_class(current_setting('lb.code'), 'Gus', 'fc1', false);
-- f2's week: one real page, one thin one and an imported PDF in fc1, a page in another course, markers on the thin one
do $$ declare t bigint := (extract(epoch from now()) * 1000)::bigint; begin
  perform public.push_rows('notes', jsonb_build_array(
    jsonb_build_object('id', 'fpage', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'fc1', 'plain', repeat('word ', 100)), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fthin', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'fc1', 'plain', 'short'), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fpdf', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'fc1', 'plain', repeat('word ', 100), 'pdf', jsonb_build_object('pages', 3)), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fother', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'other', 'plain', repeat('word ', 100)), 'updated_at', t, 'deleted', false)), 0);
  perform public.push_rows('markers', jsonb_build_array(
    jsonb_build_object('id', 'fm1', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fthin', 'createdAt', t, 'mastery', 2), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fm2', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fthin', 'createdAt', t, 'mastery', 0), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fm3', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fthin', 'createdAt', 'not a number', 'mastery', 1), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fm4', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fother', 'createdAt', t, 'mastery', 2), 'updated_at', t, 'deleted', false)), 0);
end $$;

-- f1 sees f2 as a classmate, with counts from fc1 only: two pages (one long, one with three markers), two markers this
-- week (one's date is unreadable), one mastered
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ declare r record; n int; begin
  select count(*) into n from public.class_mates();
  if n <> 1 then raise exception 'FAIL class_mates lists exactly the one classmate (got %)', n; end if;
  select * into r from public.class_mates();
  if r.display_name <> 'Gus' or r.class_name <> 'Study crew' then raise exception 'FAIL class_mates names the classmate and class (%)', r; end if;
  if r.pages <> 2 or r.markers <> 2 or r.mastered <> 1 then raise exception 'FAIL classmate counts come from the linked course only: pages %, markers %, mastered %', r.pages, r.markers, r.mastered; end if;
  select * into r from public.class_mates((extract(epoch from now()) * 1000)::bigint + 60000);
  if r.pages <> 0 or r.markers <> 0 or r.mastered <> 0 then raise exception 'FAIL counts start from the week''s start the app gives'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f3';
do $$ begin if (select count(*) from public.class_mates()) <> 0 then raise exception 'FAIL someone in no shared class sees no classmates'; end if; end $$;

-- marker maps: off until the classmate turns sharing on, then only their linked course's markers, only to the class,
-- and only the passage, kind, note title, time and links (never mastery or answers)
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
do $$ declare t bigint := (extract(epoch from now()) * 1000)::bigint; begin
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'fmapn', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'fc1', 'title', 'Cells', 'plain', 'x'), 'updated_at', t, 'deleted', false)), 0);
  perform public.push_rows('markers', jsonb_build_array(
    jsonb_build_object('id', 'fmap1', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fmapn', 'text', repeat('a', 300), 'type', 'question', 'createdAt', t + 5, 'mastery', 2, 'recallA', 'secret answer', 'links', jsonb_build_array('fmap2')), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fmap2', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fmapn', 'text', 'Mitochondria', 'type', 'nonsense', 'createdAt', t + 4), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'fmap3', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'fmapn', 'text', 'gone', 'createdAt', t + 3, 'detachedAt', t), 'updated_at', t, 'deleted', false)), 0);
end $$;
do $$ begin if (select shares_map from public.my_map_sharing()) then raise exception 'FAIL map sharing starts off'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ begin
  if (select shares_map from public.class_mates()) then raise exception 'FAIL class_mates says the map is shared before it is'; end if;
  if (select count(*) from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2')) <> 0 then raise exception 'FAIL a map was shown before its owner shared it'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
do $$ begin if not public.set_map_sharing(current_setting('lb.cls')::uuid, true) then raise exception 'FAIL turning map sharing on'; end if; end $$;
do $$ begin perform public.set_map_sharing(gen_random_uuid(), true);
  raise exception 'FAIL turned on sharing in a class you are not in'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ declare r record; n int; begin
  if not (select shares_map from public.class_mates()) then raise exception 'FAIL class_mates says the map is shared once it is'; end if;
  select count(*) into n from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2');
  if n <> 5 then raise exception 'FAIL the map holds the linked course''s markers that are still on their page (got %)', n; end if;
  select * into r from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2') limit 1;
  if r.marker_id <> 'fmap1' or length(r.marker_text) <> 160 or r.marker_type <> 'question' or r.note_title <> 'Cells' or r.linked_to <> '["fmap2"]'::jsonb then raise exception 'FAIL newest first, clipped, with its kind, title and links (%)', r; end if;
  if exists (select 1 from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2') x where x.marker_id = 'fmap2' and x.marker_type <> 'note') then raise exception 'FAIL an unknown kind shows as a plain note'; end if;
  if exists (select 1 from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2') x where x.marker_id in ('fm4', 'fmap3')) then raise exception 'FAIL another course''s marker or a detached one is on the map'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f3';
do $$ begin perform public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2');
  raise exception 'FAIL someone outside the class saw a map'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
do $$ begin perform public.set_map_sharing(current_setting('lb.cls')::uuid, false); end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ begin if (select count(*) from public.classmate_map(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2')) <> 0 then raise exception 'FAIL the map stays hidden once sharing is off again'; end if; end $$;

-- sending: only to a classmate, never yourself, only well-formed questions
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
select set_config('lb.qs', '[{"q":"Q1","a":"A","choices":["A","B","C","D"],"from":"Bio","extra":"dropped"},{"q":"Q2","a":"B","choices":["A","B"]},{"q":"Q3","a":"C","choices":["C","D","E"]}]', false);
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f3', false, 'x', current_setting('lb.qs')::jsonb);
  raise exception 'FAIL challenged someone outside the class'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f1', false, 'x', current_setting('lb.qs')::jsonb);
  raise exception 'FAIL challenged yourself'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, 'x', '[{"q":"Q","a":"Z","choices":["A","B"]},{"q":"Q","a":"A","choices":["A","B"]},{"q":"Q","a":"A","choices":["A","B"]}]');
  raise exception 'FAIL a question whose answer is not an option was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, 'x', '[{"q":"Q","a":"A","choices":["A","B"]}]');
  raise exception 'FAIL a one-question challenge was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select set_config('lb.ch', public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', true, 'Cells', current_setting('lb.qs')::jsonb)::text, false);
do $$ begin
  if (select questions->0 from public.challenges where id = current_setting('lb.ch')::uuid) <> '{"q":"Q1","a":"A","choices":["A","B","C","D"],"from":"Bio"}'::jsonb then
    raise exception 'FAIL only the question, answer, options and source are stored'; end if;
end $$;

-- only the two players can read it; nobody can write to the table directly
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f3';
do $$ begin if (select count(*) from public.challenges) <> 0 or (select count(*) from public.my_challenges()) <> 0 then raise exception 'FAIL an outsider read a challenge'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
do $$ declare r record; n int; begin
  select * into r from public.my_challenges();
  if r.them <> 'Fran' or r.mine or not r.live or r.title <> 'Cells' or jsonb_array_length(r.questions) <> 3 or r.my_score is not null then raise exception 'FAIL the one challenged sees it from their side (%)', r; end if;
  if (select count(*) from public.challenges) <> 1 then raise exception 'FAIL the one challenged can read the row (for Realtime)'; end if;
  begin
    update public.challenges set to_score = 400 where id = current_setting('lb.ch')::uuid;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL a player wrote a score straight into the table'; end if;
  exception when insufficient_privilege then null; end;
end $$;

-- each plays once, with a possible score; the result is there for both once both have played
do $$ begin perform public.challenge_finish(current_setting('lb.ch')::uuid, 9999, 3, null);
  raise exception 'FAIL an impossible score was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ declare r record; begin
  select * into r from public.challenge_finish(current_setting('lb.ch')::uuid, 410, 3, '[150,130,130]');
  if r.my_score <> 410 or r.their_score is not null then raise exception 'FAIL the first finish records the score (%)', r; end if;
end $$;
do $$ begin perform public.challenge_finish(current_setting('lb.ch')::uuid, 600, 3, null);
  raise exception 'FAIL played the same challenge twice'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ declare r record; begin
  select * into r from public.challenge_finish(current_setting('lb.ch')::uuid, 380, 2, '[160,0,220]');
  if r.my_score <> 380 or r.their_score <> 410 then raise exception 'FAIL the second finish returns both scores (%)', r; end if;
  select * into r from public.my_challenges() where id = current_setting('lb.ch')::uuid;
  if not r.mine or r.them <> 'Gus' or r.my_score <> 380 or r.their_score <> 410 or r.their_detail <> '[150,130,130]'::jsonb or r.finished_at is null then raise exception 'FAIL the challenger sees the finished result (%)', r; end if;
end $$;

-- a game challenge: up to 30 questions (a Quiz Duel stops at 15), and a score that fits the right answers
select set_config('lb.qs20', (select jsonb_agg(jsonb_build_object('q', 'Q' || i, 'a', 'A', 'choices', jsonb_build_array('A', 'B'))) from generate_series(1, 20) i)::text, false);
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, 'x', current_setting('lb.qs20')::jsonb);
  raise exception 'FAIL a 20-question Quiz Duel was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin perform public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, 'x', current_setting('lb.qs')::jsonb, 'chess');
  raise exception 'FAIL a challenge with an unknown game was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select set_config('lb.g', public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', true, 'Rush', current_setting('lb.qs20')::jsonb, 'rush')::text, false);
do $$ declare r record; begin
  select * into r from public.my_challenges() where id = current_setting('lb.g')::uuid;
  if r.game <> 'rush' or jsonb_array_length(r.questions) <> 20 then raise exception 'FAIL the game and its questions come back with the challenge (%)', r; end if;
  if (select game from public.my_challenges() where id = current_setting('lb.ch')::uuid) <> 'quiz' then raise exception 'FAIL a challenge sent without a game is a Quiz Duel'; end if;
end $$;
-- Summit and Pair Up are games you can challenge a classmate to, as well
do $$ declare v uuid; g text; begin
  foreach g in array array['summit', 'pairup'] loop
    v := public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, g, current_setting('lb.qs20')::jsonb, g);
    if (select game from public.my_challenges() where id = v) is distinct from g then raise exception 'FAIL a % challenge comes back as %', g, (select game from public.my_challenges() where id = v); end if;
  end loop;
end $$;
do $$ begin perform public.challenge_finish(current_setting('lb.g')::uuid, 9000, 3, null);
  raise exception 'FAIL a game score far above its right answers was accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ declare r record; begin
  select * into r from public.challenge_finish(current_setting('lb.g')::uuid, 4200, 9, (select jsonb_agg(i * 100) from generate_series(0, 30) i));
  if r.my_score <> 4200 then raise exception 'FAIL a game score above the Quiz Duel cap was refused (%)', r; end if;
  if (select from_detail from public.challenges where id = current_setting('lb.g')::uuid) is null then raise exception 'FAIL a game run''s score series (31 samples) was dropped'; end if;
end $$;

-- turning one down: only the one challenged, and then it can't be played
select set_config('lb.ch2', public.challenge_send(current_setting('lb.cls')::uuid, '00000000-0000-0000-0000-0000000000f2', false, 'Again', current_setting('lb.qs')::jsonb)::text, false);
do $$ begin perform public.challenge_decline(current_setting('lb.ch2')::uuid);
  raise exception 'FAIL the challenger declined their own challenge'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
select public.challenge_decline(current_setting('lb.ch2')::uuid);
do $$ begin perform public.challenge_finish(current_setting('lb.ch2')::uuid, 100, 1, null);
  raise exception 'FAIL played a challenge after turning it down'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;

-- deleting your online data takes your challenges with it
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
select public.delete_my_data();
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
do $$ begin if (select count(*) from public.my_challenges()) <> 0 then raise exception 'FAIL challenges outlived the challenger deleting their data'; end if; end $$;
reset role;
select 'CHALLENGE CHECKS PASS' as result;
