# How markers look on a note

Markers are what makes LiveBoard different, so a student should spot them at once and then get on with reading. They are
ordinary, placed markers: a highlight on the words and a badge after them. Two richer looks came before this one (ink seals,
then one line running into a sign). Both were cleverer than they were clear. If a change here seems decorated, make it plainer.

## The look

- **On the words:** one soft, even highlight in the type's colour. It's the same however well the point is known, and
  fainter once the marker is closed out.
- **Right after the words:** one small round badge with the type's icon. Every badge has the same shape, size and place.

| Type | Icon |
| --- | --- |
| Writing | pencil |
| Question | question mark |
| Explanation | light bulb |
| Math | Σ |
| Visual | picture |
| Link | chain |
| Reminder | bell |

| Status | The badge |
| --- | --- |
| Unsure | an outline |
| Getting it | its left half filled |
| Mastered | solid, with the icon in white |
| Closed out | an outline with a tick in place of the icon |

Mastered keeps its type's icon, so a tick means one thing only: closed out.

There is one drawing function, `sealSVG`, and everything that shows a marker uses it: the page, the margin, the card, the
dial, note cards, lists, Review, Recall, games, the map, print and export.

Where an answer shows the sentence it came from ("In your note", in Recall and cramming), the words asked for have the
same highlight, in the marker's own colour. Green there would read as "right".

## Where the badge goes

- On the text line, level with the highlight and no taller than it. It touches no letter or full stop.
- It takes the 18px a pin always took, so old notes break their lines and pages where they did, and a change of status
  moves nothing. It is a plain inline box: a badge never starts a line, and a full stop after it never drops alone.
- Where two markers overlap, each keeps its own highlight and its own badge.
- On a PDF the words can't move over to make room, so the badge stands on the top right corner of the highlight. Free
  markers sit where they were put.

## The margin

One badge for each line of the page: the least known of the markers on it, with a count if there are several. Pressing it
opens that one; pressing again goes on to the next on the line. The count under the title says how many markers the note
has and how many are mastered.

## The map

The learning map is a night sky with a star for each marker (docs/markers-map-plan.md). A note opened up there shows the same
badges as on the page.

## Moments

Small, quick springs, each played once. Nothing stretches, loops or draws itself. With reduced motion there are none.

- **Made.** The badge pops in. The other markers hold still.
- **Pointed at or pressed.** The highlight deepens a little and the badge grows or dips a little.
- **Opened.** The words stay a shade deeper while the card is open.
- **Mastered or closed out.** The badge pops once.

## Decisions worth knowing

- **Colour.** The highlight and badge use the type's own colour, not mixed with the theme's: mixed, question and reminder
  looked alike. Only the badge's lightness is moved until it stands out from the sheet. On the blueprint sheet an open
  marker's highlight deepens less, so its words stay readable. `tests/markers.cjs` checks every theme, light and dark, and
  every sheet.
- **Quieter surroundings.** The note's header is in ink and paper, so the colour on the page is the markers. The Marker
  button is the one solid button.
- **Speed.** What a marker looks like is set by class and `data-type` on its span, so spans that look alike share one
  computed style. The editor is told those attributes are ours (`addMarkView`), otherwise it would redraw the note for each.
- **Print.** Highlights and badges print. A marker placed freely on the page is still left out, since its place depends on
  the screen's width.
- **Nothing stored changed.** It is all worked out from a marker's type, status and close-out date.

## Where it lives

- `src/editor/markerInk.ts`: the icons, the badge, spoken names, and when a marker counts as just placed.
- `src/editor/markers.css`: colours, the badge's states, motion, the margin, the card's parts and print.
- `src/editor/extensions.ts`: `paintPin`, `setOpenMarker`, and how marked words get their classes.
- `src/editor/pdfPages.ts`: markers on a PDF page.
- `tests/markers.cjs`: all of the above, headless (`WEBKIT=1` adds Safari's engine).
