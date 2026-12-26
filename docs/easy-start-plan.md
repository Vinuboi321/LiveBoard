# Room for the note, and an easy start

Two changes, two pull requests, in this order. The owner's words are quoted; the rest is how they were taken.

## 1. A note takes the whole screen

> Once a user is in a note, it should focus into the note, and push all the other icons and features slightly off
> screen, like other note apps. The note should take up the whole page almost and connect to the edges of the screen.

- The page is one sheet that reaches the edges: no desk, no card inside a card, no frame. Its colour and paper run edge
  to edge. Text keeps a comfortable line length in the middle on wide screens; ink can use the whole sheet.
- One slim bar stays: back to the dial, the note's name once scrolled, and Marker with its menu. The app's top line waits
  just off screen behind a small tab, by tap, by mouse at the top edge and by keyboard. A running Focus timer stays.
- The Format bar shows while there is text to work on, and leaves for reading and for the pencil. Title, course and Menu
  belong to the page and scroll away with it. No bar moves the words.
- The same for PDF notes and pages opened from a marker.
- Ink drawn before the change still sits on its words at every width.

Files: `src/editor/noteBar.ts`, `src/editor/page.css`, `noteView.ts`, `pageLayout.ts`. Check: `tests/note-space.cjs`.

`.paper` sets `--note-top` and `--note-bottom` (safe areas included): the room the note's own bars take. The pencil's bar
reads them, with 0px when they aren't there.

## 2. A clear way to start

> As a new user, a lot of feedback entails there's a lot going on, and they don't know how to get started after the
> tutorial. Focus on improving center design by making it a lot easier, bigger icon for creating a new note or importing a
> lecture. They should be the big bold center designs of the dial, not the tiny icons.

- The hub is two big buttons with a drawn icon and words, for everyone: New note (slightly the stronger) and Import
  lecture (Import a file outside school). The note in front opens by tapping its card, or with Enter.
- Dropping a file on the hub imports it.
- With no notes yet, home is the greeting, the hub and one short line. Everything else appears once it has something to
  show, decided by its content and not by a setting.
- The tour is cut to what it takes to place a first marker and use it, and ends (or is skipped) at the hub.

## Shared rules

Plain copy. 44px targets, keyboard and screen reader, reduced motion, light and dark, every theme. Saved notes are never
rewritten by a change of layout.
