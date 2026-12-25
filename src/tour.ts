import { ensureStarterCourse, isStarter, liveCourses, liveMarkers, newNote, putNote } from "./store";
import { getRole } from "./role";
import { PILOT } from "./pilot";
import { $, esc, reducedMotion, toast } from "./util";

/* The marker tour: a one-minute walk through the thing LiveBoard is built on. It makes a short practice note, then
   asks you to do each step yourself (select a sentence, place a marker, tell it what you want), shows where the marker
   lives (behind a dot), and ends at Recall, where that marker comes back tomorrow morning. Nothing in it needs AI or an
   account, so it works for everyone on the first run.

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
const next = () => ({ id: "tourNext", label: "Next", primary: true, run: () => go(at + 1) });
/** The home screen scrolled back to the dial (the learning map stop scrolls down below it). */
const topOfHome = () => { const sc = document.querySelector("#dial")?.closest<HTMLElement>(".stage, #stage, main") || document.scrollingElement; sc?.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }); };

let wrap: HTMLElement | null = null, raf = 0, at = 0, steps: Step[] = [];
let noteId = "", running = false, later: (() => void) | undefined;

const visible = (el: Element | null) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
const practiceMarker = () => liveMarkers().find(m => m.noteId === noteId && !m.deleted);
const firstPara = () => document.querySelector("#editor .ProseMirror p");

async function practiceNote(): Promise<string> {
  await ensureStarterCourse();
  const student = getRole() === "student";
  const [title, a, b] = student
    ? ["Try it: osmosis", "Osmosis moves water across a membrane toward the side with more dissolved solute.", "It needs no energy from the cell, so it is a kind of passive transport."]
    : ["Try it: compound interest", "Compound interest earns interest on the interest already added, so savings grow faster every year.", "The more often it compounds, the faster the balance grows."];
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
/** The practice marker's card, opened again if something closed it (a reminder closes the card once it's set). */
const reopen = () => { if (!document.querySelector(".mws")) openPractice()?.click(); };
const openPractice = () => { const m = practiceMarker(); return m ? document.querySelector(`#editor [data-pin="${m.id}"]`) as HTMLElement | null : null; };

/* The tour is about markers: making one, everything it can do, how it comes back in recall and on the map. The rest
   of the app gets a stop or two at the end. */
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
      lost: () => (document.querySelector(".mws") ? null : practiceMarker() ? step("saved") : step("select")) },
    { key: "saved", before: reopen, target: () => document.querySelector(".mws"), title: "Saved with your note", body: "The marker keeps every question, answer and calculation, so the page itself stays clean.",
      actions: [next()], lost: () => (document.querySelector(".mws") ? null : step("dot")) },
    { key: "arc", before: reopen, target: () => document.querySelector(".mws .toolarc"), title: "Every tool is in the marker", body: "Spin this arc: <b>Write</b>, <b>New page</b>, <b>Calculate</b>, <b>Draw</b>, <b>Format</b>, <b>Quiz me</b>, <b>Link</b>, <b>Focus</b>. Whatever you want to do with these words starts here.",
      actions: [{ id: "tourArc", label: "Spin to Draw", run: () => document.querySelector<HTMLElement>('.mws .toolarc [data-tab="draw"]')?.click() }, next()],
      lost: () => (document.querySelector(".mws") ? null : step("dot")) },
    { key: "know", before: reopen, target: () => document.querySelector(".mws #mMast"), title: "How well you know it", body: "Every marker is <b>Unsure</b>, <b>Getting it</b> or <b>Mastered</b>. Recall moves it along as you get it right, or set it yourself. A mastered marker can be closed out.",
      actions: [{ id: "tourNext", label: "Next", primary: true, run: () => { (document.querySelector("#mClose") as HTMLElement | null)?.click(); go(step("dot")); } }],
      lost: () => (document.querySelector(".mws") ? null : step("dot")) },
    { key: "dot", target: openPractice, title: "Your marker is on the page",
      body: "Your sentence keeps a soft highlight and a small badge. Tap either one to open the marker again. The badge fills in as you learn the point.", actions: [next()] },
    { key: "control", target: () => document.querySelector(".marker1"), title: "One button for the page", body: "<b>Marker</b> drops a marker anywhere you tap, even on an empty spot. Its menu holds the rest of the page: the Format bar, writing by hand, and Focus.", actions: [next()] },
    { key: "home", target: () => document.querySelector("#backBtn"), title: "Back to the dial", body: "Tap <b>Return to dial</b>. Your notes live around it, newest at the top.",
      actions: [{ id: "tourHome", label: "Take me there", run: () => h.goHome() }],
      done: () => !!document.querySelector("#dial") },
    { key: "rail", target: () => document.querySelector(".mrail"), title: "Your markers lead", body: "Under the greeting: the markers you're still unsure of, one tap back into each, and the map of everything you've marked.",
      before: () => topOfHome(), skip: () => !visible(document.querySelector(".mrail")), actions: [next()] },
    { key: "pin", target: () => document.querySelector("#mPin .mpstem"), title: "Your latest marker, pinned", body: "The marker you made last stands out of the dial like a pin, with its words on the flag. Tap it any time to jump straight back to it.",
      before: () => topOfHome(), skip: () => !document.querySelector("#mPin"), actions: [next()] },
    { key: "recall", target: () => document.querySelector("#recallSlip"), title: "Every morning: Recall", body: "Recall, on the left edge, quizzes you on what you marked. Use a reminder to bring a marker back tomorrow. Answering keeps your streak going and moves markers toward mastered.",
      actions: [next()] },
    { key: "map", target: () => document.querySelector("#follow"), title: "Your learning map", body: "Scroll down from the dial: your latest markers, and a small sky where every marker is a star and every note a constellation. A star fills in as you learn its point. <b>Open your map</b> shows all of it.",
      before: () => document.querySelector("#follow")?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" }),
      skip: () => !document.querySelector("#follow"), actions: [next()] },
    { key: "dial", target: () => document.querySelector("#dial"), title: "The dial is time", body: "Notes sit around the dial by when you last opened them. Spin it to go back in time; older weeks fold into coloured folders. Use the wheel on the right to browse by subject.",
      before: () => topOfHome(), actions: [next()] },
    { key: "plan", target: () => document.querySelector("#calBtn"), skip: () => !visible(document.querySelector("#calBtn")),
      title: "Plan your next session", body: getRole() === "student" ? "Put an exam on the calendar. Its countdown opens a Cram session built from your course notes and markers." : "Pick a day to start a dated note, or set a repeating study block for a project.", actions: [next()] },
    { key: "crew", target: () => document.querySelector("#frBtn"), skip: () => !visible(document.querySelector("#frBtn")),
      title: "Study together", body: "Set a weekly page goal in Crew. Track progress with friends, send kudos and try a practice challenge with Pro.", actions: [next()] },
    { key: "settings", target: () => document.querySelector("#settingsBtn"), title: "Settings", body: `Sign in to keep your notes on every device, change the look, and replay this tour from <b>Help</b>.`,
      actions: [PILOT ? next() : { id: "tourFinish", label: "Got it", primary: true, run: () => finish(true) }] },
    // the test build ends on the Feedback button
    ...(PILOT ? [{ key: "feedback", target: () => document.querySelector("#feedbackBtn"), title: "Tell us what you think", body: "Use LiveBoard for a few days, then tap <b>Feedback</b> up here. It takes about two minutes, and honest beats nice.",
      actions: [{ id: "tourFinish", label: "Got it", primary: true, run: () => finish(true) }] }] : [])
  ];
}

