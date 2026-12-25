import { bindJourney, journeyHTML, compareMarker, closeComparison } from "./journey";
import { bindResize, endResize, markerSize, onCardSize } from "./resizeCard";
import { aiHealth, askMarker, evaluate, localIntent, type LocalAction } from "../ai";
import { mdToHtml, mdToNoteHtml } from "../md";
import { reading } from "./pdfRead";
import { course, courseName, liveMarkers, liveNotes, newMarker, newNote, note, putCourse, putMarker, putNote, state, onChange } from "../store";
import type { Marker, MarkerType, Mastery, Note, Paper, ThreadMsg } from "../types";
import { $, agoLong, armButton, DAY, debounce, esc, htmlText, keyScroll, toast } from "../util";
import { repaintAll, setOpenMarker } from "./extensions";
import { inkState, sealSVG, TYPE_NAME, type InkState } from "./markerInk";
import { getRole } from "../role";
import type { Job } from "../afterSignIn";
import { onAway } from "./palm";
import { bindSignIn, signInHTML } from "../signInForm";
import { signedOut } from "../sync";
import { ownQuestion, recallable, recallText } from "../study";
import { openFocus } from "../session";
import { applyFormat, type Fmt, contextAround, insertOutput, pdfLayer, removeMarkerFromDoc, reattachAtEnd, restoreOutput, scrollToOutput } from "./ops";

/* The marker workspace: everything a marker can do, in one large panel anchored to its passage.
   Write · Ask · Expand · Calculate · Related · Recall. Ask also takes plain-word commands. */

export const TYPE_INFO: Record<MarkerType, { label: string; hint: string }> = {
  note: { label: TYPE_NAME.note, hint: "Your own words or drafted notes" },
  question: { label: TYPE_NAME.question, hint: "Something you're unsure about" },
  explain: { label: TYPE_NAME.explain, hint: "Explained or expanded" },
  math: { label: TYPE_NAME.math, hint: "Calculated by a math engine" },
  visual: { label: TYPE_NAME.visual, hint: "A diagram" },
  link: { label: TYPE_NAME.link, hint: "Connected to other points" },
  reminder: { label: TYPE_NAME.reminder, hint: "Comes back for review" }
};
type Tab = "journey" | "write" | "ask" | "expand" | "calc" | "related" | "recall" | "format" | "draw" | "focus";
/* Everything a marker can do sits on its tool arc, a slice of a dial like the home screen's: the tool in use turns to
   the middle, and the arc can be spun (scrolled or swiped) to reach the rest. */
// Ask opens in the middle of the arc, so the tools used most (Quiz me, Write, New page, Calculate) sit on both sides of it
const TABS: [Tab, string][] = [["journey", "Journey"], ["focus", "Focus"], ["related", "Link"], ["recall", "Quiz me"], ["write", "Write"], ["ask", "Ask"], ["expand", "New page"], ["calc", "Calculate"], ["draw", "Draw"], ["format", "Format"]];
const svgI = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const TOOL_ICON: Record<Tab, string> = {
  ask: svgI('<path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1h-7l-4 3.500V16H5a1 1 0 01-1-1V6a1 1 0 011-1z"/><path d="M10 9.200a2 2 0 113 1.700c-.7.400-1 .800-1 1.500"/><circle cx="12" cy="14" r=".6" fill="currentColor"/>'),
  write: svgI('<path d="M4 20l1.300-4.700L15.600 5a2 2 0 012.800 0l.6.600a2 2 0 010 2.800L8.700 18.700z"/><path d="M13.500 7l3.500 3.500"/>'),
  expand: svgI('<path d="M7 3.500h7l4.500 4.500V20a.5.5 0 01-.5.500H7a.5.5 0 01-.5-.500V4a.5.5 0 01.5-.500z"/><path d="M14 3.500V8h4.500M12.500 11v6M9.500 14h6"/>'),
  calc: svgI('<rect x="5" y="3.500" width="14" height="17" rx="2"/><path d="M8 7.500h8M8.500 12h1M12 12h0M15.500 12h0M8.500 16h1M12 16h0M15.500 16h0" stroke-width="2.200"/>'),
  draw: svgI('<circle cx="6.500" cy="6.500" r="2.500"/><rect x="14" y="14" width="6" height="6" rx="1"/><path d="M9 7.500h6.500a2 2 0 012 2V14M6.500 9v6.500a2 2 0 002 2H14"/>'),
  format: svgI('<path d="M5 19l5-14h1l5 14M7 14h7"/><path d="M17 9h3M17 13h3"/>'),
  recall: svgI('<path d="M12 4a8 8 0 108 8"/><path d="M20 4v5h-5"/><path d="M9.500 10a2.500 2.500 0 113.500 2.300c-.7.300-1 .700-1 1.400"/><circle cx="12" cy="16.500" r=".6" fill="currentColor"/>'),
  related: svgI('<path d="M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1"/>'),
  focus: svgI('<circle cx="12" cy="13" r="7"/><path d="M12 9.500V13l2.500 1.500M10 3h4"/>'),
  journey: svgI('<path d="M4 19c3-1 4-5 7-5s3 3 6 3 3-6 3-10"/><circle cx="4" cy="19" r="1.400"/><circle cx="20" cy="7" r="1.400"/>')
};
const MASTERY = ["Unsure", "Getting it", "Mastered"];

let ws: HTMLElement | null = null;
let current: Marker | null = null;
let tab: Tab = "ask";
let busy = false;
let promptTimer = 0;   // rotates the Write box's placeholder while it's empty
/** Shown in turn in the empty Write box, so it reads as an invitation rather than a form field. */
const PROMPTS = ["What do you want to add here?", "What just clicked?", "What would trip you up on the exam?", "Add an example.", "What's still unclear?"];
const MOODS: [number, string][] = [[0, "blank page energy"], [1, "warming up"], [12, "on a roll"], [40, "now you're cooking"], [90, "this is turning into a page"], [180, "okay, professor"]];
const words = (t: string) => (t.trim().match(/\S+/g) || []).length;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Restart a one-shot CSS animation on an element. */
function kick(el: Element | null | undefined, cls: string) {
  if (!el) return;
  el.classList.remove(cls); void (el as HTMLElement).offsetWidth; el.classList.add(cls);
}
/** A small burst of sparks from an element, in the marker's colour: for something it wrote going into the note. */
function burst(from: Element | null | undefined) {
  if (!from || still()) return;
  const r = from.getBoundingClientRect(), b = document.createElement("div");
  b.className = "wsburst";
  b.style.left = r.left + r.width / 2 + "px"; b.style.top = r.top + r.height / 2 + "px";
  b.style.setProperty("--tc", ws ? getComputedStyle(ws).getPropertyValue("--tc") : "");
  b.innerHTML = Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2 + Math.random() * 0.5, d = 34 + Math.random() * 38; return `<i style="--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d).toFixed(0)}px;--s:${(0.6 + Math.random() * 0.8).toFixed(2)};--d:${(Math.random() * 60).toFixed(0)}ms"></i>`; }).join("");
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 900);
}
let aiOn: boolean | null = null;
let pendingOpen: string | null = null;
let lastCalc = "";
let mastOpen = false; // the head's status chip is showing its three choices
let reopenTab: Tab | null = null; // shown at the top of the Calculate tab after a run
let openNoteFn: (id: string) => void = () => {};
export const setOpenNote = (fn: (id: string) => void) => { openNoteFn = fn; };
export const boxOpen = () => !!ws;
/** The marker whose card is open, if one is. */
export const openMarker = () => (ws && current ? current.id : null);
/** True once the AI is known to be connected. Until then, quick actions stick to what works offline. */
export const aiAvailable = () => aiOn === true;
/** Type a request into the open marker, as if the student had (used by the one-tap actions on selected text). */
export const runIntent = (said: string) => run(said);
export const takePendingOpen = () => { const p = pendingOpen; pendingOpen = null; return p; };
function takeReopenTab() { const t = reopenTab; reopenTab = null; return t; }
export const setPendingOpen = (id: string) => { pendingOpen = id; };

/* Asking for AI while signed out: the sign-in form shows right there in the card, and what was asked for carries on
   once they're back (src/afterSignIn.ts). A question is saved in the marker first, like any other. */
let wants: { id: string; job: Job } | null = null; // a page or a recall question that needs an account
const notNow = new Set<string>(); // questions they'd rather leave for later
let resume: { id: string; job: Job } | null = null;
let signEl: HTMLElement | null = null; // kept while the card redraws, so a half-typed email stays
/** Opens this marker with its note, and does what it was asked before signing in. */
export function resumeMarker(id: string, job?: Job) { pendingOpen = id; resume = job ? { id, job } : null; }
const unanswered = (m: Marker) => { const t = m.thread.filter(x => !(x.role === "self" && x.text.startsWith("✎"))).at(-1); return t?.role === "user" ? t : null; };
function wanted(m: Marker): Job | null {
  if (!signedOut() || aiOn === false) return null;
  if (tab === "ask") { const q = unanswered(m); return q && !notNow.has(m.id + q.at) ? { kind: "ask", text: q.text } : null; }
  const job = wants?.id === m.id ? wants.job : null;
  return job && ((job.kind === "page" && tab === "expand") || (job.kind === "recall" && tab === "recall")) ? job : null;
}
/** The place in the card where the form goes, if something here is waiting for an account. */
const signSlot = (m: Marker) => (wanted(m) ? `<div id="mSign"></div>` : "");
function bindSign(m: Marker) {
  const slot = ws && $("#mSign", ws), job = wanted(m);
  if (!slot || !job) { signEl = null; return; }
  const key = m.id + JSON.stringify(job);
  if (signEl?.dataset.key !== key) {
    signEl = document.createElement("div");
    signEl.className = "msign"; signEl.dataset.key = key;
    signEl.innerHTML = `<h3>${{ ask: "Sign in for the answer", page: "Sign in to have the page written", recall: "Sign in for a better question" }[job.kind]}</h3>
      <p class="sub">${{ ask: "Your question is saved, and answered as soon as you're back.", page: "It's written as soon as you're back.", recall: "It's written as soon as you're back." }[job.kind]}</p>
      ${signInHTML()}<button class="textlink" type="button" id="msNo">${job.kind === "page" ? "Start the page from the passage instead" : "Not now"}</button>`;
    bindSignIn(signEl, () => ({ note: m.noteId, marker: m.id, job }));
    $("#msNo", signEl)!.onclick = () => {
      if (job.kind === "ask") { const q = unanswered(state.markers.get(m.id) || m); if (q) notNow.add(m.id + q.at); }
      wants = null;
      if (job.kind === "page") void expandToPage(job.paper, false); else render();
    };
  }
  slot.replaceWith(signEl);
}
async function carryOn(job: Job) {
  if (aiOn === null) { aiOn = (await aiHealth()).ai; render(); }
  if (!aiOn) return;
  if (job.kind === "ask") void run(job.text); else if (job.kind === "page") void expandToPage(job.paper); else if (ws) $("#rcGen", ws)?.click();
}
aiHealth().then(h => { aiOn = h.ai; if (ws) render(); });

