import { note, patchNote, onRemote } from "../store";
import type { Stroke } from "../types";
import { esc, oneMenu, toast, uid } from "../util";
import { isDark, onTheme } from "../theme";
import { isDarkSheet } from "../sheets";
import { dropClick, guard, inkAt, onTap, pencilNear, pencilWas, press, tookPen } from "./palm";
import "./pencil.css";

/*
  Handwriting. The Apple Pencil always writes ink on an open note: on the written part and on PDF pages. Its touches
  are kept from iPadOS Scribble (which would turn them into typed text) and from scrolling; fingers still scroll, select
  and type as before. A mouse writes only while ink mode is on (a tool picked on the top toolbar, or Write by hand).
  Strokes are points, not pictures, so they stay sharp at any size and sync with the note. On the written part, points
  are fractions of the writing area's width; on a PDF page, fractions of the page, so ink stays on the words it was
  written over.

  A resting hand is told from a finger in palm.ts, before anything here hears about a touch. The stroke being written is
  drawn on its own two canvases over the page (only its newest piece each time), joins the page's canvas when the pencil
  lifts, and is saved a moment later, between strokes.
*/

/* Notebook tools, after the ones in Goodnotes and other notes apps (Notability, Apple Notes, OneNote):
   - pen: fountain (follows pressure) or ball (even line), any color, any thickness
   - highlighter: solid or one of the theme's gradients, three thicknesses
   - eraser: precise (only what's under it) or whole stroke, with a filter (pen / highlighter / tape / text) and
     auto-deselect (back to the last tool when you lift)
   - shapes: a rough line, box, ellipse or triangle snaps clean, optionally filled; with the pen or highlighter, draw and
     hold still to snap (Notability's draw-and-hold)
   - text boxes anywhere on the page
   - select lasso: move, resize, recolor, duplicate, delete, or put a marker on what it caught
   - marker lasso: loop handwriting to mark it (LiveBoard's own)
   - tape: cover an answer, tap the tape to reveal it (Goodnotes' study tape), with Hide all / Show all
   Every tool is in the Marker menu of a note (or above the Format bar where there's no Marker control), and on the pen
   bar at the bottom when writing with a pencil. */
type Tool = "pen" | "hl" | "erase" | "lasso" | "select" | "shape" | "text" | "tape";
/** `has` is the part of it that's drawn on its canvas now: from `y0`, `h` tall, at `dpr`. */
/** The part of a surface its canvas covers, in its own pixels; `left` and `right` are how far past its sides. */
interface Reach { W: number; y0: number; h: number; left: number; right: number }
interface Surface { el: HTMLElement; canvas?: HTMLCanvasElement; page?: number; has?: Reach & { dpr: number } }
const NONE: Stroke[] = [];
interface Opts {
  /** A lasso drawn around handwriting: place a marker there (screen box of the strokes it caught). */
  onLasso: (box: DOMRect, page: number | undefined, strokes: string[]) => void;
  /** Pencil mode: lock (true) or unlock the written text. Locked, nothing on the page is a text field, so iPadOS
      Scribble has nothing to turn handwriting into: every pencil stroke is ink. */
  lockText: (on: boolean) => void;
  /** Where the notebook tools go: the note's Marker menu. Without one they sit above the Format bar. */
  toolsHost?: HTMLElement;
  /** Start typing at the end of the note (the pen bar's Type button). */
  typeAtEnd: () => void;
  /** Insert → something that goes into the typed text: check (a checklist), quote, code, hr (a divider) or marker. */
  insertBlock?: (kind: string) => void;
  /** Insert → New page, when the note's pages are added by hand. */
  addPage?: () => void;
  canAddPage?: () => boolean;
  /** The Page menu on the top toolbar (paper, one long page or pages, page size, go to a page): its label, its
      contents, and what a tap in it does (true: close the menu). */
  page?: { label: () => string; html: () => string; act: (b: HTMLElement) => boolean };
  /** Read only: the text can't be edited either. */
  setReadOnly?: (on: boolean) => void;
  /** Undo in the typed text (the pen bar's undo, while the pencil's writing turns into typing). */
  undoText?: () => void;
  /** Leave an empty line at the end of the text to write on. */
  spareLine?: () => void;
}
const PENCIL = "lb-pencil"; // this device has an Apple Pencil (it's been used here once)
export const pencilSeen = () => { try { return localStorage.getItem(PENCIL) === "1"; } catch { return false; } };
/* An iPad (iPadOS reports itself as a Mac, with a touch screen). Scribble takes a pencil stroke on editable text before
   the page hears about it at all, so waiting for the pencil to lock the text never works there: on an iPad the text
   starts locked, and a finger or trackpad on it unlocks it for typing. */
const isIPad = () => /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const pencilDevice = () => pencilSeen() || isIPad();

export const INK_COLORS = ["#1f2430", "#2f6bff", "#e5484d", "#10a37f"];
/** The full pen palette (the first four are the pen bar's quick colors). */
export const PALETTE = ["#1f2430", "#2f6bff", "#e5484d", "#10a37f", "#6b7280", "#00a6c8", "#8338ec", "#ff4fa3", "#ff7a1a", "#f5b700", "#2ec4b6", "#8b5e3c"];
const NAMES: Record<string, string> = { "#1f2430": "Black", "#2f6bff": "Blue", "#e5484d": "Red", "#10a37f": "Green", "#6b7280": "Gray", "#00a6c8": "Teal", "#8338ec": "Purple", "#ff4fa3": "Pink", "#ff7a1a": "Orange", "#f5b700": "Gold", "#2ec4b6": "Aqua", "#8b5e3c": "Brown" };
const HL_COLOR = "#ffd43b";
/** Highlighter colors: four solid, then the theme's gradients (drawn left to right across the stroke). */
export const HL_COLORS = ["#ffd43b", "#ff8fab", "#5fe0b0", "#7cc4ff"];
const HL_NAMES = ["Yellow", "Pink", "Mint", "Sky"];
export const GRADS: Record<string, [string, string, string]> = {
  aurora: ["#8338EC", "#C13FD0", "#FF4FA3"],
  sunrise: ["#FF9F1C", "#FF6A5F", "#FF4FA3"],
  lagoon: ["#2EC4B6", "#36A5DA", "#3A86FF"]
};
export const TAPE_COLORS = ["#ffb3c7", "#9fd8ff", "#ffe08a", "#b9f2d0"];
/** Pen sizes (for an 800px page), highlighter sizes and text box sizes. */
export const PEN_WIDTHS = [1.4, 2.4, 4.4];
export const HL_WIDTHS = [10, 16, 24];
export const TEXT_SIZES = [15, 19, 28];
const TAPE_W = 26;
export const STICKY_COLORS = ["#ffe08a", "#ffc2d4", "#b8e1ff", "#c7f2d6"];
const MAX_IMAGES = 12;
/** Writing stays this far (px) inside the sheet's edges, on both sides. */
const EDGE = 6;
const TEXT_FONT = `"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif`;
const MAX_POINTS = 40000; // keeps a note's handwriting well inside what one synced record can hold
const REF = 800; // stroke widths are set for an 800px-wide writing area and scale with it
/** Eraser bubble sizes: radius in screen pixels. */
export const ERASER_SIZES = [6, 14, 30];
const ERASER = "lb-eraser";
const eraserSaved = () => { try { const v = +(localStorage.getItem(ERASER) || 0); return ERASER_SIZES.includes(v) ? v : ERASER_SIZES[1]; } catch { return ERASER_SIZES[1]; } };
/** The rest of the tool settings, remembered on this device. */
const PREFS = "lb-ink-prefs";
interface Prefs { color: string; width: number; penStyle: "fountain" | "ball"; hlColor: string; hlGrad: string | null; hlW: number; textSize: number; eraseWhole: boolean; eraseOnly: string[]; autoDeselect: boolean; tapeColor: string; shapeFill: boolean; customs: string[]; transcribe: boolean; fingerInk: boolean; dock: Dock; small: boolean }
/** The side of the screen the pen bar sits on: wherever it was last dragged to. */
type Dock = "bottom" | "left" | "top" | "right";
const DOCKS: Dock[] = ["bottom", "left", "top", "right"];
const DEFAULTS: Prefs = { color: INK_COLORS[0], width: 2.4, penStyle: "fountain", hlColor: HL_COLOR, hlGrad: null, hlW: 16, textSize: TEXT_SIZES[1], eraseWhole: false, eraseOnly: ["pen", "hl", "tape", "text"], autoDeselect: false, tapeColor: TAPE_COLORS[0], shapeFill: false, customs: [], transcribe: false, fingerInk: false, dock: "bottom", small: false };
const HEX = /^#[0-9a-f]{6}$/i;
function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS) || "{}");
    const p = { ...DEFAULTS, ...(v && typeof v === "object" ? v : {}) } as Prefs;
    if (!HEX.test(p.color)) p.color = DEFAULTS.color;
    if (!(p.width >= 0.6 && p.width <= 10)) p.width = DEFAULTS.width;
    if (!(p.hlW >= 6 && p.hlW <= 40)) p.hlW = DEFAULTS.hlW;
    if (!TEXT_SIZES.includes(p.textSize)) p.textSize = DEFAULTS.textSize;
    if (p.hlGrad && !GRADS[p.hlGrad]) p.hlGrad = null;
    if (!Array.isArray(p.customs)) p.customs = [];
    p.customs = p.customs.filter(c => HEX.test(c)).slice(0, 6);
    if (!Array.isArray(p.eraseOnly)) p.eraseOnly = DEFAULTS.eraseOnly;
    p.transcribe = p.transcribe === true;
    p.fingerInk = p.fingerInk === true;
    p.small = p.small === true;
    if (!DOCKS.includes(p.dock)) p.dock = DEFAULTS.dock;
    return p;
  } catch { return { ...DEFAULTS }; }
}

