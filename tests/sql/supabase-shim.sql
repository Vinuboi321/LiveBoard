-- Minimal stand-in for Supabase's auth schema, so supabase/schema.sql can be tested on plain Postgres.
-- like Supabase, pgcrypto lives in its own schema, so nothing in public can quietly rely on it
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
grant usage on schema public to authenticated, anon;
alter table auth.users add column if not exists email text;
-- Supabase's server-side role (the service_role key): skips row-level security
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
grant usage on schema public to service_role;
alter table auth.users add column if not exists created_at timestamptz default now();
-- Supabase Storage's two tables, as far as our policies use them. Files are rows here; the real API writes them the same way.
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner_id text, metadata jsonb, unique (bucket_id, name));
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
grant usage on schema storage to authenticated, anon, service_role;
grant all on storage.objects, storage.buckets to authenticated, anon, service_role;
