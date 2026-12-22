-- Study crews (supabase/migrations/20261219_crews.sql). Plain SQL, so it also runs outside psql. Included from check.sql;
-- run as a superuser after the schema. Its people are 51-54, ids no other check uses (they all share one database).
reset role;
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000051'), ('00000000-0000-0000-0000-000000000052'), ('00000000-0000-0000-0000-000000000053'), ('00000000-0000-0000-0000-000000000054');
set role authenticated;

-- b1 asks for an invite: a crew named after them, with them in it. Asking again gives the same code (and a new name).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000051';
select set_config('lb.crew', (select id::text from public.crew_invite('Cleo')), false);
select set_config('lb.crewcode', (select code from public.crew_invite('Cleo M')), false);
do $$ begin
  if (select count(*) from public.my_map_sharing()) <> 1 then raise exception 'FAIL one crew, however often you ask for the link'; end if;
  if (select name from public.class_preview(current_setting('lb.crewcode'))) <> 'Cleo M''s crew' then raise exception 'FAIL the crew is named after its owner'; end if;
  if (select kind from public.class_preview(current_setting('lb.crewcode'))) <> 'crew' then raise exception 'FAIL the link says it is a crew'; end if;
  if (select count(*) from public.my_classes()) <> 0 then raise exception 'FAIL crews stay off the Classes screen'; end if;
end $$;

-- b2 opens the link and joins. Their week counts in every course, not just one linked course.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000052';
select count(*) from public.join_class(current_setting('lb.crewcode'), 'Dev');
do $$ declare t bigint := (extract(epoch from now()) * 1000)::bigint; begin
  perform public.push_rows('notes', jsonb_build_array(
    jsonb_build_object('id', 'cn1', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'ca', 'title', 'A', 'plain', repeat('word ', 100)), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'cn2', 'base_rev', 0, 'data', jsonb_build_object('courseId', 'cb', 'title', 'B', 'plain', repeat('word ', 100)), 'updated_at', t, 'deleted', false)), 0);
  perform public.push_rows('markers', jsonb_build_array(
    jsonb_build_object('id', 'cm1', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'cn1', 'text', 'one', 'createdAt', t), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'cm2', 'base_rev', 0, 'data', jsonb_build_object('noteId', 'cn2', 'text', 'two', 'createdAt', t, 'mastery', 2), 'updated_at', t, 'deleted', false)), 0);
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000051';
do $$ declare r record; begin
  select * into r from public.class_mates() x where x.user_id = '00000000-0000-0000-0000-000000000052';
  if r.pages <> 2 or r.markers <> 2 or r.mastered <> 1 then raise exception 'FAIL a crew counts every course (%)', r; end if;
  if r.class_kind <> 'crew' or r.class_owner <> '00000000-0000-0000-0000-000000000051' then raise exception 'FAIL class_mates says whose crew it is (%)', r; end if;
  if (select count(*) from public.classmate_map(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000052')) <> 0 then raise exception 'FAIL a crew map showed before it was shared'; end if;
end $$;

-- maps in a crew: nothing to link first, and then from every course
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000052';
do $$ begin
  if not (select linked from public.my_map_sharing() x where x.class_id = current_setting('lb.crew')::uuid) then raise exception 'FAIL a crew needs no linked course to share a map'; end if;
  perform public.set_map_sharing(current_setting('lb.crew')::uuid, true);
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000051';
do $$ begin
  if not (select shares_map from public.class_mates() x where x.user_id = '00000000-0000-0000-0000-000000000052') then raise exception 'FAIL class_mates says the crew map is shared'; end if;
  if (select count(*) from public.classmate_map(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000052')) <> 2 then raise exception 'FAIL a crew map holds markers from every course'; end if;
end $$;

-- only the owner removes people; anyone else can leave; the owner can't leave their own crew
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000053';
select count(*) from public.join_class(current_setting('lb.crewcode'), 'Eli');
do $$ begin perform public.crew_remove(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000052');
  raise exception 'FAIL someone removed another person from a crew that isn''t theirs'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select public.crew_remove(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000053');
do $$ begin if exists (select 1 from public.class_mates() x where x.class_id = current_setting('lb.crew')::uuid) then raise exception 'FAIL leaving a crew'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000051';
do $$ begin perform public.crew_remove(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000051');
  raise exception 'FAIL the owner left their own crew'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select public.crew_remove(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000052');
do $$ begin if exists (select 1 from public.class_mates() x where x.class_id = current_setting('lb.crew')::uuid) then raise exception 'FAIL removing someone from your crew'; end if; end $$;
-- the link they joined with no longer works, so removing them sticks; the owner's next link does
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000052';
do $$ begin perform public.join_class(current_setting('lb.crewcode'), 'Dev');
  raise exception 'FAIL someone removed from a crew rejoined with the old link'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000051';
do $$ begin if (select code from public.crew_invite('Cleo M')) = current_setting('lb.crewcode') then raise exception 'FAIL the crew kept its old code after removing someone'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000054';
do $$ begin perform public.crew_remove(current_setting('lb.crew')::uuid, '00000000-0000-0000-0000-000000000051');
  raise exception 'FAIL someone outside the crew removed its owner'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
reset role;
select 'CREW CHECKS PASS' as result;
