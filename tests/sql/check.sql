-- Behavioral checks for sync revisions, row isolation, AI limits and recall scoring. Run as a superuser after the schema.
grant select, insert, update on all tables in schema public to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- first write
select public.push_rows('notes', '[{"id":"n1","base_rev":0,"data":{"title":"A1"},"updated_at":1,"deleted":false}]', 0)->0->>'status' = 'ok' as first_write_ok \gset
\if :first_write_ok \else \echo 'FAIL first write' \quit \endif
-- write on top of the latest revision
select public.push_rows('notes', '[{"id":"n1","base_rev":1,"data":{"title":"A2"},"updated_at":2}]', 0)->0->>'rev' = '2' as second_ok \gset
\if :second_ok \else \echo 'FAIL second write' \quit \endif
-- a stale device (still on rev 1) is refused and gets the server copy back
select (public.push_rows('notes', '[{"id":"n1","base_rev":1,"data":{"title":"STALE"},"updated_at":99}]', 0)->0) as r \gset
select (:'r'::jsonb->>'status') = 'conflict' and (:'r'::jsonb->'data'->>'title') = 'A2' as stale_refused \gset
\if :stale_refused \else \echo 'FAIL stale overwrite allowed' :r \quit \endif
select (select data->>'title' from public.notes where id = 'n1') = 'A2' as server_kept \gset
\if :server_kept \else \echo 'FAIL server lost data' \quit \endif
-- legacy rows (no base) only apply when newer
select public.push_rows('notes', '[{"id":"n1","base_rev":null,"data":{"title":"OLD"},"updated_at":1}]', 0)->0->>'status' = 'stale' as legacy_old \gset
\if :legacy_old \else \echo 'FAIL legacy older row applied' \quit \endif
-- direct writes that bypass revisions: insert works only for own rows
select (select count(*) from public.notes) = 1 as sees_own \gset
\if :sees_own \else \echo 'FAIL A row count' \quit \endif
-- bad ids are rejected
select public.push_rows('notes', '[{"id":"../x","data":{}}]', 0)->0->>'status' = 'invalid' as bad_id \gset
\if :bad_id \else \echo 'FAIL bad id accepted' \quit \endif

-- user B can't see or take over A's row
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select (select count(*) from public.notes) = 0 as b_isolated \gset
\if :b_isolated \else \echo 'FAIL B sees A rows' \quit \endif
select public.push_rows('notes', '[{"id":"n1","base_rev":0,"data":{"title":"HIJACK"},"updated_at":5}]', 0)->0->>'status' = 'invalid' as no_hijack \gset
\if :no_hijack \else \echo 'FAIL B overwrote A' \quit \endif
update public.notes set data = '{"title":"X"}' where id = 'n1';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
\echo '(expected) a direct write that skips push_rows is refused:'
\set ON_ERROR_STOP 0
update public.notes set data = '{"title":"DIRECT"}' where id = 'n1';
insert into public.notes (id, user_id, data, updated_at) values ('n9', auth.uid(), '{}', 1);
\set ON_ERROR_STOP 1
reset role;
select (select data->>'title' from public.notes where id = 'n1') = 'A2' as a_intact \gset
\if :a_intact \else \echo 'FAIL A row changed by B' \quit \endif

-- pull cursor: seq increases with each write
select (select seq from public.notes where id = 'n1') > 0 as has_seq \gset
\if :has_seq \else \echo 'FAIL seq missing' \quit \endif

-- AI limits: per-minute cap 2, daily cap 3, global cap 4
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select (public.begin_ai_request(3, 2, 4)->>'allowed')::boolean as a1 \gset
select (public.begin_ai_request(3, 2, 4)->>'allowed')::boolean as a2 \gset
select public.begin_ai_request(3, 2, 4)->>'reason' = 'minute' as a3_minute \gset
\if :a1 \else \echo 'FAIL first AI request refused' \quit \endif
\if :a3_minute \else \echo 'FAIL per-minute limit' \quit \endif
reset role;
update public.ai_minute set minute = minute - interval '5 minutes';
set role authenticated;
select (public.begin_ai_request(3, 2, 4)->>'allowed')::boolean as a4 \gset
select public.begin_ai_request(3, 2, 4)->>'reason' = 'daily' as a5_daily \gset
\if :a5_daily \else \echo 'FAIL daily limit' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select (public.begin_ai_request(3, 2, 4)->>'allowed')::boolean as b1 \gset
select public.begin_ai_request(3, 2, 4)->>'reason' = 'global' as b2_global \gset
\if :b2_global \else \echo 'FAIL global limit' \quit \endif
-- anonymous callers get nothing
\echo '(expected) signed-out AI request is refused:'
set request.jwt.claim.sub = '';
\set ON_ERROR_STOP 0
select public.begin_ai_request(3, 2, 4);
\set ON_ERROR_STOP 1

