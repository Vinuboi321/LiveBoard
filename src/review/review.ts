import { isPro, onPro } from "../pro/plan";
import { course, courseColor, liveCourses, liveNotes } from "../store";
import { daysUntil, liveDeadlines, todayKey } from "../deadlines";
import { getRole } from "../role";
import { upcomingExams } from "../study";
import { saveExam, openCalendar } from "../home/calendar";
import { dueCount } from "../home/home";
import { openCram } from "../home/cram";
import { setPendingOpen } from "../editor/markerBox";
import { ic } from "../icons";
import { $, esc, oneMenu, toast } from "../util";
import { AI_PROMPT, parseExams, type FoundExam } from "./parse";

/* Review: one button in the header for everyone who studies, holding what to go over beyond the daily Recall slip.
     Exam cram          students and someone using LiveBoard for themselves: the next exam or goal, its countdown and
                        a one-tap Start. With no dates yet: add them, or paste them from your own AI (below).
     Review games       Pro: open the Pro screen on that tab. Without Pro they're locked tiles that open the paywall.
     Note review        the same.
     Lecture summary    the same.
     N due in Recall    a link to the slip on home, nothing more.
   For someone without Pro a small ✦ Pro button stays beside Review; once Pro is on it's gone. Teachers and parents get
   neither (styles.css hides both for their roles), and never cram.

   "Paste from your AI": a card with a prompt to copy into whatever AI the person already uses, a box for its answer,
   and what was read from it (src/review/parse.ts) to confirm in one tap. Saved as exams on the calendar. Nothing is
   sent anywhere and nothing is connected.

   Markup hooks (the look is in study.css):
     #rvBtn.rvbtn                 the header button (aria-expanded while the menu is open)
     .rvpop                       the menu, under the button; h5 its heading
     .rvcram > .rvhead            the Exam cram section and its title line
     .rvnext[style --c]           the next exam: .rvwhen (b: days), .rvname (small: course · readiness), .rvstart
     .rvlater > button[data-rv-pick]  later exams, each starting its own cram
     .rvbooks > button[data-rv-book]  notebooks to practice from, for an exam that isn't tied to one
     .rvadd                       "Add your exam dates": [data-rv=paste], [data-rv=cal]
     .rvtiles > .rvtile[.locked]  Review games / Note review / Lecture summary; .rvlock is the Pro badge on a locked tile
     .rvrecall                    the "N due in Recall" link
     .exback > .exsheet           the paste card: .exprompt (code + #exCopy), #exIn, .exfound > .exrow[.past], #exSave,
                                  .exskip (lines it couldn't read), .exfine */

export interface ReviewHandlers { openNote: (id: string) => void; refresh: () => void; startRecall: () => void }
let H: ReviewHandlers | null = null;
let pop: HTMLElement | null = null, off: (() => void) | null = null, pickFor: number | null = null;

const crams = () => { const r = getRole(); return r === "student" || r === "individual"; };

/** Wires the header: Review opens the menu; ✦ Pro (only without Pro) opens what Pro is. */
export function initReview(h: ReviewHandlers) {
  H = h;
  const btn = $("#rvBtn"), pro = $("#proBtn");
  if (btn) btn.onclick = () => toggleReview(btn);
  if (pro) pro.onclick = () => openProOn();
  const sync = () => { if (pro) pro.hidden = isPro(); if (pop) render(); };
  onPro(sync); sync();
  addEventListener("storage", e => { if (e.key === "lb-pro") sync(); }); // Pro turned on in another tab
  addEventListener("hashchange", closeReview);
}

function openProOn(tab?: "games" | "review" | "summary") {
  closeReview();
  void import("../pro/pro").then(m => m.openPro({ tab, openNote: H!.openNote, onClose: H!.refresh }));
}

/* ---------- what's coming up ---------- */
interface Up { title: string; date: string; days: number; courseId: string | null; color: string; pct: number | null; own: boolean }
/** Exams and goals still to come, soonest first: courses' own exam dates (a notebook's goal for someone on their own)
 *  and exams added to the calendar. */
