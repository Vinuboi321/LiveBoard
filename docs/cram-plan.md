# Cram: open it to everyone, and make it the tool people actually cram with

Two agents work on this at the same time, in separate Orca worktrees. Each owns its files; the shared contract
below is already on `main`, so neither needs the other's branch to build.

## Why

Cram (`src/home/cram.ts`) is a solid start: pick weak spots or everything, pick notes, a length, optional generated
questions, then one question at a time with Again / Almost / Got it. But it only exists for the **student** role
(`home.ts` hides exams and cram from everyone else), it's a fixed queue that doesn't react to how the sitting is
going, and it ends with a summary rather than a plan. People cramming want: start in one tap, the hard stuff first
and again until it sticks, variety so it doesn't feel like flashcards, a feeling of progress, and a clear "what now"
up to the day it counts.

## Shared contract (already on main)

`openCram(o)` takes two optional fields in `Opts`:

- `purpose?: "exam" | "goal"`: default `"exam"` (a student's course exam). `"goal"` is anything an individual is
  getting ready for (a certification, an interview, a driving test, a talk).
- `goalName?: string`: what it's called in their words, e.g. "AWS exam", "the interview". Shown in copy instead of
  "your exam" when `purpose` is `"goal"`.

The deadline itself is the course's existing `examDate` (YYYY-MM-DD or null), for both purposes, so no schema change
is needed.

## Workstream A: Cram for individuals (Claude Code)

Owns: `src/home/home.ts` (entry points and gating only), `src/deadlines.ts`, `src/study.ts` (only `upcomingExams`
or a sibling), `src/settings.ts` (the date field's wording), `src/role.ts` copy, `src/tour.ts` if a step mentions
cram, and their tests. Does **not** edit `src/home/cram.ts` beyond what the contract needs.

1. Individuals can set "getting ready for" a date on a notebook (the course's `examDate`) with a name for it, in
   one step where they already manage notebooks/courses. No new screen.
2. The home chip, calendar entry and "Cram" button appear for individuals too, worded as their goal ("AWS exam in
   5 days", "Get ready"), never "exam"/"class" unless that's what they called it.
3. Individuals without a date can still cram any notebook from where they'd look for it (one obvious entry, no
   clutter on the dial).
4. Students are unchanged. Teachers and parents don't get cram.
5. Tests: e2e/regression checks for the individual entry points, wording and that students' flow is untouched.

## Workstream B: A better cram session (Codex)

Owns: `src/home/cram.ts`, its CSS (the `.cramscreen` / `.cr*` rules in `src/styles.css`; add new rules in a
clearly marked block), `src/ai.ts` `askQuiz` and the `quiz` action in `api/marker.ts` if needed, `src/pro/deck.ts`
only if `localQuestions` changes signature, and cram tests (new `tests/cram.cjs`, added to `tests/run-all.cjs`).

Keep setup to one tap: a "Start" with a smart default (weak spots first, sized to the time left before the date),
with the current options still there for those who want them. Then make the sitting itself work harder:

1. Adaptive order: missed items come back after a short gap (not immediately, not only at the end); items answered
   fast and right drop out early; mix notes/topics (interleaving) instead of one note at a time.
2. Variety: short answer, multiple choice, fill-in-the-blank, "explain it in a sentence" (graded by the AI when
   signed in, compared on the device otherwise), and reverse questions (answer → term). AI-made questions stay
   grounded in the student's own notes and show where they came from.
3. Momentum: a visible progress bar for the sitting, a streak of correct answers, "N to go", and a short sprint
   mode (e.g. 5 minutes) for a quick hit. Keep it calm, no confetti noise.
4. An ending that tells you what to do next: what's now solid, what's still shaky (with a tap to open that note at
   that marker), and a short plan to the date ("10 minutes a day; tomorrow: these 6").
5. Honour `purpose` / `goalName` in every line of copy.
6. Unchanged: only the first answer to a marker's question moves its mastery and schedule; generated questions never
   touch the schedule; AI fails closed (device questions when it isn't available).
7. Tests in `tests/cram.cjs`: one-tap start, adaptive re-ask, each question kind, the ending's plan, purpose wording,
   and the mastery rule above.

## Done means

Both PRs pass `npm test` and the audits, are checked by eye at desktop and phone sizes in light and dark, update the
README's cram paragraph, and merge after green CI. Whoever merges second rebases on `main` and re-runs the suites.
