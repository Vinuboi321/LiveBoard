# Pro games: the reason students go Pro

Two agents work on this at the same time, in separate Orca worktrees. Each owns its files. Nemo coordinates and
merges. Read `AGENTS.md` first; its rules apply to every commit.

## Why

The Pro tab has three review games (Tower Siege, Fleet Hunt, Marker Rush in `src/pro/games.ts` + `games.css`),
questions from `src/pro/deck.ts`, and classmate versus in `src/friends/vsgame.ts`. They work, but nothing brings a
student back tomorrow. The goal: games that pull students into Pro and keep them playing, while every game stays a way
of studying their own markers.

## Rules for every game (old and new)

- Powered by the student's own markers: answering a question right is the move that matters. Wrong answers cost
  something. No move in the game is stronger than a right answer.
- One tap to start, no setup screen, no options needed. Short rounds: 60 to 90 seconds by default (Tower Siege keeps
  its 2½ minute match as the full version and gains a 90 second quick one only if it plays well).
- Touch and keyboard: number keys 1 to 4 answer everywhere; every other move has a key; nothing needs hover or drag.
- Reduced motion (`reducedMotion()` in `src/util.ts`): no shaking, flashing or sweeping motion; state changes still
  show (colour, text, a static mark).
- Plays well in versus: same questions in the same order (`dealer(deck, true)`), `Versus.tick` on every answer, and
  a three-in-a-row `strike()` that does something fair and readable in the other game (`hit()`).
- Copy is plain and human, in the app's voice. Calm wins, no confetti noise.

## What to build

### Replay pull, across all games (Opus)

1. **Daily challenge**: one round a day, the same game and seed for the whole day, built from the student's own deck.
   One tap from the top of the games tab. A day streak ("4 days running"), shown there and kept on the device in the
   games stats. Missing a day resets it; no nagging notifications.
