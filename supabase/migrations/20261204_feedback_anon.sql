-- ===== Feedback without an account (see supabase/migrations/20261204_feedback_anon.sql) =====
-- The pilot can run with sign-in turned off, so feedback also comes from devices with no account. Those rows carry a
-- random id the device made for itself (no name, no email) instead of a user_id, and are capped per device and across
-- the whole app. Signed-in feedback is unchanged. A `usage` line (counts the app adds: notes, markers, days used) is
-- kept so anonymous answers can still be read against how much someone used LiveBoard.
alter table public.feedback alter column user_id drop not null;
alter table public.feedback add column if not exists device text;
create index if not exists feedback_device_day on public.feedback (device, created_at);
drop function if exists public.send_feedback(jsonb, text);
create or replace function public.send_feedback(p_answers jsonb, p_app text default null, p_device text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); v_dev text := nullif(trim(coalesce(p_device, '')), ''); v_clean jsonb := '{}'::jsonb; k text; v_val text;
begin
  if v is null and (v_dev is null or v_dev !~ '^[A-Za-z0-9_-]{12,64}$') then raise exception 'sign in required'; end if;
  if jsonb_typeof(p_answers) <> 'object' then raise exception 'Nothing to send.'; end if;
  foreach k in array array['used', 'best', 'annoyed', 'recall', 'recall_why', 'without', 'switch', 'other', 'usage'] loop
    v_val := left(trim(coalesce(p_answers->>k, '')), case when k in ('recall', 'without') then 20 when k = 'usage' then 300 else 1500 end);
    if length(v_val) > 0 then v_clean := v_clean || jsonb_build_object(k, v_val); end if;
  end loop;
  if (v_clean - 'usage') = '{}'::jsonb then raise exception 'Answer at least one question.'; end if;
  if v is not null then
    if (select count(*) from public.feedback f where f.user_id = v and f.created_at > now() - interval '1 day') >= 10 then
      raise exception 'Thanks, that''s plenty for today. Try again tomorrow.';
    end if;
  else
    if (select count(*) from public.feedback f where f.device = v_dev and f.created_at > now() - interval '1 day') >= 10 then
      raise exception 'Thanks, that''s plenty for today. Try again tomorrow.';
    end if;
    if (select count(*) from public.feedback f where f.user_id is null and f.created_at > now() - interval '1 day') >= 500 then
      raise exception 'Feedback is closed for today. Try again tomorrow.';
    end if;
  end if;
  insert into public.feedback (user_id, device, answers, app) values (v, case when v is null then v_dev end, v_clean, left(p_app, 40));
end $$;
revoke all on function public.send_feedback(jsonb, text, text) from public;
grant execute on function public.send_feedback(jsonb, text, text) to anon, authenticated;
