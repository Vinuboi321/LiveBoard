# Focus drift: drift becomes a marker

Chosen by Vinayak. Logic, wiring and tests: Claude Code (this branch). Visual pass: Astra (Codex), after this merges.

## The idea

During a Focus session, when attention slips, LiveBoard quietly drops a **Lost me here** marker at the passage the
student was on. At the end, the summary shows where in the note attention went, and those passages go first into the
exit ticket and into Recall. Other timers count minutes; this one shows which part of the material lost you. No setup:
it is a Focus option, on by default.

## Signals (src/focusDrift.ts)

Only while a focus block is running (not paused, not a break) and a note is open in the editor.

| Signal | Threshold (constant) | Where the marker goes |
| --- | --- | --- |
| Page hidden or window blurred | `AWAY_MS` = 20 s | the passage in view when the page was hidden or blurred |
| No scroll, key, pointer, pen or wheel input | `IDLE_MS` = 90 s | the passage in view at the last input |

- A drift is decided when the episode **ends** (the student comes back, the focus block ends, the session ends or is
  paused, or the note closes), counting only the time inside the focus block. So it is never decided before the
  threshold and never during a break.
- "The passage in view" is the text block under a reading line a third of the way down the note's scroller
  (`readingSpot()` in the note view), snapshotted at every input and at the moment the page is hidden or blurred.
- One drift per passage per session. Drifts that start within `MERGE_MS` (2 min) of the last one's end are the same
  drift (no second marker).

## The marker

The existing Lost me here path (`captureLost` in `src/editor/noteView.ts`) is pulled into one function used by both
the menu tile and drift. The thread entry is `{ role: "user", text: LOST, at, from: "focus" }`; the Journey shows
"You drifted here during Focus" for it, and a new marker's recall question says so. If the passage already has a marker
it is reused, exactly as Lost me here does; Undo puts that marker back as it was (and removes the pin and the marker if
drift made it).

## Coming back

A small status chip, "Marked where you drifted · Undo", for 8 seconds (`role="status"`, polite). No modal, no sound,
no focus move. Hold alerts and Quiet screen are untouched.

## The end of the session

- A **Where you drifted** strip in the summary: per note, a thin bar for the note's length with a dot per drift at
  its place in the note, each a button that opens the note at that marker; and a count. Nothing drifted: "No drift
  noticed. You stayed with it."
- The exit ticket lists drift markers first, then the rest placed in the session.

## Option and privacy

"Notice drift" in Focus → While it runs, on by default, saved with the other options (`lb-focus-plan`). One line under
it: "Works on this device. The markers sync like any other; nothing else about drift leaves it." Drift times and the
count live only in the running session (`lb-focus-run`, localStorage) and are never written to the profile (`Meta`),
`focusLog` or the parents' counts.

## Files

`src/focusDrift.ts` (new: detection, chip, summary strip, markup hooks documented at the top), `src/session.ts`
(option, wiring, summary, exit ticket order), `src/editor/noteView.ts` (the shared Lost me here function and the
`readingSpot` host), `src/editor/journey.ts` (one line for the Focus tag), `src/types.ts` (`ThreadMsg.from`),
`src/styles.css` (plain block at the end), `tests/focusDrift.cjs` (+ `tests/run-all.cjs`), README Focus paragraph.

## Tests (tests/focusDrift.cjs, fake clock)

Each signal at its threshold and not before; nothing in a break, while paused or outside Focus; placement uses the
position when attention left; merge and one per passage; Undo removes the marker; the option off means no detection;
summary strip and exit ticket order; no drift in the synced profile.
