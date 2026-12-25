export type MarkerType = "note" | "question" | "explain" | "math" | "visual" | "link" | "reminder";
export type Mastery = 0 | 1 | 2; // unsure, getting it, mastered

/** How a folder you made looks on the dial. Its colour is the course's own colour. */
export type FolderBg = "plain" | "dots" | "stripes" | "grid" | "waves" | "glow";
export interface FolderLook { bg: FolderBg; icon: string; at: number }

export interface Course {
  id: string;
  name: string;
  color: string;
  classId?: string | null;
  classCode?: string | null;
  examDate?: string | null; // YYYY-MM-DD, used by "remind me before the exam"
  /** For someone using LiveBoard for themselves: what they're getting ready for by examDate, in their words ("AWS exam"). */
  goal?: string | null;
  /** Set when this course or notebook is one of your own folders on the dial (src/home/folders.ts). */
  folder?: FolderLook | null;
  updatedAt: number;
  rev?: number; // server revision this copy is based on
  deleted?: boolean;
}

export interface Note {
  id: string;
  courseId: string;
  title: string;
  /** The name LiveBoard gave this note from its first line. While `title` still matches, it keeps up with that line
      (noteName.ts); a title the student typed never matches, so it is never changed. */
  autoTitle?: string | null;
  kind: "lecture" | "blank";
  doc: unknown | null; // ProseMirror JSON
  html?: string | null; // initial HTML from an import, converted to doc on first open
  plain: string; // plain text, used for search, related notes and AI context
  createdAt: number;
  updatedAt: number;
  openedAt: number;
  rev?: number; // server revision this copy is based on
  conflictOf?: string | null; // set on a copy made when two devices edited this note at once
  /** An imported PDF shown as its real pages. The file itself is in store.ts `files`, and signed in it's kept in
      the account too (pdfSync.ts); the page text syncs so search, recall and markers work everywhere. */
  pdf?: NotePdf | null;
  /** Handwriting: Apple Pencil (or mouse, in ink mode) strokes, stored as points so they stay sharp and sync. */
  ink?: Stroke[] | null;
  /** The paper the page is drawn on. Unset means the usual plain page. */
  paper?: Paper | null;
  /** The colour of the note's sheet (sheets.ts SHEETS). Unset follows the app's theme. */
  sheet?: string | null;
  /** Pages of a set size instead of one long page: split as you write (auto), or added with Add page (manual).
      `papers` are the papers of page 2 onwards (page 1 is `paper`). Unset means one long page. */
  layout?: PageLayout | null;
  /** Set on a page expanded from a marker: which marker, in which note. The marker lists it back in `pages`. */
  from?: { marker: string; note: string } | null;
  deleted?: boolean;
}
export type Paper = "ruled" | "blank" | "graph" | "dotted";
export type PageSize = "letter" | "a4" | "slide";
export interface PageLayout { mode: "auto" | "manual"; size: PageSize; papers?: Paper[] }
/** One stroke of ink. On the written part of a note (`page` unset) points are fractions of the writing area's width
    (x and y both), so ink scales with the screen; on a PDF page (`page` set) they're fractions of that page. `pts` is
    flat: x, y, pressure (0..1), x, y, pressure, ... */
export interface Stroke {
  id: string; tool: "pen" | "hl" | "text" | "tape" | "img"; color: string; w: number; page?: number; pts: number[];
  /** A closed shape drawn with a light wash of its color inside. */
  fill?: boolean;
  /** A highlighter drawn in one of the theme's gradients (ink.ts GRADS); `color` is its first stop, for older copies. */
  grad?: string;
  /** A text box placed with the Text tool: `pts` is its top-left corner and `w` its font size (for an 800px page). */
  text?: string;
  /** A sticky note: a text box on a colored card of this color. */
  bg?: string;
  /** How wide a text box can get before it wraps (fractions of the surface), so it stays inside the page edges. */
  mw?: number;
  /** A picture placed on the page: `src` is the image (a data: URL), `pts` its top-left corner, `w` its width
      (for an 800px page) and `ar` its height over its width. */
  src?: string;
  ar?: number;
  /** Drawn since the page went full-screen, on its narrower column (pageLayout.ts, oldInk). Ink without it keeps the column it was drawn on. */
  f?: 1;
}
export interface NotePdf {
  fileId: string; // key in the device's `files` table (a hash of the bytes, so re-adding the same PDF finds it)
  name: string;
  pages: number;
  text: string[]; // each page's text, in reading order
  size: [number, number][]; // each page's width and height in PDF points
}
/** The bytes of an imported PDF, on this device. pdfSync.ts keeps a private copy in the account when it can. */
export interface PdfFile { id: string; name: string; bytes: Blob; size: number; at: number }
/** Something a marker on a PDF page wrote: a card that sits on the page itself, placed in page fractions (0..1). */
export interface PdfCard { oid: string; html: string; text: string; x: number; y: number; w: number; folded?: boolean; status: "pending" | "accepted"; at: number }

