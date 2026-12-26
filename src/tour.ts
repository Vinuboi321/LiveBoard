import { ensureStarterCourse, isStarter, liveCourses, liveMarkers, newNote, putNote } from "./store";
import { getRole } from "./role";
import { $, esc, reducedMotion, toast } from "./util";
import { PRACTICE } from "./home/fresh";

/* The marker tour: a one-minute walk through the thing LiveBoard is built on. It makes a short practice note, then
   asks you to do each step yourself (select a sentence, place a marker, ask for it back tomorrow), and ends on the dial
   at the two buttons for making a note of your own. Nothing in it needs AI or an account, so it works for everyone on
   the first run.

   A spotlight follows whatever the current step is about, and a card says what to do. Nothing is blocked: you can
   tap anything, and every step that needs an action from you also offers to do it for you. It runs once, after the
   welcome, and again from Settings → Help. */

const DONE = "lb-toured";
export const tourDone = () => { try { return localStorage.getItem(DONE) === "1"; } catch { return true; } };
const markDone = () => { try { localStorage.setItem(DONE, "1"); } catch { /* it just may show again */ } };

/** `later`: the student went to a note of their own instead of starting, so ask again when they're back on the dial. */
type H = { openNote: (id: string) => void; goHome: () => void; later?: () => void };
type Step = {
  key: string;
  target?: () => Element | null;
  title: string;
  body: string;
  actions?: { id: string; label: string; primary?: boolean; run: () => void }[];
  done?: () => boolean; // moves on by itself once this is true
  lost?: () => number | null; // if the step can't continue (e.g. the selection was dropped), the step to go back to
  skip?: () => boolean; // not on this screen (a phone, a role without it): the tour goes straight past
  before?: () => void; // bring the step's part of the screen into view
};
/** The home screen scrolled back to the dial (the learning map stop scrolls down below it). */
const topOfHome = () => { const sc = document.querySelector("#dial")?.closest<HTMLElement>(".stage, #stage, main") || document.scrollingElement; sc?.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }); };

let wrap: HTMLElement | null = null, raf = 0, at = 0, steps: Step[] = [];
let noteId = "", running = false, later: (() => void) | undefined, home: (() => void) | undefined;

const visible = (el: Element | null) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
const practiceMarker = () => liveMarkers().find(m => m.noteId === noteId && !m.deleted);
const firstPara = () => document.querySelector("#editor .ProseMirror p");

async function practiceNote(): Promise<string> {
  await ensureStarterCourse();
  const student = getRole() === "student";
  const [title, a, b] = PRACTICE[student ? "student" : "individual"];
  const html = `<p>${esc(a)}</p><p>${esc(b)}</p>`;
  const n = await newNote((liveCourses().find(isStarter) || liveCourses()[0]).id, title, "blank", html);
  await putNote({ ...n, html, plain: `${a} ${b}` });
  return n.id;
}

function selectFirstSentence() {
  const p = firstPara(), t = p?.firstChild;
  if (!p || !t || !t.textContent) return;
  const end = Math.max(1, t.textContent.indexOf(".") > 0 ? t.textContent.indexOf(".") : t.textContent.length);
  const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, end);
  (document.querySelector("#editor .ProseMirror") as HTMLElement | null)?.focus();
  const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
  document.dispatchEvent(new Event("selectionchange"));
}

/** The step with this key (steps move around as the tour changes; keys don't). */
const step = (key: string) => Math.max(0, steps.findIndex(s => s.key === key));
const openPractice = () => { const m = practiceMarker(); return m ? document.querySelector(`#editor [data-pin="${m.id}"]`) as HTMLElement | null : null; };

/* Only what it takes to place a first marker and use it. Everything else in LiveBoard explains itself where it is, and
   shows up on the home screen once there's something in it (src/home/fresh.ts). */
