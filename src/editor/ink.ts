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

type Tool = "pen" | "hl" | "erase" | "lasso";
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
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (st.tool === "hl") {
      ctx.globalAlpha = dark ? 0.3 : 0.38; ctx.globalCompositeOperation = dark ? "source-over" : "multiply";
      ctx.strokeStyle = st.color; ctx.lineWidth = st.w * scale;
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
    for (const st of all) if (st.page === undefined) for (let i = 1; i < st.pts.length; i += 3) maxY = Math.max(maxY, st.pts[i]);
    wrap.style.minHeight = maxY ? `${Math.ceil(maxY * wrap.clientWidth + 160)}px` : "";
  }

  /* ----- pen input ----- */
  let live: { s: Surface; st: Stroke; pid: number; lasso?: number[] } | null = null;
  const interactive = (t: Element | null) => !!t?.closest("button, a, input, textarea, select, .pin, .pdfcard, .mws, .floatbtn, .inkbar, .pagehints, .pdfmissing, .ptop, .originbar, .toolbar, .mout");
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
    const t = tool === "pen" || tool === "hl" ? tool : null;
    if (tool === "erase") { sweeping = strokes().slice(); last = null; live = { s, st: { id: "", tool: "pen", color, w: 0, pts: [] }, pid: e.pointerId }; erase(s, e); return; } // one sweep, one undo
    live = { s, pid: e.pointerId, st: { id: uid(), tool: t || "pen", color: t === "hl" ? HL_COLOR : color, w: t === "hl" ? 16 : width, ...(s.page !== undefined ? { page: s.page } : {}), pts: point(s, e) }, lasso: tool === "lasso" ? [e.clientX, e.clientY] : undefined };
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
    if (done.lasso) { finishLasso(done); return; }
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
    <button class="ib" data-t="hl" aria-label="Highlighter" title="Highlighter"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15l2-6 6-6 3 3-6 6-6 2z" fill="#ffd43b" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg></button>
    <button class="ib" data-t="erase" aria-label="Eraser" title="Eraser: rub out just the ink you go over"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13l7-7 6 6-4 4H6z M9 16h8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg></button>
    <span class="ibsizes" role="group" aria-label="Eraser size">${ERASER_SIZES.map((z, i) => `<button class="ib size" data-z="${z}" aria-label="${["Small", "Medium", "Large"][i]} eraser" title="${["Small", "Medium", "Large"][i]} eraser"><i style="--z:${6 + i * 5}px"></i></button>`).join("")}</span>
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
    if (b.dataset.c) { tool = "pen"; color = b.dataset.c; }
    else if (b.dataset.z) { tool = "erase"; eraseR = +b.dataset.z; try { localStorage.setItem(ERASER, b.dataset.z); } catch { /* fine */ } }
    else if (b.dataset.t) tool = (tool === b.dataset.t ? "pen" : b.dataset.t) as Tool;
    else if (b.dataset.a === "undo") { const prev = undo.pop(); if (prev) void patchNote(noteId, { ink: prev }).then(() => { redraw(); syncBar(); }); }
    else if (b.dataset.a === "done") { setMouseInk(false); bar.hidden = true; }
    else if (b.dataset.a === "type") { lock(false); opts.typeAtEnd(); }
    syncBar();
  });
  syncBar = () => {
    (bar.querySelector('[data-a="type"]') as HTMLButtonElement).hidden = !locked;
    bar.querySelectorAll<HTMLButtonElement>("[data-c]").forEach(b => b.setAttribute("aria-pressed", String(tool === "pen" && color === b.dataset.c)));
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
  const ro = new ResizeObserver(() => { if (!live) redraw(); });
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
