# Review menu, cram for everyone, and more themes

Two agents work on this at the same time, in separate Orca worktrees. Claude (Opus 5.5) builds everything that isn't
visual; Codex (GPT-6.3-Astra) does only the look. Nemo coordinates and merges. Read `AGENTS.md` first; its rules apply
to every commit.

## What Vinayak asked for

1. More themes to choose from.
2. Once Pro is on, the ✦ Pro button shouldn't stay in the header for that person. Review should be its own thing,
   beyond the daily Recall slip. Exam cram works for both individuals and students: individuals put their exam dates
   in, and LiveBoard suggests having their own AI find their exam dates and paste them in, so it's automatic.
3. A general **Review** menu that holds what the Pro card holds today: for everyone it has Exam cram; for Pro it also
   has Review games and Lecture summary.

## Where things stand

- PR #56 (cram for individuals: a named goal with a date on a notebook) is merged.
- PR #55 (adaptive cram session in `src/home/cram.ts`, `.cr*` styles, `tests/cram.cjs`) is green but conflicts with
  main. Claude rebases it first (step B below); Nemo merges it.
- Cram itself stays free. Games and summaries stay Pro. Prices don't change.

## Design

**Header.** One **Review** button in the header for everyone (where ✦ Pro is now). For someone without Pro, a small
✦ Pro upgrade button stays next to it; once Pro is on, that button is gone and only Review remains. `src/showcase.ts`
and any tour step pointing at `#proBtn` follow the change.

**Review menu** (a small sheet from the Review button, one tap to anything in it):
- **Exam cram**: always there for individuals and students. Shows the next exam or goal with its countdown and a one-tap
  Start (the smart start from #55). With no dates yet: "Add your exam dates" (below). Teachers and parents don't get it.
- **Review games** and **Lecture summary**: open the Pro screen on that tab. Without Pro they show as locked tiles that
  open the paywall (no change to what's free).
- Recall stays where it is (the slip on home); the menu can show "N due in Recall" as a link, nothing more.

**Exam dates for individuals.** Individuals add dates where students do (the calendar's exams and the notebook goal
from #56): a name and a date, one step. **Paste from your AI**: a short card with a ready prompt to copy ("List my
upcoming exams and tests, one per line, as: name, date") and a box to paste the answer. LiveBoard reads each line with
the existing date rules (`src/voiceDate.ts`), shows what it found to confirm in one tap, and saves them as exams on the
calendar. Works the same for students. No connected accounts, no setup, nothing sent anywhere.

**Themes.** Eight new ones: five everyday themes (free, like the current seven) and three Pro themes with a drawn scene
(like the seasonal ones, but all year: e.g. a library, a night sky, a café). Names and subtitles in the app's voice.

## Shared contract

- New markup gets a class prefix and documented hooks at the top of its module (`rv*` for the Review menu, `ex*` for
  exam dates / paste card). No inline colours or sizes except CSS custom properties.
- Claude writes first plain styles for new markup in a marked block at the end of `src/styles.css`
  (`/* new: review menu — plain, Astra restyles */`). Once that PR merges, the block is Astra's.
- Claude adds the eight palettes to `PALETTES` in `src/theme.ts` with first-pass colours that pass contrast, plus any
  picker grouping. Once that PR merges, Astra owns the palette colour values and their scene art; Claude owns the rest
  of `theme.ts`.
- Neither agent edits a file the other owns at that moment. Need a change there: `orca orchestration ask` Nemo.

## Workstream 1: Claude (Opus 5.5): logic, entry points, tests

Owns: `src/theme.ts` (entries and logic), `src/themePicker.ts` (markup and logic), `src/home/cram.ts` (rebase of #55,
then entry and purpose wiring), `src/main.ts`, `index.html` header, a new `src/review/review.ts`, `src/home/home.ts`,
`src/home/calendar.ts`, `src/deadlines.ts`, `src/voiceDate.ts` if the paste parser needs it, `src/pro/pro.ts` (open on a
tab from the menu), `src/showcase.ts`, `src/tour.ts`, README, and tests (`tests/cram.cjs`, a new `tests/review.cjs` in
`run-all`, e2e/regression updates, a theme test that every palette passes contrast in light and dark).

PRs, in order (each: suites touched, then full `npm test` and both audits; merge after green CI by Nemo):
- **A. Themes**: the eight palettes and picker grouping, tests. Small; open it first so Astra can start on it.
- **B. Rebase #55** (`feature/cram-session`) onto main, resolve conflicts with #56, rerun `tests/cram.cjs` and the full
  suite, push that branch (never force-push main). Report, Nemo merges.
- **C. Review menu + cram for everyone + Paste from your AI**, on top of B.

## Workstream 2: Codex (GPT-6.3-Astra): the look only

Owns: the theme picker styles (`.th*` in `src/styles.css`), the palette colour values and scene art after PR A merges,
the cram screen styles (`.cr*`) after PR B merges, the Review menu / exam dates blocks after PR C merges, and
`tests/a11y.cjs` additions. Never game logic, markup or copy.

1. Now: polish the theme picker (cards, previews, sections, the locked Pro look).
2. After A: tune the eight new palettes and draw the three Pro scenes; every theme passes contrast light and dark.
3. After B and C: make the cram screen, the Review menu and the paste card look made.
4. Every screen at 390×844 and 1280×800, light and dark, all themes, reduced motion respected.

## Done means

All PRs pass `npm test` and both audits, are looked at in a browser at phone and desktop sizes in light and dark, merge
after green CI, and README is updated. When everything is merged, Nemo has `npm run sample` opened from main. Not
verified unless done for real: a real iPad, Apple Pencil, live Supabase.