function build(h: H): Step[] {
  return [
    { key: "intro", title: "Markers, in two minutes", body: "Mark a sentence you want to remember. Attach a question or calculation, then bring it back for practice tomorrow. Try it on a sample page.",
      actions: [{ id: "tourGo", label: "Start", primary: true, run: async () => { noteId = await practiceNote(); h.openNote(noteId); go(step("select")); } }] },
    { key: "select", target: firstPara, title: "Select a sentence", body: "Drag across the first sentence. On a phone or iPad, press and hold a word, then drag.",
      actions: [{ id: "tourSelect", label: "Select it for me", run: selectFirstSentence }],
      done: () => visible(document.querySelector(".floatbtn.place")) },
    { key: "place", target: () => document.querySelector(".floatbtn.place"), title: "Place a marker", body: "Tap <b>Place marker</b>.",
      done: () => !!document.querySelector(".mws") && !!practiceMarker(),
      lost: () => (visible(document.querySelector(".floatbtn.place")) || document.querySelector(".mws") ? null : step("select")) },
    { key: "tell", target: () => document.querySelector(".mws"), title: "Tell it what you want", body: "Type what you want in plain words: explain it, give an example, calculate, make it a list. Try asking it to bring this back tomorrow.",
      actions: [{ id: "tourRemind", label: "Remind me tomorrow", primary: true, run: () => {
        const ta = document.querySelector<HTMLTextAreaElement>("#mIn"), form = document.querySelector<HTMLFormElement>("#aForm");
        if (!ta || !form) return;
        ta.value = "remind me tomorrow"; ta.dispatchEvent(new Event("input", { bubbles: true })); form.requestSubmit();
      } }],
      done: () => { const m = practiceMarker(); return !!m && (m.type === "reminder" || m.thread.length > 0); },
      lost: () => (document.querySelector(".mws") ? null : practiceMarker() ? step("dot") : step("select")) },
    { key: "dot", target: openPractice, title: "Your marker is on the page",
      body: "Tap the highlighted words any time to open it again. It comes back in <b>Recall</b> tomorrow, so you remember it.",
      actions: [{ id: "tourHome", label: "Next", primary: true, run: () => h.goHome() }],
      done: () => !!document.querySelector("#dial") },
    // the last stop is the way in: what they came to do, and nothing else to learn first
    { key: "make", target: () => document.querySelector("#hub"), title: "Now make your own", body: `Write a note, or bring in ${getRole() === "individual" ? "a file" : "a lecture"} you already have.`,
      before: () => topOfHome(), actions: [{ id: "tourFinish", label: "Got it", run: () => finish(true) }] }
  ];
}

export function startTour(h: H) {
  if (running) return;
  stop();
  running = true; noteId = ""; steps = build(h); later = h.later; home = h.goHome;
  wrap = document.createElement("div");
  wrap.className = "tour"; wrap.id = "tour";
  wrap.innerHTML = `<div class="tourhole" aria-hidden="true"></div><section class="tourcard" data-pop role="dialog" aria-live="polite" aria-labelledby="tourTitle"></section>`;
  document.body.appendChild(wrap);
  go(0);
  const frame = () => { if (!wrap) return; place(); check(); raf = requestAnimationFrame(frame); };
  raf = requestAnimationFrame(frame);
}

