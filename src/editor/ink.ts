import { note, patchNote, onRemote } from "../store";
import type { Stroke } from "../types";
import { toast, uid } from "../util";
import { isDark, onTheme } from "../theme";

/*
  Handwriting. The Apple Pencil always writes ink on an open note: on the written part and on PDF pages. Its touches
  are kept from iPadOS Scribble (which would turn them into typed text) and from scrolling; fingers still scroll, select
  and type as before. A mouse writes only while ink mode is on (the pen button). Strokes are points, not pictures, so
  they stay sharp at any size and sync with the note. On the written part, points are fractions of the writing area's
  width; on a PDF page, fractions of the page, so ink stays on the words it was written over.
*/

/* Notebook tools, after the ones in Goodnotes: pen (three sizes), highlighter (solid or gradient), eraser, shape
   (a rough line, rectangle, ellipse or triangle snaps clean), text box, the select lasso (move, resize, recolor,
   duplicate, delete, or put a marker on what it caught), and the marker lasso (loop handwriting to mark it). */
type Tool = "pen" | "hl" | "erase" | "lasso" | "select" | "shape" | "text";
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
const HL_COLOR = "#ffd43b";
/** Highlighter colors: four solid, then the theme's gradients (drawn left to right across the stroke). */
export const HL_COLORS = ["#ffd43b", "#ff8fab", "#5fe0b0", "#7cc4ff"];
export const GRADS: Record<string, [string, string, string]> = {
  aurora: ["#8338EC", "#C13FD0", "#FF4FA3"],
  sunrise: ["#FF9F1C", "#FF6A5F", "#FF4FA3"],
  lagoon: ["#2EC4B6", "#36A5DA", "#3A86FF"]
};
/** Pen sizes (for an 800px page) and text box sizes. */
export const PEN_WIDTHS = [1.4, 2.4, 4.4];
export const TEXT_SIZES = [15, 19, 28];
const TEXT_FONT = `"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif`;
const MAX_POINTS = 40000; // keeps a note's handwriting well inside what one synced record can hold
const REF = 800; // stroke widths are set for an 800px-wide writing area and scale with it
/** Eraser bubble sizes: radius in screen pixels. */
export const ERASER_SIZES = [6, 14, 30];
const ERASER = "lb-eraser";
const eraserSaved = () => { try { const v = +(localStorage.getItem(ERASER) || 0); return ERASER_SIZES.includes(v) ? v : ERASER_SIZES[1]; } catch { return ERASER_SIZES[1]; } };

let current: { destroy: () => void; setMouseInk: (on: boolean) => void; mouseInk: () => boolean; unlock: () => void } | null = null;
export const destroyInk = () => { current?.destroy(); current = null; };
export const inkControls = () => current;

