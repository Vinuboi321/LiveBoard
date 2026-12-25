# Deploying LiveBoard

A checklist for a private staging deploy, then a pilot with 10–20 students. For a first round with friends and target users, `docs/pilot.md` is the short version, in order, using the pilot build (`LIVEBOARD_PILOT=1`). Setup steps (accounts, keys) are in the README; this covers what to check before students rely on it, what to watch, and how to roll back.

## Environments

| | Staging | Production (pilot) |
| --- | --- | --- |
| Vercel | a Preview deployment or a separate project | the main project |
| Supabase | its own project (never share a database with production) | its own project |
| AI provider (`AI_PROVIDER`: Anthropic, DeepSeek or an OpenAI-compatible host) | its own key with low prepaid credit | its own key with credit you can afford |

Secrets go only in Vercel's environment variables. Anything starting with `VITE_` is sent to the browser, so only the Supabase URL and anon key may use that prefix. The bundled classroom shares the app origin and uses the same Supabase project for live classes, so it needs no extra hosting or variables; `docs/classroom-local.md` covers local development.

## Database

1. Run `supabase/schema.sql` in the SQL editor. It is safe to run again; upgrades add what's missing. When upgrading a database that already has notes, it also gives older records sequence numbers so new devices download them (`tests/sql/upgrade.sh` checks this). Run it before deploying a new app version: the app needs the new functions. This version lets classmates challenge each other to the two new Pro games, Summit and Pair Up (the `challenges` game check and `challenge_send` accept `summit` and `pairup`; also in `supabase/migrations/20261219_challenge_games.sql`); until it's run, sending a Summit or Pair Up challenge fails with "Pick a game", and everything else works. The version before added classmate challenges for Pro (`challenges` and the `class_mates`, `challenge_*`, `my_challenges` functions; also in `supabase/migrations/20261210_challenges.sql`); until it's run, the app says challenges aren't switched on for the server yet, and the rest works. The Privacy Policy (`/privacy.html`) and Terms (`/terms.html`) name DeepSeek as the AI provider and Vinayak Menon as operator: if `AI_PROVIDER`, the operator, a data host or Pro pricing changes, update both pages and bump `TERMS_VERSION` in `src/sync.ts` before deploying. This version adds paid Pro and referrals (`pro_grants`, `referral_codes`, `referrals`, the `my_pro`, `my_referral_code`, `claim_referral` and service-role-only `pro_stripe_*` functions, and a trigger on `notes` that gives referral months; also in `supabase/migrations/20261221_pro_billing.sql`); until it's run, launch Pro works as before and, after January 16, 2027, the referral card can't load and paid Pro can't be saved. Stripe's keys and webhook are set up as in `docs/stripe-setup.md`. This version also adds study crews you join from an invite link, and marker maps between classmates (`crew_invite`, `crew_remove`, `classmate_map`, `set_map_sharing`, `my_map_sharing`, and new versions of `class_mates` and `my_classes`; also in `supabase/migrations/20261219_crews.sql`); until it's run, asking for a crew link says crews aren't switched on for the server yet, and everything else works. Seasonal themes are part of Pro and are checked on the device the same way (no server change). The version before made `parent_progress` return struggle stats (stuck, behind, new, questions per subject) and a note number, type and due flag per star (also in `supabase/migrations/20261210_parent_progress_stats.sql`); until it's run, the parent dashboard still works but the help table shows dashes and the map draws each marker on its own. The version before added parents (`parent_links` and the `parent_*`, `my_parents`, `my_students` functions; also in `supabase/migrations/20261209_parents.sql`); until it's run, Settings → Parents and the parent side show an error, and the rest of the app is unaffected. Asking by email looks the student up in `auth.users`, which is why those functions run as security definer. Before that, a version added the in-app feedback form (`feedback` table and `send_feedback`; also in `supabase/migrations/20261202_feedback.sql`), and "Delete my data" now removes feedback too. Before that, a version added quiz questions in live lessons (`room_quizzes`, `room_quiz_answers`, the `room_quiz` function; also in `supabase/migrations/20261119_slide_quizzes.sql`); until it's run, the rest of a live lesson works but **Quiz +** questions can't be shared. The classroom's web image search fetches from `commons.wikimedia.org` and `upload.wikimedia.org`, which `vercel.json` now allows in `connect-src`. Before that, a version gave pop quizzes kinds of question and pictures (`class_quizzes.shuffle`, a new `teacher_release_quiz` signature, server-marked multiple choice and true/false in `submit_quiz`; also in `supabase/migrations/20261119_quiz_types.sql`); pop quizzes have since been taken out of the app, so nothing calls these any more; they stay in the schema, unused, with any quizzes already saved. Before that, a version added pop quizzes (`class_quizzes`, `quiz_results`, the `teacher_*quiz*` functions, `my_quizzes`, `submit_quiz`; also in `supabase/migrations/20261118_pop_quizzes.sql`); `class_quizzes` joins the `supabase_realtime` publication too. Before that, a version added `class_pings` (live-lesson pings pushed to students by Supabase Realtime; also in `supabase/migrations/20261118_class_pings.sql`). The file adds the table to the `supabase_realtime` publication itself; if your project has Realtime turned off, turn it on under **Database → Publications** (or **Realtime** in the dashboard), otherwise students only see a lesson when they open Classes. Before that, the previous version added teachers' classes (`teacher_*`, `class_preview`, `join_class` with consent to share, `leave_class`, `my_classes`, `room_for_class`; also in `supabase/migrations/20261117_teacher_classes.sql`); until it's run, Classes shows an error for teachers and students, and joining a class fails. Earlier versions added the live-class tables and `room_*` functions, and makes `push_profile` merge calendar deadlines per item (without that, a second device can overwrite the first one's deadlines); until the file has been run again, **Start live lesson** and **Join lesson** show an error.
2. Check in **Database → Functions** that `push_rows` (three arguments), `push_profile`, `sync_state`, `begin_ai_request`, `log_recall` and `delete_my_data` exist, and that the old two-argument `push_rows` is gone.
3. Check in **Authentication → Policies** that `notes`, `markers`, `courses` and `profiles` have only a read policy (writes go through `push_rows` and `push_profile`), and that `recall_events` has no insert policy.
4. Turn on Point-in-Time Recovery or daily backups (Supabase **Database → Backups**) before the pilot.

