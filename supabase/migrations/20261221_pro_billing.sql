-- ===== LiveBoard Pro: paid Pro (Stripe) and referrals (see docs/pro-launch-plan.md) =====
-- Safe to run again. Not yet run on production.
--
-- pro_grants: each stretch of Pro an account has, from a Stripe subscription or a referral month. Written only by the
--   Stripe webhook (through pro_stripe_sync / pro_stripe_payment_failed, which only the service role may call) and by the
--   referral functions below. Each person reads only their own rows.
-- referral_codes: one code per account, made the first time they ask for their link.
-- referrals: who joined with whose link. A person can be referred once (by account, by email, by device). The month for
--   both people is given when the friend writes their first note (a trigger on notes), and the referrer's months are
--   capped by referral_cap(). Emails and device ids are kept only as hashes, and stay after an account is deleted, so
--   the same person can't be referred twice by deleting and remaking their account.

create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users on delete cascade,
  code text not null unique,
  email_hash text,
  device_hash text,
  created_at timestamptz not null default now()
);
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid references auth.users on delete set null,
  referee_id uuid unique references auth.users on delete set null,
  code text not null,
  email_hash text not null unique,
  device_hash text,
  status text not null default 'joined' check (status in ('joined', 'credited')),
  referrer_rewarded boolean not null default false,
  created_at timestamptz not null default now(),
  credited_at timestamptz
);
create unique index if not exists referrals_device on public.referrals (device_hash) where device_hash is not null;
create index if not exists referrals_referrer on public.referrals (referrer_id);
create table if not exists public.pro_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  source text not null check (source in ('stripe', 'referral')),
  reason text check (reason in ('referred', 'joined')), -- referral months: for referring a friend, or for joining with a link
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  status text not null default 'active',
  plan text check (plan in ('monthly', 'yearly')),
  cancel_at_period_end boolean not null default false,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  referral_id uuid references public.referrals on delete set null,
  event_at timestamptz, -- the newest Stripe event applied, so an older one arriving late can't undo it
  created_at timestamptz not null default now()
);
create index if not exists pro_grants_user on public.pro_grants (user_id, ends_at);

alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;
alter table public.pro_grants enable row level security;
drop policy if exists "read own" on public.referral_codes;
create policy "read own" on public.referral_codes for select using (user_id = auth.uid());
drop policy if exists "read own" on public.referrals;
create policy "read own" on public.referrals for select using (referrer_id = auth.uid() or referee_id = auth.uid());
drop policy if exists "read own" on public.pro_grants;
create policy "read own" on public.pro_grants for select using (user_id = auth.uid());
-- no insert, update or delete policies: nobody writes these directly. Reads only, and not the hashes or Stripe ids.
revoke all on public.referral_codes, public.referrals, public.pro_grants from anon, authenticated;
grant select (user_id, code, created_at) on public.referral_codes to authenticated;
grant select (id, referrer_id, referee_id, status, created_at, credited_at) on public.referrals to authenticated;
grant select (id, user_id, source, reason, starts_at, ends_at, status, plan, cancel_at_period_end, created_at) on public.pro_grants to authenticated;

-- The most free months one person can earn by referring friends. src/pro/plan.ts REFERRAL_CAP_MONTHS says the same.
create or replace function public.referral_cap() returns int language sql immutable as $$ select 3 $$;

-- One person's email, normalised (case, +tags, and Gmail's dots), then hashed.
create or replace function public.pro_email_hash(p_email text) returns text language plpgsql immutable as $$
declare e text := lower(btrim(coalesce(p_email, ''))); local text; dom text;
begin
  if position('@' in e) = 0 then return null; end if;
  local := split_part(e, '@', 1); dom := split_part(e, '@', 2);
  local := split_part(local, '+', 1);
  if dom in ('gmail.com', 'googlemail.com') then local := replace(local, '.', ''); dom := 'gmail.com'; end if;
  return encode(sha256(convert_to(local || '@' || dom, 'UTF8')), 'hex');
end $$;
create or replace function public.pro_device_hash(p_device text) returns text language sql immutable as $$
  select case when p_device ~ '^[A-Za-z0-9_-]{12,64}$' then encode(sha256(convert_to('lb-device:' || p_device, 'UTF8')), 'hex') end
$$;

