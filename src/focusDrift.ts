import { $, esc } from "./util";
import { seenFor } from "./notices";

/* Focus drift: when attention slips during a Focus block, a "Lost me here" marker is dropped at the passage the student
   was on, and the end of the session shows where in the note attention went. Everything here runs on the device.

   Signals, only while a focus block is running (not paused, not a break) with a note open:
   - the page hidden or the window blurred for AWAY_MS or more: placed at the passage in view when it went away;
   - no scroll, key, pointer, pen or wheel input for IDLE_MS or more: placed at the passage in view at the last input.
   A drift is decided when the episode ends (the student comes back, the block ends or pauses, the session ends, the note
   closes), counting only time inside the block, so it never fires early and never in a break. One drift per passage per
   session; a drift starting within MERGE_MS of the last one's end is the same drift.

   The marker is the ordinary Lost me here kind (made by the note view, see `DriftHost.mark`), its thread entry tagged
   `from: "focus"`. Drift times and counts stay in the running session (localStorage) and are never written to the
   profile, the Focus log or the parents' counts.

   Markup hooks (plain styles in study.css; Astra restyles):
   - `.driftchip` (role="status", aria-live="polite"), fixed, on screen for CHIP_MS when the student comes back (it waits,
       and so does its time, while a card, sheet or menu is open):
       `.driftchiptxt` "Marked where you drifted", `button.driftundo` "Undo". After Undo: `data-state="undone"`.
   - In the session summary (`.sessiondone`): `section.driftstrip` with `h3.drifth` "Where you drifted",
       `p.driftcount`, then per note `div.driftnote` > `small.driftname` (note title) + `div.driftbar` (the note's length,
       role="group") > `button.driftdot` per drift, placed with `style="--at: 0..1"` (its place in the note),
       `data-drift-marker`, `data-drift-note`. With nothing noticed: `section.driftstrip.none` > `p.driftnone`.
   - Setup and running sheet: `label.fcopt.fcdrift` > `input#fDrift`, and `small.fcprivacy` (the privacy line). */

export const AWAY_MS = 20_000;
export const IDLE_MS = 90_000;
export const MERGE_MS = 120_000;
export const CHIP_MS = 8_000;
const SNAP_EVERY = 400; // ms between reading-position snapshots while input keeps coming

/** A passage (text block) in the open note. */
export interface Spot { noteId: string; from: number; to: number; text: string; frac: number }
/** One drift in the running session (kept only in the session on this device). */
export interface Drift { id: string; noteId: string; key: string; frac: number; text: string; at: number }
/** What the open note offers: where the reader is, how to mark a passage, and how to show a marker. */
export interface DriftHost {
  noteId: string;
  spot(): Spot | null;
  mark(spot: Spot): Promise<{ id: string; undo: () => Promise<void> } | null>;
  reveal(markerId: string): void;
}
interface Opts {
  /** A focus block is running, not paused, with Notice drift on. */
  active: () => boolean;
  drifts: () => Drift[];
  record: (d: Drift) => void;
  forget: (id: string) => void;
}

let host: DriftHost | null = null;
let o: Opts | null = null;
let lastInput = 0, lastSnapAt = 0, lastSnap: Spot | null = null;
let awaySince: number | null = null, awaySnap: Spot | null = null;
let lastDriftEnd = -Infinity;
let pendingChip: (() => Promise<void>) | null = null;
let busy: Promise<void> = Promise.resolve();
const now = () => Date.now();
const keyOf = (s: Spot) => `${s.noteId}:${s.text.replace(/\s+/g, " ").trim().slice(0, 160)}`;
const hidden = () => document.visibilityState === "hidden";

/** The note view registers itself when a note opens, and clears it when the note closes. */
export function setDriftHost(h: DriftHost | null) {
  if (!h && host) settle(); // the note is closing: decide what's open now, while it can still be marked
  host = h;
  rearm();
}