-- recall scoring: server decides points, once per marker per day
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select id as cls from public.create_class('BIO', 'Ana') \gset
select public.log_recall(:'cls', 'm1', true) = 10 as r1 \gset
select public.log_recall(:'cls', 'm1', true) = 0 as r2_once \gset
\if :r1 \else \echo 'FAIL recall points' \quit \endif
\if :r2_once \else \echo 'FAIL recall replay scored' \quit \endif
\echo '(expected) direct point insert is refused:'
\set ON_ERROR_STOP 0
insert into public.recall_events (class_id, points) values (:'cls', 20);
\set ON_ERROR_STOP 1
select (select points from public.class_leaderboard(:'cls') limit 1) = 10 as lb_ok \gset
\if :lb_ok \else \echo 'FAIL direct point insert counted' \quit \endif
-- feedback: signed in only, known questions only, trimmed, capped, removed with the account's data
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.send_feedback('{"used":"  Bio lectures  ","without":"very","nonsense":"dropped","best":""}', 'pilot');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select public.send_feedback('{"other":"keep me"}', null);
\set ON_ERROR_STOP 0
\echo '(expected) empty feedback, and feedback without signing in, are refused:'
select public.send_feedback('{"best":"   ","nonsense":"x"}', null);
set request.jwt.claim.sub = '';
select public.send_feedback('{"used":"x"}', null);
\set ON_ERROR_STOP 1
reset role;
select (select answers from public.feedback where user_id = '00000000-0000-0000-0000-00000000000a') = '{"used":"Bio lectures","without":"very"}'::jsonb as fb_clean \gset
\if :fb_clean \else \echo 'FAIL feedback keeps only known, non-empty, trimmed answers' \quit \endif
select count(*) = 2 as fb_two from public.feedback \gset
\if :fb_two \else \echo 'FAIL only real feedback is stored' \quit \endif
insert into public.feedback (user_id, answers) select '00000000-0000-0000-0000-00000000000b', '{"other":"x"}' from generate_series(1, 9);
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
\set ON_ERROR_STOP 0
\echo '(expected) ten a day is the limit:'
select public.send_feedback('{"other":"eleventh"}', null);
\set ON_ERROR_STOP 1
reset role;
select count(*) = 10 as fb_capped from public.feedback where user_id = '00000000-0000-0000-0000-00000000000b' \gset
\if :fb_capped \else \echo 'FAIL feedback is capped per day' \quit \endif
-- feedback with no account: a device id instead of a user, capped per device; no id, no feedback
set role anon;
set request.jwt.claim.sub = '';
select public.send_feedback('{"best":"the dial","usage":"notes 3, markers 9, days 4"}', 'pilot', 'dev_abcdefghijkl');
\set ON_ERROR_STOP 0
\echo '(expected) no device id, a malformed one, or only a usage line, is refused:'
select public.send_feedback('{"best":"x"}', 'pilot', null);
select public.send_feedback('{"best":"x"}', 'pilot', 'short');
select public.send_feedback('{"best":"x"}', 'pilot', 'has spaces in it!!');
select public.send_feedback('{"usage":"notes 1"}', 'pilot', 'dev_abcdefghijkl');
\set ON_ERROR_STOP 1
reset role;
select count(*) = 1 and bool_and(user_id is null and device = 'dev_abcdefghijkl' and answers = '{"best":"the dial","usage":"notes 3, markers 9, days 4"}'::jsonb) as fb_anon
  from public.feedback where device is not null \gset
\if :fb_anon \else \echo 'FAIL feedback without an account is kept under the device id only' \quit \endif
insert into public.feedback (device, answers) select 'dev_abcdefghijkl', '{"other":"x"}' from generate_series(1, 9);
set role anon;
\set ON_ERROR_STOP 0
\echo '(expected) ten a day per device:'
select public.send_feedback('{"other":"eleventh"}', null, 'dev_abcdefghijkl');
\set ON_ERROR_STOP 1
select public.send_feedback('{"other":"another phone"}', null, 'dev_zyxwvutsrqpo');
reset role;
select (select count(*) from public.feedback where device = 'dev_abcdefghijkl') = 10 and (select count(*) from public.feedback where device = 'dev_zyxwvutsrqpo') = 1 as fb_anon_cap \gset
\if :fb_anon_cap \else \echo 'FAIL feedback without an account is capped per device' \quit \endif
-- account deletion removes only the caller's data
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select public.push_rows('notes', '[{"id":"nb1","base_rev":0,"data":{"title":"B"},"updated_at":1}]', 0) is not null as b_wrote \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.delete_my_data() = 1 as gen_bumped \gset
\if :gen_bumped \else \echo 'FAIL generation not bumped' \quit \endif
reset role;
select (select count(*) from public.notes where user_id = '00000000-0000-0000-0000-00000000000a') = 0
   and (select count(*) from public.notes where user_id = '00000000-0000-0000-0000-00000000000b') = 1
   and (select count(*) from public.recall_events where user_id = '00000000-0000-0000-0000-00000000000a') = 0
   and (select count(*) from public.feedback where user_id = '00000000-0000-0000-0000-00000000000a') = 0
   and (select count(*) from public.feedback where user_id = '00000000-0000-0000-0000-00000000000b') = 10 as deleted_only_mine \gset
\if :deleted_only_mine \else \echo 'FAIL account deletion' \quit \endif
-- after deletion, a device still on generation 0 can't upload, and its profile write is refused
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.push_rows('notes', '[{"id":"old1","base_rev":0,"data":{"title":"resurrected"},"updated_at":9}]', 0)->0->>'status' = 'erased' as stale_gen_refused \gset
\if :stale_gen_refused \else \echo 'FAIL stale device re-uploaded deleted data' \quit \endif
select public.push_profile('{"points":5}', 0)->>'status' = 'erased' as profile_refused \gset
\if :profile_refused \else \echo 'FAIL stale profile write' \quit \endif
select (public.sync_state()->>'gen')::int = 1 as gen_visible \gset
-- deadlines in the profile merge per item: a second device that never saw the first one's deadline can't erase it,
-- the copy changed last wins, and a stale write of points or name still doesn't drop them
select public.push_profile('{"points":1,"deadlines":[{"id":"d1","title":"Essay","date":"2027-01-10","updatedAt":100}]}', 1)->>'status' = 'ok' as dl_a \gset
select public.push_profile('{"points":2,"deadlines":[{"id":"d2","title":"Rent","date":"2027-01-01","updatedAt":200},{"id":"d1","title":"Essay (old copy)","date":"2027-01-10","updatedAt":50},{"id":"bad","date":"soon"}]}', 1)->>'status' = 'ok' as dl_b \gset
select public.push_profile('{"points":3}', 1)->>'status' = 'ok' as dl_c \gset
select (select data from public.profiles where user_id = '00000000-0000-0000-0000-00000000000a') as prof \gset
select jsonb_array_length(:'prof'::jsonb->'deadlines') = 2 and :'prof'::jsonb->'deadlines'->0->>'id' = 'd2' and :'prof'::jsonb->'deadlines'->1->>'title' = 'Essay' and (:'prof'::jsonb->>'points')::int = 3 as deadlines_merged \gset
\if :deadlines_merged \else \echo 'FAIL deadlines were replaced instead of merged' \quit \endif
select public.push_profile(jsonb_build_object('deadlines', jsonb_build_array(jsonb_build_object('id','d1','title','Essay','date','2027-01-10','updatedAt',(extract(epoch from now())*1000)::bigint,'deleted',true))), 1)->>'status' = 'ok' as dl_d \gset
select (select data->'deadlines'->1->>'deleted' from public.profiles where user_id = '00000000-0000-0000-0000-00000000000a') = 'true' as delete_kept \gset
\if :delete_kept \else \echo 'FAIL a deleted deadline did not stay deleted' \quit \endif
select public.push_rows('notes', '[{"id":"new1","base_rev":0,"data":{"title":"fresh"},"updated_at":9}]', 1)->0->>'status' = 'ok' as new_gen_ok \gset
\if :new_gen_ok \else \echo 'FAIL current generation refused' \quit \endif
reset role;
select (select count(*) from public.notes where user_id = '00000000-0000-0000-0000-00000000000a') = 1 as only_fresh \gset
\if :only_fresh \else \echo 'FAIL deleted note came back' \quit \endif
\echo '(expected) the old two-argument upload no longer exists:'
\set ON_ERROR_STOP 0
set role authenticated;
select public.push_rows('notes', '[]');
reset role;
\set ON_ERROR_STOP 1

