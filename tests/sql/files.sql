-- PDFs kept online (supabase/migrations/20261224_pdf_files.sql). Its people are 61-63. Included from check.sql.
reset role;
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000061'), ('00000000-0000-0000-0000-000000000062'), ('00000000-0000-0000-0000-000000000063');
do $$ begin
  if (select public from storage.buckets where id = 'pdfs') then raise exception 'FAIL the bucket is private'; end if;
  if (select file_size_limit from storage.buckets where id = 'pdfs') <> 20971520 or (select allowed_mime_types from storage.buckets where id = 'pdfs') <> array['application/pdf'] then raise exception 'FAIL the bucket takes PDFs up to 20 MB'; end if;
end $$;
-- adds a file as whoever is signed in; true when the rules let it
create or replace function pg_temp.adds(p_name text, p_size bigint default 1000) returns boolean language plpgsql as $$
begin insert into storage.objects (bucket_id, name, metadata) values ('pdfs', p_name, jsonb_build_object('size', p_size)); return true;
exception when insufficient_privilege then return false; end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000061';
do $$ declare me text := '00000000-0000-0000-0000-000000000061/pdf_'; a text := repeat('a', 32); n int; begin
  if (public.sync_state()->'files'->>'each')::bigint <> 20971520 or public.sync_state()->>'gen' is null then raise exception 'FAIL sync_state says files are on, beside the generation'; end if;
  if pg_temp.adds(me || a || '.pdf') then raise exception 'FAIL a file no note shows was taken'; end if;
  perform public.push_rows('notes', jsonb_build_array(
    jsonb_build_object('id', 'fn1', 'base_rev', 0, 'data', jsonb_build_object('title', 'A', 'pdf', jsonb_build_object('fileId', 'pdf_' || a)), 'updated_at', 1, 'deleted', false),
    jsonb_build_object('id', 'fn2', 'base_rev', 0, 'data', jsonb_build_object('title', 'B', 'pdf', jsonb_build_object('fileId', 'pdf_' || repeat('b', 32))), 'updated_at', 1, 'deleted', false),
    jsonb_build_object('id', 'fn3', 'base_rev', 0, 'data', jsonb_build_object('title', 'C', 'pdf', jsonb_build_object('fileId', 'pdf_' || repeat('c', 32))), 'updated_at', 1, 'deleted', true)), 0);
  if not pg_temp.adds(me || a || '.pdf', 52000000) then raise exception 'FAIL your own note''s PDF is taken'; end if;
  if (public.sync_state()->'files'->>'used')::bigint <> 52000000 then raise exception 'FAIL what you have stored is counted'; end if;
  if pg_temp.adds(me || repeat('c', 32) || '.pdf') then raise exception 'FAIL a deleted note''s PDF was taken'; end if;
  if pg_temp.adds('00000000-0000-0000-0000-000000000062/pdf_' || a || '.pdf') then raise exception 'FAIL a file was put in someone else''s folder'; end if;
  if pg_temp.adds(me || a || '.pdf/../x') or pg_temp.adds('pdf_' || a || '.pdf') then raise exception 'FAIL only a PDF''s own name is taken'; end if;
  update storage.objects set metadata = '{}'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL a stored file could be changed'; end if;
  if not pg_temp.adds(me || repeat('b', 32) || '.pdf', 1000000) then raise exception 'FAIL there was still room'; end if;
end $$;
-- past 50 MB: no more
do $$ begin
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'fn4', 'base_rev', 0, 'data', jsonb_build_object('pdf', jsonb_build_object('fileId', 'pdf_' || repeat('d', 32))), 'updated_at', 1, 'deleted', false)), 0);
  if pg_temp.adds('00000000-0000-0000-0000-000000000061/pdf_' || repeat('d', 32) || '.pdf') then raise exception 'FAIL a student went over their room'; end if;
end $$;

-- a crewmate, with the same PDF in a note of their own, sees and deletes nothing of it
select set_config('lb.crewcode', (select code from public.crew_invite('Fay')), false);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000062';
select count(*) from public.join_class(current_setting('lb.crewcode'), 'Gus');
do $$ declare n int; begin
  if (select count(*) from storage.objects) <> 0 or public.pdf_used() <> 0 then raise exception 'FAIL someone in your crew saw your files'; end if;
  delete from storage.objects; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL someone else deleted your files'; end if;
end $$;
-- signed out: nothing at all
reset role; set role anon; set request.jwt.claim.sub = '';
do $$ begin
  if (select count(*) from storage.objects) <> 0 then raise exception 'FAIL files were seen signed out'; end if;
  if pg_temp.adds('00000000-0000-0000-0000-000000000061/pdf_' || repeat('a', 32) || '.pdf') then raise exception 'FAIL a file was added signed out'; end if;
end $$;

-- after the account's data is deleted, a device that was away can't put its files back; its owner can still delete them
reset role; set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000061';
do $$ declare n int; begin
  delete from storage.objects; get diagnostics n = row_count;
  if n <> 2 then raise exception 'FAIL you can delete your own files (%)', n; end if;
  perform public.delete_my_data();
  if pg_temp.adds('00000000-0000-0000-0000-000000000061/pdf_' || repeat('a', 32) || '.pdf') then raise exception 'FAIL a deleted account''s file came back'; end if;
end $$;

-- everyone's files together stop short of the free plan's 1 GB
reset role;
insert into storage.objects (bucket_id, name, metadata) values ('pdfs', 'filler', '{"size": 943718400}');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000063';
do $$ begin
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'fn9', 'base_rev', 0, 'data', jsonb_build_object('pdf', jsonb_build_object('fileId', 'pdf_' || repeat('a', 32))), 'updated_at', 1, 'deleted', false)), 0);
  if pg_temp.adds('00000000-0000-0000-0000-000000000063/pdf_' || repeat('a', 32) || '.pdf') then raise exception 'FAIL storage went past the shared limit'; end if;
end $$;
reset role;
delete from storage.objects where name = 'filler';
-- without the bucket, sync_state answers as it always has
begin;
delete from storage.buckets where id = 'pdfs';
set local role authenticated;
do $$ begin if public.sync_state() ? 'files' then raise exception 'FAIL files are off without the bucket'; end if; end $$;
rollback;