export function upcoming(): Up[] {
  const student = getRole() === "student", today = todayKey(), out: Up[] = [];
  for (const x of upcomingExams()) out.push({ title: student ? `${x.name} exam` : x.goal || x.name, date: course(x.courseId)!.examDate!, days: x.days, courseId: x.courseId, color: x.color, pct: x.markers.length ? x.pct : null, own: true });
  for (const d of liveDeadlines()) {
    if (d.kind !== "exam" || d.done || d.date < today) continue;
    const c = d.courseId ? course(d.courseId) : undefined;
    out.push({ title: d.title, date: d.date, days: daysUntil(d.date), courseId: c && !c.deleted ? c.id : null, color: c ? courseColor(c.id) : "var(--g6)", pct: null, own: false });
  }
  const seen = new Set<string>();
  return out.filter(x => { const k = x.title.toLowerCase() + "@" + x.date; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.days - b.days);
}
const inDays = (d: number) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);
const books = () => liveCourses().filter(c => liveNotes().some(n => n.courseId === c.id));

function cram(x: Up, courseId = x.courseId) {
  if (!courseId) return;
  closeReview();
  // a course's own exam is "your exam"; anything else (a goal, a pasted exam) is called what it's called
  const own = x.own && getRole() === "student";
  openCram({ courseId, purpose: own ? "exam" : "goal", goalName: own ? undefined : x.title,
    openNote: (noteId, markerId) => { if (markerId) setPendingOpen(markerId); H?.openNote(noteId); }, onClose: () => H?.refresh() });
}

