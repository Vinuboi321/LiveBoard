/*
  Telling a resting hand from a finger, for a note that's written on with an Apple Pencil.

  A hand rests on the glass before, while and after the pencil writes. iPadOS filters some of that and hands the rest to
  the page as ordinary touches, which used to close the open marker card, unlock the text (so Scribble took the next
  strokes), scroll, or press a button. So while a note is open every touch passes through here first:

  - with the pencil down, hovering or lifted a moment ago, or when the contact is as big as a palm, a touch is a hand:
    nothing in the app hears about it, and the browser doesn't scroll, zoom, select or tap with it;
  - a touch that turns into one later (the pencil lands while it's down, or it spreads) is cancelled for whatever had
    already heard it start;
  - what a touch means waits for a clean tap: small, short, still, alone, and no pencil near (`onTap`, `onAway`).

  A mouse isn't touched by any of this. pencilLog.ts can listen in (`watch`), to see on a real iPad what was decided.
*/

/** How long after the pencil was last seen a touch still counts as the hand that holds it. */
const NEAR = 600;
/** Contact sizes in CSS pixels: a fingertip is about 20 to 50 across. A hand is bigger; just after writing, less is enough. */
const HAND = 88, HAND_WRITING = 56, WRITING = 15_000;
const TAP_MS = 500, TAP_MOVE = 10;
/** How long a tap elsewhere waits before it closes a card, in case it was the hand arriving just before the pencil. */
const SETTLE = 80;

export type Verdict = "hand" | "finger" | "tap" | "turned into a hand" | "pencil" | "pencil tap" | "click dropped" | "";
export interface Tap { x: number; y: number; target: Element; type: string }
type Watcher = (e: Event, verdict: Verdict) => void;
type Shut = () => boolean;
interface Contact { x: number; y: number; at: number; size: number; moved: boolean; alone: boolean; hand: boolean; target: Element; shut: Shut[] }

const touches = new Map<number, Contact>();
const pens = new Map<number, { x: number; y: number; at: number; moved: boolean; since: number; shut: Shut[] }>();
let penAt = -1e9, liftAt = -1e9; // the pencil was last seen at all; was last on the glass
let wrote = { x: 0, y: 0, at: -1e9 }; // the last stroke of ink
let handEnded = -1e9, drop = { x: 0, y: 0, until: -1e9 }, users = 0;
let watcher: Watcher | null = null;
const own = new WeakSet<Event>(); // the cancels sent from here
const taps = new Set<(t: Tap) => boolean | void>(), aways = new Set<(target: Element) => Shut | null>();
const now = () => performance.now();
const said = (e: Event, v: Verdict) => watcher?.(e, v);

/** Hears every event with what was decided about it (pencilLog.ts). */
export const watch = (fn: Watcher | null) => { watcher = fn; };
/** The pencil is on the glass, over it, or was a moment ago. */
export const pencilNear = (ms = NEAR) => pens.size > 0 || now() - penAt < ms;
/** The pencil was somewhere the page can't see it (Scribble typing on an iPad). */
export const pencilWas = () => { penAt = now(); };
/** Ink was written here: a pencil tap right after it, or right beside it, is a dot and not a tap. */
export const inkAt = (x: number, y: number) => { wrote = { x, y, at: now() }; };
/** The click that follows a tap already dealt with goes nowhere. */
export const dropClick = (x: number, y: number) => { drop = { x, y, until: now() + 500 }; };
let letting = false;
/** Presses something the pencil tapped, whatever clicks are being dropped. */
export const press = (el: HTMLElement) => { letting = true; try { el.click(); } finally { letting = false; } };
/** A clean finger tap on the note. Return true if it's dealt with, and no click follows. */
export function onTap(fn: (t: Tap) => boolean | void) { taps.add(fn); return () => { taps.delete(fn); }; }
/** A press outside something open: the mouse's at once, a finger's or the pencil's once it's clearly a tap. `fn` is asked
    as the press lands, while what was pressed is still on the page (a button can redraw itself, or open something new,
    before the tap is settled). It gives back how to close what the press was outside of, or null. */
export function onAway(fn: (target: Element) => Shut | null) { aways.add(fn); return () => { aways.delete(fn); }; }
const outside = (t: Element) => [...aways].map(f => f(t)).filter((x): x is Shut => !!x);
const away = (shut: Shut[]) => shut.map(f => f()).some(Boolean);

const limit = () => (now() - penAt < WRITING ? HAND_WRITING : HAND);
/** The other hand reaching for the pen bar straight after a stroke. */
const forBar = (t: Element, size: number) => pens.size === 0 && now() - liftAt > 120 && size < HAND_WRITING && !!t.closest?.(".penbar");
const isHand = (t: Element, size: number) => size >= limit() || (pencilNear() && !forBar(t, size));
const anyHand = () => { for (const t of touches.values()) if (t.hand) return true; return false; };

function block(e: Event) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
/** It's a hand after all: whatever heard it start hears it cancelled. */
function turn(id: number, t: Contact) {
  if (t.hand) return;
  t.hand = true;
  const c = new PointerEvent("pointercancel", { bubbles: true, cancelable: false, composed: true, pointerId: id, pointerType: "touch", clientX: t.x, clientY: t.y });
  own.add(c);
  said(c, "turned into a hand");
  (t.target.isConnected ? t.target : document.body).dispatchEvent(c);
}