let opener: HTMLElement | null = null; // focus returns here when the card closes
export function closeBox() {
  closeComparison();
  clearInterval(promptTimer);
  endResize();
  saveDraft.flush();
  if (ws) {
    const el = ws;
    if (el.contains(document.activeElement) && opener?.isConnected) opener.focus({ preventScroll: true });
    el.classList.add("closing");
    // the fading copy must not answer to the live card's ids or take input while it animates out
    el.inert = true;
    el.querySelectorAll("[id]").forEach(x => x.removeAttribute("id"));
    setTimeout(() => el.remove(), 160);
  }
  ws = null;
  current = null;
  setOpenMarker(null);
  document.body.classList.remove("ws-open");
}

export function openBox(id: string, anchorEl?: Element | null, startTab?: Tab) {
  const m = state.markers.get(id);
  if (!m) return;
  if (ws && current?.id === id) { if (startTab) { tab = startTab; render(); } return; }
  closeBox();
  opener = (anchorEl as HTMLElement | null) || (document.activeElement as HTMLElement | null) || pinEl(id);
  current = m;
  lastCalc = "";
  moved = false;
  const job = resume?.id === id ? resume.job : null;
  resume = null;
  if (job) startTab = job.kind === "page" ? "expand" : job.kind;
  tab = startTab || takeReopenTab() || (!m.text ? "write" : m.thread.length || m.type !== "question" ? "ask" : "ask");
  ws = document.createElement("aside");
  ws.className = "mws";
  ws.setAttribute("role", "dialog");
  ws.setAttribute("aria-label", "Marker workspace");
  document.body.appendChild(ws);
  document.body.classList.add("ws-open");
  setOpenMarker(id);
  render();
  revealPin(id);
  placeCard(anchorEl && anchorEl.isConnected ? anchorEl : pinEl(id));
  if (job) void carryOn(job);
  // on phones, focusing a field would pop the keyboard over the note; let the student tap in when ready
  if (matchMedia("(pointer: fine)").matches) setTimeout(() => (ws?.querySelector<HTMLElement>("[data-autofocus]"))?.focus({ preventScroll: true }), 40);
}


/* ---------- the card: opens out of its marker, floats over the page, can be dragged by its header ---------- */
const pinEl = (id: string) => pdfLayer()?.pinEl(id) || document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(id)}"]`);
let moved = false; // the student dragged the card; keep it where they put it

/** Open as a compact card right next to the marker that was tapped: beside it if there's room, otherwise just below
    or above it. Same behavior at every screen size; never a sheet glued to an edge. */
