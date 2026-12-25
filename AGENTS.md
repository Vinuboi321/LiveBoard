# Working on LiveBoard (for coding agents: Claude Code, Codex, others)

LiveBoard is a marker-first study notes PWA: Vite + TypeScript (no framework), TipTap, Dexie/IndexedDB local-first
storage, Supabase for accounts and sync, a Vercel function (`api/marker.ts`) for AI. The classroom is a React app in
`marker-slides/`. Read `README.md` for how features fit together. Several agents may work on this repo at once, each
in its own git worktree and branch: stay inside the files your task gives you, and say so in your PR if you had to
touch anything else.

## Ground rules

- Ease is the product: one gesture, no setup. Push back on a feature that adds setup, clutter, or a second way to do
  something markers already do. LiveBoard helps students understand; it never produces graded answers.
- Copy in the UI is plain and human. No developer-ish or AI-sounding text ("powered by", "seamlessly", counts of
  internals). Use the app's existing voice.
- Protect these guarantees, and add or update a test when you touch storage, sync, auth or the AI endpoint:
  every local change is written with its outbox entry in one transaction; refused or too-large uploads are never
  counted as saved; sync conflicts never overwrite newer edits (they make a "(from another device)" copy); each
  account has its own on-device database; account deletion is protected by a generation barrier; AI fails closed
  (no model call without verified sign-in and a working quota check).
- Secrets: only the Supabase URL and anon key may use the `VITE_` prefix. API keys stay server-side. Never use the
  Supabase service_role key in the app. Imported PDFs may be kept online only as `src/pdfSync.ts` does it
  (the owner agreed on December 24, 2026): the student's own private folder, never shared, never sent to AI as a file. Ask
  before storing lecture files any other way.
- Keep the `/api/marker` contract and Supabase tables plain JSON (a Flutter app will read them later).
- Database changes go in `supabase/schema.sql` (idempotent, safe to re-run) plus a dated file in
  `supabase/migrations/`. Update `README.md` and `docs/deployment.md` when behavior, setup or release gates change.

## Before you say it's done

```sh
npm ci
npm test          # build, API, e2e, regression, safety, sync, a11y and more (about 30 min); SQL suites need local Postgres
npm audit --omit=dev --audit-level=high && npm audit --audit-level=critical
```

Run the single suite you're changing while you work (`npx vite build && npx vite preview --port 4173` then
`node tests/<suite>.cjs`). "Tests pass" means you ran them. Name anything you couldn't check (a real iPad, Apple
Pencil, live hosted services). Look at UI changes in a real browser at desktop and phone sizes, light and dark.

When a UI change is ready for Vinayak to look at, run `npm run sample` in your worktree. It builds `preview-sample.html`
(the same single file as the claude.ai preview, filled with sample notes, markers, recall and crew) from your branch and
opens it in his browser. Say in your report that it's open and which branch it shows.

## Git

- Work on a feature branch in your worktree; open a PR to `main`; merge only after CI (test, classroom, Vercel) is green.
- Every commit is authored as the owner's GitHub account only:
  `git -c user.name="Vinayak Menon" -c user.email="26menonv@gmail.com" commit ...`
- Never add Co-Authored-By, "Generated with", session links or any other agent attribution to commits or PRs.
- Never run destructive git (reset --hard, clean -fd, force-push to main).

## Current parallel work

Nothing is split between agents right now. Merged on December 22, 2026; start new branches from `main` after pulling:

- **PR #71 and #73** (Pranav), brought in together. The study crew has invite links, profiles and opt-in map sharing; Pro
  has Note review and streak restore; themes moved from Settings to the Themes pop-up, with holidays and "Through the
  year". Everyone has one personal account: Just me, Teacher and Parent are off, and only `localStorage["lb-roles"] = "1"`
  brings them back (`src/role.ts`). Don't add anything that leads to those sides.
- **Live lessons and teacher classes** are tucked away behind `teachingOn()` (`src/teaching.ts`, off; `lb-teaching` turns
  it on for tests). Anything new about them asks it. Someone already in a teacher's class keeps seeing what it shares,
  and Leave.
- The Pro screen keeps the free launch, Stripe checkout and referrals (`plan.ts`, `billing.ts`, `referral.ts`) inside a
  page per tab (`pro.ts`, `PITCH`). On a phone the offer comes before the preview (`tests/billing.cjs` checks it).
- Settings → Parents shows only when a parent is already linked or asking, so the student can stop it. Keep that.
- **The top line on home** tucks away small and faint on purpose (`tests/regressions.cjs` checks it). One block in
  `src/home/home.css` ("the top line, tucked") sets how small, how faint and how big its print is: edit it there, don't
  add another that overrides it. Folders on the dial are solid, and the edge tabs step aside while you read the markers under the dial.
- **Shared measurements** (layers, corners, lift, scrims, spacing, type, motion) are in `src/tokens.css`, and what uses which is in
  `docs/design-system-plan.md`. Anything pinned to the window takes a `--z-*` layer; `tests/layers.cjs` fails on a bare number.
- `--p` is registered as a plain number (`src/pro/pro.css`), so `--p: 33%` is silently dropped. Use another name for a
  percentage.

**Waiting on Vinayak, not on an agent:** running `supabase/migrations/20261219_crews.sql` on the production database.
Until then crew links say crews aren't switched on; the rest works.