export function startTour(h: H) {
  if (running) return;
  stop();
  running = true; noteId = ""; steps = build(h); later = h.later;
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
      <button class="tourskip" id="tourSkip">${i === 0 ? "Not now" : "Skip tour"}</button></div>
    <h3 id="tourTitle">${s.title}</h3><p>${s.body}</p>
    ${s.actions?.length ? `<div class="touracts">${s.actions.map(a => `<button class="btn ${a.primary ? "primary" : ""}" id="${a.id}">${esc(a.label)}</button>`).join("")}</div>` : ""}`;
  ($("#tourSkip", card) as HTMLElement).onclick = () => finish(false);
  s.actions?.forEach(a => { const b = $(`#${a.id}`, card) as HTMLButtonElement | null; if (b) b.onclick = () => a.run(); });
  if (!reducedMotion()) card.animate([{ opacity: 0, transform: "translateY(10px) scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1.2)" });
  if (i === 0 || window.innerWidth > 640) setTimeout(() => (card.querySelector(".btn.primary, .btn") as HTMLElement | null)?.focus({ preventScroll: true }), 40);
}

function check() {
  const s = steps[at];
  if (!s) return;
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
  hole.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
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

function finish(completed: boolean) {
  markDone();
  const w = wrap;
  cancelAnimationFrame(raf); wrap = null; running = false;
  if (w) {
    if (reducedMotion()) w.remove();
    else w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" }).finished.then(() => w.remove(), () => w.remove());
  }
  toast(completed ? "You're set. Try a marker on your own lecture next." : "You can take the tour any time from Settings → Help.", 4200);
}