-- Live classes: anonymous students with a room code, a host with the room secret.
reset role;
set role anon;
\set ON_ERROR_STOP 0
\echo '(expected) anonymous visitors cannot read room tables directly:'
select count(*) from public.live_rooms;
\echo '(expected) a deck with a slide missing its fields is refused:'
select public.room_create('Bad', '[{"title":"x"}]');
\set ON_ERROR_STOP 1
select public.room_create('Equilibrium', '[{"title":"One","kicker":"01","body":"b","detail":"d","visual":"none","notes":"secret notes"},{"title":"Two","kicker":"02","body":"b","detail":"d","visual":"none","notes":"more"}]') as made \gset
select :'made'::jsonb->>'id' as rid, :'made'::jsonb->>'secret' as rsecret \gset
select length(:'rid') = 8 as code_ok \gset
\if :code_ok \else \echo 'FAIL room code' \quit \endif
select (public.room_get(lower(:'rid'), null, 'stu1')->'slides'->0->>'notes') = '' as notes_hidden \gset
\if :notes_hidden \else \echo 'FAIL students see speaker notes' \quit \endif
select (public.room_get(:'rid', :'rsecret'::uuid)->'slides'->0->>'notes') = 'secret notes' as host_notes \gset
\if :host_notes \else \echo 'FAIL host cannot see notes' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot move the class or end it:'
select public.room_act(:'rid', 'control', '{"current":1}', null, 'stu1');
select public.room_act(:'rid', 'end', '{}', gen_random_uuid(), 'stu1');
\echo '(expected) a marker off the slides is refused:'
select public.room_act(:'rid', 'marker', '{"kind":"question","body":"why","slide":5,"x":50,"y":50}', null, 'stu1');
\echo '(expected) a screenshot without a region is refused:'
select public.room_act(:'rid', 'marker', '{"kind":"question","body":"why","slide":0,"x":50,"y":50,"screenshot":"data:image/jpeg;base64,AAAA"}', null, 'stu1');
\set ON_ERROR_STOP 1
select public.room_act(:'rid', 'marker', '{"kind":"question","body":"Why does it stop?","slide":0,"x":150,"y":40,"author":"Teacher","region":{"left":10,"top":10,"width":20,"height":20},"screenshot":"data:image/jpeg;base64,AAAA"}', null, 'stu1')->>'id' as m1 \gset
select public.room_act(:'rid', 'marker', '{"kind":"idea","body":"Mine too","slide":0,"x":20,"y":20,"author":"Ana"}', null, 'stu2')->>'id' as m2 \gset
select public.room_get(:'rid', null, 'stu1') as v1 \gset
select jsonb_array_length(:'v1'::jsonb->'markers') = 1 and :'v1'::jsonb->'markers'->0->>'author' = 'Student' and (:'v1'::jsonb->'markers'->0->>'x')::real = 98 as own_only \gset
\if :own_only \else \echo 'FAIL a student sees only their own markers, and cannot sign as Teacher' \quit \endif
select jsonb_array_length(public.room_get(:'rid', :'rsecret'::uuid)->'markers') = 2 as host_all \gset
\if :host_all \else \echo 'FAIL host sees every marker' \quit \endif
select jsonb_array_length(public.room_get(:'rid', :'rsecret'::uuid, null, true)->'markers') = 0 as projector_private \gset
\if :projector_private \else \echo 'FAIL projector shows student markers' \quit \endif
select public.room_screenshot(:'rid', :'m1'::uuid, null, 'stu2') is null and public.room_screenshot(:'rid', :'m1'::uuid, null, 'stu1') is not null as shot_private \gset
\if :shot_private \else \echo 'FAIL screenshots follow marker visibility' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot reply on someone else''s marker:'
select public.room_act(:'rid', 'reply', jsonb_build_object('id', :'m1', 'body', 'hi'), null, 'stu2');
\set ON_ERROR_STOP 1
select public.room_act(:'rid', 'reply', jsonb_build_object('id', :'m1', 'body', 'Rates are equal.'), :'rsecret'::uuid) is not null as replied \gset
select jsonb_array_length(public.room_get(:'rid', null, 'stu1')->'replies') = 1 and jsonb_array_length(public.room_get(:'rid', null, 'stu2')->'replies') = 0 as replies_ok \gset
\if :replies_ok \else \echo 'FAIL replies follow marker visibility' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot switch student markers back on, and cannot add one while they are paused:'
select public.room_act(:'rid', 'control', '{"studentMarkers":false}', null, 'stu1');
\set ON_ERROR_STOP 1
select public.room_act(:'rid', 'control', '{"studentMarkers":false}', :'rsecret'::uuid) is not null as paused \gset
select (public.room_get(:'rid')->>'studentMarkers')::int = 0 as paused_seen \gset
\if :paused_seen \else \echo 'FAIL students can see that markers are paused' \quit \endif
\set ON_ERROR_STOP 0
select public.room_act(:'rid', 'marker', '{"kind":"question","body":"while paused","slide":0,"x":50,"y":50}', null, 'stu1');
\set ON_ERROR_STOP 1
select not exists (select 1 from jsonb_array_elements(public.room_get(:'rid', :'rsecret'::uuid)->'markers') m where m->>'body' = 'while paused') as pause_held \gset
\if :pause_held \else \echo 'FAIL a paused room accepted a student marker' \quit \endif
select public.room_act(:'rid', 'marker', '{"kind":"idea","body":"teacher still can","slide":0,"x":50,"y":50}', :'rsecret'::uuid) is not null
   and public.room_act(:'rid', 'control', '{"studentMarkers":true}', :'rsecret'::uuid) is not null as resumed \gset