function onPen(e: PointerEvent) {
  penAt = now();
  if (e.type === "pointerdown") {
    pens.clear(); // there is one pencil: an older one never got its up
    pens.set(e.pointerId, { x: e.clientX, y: e.clientY, at: penAt, moved: false, since: penAt - Math.max(wrote.at, liftAt), shut: outside(e.target as Element) });
    touches.forEach((t, id) => turn(id, t));
  } else if (e.type === "pointermove") {
    const p = pens.get(e.pointerId);
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) p.moved = true;
  } else {
    const p = pens.get(e.pointerId);
    pens.delete(e.pointerId);
    liftAt = penAt;
    const beside = penAt - wrote.at < 20_000 && Math.hypot(e.clientX - wrote.x, e.clientY - wrote.y) < 160;
    if (p && e.type === "pointerup" && !p.moved && penAt - p.at < 350 && p.since > 1500 && !beside && away(p.shut)) {
      dropClick(e.clientX, e.clientY); said(e, "pencil tap"); tapped = e.pointerId; return;
    }
  }
  said(e, "pencil");
}
let tapped: number | null = null;
/** Did this pencil tap just close something (so it isn't also a dot of ink)? */
export function tookPen(id: number) { const was = tapped === id; tapped = null; return was; }

function onPointer(e: PointerEvent) {
  if (own.has(e)) return;
  if (e.pointerType === "pen") { onPen(e); return; }
  if (e.pointerType !== "touch") { said(e, ""); return; }
  const size = Math.max(e.width || 0, e.height || 0), target = e.target as Element;
  if (e.type === "pointerdown") {
    if (e.isPrimary) touches.clear(); // the first finger down: anything still listed lost its up
    const t: Contact = { x: e.clientX, y: e.clientY, at: now(), size, moved: false, alone: touches.size === 0, hand: isHand(target, size), target, shut: outside(target) };
    touches.forEach(o => { o.alone = false; });
    touches.set(e.pointerId, t);
    if (t.hand) block(e);
    said(e, t.hand ? "hand" : "finger");
    return;
  }
  const t = touches.get(e.pointerId);
  if (!t) { said(e, ""); return; }
  t.size = Math.max(t.size, size);
  if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_MOVE) t.moved = true;
  if (!t.hand && t.size >= limit()) turn(e.pointerId, t);
  if (e.type === "pointermove") { if (t.hand) block(e); said(e, t.hand ? "hand" : "finger"); return; }
  touches.delete(e.pointerId);
  if (t.hand) { handEnded = now(); dropClick(e.clientX, e.clientY); block(e); said(e, "hand"); return; }
  if (e.type === "pointerup" && !t.moved && t.alone && now() - t.at < TAP_MS) {
    said(e, "tap");
    let done = false;
    for (const f of [...taps]) if (f({ x: e.clientX, y: e.clientY, target: t.target, type: "touch" })) done = true;
    if (done) { dropClick(e.clientX, e.clientY); block(e); }
    setTimeout(() => { if (!pencilNear()) away(t.shut); }, SETTLE);
  } else said(e, "finger");
}

const stylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === "stylus";
/** Scrolling, zooming, the magnifier and the tap itself all start from the browser's own touch events. */
function onTouch(e: TouchEvent) {
  let stop = false;
  if (e.type === "touchstart") for (const t of e.changedTouches) { if (!stylus(t) && isHand(t.target as Element, 2 * Math.max(t.radiusX || 0, t.radiusY || 0))) stop = true; }
  else if (e.type === "touchmove") stop = ![...e.touches].some(stylus) && (pens.size > 0 || (anyHand() && [...touches.values()].every(t => t.hand)));
  else stop = now() - handEnded < 60;
  if (stop && e.cancelable) e.preventDefault();
  said(e, stop ? "hand" : "");
}
/** What the browser makes out of touches: a click, a menu, a selection, a zoom. */
function onMade(e: Event) {
  if (e.type === "click") {
    const c = e as PointerEvent;
    if (!letting && c.pointerType !== "mouse" && c.detail > 0 && now() < drop.until && Math.hypot(c.clientX - drop.x, c.clientY - drop.y) < 30) { block(e); said(e, "click dropped"); return; }
  } else if (pens.size > 0 || anyHand() || (e.type !== "selectstart" && now() - penAt < NEAR)) { block(e); said(e, "hand"); return; }
  said(e, "");
}
/** The mouse, and everything while no note is open. */
const onPress = (e: PointerEvent) => { if (!users || (e.pointerType !== "touch" && e.pointerType !== "pen")) away(outside(e.target as Element)); };
document.addEventListener("pointerdown", onPress);
const forget = () => { if (document.visibilityState === "hidden") { touches.clear(); pens.clear(); } };

const POINTER = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const, TOUCH = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
const MADE = ["click", "contextmenu", "dblclick", "gesturestart", "selectstart"] as const;
/** Watch touches while a note is open. Call it before anything else on the note listens; the result stops it. */
export function guard() {
  if (!users++) {
    POINTER.forEach(k => addEventListener(k, onPointer, { capture: true, passive: false }));
    TOUCH.forEach(k => addEventListener(k, onTouch, { capture: true, passive: false }));
    MADE.forEach(k => addEventListener(k, onMade, { capture: true, passive: false }));
    document.addEventListener("visibilitychange", forget);
  }
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    if (--users) return;
    POINTER.forEach(k => removeEventListener(k, onPointer, true));
    TOUCH.forEach(k => removeEventListener(k, onTouch, true));
    MADE.forEach(k => removeEventListener(k, onMade, true));
    document.removeEventListener("visibilitychange", forget);
    touches.clear(); pens.clear();
  };
}
