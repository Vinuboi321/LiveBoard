-- Pro grants and referrals (supabase/migrations/20261221_pro_billing.sql). Included from check.sql; run as a superuser
-- after the schema. check.sql has already granted insert and update on every table to `authenticated`, so the write
-- checks here show row-level security (not missing grants) is what stops people writing their own Pro.
reset role;
insert into auth.users (id, email, created_at) values
  ('00000000-0000-0000-0000-0000000000b1', 'Ref.One@gmail.com', now()),         -- the referrer
  ('00000000-0000-0000-0000-0000000000b2', 'friend1@school.edu', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'friend2@school.edu', now()),
  ('00000000-0000-0000-0000-0000000000b4', 'friend3@school.edu', now()),
  ('00000000-0000-0000-0000-0000000000b5', 'friend4@school.edu', now()),
  ('00000000-0000-0000-0000-0000000000b6', 'friend5@school.edu', now()),
  ('00000000-0000-0000-0000-0000000000b7', 'r.e.f.one+second@googlemail.com', now()), -- the referrer again, another address
  ('00000000-0000-0000-0000-0000000000b8', 'old@school.edu', now() - interval '40 days'),
  ('00000000-0000-0000-0000-0000000000b9', 'sameplace@school.edu', now()),
  ('00000000-0000-0000-0000-00000000bbe1', 'payer@school.edu', now());

do $$ begin
  if public.pro_email_hash('A.B+x@GoogleMail.com') <> public.pro_email_hash('ab@gmail.com') then raise exception 'FAIL gmail dots, +tags and googlemail are one address'; end if;
  if public.pro_email_hash('a.b@school.edu') = public.pro_email_hash('ab@school.edu') then raise exception 'FAIL dots only fold for gmail'; end if;
  if public.pro_device_hash('short') is not null then raise exception 'FAIL a malformed device id is ignored'; end if;
end $$;

set role authenticated;
-- the referrer's code: made once, the same after
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select set_config('lb.code', public.my_referral_code('d_referrer00001'), false);
do $$ begin
  if current_setting('lb.code') !~ '^[0-9A-F]{8}$' then raise exception 'FAIL referral code shape: %', current_setting('lb.code'); end if;
  if public.my_referral_code('d_other0000001') <> current_setting('lb.code') then raise exception 'FAIL the code changed on a second ask'; end if;
  if public.claim_referral(current_setting('lb.code'), 'd_referrer00001') <> 'self' then raise exception 'FAIL self-referral counted'; end if;
end $$;

-- the same person on another address, or on the referrer's device, is self-referral
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
do $$ begin if public.claim_referral(current_setting('lb.code'), 'd_elsewhere0001') <> 'self' then raise exception 'FAIL the same gmail with dots and +tag counted as a friend'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b9';
do $$ begin if public.claim_referral(current_setting('lb.code'), 'd_referrer00001') <> 'self' then raise exception 'FAIL a friend on the referrer''s own device counted'; end if; end $$;
-- an account older than two weeks wasn't made from the link
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b8';
do $$ begin if public.claim_referral(current_setting('lb.code'), 'd_oldaccount001') <> 'old_account' then raise exception 'FAIL an old account was referred'; end if; end $$;
do $$ begin if public.claim_referral('NOPE1234', 'd_oldaccount001') <> 'unknown' then raise exception 'FAIL an unknown code'; end if; end $$;

-- friend 1 joins: counted once, nothing given until their first note
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  if public.claim_referral(lower(current_setting('lb.code')), 'd_friend1000001') <> 'ok' then raise exception 'FAIL friend 1 could not join with the link'; end if;
  if public.claim_referral(current_setting('lb.code'), 'd_friend1000001') <> 'already' then raise exception 'FAIL double referral'; end if;
  if (public.my_pro()->'grants') <> '[]'::jsonb then raise exception 'FAIL Pro before the first note'; end if;
  if (public.my_pro()->>'referred')::boolean is not true then raise exception 'FAIL my_pro says they joined with a link'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b9';
do $$ begin if public.claim_referral(current_setting('lb.code'), 'd_friend1000001') <> 'device' then raise exception 'FAIL a second friend on the same device counted'; end if; end $$;

