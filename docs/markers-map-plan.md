# Markers and marker map: plan

Goal
1. Marker notation: how markers look on notes. They should pop and feel crafted and a bit extravagant, while staying small and quick to read in the text. Astra does this; it is visuals only.
2. Marker map: keep the idea and its central elements, but make the design and visuals much better. If a clearly better way to show the map exists, build it.

Workstreams (they share no files)
- Astra (codex), notation: a new file src/editor/markers.css, plus one import line where the existing CSS imports live. It may override marker selectors already in src/styles.css from its own file, but must not edit styles.css. No logic, markup or test changes. If a hook is missing (for example a data attribute for a marker type), ask Nemo and don't add it yourself.
- Claude (claude), map: owns src/home/map.ts, a new src/home/map.css, any new helper modules under src/home/map*, and tests (tests/map*.cjs). Writes this plan into the repo as docs/markers-map-plan.md, with a short paragraph on the map design it chose and why. Gives the map a stable, documented class/data-attribute hook list at the top of map.ts, so Astra can do a visual pass on the map afterwards.
- Phase 2: after the map PR merges, Astra does a visual pass on the map, staying in src/home/map.css.

Rules
- Ease is the point: the map needs no setup, adds no new way to make markers, and clutters nothing.
- Never open LiveBoard in Vinayak's browser: no npm run sample, headless checks only.
- Contrast holds in every theme, light and dark. Respect reduced motion. Touch targets are 44px.
- Run the suites you touch, the full npm test and both audits, and check 1280 and 390 in light and dark.
- Commit only as Vinayak Menon <26menonv@gmail.com> with no agent attribution. Open a PR to main and own it until CI (test, classroom, Vercel) is green.

Done means
- Every marker type looks distinct and appealing on notes, in all themes.
- The map is redesigned, with tests.
- Both PRs are merged.
- The sample is opened once at the end.

## The first map design (Claude), replaced by the ink garden and then by the constellations below

What a student uses the map for: seeing at a glance how much is learned, finding what is still shaky, and getting to
it in one tap. The old map drew every marker as a star scattered along a constellation per note, which looked lovely
but didn't answer those questions: positions said nothing, the 320 stars it could draw were all the same kind of dot
at a glance, nothing could be reached by keyboard or screen reader, and on a phone the stars were too small to tap.

**Chosen: clusters you can zoom into, with open and settled markers kept apart, and a short "look at next" trail.**
It stays a night sky, so the map still grows out of the small sky chart on the home page. Each note is now a cluster
sized by how many markers it holds, inside a soft region for its course, so where the work is shows at a glance.
Inside a cluster the open markers (unsure, getting it, due, an unresolved question) sit bright in the core and the
settled ones (mastered, understood, closed out) sit quietly around the rim, whose arc fills with the share already
settled. Tap a cluster to glide into it (and the side column lists its markers, open first), tap a star to jump to
that marker in its note; drag, pinch or scroll to move around. A dotted trail with numbered stars links the five open
markers most worth a look before an exam (due, unsure, unresolved questions first), and the same five sit at the top of
the side column. We picked clustering plus the open/settled split as the core because it answers "where am I shaky?"
without reading anything, and folded in zoom, tap-to-jump and the next-up path because each is one tap and needs no
setup; a terrain metaphor would have meant more drawing for the same information.

How it's built
- `src/home/mapModel.ts`: pure logic (open vs settled, urgency, the next-up walk, grouping, circle packing shaped to
  the screen, camera math, tap hits and arrow-key steps). Tested in `tests/map-model.cjs`.
- `src/home/map.ts`: the view. HTML buttons positioned on a world layer moved by one CSS transform (`--x`, `--y`, `--k`,
  registered with `@property` so zooms glide); labels and strokes divide by `--k` to stay screen-sized and fade in once
  a cluster is big enough. Taps are hit-tested in map space, so a tap near a small star finds it. The style hook list is
  at the top of the file. Tested in `tests/map.cjs` (540 markers, mouse, touch, Pencil, keyboard, 1280 and 390, light
  and dark, axe).
- `src/home/map.css`: base styling only, for Astra's visual pass.
- Accessibility: the map is one tab stop with roving focus; arrows move between clusters (or the stars of the open
  note), Enter looks inside or opens, Escape steps back out and then closes. Every cluster and star has a spoken name,
  zooms are announced, and the side column lists the same markers as plain buttons.
- Nothing to set up and no new way to make markers. The map never grades anything: "settled" is the student's own
  status, recall result or close-out.

## The ink garden, replaced by the constellations below

Vinayak liked grouping a note's markers together but not how the clusters looked. Of three directions drawn as mockups
they picked the ink garden, because it uses the same grouping and lets the shape say something.

**Each note is a plant with its name at the foot, each course a hill, each marker its own seal.** Open markers are bright
at the top in their own colours; learned ones turn into leaves in the course's colour; closed-out ones sit quietly at the
bottom. So a tall plant is a note with a lot marked, and a bright one still needs work. The sun stands behind the note to
look at next, with its question in a bubble, and numbers 2 to 5 mark the rest. The old side column is gone: the title row
has the count, and a note opens in place with every marker's words beside its seal.

Decisions
- **A plant keeps its place.** Courses and notes stand in the order they were first marked, and the layout uses only which
  notes exist, how many markers each has and the size of the screen. Learning, closing out or falling due changes the
  colours and which seal is at the tip, never where a plant stands. The title row keeps its height for the same reason.
