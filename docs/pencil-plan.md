# Apple Pencil first

The owner's words: "writing on an ipad with an apple pencil is still very poor. resting your hand on the screen with a marker open
causes it to close and a bunch of other errors and bugs that make it hard to write. I want priority to be free hand writing with the
apple pencil on a note, and then think of how it would make it easy for a user to switch if they wanted to use the apple pencil
transcribe feature instead of free writing."

## Part 1: freehand writing that just works

- **A resting hand does nothing.** While the pencil is down, hovering or was just used, touches never close a card, unlock the text,
  place or select anything, open a menu, zoom, scroll or end the stroke. A palm often lands first, so a touch's effect waits for a clean
  tap: small, short, still, alone, no pencil near. Big contacts are palms.
- **Fingers on purpose still work:** scroll, tap to type, two fingers, tap a marker, close a card by tapping outside (by pencil too when
  that's clearly meant). Writing beside an open card doesn't close it.
- **No lost ink:** a cancelled touch, a second pointer or a system gesture keeps what was drawn.
- **The line follows the pencil:** coalesced and predicted points, only the new part drawn, nothing measured per move, saving afterwards.
- **Everything is caught,** first strokes and quick dots included, right to the page's edges, under the last line, on blank pages, PDF
  pages and pages opened from a marker. The page grows as you near the bottom.
- **Ink stays put** through rotating, Split View, coming back from the background, and undo.
- **The pen bar is calm:** pen, highlighter, eraser, undo and the switch; the rest behind one button. It remembers where it was put.

## Part 2: Ink or Text

One switch on the pen bar, one tap each way, always showing its side, remembered per device, Ink by default. Text uses iPadOS Scribble. It
replaces the old Transcribe entry. Handwriting is never sent to a server to be read.

## Part 3: proof from a real iPad

`tests/pencil.cjs` replays palm sequences. `?pencillog=1` adds a recorder (event types, timing, contact size, what the app did; never
words, ink or positions), on the device only, with Copy.

## Who owns what

Pencil: `ink.ts`, `markerBox.ts`, `palm.ts`, `pencilLog.ts`, `pencil.css` (all in `src/editor/`), `tests/ink.cjs`, `tests/pencil.cjs`. The
note's layout (`noteView.ts`, `note.css`) sets `--note-top` and `--note-bottom` on `.paper` for the room its own bars take, safe areas
included; the pen bar reads them, 0px if unset.
