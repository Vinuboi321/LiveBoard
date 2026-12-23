# LiveBoard's design system: what we found, the rules, and who does what next

The aim is that every screen feels like one product, with markers as the thing you notice. Nothing here adds a setting, a
gesture or a setup step. The marker look (`docs/markers-design.md`) is settled; the rest of the app is built around it.

The audit was done on December 22, 2026 on the sample notes, headless, at 1280 and 390, light and dark: 19 surfaces, and
twelve of them in 33 themes, light and dark, for contrast. "Fixed" means fixed in the PR that added this file.

## Findings, most important first

1. **Notices sat on top of dialogs.** A session summary or an update showed over Settings and Search; a challenge showed over
   Pro and Crew. There were 52 different z-indexes from -1 to 2200, each picked to beat the last one. *Fixed: one scale.*
2. **The marker card's resize corner took the tap meant for its ×,** on a mouse and on a finger. The same clash was patched for
   ••• in #87 by moving the button. *Fixed: the head's buttons lie over the handles.*
3. **A toast was hidden behind New note, the focus chips and Compare.** *Fixed.* A folder's shelf also had the edge tabs drawn over
   it, which the map had already worked around for itself. *Fixed for both.*
4. **Unreadable text on screens the accessibility suite never opens.** Course folders failed in every theme (3.1:1 at worst),
   the calendar's "to recall" counts in 41 of 66 (1.7:1 at worst), its past days in 28, a live lesson's label in 33, and
   "2 to recall" under a folder was yellow on white. *Fixed, and `tests/a11y.cjs` opens these screens in every theme now.*
   Still open, over gradients the checker can't measure: Recall's white-on-orange "Show answer" and its faint "0 of 5 key ideas" (B).
5. **Close was five different buttons:** a bare 24px ×, 32, 36, 38 and 40px circles, none with a 44px target. *Fixed: one button.*
   The map, the shelf and Cram keep a labelled "Close" pill, since they are full views rather than sheets.
6. **Small touch targets.** At 390: Focus's switches (34x20) and chips (28 tall), Crew's goal steppers (26) and tabs (30), the
   calendar's note links (21) and kind picker (27), the search filter (13), Classes' Leave (23). `.btn` is *fixed*; the rest are listed
   by workstream below.
7. **Too many near-identical values:** 81 corner radii, 332 shadows, 92 type sizes, 53 spacings, 83 durations, 50 easings, 116
   raw rgba colours. Sixteen scrims used thirteen recipes. *Scrims, dialogs, menus and notices now share tokens; the rest moves over
   a file at a time.*
8. **Small print is too small.** 9px to 10.5px type appears in about 80 rules, mostly uppercase mono labels.
9. **Two notices land in the same corner.** A pop quiz overlaps a live lesson when the lesson's text wraps; on a phone every notice shares one spot.
   *Fixed: one tray (`src/notices.ts`) stacks them by urgency, one at a time on a phone.*
10. **`src/styles.css` was 3,600 lines in the order things were built** (now split, see Workstreams)**.** One component can be styled in three places (the home top
    line in four), and 90 `!important`s hold it together.
11. **Emoji stand in for icons** on Review's tiles, beside drawn icons everywhere else.
12. **On a phone the format bar is four rows tall,** so a note's first words start halfway down the screen.

## Tokens (`src/tokens.css`)

Themes own colour. Tokens own everything else and are built on the theme's variables, so a new theme needs no work here.

**Colour roles** (already in every theme)

| Role | Variable | For |
| --- | --- | --- |
| Page, surface | `--desk`, `--paper` | the room, and anything lying in it |
| Text, quiet text, hairline | `--ink`, `--muted`, `--line` | `--muted` only on `--desk` or `--paper`; on a tint, mix it 80% with `--ink` |
| Action | `--cobalt` with `--oncobalt` | the one main button, links, focus rings |
| Good, bad | `--good`, `--bad` | as text, mix 72% to 80% with `--ink` |
| Marker types | `--t-*`, read through `--tc` | markers and what belongs to one, nothing else |
| Decoration | `--g1`…`--g7`, `--mark` | fills and lines. Never text as they are: mix 45% with `--ink` |