\set ON_ERROR_STOP 0
\echo '(expected) a slide object that links to another site is refused:'
select public.room_create('Bad', '[{"title":"One","kicker":"01","body":"b","detail":"d","visual":"none","notes":"","elements":[{"id":"a","kind":"image","src":"https://tracker.example/pixel.png"}]}]');
\set ON_ERROR_STOP 1
select public.room_act(:'rid', 'control', '{"current":9,"duration":60}', :'rsecret'::uuid) is not null as moved \gset
select (public.room_get(:'rid')->>'current')::int = 1 and (public.room_get(:'rid')->>'until')::bigint > 0 as control_ok \gset
\if :control_ok \else \echo 'FAIL host control (slide clamped, question time set)' \quit \endif
select public.room_act(:'rid', 'end', '{}', :'rsecret'::uuid) is not null as ended \gset
reset role;
select not exists (select 1 from public.live_rooms where id = :'rid') and not exists (select 1 from public.live_markers where room = :'rid') as gone \gset
\if :gone \else \echo 'FAIL ending a class deletes its slides and markers' \quit \endif
insert into public.live_rooms (id, secret, title, slides, created) values ('OLDROOM1', gen_random_uuid(), 'old', '[]', now() - interval '13 hours');
set role anon;
select public.room_create('New', '[{"title":"One","kicker":"01","body":"b","detail":"d","visual":"none","notes":""}]') is not null as made2 \gset
reset role;
select not exists (select 1 from public.live_rooms where id = 'OLDROOM1') as expired \gset
\if :expired \else \echo 'FAIL rooms older than 12 hours are cleared' \quit \endif


-- Teacher classes: a teacher (c) makes a class; student a joins and shares one course; student b joins a different way
reset role;
insert into auth.users values ('00000000-0000-0000-0000-00000000000c') on conflict do nothing;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select id as tcls, code as tcode from public.teacher_create_class('AP Chemistry', 'Ms Rivera') \gset
select count(*) = 1 and bool_and(students = 0) as t_listed from public.teacher_classes() \gset
\if :t_listed \else \echo 'FAIL teacher sees their new class' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a teacher cannot join their own class as a student:'
select * from public.join_class(:'tcode', 'Ms Rivera', 'x', true);
\set ON_ERROR_STOP 1
-- student a: their notes in course c1 (shared) and c2 (private)
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.push_rows('notes', '[{"id":"tn1","base_rev":0,"data":{"title":"Equilibrium notes","courseId":"c1","plain":"Le Chatelier shifts","kind":"lecture"},"updated_at":10},{"id":"tn2","base_rev":0,"data":{"title":"Diary","courseId":"c2","plain":"private thoughts"},"updated_at":11}]', 1) is not null as a_notes \gset
select public.push_rows('markers', '[{"id":"tm1","base_rev":0,"data":{"noteId":"tn1","type":"ask","text":"why does it shift","mastery":2,"due":1},"updated_at":12},{"id":"tm2","base_rev":0,"data":{"noteId":"tn2","type":"ask","text":"secret"},"updated_at":13}]', 1) is not null as a_marks \gset
select name = 'AP Chemistry' and kind = 'teacher' and teacher_name = 'Ms Rivera' as previewed from public.class_preview(lower(:'tcode')) \gset
\if :previewed \else \echo 'FAIL a student can see what a code is before joining' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) joining a teacher class without agreeing to share is refused:'
select * from public.join_class(:'tcode', 'Ana', 'c1', false);
\set ON_ERROR_STOP 1
select kind = 'teacher' as a_joined from public.join_class(:'tcode', 'Ana', 'c1', true) \gset
select count(*) = 1 and bool_and(teacher_name = 'Ms Rivera' and shares and course_id = 'c1') as a_sees from public.my_classes() where kind = 'teacher' \gset
\if :a_sees \else \echo 'FAIL the student sees the class they joined' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot read the roster or anyone''s work:'
select * from public.teacher_roster(:'tcls');
select public.teacher_student_work(:'tcls', '00000000-0000-0000-0000-00000000000a');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select kind = 'teacher' as b_joined from public.join_class(:'tcode', 'Ben', 'zz', true) \gset
-- the teacher's view
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select notes = 1 and markers = 1 and mastered = 1 and shares as roster_ok from public.teacher_roster(:'tcls') where display_name = 'Ana' \gset
\if :roster_ok \else \echo 'FAIL the roster counts only the linked course' \quit \endif
select public.teacher_student_work(:'tcls', '00000000-0000-0000-0000-00000000000a') as work \gset
select jsonb_array_length(:'work'::jsonb->'notes') = 1 and :'work'::jsonb->'notes'->0->>'title' = 'Equilibrium notes' and jsonb_array_length(:'work'::jsonb->'markers') = 1
   and position('private' in :'work') = 0 and position('secret' in :'work') = 0 as work_ok \gset