## Switching on PDFs on every device

Free, and nothing to buy. Do it after the app version that has `src/pdfSync.ts` is live.

1. Open the project at supabase.com and choose **SQL Editor**, then **New query**.
2. Paste all of `supabase/migrations/20261224_pdf_files.sql` and press **Run**. It should say "Success. No rows returned". Running it twice does no harm.
3. Choose **Storage**. There should be a bucket called **pdfs**, and it must not say "Public".
4. Sign in to LiveBoard on two devices with your own account. Import a PDF on one, wait half a minute, then open the note on the other: the pages should appear by themselves.
5. Now and then, look at **Storage** under your organisation's **Usage** page. New files stop being taken at 900 MB of the free 1 GB; everything else keeps working. The free plan also allows 5 GB of downloads a month.

To switch it off, in **Storage** empty and then delete the **pdfs** bucket: the app goes back to keeping PDFs on each device. When you delete someone's sign-in record by hand after an email request, also delete the folder named after their user id in **pdfs**: Supabase doesn't do that by itself.

## Sign-in email (required before any student can sign in)

Supabase's built-in email only delivers to members of your Supabase team, and only 2 messages an hour. Students would never get a sign-in email.

1. Set up a sending service (Resend, Postmark, Brevo or Amazon SES all work) and verify a domain you own.
2. In Supabase **Authentication → Emails → SMTP Settings**, turn on custom SMTP with that service's details.
3. In **Authentication → Rate Limits**, raise the email limit to what the pilot needs (for 20 students, 30 an hour is plenty).
4. In **Authentication → Emails → Templates → Magic Link**, make sure the email shows the code as well as the link, for example:
   `<p><a href="{{ .ConfirmationURL }}">Sign in to LiveBoard</a></p><p>Or type this code in LiveBoard: <b>{{ .Token }}</b></p>`
   On iPad, a LiveBoard added to the home screen keeps its own storage, and links open in Safari instead, so students there need the code.