const ICONS: Record<string, string> = {
  typing: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4h6M10 4v12M7 16h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  pen: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16l1-4 8-8 3 3-8 8z" fill="var(--pc, none)" fill-opacity=".25" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M11.5 5.5l3 3" stroke="currentColor" stroke-width="1.5"/></svg>`,
  hl: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15l2-6 6-6 3 3-6 6-6 2z" fill="var(--hlc, #ffd43b)" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  erase: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13l7-7 6 6-4 4H6z M9 16h8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  shape: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="9" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="13" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  text: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5V3.5h12V5M10 3.5v13M7.5 16.5h5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  select: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3c4.4 0 7 2 7 4.6S14.4 12 10 12 3 10.2 3 7.6 5.6 3 10 3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/><path d="M6 11.5c-1.2 1.5-.6 3.4 1.2 3.8l-1 2.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  lasso: `<svg viewBox="0 0 20 20" aria-hidden="true"><ellipse cx="10" cy="8" rx="7" ry="5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/><circle cx="15.5" cy="15.5" r="2.5" fill="currentColor"/></svg>`,
  tape: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="6.5" width="16" height="7" rx="1.5" fill="var(--tpc, #ffb3c7)" stroke="currentColor" stroke-width="1.3"/><path d="M6 6.5l-2 7M10 6.5l-2 7M14 6.5l-2 7M18 7.5l-1.6 6" stroke="currentColor" stroke-width=".9" opacity=".5"/></svg>`,
};
const svg = (d: string) => `<svg viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`;
const ln = (d: string) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
const CHEV_DOWN = `<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DOTS = svg(`<circle cx="5" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="15" cy="10" r="1.6" fill="currentColor"/>`);
const ICON_PLUS = svg(ln("M10 4v12M4 10h12"));
const ICON_UNDO = svg(ln("M8 5L4 9l4 4M4.5 9H12a4 4 0 010 8h-2")), ICON_REDO = svg(ln("M12 5l4 4-4 4M15.5 9H8a4 4 0 000 8h2"));
const ICON_GRIP = `<svg viewBox="0 0 20 20" aria-hidden="true">${[7, 13].map(x => [5, 10, 15].map(y => `<circle cx="${x}" cy="${y}" r="1.35" fill="currentColor"/>`).join("")).join("")}</svg>`;
const ICON_PAGE = svg(`<path d="M5 2.5h7l3 3v12H5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` + ln("M7.5 9h5M7.5 12h5M7.5 15h3"));
/** Keyboard shortcuts for the tools (when you aren't typing). */
const KEYS: Record<string, string> = { p: "pen", h: "hl", e: "erase", s: "shape", t: "text", l: "select", m: "lasso", k: "tape" };
const KEY_OF: Record<string, string> = Object.fromEntries(Object.entries(KEYS).map(([k, t]) => [t, k.toUpperCase()]));
const INSERT_ICONS: Record<string, string> = {
  text: svg(ln("M4 5V3.5h12V5M10 3.5v13M7.5 16.5h5")),
  sticky: svg(`<path d="M4 3.5h12v8l-4.5 5H4z" fill="#ffe08a" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M16 11.5h-4.5v5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`),
  image: svg(`<rect x="3" y="4" width="14" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="7.5" cy="8.5" r="1.5" fill="currentColor"/><path d="M3.5 14.5l4-4 3 3 2-2 4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>`),
  rect: svg(`<rect x="3" y="5" width="14" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>`),
  ellipse: svg(`<ellipse cx="10" cy="10" rx="7" ry="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/>`),
  tri: svg(ln("M10 3.5l7 12.5H3z")),
  line: svg(ln("M3.5 16.5l13-13")),
  arrow: svg(ln("M3.5 16.5l13-13M9 3.5h7.5V11")),
  check: svg(`<rect x="3" y="4" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.2 6.6l1 1 1.8-2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="3" y="11.5" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/>` + ln("M10.5 6.5H17M10.5 14H17")),
  quote: svg(ln("M4 5v10M8 7h8M8 10h8M8 13h5")),
  code: svg(ln("M7 6l-4 4 4 4M13 6l4 4-4 4")),
  hr: svg(ln("M3 10h14") + ln("M6 5.5h8M6 14.5h8").replace('stroke-width="1.6"', 'stroke-width="1.2" opacity=".45"')),
  marker: svg(`<circle cx="10" cy="8.5" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 13v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`),
  page: svg(`<path d="M5 2.5h7l3 3v12H5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` + ln("M10 8.5v6M7 11.5h6"))
};
/** The tools in the Marker menu, the three on the pen bar, and the rest, behind the bar's ⋯. */
const TOP_TOOLS = ["typing", "pen", "hl", "erase", "shape", "text", "select", "lasso", "tape"];
const BAR_TOOLS = ["pen", "hl", "erase"], MORE_TOOLS = TOP_TOOLS.slice(1).filter(k => !BAR_TOOLS.includes(k));
const TOOL_NAMES: Record<string, [string, string]> = {
  typing: ["Type", "Type: the mouse and trackpad select and type (an Apple Pencil still writes)"],
  pen: ["Pen", "Pen: tap again for its colors and thickness"],
  hl: ["Highlighter", "Highlighter: tap again for its colors and thickness"],
  erase: ["Eraser", "Eraser: rub out just the ink you go over, or whole strokes"],
  shape: ["Shapes", "Shapes: draw a rough line, box, circle or triangle and it snaps clean"],
  text: ["Text box", "Text box: tap anywhere on the page to type there"],
  select: ["Lasso select", "Lasso: loop ink, highlights or text to move, resize, recolor, duplicate or delete them"],
  lasso: ["Mark handwriting", "Loop around handwriting to put a marker on it"],
  tape: ["Tape", "Tape: cover an answer, then tap the tape to reveal it"]
};
/** Tools with options in a pop-up. */
const HAS_OPTIONS = new Set(["pen", "hl", "erase", "shape", "text", "tape"]);

let current: { destroy: () => void; setMouseInk: (on: boolean) => void; mouseInk: () => boolean; unlock: () => void; refresh: () => void; repaint: () => void; flush: () => void } | null = null;
export const destroyInk = () => { current?.destroy(); current = null; };
export const inkControls = () => current;

export function mountInk(paper: HTMLElement, wrap: HTMLElement, noteId: string, opts: Opts) {
  /** Black ink shows light on a dark page: the app in dark mode, or a dark sheet (Blueprint, Chalkboard, Night). A light sheet keeps it black even in dark mode. */
  const darkPage = () => (paper.dataset.sheet ? isDarkSheet(paper.dataset.sheet) : isDark());
  destroyInk();
  const unguard = guard(); // before anything else on the page listens
  const pr0 = loadPrefs();
  let tool: Tool = "pen", prevTool: Tool = "pen", mouseInk = false, dead = false, locked = false;
  let color = pr0.color, width = pr0.width, penStyle = pr0.penStyle, hlColor = pr0.hlColor, hlGrad = pr0.hlGrad, hlW = pr0.hlW, textSize = pr0.textSize;
  let eraseWhole = pr0.eraseWhole, autoDeselect = pr0.autoDeselect, tapeColor = pr0.tapeColor, shapeFill = pr0.shapeFill, transcribe = pr0.transcribe, fingerInk = pr0.fingerInk, dock = pr0.dock, small = pr0.small;
  /** Read only (Goodnotes' read-only mode): scroll and read without marking the page. Tap a tool to write again. */
  let readOnly = false;
  /** The pen bar's Text side on an iPad: the text stays open to the Pencil, so Scribble types what it writes. */
  const scribble = () => transcribe && isIPad();
  const eraseOnly = new Set(pr0.eraseOnly), customs = pr0.customs.slice();
  const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ color, width, penStyle, hlColor, hlGrad, hlW, textSize, eraseWhole, eraseOnly: [...eraseOnly], autoDeselect, tapeColor, shapeFill, customs, transcribe, fingerInk, dock, small } satisfies Prefs)); } catch { /* fine */ } };
  /** The text box being typed in (its stroke isn't painted while the box is over it). */
  let editingText: string | null = null;
  /** Tapes uncovered right now (on this screen only: a tape is covered again when the note is opened). */
  const revealed = new Set<string>();
  let syncBar: () => void = () => {};
  /* Whichever was used last decides: the pencil locks the text (ink only, no Scribble), a finger on the text unlocks it
     for typing, selecting and markers. Leaving the text (blur) locks it again on a device with a pencil. */
  const lock = (on: boolean) => {
    if (on === locked) return;
    locked = on;
    if (on && document.activeElement instanceof HTMLElement && wrap.contains(document.activeElement)) document.activeElement.blur();
    opts.lockText(on);
    paper.classList.toggle("penmode", on);
    lockFields();
    syncBar();
  };
  /* Scribble also reaches for the title and the cards on PDF pages when a stroke starts near them, so on an iPad they're
     locked with the text. A finger's tap (or the keyboard) opens them. */
  const titleEl = paper.querySelector<HTMLInputElement>("#ptitle");
  function lockFields() {
    if (!isIPad()) return;
    if (titleEl) titleEl.readOnly = locked && document.activeElement !== titleEl;
    paper.querySelectorAll<HTMLElement>(".pdfcard .pcbody").forEach(b => { if (b !== document.activeElement) b.contentEditable = String(!locked); });
  }
  const onField = (e: FocusEvent) => { if (e.target === titleEl && titleEl) titleEl.readOnly = false; };
  const offField = (e: FocusEvent) => { if (e.target === titleEl) setTimeout(() => { if (!dead) lockFields(); }, 0); };
  titleEl?.addEventListener("focus", onField); titleEl?.addEventListener("blur", offField);
  const undo: Stroke[][] = [], redo: Stroke[][] = [];
  /* While an eraser sweep (or a move) is under way, the ink being changed lives here; it's saved once, as one undo
     step, when it ends. */
  let sweeping: Stroke[] | null = null, last: [number, number] | null = null, eraseR = eraserSaved();
  const stored = () => (note(noteId)?.ink || NONE) as Stroke[];
  /* New ink is kept here and saved a moment after the pencil lifts, so saving never holds up the next stroke. */
  let mem: Stroke[] | null = null, memFrom: Stroke[] = NONE, memAt = 0, saveTimer = 0;
  const kept = () => mem || stored(), strokes = () => sweeping || kept();
  function keep(next: Stroke[]) {
    // drawn on the full-screen page's own column: stamped, so the note keeps that column (pageLayout.ts, oldInk)
    if (!paper.classList.contains("oldink") && next.some(st => !st.f && st.page === undefined)) next = next.map(st => (st.f || st.page !== undefined ? st : { ...st, f: 1 as const }));
    if (!mem) { memFrom = stored(); memAt = performance.now(); }
    mem = next;
    clearTimeout(saveTimer);
    if (performance.now() - memAt > 2500) void flush(); else saveTimer = window.setTimeout(later, 120);
  }
  function later() { if (live && performance.now() - memAt < 8000) saveTimer = window.setTimeout(later, 120); else void flush(); }
  function flush(): Promise<void> {
    clearTimeout(saveTimer);
    if (!mem) return Promise.resolve();
    const mine = mem, cur = stored();
    mem = null;
    // another device's ink arrived in between: keep it, and make the same changes to it
    const next = cur === memFrom ? mine : (() => {
      const had = new Map(memFrom.map(s => [s.id, s])), have = new Map(mine.map(s => [s.id, s]));
      const out = cur.filter(s => have.has(s.id) || !had.has(s.id)).map(s => { const m = have.get(s.id); return m && m !== had.get(s.id) ? m : s; });
      const ids = new Set(out.map(s => s.id));
      return [...out, ...mine.filter(s => !ids.has(s.id) && had.get(s.id) !== s)];
    })();
    const done = patchNote(noteId, { ink: next });
    if (!dead) { grow(); syncBar(); }
    return done;
  }

  /* ----- surfaces: the written part, and each PDF page. A canvas covers what's on screen and a stretch either side, not
     the whole of a long note: an iPad silently draws nothing on a canvas that's too big. ----- */
  const canvasFor = (cls: string) => { const c = document.createElement("canvas"); c.className = cls; c.setAttribute("aria-hidden", "true"); return c; };
  const writeS: Surface = { el: wrap, canvas: wrap.appendChild(canvasFor("inkcanvas")) };
  const pageS = new WeakMap<HTMLElement, Surface>();
  const surfaces = (): Surface[] => [writeS, ...[...paper.querySelectorAll<HTMLElement>(".pdfpage")].map(pg => {
    let s = pageS.get(pg);
    if (!s) { s = { el: pg, page: +pg.dataset.page! }; pageS.set(pg, s); }
    return s;
  })];
  /** Where ink that starts at (x, y) goes. The pencil also writes just past the sheet's sides, between PDF pages and in
      the empty space under the last line. */
  const surfaceAt = (t: Element | null, pen = false, x = 0, y = 0): Surface | null => {
    if (!t || !paper.contains(t)) return null;
    const pg = t.closest<HTMLElement>(".pdfpage"), all = surfaces();
    if (pg) return all.find(s => s.el === pg) || null;
    if (wrap.contains(t) && !t.closest(".pdfdoc")) return writeS;
    if (!pen) return null;
    if (t.closest(".pdfdoc")) {
      const far = (s: Surface) => { const r = s.el.getBoundingClientRect(); return Math.max(r.top - y, y - r.bottom, 0) + Math.max(r.left - x, x - r.right, 0); };
      return all.slice(1).sort((a, b) => far(a) - far(b))[0] || null;
    }
    const r = wrap.getBoundingClientRect();
    return y > r.top && y < r.bottom + innerHeight ? writeS : null;
  };
  // points on a surface <-> pixels inside it
  const unit = (s: Surface) => { const r = s.el.getBoundingClientRect(); return { r, sx: r.width, sy: s.page === undefined ? r.width : r.height }; };
  /** The sheet goes on past the writing on both sides (pageLayout.ts sets how far, in px), and ink may use all of it. */
  const bleed = (s: Surface): [number, number] => { const [l, r] = (s.page === undefined && s.el.dataset.bleed || "0,0").split(",").map(Number); return [l || 0, r || 0]; };
  /** The page's two side edges, as fractions of the surface's width: ink, text boxes, pictures and shapes stay
      between them (the marker rail sits outside the right one). A PDF page's edges are its own. */
  const xb = (s: Surface): [number, number] => {
    if (s.page !== undefined) return [0, 1];
    const W = s.el.getBoundingClientRect().width || 1;
    const [l, r] = bleed(s);
    return [(EDGE - l) / W, Math.max(EDGE * 3, W - EDGE + r) / W];
  };
  /** The bottom of the last page when pages are added by hand (fractions of the width), else no limit. */
  const yMax = (s: Surface) => {
    if (s.page !== undefined) return 1;
    const h = +(s.el.dataset.pagesh || 0);
    return h > 0 ? h / (s.el.getBoundingClientRect().width || 1) : Infinity;
  };
  /** Paint only inside the page's edges. */
  const clipTo = (ctx: CanvasRenderingContext2D, s: Surface, sx: number, h: number) => {
    if (s.page !== undefined) return;
    const [lo, hi] = xb(s);
    ctx.beginPath(); ctx.rect(lo * sx, 0, (hi - lo) * sx, h); ctx.clip();
  };

  /* ----- drawing ----- */
  /** The part of a surface its canvas should cover, in its own pixels; null when it's far off screen. */
  function reach(s: Surface) {
    const r = s.el.getBoundingClientRect(), W = s.el.clientWidth, H = s.el.clientHeight, vh = innerHeight;
    if (s.page !== undefined) return r.bottom < -vh || r.top > 2 * vh || !W ? null : { W, y0: 0, h: H, left: 0, right: 0 };
    // it covers the sheet beside the writing only once something is drawn there: that's a lot of pixels to hold
    const [left, right] = s.el.dataset.bleed && strokes().some(st => st.page === undefined && beside(st, W)) ? bleed(s) : [0, 0];
    if ((W + left + right) * H < 3_000_000) return { W, y0: 0, h: H, left, right }; // short enough to draw whole
    const from = Math.max(0, Math.min(H - 1, -r.top - vh)), to = Math.min(H, -r.top + 2 * vh);
    return { W, y0: Math.floor(from), h: Math.max(1, Math.ceil(to - from)), left, right };
  }
  /** Goes past the sides of the writing. */
  const beside = (st: Stroke, W: number) => { const b = boxOf(st, W, W), m = 6 / W; return b[0] < m || b[2] > 1 - m; };
  /** Sizes a surface's canvas and gets it ready to draw on. Setting its size also clears it. */
  function fit(s: Surface, at: Reach) {
    if (!s.canvas) { s.canvas = canvasFor("pdfink"); s.el.querySelector(".pdfmarks")?.before(s.canvas) ?? s.el.appendChild(s.canvas); }
    const c = s.canvas, all = at.W + at.left + at.right, dpr = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(16_000_000 / Math.max(1, all * at.h)));
    const w = Math.round(all * dpr), h = Math.round(at.h * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = all + "px"; c.style.height = at.h + "px"; }
    c.style.top = at.y0 + "px";
    if (s.page === undefined) c.style.left = -at.left + "px";
    s.has = { ...at, dpr };
    return brush(s);
  }
  function brush(s: Surface) {
    const ctx = s.canvas!.getContext("2d")!, { dpr, y0, left } = s.has!;
    ctx.setTransform(dpr, 0, 0, dpr, left * dpr, -y0 * dpr);
    return ctx;
  }
  /** A stroke's box in surface units, worked out once (strokes are replaced, never changed; text depends on the font). */
  const boxes = new WeakMap<Stroke, [number, number, number, number]>();
  function boxOf(st: Stroke, sx: number, sy: number) {
    if (st.tool === "text" || st.tool === "img" || st.tool === "tape") return box(st, sx, sy);
    let b = boxes.get(st);
    if (!b) boxes.set(st, b = box(st, sx, sy));
    return b;
  }
  /** Black ink reads as light ink on a dark page (PDF pages stay white, so they keep it black). */
  const shade = (st: Stroke) => (st.color === INK_COLORS[0] && st.page === undefined && darkPage() ? "#e9e9f2" : st.color);
  /** One piece of a pen line, up to point `i`: as thick as the pressure there, joined through midpoints so it's smooth. */
  function piece(ctx: CanvasRenderingContext2D, p: number[], i: number, sx: number, sy: number) {
    const x0 = p[i - 3] * sx, y0 = p[i - 2] * sy, x1 = p[i] * sx, y1 = p[i + 1] * sy;
    if (i >= 6) { ctx.moveTo((p[i - 6] * sx + x0) / 2, (p[i - 5] * sy + y0) / 2); ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2); }
    else { ctx.moveTo(x0, y0); ctx.lineTo((x0 + x1) / 2, (y0 + y1) / 2); }
  }
  const thick = (p: number[], i: number, w: number) => Math.round(Math.max(0.6, w * (0.35 + 0.95 * (p[i - 1] + p[i + 2]) / 2)) * 16) / 16;
  function paintStroke(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    const p = st.pts, scale = sx / REF;
    if (p.length < 3) return;
    const dark = darkPage() && st.page === undefined, col = shade(st);
    if (st.tool === "text") { if (st.id !== editingText) paintText(ctx, st, sx, sy); return; }
    if (st.tool === "img") { paintImg(ctx, st, sx, sy); return; }
    if (st.tool === "tape") { paintTape(ctx, st, sx, sy); return; }
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (st.tool === "hl") {
      ctx.globalAlpha = dark ? 0.3 : 0.38; ctx.globalCompositeOperation = dark ? "source-over" : "multiply";
      const g = st.grad && GRADS[st.grad];
      if (g) {
        const [x1, , x2] = boxOf(st, sx, sy);
        const lg = ctx.createLinearGradient(x1 * sx, 0, Math.max(x2 * sx, x1 * sx + 1), 0);
        g.forEach((c, i) => lg.addColorStop(i / (g.length - 1), c));
        ctx.strokeStyle = lg;
        if (dark) ctx.globalAlpha = 0.42;
      } else ctx.strokeStyle = col;
      ctx.lineWidth = st.w * scale;
      ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
      for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
      ctx.stroke();
    } else {
      ctx.strokeStyle = col; ctx.fillStyle = col;
      if (st.fill && p.length >= 9) { // a filled shape: a light wash of its color inside the outline
        ctx.save(); ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
        for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
        ctx.closePath(); ctx.fill(); ctx.restore();
      }
      if (p.length === 3) dot(ctx, st, sx, sy);
      let w = 0;
      for (let i = 3; i < p.length; i += 3) {
        const t = thick(p, i, st.w * scale);
        if (t !== w) { if (w) ctx.stroke(); ctx.lineWidth = w = t; ctx.beginPath(); }
        piece(ctx, p, i, sx, sy);
      }
      if (w) { const n = p.length; ctx.moveTo((p[n - 6] + p[n - 3]) / 2 * sx, (p[n - 5] + p[n - 2]) / 2 * sy); ctx.lineTo(p[n - 3] * sx, p[n - 2] * sy); ctx.stroke(); }
    }
    ctx.restore();
  }
  function dot(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) { ctx.beginPath(); ctx.arc(st.pts[0] * sx, st.pts[1] * sy, st.w * sx / REF * 0.6, 0, 7); ctx.fill(); }
  function paintText(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    const dark = darkPage() && st.page === undefined && !st.bg, fs = st.w * sx / REF, pad = st.bg ? fs * STICKY_PAD : 0;
    ctx.save();
    if (st.bg) { // a sticky note: a little card with a soft shadow
      const b = box(st, sx, sy);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,.22)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
      ctx.fillStyle = st.bg; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(b[0] * sx, b[1] * sy, (b[2] - b[0]) * sx, (b[3] - b[1]) * sy, 6); else ctx.rect(b[0] * sx, b[1] * sy, (b[2] - b[0]) * sx, (b[3] - b[1]) * sy);
      ctx.fill(); ctx.restore();
    }
    ctx.font = `500 ${fs}px ${TEXT_FONT}`; ctx.textBaseline = "top";
    ctx.fillStyle = dark && st.color === INK_COLORS[0] ? "#e9e9f2" : st.color;
    textLines(st, fs, sx).forEach((ln, i) => ctx.fillText(ln, st.pts[0] * sx + pad, st.pts[1] * sy + pad + i * fs * 1.3));
    ctx.restore();
  }
  /** A picture on the page (decoded once, then drawn from memory). */
  const pictures = new Map<string, HTMLImageElement>();
  function paintImg(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    if (!st.src) return;
    let im = pictures.get(st.src);
    if (!im) { im = new Image(); im.onload = () => { if (!dead) redraw(); }; im.src = st.src; pictures.set(st.src, im); }
    if (!im.complete || !im.naturalWidth) return;
    const W = st.w * sx / REF;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.18)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
    ctx.drawImage(im, st.pts[0] * sx, st.pts[1] * sy, W, W * (st.ar || 1));
    ctx.restore();
  }
  /** Tape: an opaque, striped strip over whatever is under it; once tapped open, just a dashed outline. */
  function paintTape(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    const g = tapeGeom(st, sx, sy);
    ctx.save();
    ctx.translate(g.x0, g.y0); ctx.rotate(g.a);
    const rr = (x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); };
    rr(-g.w / 2, -g.w / 2, g.len + g.w, g.w, 4);
    if (revealed.has(st.id)) {
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = st.color; ctx.globalAlpha = 0.85; ctx.stroke();
    } else {
      ctx.fillStyle = st.color; ctx.fill();
      ctx.clip();
      ctx.strokeStyle = "rgba(255,255,255,.38)"; ctx.lineWidth = 2;
      for (let x = -g.w; x < g.len + g.w * 2; x += 9) { ctx.beginPath(); ctx.moveTo(x, -g.w / 2); ctx.lineTo(x - g.w * 0.6, g.w / 2); ctx.stroke(); }
    }
    ctx.restore();
  }
  /** Draws a surface's ink again: all of it that its canvas covers, or just inside `part` (its own pixels). */
  function redraw(only?: Surface, part?: [number, number, number, number]) {
    const all = strokes();
    if (!only) grow();
    for (const s of only ? [only] : surfaces()) {
      const mine = all.filter(st => st.page === s.page), at = mine.length ? reach(s) : null;
      if (!at) { if (s.has && s.canvas) { s.canvas.width = s.canvas.height = 0; s.canvas.style.width = s.canvas.style.height = "0px"; } s.has = undefined; continue; }
      const { sx, sy } = unit(s);
      if (part && s.has && s.has.W === at.W && s.has.left === at.left && s.has.right === at.right && s.has.dpr) {
        const [x1, y1, x2, y2] = part, ctx = brush(s);
        ctx.save(); ctx.beginPath(); ctx.rect(x1, y1, x2 - x1, y2 - y1); ctx.clip(); ctx.clearRect(x1, y1, x2 - x1, y2 - y1);
        clipTo(ctx, s, sx, s.el.clientHeight);
        for (const st of mine) if (touches2(st, sx, sy, x1, y1, x2, y2)) paintStroke(ctx, st, sx, sy);
        ctx.restore();
        continue;
      }
      const ctx = fit(s, at);
      ctx.clearRect(-at.left, at.y0, at.W + at.left + at.right, at.h);
      ctx.save(); clipTo(ctx, s, sx, at.y0 + at.h);
      for (const st of mine) if (touches2(st, sx, sy, -at.left, at.y0, at.W + at.right, at.y0 + at.h)) paintStroke(ctx, st, sx, sy);
      ctx.restore();
    }
  }
  const touches2 = (st: Stroke, sx: number, sy: number, x1: number, y1: number, x2: number, y2: number) => {
    const b = boxOf(st, sx, sy), m = st.tool === "pen" || st.tool === "hl" ? st.w * sx / REF + 2 : 14;
    return b[0] * sx - m < x2 && b[2] * sx + m > x1 && b[1] * sy - m < y2 && b[3] * sy + m > y1;
  };
  /** Adds one finished stroke to what's already drawn; false when the canvas doesn't reach it. */
  function stamp(st: Stroke, s: Surface) {
    const { sx, sy } = unit(s), b = boxOf(st, sx, sy);
    if (!s.has || !s.canvas || s.has.W !== s.el.clientWidth || (s.el.dataset.bleed && !s.has.left && !s.has.right && s.page === undefined && beside(st, s.has.W)) || b[1] * sy < s.has.y0 || b[3] * sy > s.has.y0 + s.has.h) return false;
    const ctx = brush(s);
    ctx.save(); clipTo(ctx, s, sx, s.has.y0 + s.has.h); paintStroke(ctx, st, sx, sy); ctx.restore();
    return true;
  }
  /** Writing below the end of the text: the writing area grows to hold the ink. After the pencil has written here there's
      always most of a screen of empty page left under it. */
  let wroteHere = false;
  function grow() {
    let maxY = 0;
    const w = wrap.clientWidth || REF, bw = wrap.getBoundingClientRect().width || w;
    for (const st of strokes()) if (st.page === undefined) maxY = Math.max(maxY, boxOf(st, bw, bw)[3]);
    const cap = +(wrap.dataset.pagesh || 0); // pages added by hand: the writing ends at the last page
    const px = maxY ? Math.ceil(maxY * w + (wroteHere ? Math.max(160, innerHeight * 0.6) : 160)) : 0, want = px ? `${cap ? Math.min(cap, px) : px}px` : "";
    if (wrap.style.minHeight !== want) wrap.style.minHeight = want;
  }
  /** The tape under a point (in surface units), topmost first. */
  function tapeAt(s: Surface, x: number, y: number) {
    const { sx, sy } = unit(s);
    return [...strokes()].reverse().find(st => st.tool === "tape" && st.page === s.page && onTape(st, x * sx, y * sy, sx, sy));
  }
  function toggleTape(id: string) { if (revealed.has(id)) revealed.delete(id); else revealed.add(id); redraw(); syncBar(); }
  const tapes = () => strokes().filter(st => st.tool === "tape");

  /* ----- pen input ----- */
  let live: { s: Surface; st: Stroke; pid: number; at: number; far: number; x0: number; y0: number; lasso?: number[]; snapped?: boolean; tape?: string; hit?: HTMLElement; soft?: boolean } | null = null;
  let holdTimer = 0, holdAt: [number, number] = [0, 0];
  const interactive = (t: Element | null) => !!t?.closest("button, a, input, textarea, select, label, .pin, .pdfcard, .mws, .floatbtn, .inkbar, .pagehints, .pdfmissing, .ptop, .originbar, .toolbar, .toolstack, .mout, .inksel, .inktext");
  /* What the pencil can write over: a stroke that starts on one of these is ink, and only a tap presses it. */
  const pressable = (t: Element | null) => (t && !t.closest(".pin.free") ? t.closest<HTMLElement>("#editor .pin, .pdfpin, .rail .rdot, .mout button, #editor a") : null);
  const blocked = (e: PointerEvent) => { const t = e.target as Element | null; return e.pointerType === "pen" && t && paper.contains(t) && (pressable(t) || t.closest(".mout, .tapzone") && !t.closest("input, textarea, select")) ? false : interactive(t); };
  /* After + Marker, the next tap on the page drops the marker there, pencil or not: it isn't ink */
  const dropping = () => paper.classList.contains("dropping");
  const wantsInk = (e: PointerEvent) => !dropping() && !readOnly && (e.pointerType === "pen" || (mouseInk && e.pointerType === "mouse" && e.button === 0) || (fingerInk && e.pointerType === "touch"));
  /* Draw with finger: one finger writes, two fingers scroll the page (as in Goodnotes and Notability) */
  const touches = new Map<number, number>();
  let panning = false;
  function scroller(): Element {
    for (let el = wrap.parentElement; el; el = el.parentElement) { const o = getComputedStyle(el).overflowY; if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight) return el; }
    return document.scrollingElement || document.documentElement;
  }
  /* While a stroke is being written its surface is measured once, and again only if the page moves under it. */
  let seen: { s: Surface; left: number; top: number; sx: number; sy: number; lo: number; hi: number; ymax: number } | null = null;
  function measure(s: Surface) {
    if (seen?.s === s) return seen;
    const { r, sx, sy } = unit(s), [lo, hi] = xb(s);
    return (seen = { s, left: r.left + s.el.clientLeft, top: r.top + s.el.clientTop, sx, sy, lo, hi, ymax: yMax(s) });
  }
  const point = (s: Surface, e: PointerEvent): [number, number, number] => {
    const { left, top, sx, sy, lo, hi, ymax } = measure(s);
    // a ball pen draws an even line; the fountain pen follows the pencil's pressure
    const pr = e.pointerType === "pen" && e.pressure > 0 && !(tool === "pen" && penStyle === "ball") ? e.pressure : 0.5;
    return [round(Math.max(lo, Math.min(hi, (e.clientX - left) / sx))), round(Math.max(0, Math.min(ymax, (e.clientY - top) / sy))), Math.round(pr * 100) / 100]; // nothing goes past the page's edges
  };

  /* The stroke being written, over the page: `wet` holds what's been written so far and only ever gets the newest piece;
     `tip` is wiped each time and holds the last bit up to the pencil, and where the browser expects it to go next. */
  const wet = canvasFor("inkwet"), tip = canvasFor("inkwet");
  document.body.append(wet, tip);
  let drawn = 0, wetBox: number[] | null = null, tipBox: number[] | null = null, wetDpr = 1;
  function brushes(st: Stroke) {
    const m = seen!, out = [wet, tip].map(c => { const x = c.getContext("2d")!; x.setTransform(wetDpr, 0, 0, wetDpr, m.left * wetDpr, m.top * wetDpr); x.lineCap = "round"; x.lineJoin = "round"; x.strokeStyle = x.fillStyle = shade(st); return x; });
    return out as [CanvasRenderingContext2D, CanvasRenderingContext2D];
  }
  function startWet(st: Stroke) {
    wetDpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.round(innerWidth * wetDpr), h = Math.round(innerHeight * wetDpr);
    for (const c of [wet, tip]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = innerWidth + "px"; c.style.height = innerHeight + "px"; }
    // the page scrolls under the header, so the line being written stops there too
    const v = scroller().getBoundingClientRect(), clip = `inset(${Math.max(0, v.top)}px 0 ${Math.max(0, innerHeight - v.bottom)}px 0)`;
    wet.style.clipPath = tip.style.clipPath = clip;
    const hl = st.tool === "hl", dark = darkPage() && st.page === undefined;
    wet.style.opacity = hl && !st.grad ? (dark ? "0.3" : "0.38") : ""; wet.style.mixBlendMode = hl && !dark ? "multiply" : "";
    drawn = 0; wetBox = tipBox = null;
  }
  const wipe = (c: HTMLCanvasElement, b: number[] | null) => { if (!b) return; const x = c.getContext("2d")!; x.setTransform(wetDpr, 0, 0, wetDpr, 0, 0); x.clearRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); };
  /** Grows a box (in the window's pixels) to hold the points from `i` on, with room for the line's thickness. */
  function around(b: number[] | null, p: number[], i: number, w: number) {
    const m = seen!, pad = w * 1.4 + 3;
    b = b || [Infinity, Infinity, -Infinity, -Infinity];
    for (; i < p.length; i += 3) { const x = m.left + p[i] * m.sx, y = m.top + p[i + 1] * m.sy; b[0] = Math.min(b[0], x - pad); b[1] = Math.min(b[1], y - pad); b[2] = Math.max(b[2], x + pad); b[3] = Math.max(b[3], y + pad); }
    return b;
  }
  function endWet() { wipe(wet, wetBox); wipe(tip, tipBox); wetBox = tipBox = null; drawn = 0; }
  /** Draws what's new in the live stroke; `ahead` are the points the browser predicts. */
  function drawWet(ahead: number[] = []) {
    if (!live) return;
    const st = live.st, p = st.pts, { sx, sy } = measure(live.s), w = st.w * sx / REF, [a, b] = brushes(st);
    if (live.lasso || st.grad || st.tool === "tape" || live.snapped) { // these change as a whole: draw the one stroke again
      wipe(wet, wetBox); wetBox = around(null, p, 0, st.tool === "tape" ? w : Math.max(w, 4));
      brushes(st);
      if (live.lasso) { a.save(); a.setLineDash([5, 5]); a.strokeStyle = "#6c5ce7"; a.lineWidth = 1.5; a.beginPath(); a.moveTo(p[0] * sx, p[1] * sy); for (let i = 3; i < p.length; i += 3) a.lineTo(p[i] * sx, p[i + 1] * sy); a.stroke(); a.restore(); }
      else paintStroke(a, st, sx, sy);
      return;
    }
    const n = p.length;
    if (!drawn) { wetBox = around(wetBox, p, 0, w); if (st.tool === "hl") { a.beginPath(); a.arc(p[0] * sx, p[1] * sy, w / 2, 0, 7); a.fill(); } else dot(b, st, sx, sy), tipBox = around(tipBox, p, 0, w); drawn = 3; }
    if (n > drawn) {
      wetBox = around(wetBox, p, drawn - 3, w);
      if (st.tool === "hl") { a.lineWidth = w; a.beginPath(); a.moveTo(p[drawn - 3] * sx, p[drawn - 2] * sy); for (let i = drawn; i < n; i += 3) a.lineTo(p[i] * sx, p[i + 1] * sy); a.stroke(); }
      else for (let i = drawn; i < n; i += 3) { a.lineWidth = thick(p, i, w); a.beginPath(); piece(a, p, i, sx, sy); a.stroke(); }
      drawn = n;
    }
    if (st.tool === "hl" || n < 6) return;
    wipe(tip, tipBox); brushes(st);
    const q = [...p.slice(n - 6), ...ahead];
    tipBox = around(null, q, 0, w);
    b.lineWidth = thick(p, n - 3, w); b.beginPath(); b.moveTo((q[0] + q[3]) / 2 * sx, (q[1] + q[4]) / 2 * sy); b.lineTo(q[3] * sx, q[4] * sy);
    for (let i = 6; i < q.length; i += 3) b.lineTo(q[i] * sx, q[i + 1] * sy);
    b.stroke();
  }

  const onDown = (e: PointerEvent) => {
    const target = e.target as Element;
    if (live && e.pointerType === "pen") finish(live, null); // its up never came: keep what it wrote
    if (fingerInk && !readOnly && e.pointerType === "touch" && !interactive(target) && surfaceAt(target)) {
      touches.set(e.pointerId, e.clientY);
      if (touches.size >= 2) { // a second finger: scroll, don't write. A line already under way stays; the start of a pinch doesn't
        e.preventDefault();
        if (live) { if (live.st.pts.length > 18 || performance.now() - live.at > 250) finish(live, null); else { live = null; sweeping = null; endWet(); redraw(); } }
        panning = true; return;
      }
    }
    if (readOnly && e.pointerType === "pen") return; // read only: the pencil scrolls and reads
    if (e.pointerType === "pen") {
      if (!pencilSeen()) { try { localStorage.setItem(PENCIL, "1"); } catch { /* fine */ } }
      if (scribble()) { typeDown(e); return; }
      if (!blocked(e)) lock(true);
    }
    // a mouse that isn't writing on a tape uncovers it, or covers it again (a finger: onTap)
    const s0 = e.pointerType === "touch" || interactive(target) || dropping() ? null : surfaceAt(target);
    if (s0 && !wantsInk(e) && !document.querySelector(".paper.testing")) {
      seen = null;
      const [x, y] = point(s0, e), t = tapeAt(s0, x, y);
      if (t) { e.preventDefault(); e.stopPropagation(); toggleTape(t.id); return; }
    }
    if (e.pointerType !== "pen" && e.pointerType !== "touch" && locked && target.closest?.(".ProseMirror")) lock(false); // a trackpad on the text: type
    if (!wantsInk(e) || blocked(e) || document.querySelector(".paper.testing")) return;
    const s = surfaceAt(target, e.pointerType === "pen", e.clientX, e.clientY);
    if (!s) return;
    e.preventDefault(); e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.(); // no keyboard popping up under the pencil
    const sl = getSelection(); if (sl && !sl.isCollapsed) sl.removeAllRanges(); // a word the hand picked up while it rested
    try { paper.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    clearSelection();
    seen = null;
    const base = { s, pid: e.pointerId, at: performance.now(), far: 0, x0: e.clientX, y0: e.clientY };
    if (tool === "text") { const [x, y] = point(s, e); startText(s, x, y); if (e.pointerType === "pen") showBar(); return; }
    aside(e);
    if (tool === "erase") { sweeping = strokes().slice(); last = null; live = { ...base, st: { id: "", tool: "pen", color, w: 0, pts: [] } }; erase(s, e); return; } // one sweep, one undo
    const first = point(s, e), pg = s.page !== undefined ? { page: s.page } : {};
    if (tool === "tape") { live = { ...base, st: { id: uid(), tool: "tape", color: tapeColor, w: TAPE_W, ...pg, pts: first } }; startWet(live.st); return; }
    const loop = tool === "lasso" || tool === "select";
    const hl = tool === "hl";
    const onTapeNow = !loop ? tapeAt(s, first[0], first[1]) : undefined; // a tap with the pen on a tape opens it too
    live = { ...base, tape: onTapeNow?.id, hit: e.pointerType === "pen" ? pressable(target) || undefined : undefined, soft: e.pointerType === "pen" && !(e.pressure > 0), st: { id: uid(), tool: hl ? "hl" : "pen", color: hl ? hlColor : color, w: hl ? hlW : width, ...(hl && hlGrad ? { grad: hlGrad } : {}), ...pg, pts: first }, lasso: loop ? [e.clientX, e.clientY] : undefined };
    holdAt = [e.clientX, e.clientY];
    startWet(live.st);
    if (!loop) drawWet();
  };
  const onHover = (e: PointerEvent) => {
    if (e.pointerType === "pen" && !live && !locked && !readOnly && pencilDevice() && !scribble()) lock(true); // a hovering pencil (newer iPads) locks before it touches
    bubbleAt(e);
  };
  /* the eraser's bubble follows the pencil or mouse, so you can see exactly what it will take */
  const bubble = document.createElement("div");
  bubble.className = "erasebubble"; bubble.hidden = true; bubble.setAttribute("aria-hidden", "true");
  document.body.appendChild(bubble);
  function bubbleAt(e: PointerEvent) {
    const on = tool === "erase" && !scribble() && (e.pointerType === "pen" ? !bar.hidden || mouseInk : mouseInk) && !interactive(e.target as Element) && !!surfaceAt(e.target as Element);
    bubble.hidden = !on;
    if (on) { bubble.style.width = bubble.style.height = eraseR * 2 + "px"; bubble.style.transform = `translate(${e.clientX - eraseR}px,${e.clientY - eraseR}px)`; }
  }
  /** Draw and hold still: the stroke snaps to the shape it's closest to (a highlighter only snaps straight). */
  function holdSnap() {
    if (!live || live.lasso || live.snapped || (tool !== "pen" && tool !== "hl") || live.st.pts.length < 18) return;
    const { sx, sy } = measure(live.s), bx = box(live.st, sx, sy);
    if (Math.hypot((bx[2] - bx[0]) * sx, (bx[3] - bx[1]) * sy) < 48) return; // a pause in the middle of a letter isn't a shape
    const sn = toShape(live.st.pts, sx, sy);
    if (!sn || (tool === "hl" && sn.length / 3 !== 17)) return; // 17 points: the line toShape draws
    live.st.pts = sn; live.snapped = true;
    if (tool === "pen" && shapeFill && closed(sn)) live.st.fill = true;
    wipe(tip, tipBox); tipBox = null;
    drawWet();
    try { navigator.vibrate?.(8); } catch { /* fine */ }
  }
  const onMove = (e: PointerEvent) => {
    if (panning && touches.has(e.pointerId)) { const y0 = touches.get(e.pointerId)!; touches.set(e.pointerId, e.clientY); scroller().scrollBy(0, (y0 - e.clientY) / Math.max(1, touches.size - 1)); e.preventDefault(); return; }
    if (typing && e.pointerId === typing.pid) typing.far = Math.max(typing.far, Math.hypot(e.clientX - typing.x, e.clientY - typing.y));
    if (!live || e.pointerId !== live.pid) return;
    if (e.pointerType === "pen" && e.buttons === 0 && e.pressure === 0) { finish(live, null); return; } // hovering: it was lifted and the up was lost
    e.preventDefault();
    if (tool === "erase") { bubbleAt(e); erase(live.s, e); return; }
    if (live.snapped) return; // a snapped shape stays as it is until the pencil lifts
    live.far = Math.max(live.far, Math.hypot(e.clientX - live.x0, e.clientY - live.y0));
    const more = (k: "getCoalescedEvents" | "getPredictedEvents") => { const f = (e as unknown as Record<string, (() => PointerEvent[]) | undefined>)[k]; return typeof f === "function" ? f.call(e) : []; };
    const evs = more("getCoalescedEvents"), near = 1.1 / measure(live.s).sx;
    for (const ce of evs.length ? evs : [e]) add(ce, near);
    if (Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > 5) { holdAt = [e.clientX, e.clientY]; clearTimeout(holdTimer); holdTimer = window.setTimeout(holdSnap, 600); }
    const s = live.s, ahead = live.st.tool === "pen" && !live.lasso ? more("getPredictedEvents").slice(0, 3).flatMap(q => point(s, q)) : [];
    drawWet(ahead);
  };
  /** One more point for the live stroke; `near` is how close (in widths) counts as not having moved. */
  function add(ce: PointerEvent, near: number) {
    if (!live) return;
    const q = point(live.s, ce), p = live.st.pts, n = p.length;
    if (live.lasso) { live.lasso.push(ce.clientX, ce.clientY); p.push(...q); return; }
    if (live.st.tool === "tape") { live.st.pts = [p[0], p[1], p[2], q[0], q[1], 0.5]; return; } // tape runs straight from where it started
    if (live.soft && ce.pressure > 0) { live.soft = false; p[2] = q[2]; } // the pencil's first touch can come without its pressure
    if (Math.abs(p[n - 3] - q[0]) + Math.abs(p[n - 2] - q[1]) < near) return; // skip jitter
    p.push(...q);
  }
  const onUp = (e: PointerEvent) => {
    if (touches.delete(e.pointerId) && !touches.size) panning = false;
    if (typing && e.pointerId === typing.pid) typeUp(e);
    if (!live || e.pointerId !== live.pid) return;
    // a finger's line that turned out to be the hand holding the pencil
    if (e.pointerType === "touch" && e.type === "pointercancel" && pencilNear()) { live = null; sweeping = null; clearTimeout(holdTimer); endWet(); redraw(); return; }
    finish(live, e);
  };
  /** The pencil lifted, or the system took it away: either way, what was written stays. */
  function finish(done: NonNullable<typeof live>, e: PointerEvent | null) {
    clearTimeout(holdTimer);
    const up = e?.type === "pointerup" ? e : null, quick = performance.now() - done.at < 350;
    // a quick dash can lift before the browser says it moved
    if (up && !done.snapped && tool !== "erase") { done.far = Math.max(done.far, Math.hypot(up.clientX - done.x0, up.clientY - done.y0)); if (done.far >= 1.5) add(up, 0.6 / measure(done.s).sx); }
    live = null;
    unaside();
    const pen = !e || e.pointerType === "pen", tap = !!up && done.far < 6, told = (what: string) => dispatchEvent(new CustomEvent("lb-ink", { detail: what }));
    if (tookPen(done.pid)) { sweeping = null; endWet(); redraw(done.s); told("closed something"); return; } // the tap closed a card
    if (pen && bar.hidden) showBar();
    if (tool === "erase") {
      const before = kept(), after = sweeping || before; sweeping = null; last = null;
      if (changed(before, after)) commit(after); else redraw(done.s);
      if (autoDeselect && prevTool !== "erase") { tool = prevTool; syncBar(); } // back to the tool before the eraser
      return;
    }
    if (done.hit && tap && quick) { endWet(); dropClick(up!.clientX, up!.clientY); told("pressed a marker"); if (done.hit.isConnected) press(done.hit); return; }
    if (done.lasso) { endWet(); if (!up) return; if (tool === "select") finishSelect(done); else finishLasso(done); return; }
    // a tap (not a stroke) on a tape opens or closes it
    if (done.tape && tap) { endWet(); toggleTape(done.tape); return; }
    const { sx, sy } = measure(done.s), p = done.st.pts;
    if (done.st.tool === "tape" && (p.length < 6 || Math.hypot((p[3] - p[0]) * sx, (p[4] - p[1]) * sy) < 12)) { endWet(); return; }
    if (tool === "shape" && !done.snapped) { const sn = toShape(p, sx, sy); if (sn) { done.st.pts = sn; done.snapped = true; if (shapeFill && closed(sn)) done.st.fill = true; } }
    else if (!done.snapped && done.st.tool !== "tape") done.st.pts = slim(p, sx, sy);
    const all = strokes(), count = all.reduce((t, s) => t + s.pts.length / 3, 0);
    if (count + done.st.pts.length / 3 > MAX_POINTS) { endWet(); toast("This note is full of handwriting. Start a new page for more."); return; }
    if (e) inkAt(e.type === "pointercancel" ? done.x0 : e.clientX, e.type === "pointercancel" ? done.y0 : e.clientY); else inkAt(done.x0, done.y0);
    if (done.s === writeS) wroteHere = true;
    commit([...all, done.st], done.s, done.st);
    endWet();
    told(`ink kept (${e ? e.type.replace("pointer", "") : "no up"})`);
    if (transcribe && !isIPad() && tool === "pen" && done.st.tool === "pen" && !done.snapped && canRead()) queueTranscribe(done.s, done.st.id);
  }
  /** Ink changed by hand: one undo step, on the page now and saved in a moment. `added` is the one new stroke, if that's all. */
  function commit(next: Stroke[], s?: Surface, added?: Stroke) {
    undo.push(strokes()); if (undo.length > 40) undo.shift(); redo.length = 0;
    keep(next);
    if (added && s) { if (!stamp(added, s)) { grow(); redraw(s); } } else redraw(s);
    canUndo();
  }
  function canUndo() { for (const root of [bar, strip]) { root.querySelectorAll<HTMLButtonElement>('[data-a="undo"]').forEach(b => (b.disabled = !undo.length && !(scribble() && root === bar))); root.querySelectorAll<HTMLButtonElement>('[data-a="redo"]').forEach(b => (b.disabled = !redo.length)); } }
  async function save(next: Stroke[], step = true) {
    if (step) { undo.push(strokes()); if (undo.length > 40) undo.shift(); redo.length = 0; }
    keep(next);
    const saved = flush();
    redraw();
    syncBar();
    await saved;
  }
  function step(from: Stroke[][], to: Stroke[][]) {
    const next = from.pop();
    if (!next) return;
    to.push(strokes()); clearSelection(); keep(next); void flush(); redraw(); syncBar();
  }
  const doUndo = () => step(undo, redo), doRedo = () => step(redo, undo);
  /** Rubs out the ink under the bubble, along the whole path the pointer moved since the last event (a quick swipe
   *  doesn't skip): just the part under it (precise) or every stroke it touches (whole stroke), of the kinds the
   *  filter allows. */
  function erase(s: Surface, e: PointerEvent) {
    const { left, top, sx, sy } = measure(s), evs = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() || [];
    const was = sweeping!, part: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ce of evs.length ? evs : [e]) {
      const x = ce.clientX - left, y = ce.clientY - top;
      const from = last || [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (eraseR / 2)));
      for (let k = 1; k <= n; k++) sweeping = rubOut(sweeping!, s.page, from[0] + (x - from[0]) * k / n, from[1] + (y - from[1]) * k / n, eraseR, sx, sy, { whole: eraseWhole, only: eraseOnly }, boxOf);
      last = [x, y];
      part[0] = Math.min(part[0], x, from[0]); part[1] = Math.min(part[1], y, from[1]); part[2] = Math.max(part[2], x, from[0]); part[3] = Math.max(part[3], y, from[1]);
    }
    if (sweeping === was) return;
    // only the part it went over is drawn again, unless something went whole (or a gradient has to stretch over what's left)
    const left2 = new Set(sweeping), gone = was.filter(st => !left2.has(st)), m = eraseR + 40 * sx / REF;
    if (gone.some(st => eraseWhole || st.grad || st.fill || (st.tool !== "pen" && st.tool !== "hl"))) redraw(s);
    else redraw(s, [part[0] - m, part[1] - m, part[2] + m, part[3] + m]);
  }
  function finishLasso(done: NonNullable<typeof live>) {
    const poly = done.lasso!;
    if (poly.length < 12) return;
    const { r, sx, sy } = unit(done.s);
    const caught = strokes().filter(st => st.page === done.s.page && st.tool === "pen" && inside(poly, r.left + centerX(st) * sx, r.top + centerY(st) * sy));
    if (!caught.length) { toast("Draw the loop around some handwriting to mark it."); return; }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const st of caught) for (let i = 0; i < st.pts.length; i += 3) { x1 = Math.min(x1, st.pts[i]); x2 = Math.max(x2, st.pts[i]); y1 = Math.min(y1, st.pts[i + 1]); y2 = Math.max(y2, st.pts[i + 1]); }
    tool = "pen"; syncBar();
    opts.onLasso(new DOMRect(r.left + x1 * sx, r.top + y1 * sy, (x2 - x1) * sx, (y2 - y1) * sy), done.s.page, caught.map(s => s.id));
  }

  /* ----- text boxes: tap with the Text tool to type anywhere on the page; tap a box to edit it ----- */
  let textEl: HTMLTextAreaElement | null = null;
  function startText(s: Surface, x: number, y: number, o: { fresh?: boolean; bg?: string } = {}) {
    const { sx, sy } = unit(s), [lo, edge] = xb(s), hi = s.page === undefined && x < 1 ? 1 - EDGE / sx : edge; // a box in the writing wraps with it
    const hit = o.fresh ? undefined : [...strokes()].reverse().find(st => st.tool === "text" && st.page === s.page && within(box(st, sx, sy), x, y, 6 / sx));
    const fs0 = textSize * sx / REF, minW = (o.bg ? fs0 * STICKY_W : fs0 * 4) / sx;
    const x0 = Math.max(lo, Math.min(hi - minW, x)); // a new box starts far enough in from the right edge to be typed in
    const st: Stroke = hit ? { ...hit } : { id: uid(), tool: "text", color: o.bg ? INK_COLORS[0] : color, w: textSize, text: "", ...(o.bg ? { bg: o.bg } : {}), ...(s.page !== undefined ? { page: s.page } : {}), pts: [x0, o.fresh ? y : y - fs0 * 0.6 / sy, 0.5] };
    st.mw = round(o.bg ? Math.min(hi - st.pts[0], (st.w * sx / REF) * STICKY_W / sx) : Math.max(0.03, hi - st.pts[0]));
    commitText();
    editingText = st.id;
    redraw(s);
    const ta = document.createElement("textarea");
    ta.className = "inktext" + (st.bg ? " sticky" : ""); ta.value = st.text || ""; ta.rows = 1; ta.spellcheck = true;
    ta.setAttribute("aria-label", st.bg ? "Sticky note" : "Text box");
    const fs = st.w * sx / REF, pad = st.bg ? fs * STICKY_PAD : 0;
    const dark = darkPage() && st.page === undefined && !st.bg;
    Object.assign(ta.style, { left: st.pts[0] * sx + "px", top: st.pts[1] * sy + "px", font: `500 ${fs}px ${TEXT_FONT}`, lineHeight: "1.3", padding: pad + "px", color: dark && st.color === INK_COLORS[0] ? "#e9e9f2" : st.color, ...(st.bg ? { background: st.bg } : {}) });
    const maxW = st.mw! * sx;
    const fit = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; if (st.bg) { ta.style.width = maxW + "px"; return; } ta.style.width = "auto"; ta.style.width = Math.min(Math.max(ta.scrollWidth + 4, fs * 4), maxW) + "px"; ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
    ta.oninput = fit;
    ta.onkeydown = e => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); ta.blur(); } };
    ta.onblur = () => commitText();
    (ta as HTMLTextAreaElement & { _st?: Stroke })._st = st;
    s.el.appendChild(ta);
    textEl = ta;
    fit();
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
  }
  function commitText() {
    const ta = textEl as (HTMLTextAreaElement & { _st?: Stroke }) | null;
    if (!ta) return;
    textEl = null; editingText = null;
    const st = ta._st!, text = ta.value.replace(/\s+$/, "");
    ta.remove();
    const all = strokes(), at = all.findIndex(x => x.id === st.id);
    if (!text) { if (at >= 0) void save(all.filter(x => x.id !== st.id)); else redraw(); return; }
    if (at >= 0 && all[at].text === text) { redraw(); return; }
    const next = { ...st, text };
    void save(at >= 0 ? all.map(x => (x.id === st.id ? next : x)) : [...all, next]);
  }

  /* ----- the select lasso: what it caught can be moved, resized, recolored, duplicated, deleted or marked ----- */
  let sel: { s: Surface; ids: Set<string>; el: HTMLElement } | null = null;
  function finishSelect(done: NonNullable<typeof live>) {
    const poly = done.lasso!;
    if (poly.length < 12) return;
    const { r, sx, sy } = unit(done.s);
    const caught = strokes().filter(st => { if (st.page !== done.s.page) return false; const b = box(st, sx, sy); return inside(poly, r.left + (b[0] + b[2]) / 2 * sx, r.top + (b[1] + b[3]) / 2 * sy); });
    if (!caught.length) { toast("Draw the loop around ink, highlights or text boxes to select them."); return; }
    showSelection(done.s, caught.map(st => st.id));
  }
  function selBox(): [number, number, number, number] | null {
    if (!sel) return null;
    const { sx, sy } = unit(sel.s);
    let b: [number, number, number, number] | null = null;
    for (const st of strokes()) if (sel.ids.has(st.id)) { const k = box(st, sx, sy); b = b ? [Math.min(b[0], k[0]), Math.min(b[1], k[1]), Math.max(b[2], k[2]), Math.max(b[3], k[3])] : k; }
    return b;
  }
  function placeSelection() {
    const b = selBox();
    if (!sel || !b) { clearSelection(); return; }
    const { sx, sy } = unit(sel.s), pad = 8;
    Object.assign(sel.el.style, { left: b[0] * sx - pad + "px", top: b[1] * sy - pad + "px", width: (b[2] - b[0]) * sx + pad * 2 + "px", height: (b[3] - b[1]) * sy + pad * 2 + "px" });
    sel.el.classList.toggle("below", b[1] * sy < 60);
  }
  function showSelection(s: Surface, ids: string[]) {
    clearSelection();
    const el = document.createElement("div");
    el.className = "inksel";
    el.innerHTML = `<div class="inkselbar" role="toolbar" aria-label="Selection">
        ${INK_COLORS.map((c, i) => `<button class="isw" data-rc="${c}" style="--ic:${c}" aria-label="Make it ${["black", "blue", "red", "green"][i]}"><i></i></button>`).join("")}
        <span class="ibsep"></span>
        <button data-sa="mark" title="Put a marker on this">Marker</button>
        <button data-sa="dup" title="Duplicate (Ctrl/⌘ D)">Duplicate</button>
        <button data-sa="del" class="danger" title="Delete (Delete key)">Delete</button>
        <button data-sa="done" aria-label="Done" title="Done (Esc)">✓</button>
      </div><span class="inkselh" aria-label="Resize" title="Drag to resize"></span>`;
    s.el.appendChild(el);
    sel = { s, ids: new Set(ids), el };
    placeSelection();
    el.addEventListener("pointerdown", onSelDown);
    el.querySelector(".inkselbar")!.addEventListener("click", onSelAction);
    addEventListener("keydown", onSelKey, true);
    addEventListener("pointerdown", onSelOutside, true);
  }
  function clearSelection() {
    if (!sel) return;
    sel.el.remove(); sel = null;
    removeEventListener("keydown", onSelKey, true);
    removeEventListener("pointerdown", onSelOutside, true);
  }
  const onSelOutside = (e: PointerEvent) => { if (sel && !sel.el.contains(e.target as Node) && !bar.contains(e.target as Node) && !stack.contains(e.target as Node)) clearSelection(); };
  const onSelKey = (e: KeyboardEvent) => {
    if (!sel || (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable=true]")) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); clearSelection(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); selAction("del"); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") { e.preventDefault(); selAction("dup"); }
  };
  function onSelAction(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || !sel) return;
    if (b.dataset.rc) { const c = b.dataset.rc, ids = sel.ids; void save(strokes().map(st => (ids.has(st.id) && st.tool !== "hl" && st.tool !== "img" ? { ...st, color: c } : st))).then(placeSelection); }
    else selAction(b.dataset.sa!);
  }
  function selAction(a: string) {
    if (!sel) return;
    const ids = sel.ids, s = sel.s;
    if (a === "done") clearSelection();
    else if (a === "del") { clearSelection(); void save(strokes().filter(st => !ids.has(st.id))); }
    else if (a === "dup") {
      const b = selBox(), [, hi] = xb(s), ox = b && b[2] + 0.02 > hi ? -0.02 : 0.02; // the copy goes right, or left if that would cross the edge
      const all = strokes(), copies = all.filter(st => ids.has(st.id)).map(st => ({ ...st, id: uid(), pts: st.pts.map((v, i) => (i % 3 === 2 ? v : i % 3 === 0 ? v + ox : v + 0.02)) }));
      if (all.reduce((t, x) => t + x.pts.length / 3, 0) + copies.reduce((t, x) => t + x.pts.length / 3, 0) > MAX_POINTS) { toast("This note is full of handwriting. Start a new page for more."); return; }
      void save([...all, ...copies]).then(() => showSelection(s, copies.map(c => c.id)));
    } else if (a === "mark") {
      const b = selBox(), { r, sx, sy } = unit(s), caught = [...ids];
      clearSelection();
      if (b) opts.onLasso(new DOMRect(r.left + b[0] * sx, r.top + b[1] * sy, (b[2] - b[0]) * sx, (b[3] - b[1]) * sy), s.page, caught);
    }
  }
  /** Drag inside the box to move it; drag the corner to resize it (from its top-left corner, keeping its shape). */
  function onSelDown(e: PointerEvent) {
    if (!sel || (e.target as HTMLElement).closest(".inkselbar")) return;
    e.preventDefault(); e.stopPropagation();
    const s = sel.s, ids = sel.ids, { sx, sy } = unit(s), b0 = selBox()!, base = strokes(), x0 = e.clientX, y0 = e.clientY;
    const resize = !!(e.target as HTMLElement).closest(".inkselh");
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* fine */ }
    const [lo, hi] = xb(s), ymax = yMax(s);
    const move = (ev: PointerEvent) => {
      // it stays between the page's edges (and above the last page's bottom, when pages are added by hand)
      const dx = Math.max(lo - b0[0], Math.min(hi - b0[2], (ev.clientX - x0) / sx)), dy = Math.max(-b0[1], Math.min(ymax - b0[3], (ev.clientY - y0) / sy));
      if (resize) {
        const fmax = Math.min((hi - b0[0]) / Math.max(1e-4, b0[2] - b0[0]), (ymax - b0[1]) / Math.max(1e-4, b0[3] - b0[1]));
        const f = Math.max(0.15, Math.min(8, fmax, ((b0[2] - b0[0]) * sx + ev.clientX - x0) / Math.max(4, (b0[2] - b0[0]) * sx)));
        sweeping = base.map(st => ids.has(st.id) ? { ...st, w: st.tool === "img" ? Math.max(20, Math.min(1990, st.w * f)) : Math.max(0.6, Math.min(59, st.w * f)), ...(st.mw ? { mw: round(st.mw * f) } : {}), pts: st.pts.map((v, i) => (i % 3 === 0 ? b0[0] + (v - b0[0]) * f : i % 3 === 1 ? b0[1] + (v - b0[1]) * f : v)) } : st);
      } else sweeping = base.map(st => ids.has(st.id) ? { ...st, pts: st.pts.map((v, i) => (i % 3 === 0 ? round(v + dx) : i % 3 === 1 ? round(Math.max(0, v + dy)) : v)) } : st);
      redraw(s); placeSelection();
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      const after = sweeping; sweeping = null;
      if (after && changed(base, after)) void save(after).then(placeSelection); else { redraw(); placeSelection(); }
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  }

  /* ----- fingers: what a tap on the page means, once palm.ts is sure it was one ----- */
  let caretAt: { x: number; y: number; until: number } | null = null;
  const offTap = onTap(t => {
    if (!paper.contains(t.target) || dropping() || fingerInk) return;
    if (titleEl && t.target === titleEl) { titleEl.readOnly = false; return; }
    const card = t.target.closest<HTMLElement>(".pdfcard .pcbody");
    if (card) { card.contentEditable = "true"; return; }
    const s = !interactive(t.target) && !document.querySelector(".paper.testing") ? surfaceAt(t.target) : null;
    if (s) {
      const { r, sx, sy } = unit(s), tape = tapeAt(s, (t.x - r.left) / sx, (t.y - r.top) / sy);
      if (tape) { toggleTape(tape.id); return true; }
    }
    if (locked && !readOnly && t.target.closest(".ProseMirror") && !t.target.closest(".pin, .mk, button")) { lock(false); caretAt = { ...t, until: performance.now() + 700 }; }
  });
  /* The tap that unlocked the text also puts the cursor there. The browser usually does; where the text wasn't editable
     yet when the finger landed, it doesn't. */
  const onClick = (e: MouseEvent) => {
    const c = caretAt, pm = wrap.querySelector<HTMLElement>(".ProseMirror");
    caretAt = null;
    if (!c || performance.now() > c.until || locked || !pm || pm.contains(document.activeElement) || !pm.contains(e.target as Node)) return;
    pm.focus({ preventScroll: true });
    const at = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(c.x, c.y);
    if (at && pm.contains(at.startContainer)) getSelection()?.collapse(at.startContainer, at.startOffset);
  };
  paper.addEventListener("click", onClick);
  /* A finger that holds on a word selects it even while the text is locked. Once it lifts, with no pencil about, the text
     opens so the words can be marked or changed. */
  let pickTimer = 0;
  const onPick = () => {
    clearTimeout(pickTimer);
    if (!locked || readOnly || pencilNear(1500)) return;
    pickTimer = window.setTimeout(() => {
      const sl = getSelection(), pm = wrap.querySelector<HTMLElement>("#editor .ProseMirror");
      if (dead || !locked || pencilNear(1500) || !sl || sl.isCollapsed || !pm?.contains(sl.anchorNode)) return;
      const { anchorNode: a, anchorOffset: ao, focusNode: f, focusOffset: fo } = sl;
      lock(false); pm.focus({ preventScroll: true });
      if (a && f) sl.setBaseAndExtent(a, ao, f, fo);
    }, 450);
  };
  document.addEventListener("selectionchange", onPick);

  /* ----- the Text side on an iPad: Scribble has the pencil. The page only hears from it when Scribble doesn't take it. ----- */
  let typing: { pid: number; x: number; y: number; far: number; s: Surface | null } | null = null, missed = 0, typedAt = 0, told = false;
  function typeDown(e: PointerEvent) {
    const t = e.target as Element, page = !interactive(t) && !dropping() ? surfaceAt(t) : null;
    if (t.closest?.(".ProseMirror")) lock(false);
    typing = { pid: e.pointerId, x: e.clientX, y: e.clientY, far: 0, s: page };
    if (page && page !== writeS) { e.preventDefault(); e.stopPropagation(); }
  }
  function typeUp(e: PointerEvent) {
    const t = typing!;
    typing = null;
    if (!t.s) return;
    // a PDF page has no lines to type on: the pencil opens a box to write in, right there
    if (t.s !== writeS) { seen = null; const { left, top, sx, sy } = measure(t.s); startText(t.s, Math.max(0, (t.x - left) / sx), Math.max(0, (t.y - top) / sy)); return; }
    if (t.far < 14 || told) return;
    // it moved like writing and the page got all of it: if no words follow, twice running, Scribble is off
    const at = performance.now();
    setTimeout(() => {
      if (dead || !scribble() || typedAt > at) { missed = 0; return; }
      if (++missed < 2) return;
      told = true;
      toast("Your iPad isn't turning writing into words. Turn on Scribble in the iPad's Settings, under Apple Pencil.", 8000);
    }, 2500);
    void e;
  }
  const onTyped = () => { typedAt = performance.now(); if (scribble()) { pencilWas(); clearTimeout(spareTimer); spareTimer = window.setTimeout(() => { if (!dead && scribble()) opts.spareLine?.(); }, 1200); } };
  let spareTimer = 0;
  wrap.addEventListener("input", onTyped);

  // Scribble and scrolling start from touchstart: stop them for the pencil only
  const onTouch = (e: TouchEvent) => {
    const t = e.target as Element;
    if (readOnly || dropping() || (scribble() && !t.closest?.(".pdfpage"))) return; // read only, or the Text side (Scribble has the text)
    if (![...e.touches].some(c => (c as Touch & { touchType?: string }).touchType === "stylus")) return;
    if (live || pressable(t) || (!interactive(t) && surfaceAt(t, true, e.touches[0].clientX, e.touches[0].clientY)) || t.closest?.(".tapzone, .mout")) e.preventDefault();
  };
  /* The page moved: under a stroke, the line keeps to the paper; otherwise draw what came into view. */
  let viewRaf = 0;
  const onScroll = () => {
    seen = null;
    if (live && tool !== "erase") { wipe(wet, wetBox); wipe(tip, tipBox); wetBox = tipBox = null; drawn = 0; drawWet(); }
    if (viewRaf) return;
    viewRaf = requestAnimationFrame(() => { viewRaf = 0; if (!dead && !live) lookAgain(); });
  };
  /** Draws surfaces that came near, and the stretch of a long note that's now in view. */
  function lookAgain() {
    const vh = innerHeight, inked = new Set(strokes().map(st => st.page));
    for (const s of surfaces()) {
      if (!inked.has(s.page)) continue;
      const at = reach(s), h = s.has;
      if (!!at !== !!h) { redraw(s); continue; }
      if (!at || !h || s.page !== undefined || (h.y0 === 0 && h.h >= at.h && at.y0 === 0)) continue;
      const top = -s.el.getBoundingClientRect().top; // redraw before the edge of what's drawn comes into view
      if ((top - vh * 0.4 < h.y0 && h.y0 > 0) || (top + vh * 1.4 > h.y0 + h.h && h.y0 + h.h < s.el.clientHeight)) redraw(s);
    }
  }
  /* Leaving the app mid-stroke keeps the stroke; coming back draws everything again (iPadOS can empty a canvas meanwhile). */
  const onShow = () => {
    if (document.visibilityState === "hidden") { if (live) finish(live, null); void flush(); return; }
    for (const s of surfaces()) s.has = undefined;
    wet.width = tip.width = 0; redraw();
  };
  const onGone = () => { if (live) finish(live, null); void flush(); };
  paper.addEventListener("pointerdown", onDown, true);
  paper.addEventListener("pointermove", onHover, true);
  const onLeaveText = () => setTimeout(() => { if (!dead && pencilDevice() && !scribble() && !wrap.contains(document.activeElement)) lock(true); }, 0);
  wrap.addEventListener("focusout", onLeaveText);
  addEventListener("pointermove", onMove, { passive: false });
  addEventListener("pointerup", onUp);
  addEventListener("pointercancel", onUp);
  addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onShow);
  addEventListener("pagehide", onGone); addEventListener("pageshow", onShow);
  paper.addEventListener("touchstart", onTouch, { passive: false, capture: true });
  paper.addEventListener("touchmove", onTouch, { passive: false, capture: true });

  /* ----- the tools: the same controls on the pen bar (bottom, for the pencil) and the top toolbar (always there) ----- */
  const sw = (attr: string, c: string, label: string, extra = "") => `<button type="button" class="sw2 ${extra}" data-${attr}="${c}" style="--ic:${c}" aria-label="${label}" title="${label}"><i></i></button>`;
  const palette = () => `${PALETTE.map(c => sw("c", c, NAMES[c] || c)).join("")}${customs.map(c => sw("c", c, "Custom " + c)).join("")}<label class="sw2 ccustom" title="Pick any color" aria-label="Pick any color"><input type="color" data-cc value="${esc(color)}"><i></i></label>`;
  const hlSwatches = () => `${HL_COLORS.map((c, i) => sw("hc", c, HL_NAMES[i] + " highlighter")).join("")}${Object.entries(GRADS).map(([k, g]) => `<button type="button" class="sw2 grad" data-hg="${k}" style="--ig:linear-gradient(90deg, ${g.join(", ")})" aria-label="${k[0].toUpperCase() + k.slice(1)} gradient highlighter" title="${k[0].toUpperCase() + k.slice(1)} gradient"><i></i></button>`).join("")}`;
  const sizes = (attr: string, vals: number[], names: string[], what: string, dot: (i: number) => number) => vals.map((v, i) => `<button type="button" class="szb" data-${attr}="${v}" aria-label="${names[i]} ${what}" title="${names[i]} ${what}"><i style="--z:${dot(i)}px"></i></button>`).join("");
  const seg = (attr: string, opts2: [string, string][]) => `<span class="segc">${opts2.map(([v, l]) => `<button type="button" data-${attr}="${v}">${l}</button>`).join("")}</span>`;
  const toggle = (attr: string, v: string, label: string) => `<button type="button" class="tgl" data-${attr}="${v}"><i aria-hidden="true"></i>${label}</button>`;
  const slider = (min: number, max: number, step: number) => `<label class="wrange"><span>Thickness</span><input type="range" data-wr min="${min}" max="${max}" step="${step}" aria-label="Thickness"></label>`;
  /** Everything a tool can be set to, laid out top to bottom (both pop-ups use it). */
  function optionsHTML(t: string) {
    switch (t) {
      case "pen": return `<h5>Pen</h5>${seg("ps", [["fountain", "Fountain"], ["ball", "Ball"]])}<div class="poprow">${sizes("pw", PEN_WIDTHS, ["Fine", "Medium", "Bold"], "pen", i => 4 + i * 3)}</div>${slider(0.8, 8, 0.2)}<h5>Color</h5><div class="popgrid" data-palette>${palette()}</div>`;
      case "hl": return `<h5>Highlighter</h5><div class="popgrid">${hlSwatches()}</div><div class="poprow">${sizes("hw", HL_WIDTHS, ["Thin", "Medium", "Wide"], "highlighter", i => 6 + i * 4)}</div>${slider(6, 34, 1)}`;
      case "erase": return `<h5>Eraser</h5><div class="poprow">${sizes("z", ERASER_SIZES, ["Small", "Medium", "Large"], "eraser", i => 6 + i * 5)}</div>${seg("ew", [["0", "Precise"], ["1", "Whole stroke"]])}<h5>Erases</h5><div class="popcol">${toggle("ef", "pen", "Pen and shapes")}${toggle("ef", "hl", "Highlighter")}${toggle("ef", "tape", "Tape")}${toggle("ef", "text", "Text boxes")}</div>${toggle("ad", "1", "Back to last tool after erasing")}`;
      case "shape": return `<h5>Shapes</h5>${toggle("sf", "1", "Fill closed shapes")}<div class="poprow">${sizes("pw", PEN_WIDTHS, ["Fine", "Medium", "Bold"], "line", i => 4 + i * 3)}</div><p class="pophint">With the pen or highlighter you can also draw and hold still to snap a shape.</p>`;
      case "text": return `<h5>Text size</h5><div class="poprow">${TEXT_SIZES.map((z, i) => `<button type="button" class="szb txt" data-fs="${z}" aria-label="${["Small", "Medium", "Large"][i]} text" title="${["Small", "Medium", "Large"][i]} text" style="font-size:${11 + i * 3}px">A</button>`).join("")}</div><h5>Color</h5><div class="popgrid" data-palette>${palette()}</div>`;
      case "tape": return `<h5>Tape</h5><div class="poprow">${TAPE_COLORS.map(c => sw("tc", c, "Tape color")).join("")}</div><div class="popcol"><button type="button" class="popbtn" data-a="tapes-hide">Cover all tapes</button><button type="button" class="popbtn" data-a="tapes-show">Show all tapes</button></div><p class="pophint">Tap a tape to uncover or cover it.</p>`;
      default: return "";
    }
  }
  const toolBtn = (k: string, cls: string) => `<button type="button" class="${cls}" data-t="${k}" aria-label="${TOOL_NAMES[k][0]}" title="${TOOL_NAMES[k][1]}${KEY_OF[k] ? ` (${KEY_OF[k]})` : ""}">${ICONS[k]}</button>`;
  /** Behind the pen bar's ⋯: the settings of the tool in hand, the other tools, then redo and putting the bar away. */
  const moreTools = () => `<div class="iopts">${optionsHTML(tool) || `<p class="pophint">${tool === "lasso" ? "Loop handwriting to put a marker on it." : "Loop ink, text or pictures to move, resize or delete them."}</p>`}</div>
    <h5>More tools</h5><div class="pbtools">${MORE_TOOLS.map(k => `<button type="button" class="popbtn poptool" data-t="${k}" aria-pressed="${tool === k}" aria-label="${TOOL_NAMES[k][0]}" title="${TOOL_NAMES[k][1]}">${ICONS[k]}<span>${({ select: "Lasso", lasso: "Mark" } as Record<string, string>)[k] || TOOL_NAMES[k][0]}</span></button>`).join("")}</div>
    <div class="pbfoot"><button type="button" class="popbtn poptool" data-a="redo">${ICON_REDO}<span>Redo</span></button>${mouseInk ? "" : `<button type="button" class="popbtn poptool" data-a="small">${CHEV_DOWN}<span>Tuck away</span></button>`}</div>`;
  function insertHTML() {
    const item = (k: string, label: string) => `<button type="button" class="popbtn poptool" data-ins="${k}">${INSERT_ICONS[k]}<span>${label}</span></button>`;
    const shape = (k: string, label: string) => `<button type="button" class="szb insshape" data-ins="${k}" aria-label="${label}" title="${label}">${INSERT_ICONS[k]}</button>`;
    return `<h5>On the page</h5><div class="popcol">${item("text", "Text box")}${item("sticky", "Sticky note")}${item("image", "Picture")}</div>
      <h5>Shapes</h5><div class="poprow">${shape("rect", "Rectangle")}${shape("ellipse", "Circle")}${shape("tri", "Triangle")}${shape("line", "Line")}${shape("arrow", "Arrow")}</div>
      <h5>In the text</h5><div class="popcol">${item("check", "Checklist")}${item("quote", "Quote")}${item("code", "Code block")}${item("hr", "Divider")}${item("marker", "Marker")}</div>
      ${opts.canAddPage?.() ? `<h5>Pages</h5><div class="popcol">${item("page", "New page")}</div>` : ""}`;
  }

  /* The pen bar: Ink or Text, then the pen, highlighter, eraser and undo; everything else is behind ⋯. It sits on the side
     of the screen it was last dragged to (its handle; a tap or the arrow keys move it too), so either hand can keep it
     out of the way, and it fades while the pencil writes close to it. */
  const bar = document.createElement("div");
  bar.className = "penbar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Pen bar");
  const canRead = () => typeof (navigator as Navigator & { createHandwritingRecognizer?: unknown }).createHandwritingRecognizer === "function" && typeof (window as Window & { HandwritingStroke?: unknown }).HandwritingStroke === "function";
  bar.innerHTML = `<button type="button" class="pb pbgrip" data-a="dock" aria-label="Move the pen bar" title="Drag the pen bar to any side of the screen">${ICON_GRIP}</button>
    <button type="button" class="pb pbgrow" data-a="small"></button>
    <div class="pbmode" role="group" aria-label="What the pencil writes"><button type="button" data-mode="ink" title="What you write stays handwriting">Ink</button><button type="button" data-mode="text" title="What you write turns into typed words">Text</button></div>
    <div class="pbtoolrow">${BAR_TOOLS.map(k => toolBtn(k, "pb")).join("")}</div>
    <button type="button" class="pb" data-a="undo" aria-label="Undo" title="Undo">${ICON_UNDO}</button>
    <button type="button" class="pb pbmore" data-a="opts" aria-haspopup="true" aria-expanded="false" aria-label="Colors, sizes and more tools" title="Colors, sizes and more tools">${DOTS}</button>
    <button type="button" class="pb pbdone" data-a="done" title="Stop writing with the mouse">Done</button>
    <div class="inkpop" data-pop data-for="opts" role="group" aria-label="Colors, sizes and more tools" hidden></div>`;
  document.body.appendChild(bar);
  const popEl = bar.querySelector<HTMLElement>(".inkpop")!, grip = bar.querySelector<HTMLElement>(".pbgrip")!;
  // the drift chip sits above the bar (people.css) when the bar is at the bottom
  const lift = () => document.body.style.setProperty("--bar", bar.offsetHeight && dock === "bottom" ? `${bar.offsetHeight + 10}px` : "0px");
  const tall = typeof ResizeObserver === "function" ? new ResizeObserver(lift) : null;
  tall?.observe(bar);
  let pop: "opts" | null = null, barAt: DOMRect | null = null;
  /** Puts the bar on its side of the screen, clear of the bars the note's own layout keeps there. */
  function place() {
    const cs = getComputedStyle(paper);
    for (const k of ["--note-top", "--note-bottom"]) bar.style.setProperty(k, cs.getPropertyValue(k).trim() || "0px");
    bar.style.setProperty("--stage-top", `${Math.max(0, Math.round(scroller().getBoundingClientRect().top))}px`);
    bar.dataset.dock = dock;
    barAt = null; lift();
  }
  function setDock(d: Dock) { dock = d; pop = null; place(); savePrefs(); syncBar(); }
  /** The bar fades while the pencil writes right by it. */
  function aside(e: PointerEvent) {
    if (bar.hidden) return;
    const b = (barAt ||= bar.getBoundingClientRect()), near = Math.max(b.left - e.clientX, e.clientX - b.right, b.top - e.clientY, e.clientY - b.bottom) < 90;
    if (near) bar.classList.add("aside");
  }
  const unaside = () => bar.classList.remove("aside");
  let gripped = false;
  grip.addEventListener("pointerdown", e => {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId;
    gripped = false;
    try { grip.setPointerCapture(pid); } catch { /* synthetic */ }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      if (!gripped && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      gripped = true; bar.classList.add("moving"); bar.style.translate = `${ev.clientX - x0}px ${ev.clientY - y0}px`;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      bar.classList.remove("moving"); bar.style.translate = "";
      if (!gripped || ev.type !== "pointerup") return;
      const d: Record<Dock, number> = { left: ev.clientX, right: innerWidth - ev.clientX, top: ev.clientY, bottom: innerHeight - ev.clientY };
      setDock(DOCKS.reduce((a, b) => (d[b] < d[a] ? b : a)));
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  });
  grip.addEventListener("keydown", e => { const d = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" } as Record<string, Dock>)[e.key]; if (d) { e.preventDefault(); setDock(d); } });

  /* the notebook tools: the tools, then colors and thickness, Insert and Page (each opens a pop-up below),
     then undo and redo. They live in the Marker menu, so the top of the note keeps only the Format bar's text tools. */
  const fmt = paper.querySelector<HTMLElement>("#toolbar");
  const stack = document.createElement("div");
  stack.className = "toolstack";
  const strip = document.createElement("div");
  strip.className = "notetools";
  strip.innerHTML = `<div class="ntrow" role="toolbar" aria-label="Notebook tools">
      <div class="ntgroup nttools">${TOP_TOOLS.map(k => toolBtn(k, "nt")).join("")}</div>
      <span class="ntsep"></span>
      <div class="ntgroup ntacts">
        <button type="button" class="nt ntstyle" data-a="style" aria-haspopup="true" aria-expanded="false" aria-label="Colors and thickness" title="Colors and thickness"><i class="ntsw"></i><i class="ntsz"></i>${CHEV_DOWN}</button>
        <button type="button" class="nt ntword" data-a="insert" aria-haspopup="true" aria-expanded="false" title="Insert a text box, sticky note, picture, shape and more">${ICON_PLUS}<span>Insert</span></button>
        ${opts.page ? `<button type="button" class="nt ntword ntpage" data-a="page" aria-haspopup="true" aria-expanded="false" title="Page: paper, one long page or pages, page size, go to a page">${ICON_PAGE}<span class="ntpagename">Page</span>${CHEV_DOWN}</button>` : ""}
      </div>
      <span class="ntfill"></span>
      <div class="ntgroup"><button type="button" class="nt" data-a="undo" aria-label="Undo ink" title="Undo"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5L4 9l4 4M4.5 9H12a4 4 0 010 8h-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="nt" data-a="redo" aria-label="Redo ink" title="Redo"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l4 4-4 4M15.5 9H8a4 4 0 000 8h2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="nt ntmore" data-a="more" aria-haspopup="true" aria-expanded="false" aria-label="More: read only, draw with finger, keyboard shortcuts" title="More: read only, draw with finger, keyboard shortcuts">${DOTS}</button></div>
    </div>
    <div class="ntpop" role="group" hidden></div>`;
  if (opts.toolsHost) { strip.classList.add("inmenu"); opts.toolsHost.append(strip); }
  else if (fmt) { fmt.before(stack); stack.append(strip, fmt); } else { paper.querySelector(".ptop")?.after(stack); stack.append(strip); }
  const ntpop = strip.querySelector<HTMLElement>(".ntpop")!;
  let topPop: "style" | "insert" | "page" | "more" | null = null, topKey = "", popKey = "";
  function moreHTML() {
    const keys: [string, string][] = [...Object.entries(KEYS).map(([k, t]) => [k.toUpperCase(), TOOL_NAMES[t][0]] as [string, string]), ["⌘/Ctrl Z", "Undo ink"], ["⇧⌘/Ctrl Z", "Redo ink"], ["Esc", "Done writing"]];
    return `<h5>Writing</h5><div class="popcol">${toggle("ro", "1", "Read only")}<p class="pophint">Scroll and read without marking the page. Tap any tool to write again.</p>${toggle("fi", "1", "Draw with finger")}<p class="pophint">One finger writes, two fingers scroll. For an iPad without an Apple Pencil.</p></div>
      <h5>Keyboard shortcuts</h5><dl class="kbdlist">${keys.map(([k, l]) => `<dt><kbd>${k}</kbd></dt><dd>${l}</dd>`).join("")}</dl>`;
  }
  function setReadOnly(on: boolean) {
    if (on === readOnly) return;
    readOnly = on;
    if (on) { commitText(); clearSelection(); pop = null; mouseInk = false; bar.hidden = true; lock(false); toast("Read only: scroll and read. Tap a tool to write again."); }
    opts.setReadOnly?.(on);
    if (!on && scribble()) lock(false);
  }
  /** A tool picked from the top toolbar or the keyboard: ready to write with it. */
  function chooseTool(t: Tool) { if (readOnly) setReadOnly(false); if (scribble()) setText(false); pick(t); ready(); }
  /** Write with what was just picked: a mouse can now too. On an iPad the pencil always could, and fingers keep scrolling. */
  function ready() { if (isIPad()) showBar(); else setMouseInk(true); }

  function pick(t: Tool) { if (t !== "erase") prevTool = t; else if (tool !== "erase") prevTool = tool; tool = t; }
  const shutPop = () => { if (pop) { pop = null; syncBar(); } };
  function act(b: HTMLElement, from: "bar" | "top") {
    const d = b.dataset;
    if (from === "top" && topPop === "page" && opts.page && ntpop.contains(b)) { if (opts.page.act(b)) topPop = null; topKey = ""; syncBar(); return; }
    const setting = !!(d.c || d.pw || d.hw || d.hc || d.hg || d.fs || d.z || d.tc);
    if (d.c) { color = d.c; if (tool !== "text" && tool !== "shape") pick("pen"); }
    else if (d.pw) { width = +d.pw; if (tool !== "shape") pick("pen"); }
    else if (d.hw) { hlW = +d.hw; pick("hl"); }
    else if (d.hc) { pick("hl"); hlColor = d.hc; hlGrad = null; }
    else if (d.hg) { pick("hl"); hlGrad = d.hg; hlColor = GRADS[d.hg][0]; }
    else if (d.fs) { pick("text"); textSize = +d.fs; }
    else if (d.z) { pick("erase"); eraseR = +d.z; try { localStorage.setItem(ERASER, d.z); } catch { /* fine */ } }
    else if (d.ps) penStyle = d.ps === "ball" ? "ball" : "fountain";
    else if (d.ew) eraseWhole = d.ew === "1";
    else if (d.ef) { if (eraseOnly.has(d.ef)) { if (eraseOnly.size > 1) eraseOnly.delete(d.ef); } else eraseOnly.add(d.ef); }
    else if (d.ad) autoDeselect = !autoDeselect;
    else if (d.sf) shapeFill = !shapeFill;
    else if (d.tc) { tapeColor = d.tc; pick("tape"); }
    else if (d.t === "typing") { topPop = null; pop = null; setMouseInk(false); bar.hidden = !pencilSeen(); lock(false); }
    else if (d.t) {
      const t = d.t as Tool;
      if (from === "top") {
        const writing = mouseInk || (isIPad() && !bar.hidden); // on an iPad the pencil always writes; a mouse only until Done
        topPop = tool === t && writing && HAS_OPTIONS.has(t) ? (topPop === "style" ? null : "style") : null; // tap the tool in hand again: its colors and thickness
        chooseTool(t);
      } else if (t === tool && BAR_TOOLS.includes(t)) pop = pop ? null : "opts"; // the tool in hand again: its colors and sizes
      else { pick(t); pop = null; }
    }
    else if (d.mode) setText(d.mode === "text");
    else if (d.a === "small") { small = !small; pop = null; place(); }
    else if (d.a === "dock") { if (gripped) { gripped = false; return; } setDock(DOCKS[(DOCKS.indexOf(dock) + 1) % 4]); return; }
    else if (d.a === "undo" && from === "bar" && scribble()) opts.undoText?.();
    else if (d.a === "undo") doUndo();
    else if (d.a === "redo") doRedo();
    else if (d.a === "opts") pop = pop === "opts" ? null : "opts";
    else if (d.a === "style") topPop = topPop === "style" ? null : "style";
    else if (d.a === "insert") topPop = topPop === "insert" ? null : "insert";
    else if (d.a === "page") topPop = topPop === "page" ? null : "page";
    else if (d.a === "more") topPop = topPop === "more" ? null : "more";
    else if (d.ro) setReadOnly(!readOnly);
    else if (d.fi) { fingerInk = !fingerInk; if (fingerInk && readOnly) setReadOnly(false); toast(fingerInk ? "Draw with finger: one finger writes, two fingers scroll." : "Fingers scroll and type again."); }
    else if (d.ins) { topPop = null; insert(d.ins); }
    else if (d.a === "tapes-hide") { revealed.clear(); redraw(); }
    else if (d.a === "tapes-show") { tapes().forEach(t => revealed.add(t.id)); redraw(); }
    else if (d.a === "done") { commitText(); clearSelection(); pop = null; setMouseInk(false); bar.hidden = !pencilSeen(); }
    if (setting && from === "top" && !mouseInk) ready(); // a color or size picked on the top toolbar: ready to write with it
    if (tool !== "select" && !d.ins) clearSelection();
    savePrefs();
    if (pop) oneMenu(shutPop);
    syncBar();
  }
  for (const root of [bar, strip]) {
    const from = root === bar ? "bar" : "top";
    root.addEventListener("pointerdown", e => e.stopPropagation());
    root.addEventListener("click", e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("button");
      if (b && root.contains(b)) act(b, from);
    });
    root.addEventListener("input", e => {
      const el = e.target as HTMLInputElement;
      if (el.matches("[data-wr]")) { if (tool === "hl") hlW = +el.value; else width = +el.value; savePrefs(); syncBar(); }
      else if (el.matches("[data-cc]")) { color = el.value; if (tool !== "text" && tool !== "shape") pick("pen"); if (from === "top" && !mouseInk) ready(); syncBar(); }
    });
    root.addEventListener("change", e => {
      const el = e.target as HTMLInputElement;
      if (el.matches("[data-cc]") && HEX.test(el.value) && !PALETTE.includes(el.value.toLowerCase())) {
        const v = el.value.toLowerCase();
        customs.splice(0, customs.length, v, ...customs.filter(c => c !== v).slice(0, 5));
        savePrefs(); syncBar();
      }
    });
  }
  const onOutside = (e: PointerEvent) => {
    const t = e.target as Node;
    if (topPop && !strip.contains(t)) { topPop = null; syncBar(); }
    if (pop && !bar.contains(t)) { pop = null; syncBar(); }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (topPop || pop)) { topPop = null; pop = null; syncBar(); return; }
    const t = e.target as HTMLElement | null;
    if (e.defaultPrevented || t?.closest?.("input, textarea, select, [contenteditable=true]") || t?.isContentEditable || document.querySelector(".newpaper, .mws, .sheetwrap, #feedbackSheet")) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); return; }
    if (mod || e.altKey) return;
    if (e.key === "Escape" && !bar.hidden) { if (mouseInk) act(bar.querySelector<HTMLElement>('[data-a="done"]')!, "bar"); return; }
    const k = KEYS[e.key.toLowerCase()];
    if (k && !e.repeat) { e.preventDefault(); topPop = null; chooseTool(k as Tool); savePrefs(); syncBar(); }
  };
  addEventListener("pointerdown", onOutside, true);
  addEventListener("keydown", onKey);

  /** Lights up whatever matches the current settings, in either toolbar. */
  function markPressed(root: HTMLElement) {
    const set = (sel: string, f: (d: DOMStringMap) => boolean) => root.querySelectorAll<HTMLElement>(sel).forEach(b => b.setAttribute("aria-pressed", String(f(b.dataset))));
    set("[data-c]", d => (tool === "pen" || tool === "text" || tool === "shape") && color === d.c);
    set("[data-pw]", d => +d.pw! === width);
    set("[data-hw]", d => +d.hw! === hlW);
    set("[data-hc]", d => !hlGrad && hlColor === d.hc);
    set("[data-hg]", d => hlGrad === d.hg);
    set("[data-fs]", d => +d.fs! === textSize);
    set("[data-z]", d => +d.z! === eraseR);
    set("[data-ps]", d => penStyle === d.ps);
    set("[data-ew]", d => (eraseWhole ? "1" : "0") === d.ew);
    set("[data-ef]", d => eraseOnly.has(d.ef!));
    set("[data-ad]", () => autoDeselect);
    set("[data-sf]", () => shapeFill);
    set("[data-tc]", d => tapeColor === d.tc);
    set(".poptool[data-t]", d => tool === d.t);
    root.querySelectorAll<HTMLInputElement>("[data-wr]").forEach(r => { if (document.activeElement !== r) r.value = String(tool === "hl" ? hlW : width); });
    root.querySelectorAll<HTMLInputElement>("[data-cc]").forEach(r => { if (document.activeElement !== r && HEX.test(color)) r.value = color; });
    root.style.setProperty("--hlc", hlGrad ? GRADS[hlGrad][1] : hlColor);
    root.style.setProperty("--tpc", tapeColor);
    root.style.setProperty("--pc", color);
  }
  /** Keeps the open pop-up on screen: centred on the bar, nudged in from the edges. */
  function onScreen(p: HTMLElement) {
    p.style.setProperty("--px", "0px");
    const r = p.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    const dx = r.left < 8 ? 8 - r.left : r.right > vw - 8 ? vw - 8 - r.right : 0;
    if (dx) p.style.setProperty("--px", `${Math.round(dx)}px`);
  }
  syncBar = () => {
    /* the pen bar */
    const qk = `${tool}|${customs.join()}`, want = pop ? `${qk}|${mouseInk}` : "", typed = transcribe && canText();
    if (popKey !== want) { popKey = want; popEl.innerHTML = pop ? moreTools() : ""; }
    popEl.hidden = !pop;
    if (pop) onScreen(popEl);
    bar.classList.toggle("small", small && !mouseInk);
    bar.classList.toggle("typed", typed);
    bar.classList.toggle("bymouse", mouseInk);
    bar.querySelector<HTMLElement>(".pbmode")!.hidden = !canText();
    bar.querySelectorAll<HTMLElement>("[data-mode]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.mode === "text") === typed)));
    bar.querySelectorAll<HTMLElement>(".pbtoolrow [data-t]").forEach(b => { const on = tool === b.dataset.t; b.setAttribute("aria-pressed", String(on)); });
    const more = bar.querySelector<HTMLElement>(".pbmore")!;
    more.setAttribute("aria-expanded", String(!!pop));
    more.classList.toggle("on", !BAR_TOOLS.includes(tool)); // a tool from behind it is in hand: it shows which
    const icon = BAR_TOOLS.includes(tool) ? DOTS : ICONS[tool];
    if (more.dataset.icon !== tool) { more.dataset.icon = tool; more.innerHTML = icon; }
    const grown = bar.querySelector<HTMLElement>(".pbgrow")!, side = typed ? "Text" : "Ink";
    if (grown.dataset.side !== side + tool) { grown.dataset.side = side + tool; grown.innerHTML = `${typed ? ICONS.typing : ICONS[tool]}<span>${side}</span>`; grown.setAttribute("aria-label", `${side}: open the pen bar`); grown.title = "Open the pen bar"; }
    markPressed(bar);
    /* the top toolbar */
    const writing = mouseInk || locked || !bar.hidden;
    strip.querySelectorAll<HTMLButtonElement>(".nt[data-t]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.t === "typing" ? !writing : writing && tool === b.dataset.t)));
    const styleB = strip.querySelector<HTMLButtonElement>('[data-a="style"]')!;
    styleB.hidden = !HAS_OPTIONS.has(tool);
    if (styleB.hidden && topPop === "style") topPop = null;
    const ink0 = darkPage() && color === INK_COLORS[0] ? "#e9e9f2" : color;
    styleB.style.setProperty("--ssw", tool === "hl" ? (hlGrad ? `linear-gradient(90deg, ${GRADS[hlGrad].join(", ")})` : hlColor) : tool === "tape" ? tapeColor : tool === "erase" ? "transparent" : ink0);
    styleB.style.setProperty("--ssz", Math.round(Math.max(3, Math.min(12, tool === "hl" ? hlW / 2.6 : tool === "erase" ? eraseR / 2.6 : tool === "text" ? textSize / 2.6 : width * 1.6 + 2))) + "px");
    styleB.setAttribute("aria-expanded", String(topPop === "style"));
    strip.querySelector('[data-a="insert"]')!.setAttribute("aria-expanded", String(topPop === "insert"));
    const tk = topPop ? `${topPop}|${qk}|${opts.canAddPage?.() ? 1 : 0}` : "";
    if (tk !== topKey) { topKey = tk; ntpop.innerHTML = topPop === "style" ? optionsHTML(tool) : topPop === "insert" ? insertHTML() : topPop === "page" ? opts.page?.html() || "" : topPop === "more" ? moreHTML() : ""; }
    ntpop.hidden = !topPop;
    ntpop.classList.toggle("ins", topPop === "insert");
    ntpop.classList.toggle("pagemenu", topPop === "page");
    strip.querySelector('[data-a="page"]')?.setAttribute("aria-expanded", String(topPop === "page"));
    strip.querySelector('[data-a="more"]')!.setAttribute("aria-expanded", String(topPop === "more"));
    const pn = strip.querySelector<HTMLElement>(".ntpagename");
    if (pn && opts.page) pn.textContent = opts.page.label();
    ntpop.querySelectorAll<HTMLElement>("[data-ro]").forEach(b => b.setAttribute("aria-pressed", String(readOnly)));
    ntpop.querySelectorAll<HTMLElement>("[data-fi]").forEach(b => b.setAttribute("aria-pressed", String(fingerInk)));
    paper.classList.toggle("readonly", readOnly);
    paper.classList.toggle("fingerink", fingerInk && !readOnly);
    ntpop.setAttribute("aria-label", topPop === "insert" ? "Insert" : `${TOOL_NAMES[tool]?.[0] || "Tool"} options`);
    markPressed(strip);
    canUndo();
    if (tool !== "erase") bubble.hidden = true;
    paper.classList.toggle("inking", mouseInk);
    paper.classList.toggle("texting", typed && isIPad() && !readOnly);
    paper.dataset.inktool = tool;
  };
  function showBar() { if (bar.hidden) { bar.hidden = false; place(); syncBar(); } }
  /** Lets the mouse or trackpad write (`show`: and brings up the pen bar with the tool's settings). */
  function setMouseInk(on: boolean, show = true) { mouseInk = on; if (on && show) showBar(); syncBar(); }

  /* ----- Insert: text boxes, sticky notes, pictures and shapes go on the page where you're looking; the rest go into
     the typed text ----- */
  /** Where to put something new on the written part: in from the left edge, a third of the way down the screen. */
  function spot(wPx: number) {
    const s = surfaces()[0], { r, sx, sy } = unit(s), lo = EDGE / sx, hi = 1 - lo;
    const vy = Math.max(12, Math.min(r.height - 60, innerHeight * 0.35 - r.top));
    const x = Math.max(lo, Math.min(hi - wPx / sx, lo + (hi - lo) * 0.08));
    return { s, x, y: vy / sy, sx, sy, lo, hi };
  }
  function insert(k: string) {
    if (k === "image") { pickImage(); return; }
    if (k === "page") { opts.addPage?.(); return; }
    if (["check", "quote", "code", "hr", "marker"].includes(k)) { opts.insertBlock?.(k); return; }
    if (k === "text" || k === "sticky") {
      const at = spot(textSize * 9);
      pick("text"); syncBar();
      startText(at.s, at.x, at.y, { fresh: true, ...(k === "sticky" ? { bg: STICKY_COLORS[0] } : {}) });
      return;
    }
    const at = spot(170), w = Math.min(170, (at.hi - at.lo) * at.sx * 0.5), h = k === "line" || k === "arrow" ? 0 : Math.round(w * 0.66);
    const pts = shapePts(k, at.x * at.sx, at.y * at.sy, w, h).flatMap(([x, y]) => [round(x / at.sx), round(y / at.sy), 0.5]);
    const st: Stroke = { id: uid(), tool: "pen", color, w: width, pts, ...(shapeFill && k !== "line" && k !== "arrow" ? { fill: true } : {}) };
    void save([...strokes(), st]).then(() => { pick("select"); syncBar(); showSelection(at.s, [st.id]); });
  }
  /** A picture from the device, shrunk to a sensible size, placed on the page and selected so it can be moved. */
  function pickImage() {
    if (strokes().filter(st => st.tool === "img").length >= MAX_IMAGES) { toast(`A note holds up to ${MAX_IMAGES} pictures on the page. Add more to the text with the picture button on the Format bar.`); return; }
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f || dead) return;
      const im = await shrinkImage(f);
      if (!im) { toast("Couldn't open that picture."); return; }
      const at = spot(320), wPx = Math.min(320, (at.hi - at.lo) * at.sx * 0.6, im.w);
      const st: Stroke = { id: uid(), tool: "img", color: INK_COLORS[0], w: wPx * REF / at.sx, src: im.src, ar: im.ar, pts: [at.x, at.y, 0.5] };
      await save([...strokes(), st]);
      pick("select"); syncBar(); showSelection(at.s, [st.id]);
    };
    inp.click();
  }

  /* ----- the pen bar's Text side: handwriting becomes typed text. On an iPad that's Scribble (the text stays open to the
     Pencil); in a browser that can read handwriting, what the pen writes turns into a text box a moment after you stop. ----- */
  let tq: { s: Surface; ids: string[] } | null = null, tqTimer = 0;
  const canText = () => isIPad() || canRead();
  function setText(on: boolean) {
    if (on === transcribe || (on && !canText())) return;
    commitText(); clearSelection();
    transcribe = on; pop = null; missed = 0;
    tq = null; clearTimeout(tqTimer);
    if (on) { tool = prevTool = "pen"; if (isIPad()) { mouseInk = false; lock(false); opts.spareLine?.(); } }
    else if (pencilDevice()) lock(true);
    dispatchEvent(new CustomEvent("lb-ink", { detail: on ? "switched to Text" : "switched to Ink" }));
    syncBar();
  }
  function queueTranscribe(s: Surface, id: string) {
    if (tq && tq.s !== s) void runTranscribe();
    tq = tq && tq.s === s ? { s, ids: [...tq.ids, id] } : { s, ids: [id] };
    clearTimeout(tqTimer);
    tqTimer = window.setTimeout(() => void runTranscribe(), 1100);
  }
  async function runTranscribe() {
    const q = tq; tq = null; clearTimeout(tqTimer);
    if (!q || dead) return;
    const mine = strokes().filter(st => q.ids.includes(st.id));
    if (!mine.length) return;
    const { sx, sy } = unit(q.s);
    type Drawing = { addStroke(s: unknown): void; getPrediction(): Promise<{ text: string }[]> };
    type Recognizer = { startDrawing(o: object): Drawing; finish?(): void };
    try {
      const nav = navigator as Navigator & { createHandwritingRecognizer: (o: object) => Promise<Recognizer> };
      const Hs = (window as unknown as { HandwritingStroke: new () => { addPoint(p: { x: number; y: number; t: number }): void } }).HandwritingStroke;
      const rec = await nav.createHandwritingRecognizer({ languages: [(navigator.language || "en").split("-")[0]] });
      const drawing = rec.startDrawing({ recognitionType: "text", inputType: "stylus" });
      let t = 0;
      for (const st of mine) { const hs = new Hs(); for (let i = 0; i < st.pts.length; i += 3) hs.addPoint({ x: st.pts[i] * sx, y: st.pts[i + 1] * sy, t: (t += 8) }); drawing.addStroke(hs); }
      const text = String((await drawing.getPrediction())?.[0]?.text || "").trim();
      rec.finish?.();
      if (dead) return;
      if (!text) { toast("Couldn't read that writing, so it stays as ink."); return; }
      let b = box(mine[0], sx, sy);
      for (const st of mine) { const k = box(st, sx, sy); b = [Math.min(b[0], k[0]), Math.min(b[1], k[1]), Math.max(b[2], k[2]), Math.max(b[3], k[3])]; }
      const fs = Math.max(14, Math.min(44, (b[3] - b[1]) * sy * 0.7)), [, hi] = xb(q.s);
      const tx: Stroke = { id: uid(), tool: "text", color: mine[0].color, w: round(fs * REF / sx), text, mw: round(Math.max(0.05, hi - b[0])), ...(q.s.page !== undefined ? { page: q.s.page } : {}), pts: [b[0], b[1], 0.5] };
      void save([...strokes().filter(st => !q.ids.includes(st.id)), tx]);
    } catch { toast("This browser couldn't read the handwriting, so it stays as ink."); }
  }

  /* ----- keep up with layout and other devices ----- */
  /* When the page changes width (turning the iPad, Split View), ink scales with it; the part being looked at stays in view. */
  let wide = wrap.clientWidth;
  const ro = new ResizeObserver(() => {
    seen = null;
    if (live && tool !== "erase") { wipe(wet, wetBox); wipe(tip, tipBox); wetBox = tipBox = null; drawn = 0; drawWet(); }
    const w = wrap.clientWidth, was = wide, sc = scroller();
    wide = w;
    if (w && was && w !== was && strokes().some(st => st.page === undefined)) {
      const over = sc.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
      if (over > 0) sc.scrollTop += over * (w / was - 1);
    }
    for (const x of surfaces()) redraw(x);
    if (sel) placeSelection();
    requestAnimationFrame(() => { if (!dead) grow(); }); // not in here: it changes the size being watched
  });
  ro.observe(wrap);
  paper.querySelectorAll(".pdfpage").forEach(p => ro.observe(p));
  const offRemote = onRemote((kind, ids) => { if (kind === "notes" && ids.includes(noteId) && !live) redraw(); });
  const offTheme = onTheme(() => { redraw(); topKey = ""; syncBar(); });
  requestAnimationFrame(() => { if (!dead) redraw(); });
  place();
  const onSize = () => { if (live && tool !== "erase") startWet(live.st); seen = null; place(); if (live && tool !== "erase") drawWet(); if (pop) onScreen(popEl); };
  addEventListener("resize", onSize);
  if (pencilSeen()) bar.hidden = false; // where a pencil writes, the bar is there from the start, so Ink or Text always shows
  syncBar();
  if (scribble()) requestAnimationFrame(() => { if (!dead && scribble()) opts.spareLine?.(); });
  if (/[?&]pencillog=1\b/.test(location.search)) void import("./pencilLog").then(m => m.startPencilLog());
  if (pencilDevice() && !scribble()) lock(true); // an iPad (or anything a pencil has written on) starts in pencil mode: ink, no Scribble

  current = {
    setMouseInk: (on: boolean) => setMouseInk(on), mouseInk: () => mouseInk, unlock: () => lock(false),
    refresh: () => { topKey = ""; syncBar(); },
    repaint: () => { redraw(); topKey = ""; syncBar(); },
    flush: () => void flush(),
    destroy() {
      if (live) finish(live, null);
      dead = true;
      commitText(); // a text box still being typed in
      void flush();
      clearTimeout(holdTimer); clearTimeout(tqTimer); clearTimeout(pickTimer); clearTimeout(spareTimer); cancelAnimationFrame(viewRaf);
      unguard(); offTap();
      paper.removeEventListener("click", onClick);
      document.removeEventListener("selectionchange", onPick);
      wrap.removeEventListener("input", onTyped);
      titleEl?.removeEventListener("focus", onField); titleEl?.removeEventListener("blur", offField);
      removeEventListener("scroll", onScroll, true); removeEventListener("resize", onSize);
      document.removeEventListener("visibilitychange", onShow);
      removeEventListener("pagehide", onGone); removeEventListener("pageshow", onShow);
      paper.removeEventListener("pointerdown", onDown, true);
      paper.removeEventListener("pointermove", onHover, true);
      wrap.removeEventListener("focusout", onLeaveText);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      removeEventListener("pointerdown", onOutside, true);
      tall?.disconnect(); document.body.style.removeProperty("--bar");
      removeEventListener("keydown", onKey);
      paper.removeEventListener("touchstart", onTouch, true);
      paper.removeEventListener("touchmove", onTouch, true);
      ro.disconnect(); offRemote(); offTheme?.();
      clearSelection(); textEl?.remove(); textEl = null;
      if (fmt && stack.contains(fmt)) stack.before(fmt);
      bar.remove(); bubble.remove(); wet.remove(); tip.remove(); writeS.canvas!.remove(); stack.remove(); strip.remove(); // the strip may live in the Marker menu, outside the stack
      wrap.style.minHeight = "";
    }
  };
  return current;
}

