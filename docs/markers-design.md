# How markers look on a note

Markers are what makes LiveBoard different, so they should be the thing on the page a student notices. They are still
small marks inside the text: nothing here adds a gesture, a setting or a second way to do something.

## The idea: a marker is one drop of ink

| Status | The words | The seal after them |
| --- | --- | --- |
| Unsure | soaked in the type's colour | an empty outline |
| Getting it | half the ink has drained | half full |
| Mastered | only the type's line is left | full |
| Closed out | a faint line | a thin outline with a tick |

The ink moves out of the words and into the seal as the point is learned. Two things follow. Progress shows in the text
itself, without reading a number. And the page gets calmer the more you know: what is still bright is what to study. Before,
every status had the same highlight and only a 12px dot changed, so a mastered page was as loud as a new one.

## Seven types, told apart without colour

Each type has its own outline and its own line under the words:

| Type | Seal | Line |
| --- | --- | --- |
| Writing | a drop of ink with a nib | solid |
| Question | a speech bubble | wavy |
| Explanation | a spark | double |
| Math | a square of graph paper with Σ | a ruler's edge |
| Visual | an aperture with a picture | dashed |
| Link | a link of a chain | dash and dot |
| Reminder | a bell | dotted |

The signs match the ones on the learning map.

## Moments

- **Placing.** The ink runs along the words, across line breaks in reading order, then the seal drops onto the end and
  a few drops jump. About a second, once, and only for the new marker; the others hold still (they all used to replay).
- **Changing status.** The words drain while the seal fills. Mastering rings the seal once; closing out writes the tick.
- **Pointing.** The words and their seal light up together, whichever one you point at or tab to.
- **Open.** The marker whose card is open stays lit on the page, so it's clear what the card belongs to.
- With reduced motion there is none of this, only the end result.

## The card

The passage at the top is drawn as it is on the page, beside the marker's own seal, larger. The status choices are the
same seal empty, half and full, and the type menu shows each type's seal. Buttons use a deeper or lighter shade of the type's
colour instead of white on the raw colour, which was too faint for amber and teal.

## Decisions worth knowing

- **Colour.** The type's colour leans 10% to the theme's accent. For lines and seals only its lightness is moved, until it
  stands out from the sheet, so amber stays amber. Older browsers mix it with the ink colour instead. Blueprint, a mid
  blue, gets less ink. `tests/markers.cjs` checks every theme, light and dark, and every sheet.
- **No movement in the text.** The pin takes the same 18px it always did and the seal is drawn over it. It is now a plain
  inline box, so a line can't break beside it: a seal never starts a line and a full stop after it never drops alone.
- **Speed.** The look of the marked words comes from one small stylesheet keyed by marker id. The app used to also set
  attributes on those spans, which made ProseMirror redraw the whole note, twice, on every marker change. It no longer
  does. Past 80 marks, opening a note shows them settled instead of drawing them all in.
- **Print and PDF.** Seals now print (they were hidden, and every passage was the same yellow). Tints show how unsure each
  point is, and the waves and patterns become plain lines, because some PDF viewers don't draw them. A marker placed freely
  on the page is still left out, since its place depends on the screen's width.
- **Nothing stored changed.** It is all worked out from a marker's type, status and close-out date.

## Where it lives

- `src/editor/markerInk.ts`: the shapes, spoken names, and when a marker counts as just placed.
- `src/editor/markers.css`: colours, lines, motion, the card's parts and print.
- `src/editor/extensions.ts`: `paintPin`, `setOpenMarker` and the per-marker stylesheet.
- `tests/markers.cjs`: all of the above, headless.