export function mountInk(paper: HTMLElement, wrap: HTMLElement, noteId: string, opts: Opts) {
  destroyInk();
  let tool: Tool = "pen", color = INK_COLORS[0], width = 2.4, mouseInk = false, dead = false, locked = false;
  let hlColor = HL_COLOR, hlGrad: string | null = null, textSize = TEXT_SIZES[1];
  /** The text box being typed in (its stroke isn't painted while the box is over it). */
  let editingText: string | null = null;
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
  const undo: Stroke[][] = [];
  /* While an eraser sweep is under way, the ink being cut lives here; it's saved once, as one undo step, when the
     sweep ends. */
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
  function redraw(only?: Surface) {
    const all = strokes();
    growWrap(all);
    for (const s of only ? [only] : surfaces()) {
      const { ctx, w, h } = fit(s);
      ctx.clearRect(0, 0, w, h);
      const { sx, sy } = unit(s);
      for (const st of all) if (st.page === s.page) paintStroke(ctx, st, sx, sy);
    }
  }
  /** Writing below the end of the text: the writing area grows to hold the ink. */
  function growWrap(all: Stroke[]) {
    let maxY = 0;
    const w = wrap.clientWidth || REF;
    for (const st of all) if (st.page === undefined) maxY = Math.max(maxY, box(st, w, w)[3]);
    wrap.style.minHeight = maxY ? `${Math.ceil(maxY * wrap.clientWidth + 160)}px` : "";
  }

  /* ----- pen input ----- */
  let live: { s: Surface; st: Stroke; pid: number; lasso?: number[] } | null = null;
  const interactive = (t: Element | null) => !!t?.closest("button, a, input, textarea, select, .pin, .pdfcard, .mws, .floatbtn, .inkbar, .pagehints, .pdfmissing, .ptop, .originbar, .toolbar, .mout, .inksel, .inktext");
  /* After + Marker, the next tap on the page drops the marker there, pencil or not: it isn't ink */
  const dropping = () => paper.classList.contains("dropping");
  const wantsInk = (e: PointerEvent) => !dropping() && (e.pointerType === "pen" || (mouseInk && e.pointerType === "mouse" && e.button === 0));
  const point = (s: Surface, e: PointerEvent): [number, number, number] => {
    const { r, sx, sy } = unit(s);
    const pr = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;
    return [round((e.clientX - r.left) / sx), round((e.clientY - r.top) / sy), Math.round(pr * 100) / 100];
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "pen") { try { localStorage.setItem(PENCIL, "1"); } catch { /* fine */ } if (!interactive(e.target as Element)) lock(true); }
    else if (locked && (e.target as Element).closest?.(".ProseMirror")) lock(false); // a finger (or trackpad) on the text: type
    if (!wantsInk(e) || interactive(e.target as Element) || document.querySelector(".paper.testing")) return;
    const s = surfaceAt(e.target as Element);
    if (!s) return;
    e.preventDefault(); e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.(); // no keyboard popping up under the pencil
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic or already released */ }
    if (e.pointerType === "pen") showBar();
    clearSelection();
    if (tool === "text") { const [x, y] = point(s, e); startText(s, x, y); return; }
    const t = tool === "pen" || tool === "hl" ? tool : null;
    if (tool === "erase") { sweeping = strokes().slice(); last = null; live = { s, st: { id: "", tool: "pen", color, w: 0, pts: [] }, pid: e.pointerId }; erase(s, e); return; } // one sweep, one undo
    const loop = tool === "lasso" || tool === "select";
    live = { s, pid: e.pointerId, st: { id: uid(), tool: t || "pen", color: t === "hl" ? hlColor : color, w: t === "hl" ? 16 : width, ...(t === "hl" && hlGrad ? { grad: hlGrad } : {}), ...(s.page !== undefined ? { page: s.page } : {}), pts: point(s, e) }, lasso: loop ? [e.clientX, e.clientY] : undefined };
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
    const on = tool === "erase" && !bar.hidden && (e.pointerType === "pen" || mouseInk) && !interactive(e.target as Element) && !!surfaceAt(e.target as Element);
    bubble.hidden = !on;
    if (on) { bubble.style.width = bubble.style.height = eraseR * 2 + "px"; bubble.style.transform = `translate(${e.clientX - eraseR}px,${e.clientY - eraseR}px)`; }
  }
  const onMove = (e: PointerEvent) => {
    if (!live || e.pointerId !== live.pid) return;
    e.preventDefault();
    if (tool === "erase") { bubbleAt(e); erase(live.s, e); return; }
    const evs = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() || [e];
    for (const ce of evs.length ? evs : [e]) {
      if (live.lasso) { live.lasso.push(ce.clientX, ce.clientY); live.st.pts.push(...point(live.s, ce)); continue; }
      const [x, y, pr] = point(live.s, ce), p = live.st.pts;
      if (Math.abs(p[p.length - 3] - x) + Math.abs(p[p.length - 2] - y) < 0.0012) continue; // skip jitter
      p.push(x, y, pr);
    }
    // draw just this stroke over what's there (a full redraw happens when it ends)
    redraw(live.s);
    const { ctx } = fit(live.s), { sx, sy } = unit(live.s);
    if (live.lasso) { ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = "#6c5ce7"; ctx.lineWidth = 1.5; ctx.beginPath(); const p = live.st.pts; ctx.moveTo(p[0] * sx, p[1] * sy); for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * sx, p[i + 1] * sy); ctx.stroke(); ctx.restore(); }
    else paintStroke(ctx, live.st, sx, sy);
  };
  const onUp = (e: PointerEvent) => {
    if (!live || e.pointerId !== live.pid) return;
    const done = live; live = null;
    if (tool === "erase") { const before = note(noteId)?.ink || [], after = sweeping!; sweeping = null; last = null; if (changed(before, after)) void save(after); else redraw(); return; }
    if (done.lasso) { if (tool === "select") finishSelect(done); else finishLasso(done); return; }
    if (tool === "shape") { const { sx, sy } = unit(done.s); const snapped = toShape(done.st.pts, sx, sy); if (snapped) done.st.pts = snapped; }
    const all = strokes(), count = all.reduce((t, s) => t + s.pts.length / 3, 0);
    if (count + done.st.pts.length / 3 > MAX_POINTS) { toast("This note is full of handwriting. Start a new page for more."); redraw(); return; }
    void save([...all, done.st]);
  };
  async function save(next: Stroke[], step = true) {
    if (step) { undo.push(strokes()); if (undo.length > 40) undo.shift(); }
    await patchNote(noteId, { ink: next });
    redraw();
    syncBar();
  }
  /** Rubs out just the ink under the bubble, along the whole path the pointer moved since the last event (a quick
   *  swipe doesn't skip), splitting strokes where it passes through them. */
  function erase(s: Surface, e: PointerEvent) {
    const { r, sx, sy } = unit(s), evs = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() || [];
    let cut = false;
    for (const ce of evs.length ? evs : [e]) {
      const x = ce.clientX - r.left, y = ce.clientY - r.top;
      const from = last || [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (eraseR / 2)));
      for (let k = 1; k <= n; k++) {
        const cx = from[0] + (x - from[0]) * k / n, cy = from[1] + (y - from[1]) * k / n;
        const next = rubOut(sweeping!, s.page, cx, cy, eraseR, sx, sy);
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

  /* ----- the pen bar ----- */
  const bar = document.createElement("div");
  bar.className = "inkbar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Ink");
  bar.innerHTML = `${INK_COLORS.map((c, i) => `<button class="ib ink" data-c="${c}" aria-label="Pen, ${["black", "blue", "red", "green"][i]}" style="--ic:${c}"><i></i></button>`).join("")}
    <span class="ibgroup ibpw" role="group" aria-label="Pen size">${PEN_WIDTHS.map((w, i) => `<button class="ib size" data-pw="${w}" aria-label="${["Fine", "Medium", "Bold"][i]} pen" title="${["Fine", "Medium", "Bold"][i]} pen"><i style="--z:${4 + i * 3}px"></i></button>`).join("")}</span>
    <button class="ib" data-t="hl" aria-label="Highlighter" title="Highlighter"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15l2-6 6-6 3 3-6 6-6 2z" fill="var(--hlc, #ffd43b)" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg></button>
    <span class="ibgroup ibhl" role="group" aria-label="Highlighter color">${HL_COLORS.map((c, i) => `<button class="ib hsw" data-hc="${c}" style="--ic:${c}" aria-label="${["Yellow", "Pink", "Mint", "Sky"][i]} highlighter" title="${["Yellow", "Pink", "Mint", "Sky"][i]}"><i></i></button>`).join("")}${Object.entries(GRADS).map(([k, g]) => `<button class="ib hsw grad" data-hg="${k}" style="--ig:linear-gradient(90deg, ${g.join(", ")})" aria-label="${k[0].toUpperCase() + k.slice(1)} gradient highlighter" title="${k[0].toUpperCase() + k.slice(1)} gradient"><i></i></button>`).join("")}</span>
    <button class="ib" data-t="erase" aria-label="Eraser" title="Eraser: rub out just the ink you go over"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13l7-7 6 6-4 4H6z M9 16h8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg></button>
    <span class="ibsizes" role="group" aria-label="Eraser size">${ERASER_SIZES.map((z, i) => `<button class="ib size" data-z="${z}" aria-label="${["Small", "Medium", "Large"][i]} eraser" title="${["Small", "Medium", "Large"][i]} eraser"><i style="--z:${6 + i * 5}px"></i></button>`).join("")}</span>
    <button class="ib" data-t="shape" aria-label="Shapes" title="Shapes: draw a rough line, box, circle or triangle and it snaps clean"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="9" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="13" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>
    <button class="ib" data-t="text" aria-label="Text box" title="Text box: tap anywhere on the page to type there"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5V3.5h12V5M10 3.5v13M7.5 16.5h5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    <span class="ibgroup ibfs" role="group" aria-label="Text size">${TEXT_SIZES.map((z, i) => `<button class="ib size txt" data-fs="${z}" aria-label="${["Small", "Medium", "Large"][i]} text" title="${["Small", "Medium", "Large"][i]} text" style="font-size:${11 + i * 3}px">A</button>`).join("")}</span>
    <button class="ib" data-t="select" aria-label="Lasso select" title="Lasso: loop ink, highlights or text to move, resize, recolor, duplicate or delete them"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3c4.4 0 7 2 7 4.6S14.4 12 10 12 3 10.2 3 7.6 5.6 3 10 3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/><path d="M6 11.5c-1.2 1.5-.6 3.4 1.2 3.8l-1 2.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>
    <button class="ib" data-t="lasso" aria-label="Mark handwriting" title="Loop around handwriting to put a marker on it"><svg viewBox="0 0 20 20" aria-hidden="true"><ellipse cx="10" cy="8" rx="7" ry="5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/><circle cx="15.5" cy="15.5" r="2.5" fill="currentColor"/></svg></button>
    <span class="ibsep"></span>
    <button class="ib mode" data-a="type" aria-label="Type instead" title="Type: unlock the text (the pencil writes ink again as soon as you use it)">Aa</button>
    <button class="ib" data-a="undo" aria-label="Undo ink">↶</button>
    <button class="ib done" data-a="done" aria-label="Hide the pen bar">Done</button>`;
  document.body.appendChild(bar);
  bar.addEventListener("pointerdown", e => e.stopPropagation());
  bar.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.dataset.c) { tool = tool === "text" ? "text" : "pen"; color = b.dataset.c; }
    else if (b.dataset.pw) { tool = "pen"; width = +b.dataset.pw; }
    else if (b.dataset.hc) { tool = "hl"; hlColor = b.dataset.hc; hlGrad = null; }
    else if (b.dataset.hg) { tool = "hl"; hlGrad = b.dataset.hg; hlColor = GRADS[b.dataset.hg][0]; }
    else if (b.dataset.fs) { tool = "text"; textSize = +b.dataset.fs; }
    else if (b.dataset.z) { tool = "erase"; eraseR = +b.dataset.z; try { localStorage.setItem(ERASER, b.dataset.z); } catch { /* fine */ } }
    else if (b.dataset.t) tool = (tool === b.dataset.t ? "pen" : b.dataset.t) as Tool;
    else if (b.dataset.a === "undo") { const prev = undo.pop(); if (prev) void patchNote(noteId, { ink: prev }).then(() => { redraw(); syncBar(); }); }
    else if (b.dataset.a === "done") { commitText(); clearSelection(); setMouseInk(false); bar.hidden = true; }
    else if (b.dataset.a === "type") { lock(false); opts.typeAtEnd(); }
    if (tool !== "select") clearSelection();
    syncBar();
  });
  syncBar = () => {
    bar.querySelectorAll<HTMLButtonElement>("[data-pw]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.pw! === width)));
    (bar.querySelector(".ibpw") as HTMLElement).hidden = tool !== "pen";
    bar.querySelectorAll<HTMLButtonElement>("[data-hc]").forEach(b => b.setAttribute("aria-pressed", String(!hlGrad && hlColor === b.dataset.hc)));
    bar.querySelectorAll<HTMLButtonElement>("[data-hg]").forEach(b => b.setAttribute("aria-pressed", String(hlGrad === b.dataset.hg)));
    (bar.querySelector(".ibhl") as HTMLElement).hidden = tool !== "hl";
    bar.style.setProperty("--hlc", hlGrad ? GRADS[hlGrad][1] : hlColor);
    bar.querySelectorAll<HTMLButtonElement>("[data-fs]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.fs! === textSize)));
    (bar.querySelector(".ibfs") as HTMLElement).hidden = tool !== "text";
    (bar.querySelector('[data-a="type"]') as HTMLButtonElement).hidden = !locked;
    bar.querySelectorAll<HTMLButtonElement>("[data-c]").forEach(b => b.setAttribute("aria-pressed", String((tool === "pen" || tool === "text") && color === b.dataset.c)));
    bar.querySelectorAll<HTMLButtonElement>("[data-t]").forEach(b => b.setAttribute("aria-pressed", String(tool === b.dataset.t)));
    (bar.querySelector(".ibsizes") as HTMLElement).hidden = tool !== "erase";
    bar.querySelectorAll<HTMLButtonElement>("[data-z]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.z! === eraseR)));
    if (tool !== "erase") bubble.hidden = true;
    (bar.querySelector('[data-a="undo"]') as HTMLButtonElement).disabled = !undo.length;
    paper.classList.toggle("inking", mouseInk);
    paper.dataset.inktool = tool;
  };
  function showBar() { if (bar.hidden) { bar.hidden = false; syncBar(); } }
  function setMouseInk(on: boolean) { mouseInk = on; if (on) showBar(); syncBar(); }

  /* ----- keep up with layout and other devices ----- */
  const ro = new ResizeObserver(() => { if (!live) { redraw(); if (sel) placeSelection(); } });
  ro.observe(wrap);
  paper.querySelectorAll(".pdfpage").forEach(p => ro.observe(p));
  const offRemote = onRemote((kind, ids) => { if (kind === "notes" && ids.includes(noteId) && !live) redraw(); });
  const offTheme = onTheme(() => redraw());
  requestAnimationFrame(() => { if (!dead) redraw(); });
  if (strokes().length) syncBar();
  if (pencilDevice()) lock(true); // an iPad (or anything a pencil has written on) starts in pencil mode: ink, no Scribble

  current = {
    setMouseInk, mouseInk: () => mouseInk, unlock: () => lock(false),
    destroy() {
      dead = true;
      paper.removeEventListener("pointerdown", onDown, true);
      paper.removeEventListener("pointermove", onHover, true);
      wrap.removeEventListener("focusout", onLeaveText);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      paper.removeEventListener("touchstart", onTouch, true);
      paper.removeEventListener("touchmove", onTouch, true);
      ro.disconnect(); offRemote(); offTheme?.();
      clearSelection(); textEl?.remove(); textEl = null;
      bar.remove(); bubble.remove(); writeCanvas.remove();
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
export function rubOut(all: Stroke[], page: number | undefined, x: number, y: number, R: number, sx: number, sy: number): Stroke[] {
  let hit = false;
  const out: Stroke[] = [];
  for (const st of all) {
    if (st.page !== page) { out.push(st); continue; }
    if (st.tool === "text") { if (within(box(st, sx, sy), x / sx, y / sy, R / sx)) hit = true; else out.push(st); continue; } // a text box goes whole
    const reach = R + (st.w * sx / REF) / 2, p = st.pts, n = p.length / 3;
    const near = (i: number) => Math.hypot(p[i * 3] * sx - x, p[i * 3 + 1] * sy - y) < reach;
    let touches = n === 1 ? near(0) : false;
    for (let i = 1; i < n && !touches; i++) touches = segDist(p[i * 3 - 3] * sx, p[i * 3 - 2] * sy, p[i * 3] * sx, p[i * 3 + 1] * sy, x, y) < reach;
    if (!touches) { out.push(st); continue; }
    hit = true;
    if (n === 1) continue;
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
  return [x1, y1, x2, y2];
}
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