export interface SourceQuote { field: "passage" | "before" | "after"; quote: string }

export interface ThreadMsg {
  sources?: SourceQuote[];
  sourcePassage?: string;
  role: "user" | "marker" | "self"; // self = the student's own answer or kept writing
  text: string; // markdown for marker replies
  at: number;
  journey?: { before: string; after: string };
  inserted?: boolean; // this reply was written into the note
  from?: "focus"; // a Lost me here dropped by Focus when attention drifted (src/focusDrift.ts)
  calc?: string | null;
  result?: string | null;
}

export interface Marker {
  id: string;
  noteId: string;
  type: MarkerType;
  text: string; // the passage it is anchored to ("" for a blank-space marker)
  thread: ThreadMsg[];
  recallQ?: string | null;
  recallA?: string | null;
  mastery: Mastery;
  due: number; // next recall time
  ivl: number; // spaced-repetition interval in days
  linkNoteId?: string | null;
  links?: string[]; // other markers this one is connected to (two-way)
  understanding?: "unresolved" | "working" | "understood";
  journeyDraft?: { before: string; after: string; at: number };
  draft?: string; // unfinished writing in the Write tab
  recallOff?: boolean; // left out of daily recall
  passageEditedAt?: number | null; // the marked words changed after the recall question was written
  outputs?: Record<string, { at: number; text: string; html: string }[]>; // revision history of what this marker wrote into the note, by output id
  remindAt?: number | null;
  detachedAt?: number | null; // its passage or point was removed from the note; the marker's thinking is kept
  closedAt?: number | null; // closed out: finished with, out of recall and off the home page, kept in the learning map as a milestone
  /** Set for a marker placed on a PDF page: the page (0-based) and the highlighted boxes, as fractions of the page. */
  pdf?: { page: number; rects: [number, number, number, number][] } | null;
  cards?: PdfCard[]; // what it wrote onto the PDF page
  pages?: string[]; // notes expanded from this marker (Expand → new page)
  ink?: string[]; // handwriting strokes this marker was placed on (lasso), by stroke id
  createdAt: number;
  updatedAt: number;
  rev?: number; // server revision this copy is based on
  deleted?: boolean;
}

/** A dated thing the person added to their calendar. Synced inside the profile and merged per item (src/deadlines.ts). */
/** Something on the calendar. Most are deadlines; the rest say what they are. Older copies have no kind (a deadline). */
export type EntryKind = "deadline" | "exam" | "event" | "study" | "note";
export interface Deadline { id: string; title: string; date: string; courseId?: string | null; done?: boolean; deleted?: boolean; updatedAt: number;
  kind?: EntryKind; time?: string | null; repeat?: "weekly" | null; noteId?: string | null }

/** One finished Focus session. */
export interface FocusEntry { at: number; mins: number; markers: number; rounds: number; goal?: string; met?: boolean | null }

export interface Meta {
  key: "meta";
  studyDays: string[];
  restoredDays?: string[]; // Pro: missed days filled in to mend a broken streak. They count for the streak, never as days studied
  points: number;
  scope: "due" | "night" | "week" | "unit"; // recall filter; "due" = everything due
  showTools: boolean;
  lastPull: number;
  displayName: string;
  deadlines?: Deadline[];
  updatedAt: number;
  seeded: boolean;
  demoSeeded?: boolean;
  demoVersion?: number;
  demoAnchor?: number; // preview only: when the sample notes' times were last brought up to date
  ownerId?: string | null; // legacy (single shared database); kept so old copies can be moved to their account
  welcomeId?: string | null; // the starter note, not offered when moving signed-out notes into an account
  cursors?: Partial<Record<"notes" | "markers" | "courses", number>>; // last server sequence pulled
  claimDeclined?: string[]; // accounts that chose to keep this device's signed-out notes separate
  gen?: number; // the account's server data generation this device last synced with (it changes when the online data is deleted)
  erasedAt?: number | null; // when this device found the account's online data had been deleted elsewhere
  courseAsked?: boolean; // this device has asked which course the first real note is for (src/editor/askCourse.ts)
  lastPaper?: Paper; // the paper picked last, for the next blank page on this device
  files?: { used: number; each: number; student: number } | null; // the server can keep PDFs: bytes used, and the most for one and for all
  focusLog?: FocusEntry[]; // finished Focus sessions, kept on this device (not uploaded)
  /** Per day: recall answers marked Got it and Again, and Focus minutes. Synced (a parent who's allowed sees these
   *  counts, nothing else). Merged across devices by keeping the larger count of each. */
  progress?: Record<string, DayProgress>;
}
export interface DayProgress { got: number; again: number; mins: number }

export interface AIResult {
  sources?: SourceQuote[];
  kind: "insert" | "answer";
  type: MarkerType;
  markdown: string;
  calc?: string | null;
  mermaid?: string | null;
  recall?: { q: string; a: string } | null;
}