**Layers:** `--z-peek`, `--z-float`, `--z-tab`, `--z-view`, `--z-card`, `--z-notice`, `--z-pop`, `--z-dialog`, `--z-toast`,
`--z-tour`, `--z-cover`, `--z-spark`. Inside one component use a small number, under 100. Dialogs share a layer, so the one opened
last is on top. The home dial still uses 100 to 620 inside the page; workstream A puts those in a layer of their own.

**Space** `--s-1`…`--s-8` (4 to 32px). **Corners** `--r-control` 10, `--r-card` 14, `--r-pop` 18, `--r-dialog` 26, `--r-round`.
**Lift** `--shadow` at rest, then `--lift-pop`, `--lift-notice`, `--lift-dialog`. **Scrims** `--scrim` with `--scrim-blur`, and
`--scrim-dim`. **Type** `--fs-print` 11 (the floor), `--fs-label` 12.5, `--fs-control` 14, `--fs-body` 15, `--fs-h3` 17,
`--fs-h2` 21, `--fs-h1` 26. **Motion** `--t-press`, `--t-state`, `--t-arrive`, `--ease`, `--ease-spring`. **Touch** `--tap` 44px.

## Component rules

- **Button (`.btn`).** One main button (`.primary`) in a view. 44px tall under a finger. Darkens on hover, gives slightly when pressed.
- **Close.** The round 36px button with a 44px target, top right. No ring inside the marker card and notices.
- **Chip.** Round. Says something or picks one of a few; if it does something, it's a button.
- **Card.** `--paper`, a hairline, `--r-card`, `--shadow`. Colour comes from the course or the marker type, not from the card.
- **Pop-up.** Opens from a button and points to it: `--z-pop`, `--lift-pop`, no scrim.
- **Dialog.** A place you go into (Focus, Calendar, Pro, Crew, Cram) uses `--scrim` and its blur; a quick question or a side
  sheet uses `--scrim-dim`. `--r-dialog`, `--lift-dialog`, `--z-dialog`. Recall and Courses slide in and keep the notes
  faintly visible behind; that is deliberate.
- **Notice.** Waits until it's answered: `--z-notice`, under dialogs, at the bottom. **Toast.** Goes by itself: `--z-toast`,
  over everything, never the only place something important is said.