function placeCard(anchor: Element | null) {
  if (!ws) return;
  const vw = innerWidth, vh = Math.round(visualViewport?.height || innerHeight), gap = 14;
  // a phone on its side has no height to share with the note: the card takes all of it, with its tools beside the passage
  const low = vh < LOW, top0 = low ? 8 : 64, edge = low ? 8 : 12;
  const minH = Math.min(low ? 900 : vw < 640 ? Math.min(470, markerSize()?.height ?? 470) : 260, vh - top0 - edge); // never taller than the visible screen (on-screen keyboards shrink it)
  const W = Math.min(markerSize()?.width || (low ? 720 : 500), vw - edge * 2);
  let H = Math.min(markerSize()?.height || 680, vh - top0 - edge * 2);
  let left: number, top: number;
  let a = anchor?.getBoundingClientRect();
  if (a && W > vw - 2 * edge - 60) {
    // narrow screen: the card goes below or above the marker; make room by scrolling the marker up if needed
    const below = vh - a.bottom - gap - edge, above = a.top - gap - top0;
    if (!low && below < minH && above < minH) {
      document.getElementById("stage")?.scrollBy({ top: a.top - (top0 + 70) });
      a = anchor!.getBoundingClientRect();
    }
  }
  if (!a) { left = (vw - W) / 2; top = top0 + 16; }
  else {
    const cx = a.left + a.width / 2;
    // a margin badge that stands for several markers is pressed again for the next one, so the card stays off it
    const more = current && document.querySelector(`.rail .rdot[data-ids~="${CSS.escape(current.id)}"][data-ids*=" "]`)?.getBoundingClientRect(), clear = !more || a.right + gap + W < more.left || a.right + gap > more.right;
    if (clear && a.right + gap + W <= vw - edge) { left = a.right + gap; top = a.top - 56; }
    else if (a.left - gap - W >= edge) { left = a.left - gap - W; top = a.top - 56; }
    else {
      left = cx - W / 2;
      const below = vh - a.bottom - gap - edge, above = a.top - gap - top0;
      if (below >= Math.min(H, 360) || below >= above) { top = a.bottom + gap; H = Math.min(H, below); }
      else { H = Math.min(H, above); top = a.top - gap - H; }
    }
    H = Math.max(minH, H);
    left = Math.min(Math.max(left, edge), vw - W - edge);
    top = Math.min(Math.max(top, top0), vh - H - edge);
  }
  H = Math.max(minH, Math.min(H, vh - top - edge));
  Object.assign(ws.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.round(W)}px`, height: `${Math.round(H)}px` });
  if (a) ws.style.transformOrigin = `${Math.round(a.left + a.width / 2 - left)}px ${Math.round(a.top + a.height / 2 - top)}px`;
  shapeCard();
}
const LOW = 480; // a window this short (a phone on its side, or a keyboard up) gets the wide card
/** The card's layout follows its own size: a low, wide card puts the passage and the tools side by side, and one low
    enough to be mostly keyboard drops the arc, so there is always a place to write and the footer never leaves. */
function shapeCard() {
  if (!ws) return;
  const h = ws.offsetHeight, w = ws.offsetWidth;
  const was = ws.classList.contains("beside");
  if (ws.classList.toggle("beside", h < 440 && w >= 540) !== was) ws.querySelector(".toolarc")?.dispatchEvent(new Event("scroll")); // bend the arc to the new shape
  ws.classList.toggle("squat", h < 440 && w < 540);
  ws.classList.toggle("tiny", h < 250);
}
function clampCard() {
  if (!ws) return;
  const r = ws.getBoundingClientRect();
  const width = Math.min(r.width, innerWidth - 16);
  const room = visualViewport?.height || innerHeight, top0 = room < LOW ? 8 : 64;
  const height = Math.min(r.height, Math.max(100, room - top0 - 8));
  Object.assign(ws.style, { width: `${width}px`, height: `${height}px`,
    left: `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`,
    top: `${Math.max(top0, Math.min(r.top, room - height - 8))}px` });
  shapeCard();
}
const onViewport = () => { if (!ws || !current) return; if (moved) clampCard(); else placeCard(pinEl(current.id)); };
addEventListener("resize", onViewport);
visualViewport?.addEventListener("resize", onViewport);

/** Drag the card by its grab bar or header, with mouse, pen or touch. */
function bindDrag() {
  if (!ws) return;
  ws.querySelectorAll<HTMLElement>(".wsgrab, .wshead").forEach(h => {
    h.onpointerdown = e => {
      if (!ws || (e.target as Element).closest("button:not(.wsgrab)")) return;
      e.preventDefault();
      const r = ws.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
      h.setPointerCapture(e.pointerId);
      ws.classList.add("dragging");
      h.onpointermove = ev => {
        if (!ws) return;
        moved = true;
        ws.style.left = `${Math.min(Math.max(r.left + ev.clientX - sx, 8 - r.width * 0.5), innerWidth - r.width * 0.5)}px`;
        ws.style.top = `${Math.min(Math.max(r.top + ev.clientY - sy, 56), innerHeight - 60)}px`;
      };
      h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; ws?.classList.remove("dragging"); };
    };
  });
}

/** The card is placed beside the marker, so only make sure the marker itself is on screen. */
function revealPin(id: string) {
  const el = pinEl(id);
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.top < 60 || r.bottom > innerHeight - 20) el.scrollIntoView({ block: "center" });
}
const isFree = (id: string) => !!document.querySelector(`#editor .pin.free[data-pin="${CSS.escape(id)}"]`);

/* ---------- shared bits ---------- */
/** Write to one specific marker, merged into its latest stored copy (never a stale snapshot). */
async function updateMarker(id: string, patch: Partial<Marker>, rerender = true) {
  const base = state.markers.get(id) || (current?.id === id ? current : null);
  if (!base) return;
  const next = { ...base, ...patch };
  await putMarker(next);
  repaintAll();
  if (current?.id === id) { current = next; if (rerender) render(); }
}
const update = (patch: Partial<Marker>, rerender = true) => (current ? updateMarker(current.id, patch, rerender) : Promise.resolve());
const msg = (role: ThreadMsg["role"], text: string, extra: Partial<ThreadMsg> = {}): ThreadMsg => ({ role, text, at: Date.now(), ...extra });

function threadHTML(items: [ThreadMsg, number][]) {
  if (!items.length) return "";
  return `<div class="wsthread">${items.map(([t, i]) => {
    if (t.role === "user") return `<div class="tq">${esc(t.text)}</div>`;
    const calc = t.calc ? `<div class="mcalc"><code>${esc(t.calc)}</code> = <b>${esc(t.result ?? "…")}</b></div>` : "";
    const body = t.text ? `<div class="mmd">${mdToHtml(t.text)}</div>` : "";
    const who = t.role === "self" ? `<span class="who">Your answer</span>` : "";
    const act = t.inserted ? `<span class="mnote">In your note</span>` : (t.text || t.calc) && !t.text.startsWith("⚠") ? `<button class="mlink" data-add="${i}">Add to note ↗</button>` : "";
    const context = current ? contextAround(current.id) : {before:'',after:''};
    const changed = t.sourcePassage !== undefined && current && (current.text.slice(0,1500) !== t.sourcePassage || t.sources?.some(s => !(s.field === 'passage' ? current!.text : context[s.field]).includes(s.quote)));
    const evidence = t.sourcePassage === undefined ? '' : `<details class="answer-sources" data-source-index="${i}"><summary>${changed ? 'Source changed · review this answer' : t.sources?.length ? 'Quoted from your note' : 'No note citations supplied'}</summary>${t.sources?.map(s=>`<blockquote><small>${{passage:'Marked passage',before:'Before the marker',after:'After the marker'}[s.field]}</small><p>${esc(s.quote)}</p></blockquote>`).join('') || '<p class="sub">This response has no matching source quotes. Check it against your material.</p>'}<p class="sub">Quotes match the supplied text; this does not verify the explanation.</p><button class="textlink" data-source-jump>Show marker in note ↗</button></details>`;
    return `<div class="ta ${t.role}">${who}${body}${calc}${evidence}${act}</div>`;
  }).join("")}${busy ? `<div class="ta thinking"><i></i><i></i><i></i><span class="tw" aria-hidden="true"><em>Reading your note</em><em>Thinking</em><em>Writing</em></span></div>` : ""}</div>`;
}

// Update provenance labels without rebuilding the student's in-progress form.
/* A marker dropped on a PDF page reads the words there (src/editor/pdfRead.ts) after its card opens: show them once
   they're in, unless the student has started typing. */
addEventListener("lb-marker-read", e => {
  const id = (e as CustomEvent<string>).detail, latest = state.markers.get(id);
  if (!ws || current?.id !== id || !latest) return;
  if (ws.querySelector<HTMLTextAreaElement>("#mIn")?.value) { current = latest; return; }
  if (latest.text && !current.text && tab === "write") tab = "ask"; // words to ask about: open on Ask, like a highlighted passage
  current = latest;
  render();
});
onChange(kind => {
  if (!ws || !current || (kind !== 'notes' && kind !== 'markers')) return;
  const latest=state.markers.get(current.id); if(!latest)return;
  const ctx=contextAround(latest.id);
  ws.querySelectorAll<HTMLElement>('[data-source-index]').forEach(el=>{
    const t=latest.thread[Number(el.dataset.sourceIndex)]; if(!t || t.sourcePassage===undefined)return;
    const changed=latest.text.slice(0,1500)!==t.sourcePassage || t.sources?.some(s=>!(s.field==='passage'?latest.text:ctx[s.field]).includes(s.quote));
    const summary=el.querySelector('summary');if(summary)summary.textContent=changed?'Source changed · review this answer':t.sources?.length?'Quoted from your note':'No note citations supplied';
  });
});

function render() {
  if (!ws || !current) return;
  const m = current;
  clearInterval(promptTimer);
  // what was showing before this draw: which tab (so the underline can slide and the panel can come in from that side)
  // and how much was saved (so only a new item animates in)
  const same = ws.dataset.mid === m.id;
  if (!same) mastOpen = false;
  const was = same ? ws.querySelector<HTMLElement>('.wstabs [aria-selected="true"]') : null;
  const from = was ? { tab: was.dataset.tab as Tab, left: was.offsetLeft, width: was.offsetWidth } : null;
  const grew = same && m.thread.length > Number(ws.dataset.tl || 0);
  const scrollWas = same && from?.tab === tab ? ($("#wsBody", ws)?.scrollTop ?? 0) : 0;
  const arcWas = same ? ws.querySelector<HTMLElement>(".toolarc")?.scrollLeft ?? null : null;
  ws.dataset.mid = m.id; ws.dataset.tl = String(m.thread.length);
  const n = note(m.noteId);
  const linkCount = (m.links || []).length + (m.linkNoteId ? 1 : 0);
  // the badge in the head pops when the status has just changed
  const level = inkState(m), levelWas = same ? ws.dataset.level || "" : "";
  ws.dataset.level = level;
  ws.dataset.type = m.type;
  ws.innerHTML = `
    <button class="wsgrab" id="mGrab" aria-label="Drag to move" title="Drag to move"><i></i></button>
    <div class="wshead">
      <span class="eyebrow"><i class="wsseal big${levelWas && levelWas !== level ? " rose" : ""}" data-mastery="${m.mastery}">${sealSVG(m.type, level)}</i>${TYPE_INFO[m.type].label}</span>
      <button class="textlink" id="mCompare" title="Compare two markers side by side">Compare ⇄</button>
      <button class="mx" id="mClose" aria-label="Close marker">×</button>
    </div>
    <div class="wsanchor">
      ${m.detachedAt ? `<div class="detached" role="status"><b>Source removed.</b> The ${m.text ? "passage" : "point"} this marker sat on was deleted from the note. Everything in the marker is kept.<div class="wsrow"><button class="btn2" id="mReattach">Put back at the end of the note</button><button class="textlink danger" id="mForget">Delete marker</button></div></div>` : ""}
      ${m.text ? `<blockquote>${m.pdf && m.pdf.rects.length === 1 && !m.pdf.rects[0][2] ? `<small class="readfrom">Read from the page</small>` : ""}<span class="wsmark" style="--tc:var(--t-${m.type})">${esc(m.text)}</span></blockquote>` : `<blockquote class="blank">${reading.has(m.id) ? `<span class="readingdots" role="status">Reading this part of the page…</span>` : m.pdf ? "No words right here, like a picture or diagram." : m.ink?.length ? "Your handwriting here." : isFree(m.id) ? "A free point on your page." : "A blank point in your note."}${reading.has(m.id) ? "" : " Write, draft or generate here."}</blockquote>`}
      <div class="wsmeta"><span>Anchored in ${esc(n?.title || "this note")}${n?.from && note(n.from.note) && !note(n.from.note)!.deleted ? `, a page from <button class="trail" data-trail="${n.from.marker}" data-note="${n.from.note}">${esc(note(n.from.note)!.title)}</button>` : ""}</span><span>${esc(courseName(n?.courseId))}</span><span>Placed ${agoLong(m.createdAt)}</span></div>
      ${m.closedAt ? `<div class="closedout" role="status"><i aria-hidden="true">✓</i><span><b>Closed out ${new Date(m.closedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}.</b> Out of recall and off your home page, kept in your learning map.</span><button class="btn2" id="mReopen">Reopen</button></div>` : ""}
      <div class="wschips">${mastOpen
        ? `<span class="mastpick" role="radiogroup" aria-label="How well you know this">${MASTERY.map((l, i) => `<button role="radio" data-mast="${i}" data-mastery="${i}" aria-checked="${i === m.mastery}"><i class="wsseal" data-mastery="${i}">${sealSVG(m.type, String(i) as InkState)}</i>${l}</button>`).join("")}</span>`
        : `<button class="chipm status" id="mMast" data-mastery="${m.mastery}" aria-haspopup="true" aria-expanded="false" title="Change how well you know this">${MASTERY[m.mastery]}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`}${m.recallOff ? `<span class="chipm off">Not in recall</span>` : `<span class="chipm">Review ${m.due <= Date.now() ? "due now" : new Date(m.due).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>`}${linkCount ? `<span class="chipm">${linkCount} link${linkCount > 1 ? "s" : ""}</span>` : ""}</div>
    </div>
    <nav class="wstabs toolarc" role="tablist" aria-label="Marker tools">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}"><i class="tic">${TOOL_ICON[k]}</i><span>${l}</span></button>`).join("")}</nav>
    <div class="wsbody" id="wsBody" role="tabpanel">${body()}</div>
    <div class="wsfoot">
      <span class="saved"><i></i>Saved</span>
      ${m.closedAt || m.mastery !== 2 ? "" : `<button class="finish" id="mFinish" title="Mark as done. It leaves recall and stays in your learning map."><i aria-hidden="true">✓</i>Close out</button>`}
      <button class="more" id="mMore" aria-label="More marker options" aria-expanded="false">•••</button>
      <div class="moremenu" id="mMenu" hidden>
        <div class="mmlabel">Marker type</div>
        ${(Object.keys(TYPE_INFO) as MarkerType[]).map(t => `<button data-t="${t}" data-type="${t}" class="${t === m.type ? "on" : ""}"><i class="wsseal" data-mastery="0">${sealSVG(t)}</i>${TYPE_INFO[t].label}<small>${TYPE_INFO[t].hint}</small></button>`).join("")}
        <button class="danger" id="mDel">Remove marker</button>
      </div>
    </div>`;
  bindCommon();
  bindTab();
  bindSign(m);
  keyScroll(ws.querySelector(".wsanchor blockquote"));
  spinArc(arcWas);
  // the tab underline slides from where it was; a new tab's content steps in from the side you moved toward
  const now = ws.querySelector<HTMLElement>('.wstabs [aria-selected="true"]'), tabs = ws.querySelector<HTMLElement>(".wstabs"), bodyEl = $("#wsBody", ws);
  if (now && tabs) {
    const ink = document.createElement("i");
    ink.className = "tabink";
    const to = { left: now.offsetLeft, width: now.offsetWidth }, start = from && from.tab !== tab && !still() ? from : to;
    ink.style.left = start.left + "px"; ink.style.width = start.width + "px";
    tabs.appendChild(ink);
    if (start !== to) requestAnimationFrame(() => { ink.style.left = to.left + "px"; ink.style.width = to.width + "px"; });
  }
  if (bodyEl) {
    if (from && from.tab !== tab) bodyEl.classList.add(TABS.findIndex(t => t[0] === tab) > TABS.findIndex(t => t[0] === from.tab) ? "in-r" : "in-l");
    else if (!same) bodyEl.classList.add("in-up");
    else bodyEl.scrollTop = scrollWas;
    if (grew) bodyEl.classList.add("fresh");
  }
}

let menuFit: ResizeObserver | null = null;
function bindCommon() {
  if (!ws || !current) return;
  $("#mClose", ws)!.onclick = closeBox;
  $("#mCompare", ws)!.onclick = () => { saveDraft.flush(); if(current) compareMarker(state.markers.get(current.id) || current); };
  bindDrag();
  onCardSize(null); // the tab that's about to bind sets its own
  bindResize(ws, () => { moved = true; });
  ws.querySelectorAll<HTMLButtonElement>(".wstabs button").forEach(b => b.onclick = () => { saveDraft.flush(); tab = b.dataset.tab as Tab; render(); });
  ws.querySelector<HTMLElement>(".wstabs")!.onkeydown = e => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS.findIndex(t => t[0] === tab), j = (i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
    tab = TABS[j][0]; render(); ws?.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.focus();
  };
  const more = $("#mMore", ws)!, menu = $("#mMenu", ws)!;
  // the card clips what sticks out of it, so the menu is never taller than the room above the footer, also while the card is resized
  const foot = menu.parentElement!;
  menuFit?.disconnect();
  (menuFit = new ResizeObserver(() => { shapeCard(); menu.style.maxHeight = `${foot.offsetTop - 14}px`; })).observe($("#wsBody", ws)!);
  more.onclick = () => { menu.hidden = !menu.hidden; more.setAttribute("aria-expanded", String(!menu.hidden)); };
  // the trail: a marker on a page leads back to the marker the page was expanded from
  ws.querySelector<HTMLButtonElement>("[data-trail]")?.addEventListener("click", e => {
    const b = e.currentTarget as HTMLButtonElement;
    if (state.markers.get(b.dataset.trail!)) pendingOpen = b.dataset.trail!;
    closeBox();
    openNoteFn(b.dataset.note!);
  });
  menu.querySelectorAll<HTMLButtonElement>("[data-t]").forEach(b => b.onclick = () => update({ type: b.dataset.t as MarkerType }));
  const id = current.id;
  // the status chip in the head: tap it, pick one of the three, done
  const mast = $("#mMast", ws);
  if (mast) mast.onclick = () => { mastOpen = true; render(); ws?.querySelector<HTMLElement>('.mastpick [aria-checked="true"]')?.focus(); };
  ws.querySelectorAll<HTMLButtonElement>(".mastpick [data-mast]").forEach(b => {
    b.onclick = () => { const v = Number(b.dataset.mast) as Mastery, was = current?.mastery; mastOpen = false; if (v === was) render(); else update({ mastery: v }); };
    b.onkeydown = e => { if (e.key === "Escape") { e.stopPropagation(); mastOpen = false; render(); ws?.querySelector<HTMLElement>("#mMast")?.focus(); } };
  });
  // closing out: for a marker you're finished with but don't want to lose
  const fin = $("#mFinish", ws);
  if (fin) fin.onclick = async () => {
    await update({ closedAt: Date.now() });
    toast("Closed out. It's kept in your learning map.");
    setTimeout(() => { if (current?.id === id) closeBox(); }, 650);
  };
  const reopen = $("#mReopen", ws);
  if (reopen) reopen.onclick = async () => { await update({ closedAt: null }); toast("Reopened. It's back in recall."); };
  armButton($("#mDel", ws)!, "Remove marker", "Tap again to remove", async () => {
    closeBox();
    removeMarkerFromDoc(id);
    const m = state.markers.get(id);
    if (m && !m.deleted) await putMarker({ ...m, deleted: true }); // removed on purpose, not lost
    toast(m?.pdf ? "Marker removed." : "Marker removed. Undo with Ctrl/⌘ Z.");
  });
  $("#mReattach", ws)?.addEventListener("click", async () => {
    const m = state.markers.get(id);
    if (!m) return;
    if (!reattachAtEnd(id, m.text)) return toast("Open the marker's note to put it back.");
    await updateMarker(id, { detachedAt: null });
    setTimeout(() => { const el = pinEl(id); el?.scrollIntoView({ block: "center" }); if (!moved) placeCard(el); }, 60);
    toast("Marker put back at the end of the note.");
  });
  const forget = $("#mForget", ws);
  if (forget) armButton(forget, "Delete marker", "Tap again to delete it and everything in it", async () => {
    const m = state.markers.get(id);
    closeBox();
    if (m) await putMarker({ ...m, deleted: true });
    toast("Marker deleted.");
  });
  ws.querySelectorAll<HTMLButtonElement>("[data-source-jump]").forEach(b => b.onclick = () => { if(current) revealPin(current.id); });
  ws.querySelectorAll<HTMLButtonElement>("[data-add]").forEach(b => b.onclick = () => addToNote(Number(b.dataset.add)));
}

/* ---------- tab bodies ---------- */
function body(): string {
  const m = current!;
  const aiBanner = (on: string, off: string) => `<div class="wsnote ${aiOn ? "" : "off"}">${aiOn ? on : off}</div>`;
  switch (tab) {
    case "journey": return journeyHTML(m);
    case "format": {
      const can = !!m.text && !m.pdf && !m.ink?.length && !m.detachedAt;
      const F: [Fmt, string, string][] = [["heading", "Heading", "H"], ["subheading", "Subheading", "h"], ["list", "Bulleted list", "•"], ["numbered", "Numbered list", "1."], ["checklist", "Checklist", "☐"], ["bold", "Bold", "B"], ["highlight", "Highlight", "▮"], ["quote", "Quote", "❝"], ["plain", "Plain text", "¶"]];
      return `<h3>Format this passage</h3><p class="sub">${can ? "One tap restyles the marked words in your note." : m.pdf || m.ink?.length ? "This marker sits on a PDF page or handwriting, which keep their own look." : "This marker is on a point, not a passage. Write something first, then format it."}</p>
        <div class="fmtgrid" role="group" aria-label="Format the marked passage">${F.map(([k, l, g]) => `<button data-fmt="${k}" ${can ? "" : "disabled"}><b class="g-${k}">${g}</b><span>${l}</span></button>`).join("")}</div>
        <h3 class="sec2">The rest of the page</h3>
        <div class="cards">
          <button class="card" id="fBar"><span class="ic">Aa</span><span><b>Format bar</b><small>Headings, lists, colours and more for the whole note</small></span><span class="go">↗</span></button>
          <button class="card" id="fPen"><span class="ic">✎</span><span><b>Write by hand</b><small>Pen, highlighter and eraser on the page${matchMedia("(pointer: coarse)").matches ? " (an Apple Pencil always writes)" : ""}</small></span><span class="go">↗</span></button>
        </div>`;
    }
    case "draw": {
      const D: [string, string, string][] = [["Draw a diagram of how this works", "How it works", "The parts and how they connect"], ["Draw this as a flowchart of the steps", "Flowchart", "Step by step, with decisions"], ["Draw this as a timeline", "Timeline", "What happened when"], ["Draw a mind map of this and what it connects to", "Mind map", "This idea in the middle, related ones around it"]];
      return `<h3>Draw it</h3><p class="sub">${aiOn ? "A diagram from this passage, drawn into your note under it." : "Drawing a diagram needs AI, which isn't available right now. You can sketch it by hand instead."}</p>
        <div class="cards">${D.map(([q, t, s]) => `<button class="card" data-draw="${esc(q)}" ${aiOn && !busy ? "" : "disabled"}><span class="ic">◇</span><span><b>${t}</b><small>${s}</small></span><span class="go">↗</span></button>`).join("")}
          <button class="card" id="dPen"><span class="ic">✎</span><span><b>Sketch it by hand</b><small>Draw on the page, then loop it to put it on a marker</small></span><span class="go">↗</span></button></div>`;
    }
    case "focus": {
      return `<h3>Focus on this</h3><p class="sub">A study timer with breaks. Anything you mark while it runs comes back as a short quiz at the end.</p>
        <div class="cards"><button class="card" id="foGo"><span class="ic">◔</span><span><b>Start Focus</b><small>Pick a length; this note stays open</small></span><span class="go">↗</span></button></div>`;
    }
    case "write": {
      const kept = m.thread.map((t, i) => [t, i] as [ThreadMsg, number]).filter(([t]) => t.role === "self" && t.text.startsWith("✎"));
      return `<h3>Draft</h3>
        <div class="wdesk"><textarea id="wDraft" data-autofocus rows="7" placeholder="${PROMPTS[0]}">${esc(m.draft || "")}</textarea>
          <div class="wdfoot"><span class="wmood" id="wMood"></span><span class="wcount" id="wCount"></span></div></div>
        <div class="tchips"><button data-tpl="outline">+ Outline</button><button data-tpl="check">+ Checklist</button><button data-tpl="example">+ Worked example</button><button data-tpl="def">+ Definition</button></div>
        <div class="wsrow"><button class="btn2" id="wKeep">Keep in marker</button><button class="btn1" id="wInsert" title="Ctrl/⌘ + Enter">Insert into note <span class="arr">↗</span></button></div>
        <button class="textlink" id="wNew">↗ Turn this draft into a new note</button>
        ${kept.length ? `<div class="wslabel">Kept in this marker</div>${threadHTML(kept.map(([t, i]) => [{ ...t, text: t.text.replace(/^✎\s*/, "") }, i]))}` : ""}
        ${writtenHTML(m)}`;
    }
    case "ask": {
      const items = m.thread.map((t, i) => [t, i] as [ThreadMsg, number]).filter(([t]) => !(t.role === "self" && t.text.startsWith("✎")));
      const ctx = contextAround(m.id);
      return `${threadHTML(items)}${signSlot(m)}
        ${aiOn === false ? `<div class="wsnote off">AI isn't available. You can still save a question and answer it yourself, or try “make this a list” or “remind me Friday”.</div>` : ""}
        <div class="tchips sugg ${items.length ? "compact" : ""}">${contextActions(m).map(s => `<button data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        <form id="aForm" class="askform">
          <textarea id="mIn" data-autofocus rows="3" maxlength="600" placeholder="${m.text ? "Ask, or tell the marker what to do…" : "Draft, outline, summarize, calculate…"}" ${busy ? "disabled" : ""}></textarea>
          ${aiOn === false ? `<textarea id="aSelf" rows="3" placeholder="Your answer or reasoning (optional)…"></textarea><button class="btn1" id="aGo">Save question + answer</button>` : `<button class="btn1" id="aGo" ${busy ? "disabled" : ""}>Ask <span class="arr">↵</span></button>`}
        </form>
        <details class="src"><summary>Read surrounding source</summary><p>${esc(ctx.before.slice(-500))} <mark>${esc(m.text || "[this point]")}</mark> ${esc(ctx.after.slice(0, 500))}</p></details>`;
    }
    case "expand": {
      const pages = (m.pages || []).map(id => note(id)).filter((x): x is Note => !!x && !x.deleted);
      return `<h3>Expand into a new page</h3><p class="sub">${aiOn ? "A full page on this, written for you and attached to this marker." : "A fresh page attached to this marker, started with this passage."} Pick the paper:</p>
        <div class="papers" role="group" aria-label="Paper for the new page">
          ${PAPERS.map(([k, label]) => `<button class="paperpick" data-paper="${k}" ${busy ? "disabled" : ""}><span class="sw ${k}" aria-hidden="true"></span><b>${label}</b></button>`).join("")}
        </div>
        ${signSlot(m)}
        ${pages.length ? `<div class="wslabel">Pages from this marker</div><div class="mpages">${pages.map(p => `<button class="mpage" data-page="${p.id}"><span class="sw ${p.paper || "blank"}" aria-hidden="true"></span><span>${esc(p.title)}</span><span class="go">↗</span></button>`).join("")}</div>` : ""}
        <h3 class="sec2">Or write it into this note</h3><p class="sub">Builds an outline from this passage and what you've saved.</p>
        ${aiBanner("Written into your note under this point, tinted until you keep it.", "Without AI, this uses a template filled from your notes.")}
        <div class="cards">
          <button class="card" data-x="study"><span class="ic">✦</span><span><b>Study note</b><small>Source → explanation → example</small></span><span class="go">↗</span></button>
          <button class="card" data-x="outline"><span class="ic">≡</span><span><b>Outline</b><small>Structure your next section</small></span><span class="go">↗</span></button>
          <button class="card" data-x="collect"><span class="ic">↳</span><span><b>Collect marker work</b><small>Bring your saved thoughts together</small></span><span class="go">↗</span></button>
          ${aiOn ? `<button class="card" data-x="diagram"><span class="ic">◇</span><span><b>Diagram</b><small>Draw how this works</small></span><span class="go">↗</span></button>` : ""}
        </div>`;
    }
    case "calc": {
      const calcs = m.thread.map((t, i) => [t, i] as [ThreadMsg, number]).filter(([t]) => t.calc);
      const guess = (m.text.match(/-?[\d.]+\s*[-+*/^×÷]\s*-?[\d.]+(\s*[-+*/^×÷]\s*-?[\d.]+)*/) || [""])[0];
      return `<h3>Calculate</h3><p class="sub">Exact math, not AI. Units work too: <code>23.4 mL * 0.1 mol/L</code>, <code>5 kg to lb</code>.</p>
        <form id="cForm" class="wsrow"><input id="cIn" data-autofocus class="code" value="${esc(guess)}" placeholder="e.g. e^0.5 * 0.5^4 / 4!" maxlength="300"><button class="btn1">Run</button></form>
        <div class="result" id="cOut">${lastCalc}</div>
        ${calcs.length ? `<div class="wslabel">Worked in this marker</div>${threadHTML(calcs)}` : ""}`;
    }
    case "related": {
      const linked = (m.links || []).map(id => state.markers.get(id)).filter((x): x is Marker => !!x && !x.deleted);
      const ln = m.linkNoteId ? note(m.linkNoteId) : null;
      const sugg = suggestMarkers(m);
      const others = liveMarkers().filter(x => x.id !== m.id && !(m.links || []).includes(x.id) && x.text);
      const groups = new Map<string, Marker[]>();
      others.forEach(x => { const t = note(x.noteId)?.title || "Note"; groups.set(t, [...(groups.get(t) || []), x]); });
      const opt = (x: Marker) => `<option value="${x.id}">${esc(x.text.slice(0, 70))}${x.text.length > 70 ? "…" : ""}</option>`;
      return `<h3>Link</h3><p class="sub">Link to another marker, in this note or any other.</p>
        <label class="wslabel" for="rSel">Choose a marker</label>
        <select id="rSel" data-autofocus><option value="">Select a marker…</option>
          ${sugg.length ? `<optgroup label="Suggested">${sugg.map(opt).join("")}</optgroup>` : ""}
          ${[...groups].map(([t, xs]) => `<optgroup label="${esc(t)}">${xs.map(opt).join("")}</optgroup>`).join("")}</select>
        <button class="btn1" id="rLink">Link to this point</button>
        <p class="sub small">Suggestions use shared words in your notes.</p>
        ${(m.links || []).length ? `<button class="card guide" id="rGuide"><span class="ic">✦</span><span><b>Build a study guide</b><small>Combine ${connectedMarkers(m).length} connected points into one note, with links back to each</small></span><span class="go">↗</span></button>` : ""}
        ${linked.length || ln ? `<div class="wslabel">Linked</div><div class="links">${linked.map(x => `<div class="lrow"><button class="lopen" data-m="${x.id}"><b>${esc(x.text.slice(0, 80))}</b><small>${esc(note(x.noteId)?.title || "")}</small></button><button class="lx" data-unlink="${x.id}" aria-label="Unlink">×</button></div>`).join("")}${ln ? `<div class="lrow"><button class="lopen" data-note="${ln.id}"><b>${esc(ln.title)}</b><small>Whole note</small></button><button class="lx" data-unlinknote aria-label="Unlink">×</button></div>` : ""}</div>` : ""}
        ${relatedNotesHTML(m)}`;
    }
    case "recall": {
      const own = ownQuestion(m), asked = recallable({ ...m, recallOff: false, closedAt: null }) ? recallText(m) : null, q = asked?.q || "", a = asked?.a || "";
      return `<h3>Recall</h3><p class="sub" id="rcSub">${own ? "This is what you'll be asked. Clear the question to have one made from your note again." : asked ? "This is what you'll be asked. Change it if you'd ask it another way." : "Write the question you want to be asked later."}</p>
        ${m.passageEditedAt && own ? `<div class="wsnote">The marked words changed since this question was written. Check that it still fits${aiOn ? ", or rewrite it with AI below" : ""}.</div>` : ""}
        <label class="check"><input type="checkbox" id="rcOn" ${m.recallOff ? "" : "checked"}> Include this marker in daily recall</label>
        <label class="wslabel" for="rcQ">Question</label><textarea id="rcQ" rows="2" data-autofocus placeholder="${m.text ? esc(recallText({ ...m, recallQ: null, recallA: null }).q) : ""}">${esc(q)}</textarea>
        <label class="wslabel" for="rcA">Answer to reveal</label><textarea id="rcA" rows="3">${esc(a)}</textarea>
        ${aiOn ? `<button class="textlink" id="rcGen">✦ Write a better question with AI</button>` : ""}${signSlot(m)}
        <div class="wslabel">How well you know it</div>
        <div class="mastery" role="group" aria-label="How well you know this">${MASTERY.map((l, i) => `<button data-m="${i}" aria-pressed="${m.mastery === i}">${l}</button>`).join("")}</div>
        <div class="wslabel">Next review: ${m.due <= Date.now() ? "due now" : new Date(m.due).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</div>
        <div class="tchips"><button data-in="1">Tomorrow</button><button data-in="3">In 3 days</button><button data-in="7">Next week</button><button data-in="0">Now</button></div>`;
    }
  }
}

/** What this marker has written into the note, each with its saved versions. */
function writtenHTML(m: Marker) {
  const outs = Object.entries(m.outputs || {}).filter(([oid]) => document.querySelector(`#paper :is(.mout, .pdfcard)[data-oid="${CSS.escape(oid)}"]`));
  if (!outs.length) return "";
  return `<div class="wslabel">Written into this note</div><div class="written">${outs.map(([oid, revs]) => {
    const last = revs[revs.length - 1];
    return `<div class="wout"><button class="wjump" data-jump="${oid}"><b>${esc(last.text.slice(0, 120))}${last.text.length > 120 ? "…" : ""}</b><small>${revs.length} version${revs.length > 1 ? "s" : ""} · last ${agoLong(last.at)}</small></button>
      ${revs.length > 1 ? `<details class="wrevs"><summary>History</summary>${[...revs].reverse().map((r, i) => `<div class="wrev"><span><small>${i === 0 ? "Current" : new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small>${esc(r.text.slice(0, 160))}${r.text.length > 160 ? "…" : ""}</span>${i === 0 ? "" : `<button class="btn2 small" data-restore="${oid}" data-rev="${revs.length - 1 - i}">Restore</button>`}</div>`).join("")}</details>` : ""}</div>`;
  }).join("")}</div>`;
}

/** Shortcuts that fit the marked content: math gets steps and checks, definitions get flashcards, processes get steps, and so on. */
export function contextActions(m: Marker): string[] {
  const t = m.text.trim();
  const own = getRole() === "individual"; // outside school the everyday asks are tidying, deciding and remembering, not studying for a test
  if (!t) return own ? ["Summarize this note", "Make a checklist from this note", "Pull out the action items", "Outline this topic"] : ["Outline this topic", "Summarize this note", "Make a checklist from this note", "Quiz me on this note"];
  const a: string[] = [];
  const mathy = /[=^√Σ∫≤≥±]|\d\s*[-+*/×÷]\s*\d|\b(equation|formula|derivative|integral|series|limit|matrix|probability)\b/i.test(t);
  const code = /[{};]\s*$|=>|\b(function|return|class|def|for\s*\(|while\s*\()\b/.test(t);
  if (code) a.push("Explain this code line by line", "What does this output?");
  if (mathy && !code) a.push("Show the steps", "Try it with numbers", "Explain each symbol");
  if (/\b(is|are|means|refers to|defined as|called)\b/i.test(t) && t.length < 240) a.push("Make a flashcard", "Give a counterexample");
  if (/\b(first|then|next|finally|steps?|process|stages?|cycle|phases?|pathway)\b/i.test(t)) a.push("Turn into numbered steps", "Draw the process");
  if (/\b(1[5-9]\d{2}|20\d{2})\b|\b(century|war|era|revolution|dynasty|treaty)\b/i.test(t)) a.push("Put this on a timeline");
  if (/\b(vs\.?|versus|compared|unlike|whereas|differs?)\b/i.test(t)) a.push("Compare in a table");
  if (/\b(because|causes?|leads? to|results? in|so that|therefore)\b/i.test(t)) a.push("Why does this happen?");
  if (/\?\s*$/.test(t)) a.push("Answer this");
  if (t.length > 280) a.push("Summarize in one sentence");
  if (own) a.push("Summarize this", "Pull out the action items", "Remind me tomorrow", "Explain this simpler");
  else a.push("Explain this simpler", "Give me an example", "Quiz me on this");
  return [...new Set(a)].slice(0, 6);
}

/** Every marker reachable through links from this one (including itself), nearest first. */
function connectedMarkers(m: Marker, max = 15) {
  const seen = new Set([m.id]), out: Marker[] = [m], queue = [m];
  while (queue.length && out.length < max) {
    const cur = queue.shift()!;
    for (const id of cur.links || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const x = state.markers.get(id);
      if (!x || x.deleted || !note(x.noteId) || note(x.noteId)!.deleted) continue;
      out.push(x);
      queue.push(x);
      if (out.length >= max) break;
    }
  }
  return out;
}

/** Combine connected points into a new study-guide note. Each section is a marker linked back to its source point. */
async function buildStudyGuide(m: Marker) {
  const points = connectedMarkers(m);
  if (points.length < 2) return toast("Link this marker to at least one other point first.");
  const src = note(m.noteId);
  const title = `Study guide: ${(m.text || src?.title || "connected points").slice(0, 70)}`;
  const guide = await newNote(src?.courseId || "", title, "blank", "<p></p>");
  const sections: { mk: Marker; html: string }[] = [];
  for (const p of points) {
    const pn = note(p.noteId);
    const back = newMarker(guide.id, p.text || pn?.title || "A point", "link");
    back.links = [p.id];
    back.recallQ = p.recallQ || null;
    back.recallA = p.recallA || null;
    const answers = p.thread.filter(t => t.role !== "user" && (t.text || t.calc) && !t.text.startsWith("⚠") && !/^(Formatted|This marker will|Linked to)/.test(t.text)).slice(-2)
      .map(t => (t.calc ? `<p><code>${esc(t.calc)}</code> = <strong>${esc(t.result || "")}</strong></p>` : mdToHtml(t.text.replace(/^✎\s*/, ""))));
    const body = [
      p.recallQ ? `<p><strong>Q:</strong> ${esc(p.recallQ)}</p>${p.recallA ? `<p><strong>A:</strong> ${esc(p.recallA)}</p>` : ""}` : "",
      ...answers,
      p.draft?.trim() ? mdToHtml(p.draft) : "",
      `<p><em>From ${esc(pn?.title || "a note")} · ${esc(courseName(pn?.courseId))}</em></p>`
    ].join("");
    sections.push({ mk: back, html: `<h3><span data-marker="${back.id}">${esc((p.text || pn?.title || "A point").slice(0, 160))}</span><span data-pin="${back.id}"></span></h3>${body}` });
  }
  let intro = `<p>${points.length} connected points from ${[...new Set(points.map(p => note(p.noteId)?.title))].map(t => esc(t || "")).join(", ")}. Each heading's marker links back to where the point came from.</p>`;
  if (aiOn) {
    try {
      const all = points.map(p => `- ${p.text || note(p.noteId)?.title}${p.recallA ? ` (${p.recallA})` : ""}`).join("\n");
      const r = await askMarker({ intent: "Write a short overview (under 120 words) of how these points connect, as the opening of a study guide.", passage: "", before: "", after: "", note: all, title, course: courseName(src?.courseId), thread: [] });
      if (r.markdown) intro = mdToHtml(r.markdown) + intro;
    } catch { /* the guide still works without the overview */ }
  }
  for (const sct of sections) { state.markers.set(sct.mk.id, sct.mk); await putMarker(sct.mk); }
  for (const p of points) {
    const back = sections.find(x => x.mk.links?.[0] === p.id)!.mk;
    const latest = state.markers.get(p.id)!;
    await putMarker({ ...latest, links: [...new Set([...(latest.links || []), back.id])] });
  }
  const html = `<h2>${esc(title)}</h2>${intro}${sections.map(x => x.html).join("")}`;
  await putNote({ ...guide, html, plain: htmlText(html) });
  closeBox();
  openNoteFn(guide.id);
  toast("Study guide created. Each section links back to its point.");
}

function suggestMarkers(m: Marker) {
  const words = new Set((m.text + " " + (m.draft || "")).toLowerCase().match(/[a-z]{5,}/g) || []);
  if (!words.size) return [];
  return liveMarkers().filter(x => x.id !== m.id && x.text && !(m.links || []).includes(x.id))
    .map(x => ({ x, s: (x.text.toLowerCase().match(/[a-z]{5,}/g) || []).filter(w => words.has(w)).length }))
    .filter(r => r.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).map(r => r.x);
}
function relatedNotesHTML(m: Marker) {
  const words = (m.text || note(m.noteId)?.title || "").toLowerCase().match(/[a-z0-9]{5,}/g) || [];
  const hits = liveNotes().filter(n => n.id !== m.noteId).map(n => {
    const hay = (n.title + " " + n.plain).toLowerCase();
    return { n, s: words.filter(w => hay.includes(w)).length };
  }).filter(h => h.s > 0).sort((a, b) => b.s - a.s).slice(0, 4);
  if (!hits.length) return "";
  return `<div class="wslabel">Notes that mention this</div><div class="links">${hits.map(h => `<div class="lrow"><button class="lopen" data-note="${h.n.id}"><b>${esc(h.n.title)}</b><small>${esc(courseName(h.n.courseId))} · opened ${agoLong(h.n.openedAt)}</small></button><button class="lx plus" data-linknote="${h.n.id}" title="Link this note" aria-label="Link this note">+</button></div>`).join("")}</div>`;
}

/* ---------- tab behavior ---------- */
/* Draft autosave: keeps the latest text and writes it shortly after typing stops (or right away on flush). */
/* Delayed saves remember which marker they belong to, so switching markers or closing the card can't misapply them. */
let pendingDraft: { id: string; v: string } | null = null;
let pendingQA: { id: string; q: string; a: string } | null = null;
const commitPending = debounce(() => {
  const d = pendingDraft, qa = pendingQA;
  pendingDraft = null;
  pendingQA = null;
  if (d && state.markers.get(d.id)?.draft !== d.v) updateMarker(d.id, { draft: d.v }, false);
  if (qa) updateMarker(qa.id, { recallQ: qa.q || null, recallA: qa.a || null, passageEditedAt: null }, false);
}, 500);
const saveDraft = Object.assign((v: string) => { if (current) { pendingDraft = { id: current.id, v }; commitPending(); } }, {
  flush: (v?: string) => { if (v !== undefined && current) pendingDraft = { id: current.id, v }; commitPending.flush(); }
});
const saveQA = (q: string, a: string) => { if (current) { pendingQA = { id: current.id, q, a }; commitPending(); } };
const TEMPLATES: Record<string, string> = {
  outline: "1. \n2. \n3. ",
  check: "- [ ] \n- [ ] \n- [ ] ",
  example: "**Example**\nGiven: \nSteps: \nAnswer: ",
  def: "**Term:** \n**Means:** \n**Not to confuse with:** "
};

/** Turns on writing by hand with a mouse or trackpad (a pencil always writes). */
const penOn = () => { const b = document.querySelector<HTMLButtonElement>("#penBtn"); if (b && b.getAttribute("aria-pressed") !== "true") b.click(); };

/** The tool arc: the tool in use turns to the middle; the others bend away along the curve as it's spun. */
function spinArc(was: number | null) {
  const nav = ws?.querySelector<HTMLElement>(".toolarc");
  if (!nav) return;
  const bend = () => {
    const dip = ws?.classList.contains("beside") ? 6 : 13; // the low, wide card has less height to bend into
    const mid = nav.scrollLeft + nav.clientWidth / 2, half = Math.max(1, nav.clientWidth / 2);
    nav.querySelectorAll<HTMLElement>("button").forEach(b => {
      const d = Math.max(-1.4, Math.min(1.4, (b.offsetLeft + b.offsetWidth / 2 - mid) / half));
      b.style.transform = `translateY(${(d * d * dip).toFixed(1)}px) rotate(${(d * 8).toFixed(1)}deg)`;
      b.style.opacity = String(1 - Math.min(.2, Math.abs(d) * .16)); // still readable at the ends; the edges fade by themselves
    });
  };
  nav.addEventListener("scroll", () => requestAnimationFrame(bend), { passive: true });
  const sel = nav.querySelector<HTMLElement>('[aria-selected="true"]');
  if (was !== null) nav.scrollLeft = was;
  bend();
  if (sel) nav.scrollTo({ left: sel.offsetLeft + sel.offsetWidth / 2 - nav.clientWidth / 2, behavior: was !== null && !still() ? "smooth" : "auto" });
  requestAnimationFrame(bend);
}

function bindTab() {
  if (!ws || !current) return;
  const m = current;
  if (tab === "journey") bindJourney(ws, m, (patch, rerender) => updateMarker(m.id, patch, rerender));
  if (tab === "format") {
    ws.querySelectorAll<HTMLButtonElement>("[data-fmt]").forEach(b => b.onclick = () => { applyFormat(m.id, b.dataset.fmt as Fmt); toast("Formatted."); });
    $("#fBar", ws)!.onclick = () => { const t = document.querySelector<HTMLButtonElement>("#toolsBtn"); if (t && t.getAttribute("aria-pressed") !== "true") t.click(); closeBox(); document.querySelector("#toolbar")?.scrollIntoView({ block: "nearest" }); };
    $("#fPen", ws)!.onclick = () => { closeBox(); penOn(); };
  }
  if (tab === "draw") {
    ws.querySelectorAll<HTMLButtonElement>("[data-draw]").forEach(b => b.onclick = () => { tab = "ask"; render(); void run(b.dataset.draw!); });
    $("#dPen", ws)!.onclick = () => { closeBox(); penOn(); };
  }
  if (tab === "focus") $("#foGo", ws)!.onclick = () => { closeBox(); openFocus(); };
  if (tab === "write") {
    const ta = $("#wDraft", ws) as HTMLTextAreaElement, mood = $("#wMood", ws)!, count = $("#wCount", ws)!;
    let lastWords = -1;
    // the box grows with what you write (up to about half the screen), and the line under it keeps you company
    // it also fills whatever room the card has, so pulling the card bigger gives you a bigger page
    const fit = () => {
      ta.style.height = "190px";
      const b = $("#wsBody", ws!), end = b?.lastElementChild as HTMLElement | null;
      const spare = b && end ? b.clientHeight - (end.offsetTop + end.offsetHeight + 20) : 0; // room left under everything at the smallest size
      const floor = 190 + Math.max(0, spare);
      ta.style.height = "auto";
      ta.style.height = Math.max(floor, Math.min(ta.scrollHeight + 2, Math.max(floor, Math.round(innerHeight * 0.46)))) + "px";
    };
    onCardSize(fit);
    const tell = () => {
      const w = words(ta.value);
      if (w === lastWords) return;
      const label = [...MOODS].reverse().find(([min]) => w >= min)![1];
      if (mood.textContent !== label) { mood.textContent = label; if (lastWords >= 0) kick(mood, "pop"); }
      count.textContent = w ? `${w} word${w === 1 ? "" : "s"}` : "";
      if (lastWords >= 0 && w > lastWords) kick(count, "bump");
      lastWords = w;
    };
    fit(); tell();
    ta.oninput = () => { saveDraft(ta.value); fit(); tell(); };
    ta.onkeydown = e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ($("#wInsert", ws!) as HTMLButtonElement).click(); } };
    if (!still()) {
      let pi = 0;
      promptTimer = window.setInterval(() => {
        if (!ta.isConnected) return clearInterval(promptTimer);
        if (ta.value) return;
        pi = (pi + 1) % PROMPTS.length; ta.placeholder = PROMPTS[pi]; kick(ta, "swap");
      }, 3600);
    }
    ws.querySelectorAll<HTMLButtonElement>("[data-tpl]").forEach(b => b.onclick = () => {
      const t = TEMPLATES[b.dataset.tpl!];
      ta.value = (ta.value.trim() ? ta.value.replace(/\s*$/, "\n\n") : "") + t;
      ta.focus();
      saveDraft(ta.value);
      fit(); tell(); kick(ta.parentElement, "drop");
    });
    $("#wKeep", ws)!.onclick = async () => {
      const v = ta.value.trim();
      if (!v) return toast("Write something first.");
      saveDraft.flush("");
      burst($("#wKeep", ws!));
      await update({ draft: "", thread: [...m.thread, msg("self", "✎ " + v)] });
      toast("Kept in this marker.");
    };
    $("#wInsert", ws)!.onclick = async () => {
      const v = ta.value.trim();
      if (!v) return toast("Write something first.");
      if (!insertOutput(m.id, v, { status: "accepted" })) return toast("Couldn't find this marker in the note.");
      saveDraft.flush("");
      burst($("#wInsert", ws!));
      await update({ draft: "", type: m.type === "question" ? "note" : m.type });
      toast("Added to your note.");
    };
    ws.querySelectorAll<HTMLButtonElement>("[data-jump]").forEach(b => b.onclick = () => scrollToOutput(b.dataset.jump!));
    ws.querySelectorAll<HTMLButtonElement>("[data-restore]").forEach(b => b.onclick = () => {
      const rev = current?.outputs?.[b.dataset.restore!]?.[Number(b.dataset.rev)];
      if (rev && restoreOutput(b.dataset.restore!, rev.html)) { toast("Restored that version."); scrollToOutput(b.dataset.restore!); }
    });
    $("#wNew", ws)!.onclick = async () => {
      const v = ta.value.trim();
      if (!v) return toast("Write something first.");
      const src = note(m.noteId);
      const title = v.split("\n")[0].replace(/^[#*\-\d.\s[\]]+/, "").slice(0, 80) || "From a marker";
      const html = (m.text ? `<blockquote><p>${esc(m.text)}</p></blockquote>` : "") + mdToHtml(v);
      const nn = await newNote(src?.courseId || "", title, "blank", html);
      saveDraft.flush("");
      await update({ draft: "", linkNoteId: nn.id, type: m.type === "question" ? "link" : m.type });
      closeBox();
      openNoteFn(nn.id);
      toast("New note created and linked to this point.");
    };
  }
  if (tab === "ask") {
    const form = $("#aForm", ws) as HTMLFormElement, ta = $("#mIn", ws) as HTMLTextAreaElement;
    ta.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
    ws.querySelectorAll<HTMLButtonElement>("[data-q]").forEach(b => b.onclick = () => run(b.dataset.q!));
    form.onsubmit = async e => {
      e.preventDefault();
      const q = ta.value.trim();
      if (!q) return;
      const self = $("#aSelf", ws!) as HTMLTextAreaElement | null;
      if (aiOn === false) {
        const local = await localIntent(q, course(note(m.noteId)?.courseId)?.examDate).catch(() => null);
        if (local && (await runLocal(local, q))) return;
        const ans = self?.value.trim() || "";
        await update({
          thread: [...m.thread, msg("user", q), ...(ans ? [msg("self", ans)] : [])],
          recallQ: ownQuestion(m) || q, recallA: (ownQuestion(m) && m.recallA) || ans || m.text
        });
        toast(ans ? "Question and answer saved. It's now your recall question." : "Question saved.");
        return;
      }
      run(q);
    };
  }
  if (tab === "expand") {
    ws.querySelectorAll<HTMLButtonElement>("[data-x]").forEach(b => b.onclick = () => expand(b.dataset.x!));
    ws.querySelectorAll<HTMLButtonElement>("[data-paper]").forEach(b => b.onclick = () => void expandToPage(b.dataset.paper as Paper));
    ws.querySelectorAll<HTMLButtonElement>("[data-page]").forEach(b => b.onclick = () => { closeBox(); openNoteFn(b.dataset.page!); });
  }
  if (tab === "calc") {
    const form = $("#cForm", ws) as HTMLFormElement, inp = $("#cIn", ws) as HTMLInputElement, out = $("#cOut", ws)!;
    form.onsubmit = async e => {
      e.preventDefault();
      const v = inp.value.trim().replace(/^=\s*/, "");
      if (!v) return;
      try {
        const result = await evaluate(v);
        lastCalc = `<code>${esc(v)}</code> = <b>${esc(result)}</b>`;
        out.innerHTML = lastCalc;
        kick(out, "pop");
        await update({ type: m.type === "question" || m.type === "note" ? "math" : m.type, thread: [...m.thread, msg("marker", "", { calc: v, result })] });
      } catch (err) {
        out.textContent = (err as Error).message.replace(/^Undefined symbol (\w+)/, "“$1” isn't a number or function the engine knows");
      }
    };
  }
  if (tab === "related") {
    $("#rGuide", ws)?.addEventListener("click", () => buildStudyGuide(m));
    const sel = $("#rSel", ws) as HTMLSelectElement;
    $("#rLink", ws)!.onclick = async () => {
      if (!sel.value) return toast("Choose a marker to link.");
      const other = state.markers.get(sel.value);
      if (!other) return;
      await putMarker({ ...other, links: [...new Set([...(other.links || []), m.id])] });
      await update({ links: [...new Set([...(m.links || []), other.id])], type: m.type === "question" ? "link" : m.type });
      toast("Linked. It shows on both points.");
    };
    ws.querySelectorAll<HTMLButtonElement>("[data-unlink]").forEach(b => b.onclick = async () => {
      const oid = b.dataset.unlink!, other = state.markers.get(oid);
      if (other) await putMarker({ ...other, links: (other.links || []).filter(x => x !== m.id) });
      await update({ links: (m.links || []).filter(x => x !== oid) });
    });
    ws.querySelector<HTMLButtonElement>("[data-unlinknote]")?.addEventListener("click", () => update({ linkNoteId: null }));
    ws.querySelectorAll<HTMLButtonElement>("[data-linknote]").forEach(b => b.onclick = () => update({ linkNoteId: b.dataset.linknote!, type: m.type === "question" ? "link" : m.type }));
    ws.querySelectorAll<HTMLButtonElement>(".lopen").forEach(b => b.onclick = () => {
      const target = b.dataset.m ? state.markers.get(b.dataset.m) : null;
      const nid = target ? target.noteId : b.dataset.note!;
      if (target && target.noteId === m.noteId) { openBox(target.id, null, "related"); document.querySelector(`.pin[data-pin="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }); return; }
      pendingOpen = target ? target.id : null;
      reopenTab = "related";
      closeBox();
      openNoteFn(nid);
    });
  }
  if (tab === "recall") {
    const on = $("#rcOn", ws) as HTMLInputElement, q = $("#rcQ", ws) as HTMLTextAreaElement, a = $("#rcA", ws) as HTMLTextAreaElement;
    on.onchange = () => update({ recallOff: !on.checked });
    // an empty question goes back to the one made from the note; one nobody touched is never saved as the student's
    q.oninput = a.oninput = () => { const v = q.value.trim(); saveQA(v, v ? a.value.trim() : ""); };
    q.onchange = async () => {
      if (q.value.trim() || !m.text) return;
      pendingQA = null;
      await updateMarker(m.id, { recallQ: null, recallA: null, passageEditedAt: null }, false);
      const made = recallText(state.markers.get(m.id) || m);
      if (!q.value.trim()) { q.value = made.q; a.value = made.a; }
    };
    ws.querySelectorAll<HTMLButtonElement>(".mastery button").forEach(b => b.onclick = () => { update({ mastery: Number(b.dataset.m) as Mastery }); });
    ws.querySelectorAll<HTMLButtonElement>("[data-in]").forEach(b => b.onclick = () => {
      const d = Number(b.dataset.in);
      const at = d === 0 ? Date.now() - 1000 : (() => { const x = new Date(Date.now() + d * DAY); x.setHours(8, 0, 0, 0); return x.getTime(); })();
      update({ due: at, recallOff: false });
    });
    $("#rcGen", ws)?.addEventListener("click", async () => {
      if (signedOut()) { wants = { id: m.id, job: { kind: "recall" } }; render(); showSign(); return; }
      const n = note(m.noteId), ctx = contextAround(m.id);
      try {
        const r = await askMarker({ action: "recall", passage: m.text, before: ctx.before, after: ctx.after, note: ctx.note, title: n?.title || "", course: courseName(n?.courseId), thread: m.thread });
        if (r.recall) await update({ recallQ: r.recall.q, recallA: r.recall.a, passageEditedAt: null });
      } catch (err) { toast((err as Error).message); }
    });
  }
}

/* ---------- actions ---------- */
const showSign = () => signEl?.scrollIntoView({ block: "start" });
async function addToNote(i: number) {
  if (!current) return;
  const t = current.thread[i];
  if (!t) return;
  const ok = insertOutput(current.id, t.text, { calcLine: t.calc ? `${t.calc} = ${t.result}` : null, status: t.role === "self" ? "accepted" : "pending" });
  if (!ok) return toast("Couldn't find this marker in the note.");
  await update({ thread: current.thread.map((x, j) => (j === i ? { ...x, inserted: true } : x)) });
}

const PAPERS: [Paper, string][] = [["ruled", "Lined"], ["blank", "Blank"], ["graph", "Graph"], ["dotted", "Dotted"]];
/** Expand → a new page on the chosen paper, attached to this marker (it lists the page; the page links back). With AI,
    the page is written in full from the passage and the note around it; without, it starts from the passage. */
async function expandToPage(paper: Paper, ai = true) {
  if (!current || busy) return;
  if (ai && aiOn && signedOut()) { wants = { id: current.id, job: { kind: "page", paper } }; render(); showSign(); return; }
  const m = current, src = note(m.noteId);
  const topic = (m.text || m.draft || "").replace(/\s+/g, " ").trim();
  const short = topic.length > 70 ? topic.slice(0, 70).replace(/\s+\S*$/, "") + "…" : topic;
  let title = short || "New page", body = "";
  const quote = topic ? `<blockquote><p>${esc(topic.slice(0, 1500))}</p></blockquote>` : "";
  if (aiOn && ai) {
    busy = true; render();
    toast("Writing the page…", 15000);
    try {
      const ctx = contextAround(m.id);
      const res = await askMarker({ intent: "Expand this into a complete study page of its own: a clear explanation, the key ideas under short headings, a worked example, and common mistakes. Write it as notes, not a chat reply. Start with a short title line as a # heading.", passage: m.text, before: ctx.before, after: ctx.after, note: ctx.note, title: src?.title || "", course: courseName(src?.courseId), thread: m.thread });
      let md = res.markdown || "";
      const h = md.match(/^#\s+(.+)\n?/);
      if (h) { title = h[1].replace(/[*_`]/g, "").trim().slice(0, 120) || title; md = md.slice(h[0].length); }
      body = mdToNoteHtml(md);
      if (res.calc) { try { body += `<p><strong>${esc(res.calc)} = ${esc(await evaluate(res.calc))}</strong></p>`; } catch { /* leave the calculation out */ } }
      if (res.mermaid) body += `<div data-diagram="" data-code="${esc(res.mermaid)}"></div>`;
    } catch (e) {
      toast(`Couldn't write the page (${(e as Error).message}). It starts from the passage instead.`, 6000);
    } finally { busy = false; }
  }
  if (!body) body = "<p></p>"; // the page suggests what to write (faded, not real text) until you start
  const page = await newNote(src?.courseId || "", title, "blank", quote + body, null, { paper, from: { marker: m.id, note: m.noteId } });
  const latest = state.markers.get(m.id) || m;
  await putMarker({ ...latest, pages: [...(latest.pages || []), page.id], thread: [...latest.thread, msg("marker", `Expanded into a new ${paper} page: **${title}**`, { inserted: true })] });
  closeBox();
  openNoteFn(page.id);
  toast(`New ${paper} page, attached to this marker. "Back to the marker" at the top takes you back.`, 6000);
}

async function expand(kind: string) {
  if (!current) return;
  const m = current;
  if (kind === "collect" || !aiOn) {
    let md = "";
    const short = m.text.length > 80 ? m.text.slice(0, 80) + "…" : m.text;
    if (kind === "study") md = `### ${short || "Study note"}\n**Source:** ${m.text || "—"}\n\n**In my words:** \n\n**Example:** `;
    else if (kind === "outline") md = `### Outline${short ? `: ${short}` : ""}\n1. \n2. \n3. `;
    else {
      const parts = m.thread.filter(t => (t.role !== "user" && (t.text || t.calc)) && !t.text.startsWith("⚠")).map(t => t.calc ? `- ${t.calc} = **${t.result}**` : `- ${t.text.replace(/^✎\s*/, "").replace(/\n+/g, " ")}`);
      if (m.draft?.trim()) parts.push(`- ${m.draft.trim().replace(/\n+/g, " ")}`);
      if (!parts.length) return toast("This marker has no saved work yet. Write, ask or calculate first.");
      md = `### What I worked out${short ? ` about “${short}”` : ""}\n${parts.join("\n")}`;
    }
    if (insertOutput(m.id, md, { status: "accepted" })) toast("Added to your note. Fill it in there.");
    return;
  }
  const prompts: Record<string, string> = {
    study: "Write a short study note on this: a plain explanation, then one worked example.",
    outline: "Outline the next section of my notes that builds on this point.",
    diagram: "Draw a diagram of how this works."
  };
  tab = "ask";
  render();
  run(prompts[kind]);
}

async function runLocal(a: LocalAction, said: string, id = current?.id): Promise<boolean> {
  const m = id ? state.markers.get(id) : null;
  if (!m) return false;
  const update = (patch: Partial<Marker>) => updateMarker(m.id, patch);
  const user = msg("user", said);
  if (a.do === "ask-exam") { askExamDate(m.id, said); return true; }
  if (a.do === "format") {
    const multi = /[.;!?]\s+\S/.test(m.text) || m.text.includes(",");
    if (["list", "numbered", "checklist"].includes(a.fmt) && multi && aiOn) return false;
    applyFormat(m.id, a.fmt);
    await update({ thread: [...m.thread, user, msg("marker", `Formatted as ${a.fmt === "subheading" ? "a subheading" : a.fmt === "heading" ? "a heading" : a.fmt}.`, { inserted: true })] });
    return true;
  }
  if (a.do === "calc") {
    const result = await evaluate(a.expr);
    await update({ type: m.type === "note" || m.type === "question" ? "math" : m.type, thread: [...m.thread, user, msg("marker", "", { calc: a.expr, result })] });
    return true;
  }
  if (a.do === "remind") {
    await update({ type: "reminder", remindAt: a.at, due: a.at, recallOff: false, thread: [...m.thread, user, msg("marker", `This marker will come back in your recall ${a.label}.`, { inserted: true })] });
    return true;
  }
  if (a.do === "link") {
    const q = a.query.toLowerCase();
    const t = liveNotes().filter(n => n.id !== m.noteId).sort((x, y) => Number(y.title.toLowerCase().includes(q)) - Number(x.title.toLowerCase().includes(q)) || (y.plain.toLowerCase().includes(q) ? 1 : 0) - (x.plain.toLowerCase().includes(q) ? 1 : 0))[0];
    if (!t || !(t.title + t.plain).toLowerCase().includes(q)) { await update({ thread: [...m.thread, user, msg("marker", `No note matches "${a.query}".`, { inserted: true })] }); return true; }
    await update({ type: "link", linkNoteId: t.id, thread: [...m.thread, user, msg("marker", `Linked to **${t.title}** (${courseName(t.courseId)}).`, { inserted: true })] });
    return true;
  }
  tab = "related";
  await update({ thread: [...m.thread] });
  return true;
}

/** "Remind me before the exam" with no exam date yet: ask for it once, store it on the course, then set the reminder. */
function askExamDate(id: string, said: string) {
  const body = ws && current?.id === id ? $("#wsBody", ws) : null;
  const m = state.markers.get(id), c = course(note(m?.noteId)?.courseId);
  if (!body || !m) { toast("Add the exam date for this course in Settings, then try again."); return; }
  body.insertAdjacentHTML("afterbegin", `<form class="examask" id="examAsk"><label>When is the ${esc(c?.name || "")} exam?<input type="date" id="examIn" required min="${new Date().toISOString().slice(0, 10)}"></label><button class="btn1">Set reminder</button></form>`);
  const f = $("#examAsk", body) as HTMLFormElement;
  ($("#examIn", f) as HTMLInputElement).focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const v = ($("#examIn", f) as HTMLInputElement).value;
    if (!/^\d{4}-\d\d-\d\d$/.test(v)) return;
    if (c) await putCourse({ ...c, examDate: v });
    const next = await localIntent(said, v);
    if (next && next.do === "remind") await runLocal(next, said, id);
  };
}

async function run(said: string) {
  if (!current || busy) return;
  const id = current.id; // the marker this was typed into, even if another is opened while we wait
  try {
    const n0 = note(current.noteId);
    const local = await localIntent(said, course(n0?.courseId)?.examDate);
    if (local && (await runLocal(local, said, id))) return;
  } catch (e) { toast((e as Error).message); return; }
  const start = state.markers.get(id);
  if (!start) return;
  if (aiOn === false) {
    await updateMarker(id, { thread: [...start.thread, msg("user", said)] });
    toast("Saved as a question. Connect the AI to get answers.");
    return;
  }
  const n = note(start.noteId), ctx = contextAround(id);
  // asked before signing in: it's already in the marker, waiting
  const waiting = unanswered(start), q = waiting?.text === said ? waiting : msg("user", said);
  const withUser: Marker = q === waiting ? start : { ...start, thread: [...start.thread, q] };
  await putMarker(withUser);
  if (current?.id === id) current = withUser;
  if (signedOut()) {
    notNow.delete(id + q.at);
    repaintAll();
    if (current?.id === id) { tab = "ask"; render(); showSign(); }
    return;
  }
  busy = true;
  render();
  let reply: ThreadMsg;
  let patch: Partial<Marker> = {};
  try {
    const res = await askMarker({ intent: said, passage: withUser.text, before: ctx.before, after: ctx.after, note: ctx.note, title: n?.title || "", course: courseName(n?.courseId), thread: withUser.thread.slice(0, withUser.thread.indexOf(q)) });
    let result: string | null = null;
    if (res.calc) { try { result = await evaluate(res.calc); } catch { result = null; } }
    reply = msg("marker", res.markdown, { sources: res.sources || [], sourcePassage: withUser.text.slice(0,1500), calc: res.calc && result ? res.calc : null, result });
    if (res.kind === "insert") reply.inserted = insertOutput(id, res.markdown, { mermaid: res.mermaid, calcLine: res.calc && result ? `${res.calc} = ${result}` : null });
    if (res.recall?.q) patch = { recallQ: res.recall.q, recallA: res.recall.a || null };
    if (withUser.type !== "link" && withUser.type !== "reminder") patch.type = res.type;
  } catch (e) {
    reply = msg("marker", `⚠︎ ${(e as Error).message}`, { inserted: true });
  }
  busy = false;
  const base = state.markers.get(id) || withUser;
  if (ownQuestion(base)) { delete patch.recallQ; delete patch.recallA; } // a question already there may be the student's own, so it stays
  const saved: Marker = { ...base, ...patch, thread: [...base.thread, reply] };
  await putMarker(saved);
  repaintAll();
  if (current && current.id === id) { current = saved; render(); const th = ws?.querySelector(".wsthread"); if (th) th.scrollTop = th.scrollHeight; }
}

/* A click outside closes the card; so does a clean tap by a finger or the pencil. A resting hand, a scroll and writing
   beside the card don't (src/editor/palm.ts). */
onAway(t => {
  if (!ws || moved) return null; // a card the student has dragged into place stays until closed
  if (ws.contains(t) || t.closest(".pin, .mk, .rail, .mout, .floatbtn, .penbar, .notetools, .pencillog, #tour")) return null; // the tour's card talks about the marker; tapping it isn't leaving
  const card = ws;
  return () => { if (ws !== card || moved) return false; closeBox(); return true; };
});
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || !ws || document.querySelector(".compareveil")) return;
  const menu = ws.querySelector<HTMLElement>("#mMenu");
  e.stopPropagation();
  if (menu && !menu.hidden) { menu.hidden = true; return; }
  closeBox();
}, true);