\if :work_ok \else \echo 'FAIL the teacher sees only the shared course, nothing else' \quit \endif
-- a live lesson tied to the class shows up for its students, and only theirs
select public.room_create('Equilibrium', '[{"title":"One","kicker":"01","body":"b","detail":"d","visual":"none","notes":""}]') as tmade \gset
select :'tmade'::jsonb->>'id' as troom, :'tmade'::jsonb->>'secret' as tsecret \gset
\set ON_ERROR_STOP 0
\echo '(expected) the room can only be tied to the host''s own class:'
select public.room_for_class(:'troom', gen_random_uuid(), :'tcls');
\set ON_ERROR_STOP 1
select public.room_for_class(:'troom', :'tsecret'::uuid, :'tcls') is null as tied \gset
select live_room = :'troom' as t_live from public.teacher_classes() \gset
\if :t_live \else \echo 'FAIL the teacher sees the class is live' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select live_room = :'troom' and live_title = 'Equilibrium' as a_live from public.my_classes() where kind = 'teacher' \gset
\if :a_live \else \echo 'FAIL a student in the class is told it is live' \quit \endif
select count(*) = 1 and bool_and(room = :'troom' and title = 'Equilibrium') as a_ping from public.class_pings \gset
\if :a_ping \else \echo 'FAIL telling the class pings its students (the row Realtime pushes)' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot make or change a ping themselves:'
insert into public.class_pings (class_id, room, title) values (:'tcls', :'troom', 'fake');
update public.class_pings set title = 'fake';
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select count(*) = 0 as c_no_ping from public.class_pings \gset
\if :c_no_ping \else \echo 'FAIL only members of the class can read its ping' \quit \endif
select public.room_for_class(:'troom', :'tsecret'::uuid, null) is null as untied \gset
select count(*) = 0 as unpinged from public.class_pings where room = :'troom' \gset
reset role;
select count(*) = 0 as unpinged2 from public.class_pings where room = :'troom' \gset
set role authenticated;
\if :unpinged2 \else \echo 'FAIL untelling the class takes the ping back' \quit \endif
select public.room_for_class(:'troom', :'tsecret'::uuid, :'tcls') is null as retied \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
-- pop quizzes: a teacher releases one, only the class's students see it, each sends one self-graded result
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select public.teacher_release_quiz(:'tcls', 'Equilibrium check', '[{"q":"What shifts equilibrium?","a":"Le Chatelier: changes in concentration, pressure, temperature"},{"q":"What is K?","a":"The equilibrium constant"},{"q":"  ","a":"blank questions are dropped"}]', true, now() + interval '1 day') as qid \gset
select questions = 2 and required and done = 0 and students = 2 as q_listed from public.teacher_quizzes(:'tcls') \gset
\if :q_listed \else \echo 'FAIL the teacher sees the released quiz with its question count and class size' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
\set ON_ERROR_STOP 0
\echo '(expected) only the teacher of the class can release a quiz to it:'
select public.teacher_release_quiz(:'tcls', 'Fake', '[{"q":"x","a":"y"}]');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select count(*) = 1 and bool_and(jsonb_array_length(questions) = 2 and required and not done and teacher_name = 'Ms Rivera') as a_quiz from public.my_quizzes() \gset
\if :a_quiz \else \echo 'FAIL a student in the class gets the quiz' \quit \endif
select count(*) = 1 as a_sees_row from public.class_quizzes \gset
\if :a_sees_row \else \echo 'FAIL a member can read the quiz row Realtime pushes' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a result must answer every question, and can only be sent through submit_quiz:'
select public.submit_quiz(:'qid', '[{"got":true}]');
insert into public.quiz_results (quiz_id, user_id, answers, score, total) values (:'qid', '00000000-0000-0000-0000-00000000000a', '[]', 99, 2);
\set ON_ERROR_STOP 1
select (public.submit_quiz(:'qid', '[{"got":true,"said":"temperature and concentration"},{"got":false,"said":"no idea"}]'))->>'score' = '1' as scored \gset
\if :scored \else \echo 'FAIL a submitted quiz is scored from the student''s own marks' \quit \endif
select (public.submit_quiz(:'qid', '[{"got":true},{"got":true}]'))->>'score' = '1' as first_stands \gset
\if :first_stands \else \echo 'FAIL the first result sent stands; a retake does not overwrite it' \quit \endif
select bool_and(done and score = 1) as a_done from public.my_quizzes() \gset
\if :a_done \else \echo 'FAIL the student sees their quiz as done, with their score' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select count(*) = 0 as d_no_quiz from public.class_quizzes \gset
\if :d_no_quiz \else \echo 'FAIL someone outside the class cannot read its quizzes' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) someone outside the class cannot answer its quiz or read its results:'
select public.submit_quiz(:'qid', '[{"got":true},{"got":true}]');
select * from public.teacher_quiz_results(:'qid');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select done = 1 and avg_pct = 50 as q_counted from public.teacher_quizzes(:'tcls') \gset
\if :q_counted \else \echo 'FAIL the teacher sees how many finished and the average' \quit \endif
select count(*) = 2 and bool_or(display_name = 'Ana' and done and score = 1 and answers->1->>'said' = 'no idea') and bool_or(display_name = 'Ben' and not done) as q_results from public.teacher_quiz_results(:'qid') \gset
\if :q_results \else \echo 'FAIL the teacher sees each student: who finished, their score and what they said' \quit \endif
select public.teacher_close_quiz(:'qid') is null as q_closed \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select count(*) = 0 as b_closed from public.my_quizzes() \gset
\if :b_closed \else \echo 'FAIL a closed quiz no longer reaches students who have not taken it' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a closed quiz takes no more answers:'
select public.submit_quiz(:'qid', '[{"got":true},{"got":true}]');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
-- question kinds: multiple choice and true/false are marked by the server from what was picked, pictures are checked
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select public.teacher_release_quiz(:'tcls', 'Kinds', '[{"type":"choice","q":"Which raises K for an exothermic reaction?","options":["Heating","Cooling"," ",""],"correct":1,"a":"Cooling shifts it toward products"},{"type":"tf","q":"A catalyst changes K","correct":1},{"type":"short","q":"Name Le Chatelier","a":"Henry"},{"type":"short","q":"","img":"data:image/png;base64,iVBORw0KGgo="}]', false, null, true) as qid2 \gset
select bool_and(shuffle) and bool_or(title = 'Kinds' and questions = 4) as kinds_listed from public.teacher_quizzes(:'tcls') where title = 'Kinds' \gset
\if :kinds_listed \else \echo 'FAIL a quiz keeps its kinds of question, a picture-only question, and shuffling' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a choice needs 2 or more options and a right one; a picture must be a small image:'
select public.teacher_release_quiz(:'tcls', 'Bad', '[{"type":"choice","q":"x","options":["only one"],"correct":0}]');
select public.teacher_release_quiz(:'tcls', 'Bad', '[{"type":"choice","q":"x","options":["a","b"],"correct":5}]');
select public.teacher_release_quiz(:'tcls', 'Bad', '[{"type":"tf","q":"x"}]');
select public.teacher_release_quiz(:'tcls', 'Bad', '[{"q":"x","img":"javascript:alert(1)"}]');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select bool_and(shuffle and jsonb_array_length(questions->0->'options') = 2 and questions->1->'options' = '["True","False"]'::jsonb and questions->3 ? 'img') as b_kinds from public.my_quizzes() where id = :'qid2' \gset
\if :b_kinds \else \echo 'FAIL the student gets the cleaned options, True/False, the picture and the shuffle setting' \quit \endif
-- claiming "got it" on wrong picks doesn't count; a short answer is the student's own mark
select (public.submit_quiz(:'qid2', '[{"got":true,"pick":0},{"got":false,"pick":1},{"got":true,"said":"Henri"},{"got":false}]'))->>'score' = '2' as server_marked \gset
\if :server_marked \else \echo 'FAIL multiple choice and true/false are marked by the server from the pick' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select bool_or(display_name = 'Ben' and score = 2 and (answers->0->>'pick')::int = 0 and not (answers->0->>'got')::boolean) as picks_kept from public.teacher_quiz_results(:'qid2') \gset
\if :picks_kept \else \echo 'FAIL the teacher sees what each student picked' \quit \endif
select public.teacher_close_quiz(:'qid2', true) is null as kinds_deleted \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
-- leaving ends the sharing at once
select public.leave_class(:'tcls') is null as left_class \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
\set ON_ERROR_STOP 0
\echo '(expected) after leaving, the student''s work is no longer readable:'
select public.teacher_student_work(:'tcls', '00000000-0000-0000-0000-00000000000a');
\set ON_ERROR_STOP 1
select count(*) = 1 as one_left from public.teacher_roster(:'tcls') \gset
\if :one_left \else \echo 'FAIL leaving removes the student from the roster' \quit \endif
reset role;
select count(*) = 1 as still_ping from public.class_pings where class_id = :'tcls' \gset
\if :still_ping \else \echo 'FAIL the ping stays while the lesson runs' \quit \endif
set role authenticated;
select public.teacher_delete_class(:'tcls') is null as deleted_cls \gset
reset role;
select count(*) = 0 as ping_gone from public.class_pings where class_id = :'tcls' \gset
\if :ping_gone \else \echo 'FAIL deleting the class takes its ping' \quit \endif
set role authenticated;
select count(*) = 0 as gone_cls from public.teacher_classes() \gset
\if :gone_cls \else \echo 'FAIL a teacher can delete their class' \quit \endif
reset role;

