# How markers look on a note

Markers are what makes LiveBoard different, so they should be the thing on the page a student notices. They are still
small marks inside the text: nothing here adds a gesture, a setting or a second way to do something.

## The idea: a marker is one line

A line runs under the words and, without lifting the pen, goes on into the sign of the marker's type. As the student learns
the point, the ink gets along the line. Once it's known, it fills the sign.

| Status | The line under the words | The sign |
| --- | --- | --- |
| Unsure | thin | thin |
| Getting it | thick for just over half of its length | thin (the ink is still on its way) |
| Mastered | thick all along | thick |
| Closed out | a hairline | a thin tick |

Away from the words (the margin, note cards, lists, the map) there is only the sign, so the sign carries all of it: thin
when unsure, thick for the first part of its stroke when getting it, thick all through when mastered.

## Seven types, told apart without colour

| Type | Sign |
| --- | --- |
| Writing | a loop of handwriting |
| Question | a question mark |
| Explanation | a star in five strokes |
| Math | Σ |
| Visual | a frame with something in it |
| Link | a knot |
| Reminder | a clock |

Every sign is one stroke on a 24 by 24 grid that starts at 0,21, which is where the line under the words ends. There is one
drawing function, `sealSVG`, and everything that shows a marker uses it.

## Where the line goes

- It sits below the letters that hang down (g, j, p, q, y), in headings and lists too. That room is padding on words in a
  line, which moves nothing.
- Wrapped passages carry one line on in reading order. If bold words or a new paragraph split a passage into pieces, the ink
  goes on from one piece to the next.
- Where two markers overlap, the outer one's line runs 4px under the inner one's.
- The sign takes the 18px a pin always took and is drawn over it, so old notes break their lines and pages where they did.
  It is a plain inline box: a sign never starts a line, and a full stop after it never drops alone.

## The margin

One sign for each line of the page: the least known of the markers on it, with a count if there are several. Pressing it
opens that one; pressing again goes on to the next on the line. The count under the title says how many markers the note
has and how many are mastered. (There used to be a row of every marker under the title. It was a picture; nothing in it
could be pressed.)

## The map

The garden's signs are bolder: strokes about 1.7 times as heavy as on a page and a stronger shade. An edge in a pale
tint of the marker's own colour follows the stroke, so it stands clear of the stem, the sun and the hills without a tile
behind it. Free markers and markers on a PDF have the same edge in the paper's colour.

On a PDF the words can't move over to make room, so the sign is sized to the page's own words and hangs in the gap
below them. The stroke turns down at the end of the line to reach it (`.pdfturn`), so it is still one stroke.

## Moments

Real springs, short, each played once, and nothing loops. With reduced motion there is only the end result.

- **Made.** The line runs along the words and on into its sign, and the sign settles. The other markers hold still.
- **Pointed at.** The line gives like a string where it's touched, and the sign lifts.
- **Pressed.** Both stay down while it's held.
- **Opened.** The line gives the other way, the card springs out of the sign, and the words keep a light tint while it's open.
- **Mastered.** The ink runs to the end of the line and on into the sign, which jumps once.

The line on the page is a background, so while it moves an overlay is drawn in its place (`pluck.ts`). Typing, resizing or
pointing at another marker drops it at once.

## Decisions worth knowing

- **Colour.** The type's colour leans 10% to the theme's accent, and only its lightness is moved until it stands out from
  the sheet, so amber stays amber. Older browsers mix it with the ink colour instead. `tests/markers.cjs` checks every theme,
  light and dark, and every sheet.
- **Quieter surroundings.** The note's header is in ink and paper: Return to dial, the menu's ring, the page's top edge and
  the Format bar lost their colours, so the colour on the page is the markers. The Marker button is the one solid button.
- **Speed.** What a marker looks like is set by class on its span, so spans that look alike share one computed style. The
  editor is told those attributes are ours (`addMarkView`), otherwise it would redraw the note for each. With 300 markers a
  note opens, types and scrolls faster than it did with the seals before this.
- **Print.** Lines and signs print, a shade darker. A marker placed freely on the page is still left out, since its place
  depends on the screen's width.
- **Nothing stored changed.** It is all worked out from a marker's type, status and close-out date.

## Where it lives

- `src/editor/markerInk.ts`: the shapes, spoken names, and when a marker counts as just placed.
- `src/editor/markers.css`: colours, weights, motion, the margin, the card's parts and print.
- `src/editor/extensions.ts`: `paintPin`, `setOpenMarker`, and how split and overlapping passages are settled.
- `src/editor/pluck.ts`: the line's give.
- `tests/markers.cjs`: all of the above, headless (`WEBKIT=1` adds Safari's engine).