-- a sample note, the starter note and an empty note don't count; a real one does
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ declare t bigint := (extract(epoch from now()) * 1000)::bigint; begin
  perform public.push_rows('notes', jsonb_build_array(
    jsonb_build_object('id', 'demo-n-x', 'base_rev', 0, 'data', jsonb_build_object('title', 'Sample', 'plain', repeat('sample ', 20)), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'bstart', 'base_rev', 0, 'data', jsonb_build_object('title', 'Start here: how markers work', 'plain', repeat('start ', 20)), 'updated_at', t, 'deleted', false),
    jsonb_build_object('id', 'bempty', 'base_rev', 0, 'data', jsonb_build_object('title', 'Untitled', 'plain', '   '), 'updated_at', t, 'deleted', false)), 0);
  if (public.my_pro()->'grants') <> '[]'::jsonb then raise exception 'FAIL a sample, starter or empty note counted as the first note'; end if;
  -- the empty note gets writing in it
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'bempty', 'base_rev', 1, 'data', jsonb_build_object('title', 'Cells', 'plain', 'Mitochondria make most of the ATP.'), 'updated_at', t + 1, 'deleted', false)), 0);
  if jsonb_array_length(public.my_pro()->'grants') <> 1 or public.my_pro()->'grants'->0->>'reason' <> 'joined' then raise exception 'FAIL the friend got their month on their first note: %', public.my_pro(); end if;
  -- writing more doesn't give more
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'bmore', 'base_rev', 0, 'data', jsonb_build_object('title', 'More', 'plain', repeat('more words ', 10)), 'updated_at', t, 'deleted', false)), 0);
  if jsonb_array_length(public.my_pro()->'grants') <> 1 then raise exception 'FAIL a second note gave another month'; end if;
end $$;

-- friends 2, 3 and 4 join and write; friend 5 wrote before signing in (their notes moved into the account)
do $$ declare f text; d text; i int := 2; t bigint := (extract(epoch from now()) * 1000)::bigint; begin
  foreach f in array array['b3', 'b4', 'b5'] loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || f, true);
    d := 'd_friend' || i || '000000'; i := i + 1;
    if public.claim_referral(current_setting('lb.code'), d) <> 'ok' then raise exception 'FAIL friend % could not join', f; end if;
    perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'n' || f, 'base_rev', 0, 'data', jsonb_build_object('title', 'Mine', 'plain', 'Notes about the Krebs cycle and ATP.'), 'updated_at', t, 'deleted', false)), 0);
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b6', true);
  perform public.push_rows('notes', jsonb_build_array(jsonb_build_object('id', 'nb6', 'base_rev', 0, 'data', jsonb_build_object('title', 'Before', 'plain', 'Written before signing in, long enough.'), 'updated_at', t, 'deleted', false)), 0);
  if public.claim_referral(current_setting('lb.code'), 'd_friend6000000') <> 'ok' then raise exception 'FAIL friend 5 could not join'; end if;
  if jsonb_array_length(public.my_pro()->'grants') <> 1 then raise exception 'FAIL notes written before joining count as the first note'; end if;
end $$;

-- the referrer: five friends joined and wrote, but only three months (the cap), back to back
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
do $$ declare p jsonb := public.my_pro(); last timestamptz; begin
  if (p->>'joined')::int <> 5 or (p->>'credited')::int <> 5 then raise exception 'FAIL referrer counts: %', p; end if;
  if (p->>'months')::int <> 3 or (p->>'cap')::int <> 3 then raise exception 'FAIL months earned stop at the cap of 3: %', p; end if;
  if jsonb_array_length(p->'grants') <> 3 then raise exception 'FAIL three referral months: %', p; end if;
  select max((g->>'ends_at')::timestamptz) into last from jsonb_array_elements(p->'grants') g;
  if last < now() + interval '3 months' - interval '1 minute' or last > now() + interval '3 months' + interval '1 minute' then raise exception 'FAIL months stack back to back (ends %)', last; end if;
  if (select count(distinct (g->>'starts_at')) from jsonb_array_elements(p->'grants') g) <> 3 then raise exception 'FAIL each month starts when the last ends'; end if;
end $$;

-- row-level security: each person sees only their own rows, and nobody writes Pro for themselves
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  if (select count(*) from public.pro_grants) <> 1 or exists (select 1 from public.pro_grants where user_id <> auth.uid()) then raise exception 'FAIL a friend sees someone else''s Pro'; end if;
  if (select count(*) from public.referrals) <> 1 then raise exception 'FAIL a friend sees other people''s referrals'; end if;
  if (select count(*) from public.referral_codes) <> 0 then raise exception 'FAIL a friend sees the referrer''s code row'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