- **Input.** `--r-control`, 16px type under a finger (so iOS doesn't zoom), `--cobalt` focus ring.
- **Empty state.** One plain sentence and the one thing to do next.
- **Motion.** Springs for things you place or pull; panels ease. Every animation has a reduced-motion rule.
- **The top line on the home page is small and faint on purpose.** Leave it.
- `--p` is a registered plain number. Never use that name for a percentage.

## Workstreams

The learning map (`src/home/map.ts`, `src/home/map.css`, `src/home/mapModel.ts`, `src/home/mapGarden.ts`) was redesigned separately (PR #90), so no
workstream touches it. The old map's side column rules are gone (A).

They share no files, so they can run at the same time. `src/styles.css` was cut up first, without changing a rule, so that each has
its own stylesheet. They load in this order, right after `src/styles.css`: `src/home/home.css`, `src/editor/note.css`, `src/study.css`,
`src/people.css`. Between two rules that count the same the later file wins, so a rule may only move between files if nothing it could meet
on one element ends up on its other side. A few rules stayed in `src/styles.css` for that reason, next to the shared parts and the themes.
`src/styles.css` belongs to A: B and C ask A for a change there, or write it in their own file. The Recall sheet is split the same way: B has
its look (`src/study.css`), A its markup (`src/home/home.ts`).

**A. Home and the note** (done)**.** `src/styles.css`, `src/tokens.css`, `src/home/home.css` and `src/editor/note.css`, `src/home/home.ts`,
`src/home/bezel.ts`, `src/home/shelf.ts`, `src/home/folders.ts`, `src/editor/noteView.ts`,
`src/editor/formatBar.ts`, `src/editor/markerBox.ts`, `src/editor/markers.css`, `tests/layers.cjs`. The dial
in a layer of its own; a one-row format bar on phones; the top line's four sets of rules made into one; empty home and
empty note. *Done when* a new student's home and first note look finished at 390 and 1280; the note's first line is in the top third
of a phone screen; `styles.css` holds only the base, the themes and shared components.
What changed: wherever a dot stood in for a marker on home and in the note (cards, the hub, the margin, the pin), its own seal is drawn
(`.homeseal`, `sealRow`); the dial is one layer (`z-index: 6`) with the map's sun behind it; phones and short windows are checked by
`tests/small-screens.cjs`. `src/home/sky.ts` stays: Crew and Parents still draw with it, so its rules stay too.

**B. Sheets and study.** `src/study.css` (Focus, Recall, Calendar, Courses, Cram, Search), `src/session.ts`,
`src/home/calendar.ts`, `src/home/rotunda.ts`, `src/home/cram.ts`, `src/search.ts`, `src/review/`, `src/pro/`, `src/icons.ts`, `tests/a11y.cjs`. One sheet header; one
segmented control and one switch in place of five; drawn icons for Review's tiles; 44px targets in Focus, Calendar and Search; raw colours,
radii and shadows replaced by tokens. *Done when* `tests/a11y.cjs` also opens Focus, Recall, Calendar, Courses, Search, Crew, Classes and the
marker card in every theme, light and dark, and passes; nothing in these files is under 11px or under 44px to a finger.
*Built.* The sheets share the learning map's scenery: `--sky`, `--sun` and `--quiet` (words over them) are set once at the top of
`src/study.css`, and `--hill` takes the course's colour. Words on scenery are `--ink` or `--quiet`, never `--muted`. A marker listed outside a
note is drawn with `sealOf` / `sealRow` (`src/icons.ts`). `tests/sheets.cjs` checks sizes, targets and overflow.

**C. People, settings and notices.** `src/people.css` (Classes, Settings, Themes, notices), `src/friends/`, `src/settings.ts`,
`src/themePicker.ts`, `src/devSwitch.ts`, `src/home/classes.ts`, `src/home/liveNotice.ts`, `src/paperPicker.ts`, `src/feedbackSheet.css`, new `tests/notices.cjs`. One
place where notices stack, one at a time on a phone; Settings grouped with the common things first and course rows that fit a phone;
Crew's small controls at 44px; empty Classes and Crew. *Done when* two notices at once never overlap at either size, a course's name is readable
in Settings at 390, and Crew, Classes and Settings use only shared components.

Every workstream: contrast holds in every theme, light and dark; reduced motion is respected; nothing shifts as it loads; the built CSS is no
larger than when it started; `tests/layers.cjs` passes.

### Bugs from the visual QA sweep (December 22, 2026), by the workstream that owns the files

Each workstream fixes its own in the first commits of its own PR, before anything else. There is no separate PR for them.

- **A:** the marker card loses its editor and foot in landscape; the empty dial's "New folder" over the hub; the latest marker's label off
  the left edge on phones; 44px targets for the header, format bar, edge tabs and folder colours. Fixed, each with a check in `tests/small-screens.cjs`.
- **B:** Marker Rush's question and answers apart in landscape; a long search term running out of the no-results sheet; the calendar's arrows
  under 44px.
- **C:** a course name cut to four letters in Settings at 375; a quiz notice over a live lesson; the DEV button over Settings' backup button.
- **Not in a workstream:** the map's legend over a course name. It goes with the map's own redesign.