- **One marker per note in the look-at-next five**, so each number stands on its own plant.
- **One seal size for the whole garden**, so a taller plant always means more markers. Only a note with more than 20
  markers may shrink its own seals or grow bushier.
- **Rows.** All the courses share one ridge if there's room for every name (84px each). Otherwise a course gets a row to
  itself, small courses share evenly when there are many, and a long course takes several rows. Rows that don't fit scroll,
  starting at the sun. On an upright screen (a phone, an iPad in portrait) the garden scrolls rather than shrink its seals
  below 21.5px: each row is only as tall as what grows in it, and the first screen ends with the next row peeking in. With several rows, or on a phone, the bubble moves into the title row.
- **Any course colour works.** Only its lightness is reined in for the ground, so white and black courses still make hills
  that names can be read on. Seals are a shade stronger than on the page, because they stand on hills and in front of a sun.
- **Taps.** On the whole map a seal opens its marker only if it's at least 44px; a smaller one opens its plant first. Inside
  a note every seal is at least 52px. A bushy plant straightens into one long stem, so each marker's words have room.
- **Not drawn any more:** links between markers and the tether from a page to its marker. A page is its own plant and says
  which note it came from when you open it.

How it's built
- `src/home/mapModel.ts`: what's open, what's next, the garden's layout, the zoom into a note, camera math and tap hits. No
  DOM. `tests/map-model.cjs`.
- `src/home/mapGarden.ts`: the markup for sky, hills and plants, shared by the full map and the small one on the home page.
  The seals come from `src/editor/markerInk.ts`.
- `src/home/map.ts`: opening and closing, camera, gestures, keyboard. The style hooks are listed at the top. `tests/map.cjs`.
- `src/home/map.css`: the look.
- Keyboard and screen readers: one tab stop. Left and right go note by note, up and down course by course, Enter opens a
  note, arrows go through its markers in order, Escape goes back. Courses are labelled groups, and everything has a name.
- Motion: plants grow in once, the one with the sun sways half a degree. With reduced motion nothing moves.

## The constellations (the map today)

Vinayak asked to go back to the original map, the star map that was live from 10 November to 20 December 2026, and to
improve on that. Other directions had been drawn as prototypes first (a list, a transit map, a next-step screen, rings)
and turned down. So this is the original again, with the weak spots listed above fixed.

**Kept from the original.** A night sky in every theme, light ones too. Every marker is a star in its type's colour, each
note a constellation in its course's colour, each course a patch of sky with its label at the bottom. The quiet column on
the right: percent learned (worked out the same way), by course, closed out, day streak, marked this week, due in 7 days.
The small sky on the home page grows into it.

**Changed**
- **Where a star stands means something.** Courses and notes stand in the order they were first marked, and a
  constellation runs left to right in the order its markers stand on the page (read from the note's own text, or the
  page and height on a PDF). Its bends come from the note's id. Nothing is saved: the same notes always give
  the same sky. Learning, closing out or falling due moves nothing. A new marker or note can make its neighbours shift
  over, since the sky shares out its room again.
- **Nothing collides.** Every note keeps clear of the others, so stars, names and labels never overlap or pile up at an edge.
- **One strand to a note, and no other lines.** The first version also drew every link as a white curve. Vinayak found it
  too busy ("the original one was much simpler and spread out, and one strand was connected"), so links are not drawn at
  all. Pointing at a star or tapping it opens its card, which lists what it's linked to, each one a way there; the linked
  stars stay bright and the rest dims. With a keyboard, Tab goes from a marker in an open note to those links.
- **Loose and spread out.** A strand drifts one way, leaning and bending differently for each note, and is put where it has
  the most empty sky around it. No strand crosses itself or another. Only a very long note (over 20 markers) may fold back.
- **Progress without relying on colour.** Outline, half, whole, ring with a tick. The line between two learned stars is
  thick and bright, and a constellation that's all learned gets a tick by its name.
- **Words.** Names are always shown, two lines at most. A star's words come up on hover, focus or tap, and a note opened up
  shows all of them, with the plain marker badges from the page.
- **One thing next**, ringed and tagged in the sky, with Open in note in the column (at the bottom on a small screen).
- **No cap.** Up to a full screen the sky fits itself to the screen; past that it scrolls and never shrinks its stars.
- **Fingers.** On a touch screen neighbouring stars stand about 54px apart, and a tap finds the nearest. The first tap shows, the second opens. On a phone it's
  one course at a time; links into another course are listed on the star's card and one tap goes there.
- **Left out on purpose:** the sky tilting with the pointer, twinkling due stars and most of the glow. The key in the
  corner is gone too; the column's counts show the same marks.

How it's built
- `src/home/mapModel.ts`: what's next, the order of things, the sky's layout, a note opened up, tap hits. No
  DOM. `tests/map-model.cjs`.
- `src/home/mapSky.ts`: gathers markers, notes and links, and draws the sky for the full map and the home page.
- `src/home/map.ts`: the view: column, card, zooming into a note, pointer, touch and keys. Style hooks are listed at the
  top. `tests/map.cjs`.
- `src/home/map.css`: the look. `src/home/sky.ts` is still the original drawing, used by Crew and Parents.
- Keyboard and screen readers: as in the garden. One tab stop; left and right go note by note, up and down course by
  course, Enter opens a note, arrows go through its markers, Escape goes back. A marker's spoken name includes its links.
- Motion: the sky opens out of the small chart and the constellations fade in once. With reduced motion nothing moves.