-- What counts as "wrote their first note": a real note with some writing or ink, not a sample or the starter note.
create or replace function public.pro_counts_as_note(p_id text, p_data jsonb, p_deleted boolean) returns boolean language sql immutable as $$
  select not coalesce(p_deleted, false)
    and p_id not like 'demo-%'
    and coalesce(p_data->>'title', '') <> 'Start here: how markers work'
    and (length(regexp_replace(coalesce(p_data->>'plain', ''), '\s', '', 'g')) >= 20
         or (jsonb_typeof(p_data->'ink') = 'array' and jsonb_array_length(p_data->'ink') > 0))
$$;

-- A month of referral Pro, after any referral months this person already has (they stack).
create or replace function public.pro_add_referral_month(p_user uuid, p_referral uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s timestamptz;
begin
  select greatest(now(), coalesce(max(ends_at), now())) into s from public.pro_grants where user_id = p_user and source = 'referral';
  insert into public.pro_grants (user_id, source, reason, starts_at, ends_at, referral_id)
  values (p_user, 'referral', p_reason, s, s + interval '1 month', p_referral);
end $$;

-- The friend wrote their first note: a month each, the referrer's up to the cap. Runs once per referral.
create or replace function public.pro_credit_referral(p_referee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.referrals;
begin
  select * into r from public.referrals where referee_id = p_referee and status = 'joined' for update;
  if not found then return; end if;
  update public.referrals set status = 'credited', credited_at = now() where id = r.id;
  perform public.pro_add_referral_month(p_referee, r.id, 'joined');
  if r.referrer_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('referral:' || r.referrer_id::text, 0));
    if (select count(*) from public.pro_grants where user_id = r.referrer_id and reason = 'referred') < public.referral_cap() then
      perform public.pro_add_referral_month(r.referrer_id, r.id, 'referred');
      update public.referrals set referrer_rewarded = true where id = r.id;
    end if;
  end if;
end $$;

-- Never stands in the way of saving a note: if giving the months fails, the note is saved and the referral stays
-- 'joined', so the next note tries again.
create or replace function public.pro_note_written() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.pro_counts_as_note(new.id, new.data, new.deleted)
     and exists (select 1 from public.referrals where referee_id = new.user_id and status = 'joined') then
    begin
      perform public.pro_credit_referral(new.user_id);
    exception when others then
      raise warning 'referral month not given: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
drop trigger if exists pro_note_written on public.notes;
create trigger pro_note_written after insert or update of data, deleted on public.notes for each row execute function public.pro_note_written();

-- This account's referral code, made the first time it's asked for.
create or replace function public.my_referral_code(p_device text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); c text; em text;
begin
  if v is null then raise exception 'sign in required'; end if;
  select code into c from public.referral_codes where user_id = v;
  if c is not null then
    update public.referral_codes set device_hash = coalesce(device_hash, public.pro_device_hash(p_device)) where user_id = v;
    return c;
  end if;
  select email into em from auth.users where id = v;
  loop
    c := upper(substr(md5(random()::text || clock_timestamp()::text || v::text), 1, 8));
    begin
      insert into public.referral_codes (user_id, code, email_hash, device_hash) values (v, c, public.pro_email_hash(em), public.pro_device_hash(p_device));
      return c;
    exception when unique_violation then
      select code into c from public.referral_codes where user_id = v; -- made at the same moment on another device
      if c is not null then return c; end if;
    end;
  end loop;
end $$;

-- Someone signed in after arriving with a friend's link. Returns 'ok', or why it doesn't count:
-- unknown, self, already, device, old_account.
create or replace function public.claim_referral(p_code text, p_device text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v uuid := auth.uid(); rc public.referral_codes; em text; eh text; dh text := public.pro_device_hash(p_device); made timestamptz;
begin
  if v is null then raise exception 'sign in required'; end if;
  select * into rc from public.referral_codes where code = upper(btrim(coalesce(p_code, '')));
  if not found then return 'unknown'; end if;
  select email, created_at into em, made from auth.users where id = v;
  eh := public.pro_email_hash(em);
  if rc.user_id = v or (eh is not null and eh = rc.email_hash) or (dh is not null and dh = rc.device_hash) then return 'self'; end if;
  if eh is null then return 'unknown'; end if;
  if exists (select 1 from public.referrals where referee_id = v or email_hash = eh) then return 'already'; end if;
  if dh is not null and exists (select 1 from public.referrals where device_hash = dh) then return 'device'; end if;
  if made is not null and made < now() - interval '14 days' then return 'old_account'; end if; -- it's for new accounts
  begin
    insert into public.referrals (referrer_id, referee_id, code, email_hash, device_hash) values (rc.user_id, v, rc.code, eh, dh);
  exception when unique_violation then return 'already';
  end;
  -- notes they wrote before signing in (moved into the account) count as their first note
  if exists (select 1 from public.notes n where n.user_id = v and public.pro_counts_as_note(n.id, n.data, n.deleted)) then
    perform public.pro_credit_referral(v);
  end if;
  return 'ok';
end $$;

-- Everything the app shows about this account's Pro. Security invoker: row-level security decides what it can see.
create or replace function public.my_pro()
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'grants', coalesce((select jsonb_agg(jsonb_build_object('source', g.source, 'reason', g.reason, 'starts_at', g.starts_at, 'ends_at', g.ends_at,
                 'status', g.status, 'plan', g.plan, 'cancels', g.cancel_at_period_end) order by g.ends_at desc)
               from public.pro_grants g where g.user_id = auth.uid() and g.ends_at > now()), '[]'::jsonb),
    'code', (select code from public.referral_codes where user_id = auth.uid()),
    'joined', (select count(*) from public.referrals where referrer_id = auth.uid()),
    'credited', (select count(*) from public.referrals where referrer_id = auth.uid() and status = 'credited'),
    'months', (select count(*) from public.pro_grants where user_id = auth.uid() and reason = 'referred'),
    'cap', public.referral_cap(),
    'referred', exists (select 1 from public.referrals where referee_id = auth.uid())
  )
$$;

-- Stripe webhook (api/stripe-webhook.ts, service role only): the subscription as Stripe last described it.
-- Active, trialing and past-due keep Pro to the end of the paid period plus a day (renewals land a little late);
-- anything else ends it now. An event older than the last one applied is ignored.
create or replace function public.pro_stripe_sync(p_user uuid, p_subscription text, p_customer text, p_plan text, p_status text,
  p_period_end timestamptz, p_cancel_at_period_end boolean, p_event_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
declare g public.pro_grants; v_end timestamptz;
begin
  if p_subscription is null or p_subscription = '' then return 'no subscription'; end if;
  v_end := case when p_status in ('active', 'trialing', 'past_due') then coalesce(p_period_end, now()) + interval '1 day' else least(now(), coalesce(p_period_end, now())) end;
  select * into g from public.pro_grants where stripe_subscription_id = p_subscription for update;
  if found then
    if g.event_at is not null and p_event_at is not null and p_event_at < g.event_at then return 'stale'; end if;
    update public.pro_grants set ends_at = v_end, status = coalesce(p_status, status), plan = coalesce(p_plan, plan),
      cancel_at_period_end = coalesce(p_cancel_at_period_end, false), stripe_customer_id = coalesce(p_customer, stripe_customer_id),
      event_at = coalesce(p_event_at, event_at)
    where id = g.id;
    return 'updated';
  end if;
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then return 'no user'; end if;
  insert into public.pro_grants (user_id, source, ends_at, status, plan, cancel_at_period_end, stripe_customer_id, stripe_subscription_id, event_at)
  values (p_user, 'stripe', v_end, coalesce(p_status, 'active'), p_plan, coalesce(p_cancel_at_period_end, false), p_customer, p_subscription, p_event_at);
  return 'created';
end $$;
-- A renewal payment failed: Pro carries on to the end of the period while Stripe retries; the app asks for a new card.
create or replace function public.pro_stripe_payment_failed(p_subscription text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.pro_grants set status = 'past_due' where stripe_subscription_id = p_subscription and status in ('active', 'trialing');
  return case when found then 'past_due' else 'unchanged' end;
end $$;

revoke all on function public.pro_add_referral_month(uuid, uuid, text) from public;
revoke all on function public.pro_credit_referral(uuid) from public;
revoke all on function public.pro_note_written() from public;
revoke all on function public.pro_stripe_sync(uuid, text, text, text, text, timestamptz, boolean, timestamptz) from public;
revoke all on function public.pro_stripe_payment_failed(text) from public;
grant execute on function public.pro_stripe_sync(uuid, text, text, text, text, timestamptz, boolean, timestamptz) to service_role;
grant execute on function public.pro_stripe_payment_failed(text) to service_role;
revoke all on function public.my_referral_code(text) from public;
revoke all on function public.claim_referral(text, text) from public;
revoke all on function public.my_pro() from public;
grant execute on function public.my_referral_code(text) to authenticated;
grant execute on function public.claim_referral(text, text) to authenticated;
grant execute on function public.my_pro() to authenticated;
-- the service role reads grants to find a customer for checkout and the billing portal
grant select on public.pro_grants to service_role;
