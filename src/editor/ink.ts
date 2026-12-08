import { note, patchNote, onRemote } from "../store";
import type { Stroke } from "../types";
import { esc, toast, uid } from "../util";
import { isDark, onTheme } from "../theme";

/*
  Handwriting. The Apple Pencil always writes ink on an open note: on the written part and on PDF pages. Its touches
  are kept from iPadOS Scribble (which would turn them into typed text) and from scrolling; fingers still scroll, select
  and type as before. A mouse writes only while ink mode is on (a tool picked on the top toolbar, or Write by hand).
  Strokes are points, not pictures, so they stay sharp at any size and sync with the note. On the written part, points
  are fractions of the writing area's width; on a PDF page, fractions of the page, so ink stays on the words it was
  written over.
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
   - laser pointer: a glowing trail that fades, for showing someone your notes
   Every tool is on the top toolbar of a note, and on the pen bar at the bottom when writing with a pencil. */
type Tool = "pen" | "hl" | "erase" | "lasso" | "select" | "shape" | "text" | "tape" | "laser";
interface Surface { el: HTMLElement; canvas: HTMLCanvasElement; page?: number }
interface Opts {
  /** A lasso drawn around handwriting: place a marker there (screen box of the strokes it caught). */
  onLasso: (box: DOMRect, page: number | undefined, strokes: string[]) => void;
  /** Pencil mode: lock (true) or unlock the written text. Locked, nothing on the page is a text field, so iPadOS
      Scribble has nothing to turn handwriting into: every pencil stroke is ink. */
  lockText: (on: boolean) => void;
  /** Start typing at the end of the note (the pen bar's Type button). */
  typeAtEnd: () => void;
}
const PENCIL = "lb-pencil"; // this device has an Apple Pencil (it's been used here once)
const pencilSeen = () => { try { return localStorage.getItem(PENCIL) === "1"; } catch { return false; } };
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
export const LASER_COLORS = ["#ff3b30", "#3a86ff", "#2fd08f"];
/** Pen sizes (for an 800px page), highlighter sizes and text box sizes. */
export const PEN_WIDTHS = [1.4, 2.4, 4.4];
export const HL_WIDTHS = [10, 16, 24];
export const TEXT_SIZES = [15, 19, 28];
const TAPE_W = 26;
const TEXT_FONT = `"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif`;
const MAX_POINTS = 40000; // keeps a note's handwriting well inside what one synced record can hold
const REF = 800; // stroke widths are set for an 800px-wide writing area and scale with it
/** Eraser bubble sizes: radius in screen pixels. */
export const ERASER_SIZES = [6, 14, 30];
const ERASER = "lb-eraser";
const eraserSaved = () => { try { const v = +(localStorage.getItem(ERASER) || 0); return ERASER_SIZES.includes(v) ? v : ERASER_SIZES[1]; } catch { return ERASER_SIZES[1]; } };
/** The rest of the tool settings, remembered on this device. */
const PREFS = "lb-ink-prefs";
interface Prefs { color: string; width: number; penStyle: "fountain" | "ball"; hlColor: string; hlGrad: string | null; hlW: number; textSize: number; eraseWhole: boolean; eraseOnly: string[]; autoDeselect: boolean; tapeColor: string; laserColor: string; shapeFill: boolean; customs: string[] }
const DEFAULTS: Prefs = { color: INK_COLORS[0], width: 2.4, penStyle: "fountain", hlColor: HL_COLOR, hlGrad: null, hlW: 16, textSize: TEXT_SIZES[1], eraseWhole: false, eraseOnly: ["pen", "hl", "tape", "text"], autoDeselect: false, tapeColor: TAPE_COLORS[0], laserColor: LASER_COLORS[0], shapeFill: false, customs: [] };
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
  laser: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17L12 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="14" cy="6" r="3" fill="var(--lzc, #ff3b30)"/><circle cx="14" cy="6" r="5.2" fill="none" stroke="var(--lzc, #ff3b30)" stroke-opacity=".35" stroke-width="1.6"/></svg>`
};
const TOOL_NAMES: Record<string, [string, string]> = {
  typing: ["Type", "Type: the mouse and trackpad select and type (an Apple Pencil still writes)"],
  pen: ["Pen", "Pen: tap again for its options"],
  hl: ["Highlighter", "Highlighter: tap again for its options"],
  erase: ["Eraser", "Eraser: rub out just the ink you go over, or whole strokes"],
  shape: ["Shapes", "Shapes: draw a rough line, box, circle or triangle and it snaps clean"],
  text: ["Text box", "Text box: tap anywhere on the page to type there"],
  select: ["Lasso select", "Lasso: loop ink, highlights or text to move, resize, recolor, duplicate or delete them"],
  lasso: ["Mark handwriting", "Loop around handwriting to put a marker on it"],
  tape: ["Tape", "Tape: cover an answer, then tap the tape to reveal it"],
  laser: ["Laser pointer", "Laser pointer: a glowing trail that fades away"]
};
/** Tools with options in a pop-up. */
const HAS_OPTIONS = new Set(["pen", "hl", "erase", "shape", "text", "tape", "laser"]);

let current: { destroy: () => void; setMouseInk: (on: boolean) => void; mouseInk: () => boolean; unlock: () => void } | null = null;
export const destroyInk = () => { current?.destroy(); current = null; };
export const inkControls = () => current;

export function mountInk(paper: HTMLElement, wrap: HTMLElement, noteId: string, opts: Opts) {
  destroyInk();
  const pr0 = loadPrefs();
  let tool: Tool = "pen", prevTool: Tool = "pen", mouseInk = false, dead = false, locked = false;
  let color = pr0.color, width = pr0.width, penStyle = pr0.penStyle, hlColor = pr0.hlColor, hlGrad = pr0.hlGrad, hlW = pr0.hlW, textSize = pr0.textSize;
  let eraseWhole = pr0.eraseWhole, autoDeselect = pr0.autoDeselect, tapeColor = pr0.tapeColor, laserColor = pr0.laserColor, shapeFill = pr0.shapeFill;
  const eraseOnly = new Set(pr0.eraseOnly), customs = pr0.customs.slice();
  const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ color, width, penStyle, hlColor, hlGrad, hlW, textSize, eraseWhole, eraseOnly: [...eraseOnly], autoDeselect, tapeColor, laserColor, shapeFill, customs } satisfies Prefs)); } catch { /* fine */ } };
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
    syncBar();
  };
  const undo: Stroke[][] = [], redo: Stroke[][] = [];
  /* While an eraser sweep (or a move) is under way, the ink being changed lives here; it's saved once, as one undo
     step, when it ends. */
  let sweeping: Stroke[] | null = null, last: [number, number] | null = null, eraseR = eraserSaved();
  const strokes = () => sweeping || (note(noteId)?.ink || []) as Stroke[];

  /* ----- surfaces: the written part, and each PDF page once it's on screen ----- */
  const writeCanvas = document.createElement("canvas");
  writeCanvas.className = "inkcanvas";
  writeCanvas.setAttribute("aria-hidden", "true");
  wrap.appendChild(writeCanvas);
  const surfaces = (): Surface[] => [
    { el: wrap, canvas: writeCanvas },
    ...[...paper.querySelectorAll<HTMLElement>(".pdfpage")].map(pg => {
      let c = pg.querySelector<HTMLCanvasElement>("canvas.pdfink");
      if (!c) { c = document.createElement("canvas"); c.className = "pdfink"; c.setAttribute("aria-hidden", "true"); pg.querySelector(".pdfmarks")?.before(c) ?? pg.appendChild(c); }
      return { el: pg, canvas: c, page: +pg.dataset.page! };
    })
  ];
  const surfaceAt = (t: Element | null): Surface | null => {
    const pg = t?.closest<HTMLElement>(".pdfpage");
    if (pg && paper.contains(pg)) return surfaces().find(s => s.el === pg) || null;
    if (t && wrap.contains(t) && !t.closest(".pdfdoc")) return surfaces()[0];
    return null;
  };
  // points on a surface <-> pixels inside it
  const unit = (s: Surface) => { const r = s.el.getBoundingClientRect(); return { r, sx: r.width, sy: s.page === undefined ? r.width : r.height }; };

  /* ----- drawing ----- */
  function fit(s: Surface) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = s.el.clientWidth, h = s.page === undefined ? Math.max(s.el.scrollHeight, s.el.clientHeight) : s.el.clientHeight;
    if (s.canvas.width !== Math.round(w * dpr) || s.canvas.height !== Math.round(h * dpr)) {
      s.canvas.width = Math.round(w * dpr); s.canvas.height = Math.round(h * dpr);
      s.canvas.style.width = w + "px"; s.canvas.style.height = h + "px";
    }
    const ctx = s.canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }
  function paintStroke(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    const p = st.pts, scale = sx / REF;
    if (p.length < 3) return;
    // black ink reads as light ink on a dark page (PDF pages stay white, so they keep it black)
    const dark = isDark() && st.page === undefined;
    st = dark && st.color === INK_COLORS[0] ? { ...st, color: "#e9e9f2" } : st;
    if (st.tool === "text") { if (st.id !== editingText) paintText(ctx, st, sx, sy); return; }
    if (st.tool === "tape") { paintTape(ctx, st, sx, sy); return; }
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (st.tool === "hl") {
      ctx.globalAlpha = dark ? 0.3 : 0.38; ctx.globalCompositeOperation = dark ? "source-over" : "multiply";
      const g = st.grad && GRADS[st.grad];
      if (g) {
        const [x1, , x2] = box(st, sx, sy);
        const lg = ctx.createLinearGradient(x1 * sx, 0, Math.max(x2 * sx, x1 * sx + 1), 0);
        g.forEach((c, i) => lg.addColorStop(i / (g.length - 1), c));
        ctx.strokeStyle = lg;
        if (dark) ctx.globalAlpha = 0.42;
      } else ctx.strokeStyle = st.color;
      ctx.lineWidth = st.w * scale;
      ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
      for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
      ctx.stroke();
    } else {
      ctx.strokeStyle = st.color; ctx.fillStyle = st.color;
      if (st.fill && p.length >= 9) { // a filled shape: a light wash of its color inside the outline
        ctx.save(); ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
        for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
        ctx.closePath(); ctx.fill(); ctx.restore();
      }
      if (p.length === 3) { ctx.beginPath(); ctx.arc(p[0] * sx, p[1] * sy, st.w * scale * 0.6, 0, 7); ctx.fill(); }
      // each piece is as thick as the pressure there, joined through midpoints so the line stays smooth
      for (let i = 3; i < p.length; i += 3) {
        const x0 = p[i - 3] * sx, y0 = p[i - 2] * sy, x1 = p[i] * sx, y1 = p[i + 1] * sy;
        const pr = (p[i - 1] + p[i + 2]) / 2;
        ctx.lineWidth = Math.max(0.6, st.w * scale * (0.35 + 0.95 * pr));
        ctx.beginPath();
        if (i >= 6) { const xm = (p[i - 6] * sx + x0) / 2, ym = (p[i - 5] * sy + y0) / 2; ctx.moveTo(xm, ym); ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2); }
        else { ctx.moveTo(x0, y0); ctx.lineTo((x0 + x1) / 2, (y0 + y1) / 2); }
        ctx.stroke();
        if (i + 3 >= p.length) { ctx.beginPath(); ctx.moveTo((x0 + x1) / 2, (y0 + y1) / 2); ctx.lineTo(x1, y1); ctx.stroke(); }
      }
    }
    ctx.restore();
  }
  function paintText(ctx: CanvasRenderingContext2D, st: Stroke, sx: number, sy: number) {
    const dark = isDark() && st.page === undefined, fs = st.w * sx / REF;
    ctx.save();
    ctx.font = `500 ${fs}px ${TEXT_FONT}`; ctx.textBaseline = "top";
    ctx.fillStyle = dark && st.color === INK_COLORS[0] ? "#e9e9f2" : st.color;
    (st.text || "").split("\n").forEach((ln, i) => ctx.fillText(ln, st.pts[0] * sx, st.pts[1] * sy + i * fs * 1.3));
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
  /** Laser trails: drawn on top, fading out after the pointer lifts; never saved. */
  let lasers: { st: Stroke; page?: number; end: number }[] = [], laserLive: Stroke | null = null, laserRaf = 0;
  function paintLasers(ctx: CanvasRenderingContext2D, page: number | undefined, sx: number, sy: number) {
    const now = performance.now();
    for (const l of [...lasers.map(x => ({ st: x.st, a: Math.max(0, 1 - (now - x.end) / 900) })), ...(laserLive ? [{ st: laserLive, a: 1 }] : [])]) {
      if (l.st.page !== page || l.a <= 0) continue;
      const p = l.st.pts;
      ctx.save();
      ctx.globalAlpha = l.a; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.shadowColor = l.st.color; ctx.shadowBlur = 14; ctx.strokeStyle = l.st.color; ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
      for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
      ctx.stroke();
      ctx.shadowBlur = 0; ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.restore();
    }
  }
  function fadeLasers() {
    cancelAnimationFrame(laserRaf);
    const step = () => {
      if (dead) return;
      const now = performance.now();
      lasers = lasers.filter(l => now - l.end < 900);
      redraw();
      if (lasers.length || laserLive) laserRaf = requestAnimationFrame(step);
    };
    laserRaf = requestAnimationFrame(step);
  }
  function redraw(only?: Surface) {
    const all = strokes();
    growWrap(all);
    for (const s of only ? [only] : surfaces()) {
      const { ctx, w, h } = fit(s);
      ctx.clearRect(0, 0, w, h);
      const { sx, sy } = unit(s);
      for (const st of all) if (st.page === s.page) paintStroke(ctx, st, sx, sy);
      if (lasers.length || laserLive) paintLasers(ctx, s.page, sx, sy);
    }
  }
  /** Writing below the end of the text: the writing area grows to hold the ink. */
  function growWrap(all: Stroke[]) {
    let maxY = 0;
    const w = wrap.clientWidth || REF;
    for (const st of all) if (st.page === undefined) maxY = Math.max(maxY, box(st, w, w)[3]);
    wrap.style.minHeight = maxY ? `${Math.ceil(maxY * wrap.clientWidth + 160)}px` : "";
  }
  /** The tape under a point (in surface units), topmost first. */
  function tapeAt(s: Surface, x: number, y: number) {
    const { sx, sy } = unit(s);
    return [...strokes()].reverse().find(st => st.tool === "tape" && st.page === s.page && onTape(st, x * sx, y * sy, sx, sy));
  }
  function toggleTape(id: string) { if (revealed.has(id)) revealed.delete(id); else revealed.add(id); redraw(); syncBar(); }
  const tapes = () => strokes().filter(st => st.tool === "tape");

  /* ----- pen input ----- */
  let live: { s: Surface; st: Stroke; pid: number; lasso?: number[]; snapped?: boolean; tape?: string; x0?: number; y0?: number } | null = null;
  let holdTimer = 0, holdAt: [number, number] = [0, 0];
  const interactive = (t: Element | null) => !!t?.closest("button, a, input, textarea, select, label, .pin, .pdfcard, .mws, .floatbtn, .inkbar, .pagehints, .pdfmissing, .ptop, .originbar, .toolbar, .toolstack, .mout, .inksel, .inktext");
  /* After + Marker, the next tap on the page drops the marker there, pencil or not: it isn't ink */
  const dropping = () => paper.classList.contains("dropping");
  const wantsInk = (e: PointerEvent) => !dropping() && (e.pointerType === "pen" || (mouseInk && e.pointerType === "mouse" && e.button === 0));
  const point = (s: Surface, e: PointerEvent): [number, number, number] => {
    const { r, sx, sy } = unit(s);
    // a ball pen draws an even line; the fountain pen follows the pencil's pressure
    const pr = e.pointerType === "pen" && e.pressure > 0 && !(tool === "pen" && penStyle === "ball") ? e.pressure : 0.5;
    return [round((e.clientX - r.left) / sx), round((e.clientY - r.top) / sy), Math.round(pr * 100) / 100];
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "pen") { try { localStorage.setItem(PENCIL, "1"); } catch { /* fine */ } if (!interactive(e.target as Element)) lock(true); }
    const s0 = !interactive(e.target as Element) && !dropping() ? surfaceAt(e.target as Element) : null;
    // a finger (or a mouse that isn't writing) on a tape uncovers it, or covers it again
    if (s0 && !wantsInk(e) && !document.querySelector(".paper.testing")) {
      const [x, y] = point(s0, e), t = tapeAt(s0, x, y);
      if (t) { e.preventDefault(); e.stopPropagation(); toggleTape(t.id); return; }
    }
    if (e.pointerType !== "pen" && locked && (e.target as Element).closest?.(".ProseMirror")) lock(false); // a finger (or trackpad) on the text: type
    if (!wantsInk(e) || interactive(e.target as Element) || document.querySelector(".paper.testing")) return;
    const s = surfaceAt(e.target as Element);
    if (!s) return;
    e.preventDefault(); e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.(); // no keyboard popping up under the pencil
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic or already released */ }
    if (e.pointerType === "pen") showBar();
    clearSelection();
    if (tool === "text") { const [x, y] = point(s, e); startText(s, x, y); return; }
    if (tool === "erase") { sweeping = strokes().slice(); last = null; live = { s, st: { id: "", tool: "pen", color, w: 0, pts: [] }, pid: e.pointerId }; erase(s, e); return; } // one sweep, one undo
    const first = point(s, e), pg = s.page !== undefined ? { page: s.page } : {};
    if (tool === "laser") { laserLive = { id: "", tool: "pen", color: laserColor, w: 4, ...pg, pts: first }; live = { s, st: laserLive, pid: e.pointerId }; fadeLasers(); return; }
    if (tool === "tape") { live = { s, pid: e.pointerId, st: { id: uid(), tool: "tape", color: tapeColor, w: TAPE_W, ...pg, pts: first } }; return; }
    const loop = tool === "lasso" || tool === "select";
    const hl = tool === "hl";
    const onTapeNow = !loop ? tapeAt(s, first[0], first[1]) : undefined; // a tap with the pen on a tape opens it too
    live = { s, pid: e.pointerId, tape: onTapeNow?.id, x0: e.clientX, y0: e.clientY, st: { id: uid(), tool: hl ? "hl" : "pen", color: hl ? hlColor : color, w: hl ? hlW : width, ...(hl && hlGrad ? { grad: hlGrad } : {}), ...pg, pts: first }, lasso: loop ? [e.clientX, e.clientY] : undefined };
    holdAt = [e.clientX, e.clientY];
  };
  const onHover = (e: PointerEvent) => {
    if (e.pointerType === "pen" && !live && !locked && pencilDevice()) lock(true); // a hovering pencil (newer iPads) locks before it touches
    bubbleAt(e);
  };
  /* the eraser's bubble follows the pencil or mouse, so you can see exactly what it will take */
  const bubble = document.createElement("div");
  bubble.className = "erasebubble"; bubble.hidden = true; bubble.setAttribute("aria-hidden", "true");
  document.body.appendChild(bubble);
  function bubbleAt(e: PointerEvent) {
    const on = tool === "erase" && (e.pointerType === "pen" ? !bar.hidden || mouseInk : mouseInk) && !interactive(e.target as Element) && !!surfaceAt(e.target as Element);
    bubble.hidden = !on;
    if (on) { bubble.style.width = bubble.style.height = eraseR * 2 + "px"; bubble.style.transform = `translate(${e.clientX - eraseR}px,${e.clientY - eraseR}px)`; }
  }
  /** Draw and hold still: the stroke snaps to the shape it's closest to (a highlighter only snaps straight). */
  function holdSnap() {
    if (!live || live.lasso || live.snapped || (tool !== "pen" && tool !== "hl") || live.st.pts.length < 18) return;
    const { sx, sy } = unit(live.s), sn = toShape(live.st.pts, sx, sy);
    if (!sn || (tool === "hl" && sn.length / 3 !== 17)) return; // 17 points: the line toShape draws
    live.st.pts = sn; live.snapped = true;
    if (tool === "pen" && shapeFill && closed(sn)) live.st.fill = true;
    redraw(live.s);
    const { ctx } = fit(live.s); paintStroke(ctx, live.st, sx, sy);
    try { navigator.vibrate?.(8); } catch { /* fine */ }
  }
  const onMove = (e: PointerEvent) => {
    if (!live || e.pointerId !== live.pid) return;
    e.preventDefault();
    if (tool === "erase") { bubbleAt(e); erase(live.s, e); return; }
    if (live.snapped) return; // a snapped shape stays as it is until the pencil lifts
    const evs = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() || [e];
    for (const ce of evs.length ? evs : [e]) {
      if (live.lasso) { live.lasso.push(ce.clientX, ce.clientY); live.st.pts.push(...point(live.s, ce)); continue; }
      const [x, y, pr] = point(live.s, ce), p = live.st.pts;
      if (live.st.tool === "tape") { live.st.pts = [p[0], p[1], p[2], x, y, 0.5]; continue; } // tape runs straight from where it started
      if (Math.abs(p[p.length - 3] - x) + Math.abs(p[p.length - 2] - y) < 0.0012) continue; // skip jitter
      p.push(x, y, pr);
    }
    if (Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > 5) { holdAt = [e.clientX, e.clientY]; clearTimeout(holdTimer); holdTimer = window.setTimeout(holdSnap, 600); }
    if (tool === "laser") return; // the laser's own animation draws it
    // draw just this stroke over what's there (a full redraw happens when it ends)
    redraw(live.s);
    const { ctx } = fit(live.s), { sx, sy } = unit(live.s);
    if (live.lasso) { ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = "#6c5ce7"; ctx.lineWidth = 1.5; ctx.beginPath(); const p = live.st.pts; ctx.moveTo(p[0] * sx, p[1] * sy); for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy); ctx.stroke(); ctx.restore(); }
    else paintStroke(ctx, live.st, sx, sy);
  };
  const onUp = (e: PointerEvent) => {
    if (!live || e.pointerId !== live.pid) return;
    clearTimeout(holdTimer);
    const done = live; live = null;
    if (tool === "erase") {
      const before = note(noteId)?.ink || [], after = sweeping!; sweeping = null; last = null;
      if (changed(before, after)) void save(after); else redraw();
      if (autoDeselect && prevTool !== "erase") { tool = prevTool; syncBar(); } // back to the tool before the eraser
      return;
    }
    if (tool === "laser") { if (laserLive) lasers.push({ st: laserLive, end: performance.now() }); laserLive = null; fadeLasers(); return; }
    if (done.lasso) { if (tool === "select") finishSelect(done); else finishLasso(done); return; }
    // a tap (not a stroke) on a tape opens or closes it
    if (done.tape && Math.hypot(e.clientX - (done.x0 ?? e.clientX), e.clientY - (done.y0 ?? e.clientY)) < 6) { toggleTape(done.tape); return; }
    if (done.st.tool === "tape") {
      const { sx, sy } = unit(done.s), p = done.st.pts;
      if (p.length < 6 || Math.hypot((p[3] - p[0]) * sx, (p[4] - p[1]) * sy) < 12) { redraw(); return; }
    }
    if (tool === "shape" && !done.snapped) { const { sx, sy } = unit(done.s); const sn = toShape(done.st.pts, sx, sy); if (sn) { done.st.pts = sn; if (shapeFill && closed(sn)) done.st.fill = true; } }
    const all = strokes(), count = all.reduce((t, s) => t + s.pts.length / 3, 0);
    if (count + done.st.pts.length / 3 > MAX_POINTS) { toast("This note is full of handwriting. Start a new page for more."); redraw(); return; }
    void save([...all, done.st]);
  };
  async function save(next: Stroke[], step = true) {
    if (step) { undo.push(strokes()); if (undo.length > 40) undo.shift(); redo.length = 0; }
    await patchNote(noteId, { ink: next });
    redraw();
    syncBar();
  }
  function doUndo() { const prev = undo.pop(); if (!prev) return; redo.push(strokes()); clearSelection(); void patchNote(noteId, { ink: prev }).then(() => { redraw(); syncBar(); }); }
  function doRedo() { const nx = redo.pop(); if (!nx) return; undo.push(strokes()); clearSelection(); void patchNote(noteId, { ink: nx }).then(() => { redraw(); syncBar(); }); }
  /** Rubs out the ink under the bubble, along the whole path the pointer moved since the last event (a quick swipe
   *  doesn't skip): just the part under it (precise) or every stroke it touches (whole stroke), of the kinds the
   *  filter allows. */
  function erase(s: Surface, e: PointerEvent) {
    const { r, sx, sy } = unit(s), evs = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() || [];
    let cut = false;
    for (const ce of evs.length ? evs : [e]) {
      const x = ce.clientX - r.left, y = ce.clientY - r.top;
      const from = last || [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (eraseR / 2)));
      for (let k = 1; k <= n; k++) {
        const cx = from[0] + (x - from[0]) * k / n, cy = from[1] + (y - from[1]) * k / n;
        const next = rubOut(sweeping!, s.page, cx, cy, eraseR, sx, sy, { whole: eraseWhole, only: eraseOnly });
        if (next !== sweeping) { sweeping = next; cut = true; }
      }
      last = [x, y];
    }
    if (cut) redraw();
  }
  function finishLasso(done: NonNullable<typeof live>) {
    redraw();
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
  function startText(s: Surface, x: number, y: number) {
    const { sx, sy } = unit(s);
    const hit = [...strokes()].reverse().find(st => st.tool === "text" && st.page === s.page && within(box(st, sx, sy), x, y, 6 / sx));
    const st: Stroke = hit ? { ...hit } : { id: uid(), tool: "text", color, w: textSize, text: "", ...(s.page !== undefined ? { page: s.page } : {}), pts: [x, y - (textSize * sx / REF) * 0.6 / sy, 0.5] };
    commitText();
    editingText = st.id;
    redraw(s);
    const ta = document.createElement("textarea");
    ta.className = "inktext"; ta.value = st.text || ""; ta.rows = 1; ta.spellcheck = true;
    ta.setAttribute("aria-label", "Text box");
    const fs = st.w * sx / REF;
    const dark = isDark() && st.page === undefined;
    Object.assign(ta.style, { left: st.pts[0] * sx + "px", top: st.pts[1] * sy + "px", font: `500 ${fs}px ${TEXT_FONT}`, lineHeight: "1.3", color: dark && st.color === INK_COLORS[0] ? "#e9e9f2" : st.color });
    const fit = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; ta.style.width = "auto"; ta.style.width = Math.min(Math.max(ta.scrollWidth + 4, fs * 4), s.el.clientWidth - st.pts[0] * sx) + "px"; };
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
    redraw();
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
  const onSelOutside = (e: PointerEvent) => { if (sel && !sel.el.contains(e.target as Node) && !bar.contains(e.target as Node)) clearSelection(); };
  const onSelKey = (e: KeyboardEvent) => {
    if (!sel || (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable=true]")) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); clearSelection(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); selAction("del"); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") { e.preventDefault(); selAction("dup"); }
  };
  function onSelAction(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || !sel) return;
    if (b.dataset.rc) { const c = b.dataset.rc, ids = sel.ids; void save(strokes().map(st => (ids.has(st.id) && st.tool !== "hl" ? { ...st, color: c } : st))).then(placeSelection); }
    else selAction(b.dataset.sa!);
  }
  function selAction(a: string) {
    if (!sel) return;
    const ids = sel.ids, s = sel.s;
    if (a === "done") clearSelection();
    else if (a === "del") { clearSelection(); void save(strokes().filter(st => !ids.has(st.id))); }
    else if (a === "dup") {
      const all = strokes(), copies = all.filter(st => ids.has(st.id)).map(st => ({ ...st, id: uid(), pts: st.pts.map((v, i) => (i % 3 === 2 ? v : v + 0.02)) }));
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
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / sx, dy = (ev.clientY - y0) / sy;
      if (resize) {
        const f = Math.max(0.15, Math.min(8, ((b0[2] - b0[0]) * sx + ev.clientX - x0) / Math.max(4, (b0[2] - b0[0]) * sx)));
        sweeping = base.map(st => ids.has(st.id) ? { ...st, w: Math.max(0.6, Math.min(59, st.w * f)), pts: st.pts.map((v, i) => (i % 3 === 0 ? b0[0] + (v - b0[0]) * f : i % 3 === 1 ? b0[1] + (v - b0[1]) * f : v)) } : st);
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

  // Scribble and scrolling start from touchstart: stop them for the pencil only
  const onTouch = (e: TouchEvent) => {
    if (!dropping() && [...e.touches].some(t => (t as Touch & { touchType?: string }).touchType === "stylus") && !interactive(e.target as Element) && surfaceAt(e.target as Element)) e.preventDefault();
  };
  paper.addEventListener("pointerdown", onDown, true);
  paper.addEventListener("pointermove", onHover, true);
  const onLeaveText = () => setTimeout(() => { if (!dead && pencilDevice() && !wrap.contains(document.activeElement)) lock(true); }, 0);
  wrap.addEventListener("focusout", onLeaveText);
  addEventListener("pointermove", onMove, { passive: false });
  addEventListener("pointerup", onUp);
  addEventListener("pointercancel", onUp);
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
      case "laser": return `<h5>Laser</h5><div class="poprow">${LASER_COLORS.map(c => sw("lc", c, "Laser color")).join("")}</div><p class="pophint">The trail fades and is never saved.</p>`;
      default: return "";
    }
  }
  const toolBtn = (k: string, cls: string) => `<button type="button" class="${cls}" data-t="${k}" aria-label="${TOOL_NAMES[k][0]}" title="${TOOL_NAMES[k][1]}">${ICONS[k]}</button>`;
  const withPop = (k: string) => `<span class="ibwrap">${toolBtn(k, "ib")}<div class="inkpop${k === "erase" ? " ibsizes" : ""}" data-for="${k}" role="group" aria-label="${TOOL_NAMES[k][0]} options" hidden>${optionsHTML(k)}</div></span>`;

  /* the pen bar (bottom) */
  const bar = document.createElement("div");
  bar.className = "inkbar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Ink");
  bar.innerHTML = `${INK_COLORS.map((c, i) => `<button class="ib ink" data-c="${c}" aria-label="Pen, ${["black", "blue", "red", "green"][i]}" style="--ic:${c}"><i></i></button>`).join("")}
    ${withPop("pen")}${withPop("hl")}${withPop("erase")}${withPop("shape")}${withPop("text")}
    ${toolBtn("select", "ib")}${toolBtn("lasso", "ib")}${withPop("tape")}${withPop("laser")}
    <span class="ibsep"></span>
    <button class="ib mode" data-a="type" aria-label="Type instead" title="Type: unlock the text (the pencil writes ink again as soon as you use it)">Aa</button>
    <button class="ib" data-a="undo" aria-label="Undo ink" title="Undo">↶</button>
    <button class="ib" data-a="redo" aria-label="Redo ink" title="Redo">↷</button>
    <button class="ib done" data-a="done" aria-label="Hide the pen bar">Done</button>`;
  document.body.appendChild(bar);
  /** The open pop-up on the pen bar (the tool's own; tapping the tool again closes it). */
  let pop: string | null = null;

  /* the top toolbar, above the Format bar: tools, then the tool's colors and sizes, its options, undo and redo */
  const fmt = paper.querySelector<HTMLElement>("#toolbar");
  const stack = document.createElement("div");
  stack.className = "toolstack";
  const strip = document.createElement("div");
  strip.className = "notetools";
  strip.innerHTML = `<div class="ntrow" role="toolbar" aria-label="Notebook tools">
      <div class="ntgroup nttools">${["typing", "pen", "hl", "erase", "shape", "text", "select", "tape", "laser"].map(k => toolBtn(k, "nt")).join("")}</div>
      <span class="ntsep"></span>
      <div class="ntgroup ntcolors"></div>
      <div class="ntgroup ntsizes"></div>
      <button type="button" class="nt ntmore" data-a="more" aria-haspopup="true" aria-expanded="false" title="More options for this tool"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="15" cy="10" r="1.6" fill="currentColor"/></svg></button>
      <span class="ntfill"></span>
      <div class="ntgroup"><button type="button" class="nt" data-a="undo" aria-label="Undo ink" title="Undo">${`<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5L4 9l4 4M4.5 9H12a4 4 0 010 8h-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`}</button><button type="button" class="nt" data-a="redo" aria-label="Redo ink" title="Redo"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l4 4-4 4M15.5 9H8a4 4 0 000 8h2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
    </div>
    <div class="ntpop" role="group" hidden></div>`;
  if (fmt) { fmt.before(stack); stack.append(strip, fmt); } else { paper.querySelector(".ptop")?.after(stack); stack.append(strip); }
  const ntpop = strip.querySelector<HTMLElement>(".ntpop")!;
  let topPop = false, topKey = "", paletteKey = "";

  function pick(t: Tool, from: "bar" | "top") {
    if (t !== "erase") prevTool = t; else if (tool !== "erase") prevTool = tool;
    if (from === "bar") pop = tool === t && HAS_OPTIONS.has(t) ? (pop === t ? null : t) : HAS_OPTIONS.has(t) ? t : null;
    else { topPop = tool === t && HAS_OPTIONS.has(t) ? !topPop : false; if (pop && pop !== t) pop = null; }
    tool = t;
  }
  function act(b: HTMLElement, from: "bar" | "top") {
    const d = b.dataset;
    if (d.c) { color = d.c; if (tool !== "text" && tool !== "shape") { tool = "pen"; prevTool = "pen"; } if (from === "bar" && pop && pop !== "pen" && pop !== "text" && pop !== "shape") pop = null; if (from === "top") setMouseInk(true, false); }
    else if (d.pw) { width = +d.pw; if (tool !== "shape") tool = "pen"; }
    else if (d.hw) { hlW = +d.hw; tool = "hl"; }
    else if (d.hc) { tool = "hl"; hlColor = d.hc; hlGrad = null; }
    else if (d.hg) { tool = "hl"; hlGrad = d.hg; hlColor = GRADS[d.hg][0]; }
    else if (d.fs) { tool = "text"; textSize = +d.fs; }
    else if (d.z) { tool = "erase"; eraseR = +d.z; try { localStorage.setItem(ERASER, d.z); } catch { /* fine */ } }
    else if (d.ps) penStyle = d.ps === "ball" ? "ball" : "fountain";
    else if (d.ew) eraseWhole = d.ew === "1";
    else if (d.ef) { if (eraseOnly.has(d.ef)) { if (eraseOnly.size > 1) eraseOnly.delete(d.ef); } else eraseOnly.add(d.ef); }
    else if (d.ad) autoDeselect = !autoDeselect;
    else if (d.sf) shapeFill = !shapeFill;
    else if (d.tc) { tapeColor = d.tc; tool = "tape"; }
    else if (d.lc) { laserColor = d.lc; tool = "laser"; }
    else if (d.t === "typing") { topPop = false; pop = null; setMouseInk(false); lock(false); }
    else if (d.t) { pick(d.t as Tool, from); if (from === "top") setMouseInk(true, false); }
    else if (d.a === "undo") doUndo();
    else if (d.a === "redo") doRedo();
    else if (d.a === "more") topPop = !topPop;
    else if (d.a === "tapes-hide") { revealed.clear(); redraw(); }
    else if (d.a === "tapes-show") { tapes().forEach(t => revealed.add(t.id)); redraw(); }
    else if (d.a === "done") { commitText(); clearSelection(); pop = null; setMouseInk(false); bar.hidden = true; }
    else if (d.a === "type") { lock(false); opts.typeAtEnd(); }
    if (tool !== "select") clearSelection();
    savePrefs();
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
      else if (el.matches("[data-cc]")) { color = el.value; if (tool !== "text" && tool !== "shape") tool = "pen"; if (from === "top") setMouseInk(true, false); syncBar(); }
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
  const onOutside = (e: PointerEvent) => { if (topPop && !strip.contains(e.target as Node)) { topPop = false; syncBar(); } };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && topPop) { topPop = false; syncBar(); } };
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
    set("[data-lc]", d => laserColor === d.lc);
    root.querySelectorAll<HTMLInputElement>("[data-wr]").forEach(r => { if (document.activeElement !== r) r.value = String(tool === "hl" ? hlW : width); });
    root.querySelectorAll<HTMLInputElement>("[data-cc]").forEach(r => { if (document.activeElement !== r && HEX.test(color)) r.value = color; });
    root.style.setProperty("--hlc", hlGrad ? GRADS[hlGrad][1] : hlColor);
    root.style.setProperty("--tpc", tapeColor);
    root.style.setProperty("--lzc", laserColor);
    root.style.setProperty("--pc", color);
  }
  syncBar = () => {
    /* the pen bar */
    const pk = customs.join();
    if (pk !== paletteKey) { paletteKey = pk; bar.querySelectorAll<HTMLElement>("[data-palette]").forEach(g => (g.innerHTML = palette())); }
    bar.querySelectorAll<HTMLElement>(".inkpop").forEach(p => {
      p.hidden = pop !== p.dataset.for || tool !== p.dataset.for;
      if (p.hidden) return;
      /* keep the pop-up on screen: centred over its button, nudged in from the edges on a narrow screen */
      p.style.setProperty("--px", "0px");
      const r = p.getBoundingClientRect(), vw = document.documentElement.clientWidth;
      const dx = r.left < 8 ? 8 - r.left : r.right > vw - 8 ? vw - 8 - r.right : 0;
      if (dx) p.style.setProperty("--px", `${Math.round(dx)}px`);
    });
    (bar.querySelector('[data-a="type"]') as HTMLButtonElement).hidden = !locked;
    bar.querySelectorAll<HTMLButtonElement>(".ib[data-t]").forEach(b => b.setAttribute("aria-pressed", String(tool === b.dataset.t)));
    bar.querySelectorAll<HTMLButtonElement>(".ib[data-t]").forEach(b => b.setAttribute("aria-expanded", String(pop === b.dataset.t && tool === b.dataset.t)));
    markPressed(bar);
    /* the top toolbar */
    const writing = mouseInk || locked;
    strip.querySelectorAll<HTMLButtonElement>(".nt[data-t]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.t === "typing" ? !writing : writing && tool === b.dataset.t)));
    const cs = strip.querySelector<HTMLElement>(".ntcolors")!, ss = strip.querySelector<HTMLElement>(".ntsizes")!;
    const key = `${tool}|${pk}`;
    if (key !== topKey) {
      topKey = key;
      cs.innerHTML = tool === "pen" || tool === "text" || tool === "shape" ? palette()
        : tool === "hl" ? hlSwatches()
        : tool === "tape" ? TAPE_COLORS.map(c => sw("tc", c, "Tape color")).join("") + `<button type="button" class="nt ntword" data-a="tapes-hide" title="Cover every tape on this note">Cover all</button><button type="button" class="nt ntword" data-a="tapes-show" title="Uncover every tape on this note">Show all</button>`
        : tool === "laser" ? LASER_COLORS.map(c => sw("lc", c, "Laser color")).join("") : "";
      ss.innerHTML = tool === "pen" || tool === "shape" ? sizes("pw", PEN_WIDTHS, ["Fine", "Medium", "Bold"], "pen", i => 4 + i * 3)
        : tool === "hl" ? sizes("hw", HL_WIDTHS, ["Thin", "Medium", "Wide"], "highlighter", i => 6 + i * 4)
        : tool === "erase" ? sizes("z", ERASER_SIZES, ["Small", "Medium", "Large"], "eraser", i => 6 + i * 5)
        : tool === "text" ? TEXT_SIZES.map((z, i) => `<button type="button" class="szb txt" data-fs="${z}" aria-label="${["Small", "Medium", "Large"][i]} text" style="font-size:${11 + i * 3}px">A</button>`).join("") : "";
      ntpop.innerHTML = optionsHTML(tool);
    }
    cs.hidden = !cs.innerHTML; ss.hidden = !ss.innerHTML;
    const more = strip.querySelector<HTMLButtonElement>(".ntmore")!;
    more.hidden = !HAS_OPTIONS.has(tool);
    if (!HAS_OPTIONS.has(tool)) topPop = false;
    ntpop.hidden = !topPop;
    more.setAttribute("aria-expanded", String(topPop));
    ntpop.setAttribute("aria-label", `${TOOL_NAMES[tool]?.[0] || "Tool"} options`);
    markPressed(strip);
    for (const root of [bar, strip]) {
      root.querySelectorAll<HTMLButtonElement>('[data-a="undo"]').forEach(b => (b.disabled = !undo.length));
      root.querySelectorAll<HTMLButtonElement>('[data-a="redo"]').forEach(b => (b.disabled = !redo.length));
    }
    if (tool !== "erase") bubble.hidden = true;
    paper.classList.toggle("inking", mouseInk);
    paper.dataset.inktool = tool;
  };
  function showBar() { if (bar.hidden) { bar.hidden = false; syncBar(); } }
  /** Lets the mouse or trackpad write (`show`: and brings up the pen bar too; the top toolbar doesn't need it). */
  function setMouseInk(on: boolean, show = true) { mouseInk = on; if (on && show) showBar(); syncBar(); }

  /* ----- keep up with layout and other devices ----- */
  const ro = new ResizeObserver(() => { if (!live) { redraw(); if (sel) placeSelection(); } });
  ro.observe(wrap);
  paper.querySelectorAll(".pdfpage").forEach(p => ro.observe(p));
  const offRemote = onRemote((kind, ids) => { if (kind === "notes" && ids.includes(noteId) && !live) redraw(); });
  const offTheme = onTheme(() => redraw());
  requestAnimationFrame(() => { if (!dead) redraw(); });
  syncBar();
  if (pencilDevice()) lock(true); // an iPad (or anything a pencil has written on) starts in pencil mode: ink, no Scribble

  current = {
    setMouseInk: (on: boolean) => setMouseInk(on), mouseInk: () => mouseInk, unlock: () => lock(false),
    destroy() {
      dead = true;
      clearTimeout(holdTimer); cancelAnimationFrame(laserRaf);
      paper.removeEventListener("pointerdown", onDown, true);
      paper.removeEventListener("pointermove", onHover, true);
      wrap.removeEventListener("focusout", onLeaveText);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      removeEventListener("pointerdown", onOutside, true);
      removeEventListener("keydown", onKey);
      paper.removeEventListener("touchstart", onTouch, true);
      paper.removeEventListener("touchmove", onTouch, true);
      ro.disconnect(); offRemote(); offTheme?.();
      clearSelection(); textEl?.remove(); textEl = null;
      if (fmt && stack.contains(fmt)) stack.before(fmt);
      bar.remove(); bubble.remove(); writeCanvas.remove(); stack.remove();
      wrap.style.minHeight = "";
    }
  };
  return current;
}

/* ---------- geometry ---------- */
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
export function rubOut(all: Stroke[], page: number | undefined, x: number, y: number, R: number, sx: number, sy: number, o: { whole?: boolean; only?: Set<string> } = {}): Stroke[] {
  let hit = false;
  const out: Stroke[] = [];
  for (const st of all) {
    if (st.page !== page || (o.only && !o.only.has(st.tool))) { out.push(st); continue; } // the eraser's filter: leave other kinds alone
    if (st.tool === "text") { if (within(box(st, sx, sy), x / sx, y / sy, R / sx)) hit = true; else out.push(st); continue; } // a text box goes whole
    const reach = R + (st.w * sx / REF) / 2, p = st.pts, n = p.length / 3;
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
  if (st.tool === "text") {
    const fs = st.w * sx / REF, lines = (st.text || "").split("\n");
    measurer ||= document.createElement("canvas").getContext("2d");
    let w = 0;
    if (measurer) { measurer.font = `500 ${fs}px ${TEXT_FONT}`; for (const l of lines) w = Math.max(w, measurer.measureText(l).width); } else w = Math.max(...lines.map(l => l.length)) * fs * 0.55;
    return [st.pts[0], st.pts[1], st.pts[0] + Math.max(w, fs) / sx, st.pts[1] + lines.length * fs * 1.3 / sy];
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < st.pts.length; i += 3) { x1 = Math.min(x1, st.pts[i]); x2 = Math.max(x2, st.pts[i]); y1 = Math.min(y1, st.pts[i + 1]); y2 = Math.max(y2, st.pts[i + 1]); }
  if (st.tool === "tape") { const h = st.w * sx / REF / 2; return [x1 - h / sx, y1 - h / sy, x2 + h / sx, y2 + h / sy]; }
  return [x1, y1, x2, y2];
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