-- live-lesson quiz questions (room_quiz)
set role anon;
select public.room_create('Quizzes', '[{"title":"One","kicker":"01","body":"b","detail":"d","visual":"none","notes":""},{"title":"Two","kicker":"02","body":"b","detail":"d","visual":"none","notes":""}]') as qmade \gset
select :'qmade'::jsonb->>'id' as qrid, :'qmade'::jsonb->>'secret' as qsecret \gset
select gen_random_uuid() as rq1, gen_random_uuid() as rq2 \gset
select public.room_act(:'qrid', 'marker', '{"kind":"question","body":"why","slide":1,"x":50,"y":50}', null, 'stu1') is not null as qmark \gset
\set ON_ERROR_STOP 0
\echo '(expected) a student cannot share a question, a bad id or picture is refused, and nobody can answer an unshared question:'
select public.room_quiz(:'qrid', 'quizShare', jsonb_build_object('id', :'rq1', 'slide', 0, 'prompt', 'Why?', 'image', ''), null, 'stu1');
select public.room_quiz(:'qrid', 'quizShare', jsonb_build_object('id', 'not-a-uuid', 'slide', 0, 'prompt', 'Why?', 'image', ''), :'qsecret'::uuid, null);
select public.room_quiz(:'qrid', 'quizShare', jsonb_build_object('id', :'rq1', 'slide', 0, 'prompt', 'Why?', 'image', 'data:image/svg+xml;base64,AAAA'), :'qsecret'::uuid, null);
select public.room_quiz(:'qrid', 'quizShare', jsonb_build_object('id', :'rq1', 'slide', 9, 'prompt', 'Why?', 'image', ''), :'qsecret'::uuid, null);
select public.room_quiz(:'qrid', 'quizAnswer', jsonb_build_object('id', :'rq1', 'answer', 'Because'), null, 'stu1');
\set ON_ERROR_STOP 1
reset role;
select count(*) = 0 as no_student_quiz from public.room_quizzes where room = :'qrid' \gset
set role anon;
\if :no_student_quiz \else \echo 'FAIL only the host can share a question' \quit \endif
select public.room_quiz(lower(:'qrid'), 'quizShare', jsonb_build_object('id', :'rq1', 'slide', 0, 'prompt', ' Why does equilibrium shift? ', 'image', 'data:image/jpeg;base64,AAAA'), :'qsecret'::uuid, null) ? 'ok' as shared \gset
\if :shared \else \echo 'FAIL the host shares a question (room code in any case)' \quit \endif
select public.room_quiz(:'qrid', 'quizAnswer', jsonb_build_object('id', :'rq1', 'answer', 'Le Chatelier', 'name', 'Ana'), null, 'stu1') ? 'ok' as answered1 \gset
select public.room_quiz(:'qrid', 'quizAnswer', jsonb_build_object('id', :'rq1', 'answer', 'Changed my mind', 'name', 'Ana'), null, 'stu1') ? 'ok' as answered_again \gset
\if :answered1 \else \echo 'FAIL a student answers a shared question' \quit \endif
reset role;
select (select count(*) from public.room_quiz_answers where room = :'qrid') = 1 and (select answer from public.room_quiz_answers where room = :'qrid') = 'Le Chatelier' as first_stands \gset
set role anon;
\if :first_stands \else \echo 'FAIL each student answers once; the first answer stands' \quit \endif
select public.room_quiz(:'qrid', 'quizList', '{}', null, 'stu1') as stu_list \gset
select (:'stu_list'::jsonb->0->>'answered')::boolean and not (:'stu_list'::jsonb->0 ? 'answers') and :'stu_list'::jsonb->0->>'prompt' = 'Why does equilibrium shift?' as stu_view \gset
\if :stu_view \else \echo 'FAIL a student sees the question and that they answered, never the class answers' \quit \endif
select not (public.room_quiz(:'qrid', 'quizList', '{}', null, 'stu2')->0->>'answered')::boolean as other_unanswered \gset
\if :other_unanswered \else \echo 'FAIL answered is per student' \quit \endif
select public.room_quiz(:'qrid', 'quizList', '{}', :'qsecret'::uuid, null)->0->'answers'->0->>'name' = 'Ana' as host_sees \gset
\if :host_sees \else \echo 'FAIL the host reads the answers' \quit \endif
select (public.room_quiz(:'qrid', 'quizList', '{}', null, 'stu1')->0 ? 'image') and not (public.room_quiz(:'qrid', 'quizList', jsonb_build_object('have', jsonb_build_array(:'rq1')), null, 'stu1')->0 ? 'image') as have_skips \gset
\if :have_skips \else \echo 'FAIL quizList leaves out pictures the caller already has' \quit \endif
-- completing a question inserts a slide after its source and moves what came after
select public.room_quiz(:'qrid', 'quizComplete', jsonb_build_object('id', :'rq2', 'slide', 0, 'prompt', 'Draw it', 'image', '', 'orientation', 'vertical', 'credit', 'https://commons.wikimedia.org/wiki/File:Cell.jpg'), :'qsecret'::uuid, null) ? 'ok' as completed \gset
select public.room_get(:'qrid', :'qsecret'::uuid) as qroom \gset
select jsonb_array_length(:'qroom'::jsonb->'slides') = 3 and :'qroom'::jsonb->'slides'->1->>'questionId' = :'rq2' and :'qroom'::jsonb->'slides'->1->>'credit' like 'https://commons%' and :'qroom'::jsonb->'slides'->2->>'title' = 'Two' as inserted \gset
\if :inserted \else \echo 'FAIL completing a question inserts its slide after the source, with the picture credit' \quit \endif
reset role;
select (select slide from public.live_markers where room = :'qrid') = 2 as marker_moved \gset
set role anon;
\if :marker_moved \else \echo 'FAIL markers after the new slide move along with their slide' \quit \endif
select public.room_quiz(:'qrid', 'quizComplete', jsonb_build_object('id', :'rq2', 'slide', 0, 'prompt', 'Draw it', 'image', ''), :'qsecret'::uuid, null) ? 'ok' as again \gset
select jsonb_array_length(public.room_get(:'qrid', :'qsecret'::uuid)->'slides') = 3 as once_only \gset
\if :once_only \else \echo 'FAIL completing the same question twice adds one slide' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a picture credit must be a Wikimedia Commons file page:'
select public.room_quiz(:'qrid', 'quizComplete', jsonb_build_object('id', gen_random_uuid(), 'slide', 0, 'prompt', 'X', 'image', '', 'credit', 'javascript:alert(1)'), :'qsecret'::uuid, null);
\set ON_ERROR_STOP 1
reset role;
-- the answer cap holds against made-up participant ids
insert into public.room_quiz_answers(room, quiz, participant, name, answer) select :'qrid', :'rq1'::uuid, 'p' || g, 'S', 'a' from generate_series(1, 2999) g;
set role anon;
\set ON_ERROR_STOP 0
\echo '(expected) the room is at its answer limit:'
select public.room_quiz(:'qrid', 'quizAnswer', jsonb_build_object('id', :'rq1', 'answer', 'one more'), null, 'p-new');
\set ON_ERROR_STOP 1
reset role;
select count(*) = 3000 as capped from public.room_quiz_answers where room = :'qrid' \gset
\if :capped \else \echo 'FAIL a room caps its answers' \quit \endif