/* ---------- the menu ---------- */
function menuHTML() {
  const list = crams() ? upcoming() : [], next = list[0], pro = isPro(), due = dueCount(), bs = books();
  const solo = getRole() === "individual";
  const nextRow = (x: Up, i: number) => {
    const c = x.courseId ? course(x.courseId) : undefined;
    const sub = [c && c.name !== x.title && `${c.name} exam` !== x.title ? c.name : "", x.pct !== null ? `${x.pct}% ready` : ""].filter(Boolean).join(" · ");
    return `<div class="rvnext" style="--c:${x.color}"><span class="rvwhen"><b>${x.days === 0 ? "Today" : x.days}</b> ${x.days === 0 ? "" : x.days === 1 ? "day" : "days"}</span>
      <span class="rvname">${esc(x.title)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>
      <button class="rvstart" data-rv-pick="${i}" ${x.courseId || bs.length ? "" : "disabled"} aria-label="Start cramming for ${esc(x.title)}">Start</button></div>`;
  };
  const pick = pickFor !== null && list[pickFor] ? `<div class="rvbooks" role="group" aria-label="Practice from which ${solo ? "notebook" : "course"}?"><small>Practice for ${esc(list[pickFor].title)} from:</small>${bs.map(c => `<button data-rv-book="${c.id}" style="--c:${c.color}">${esc(c.name)}</button>`).join("")}</div>` : "";
  const cramHTML = !crams() ? "" : `<section class="rvcram"><div class="rvhead"><b>Exam cram</b></div>
    ${next ? nextRow(next, 0) + (list.length > 1 ? `<div class="rvlater">${list.slice(1, 3).map((x, i) => `<button data-rv-pick="${i + 1}" style="--c:${x.color}" ${x.courseId || bs.length ? "" : "disabled"}><span>${esc(x.title)}</span><small>${inDays(x.days)}</small></button>`).join("")}</div>` : "") + pick
        + (next.courseId || bs.length ? "" : `<p class="rvnote">Write some notes to practice from first.</p>`)
        + `<button class="linkbtn" data-rv="paste">Paste more dates from your AI</button>`
      : `<p class="rvnote">${solo ? "Add the date of what you're getting ready for" : "Add your exam dates"} to get a countdown and a cram that starts in one tap.</p>
        <div class="rvadd"><button class="btn primary" data-rv="paste">Paste from your AI</button><button class="btn" data-rv="cal">Add on the calendar</button></div>`}
  </section>`;
  const tile = (t: "games" | "review" | "summary", icon: string, name: string, sub: string) =>
    `<button class="rvtile${pro ? "" : " locked"}" data-rv="${t}"${pro ? "" : ` aria-label="${name}, comes with Pro"`}><span class="rvico" aria-hidden="true">${ic(icon)}</span><span class="rvt">${name}<small>${sub}</small></span>${pro ? "" : `<span class="rvlock" aria-hidden="true">${ic("sparkle")}Pro</span>`}</button>`;
  return `<h5>Review</h5>${cramHTML}
    <div class="rvtiles">${tile("games", "gamepad", "Review games", "Play with what you marked")}${tile("review", "review", "Note review", "A tutor's read of a note")}${tile("summary", "mic", "Lecture summary", "A lecture becomes marked notes")}</div>
    ${due ? `<button class="linkbtn rvrecall" data-rv="recall">${due} due in Recall</button>` : ""}`;
}
function render() {
  if (!pop) return;
  pop.innerHTML = menuHTML();
  const list = crams() ? upcoming() : [];
  pop.querySelectorAll<HTMLButtonElement>("[data-rv-pick]").forEach(b => b.onclick = () => {
    const i = Number(b.dataset.rvPick), x = list[i]; if (!x) return;
    if (x.courseId) return cram(x);
    pickFor = pickFor === i ? null : i; render(); // not tied to a notebook: ask which one, right here
    pop?.querySelector<HTMLElement>("[data-rv-book]")?.focus();
  });
  pop.querySelectorAll<HTMLButtonElement>("[data-rv-book]").forEach(b => b.onclick = () => { const x = list[pickFor ?? -1]; if (x) cram(x, b.dataset.rvBook!); });
  pop.querySelectorAll<HTMLButtonElement>("[data-rv]").forEach(b => b.onclick = () => {
    const what = b.dataset.rv;
    if (what === "games" || what === "review" || what === "summary") openProOn(what);
    else if (what === "paste") { closeReview(); openExamPaste(); }
    else if (what === "cal") { closeReview(); openCalendar(); }
    else if (what === "recall") { closeReview(); H?.startRecall(); }
  });
}
export function closeReview() {
  pop?.remove(); pop = null; off?.(); off = null; pickFor = null;
  $("#rvBtn")?.setAttribute("aria-expanded", "false");
}
export const reviewOpen = () => !!pop;
/** The menu, under its button. */
export function toggleReview(anchor: HTMLElement) {
  if (pop) { closeReview(); return; }
  oneMenu(closeReview);
  pop = document.createElement("div");
  pop.className = "rvpop"; pop.id = "rvPop"; pop.dataset.pop = "";
  pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Review");
  render();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.right = `${Math.max(8, Math.min(innerWidth - r.right - 40, innerWidth - pop.offsetWidth - 8))}px`;
  anchor.setAttribute("aria-expanded", "true");
  (pop.querySelector<HTMLElement>(".rvstart:not([disabled]), [data-rv]") )?.focus({ preventScroll: true });
  const away = (e: Event) => {
    if (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" : !pop?.contains(e.target as Node) && !anchor.contains(e.target as Node)) closeReview();
  };
  setTimeout(() => { addEventListener("pointerdown", away, true); addEventListener("keydown", away); });
  off = () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", away); };
}

/* ---------- Paste from your AI ---------- */
let found: FoundExam[] = [], skipped: string[] = [], chosen = new Set<number>();
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric" });

export function closeExamPaste() { document.querySelector(".exback")?.remove(); }
export function openExamPaste() {
  closeExamPaste();
  found = []; skipped = []; chosen = new Set();
  const back = document.createElement("div");
  back.className = "exback";
  back.innerHTML = `<section class="exsheet" role="dialog" aria-modal="true" aria-labelledby="exH">
    <header class="exhead"><h2 id="exH">Paste from your AI</h2><button class="iconbtn exclose" aria-label="Close">×</button></header>
    <p class="exnote">Ask the AI you already use for your exam dates. It may know your syllabus, timetable or school email.</p>
    <ol class="exsteps">
      <li><span>Copy this and ask it:</span><div class="exprompt"><code id="exPrompt">${esc(AI_PROMPT)}</code><button class="btn" id="exCopy">Copy</button></div></li>
      <li><label for="exIn">Paste its answer here:</label><textarea id="exIn" rows="6" placeholder="Biology final, May 14&#10;Chemistry midterm, January 12"></textarea></li>
    </ol>
    <div class="exfound" id="exFound" aria-live="polite"></div>
    <footer class="exfoot"><button class="btn primary" id="exSave" disabled>Add to calendar</button></footer>
    <p class="exfine">Read on this device. Nothing is sent anywhere.</p>
  </section>`;
  document.body.append(back);
  const sheet = back.querySelector<HTMLElement>(".exsheet")!, input = sheet.querySelector<HTMLTextAreaElement>("#exIn")!;
  const close = () => { removeEventListener("keydown", esc_, true); closeExamPaste(); };
  const esc_ = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  addEventListener("keydown", esc_, true);
  back.addEventListener("pointerdown", e => { if (e.target === back) close(); });
  sheet.querySelector<HTMLButtonElement>(".exclose")!.onclick = close;
  const copy = sheet.querySelector<HTMLButtonElement>("#exCopy")!;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(AI_PROMPT); copy.textContent = "Copied"; }
    catch { getSelection()?.selectAllChildren(sheet.querySelector("#exPrompt")!); copy.textContent = "Selected: copy it"; } // no clipboard: select it instead
    setTimeout(() => { if (copy.isConnected) copy.textContent = "Copy"; }, 2200);
  };
  input.oninput = () => {
    ({ found, skipped } = parseExams(input.value, liveCourses()));
    chosen = new Set(found.flatMap((x, i) => (x.past ? [] : [i])));
    drawFound(sheet);
  };
  sheet.querySelector<HTMLButtonElement>("#exSave")!.onclick = async () => {
    const picked = found.filter((_, i) => chosen.has(i));
    if (!picked.length) return;
    for (const x of picked) await saveExam(x.title, x.date, x.courseId);
    close();
    toast(`Added ${picked.length} exam${picked.length === 1 ? "" : "s"} to your calendar.`, 3600);
    H?.refresh();
  };
  input.focus();
}
function drawFound(sheet: HTMLElement) {
  const box = sheet.querySelector<HTMLElement>("#exFound")!, save = sheet.querySelector<HTMLButtonElement>("#exSave")!;
  box.innerHTML = !found.length ? (sheet.querySelector<HTMLTextAreaElement>("#exIn")!.value.trim() ? `<p class="exnote">No dates found yet. Each line needs a name and a date, like “Biology final, May 14”.</p>` : "")
    : `<h3>Found ${found.length}</h3>${found.map((x, i) => { const c = x.courseId ? course(x.courseId) : undefined; return `<label class="exrow${x.past ? " past" : ""}"${c ? ` style="--c:${c.color}"` : ""}><input type="checkbox" data-ex="${i}" ${chosen.has(i) ? "checked" : ""}><span class="ext">${esc(x.title)}<small>${[fmt(x.date), x.past ? "already passed" : c ? c.name : ""].filter(Boolean).map(esc).join(" · ")}</small></span></label>`; }).join("")}`
    + (skipped.length ? `<p class="exskip">Couldn't read: ${skipped.slice(0, 3).map(s => `“${esc(s.slice(0, 60))}”`).join(", ")}${skipped.length > 3 ? ` and ${skipped.length - 3} more` : ""}</p>` : "");
  const label = () => { const n = chosen.size; save.disabled = !n; save.textContent = n ? `Add ${n} exam${n === 1 ? "" : "s"} to calendar` : "Add to calendar"; };
  box.querySelectorAll<HTMLInputElement>("[data-ex]").forEach(c => c.onchange = () => { const i = Number(c.dataset.ex); if (c.checked) chosen.add(i); else chosen.delete(i); label(); });
  label();
}