/** Called once by the session. Listens on the page; does nothing unless `active()`. */
export function initDrift(opts: Opts) {
  o = opts;
  if (initDrift.done) return;
  initDrift.done = true;
  const input = (e: Event) => onInput(e.type === "pointermove" || e.type === "scroll");
  for (const t of ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"]) addEventListener(t, input, { capture: true, passive: true });
  document.addEventListener("scroll", input, { capture: true, passive: true });
  addEventListener("blur", e => { if (e.target === window) goAway(); });
  addEventListener("focus", e => { if (e.target === window && !hidden()) comeBack(); });
  document.addEventListener("visibilitychange", () => hidden() ? goAway() : comeBack());
  rearm();
}
initDrift.done = false;

/** Start fresh: a focus block began or resumed, or a note opened. */
export function rearm() {
  const t = now();
  lastInput = t; lastSnapAt = 0; lastSnap = snap(t);
  awaySince = hidden() ? t : null; awaySnap = awaySince ? lastSnap : null;
}

/** The block is ending, pausing, or the session is over: decide any drift that is open now, then stop counting. */
export function settle() {
  if (!o || !o.active() || !host) { rearm(); return; }
  const t = now();
  if (awaySince != null) consider(awaySnap, awaySince, t, AWAY_MS, false);
  else consider(lastSnap, lastInput, t, IDLE_MS, false);
  rearm();
}

/** Clears state at the end of a session (the summary shows the drifts instead of the chip). */
export function endDrift() { pendingChip = null; lastDriftEnd = -Infinity; $(".driftchip")?.remove(); }

/** Waits for any marker being written (tests and the summary use it). */
export const driftSettled = () => busy;

function snap(t: number) {
  lastSnapAt = t;
  try { return host?.spot() ?? null; } catch { return null; }
}
function onInput(cheap: boolean) {
  const t = now();
  if (awaySince != null) { if (!hidden()) comeBack(); return; } // a hidden page gets no real input; what moves it doesn't count
  if (o?.active() && host) consider(lastSnap, lastInput, t, IDLE_MS, true);
  lastInput = t;
  if (!cheap || t - lastSnapAt >= SNAP_EVERY) lastSnap = snap(t);
  if (pendingChip) showPending();
}
function goAway() {
  if (awaySince != null) return;
  const t = now();
  if (o?.active() && host) consider(lastSnap, lastInput, t, IDLE_MS, false); // an idle stretch before leaving counts on its own
  awaySince = t; awaySnap = snap(t) ?? lastSnap;
}
function comeBack() {
  if (awaySince == null) return;
  const t = now();
  if (o?.active() && host) consider(awaySnap, awaySince, t, AWAY_MS, true);
  awaySince = null; awaySnap = null;
  lastInput = t; lastSnap = snap(t);
  if (pendingChip) showPending();
}

/** An episode from `start` to `end` at `spot`: a drift if it lasted the threshold, unless merged or already marked. */
function consider(spot: Spot | null, start: number, end: number, min: number, present: boolean) {
  if (!o || !host || !spot || spot.noteId !== host.noteId || end - start < min) return;
  const merged = start - lastDriftEnd < MERGE_MS;
  lastDriftEnd = end;
  if (merged) return;
  const key = keyOf(spot);
  if (o.drifts().some(d => d.key === key)) return;
  const h = host, opts = o;
  busy = busy.then(async () => {
    const made = await h.mark(spot).catch(() => null);
    if (!made) return;
    opts.record({ id: made.id, noteId: spot.noteId, key, frac: spot.frac, text: spot.text.slice(0, 140), at: start });
    const undo = async () => { await made.undo(); opts.forget(made.id); };
    if (present) chip(undo); else pendingChip = undo;
  });
}

function showPending() { const u = pendingChip; pendingChip = null; if (u) void busy.then(() => chip(u)); }

/* ---------- the chip: quiet, a few seconds, one tap undoes ---------- */
function chip(undo: () => Promise<void>) {
  $(".driftchip")?.remove();
  const c = document.createElement("div");
  c.className = "driftchip"; c.setAttribute("role", "status"); c.setAttribute("aria-live", "polite");
  c.innerHTML = `<span class="driftchiptxt">Marked where you drifted</span><button type="button" class="driftundo">Undo</button>`;
  document.body.appendChild(c);
  seenFor(c, CHIP_MS, () => { if (!c.dataset.state) c.remove(); });
  const b = $("button", c) as HTMLButtonElement;
  b.onclick = async () => {
    b.disabled = true; c.dataset.state = "undone";
    await undo().catch(() => {});
    $(".driftchiptxt", c)!.textContent = "Removed";
    b.remove();
    setTimeout(() => c.remove(), 1600);
  };
}

/* ---------- the end of the session ---------- */
/** "Where you drifted": a thin bar per note with a dot at each drift. `title` names a note. */
export function driftStripHTML(drifts: Drift[], title: (noteId: string) => string, ticket: boolean) {
  if (!drifts.length) return `<section class="driftstrip none" aria-label="Where you drifted"><p class="driftnone">No drift noticed. You stayed with it.</p></section>`;
  const byNote = new Map<string, Drift[]>();
  for (const d of drifts) byNote.set(d.noteId, [...(byNote.get(d.noteId) || []), d]);
  const n = drifts.length;
  return `<section class="driftstrip" aria-labelledby="driftH"><h3 class="drifth" id="driftH">Where you drifted</h3>
    <p class="driftcount">${n === 1 ? "Once, marked as Lost me here." : `${n} times, each marked as Lost me here.`}${ticket ? (n === 1 ? " It's first in the exit ticket." : " They're first in the exit ticket.") : ""}</p>
    ${[...byNote].map(([nid, ds]) => `<div class="driftnote"><small class="driftname">${esc(title(nid))}</small>
      <div class="driftbar" role="group" aria-label="${esc(title(nid))}: where you drifted">${[...ds].sort((a, b) => a.frac - b.frac).map(d =>
        `<button type="button" class="driftdot" style="--at: ${Math.max(0, Math.min(1, d.frac)).toFixed(3)}" data-drift-marker="${esc(d.id)}" data-drift-note="${esc(d.noteId)}" aria-label="Go to: ${esc(d.text.slice(0, 80) || "this passage")}" title="${esc(d.text.slice(0, 80))}"></button>`).join("")}</div></div>`).join("")}
  </section>`;
}

/** Opens a drift's passage: in place if its note is open, otherwise through `open`. */
export function jumpToDrift(noteId: string, markerId: string, open: (noteId: string, markerId: string) => void) {
  if (host?.noteId === noteId) host.reveal(markerId);
  else open(noteId, markerId);
}

/** Exit ticket order: the drift passages first, then the rest placed in the session. */
export function ticketOrder(placedIds: string[], drifts: Drift[], live: (id: string) => boolean) {
  const first = drifts.map(d => d.id).filter(live);
  return [...new Set([...first, ...placedIds])];
}