2. **Unlocks by level**: the level in `src/pro/stats.ts` already grows with every right answer. Tie a few real things
   to it (a new Siege card, a Fleet special shot, a Rush mode, a new game's harder tier). Show the next unlock and how
   far away it is. Unlocks never gate learning, only variety.
3. **Bests and streaks**: per game best score (exists) plus best answer streak; a "new best" moment at the end.

### Deeper versions of the three (Opus)

- **Tower Siege**: choose your 4 cards from a pool that grows with unlocks (default hand unchanged, so start is still
  one tap); one new card that only a right answer can play (e.g. answer to cast).
- **Fleet Hunt**: a sonar shot on a three-streak (reveals a 3×3 area) instead of only a double shot; a quick 60
  second version scored by hits.
- **Marker Rush**: golden answers (questions from the student's weakest topics, by `topicStats`) worth double; speed
  tiers every 10 right; a calm endless practice mode with no misses-out.

### New games (Opus logic, Astra look)

Judge each by replay pull; drop the third if it doesn't earn its place and say why.

1. **Summit** (climb): each right answer builds the next step up a mountain of your notes; wrong answers crumble a
   step. 75 seconds, height is the score; checkpoints every 10 steps. Versus: two climbers side by side; a three-streak
   drops a rock that knocks one step off theirs. Good on a phone, easy to read at a glance.
2. **Pair Up** (match): a grid of tiles, half questions or terms, half answers, from your markers. Match pairs against
   a 60 second clock; a wrong match costs 3 seconds; streaks add time. Keyboard: arrows to move, Enter to flip. Versus:
   the same board, race to clear it; a three-streak reshuffles their unmatched tiles. Strongest study value.
3. **Vault** (crack the lock): a three-dial lock; each right answer turns a tumbler, three-streak picks a whole dial,
   wrong answers reset the current dial. 90 seconds, vaults cracked is the score; each vault is harder (shorter time to
   answer). Versus: a three-streak re-locks one of their dials.

Prefer DOM/SVG with CSS for new games (the look then lives in CSS); use canvas only where it's clearly better.

**Decision (PR 3): Summit and Pair Up are built; Vault is dropped.** Vault's loop is Summit's: right answers move a
meter forward, wrong ones knock it back. A dial puts the same loop in a less readable picture, and its one new idea
(less time to answer each vault) is already in Marker Rush's speed tiers. A third game that plays like the second
adds a card to scan, not a reason to come back. Pair Up earns its place differently: it's the only game where you see
the question and the answer side by side, which is where the study value is.

### A better locked preview for free users (proposal only)

Opus writes a short proposal at the end of this file (what a free user sees: e.g. one playable round of a game with
sample notes, then the paywall). Do **not** build it, and do not change what is free vs Pro or any price, until
Vinayak says yes.

## Shared contract (lands on main first, in Opus's first PR)

Opus's first, small PR does only this, with behaviour and visuals unchanged:

1. **`src/pro/gameart.ts`**: move every bit of in-code drawing out of `games.ts` (Siege's lane, towers, units, bars,
   effects; any Fleet/Rush canvas or SVG art) into named, exported functions, e.g.
   `drawLane(ctx, W, H, C)`, `drawTower(ctx, tower, t, C)`, `drawUnit(ctx, unit, C)`, `drawFx(ctx, fx, W, C)`,
   plus the palette reader `gameColors()`. Game logic calls these and never draws pixels itself. After this PR merges,
   **Astra owns `gameart.ts`**.
2. **Markup is the API**: each game's DOM uses its class prefix (`ts*`, `fl*`/existing, `mr*`, and new ones: `su*`
   Summit, `pu*` Pair Up, `va*` Vault), state as `data-*` attributes or classes (`data-state`, `.right`, `.wrong`,
   `.held`, `.on`), and no inline colours or sizes except CSS custom properties (`--f`, `--qc`, …). Opus documents the
   hooks for each game in a comment at the top of its module.
3. This file, copied to `docs/games-plan.md`, and `AGENTS.md`'s "Current parallel work" pointing at it.

What landed in PR 1: `gameart.ts` exports `gameColors()`, `drawSiege(ctx, scene, C)` (one frame) and its parts
`drawLane`, `drawTower`, `drawUnit`, `drawFx`, `drawBar`, plus `FX_LIFE` (how long each effect lasts), Fleet Hunt's
`fleetMark(kind)` (what's inside a cell), Marker Rush's `rushCatcher()` and the games tab's `cardArt(id)`. Siege's data
types are exported from `games.ts` as `SiegeCard`, `SiegeUnit`, `SiegeTower`, `SiegeFx` (a unit's `card.id` says which
card it is). The markup hooks for every game are in the comment at the top of `games.ts`. Fleet Hunt's rival grid is
now `role="group"` (it held buttons directly, which axe flags under `role="grid"`).

For a **new game**, Opus writes its first plain art (a new `src/pro/art/<game>.ts` or rules at the end of
`games.css` inside a clearly marked `/* new: <game> — plain, Astra restyles */` block) in Opus's PR for that game.
Once that PR merges, those files/blocks are Astra's. Neither agent edits a file the other owns at that moment; if one
needs a change in the other's file, ask Nemo (`orca orchestration ask`).

## Workstream 1: logic, new games, wiring, tests (Claude Code, Opus 5.5)

Owns: `src/pro/games.ts` (and any split into `src/pro/games/*.ts` logic modules), `src/pro/pro.ts` (games tab
wiring: daily challenge, unlocks, preview proposal), `src/pro/stats.ts`, `src/friends/vsgame.ts`, `src/friends/friends.ts`
(game list and blurbs only), `src/sync.ts` (`CHALLENGE_GAMES` only), `supabase/schema.sql` + a new dated file in
`supabase/migrations/` (the challenges `game` check and `challenge_send` must accept the new games), README's games
paragraph, and tests: a new `tests/games.cjs` (added to `tests/run-all.cjs`) with at least one test per new game plus
daily challenge, streaks and unlocks; `tests/duels.cjs` for versus; the games parts of `tests/regressions.cjs`.

Does **not** edit `src/pro/deck.ts` (the open cram PRs #55/#56 own it). If a game needs something from the deck,
build it in the game module on top of `gameDeck()`/`dealer()`, or ask Nemo.

The migration is written and run against local Postgres by `npm run test:sql`; it is **never** run on production.
Nemo asks Vinayak before that.

PRs, in order (each one: full `npm test` + both audits, merge after green CI):
1. Contract: `gameart.ts` extraction + plan doc. Small; open it first.
2. Replay pull + deeper three.
3. New games (one PR, or one per game if that gets them to Astra sooner).

## Workstream 2: the look (Codex, GPT-6.3-Astra)

Owns: `src/pro/games.css`; the games-screen rules in `src/pro/pro.css` (`.pg*`, the game cards and their art);
`src/pro/gameart.ts` once PR 1 is on main; each new game's art file / CSS block once its PR is on main; and
`tests/a11y.cjs` additions for the game screens.

1. While PR 1 is in review: beautify the three existing games in CSS only: HUD, question panel (`.gq*`), Siege deck
   and cards, Fleet grids, Rush lanes, end screens, the games tab cards. Then, once `gameart.ts` is on main, rebase and
   redraw the in-code art (towers, units, effects) so it looks made, not emoji-on-a-gradient.
2. Polish each new game as its PR lands on main.
3. Every screen: phone (390×844) and desktop (1280×800), light and dark, every app theme; contrast passes the a11y
   test; reduced motion respected (CSS `@media (prefers-reduced-motion: reduce)` and the app's own setting).

Does **not** change game logic, markup or copy. If a look needs a new hook (a class, a data attribute, a wrapper),
ask Nemo and Opus adds it.

## Done means

All PRs pass `npm test` and both audits, are checked by eye at phone and desktop sizes in light and dark, keep every
rule above, and merge after green CI. The later branch rebases on `main` and re-runs its suites first. When a version
is ready to look at, the worker runs `npm run sample` in its worktree and says which branch it shows. Not verified
unless done for real: a real iPad, Apple Pencil, live Supabase.

## Proposal: locked preview for free users

Status: proposal only. Nothing here is built. What's free and what's Pro stays as it is, and so do the prices, until
Vinayak says yes.

**The problem.** Today a free student who taps ✦ Pro gets a paywall: five lines of feature names, emoji art and a plan
picker. The games are the reason to go Pro, but you can't feel a game from a list. A student is asked to commit before
they've had the one moment that sells it: a question from their own notes turning into a shot that sinks a ship.

**What a free user would see.**
1. *The games tab, not the paywall.* Free users get the real games tab, with the plan picker as a band at the top
   ("Pro: every game, every day"). Each game card shows its art, what it is and a **Try a round** button instead of
   Play. Daily challenge, levels, unlocks and "vs classmate" show as they would for Pro, but locked, with one line each
   on what they are. No fake progress.
2. *One real round.* **Try a round** plays a short round of that game: Quick hunt, Quick siege, Summit, Pair Up, or
   Marker Rush with its normal three hearts. It uses the student's own markers when they have 8 or more questions,
   otherwise the sample deck, and the start of the round says which ("from your notes" / "a sample deck"). It's the
   real game code with no special version to maintain: `play(id, deck, mode)` with the same `GameOpts`.
3. *The end of the round is the pitch.* The normal end screen: score, right answers, accuracy and how each topic
   moved, but nothing is recorded (no XP, no best, no streak; `recordGame` isn't called). Under it, one line about what
   Pro adds *for what they just did*: "With Pro this counts toward your level, a best score and a daily run. Play
   every game, every day, and challenge a classmate." Then the trial / upgrade button and "Not now".
4. *How often.* One try per game per device (5 tries in all). Kept in localStorage next to `lb-pro`
   (`lb-pro-tries: { siege: true, … }`). A used game's card says "You've tried this one" and the button goes to the
   plans. It's honest and simple, and nothing needs the server: clearing storage gets the tries back, the same as the
   trial today, which is fine for a preview.

**Why this shape.**
- It sells with the product itself: a round of one's own notes takes 60 to 90 seconds, which is shorter than reading
  a feature list.
- It stays a study tool: every try is real recall practice, even for someone who never pays.
- It's one gesture: the free user taps a game and plays. No sign-up wall, no tutorial, no settings.
- It's small to build: a `preview` flag on the games tab render, a tries map, and a different end-of-round block.
  Game modules don't change.

**What I'd measure** (on device first, as counts only, like the rest of the app's local stats): tries started, tries
finished, and which game was tried before a trial or upgrade started.

**Open questions for Vinayak.** Should the lecture summary get a matching "try one with the sample lecture"? (It
costs an AI call, so probably not, or only signed in.) Should a free student who's challenged by a classmate get to
play that one challenge (the share loop), or still meet the paywall as today?

## Round 2: depth for every game (Claude Code logic; Astra restyles)

Vinayak: "Summit seems very simple and boring: add more complexity, animations and visual development." Claude owns the
mechanics (`src/pro/games.ts`, `src/pro/games/*.ts`, `src/pro/stats.ts`, `src/pro/gain.ts`, `tests/games.cjs`) and
plain first CSS for the new markup in `src/pro/games-mech.css`; Astra restyles in a second pass. Every markup hook is
listed at the top of `games.ts`, `games/summit.ts` and `games/pairup.ts`.

**The rules live apart from the screen.** `src/pro/games/rules.ts` holds the newer layers as plain functions over plain
state (no page, clock or randomness of their own). The same answers at the same moments always give the same game, so
the daily challenge replays the same and two classmates play by the same rules. `tests/games.cjs` bundles that file
with esbuild and checks the rules directly, then checks each one on screen with the page clock held still and moved on
by hand (no fixed waits around timed rules).

**Summit** (75 seconds, one tap, 1-4 answer, ← → pick a route):
- *Routes*: at every camp (and at the start) you pick the next pitch. The ridge is a step up for a right answer and a
  step down for a wrong one; the ice wall is two up and two down. Once you answer, the route holds until the next
  camp. The gamble is yours: go steep when you know your notes.
- *Camps* every 10 steps (renamed from checkpoints) still bank your height.
- *Rope*: three right in a row clips on a rope that catches your next fall (a wrong answer, the storm, or a
  classmate's rock). With a rope already on, three more clear the sky: the storm holds still for 8 seconds.
- *Storm front* (solo): it rises from below after 6 seconds, a step every 6 s (every 4.5 s from 45 s), never more than
  4 steps behind. If it reaches you it pushes you a step down and drops back 2. A camp shelters you. A right answer
  every 3.5 s outruns it; a student who stalls gets pushed back. Shown on the mountain and in words.
- *Summit*: the peak is 30 steps up (40 in Thin air). Reaching it ends the climb with a flag and a bonus: 500 plus 20 a
  second left.
- *Ghost*: your best climb in each version, kept second by second on this device (`lb-summit-ghost`), climbs beside
  you, and the end line says when you beat it.
- *Versus*: routes and ropes are the same for both; no storm, ghost or peak bonus, and 100 a step, so the score each
  side shows (and the other climber's place) stays exact. A rock is still the three-in-a-row strike.
- *Thin air* (level 6): camps every 20, the peak at 40, every fall one step deeper, 150 a step.

**Tower Siege**: *the Deadline*, a boss the rival sends when the last stretch starts. It walks so that, left alone, it
reaches your tower with a fifth of the stretch to spare. Every right answer hits it for 260 (about six to knock it
down); knocking it down gives 4 ink and 300 points. Shown as a health bar over the lane (`.tsboss`) and
`.ts[data-boss]`; the canvas draws it as a rival unit with `card.id === "boss"`.

**Fleet Hunt**: *a torpedo* on every fifth right answer in a row. Pick a square: it runs right along that row, past
squares already shot, and stops at the first ship (or the edge). The squares it crossed show as `.fhc.trail` with
`--k` for their order.

**Marker Rush**: *freezes and a heart back*. Five in a row earns a freeze (up to 2; Z or the button) that holds the
falling answers still for 4 seconds, so you can read; it never shows the answer. Ten in a row wins a heart back (hearts
mode, only if you've lost one).

**Pair Up**: *the match chain* (solo): matches in a row score ×1.5, ×2, ×2.5, up to ×3; a wrong pair breaks it. *The
lightning round*: in the last 15 seconds every match counts double, in versus too. Against a classmate there's no chain,
so every pair is worth the same to both.

Unchanged: the daily challenge, unlocks, XP, best scores and streaks, and the recall schedule (games never touch it).
No new unlocks this round: every new layer is part of the game for everyone, since each one is about answering right.

For Astra: the new motion hooks are `.su.ev[data-event]`, `.suclimber.me[data-move]`, `.sustep.built[--k]`,
`.sustep.crumbled`, `.sustorm[data-near]`, `.su[data-storm|data-rope|data-route|data-phase]`, `.suflag`,
`.suclimber.ghost`, `.ts[data-boss]` + `.tsboss`, `.fhgrid.torpedo` + `.fhc.trail[--k]`, `.mrfield.frozen`,
`.mrhearts i.back`, `#mrFreeze[data-n]`, `.pu[data-phase=play|lightning|over]`, `.puchain[data-x]` (`.up`), `.putile.got`.
`games-mech.css` keeps all motion inside `prefers-reduced-motion: no-preference`; move it into `games.css` and delete
the file when you restyle.
