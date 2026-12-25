-- ===== PDFs on every device =====
-- Safe to run again. Not yet run on production.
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