function go(i: number) {
  while (steps[i]?.skip?.() && i < steps.length - 1) i++; // not on this screen: on to the next stop
  at = i;
  const s = steps[i], card = wrap?.querySelector<HTMLElement>(".tourcard");
  if (!s || !card) return;
  s.before?.();
  card.innerHTML = `<div class="tourtop"><span class="tourdots" aria-label="Step ${i + 1} of ${steps.length}">${steps.map((_, k) => `<i class="${k < i ? "past" : k === i ? "now" : ""}"></i>`).join("")}</span>
      ${i === steps.length - 1 ? "" : `<button class="tourskip" id="tourSkip">${i === 0 ? "Not now" : "Skip tour"}</button>`}</div>
    <h3 id="tourTitle">${s.title}</h3><p>${s.body}</p>
    ${s.actions?.length ? `<div class="touracts">${s.actions.map(a => `<button class="btn ${a.primary ? "primary" : ""}" id="${a.id}">${esc(a.label)}</button>`).join("")}</div>` : ""}`;
  card.querySelector("#tourSkip")?.addEventListener("click", () => finish(false));
  s.actions?.forEach(a => { const b = $(`#${a.id}`, card) as HTMLButtonElement | null; if (b) b.onclick = () => a.run(); });
  if (!reducedMotion()) card.animate([{ opacity: 0, transform: "translateY(10px) scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1.2)" });
  if (i === 0 || window.innerWidth > 640) setTimeout(() => (card.querySelector(".btn.primary, .btn") as HTMLElement | null)?.focus({ preventScroll: true }), 40);
}

function check() {
  const s = steps[at];
  if (!s) return;
  if (s.key === "make" && location.hash) { finish(true, true); return; } // they're making it
  // opened a note of their own instead of starting: get out of the way of their writing
  if (s.key === "intro" && location.hash.startsWith("#note-")) { stop(); later?.(); return; }
  if (s.done?.()) { go(at + 1 < steps.length ? at + 1 : at); return; }
  const back = s.lost?.();
  if (back !== null && back !== undefined && back !== at) go(back);
}

/** Moves the spotlight and the card to the current step's target, every frame, so they follow scrolling and layout. */
function place() {
  if (!wrap) return;
  const hole = wrap.querySelector<HTMLElement>(".tourhole")!, card = wrap.querySelector<HTMLElement>(".tourcard")!;
  const el = steps[at]?.target?.();
  const W = innerWidth, H = innerHeight, phone = W <= 640;
  if (!el || !visible(el)) {
    hole.style.cssText = `left:${W / 2}px;top:${H / 2}px;width:0;height:0;opacity:.0`;
    wrap.classList.add("nohole");
    card.style.left = `${Math.max(12, (W - card.offsetWidth) / 2)}px`;
    card.style.top = `${Math.max(12, (H - card.offsetHeight) / 2)}px`;
    return;
  }
  wrap.classList.remove("nohole");
  const r = el.getBoundingClientRect(), pad = 8;
  const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad), w = Math.min(W - 8, r.width + pad * 2), h = Math.min(H - 8, r.height + pad * 2);
  hole.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px${el.id === "hub" ? ";border-radius:50%" : ""}`;
  const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
  let cx: number, cy: number;
  if (phone) {
    cx = 10;
    cy = r.top + r.height / 2 > H / 2 ? Math.max(10, Math.min(y - ch - gap, H * 0.12)) : H - ch - 14;
    if (cy < 10) cy = 10;
  } else {
    cx = Math.min(W - cw - 14, Math.max(14, r.left + r.width / 2 - cw / 2));
    cy = y + h + gap + ch < H - 10 ? y + h + gap : y - ch - gap;
    if (cy < 10) { cy = Math.min(H - ch - 14, Math.max(14, r.top + r.height / 2 - ch / 2)); cx = r.right + gap + cw < W - 10 ? r.right + gap : Math.max(14, r.left - cw - gap); }
  }
  card.style.left = `${cx}px`; card.style.top = `${cy}px`;
}

function stop() {
  cancelAnimationFrame(raf);
  wrap?.remove(); wrap = null; running = false;
}

/** Done or skipped, it ends on the dial, where the two buttons are. `quiet`: they've already pressed one. */
function finish(completed: boolean, quiet = false) {
  markDone();
  if (!quiet && noteId && location.hash.includes(noteId)) home?.();
  const w = wrap;
  cancelAnimationFrame(raf); wrap = null; running = false;
  if (w) {
    if (reducedMotion()) w.remove();
    else w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" }).finished.then(() => w.remove(), () => w.remove());
  }
  if (!quiet) toast(completed ? "The tour is in Settings, under Help, if you want it again." : "Now make your own. The tour is in Settings, under Help.", 4200);
}
