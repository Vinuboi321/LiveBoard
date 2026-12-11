# Running the friends-and-target-users pilot

The goal is one honest answer: do people keep using LiveBoard in week two without being reminded? Everything below
serves that. `docs/deployment.md` has the deeper checklists; this is the order to do things in.

## What testers get

The pilot build (`LIVEBOARD_PILOT=1`) is the whole app: notes, markers, PDFs, handwriting, recall, Focus, the calendar,
classes, live lessons and the teacher side. Only the developer switch is hidden. The first screen offers Just me, or
Education → Student, Parent or Teacher. Parents land on an explanation with an example of what they would see (connecting needs accounts). Students and Just me get a two-minute tour: a marker on a practice note, then the dial, notebook wheel,
learning map, Focus, Search and Settings. Teachers land on their presentations with a short teacher tour
(presentations, importing slides, going live, what students marked, Student notes, Classes). Both tours end on
the **Feedback** button, which is in the header on both sides; teachers get questions about teaching. A teacher signs in
to make a class and shares its code; students sign in and join it from Settings or Classes. Live lessons need no
sign-in for students (they join with the 8-character code). On your own device, `?full=1` turns the testing extras
(Feedback) off; `?full=0` turns them back on.

## Steps

1. **Feedback is built in.** The Feedback button (and Settings → Help → Send feedback) opens a short form: what they
   used it for, the most useful moment, what annoyed them, whether they did the morning recall and why, how they'd
   feel without LiveBoard (very / somewhat / not disappointed), what they use now, and anything else. Answers land in
   Supabase **Table editor → `feedback`**: under the tester's `user_id` if they signed in, otherwise under a random
   `device` id, and always with a `usage` line (notes, markers, days used) so you can see how much they used it.
   **No sign-in email yet?** Set `LIVEBOARD_ACCOUNTS=0` in Vercel: sign-in is hidden, notes stay on each device, and
   feedback still sends. AI needs sign-in, so turn accounts back on (with the Gmail SMTP from step 3) when you add AI. Nothing to set up beyond step 3.
   (`LIVEBOARD_FEEDBACK_URL` is optional: a fallback link shown only by a copy with no server.)

2. **Accounts and money.** The only cost you can't avoid is AI usage. Everything else has a free option:
   - **An AI provider** (required for AI). Anthropic: buy prepaid credits ($25 is plenty to start; leave auto-reload off) and create a key. DeepSeek instead: top up a few dollars at platform.deepseek.com; it costs a small fraction of Claude, but data goes to servers in China, which you must tell testers (see README step 2).
   - **Supabase**: free works for a two-week pilot that people use daily (it only pauses after a week of no activity), but has no daily backups. Pro ($25/month, cancel after) adds backups and never pauses. Worth it if testers' notes matter to them.
   - **Vercel**: Hobby (free) is fine for an unpaid pilot.
   - **Sign-in email**: Supabase's built-in email won't reach testers. Free options: Gmail's SMTP with an app password (sends from your Gmail, about 500 a day), or Resend's free tier (3,000 a month) with a domain you own (about $10–15 a year). A domain looks more trustworthy but isn't required for friends.

3. **Set up Supabase** (details in the README, step 1, and `docs/deployment.md`):
   1. **SQL Editor** → paste and run `supabase/schema.sql`.
   2. **Database → Backups**: turn on daily backups.
   3. **Authentication → Emails → SMTP Settings**: connect the sending service. **Authentication → Rate Limits**: about 30 emails an hour.
   4. **Authentication → Emails → Templates → Magic Link**: include the code as well as the link (template in `docs/deployment.md`). iPad home-screen users need the code.
   5. **Project Settings → API**: copy the Project URL and the anon public key.

4. **Deploy on Vercel**:
   1. **Add New → Project** → import `Vinuboi321/LiveBoard`.
   2. **Settings → Environment Variables** (Production):
      - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
      - `SUPABASE_URL`, `SUPABASE_ANON_KEY` (same two values, for the server)
      - the AI provider: `ANTHROPIC_API_KEY`, or `AI_PROVIDER=deepseek` with `DEEPSEEK_API_KEY`
      - `AI_DAILY_LIMIT=20`, `AI_PER_MINUTE_LIMIT=6`, `AI_GLOBAL_DAILY_LIMIT` = number of testers × 20 (a marker request costs roughly 1–2 cents, so 15 testers can't spend more than about $6 a day)
      - `LIVEBOARD_PILOT=1`, `VITE_DEV_SWITCH=0`
   3. **Deploy**. If you bought a domain: **Settings → Domains** → add it and set the DNS records Vercel shows at your registrar. Otherwise the free `your-project.vercel.app` address works.
   4. Back in Supabase, **Authentication → URL Configuration**: Site URL = that address; add it under Redirect URLs.

5. **Test it yourself before anyone else** (half an hour, on your phone, an iPad if you can, and a laptop):
   - Sign in on two devices with the emailed code, edit a note on one, see it on the other.
   - Signing in asks students to confirm they are 13 or older and agree to the Terms and Privacy Policy. For a class with students under 13, they use LiveBoard without accounts (notes stay on their device) until parent consent is in place.
   - Import a real lecture PDF, place markers, ask one, run a calculation.
   - Next morning: the recall shows up and works.
   - Turn on airplane mode, write, turn it off: it syncs.
   - Install it: Safari → Share → **Add to Home Screen** (iPhone/iPad); the install icon in the address bar (Chrome/Edge on a laptop).

6. **Write a short note for testers** that says: what it is, how to install it, that notes are stored in LiveBoard's
   database and marked passages go to the AI provider when they ask the AI (if that's DeepSeek, say its servers are in China), that they can delete their data in Settings,
   and that the Feedback button is how to reach you. Ask them not to import a professor's slides without asking the professor.

7. **Invite 8–15 people**: a mix of close friends and people you don't know well who are actually in a course right
   now (close friends are too kind to be your only signal). Start everyone on the same day.

8. **Run two weeks**:
   - Week 1: check in once around day 3, only to unblock problems ("did sign-in work? anything broken?").
   - Week 2: don't remind anyone. Whether they come back on their own is the result.
   - Daily, glance at **Vercel → Logs** (`/api/marker` errors) and Supabase `ai_global` (AI use against the cap).

9. **Collect and measure**:
   - The `feedback` table (ask everyone to send it at the end of week 2), plus a 15-minute call with 4–5 of them: watch them use it and ask what they'd miss.
   - Counts from Supabase (**Table editor**): who signed in during week 2, markers per person, recall days per person (`recall_events`).
   - The number that matters: how many came back in week 2 without a reminder.

10. **Decide**. Most people back in week 2 and "very disappointed" answers: build out (handwriting next) and take the
    numbers to Transcend and other funding. Few back: look at what the ones who stayed did, and change that before a
    bigger round.

Rollback and emergency switches (`AI_DISABLED=true`, promoting an older deployment) are in `docs/deployment.md`.