## Sign in with Google (optional)

The app already has the button. It stays hidden until Google is turned on in Supabase, then shows by itself, with no new deploy. It's free. Allow about 20 minutes. You go back and forth between two sites, so open both: [Supabase](https://supabase.com/dashboard) and [Google's console](https://console.cloud.google.com). These steps follow both companies' own guides as of December 24, 2026; a button may be worded slightly differently on the day.

**1. Copy the address Google sends people back to (Supabase)**

1. Open <https://supabase.com/dashboard/project/_/auth/providers?provider=Google> and pick the LiveBoard project.
2. In the Google panel, copy the **Callback URL**. It looks like `https://abcdefgh.supabase.co/auth/v1/callback`. Leave this tab open.

**2. Tell Google about LiveBoard**

1. Open <https://console.cloud.google.com/auth/overview>. Sign in with the Google account that should own this, and create a project called `LiveBoard` if it asks for one.
2. Click **Get started** and fill in: App name `LiveBoard`; User support email, yours; Audience **External** (not Personal: that lets only you in, and can't be changed later); Contact information, your email. Agree and create.
3. Open <https://console.cloud.google.com/auth/branding>. Set the home page to `https://liveboard-jet.vercel.app`, the privacy policy to `https://liveboard-jet.vercel.app/privacy.html` and the terms to `https://liveboard-jet.vercel.app/terms.html`. Under **Authorized domains**, add `liveboard-jet.vercel.app` and the Supabase address from step 1 without `https://` or what follows (`abcdefgh.supabase.co`), if they aren't listed already. Save. Leave the logo empty for now: adding one means Google has to review the app.
4. Open <https://console.cloud.google.com/auth/scopes>. Click **Add or remove scopes**, tick `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`, and nothing else. Update and save. These cover only name, email and picture, so Google doesn't need to review them.
5. Open <https://console.cloud.google.com/auth/audience>. Under Publishing status, click **Publish app** and confirm, so it says **In production**.

**3. Make the key**

1. Open <https://console.cloud.google.com/auth/clients/create>. Application type: **Web application**. Name: `LiveBoard`.
2. Under **Authorized JavaScript origins**, add `https://liveboard-jet.vercel.app` (no slash at the end).
3. Under **Authorized redirect URIs**, add the Callback URL you copied in step 1, exactly as it is. This is the Supabase address, not LiveBoard's.
4. Click **Create**. Google shows a **Client ID** and a **Client secret**. The secret is shown only now, so go straight to the next step with this window open.

**4. Turn it on (Supabase)**

1. Back in the Google panel from step 1, paste the **Client ID** and the **Client secret** into their boxes. The secret goes from Google straight into this box: not into Vercel, the code, a file or a chat. (Lost it? In Google's **Clients**, open `LiveBoard` and click **Add secret** for a new one.)
2. Leave the other switches as they are, turn on the switch that enables Google, and save.
3. Open <https://supabase.com/dashboard/project/_/auth/url-configuration>. **Site URL** should be `https://liveboard-jet.vercel.app`, and the same address should be under **Redirect URLs**. The emailed link already needs both, so they're probably there.

**5. Check it**

1. Open LiveBoard signed out, then Settings. **Sign in with Google** is there. Tick the box, press it, pick your account. You come back signed in.
2. On an iPhone and an iPad, add LiveBoard to the home screen, open it from there and do the same. This hasn't been tried on real devices yet. If it ends up in Safari instead of the app, the emailed code still works in the app.
3. Use an address that already signs in with the emailed code. The same notes should be there, and **Authentication → Users** should show one person, not two.

To turn it off, switch the Google provider off in Supabase. The button goes away and the emailed code still works. Someone who only ever used Google can sign in by email with the same address.

**Good to know**

- **One person, one account.** Supabase links sign-ins that share an email address, so the emailed code and Google open the same account. An address nobody ever confirmed doesn't count, which stops someone claiming yours before you do. A different address at Google is a different account.
- **What people see at Google.** Until Google has verified the app, its page names `abcdefgh.supabase.co` rather than LiveBoard. To show the name, apply under <https://console.cloud.google.com/auth/verification>; Google says it can take a few business days, and it checks that you own the home page's address, which is easier on a domain of your own.
- **School accounts.** A school can block outside apps for its Google accounts. Those students can use the emailed code.
- If you change LiveBoard's address, add the new one in 3.2 and in 4.3.

Sources: [Supabase: Sign in with Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls); Google: [getting started](https://support.google.com/cloud/answer/15544987), [branding](https://support.google.com/cloud/answer/15549049), [audience](https://support.google.com/cloud/answer/15549945), [clients](https://support.google.com/cloud/answer/15549257).

## Before real students use it

- **Privacy notice.** Students' notes are stored in Supabase, and the parts of a note near a marker are sent to the AI provider (Anthropic, or DeepSeek, whose servers are in China) when they use AI. Say so in plain words, and say who to contact to delete data. Settings has "Delete my data from LiveBoard's servers"; you still need to delete the sign-in record yourself in **Authentication → Users**. If the pilot runs through a course, check with the instructor or the university about storing course material and student data.
- **Lecture files.** Imported PDFs are kept on the student's device and, once online PDF storage is switched on (below), in a private copy only their account can open. Their page text is saved in the note and syncs either way. PowerPoint and Word files are turned into notes on the device; the file isn't kept, and the note (words and pictures) syncs. Ask the instructor before students import their slides.
- **Custom domain.** If you put LiveBoard on your own domain, nothing changes in the app. If you point it at a self-hosted Supabase instead of `*.supabase.co`, add that address to `connect-src` in `vercel.json`.

## Release gates

Don't give the link to students until each of these is true.

- [ ] `npm test` passes locally or in CI (API, browser, sync, database checks).
- [ ] `npm audit --omit=dev --audit-level=high` reports nothing (the code that ships), and `npm audit --audit-level=critical` reports nothing (build tools too). Read the rest of `npm audit` and record anything new under Dependencies in the README.
- [ ] On staging, signed out: AI says it needs sign-in, and the network tab shows `/api/marker` answering 401 with no delay (no model call).
- [ ] Temporarily remove `SUPABASE_ANON_KEY` from staging's server variables and redeploy: AI answers 503 and Settings says AI isn't connected. Put it back.
- [ ] Two real devices, one account: edit the same note on both with one offline; reconnect; both versions exist (one as “(from another device)”).
- [ ] One device, two accounts: sign in as A, write a note, sign out, sign in as B. B sees nothing of A's. Sign back in as A: A's note is there.
- [ ] Offline on a phone: write in a note, close the app fully, reopen offline, the writing is there; reconnect, it uploads (status line clears).
- [ ] Import a real lecture PDF from the pilot course and place a few markers.
- [ ] Download a backup, delete a note, restore the backup: the note returns.
- [ ] Sign in on an iPad from the home-screen app by typing the code from the email.
- [ ] If Google sign-in is on: sign in with it in a browser, and from the home-screen app on a real iPhone and iPad; then with an address that already uses the emailed code, and see the same notes.
- [ ] Open the deployed site, then DevTools → Console: no "Content Security Policy" errors while importing, calculating and drawing a diagram.
- [ ] Delete account data with an unsynced edit on one device and a second device offline: the server stays empty after both reconnect, and the second device says its online copy was deleted.
- [ ] Before January 16, 2027 (when prices and checkout appear): run `supabase/migrations/20261221_pro_billing.sql`, follow `docs/stripe-setup.md` (live keys, webhook, service role key, customer portal), confirm the refund wording in `public/terms.html#pro`, and bump `TERMS_VERSION` in `src/sync.ts`.
- [ ] Before an app store listing: give the store `https://<your domain>/delete-account.html` as the account-deletion URL and `/privacy.html` as the privacy policy.
- [ ] Set `AI_DISABLED=true` and redeploy: markers still write, calculate and recall; AI says it's off. Remove it.

## Status as of November 17, 2026 (main at "so far so good")

Checked here: `npm test` passes end to end (build, API, e2e, regressions, voice parser and voice UI with scripted speech, calendar, safety, sync against a faked Supabase, classroom, classes, folders by subject (the rotunda and its sheet), Focus sessions on a fake clock (cycles, breaks, pause, reload, the summary), the single-file preview, and the SQL suite plus the upgrade check on Postgres 16). The audit gate passes (nothing high in shipped code, nothing critical anywhere). A sweep of every main screen for all three roles (just me, student, teacher) at phone, iPad, iPad landscape, a 990px window, laptop and 1920px, in light and dark, found no script errors and no page running off the side after one fix (the teacher's top line on phones).

Not yet checked, and worth doing before students rely on it: a real hosted Supabase project (sign-in email, the schema run, Realtime turned on for `class_pings`), the deployed Vercel function with a real Anthropic key and quota, real microphones (voice in Chrome and Safari, and on iPad), Focus sounds and chimes on real speakers (Safari, and iPad, where audio starts only after a tap), real iPads and phones (touch, the on-screen keyboard over recall and the calendar), and two real devices syncing.

## Limits to start with

- `AI_DAILY_LIMIT=40`, `AI_PER_MINUTE_LIMIT=6`, `AI_GLOBAL_DAILY_LIMIT` = students × 40.
- Prepaid credit with the AI provider at roughly twice what the global cap allows, so the database cap trips first.

## What to watch during the pilot

- **Vercel → Logs** for `/api/marker`: each request logs one line with a request id, status and duration (never note text or tokens). Watch for runs of 503 (sign-in or usage check failing) or 502/504 (the AI provider, Anthropic errors or slowness).
- **Supabase → Table editor → `ai_global`**: today's AI request count against the cap.
- **Supabase → Logs**: errors from `push_rows` (a failing upload shows to students as “Sync paused · N changes saved on this device”).
- Ask pilot students to report any “(from another device)” copies; they mean real conflicts happened, which is fine, but frequent ones suggest people are editing the same note on two devices at once.

## Rollback

- **App:** Vercel → Deployments → pick the last good one → **Promote to Production**. Students' notes are on their devices and in Supabase, so an app rollback doesn't lose data. Older app versions can't write past the revision check, so their uploads wait rather than overwrite.
- **AI costs or abuse:** set `AI_DISABLED=true` or lower `AI_GLOBAL_DAILY_LIMIT`, then Redeploy the current deployment (about a minute; no code change needed).
- **Database:** restore from Supabase backups. Notes still waiting on students' devices upload after the restore, through the same revision check.

## Known limits for the pilot

- PDF notes show the real pages, but until online PDF storage is switched on the PDF file stays on the device it was imported on; another device shows the page text, markers and cards and asks for the file once. Scanned PDFs have no selectable words (no OCR).
- Signing out while offline forgets the sign-in on that device but can't revoke the session on the server until the next online sign-out.
- The leaderboard rewards answering recall, not getting it right; points are capped to one per marker per day.

Cram release check: run `node tests/cram.cjs` against the preview, including desktop/phone and light/dark views. Verify a short-gap retry, the sprint ending, source-note links and the first-answer-only mastery rule. No schema or API contract changes.