/* ---------- geometry ---------- */
/** Leaves out points a straight line between their neighbours already passes through, so a page of quick handwriting
    (the Pencil sends 240 a second) stays small enough to sync. */
export function slim(p: number[], sx: number, sy: number) {
  const n = p.length;
  if (n < 12) return p;
  const out = p.slice(0, 3);
  for (let i = 3, from = 0; i < n - 3; i += 3) {
    const ax = p[from] * sx, ay = p[from + 1] * sy, bx = p[i + 3] * sx, by = p[i + 4] * sy;
    let ok = Math.hypot(bx - ax, by - ay) < 9;
    for (let k = from + 3; ok && k <= i; k += 3) ok = segDist(ax, ay, bx, by, p[k] * sx, p[k + 1] * sy) < 0.2 && Math.abs(p[k + 2] - p[from + 2]) < 0.05;
    if (!ok) { out.push(p[i], p[i + 1], p[i + 2]); from = i; }
  }
  out.push(p[n - 3], p[n - 2], p[n - 1]);
  return out;
}
const round = (v: number) => Math.round(v * 10000) / 10000;
const changed = (a: Stroke[], b: Stroke[]) => a.length !== b.length || a.some((s, i) => s !== b[i]);
/** Distance from (x, y) to the segment a-b. */
function segDist(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return Math.hypot(ax + t * dx - x, ay + t * dy - y);
}
/**
 * The eraser bubble at (x, y) on one surface: every stroke it touches loses just the part under it and is split into
 * the pieces either side. Strokes it misses are returned as the same objects (so nothing changes if nothing was hit).
 * The first piece keeps the stroke's id, so a marker looped around handwriting still finds what's left of it.
 */