-- ===== parents: progress only, and only once the student allows it =====
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'kid@example.com'), ('00000000-0000-0000-0000-0000000000d1', 'mom@example.com'), ('00000000-0000-0000-0000-0000000000e1', 'other@example.com');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
select public.push_profile('{"displayName":"Sam","studyDays":["2026-12-01","bad"],"progress":{"2026-12-08":{"got":4,"again":1,"mins":25},"nope":{"got":1},"2026-12-07":{"got":"x","mins":99999}}}', 0)->>'status' = 'ok' as kid_prof \gset
\if :kid_prof \else \echo 'FAIL student profile' \quit \endif
select public.push_rows('courses', '[{"id":"pc1","base_rev":0,"data":{"name":"Biology","color":"#2fa36b"},"updated_at":1}]', 0) is not null as kc \gset
select public.push_rows('notes', '[{"id":"pn1","base_rev":0,"data":{"title":"Cells SECRETTITLE","courseId":"pc1"},"updated_at":1}]', 0) is not null as kn \gset
select public.push_rows('markers', '[{"id":"pm1","base_rev":0,"data":{"noteId":"pn1","text":"SECRETPASSAGE","recallQ":"SECRETQ","mastery":2,"createdAt":1700000000000},"updated_at":1},{"id":"pm2","base_rev":0,"data":{"noteId":"pn1","text":"x","mastery":0,"createdAt":1700000001000.5},"updated_at":1},{"id":"pm3","base_rev":0,"data":{"noteId":"nowhere","mastery":"weird"},"updated_at":1}]', 0) is not null as km \gset
select code as pcode from public.parent_invite() \gset
select length(:'pcode') = 8 as code_ok \gset
\if :code_ok \else \echo 'FAIL invite code' \quit \endif
\set ON_ERROR_STOP 0
\echo '(expected) a student can''t enter their own code:'
select public.parent_redeem(:'pcode', 'Me');
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select public.parent_redeem(lower(:'pcode'), 'Mom') = 'asked' as redeemed \gset
\if :redeemed \else \echo 'FAIL parent enters the code' \quit \endif
select id as plink from public.my_students() \gset
select (select status = 'asked' and name = '' from public.my_students()) as waiting \gset
\if :waiting \else \echo 'FAIL before the student allows it, the parent sees only that they are waiting' \quit \endif
select set_config('lb.link', :'plink', false) is not null as s1 \gset
do $$ begin perform public.parent_progress(current_setting('lb.link')::uuid); raise exception 'FAIL a parent saw progress before the student allowed it';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
select (select parent_email = 'mom@example.com' and parent_name = 'Mom' and status = 'asked' from public.my_parents() where id = :'plink') as kid_sees \gset
\if :kid_sees \else \echo 'FAIL the student sees who is asking, with their account email' \quit \endif
select public.parent_answer(:'plink', true) is null as allowed \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select public.parent_progress(:'plink') as prog \gset
select :'prog'::jsonb->>'name' = 'Sam' and (:'prog'::jsonb->'days'->'2026-12-08'->>'got')::int = 4 and (:'prog'::jsonb->'days'->'2026-12-07'->>'mins')::int = 1440
   and (:'prog'::jsonb->'days'->'2026-12-07'->>'got')::int = 0 and not (:'prog'::jsonb->'days' ? 'nope') and :'prog'::jsonb->'studyDays' = '["2026-12-01"]'::jsonb as prog_days \gset