do $$ begin if (select count(*) from public.referrals) <> 5 or (select count(*) from public.pro_grants) <> 3 then raise exception 'FAIL the referrer sees their own referrals and months'; end if; end $$;
do $$ begin
  insert into public.pro_grants (user_id, source, ends_at) values (auth.uid(), 'stripe', now() + interval '10 years');
  raise exception 'FAIL wrote my own Pro grant'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin
  update public.pro_grants set ends_at = now() + interval '10 years' where user_id = auth.uid();
  if found then raise exception 'FAIL lengthened my own Pro'; end if; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin
  insert into public.referrals (referrer_id, referee_id, code, email_hash) values (auth.uid(), '00000000-0000-0000-0000-0000000000b8', 'X', 'x');
  raise exception 'FAIL wrote a referral row'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin
  perform public.pro_stripe_sync(auth.uid(), 'sub_fake', 'cus_fake', 'yearly', 'active', now() + interval '1 year', false, now());
  raise exception 'FAIL a signed-in user called the Stripe webhook''s function'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin
  perform public.pro_credit_referral(auth.uid());
  raise exception 'FAIL a signed-in user called pro_credit_referral'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
do $$ begin
  perform public.pro_add_referral_month(auth.uid(), null, 'referred');
  raise exception 'FAIL a signed-in user gave themselves a month'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
reset role;
set role anon;
do $$ begin
  perform public.my_pro();
  raise exception 'FAIL signed out could call my_pro'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
reset role;

-- Stripe (service role, as the webhook): a subscription starts, an older event can't undo a newer one, payment fails,
-- it's cancelled at period end, then deleted (Pro ends)
set role service_role;
do $$ begin
  if public.pro_stripe_sync('00000000-0000-0000-0000-00000000bbe1', 'sub_1', 'cus_1', 'yearly', 'active', now() + interval '1 year', false, now()) <> 'created' then raise exception 'FAIL stripe grant created'; end if;
  if public.pro_stripe_sync(null, 'sub_unknown', 'cus_x', 'monthly', 'active', now() + interval '1 month', false, now()) <> 'no user' then raise exception 'FAIL an event for no known account is skipped'; end if;
  if public.pro_stripe_sync(null, 'sub_1', null, null, 'canceled', now() - interval '1 day', false, now() - interval '1 hour') <> 'stale' then raise exception 'FAIL an older event applied over a newer one'; end if;
  if public.pro_stripe_payment_failed('sub_1') <> 'past_due' then raise exception 'FAIL payment failed marks past due'; end if;
end $$;
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000bbe1';
do $$ declare g jsonb := public.my_pro()->'grants'->0; begin
  if g->>'source' <> 'stripe' or g->>'plan' <> 'yearly' or g->>'status' <> 'past_due' then raise exception 'FAIL paid Pro shows, past due: %', g; end if;
  if (g->>'ends_at')::timestamptz < now() + interval '1 year' then raise exception 'FAIL paid Pro lasts the period plus a day of grace'; end if;
end $$;
reset role;
set role service_role;
do $$ begin
  if public.pro_stripe_sync(null, 'sub_1', 'cus_1', 'yearly', 'active', now() + interval '1 year', true, now() + interval '1 minute') <> 'updated' then raise exception 'FAIL cancel at period end'; end if;
end $$;
reset role;
set role authenticated;
do $$ begin if (public.my_pro()->'grants'->0->>'cancels')::boolean is not true then raise exception 'FAIL cancelling shows as ending'; end if; end $$;
reset role;
set role service_role;
do $$ begin perform public.pro_stripe_sync(null, 'sub_1', 'cus_1', 'yearly', 'canceled', now() + interval '1 year', false, now() + interval '2 minutes'); end $$;
reset role;
set role authenticated;
do $$ begin if public.my_pro()->'grants' <> '[]'::jsonb then raise exception 'FAIL a deleted subscription still gives Pro: %', public.my_pro(); end if; end $$;
reset role;
-- grant expiry: a referral month that has run out isn't Pro any more
update public.pro_grants set starts_at = now() - interval '2 months', ends_at = now() - interval '1 second' where user_id = '00000000-0000-0000-0000-0000000000b2';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin if public.my_pro()->'grants' <> '[]'::jsonb then raise exception 'FAIL an expired month still shows'; end if; end $$;
reset role;
select 'BILLING CHECKS PASS' as result;