export function rubOut(all: Stroke[], page: number | undefined, x: number, y: number, R: number, sx: number, sy: number, o: { whole?: boolean; only?: Set<string> } = {}, boxed: typeof box = box): Stroke[] {
  let hit = false;
  const out: Stroke[] = [];
  for (const st of all) {
    if (st.page !== page || (o.only && !o.only.has(st.tool === "img" ? "text" : st.tool))) { out.push(st); continue; } // the eraser's filter: leave other kinds alone (pictures go with text boxes)
    if (st.tool === "text" || st.tool === "img") { if (within(box(st, sx, sy), x / sx, y / sy, R / sx)) hit = true; else out.push(st); continue; } // a text box or picture goes whole
    const reach = R + (st.w * sx / REF) / 2, p = st.pts, n = p.length / 3;
    const bx = boxed(st, sx, sy);
    if (bx[0] * sx - reach > x || bx[2] * sx + reach < x || bx[1] * sy - reach > y || bx[3] * sy + reach < y) { out.push(st); continue; } // nowhere near it
    const near = (i: number) => Math.hypot(p[i * 3] * sx - x, p[i * 3 + 1] * sy - y) < reach;
    let touches = n === 1 ? near(0) : false;
    for (let i = 1; i < n && !touches; i++) touches = segDist(p[i * 3 - 3] * sx, p[i * 3 - 2] * sy, p[i * 3] * sx, p[i * 3 + 1] * sy, x, y) < reach;
    if (!touches) { out.push(st); continue; }
    hit = true;
    if (n === 1 || o.whole || st.tool === "tape" || st.fill) continue; // whole-stroke eraser, a tape, or a filled shape: the whole thing goes
    // walk the stroke in small steps through the bubble so a long straight piece is cut where it crosses, not whole
    const pieces: number[][] = [];
    let cur: number[] = [];
    const keep = (px: number, py: number, pr: number) => {
      if (Math.hypot(px * sx - x, py * sy - y) < reach) { if (cur.length) { pieces.push(cur); cur = []; } }
      else cur.push(round(px), round(py), pr);
    };
    keep(p[0], p[1], p[2]);
    for (let i = 1; i < n; i++) {
      const ax = p[i * 3 - 3], ay = p[i * 3 - 2], bx = p[i * 3], by = p[i * 3 + 1], pr = p[i * 3 + 2];
      if (segDist(ax * sx, ay * sy, bx * sx, by * sy, x, y) < reach + 1) {
        const steps = Math.min(200, Math.max(1, Math.ceil(Math.hypot((bx - ax) * sx, (by - ay) * sy) / Math.max(1.5, R / 4))));
        for (let k = 1; k < steps; k++) keep(ax + (bx - ax) * k / steps, ay + (by - ay) * k / steps, pr);
      }
      keep(bx, by, pr);
    }
    if (cur.length) pieces.push(cur);
    pieces.filter(pc => pc.length >= 6).forEach((pts, k) => out.push({ ...st, id: k ? st.id + "~" + uid().slice(0, 6) : st.id, pts }));
  }
  return hit ? out : all;
}
/** A stroke's box [x1, y1, x2, y2] in its surface's units (a text box is measured in its font). */
let measurer: CanvasRenderingContext2D | null = null;
export function box(st: Stroke, sx: number, sy: number): [number, number, number, number] {
  if (st.tool === "img") { const W = st.w * sx / REF; return [st.pts[0], st.pts[1], st.pts[0] + W / sx, st.pts[1] + W * (st.ar || 1) / sy]; }
  if (st.tool === "text") {
    const fs = st.w * sx / REF, lines = textLines(st, fs, sx), pad = st.bg ? fs * STICKY_PAD : 0;
    measurer ||= document.createElement("canvas").getContext("2d");
    let w = 0;
    if (measurer) { measurer.font = `500 ${fs}px ${TEXT_FONT}`; for (const l of lines) w = Math.max(w, measurer.measureText(l).width); } else w = Math.max(...lines.map(l => l.length)) * fs * 0.55;
    if (st.bg) w = Math.max(w, (st.mw || 0) * sx - pad * 2, fs * 4); // a sticky note keeps its card width
    return [st.pts[0], st.pts[1], st.pts[0] + (Math.max(w, fs) + pad * 2) / sx, st.pts[1] + (Math.max(1, lines.length) * fs * 1.3 + pad * 2) / sy];
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < st.pts.length; i += 3) { x1 = Math.min(x1, st.pts[i]); x2 = Math.max(x2, st.pts[i]); y1 = Math.min(y1, st.pts[i + 1]); y2 = Math.max(y2, st.pts[i + 1]); }
  if (st.tool === "tape") { const h = st.w * sx / REF / 2; return [x1 - h / sx, y1 - h / sy, x2 + h / sx, y2 + h / sy]; }
  return [x1, y1, x2, y2];
}
/** Sticky notes: padding and default width, in multiples of their font size. */
const STICKY_PAD = 0.6, STICKY_W = 10;
/** A text box's lines: its own line breaks, and wrapped where it would pass the width it was given (`mw`). */
export function textLines(st: Stroke, fs: number, sx: number): string[] {
  const raw = (st.text || "").split("\n");
  if (!st.mw) return raw;
  measurer ||= document.createElement("canvas").getContext("2d");
  if (!measurer) return raw;
  measurer.font = `500 ${fs}px ${TEXT_FONT}`;
  const max = Math.max(fs * 2, st.mw * sx - (st.bg ? fs * STICKY_PAD * 2 : 0)), m = measurer, wide = (t: string) => m.measureText(t).width > max;
  const out: string[] = [];
  for (const line of raw) {
    let cur = "";
    for (const word of line.split(/(\s+)/)) {
      if (cur && wide(cur + word)) { out.push(cur.trimEnd()); cur = word.trimStart(); } else cur += word;
      while (cur.length > 1 && wide(cur)) { let k = cur.length - 1; while (k > 1 && wide(cur.slice(0, k))) k--; out.push(cur.slice(0, k)); cur = cur.slice(k); } // a word longer than the box breaks
    }
    out.push(cur);
  }
  return out;
}
/** Insert → a shape, as points in pixels: a box `w` × `h` at (x, y) (a line or arrow runs across it). */
export function shapePts(k: string, x: number, y: number, w: number, h: number): [number, number][] {
  const along = (c: [number, number][], per = 10) => { const Q: [number, number][] = []; for (let i = 0; i < c.length - 1; i++) for (let j = 0; j < per; j++) Q.push([c[i][0] + (c[i + 1][0] - c[i][0]) * j / per, c[i][1] + (c[i + 1][1] - c[i][1]) * j / per]); Q.push(c[c.length - 1]); return Q; };
  if (k === "ellipse") return Array.from({ length: 73 }, (_, i) => [x + w / 2 + w / 2 * Math.cos(i / 72 * Math.PI * 2), y + h / 2 + h / 2 * Math.sin(i / 72 * Math.PI * 2)] as [number, number]);
  if (k === "tri") return along([[x + w / 2, y], [x + w, y + h], [x, y + h], [x + w / 2, y]]);
  if (k === "line") return along([[x, y], [x + w, y]], 16);
  if (k === "arrow") { const e: [number, number] = [x + w, y], hd = Math.min(16, w / 4); return [...along([[x, y], e], 16), [e[0] - hd, e[1] - hd * 0.7], e, [e[0] - hd, e[1] + hd * 0.7]]; }
  return along([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
}
/** A picture from the device, shrunk so its longest side is at most 1200px and saved as a JPEG (on white). */
async function shrinkImage(f: File): Promise<{ src: string; ar: number; w: number } | null> {
  const url = URL.createObjectURL(f);
  try {
    const im = new Image();
    im.src = url;
    await im.decode();
    const nw = im.naturalWidth, nh = im.naturalHeight;
    if (!nw || !nh) return null;
    for (const [max, q] of [[1200, 0.84], [900, 0.78], [640, 0.7]] as const) {
      const k = Math.min(1, max / Math.max(nw, nh)), cw = Math.round(nw * k), ch = Math.round(nh * k);
      const c = document.createElement("canvas"); c.width = cw; c.height = ch;
      const g = c.getContext("2d");
      if (!g) return null;
      g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch); g.drawImage(im, 0, 0, cw, ch);
      const src = c.toDataURL("image/jpeg", q);
      if (src.length < 900_000) return { src, ar: nh / nw, w: cw };
    }
    return null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
/** A tape's strip in pixels: from its start, along its angle, `len` long and `w` wide. */
function tapeGeom(st: Stroke, sx: number, sy: number) {
  const p = st.pts, x0 = p[0] * sx, y0 = p[1] * sy, x1 = p[p.length - 3] * sx, y1 = p[p.length - 2] * sy;
  return { x0, y0, a: Math.atan2(y1 - y0, x1 - x0), len: Math.hypot(x1 - x0, y1 - y0), w: st.w * sx / REF };
}
/** Is the pixel (px, py) on this tape? */
function onTape(st: Stroke, px: number, py: number, sx: number, sy: number) {
  const g = tapeGeom(st, sx, sy), dx = px - g.x0, dy = py - g.y0, c = Math.cos(-g.a), s = Math.sin(-g.a);
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  return lx >= -g.w / 2 - 3 && lx <= g.len + g.w / 2 + 3 && Math.abs(ly) <= g.w / 2 + 3;
}
/** Does a shape's outline end where it began (so it can be filled)? */
const closed = (p: number[]) => p.length >= 12 && Math.abs(p[0] - p[p.length - 3]) < 1e-3 && Math.abs(p[1] - p[p.length - 2]) < 1e-3;
const within = (b: [number, number, number, number], x: number, y: number, pad: number) => x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;

/**
 * Shape recognition: a rough stroke (fractions of the surface) becomes a clean line, rectangle, ellipse or triangle,
 * whichever it's closest to; null when it isn't close to any (it stays as drawn).
 */
export function toShape(pts: number[], sx: number, sy: number): number[] | null {
  const n = pts.length / 3;
  if (n < 4) return null;
  const P: [number, number][] = [];
  for (let i = 0; i < n; i++) P.push([pts[i * 3] * sx, pts[i * 3 + 1] * sy]);
  let len = 0; for (let i = 1; i < n; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  const [a, z] = [P[0], P[n - 1]], gap = Math.hypot(z[0] - a[0], z[1] - a[1]);
  if (len < 12) return null;
  const out = (Q: [number, number][]) => Q.flatMap(([x, y]) => [round(x / sx), round(y / sy), 0.5]);
  const along = (c: [number, number][], per = 10) => { const Q: [number, number][] = []; for (let i = 0; i < c.length - 1; i++) for (let k = 0; k < per; k++) Q.push([c[i][0] + (c[i + 1][0] - c[i][0]) * k / per, c[i][1] + (c[i + 1][1] - c[i][1]) * k / per]); Q.push(c[c.length - 1]); return Q; };
  if (gap / len > 0.9) return out(along([a, z], 16)); // straight enough: a line
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of P) { x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
  const w = x2 - x1, h = y2 - y1, diag = Math.hypot(w, h);
  if (gap > diag * 0.3 || Math.min(w, h) < 8) return null; // an open curve: leave it
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = w / 2, ry = h / 2, rr = (rx + ry) / 2;
  const mean = (f: (p: [number, number]) => number) => P.reduce((t, p) => t + f(p), 0) / n;
  const eEll = mean(([x, y]) => Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * rr);
  const eRect = mean(([x, y]) => Math.min(Math.abs(x - x1), Math.abs(x - x2), Math.abs(y - y1), Math.abs(y - y2)));
  // triangle: the point farthest from the middle, the point farthest from that, and the point farthest from their line
  const far = (from: [number, number]) => P.reduce((b, p) => (Math.hypot(p[0] - from[0], p[1] - from[1]) > Math.hypot(b[0] - from[0], b[1] - from[1]) ? p : b), P[0]);
  const A = far([cx, cy]), B = far(A), lineD = (p: [number, number]) => Math.abs((B[0] - A[0]) * (A[1] - p[1]) - (A[0] - p[0]) * (B[1] - A[1])) / (Math.hypot(B[0] - A[0], B[1] - A[1]) || 1);
  const C = P.reduce((b, p) => (lineD(p) > lineD(b) ? p : b), P[0]);
  const seg = (p: [number, number], u: [number, number], v: [number, number]) => { const dx = v[0] - u[0], dy = v[1] - u[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / l)) : 0; return Math.hypot(u[0] + t * dx - p[0], u[1] + t * dy - p[1]); };
  const eTri = lineD(C) > Math.min(w, h) * 0.4 ? mean(p => Math.min(seg(p, A, B), seg(p, B, C), seg(p, C, A))) : Infinity;
  const best = Math.min(eEll, eRect, eTri);
  if (best > Math.min(w, h) * 0.16 + 3) return null;
  if (best === eEll) { const Q: [number, number][] = []; for (let k = 0; k <= 72; k++) { const t = k / 72 * Math.PI * 2; Q.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); } return out(Q); }
  if (best === eRect) return out(along([[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]));
  return out(along([A, B, C, A]));
}
const centerX = (st: Stroke) => { let a = Infinity, b = -Infinity; for (let i = 0; i < st.pts.length; i += 3) { a = Math.min(a, st.pts[i]); b = Math.max(b, st.pts[i]); } return (a + b) / 2; };
const centerY = (st: Stroke) => { let a = Infinity, b = -Infinity; for (let i = 1; i < st.pts.length; i += 3) { a = Math.min(a, st.pts[i]); b = Math.max(b, st.pts[i]); } return (a + b) / 2; };
/** Is (x, y) inside the loop (flat list of screen points)? */
function inside(poly: number[], x: number, y: number) {
  let inn = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inn = !inn;
  }
  return inn;
}