\if :prog_days \else \echo 'FAIL progress days are counts only, cleaned and capped' :prog \quit \endif
select :'prog'::jsonb->'subjects' @> '[{"name":"Biology","color":"#2fa36b","mastered":1,"unsure":1,"total":2}]'::jsonb and jsonb_array_length(:'prog'::jsonb->'stars') = 3 as prog_subj \gset
\if :prog_subj \else \echo 'FAIL markers are counted per subject, and every marker is a star' :prog \quit \endif
select :'prog'::jsonb->'subjects'->0->>'stuck' = '1' and :'prog'::jsonb->'subjects'->0 ? 'behind' and :'prog'::jsonb->'subjects'->0 ? 'questions'
   and (select bool_and(jsonb_typeof(x->'n') = 'number' and x->>'t' is not null and jsonb_typeof(x->'d') = 'boolean') from jsonb_array_elements(:'prog'::jsonb->'stars') x) as prog_more \gset
\if :prog_more \else \echo 'FAIL a subject says what is stuck, and each star carries a note number, a type and whether it is due' :prog \quit \endif
select position('SECRET' in :'prog') = 0 and position('pn1' in :'prog') = 0 and position('pm1' in :'prog') = 0 as no_text \gset
\if :no_text \else \echo 'FAIL a parent sees no note titles, passages, questions or ids' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$ begin perform public.parent_progress(current_setting('lb.link')::uuid); raise exception 'FAIL someone else used the parent''s link';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select public.parent_request('KID@example.com', 'Stranger') = 'sent' and public.parent_request('nobody@example.com', 'Stranger') = 'sent' as same_answer \gset
\if :same_answer \else \echo 'FAIL asking by email answers the same whether or not the account exists' \quit \endif
select (select count(*) from public.parent_links) = 0 as closed \gset
\if :closed \else \echo 'FAIL the links table is closed to clients' \quit \endif
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
select id as elink from public.my_parents() where parent_name = 'Stranger' \gset
select public.parent_answer(:'elink', false) is null as declined \gset
select (select count(*) from public.my_parents()) = 1 as one_left \gset
\if :one_left \else \echo 'FAIL saying no removes the request' \quit \endif
select public.parent_unlink(:'plink') is null as unlinked \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin perform public.parent_progress(current_setting('lb.link')::uuid); raise exception 'FAIL a parent still saw progress after the student stopped sharing';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
select (select count(*) from public.my_students()) = 0 as gone \gset
\if :gone \else \echo 'FAIL stopping sharing ends it for the parent too' \quit \endif
reset role;

-- classmate challenges and the study crew
\ir challenges.sql
-- Pro grants and referrals
\ir billing.sql

-- study crews from an invite link
\ir crews.sql

-- PDFs kept online
\ir files.sql

\echo 'ALL SQL CHECKS PASS'
