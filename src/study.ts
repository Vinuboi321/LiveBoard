import { course, liveCourses, liveMarkers, note, putMarker, putMeta, state, tallyDay } from "./store";
import { explainTopic, makeQuestion, matchIdeas, type MadeQ, type QContext } from "./questions";
import { logRecall } from "./sync";
import type { Marker, Note } from "./types";
import { inkState, sealSVG } from "./editor/markerInk";
import { DAY, dayKey, esc, htmlText } from "./util";
export { keyIdeas } from "./questions";

/* What LiveBoard knows about how well you know things. Shared by the dial (recall, fingerprints, exam readiness)
   and the note page (Test me), so a marker is graded the same way wherever you answer it. */

export const isDue = (m: Marker) => m.due <= Date.now();
export function recallable(m: Marker) {
  if (m.recallOff || m.closedAt) return false; // a closed-out marker is finished: it stays in the map, not in recall
  if (m.type === "link" && !m.text) return false;
  return !!(/[\p{L}\p{N}\p{Sm}]/u.test(m.text) || m.recallQ || m.thread.some(t => t.role === "marker" && t.text && !t.text.startsWith("⚠")));
}

/** Record one recall answer: move the marker's mastery, schedule its next review, and score the point. */
export async function gradeMarker(m0: Marker, good: boolean) {
  const m = state.markers.get(m0.id) || m0; // latest copy, in case it was edited since the question was shown
  const ivl = good ? Math.max(1, (m.ivl || 1) * 2.5) : 1;
  const mastery = (good ? Math.min(2, m.mastery + 1) : Math.max(0, m.mastery - 1)) as Marker["mastery"];
  await putMarker({ ...m, ivl, mastery, due: Date.now() + (good ? ivl * DAY : 10 * 60 * 1000), type: m.type === "reminder" ? "question" : m.type, remindAt: m.type === "reminder" ? null : m.remindAt });
  await putMeta({ points: state.meta.points + (good ? 10 : 3) });
  await tallyDay(good ? { got: 1 } : { again: 1 });
  logRecall(course(note(m.noteId)?.courseId)?.classId, m.id, good);
}

/* ---------- the question a marker is asked with ----------
   A question the student wrote, or got from the AI by asking, is stored on the marker (`recallQ`, `recallA`). Every other
   marker's is made here from its own words (src/questions.ts) each time it's needed and never stored, so old markers have
   real questions at once and an edited passage gets a new one. */

/** Stand-ins older versions saved as if they were questions. They count as no question at all. */
const STAND_INS = /^(?:What does this mean, in your own words\?|You drifted here during Focus\. What is this passage saying|What was unclear here, and how would you explain it now\?)/;
/** The question the student wrote or asked the AI for, or null when the device makes one. */
export const ownQuestion = (m: Marker) => { const q = m.recallQ?.trim(); return q && !STAND_INS.test(q) ? q : null; };
export interface Asked extends Pick<MadeQ, "q" | "a" | "full" | "mark"> { form: MadeQ["form"] | "own" }

const replyOf = (m: Marker) => [...m.thread].reverse().find(t => t.role === "marker" && t.text && !t.text.startsWith("⚠") && !/^(Formatted|This marker will|Linked to)/.test(t.text))?.text.replace(/[#*_`>-]/g, "").slice(0, 400);
const made = new Map<string, { key: string; doc: unknown; out: Asked }>();
/** The question and answer a marker is quizzed with, and the student's own words the answer sits in. */
export function recallText(m: Marker): Asked {
  const n = note(m.noteId), key = JSON.stringify([m.text, m.recallQ, m.recallA, n?.title, m.thread.length, n?.updatedAt]);
  const was = made.get(m.id);
  if (was && was.key === key && was.doc === n?.doc) return was.out;
  const out = askedOf(m, n);
  if (made.size > 3000) made.clear();
  made.set(m.id, { key, doc: n?.doc, out });
  return out;
}
function askedOf(m: Marker, n: Note | undefined): Asked {
  const q = ownQuestion(m), mine = m.recallA?.trim() && m.recallA.trim() !== m.text.trim() ? m.recallA.trim() : "";
  if (q) return { q, a: mine || replyOf(m) || m.text || "Check the note.", full: m.text, mark: null, form: "own" };
  const ctx = placeOf(m, n);
  // an answer in their own words, with no question of their own: ask for exactly that
  if (mine) return { q: explainTopic(m.text, mine, ctx), a: mine, full: m.text, mark: null, form: "own" };
  if (m.text.trim()) return makeQuestion(m.text, ctx);
  const a = replyOf(m) || ctx.near || ctx.after || "Check the note.";
  return { q: explainTopic("", a, ctx), a, full: "", mark: null, form: "explain" };
}

interface DocNode { type?: string; text?: string; attrs?: Record<string, unknown> | null; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: DocNode[] }
const places = new WeakMap<object, Map<string, QContext>>();
/** What's around a marker in its note: the heading it's under, the paragraph it's in and what comes next. */
function placeOf(m: Marker, n: Note | undefined): QContext {
  const title = n?.title || "";
  if (n && m.pdf) {
    const page = (n.pdf?.text[m.pdf.page] || "").replace(/\s+/g, " "), i = m.text ? page.indexOf(m.text) : -1;
    return { title, ...(i < 0 ? {} : { near: page.slice(Math.max(0, page.lastIndexOf(". ", i) + 1), (page.indexOf(". ", i + m.text.length) + 1) || i + m.text.length + 200).trim() }) };
  }
  if (n?.doc && typeof n.doc === "object") {
    let all = places.get(n.doc);
    if (!all) places.set(n.doc, all = readPlaces(n.doc as DocNode));
    const at = all.get(m.id);
    if (at) return { title, ...at };
  }
  const plain = n ? n.plain || htmlText(n.html || "") : "", i = m.text ? plain.indexOf(m.text) : -1;
  if (i < 0) return { title };
  const from = Math.max(plain.lastIndexOf(". ", i) + 1, plain.lastIndexOf("\n", i) + 1, 0), to = plain.slice(i + m.text.length).search(/[.!?](?:\s|$)|\n/);
  return { title, near: plain.slice(from, to < 0 ? undefined : i + m.text.length + to + 1).trim() };
}
function readPlaces(doc: DocNode) {
  const out = new Map<string, QContext>(), blocks: { text: string; heading: string; ids: string[]; isHead: boolean }[] = [];
  let heading = "";
  const walk = (nd: DocNode) => {
    if (nd.type === "markerOutput") return; // what a marker wrote isn't what the student marked
    const kids = nd.content || [];
    if (kids.some(k => k.type === "text" || k.type === "pin") || /^(?:heading|paragraph|codeBlock)$/.test(nd.type || "")) {
      let text = "";
      const ids: string[] = [], isHead = nd.type === "heading";
      for (const k of kids) {
        text += k.type === "text" ? k.text || "" : " ";
        for (const x of k.marks || []) if (x.type === "marker" && x.attrs?.id) ids.push(String(x.attrs.id));
        if (k.type === "pin" && k.attrs?.id) ids.push(String(k.attrs.id));
      }
      text = text.replace(/\s+/g, " ").trim();
      blocks.push({ text, heading, ids, isHead });
      if (isHead && text) heading = text;
      return;
    }
    kids.forEach(walk);
  };
  walk(doc);
  blocks.forEach((b, i) => {
    const next = blocks.slice(i + 1, i + 4).find(x => x.text);
    for (const id of b.ids) if (!out.has(id)) out.set(id, { heading: b.heading, near: b.text, after: next && !next.isHead ? next.text : "" });
  });
  return out;
}

/** The student's own words with the part that was asked for marked, for under an answer. A long passage is cut to the
 *  sentence the answer is in. Empty when the answer already is the whole passage. */
export function sourceHTML(t: Pick<Asked, "a" | "full" | "mark">) {
  const { full, mark } = t;
  if (!full.trim() || full.trim().replace(/[.\s]+$/, "") === t.a.trim().replace(/[.\s]+$/, "")) return "";
  if (!mark) return esc(full.length > 420 ? full.slice(0, 420).replace(/\s+\S*$/, "") + "…" : full);
  let from = 0, to = full.length;
  if (full.length > 420) {
    for (const x of full.matchAll(/[.!?]\s+(?=\p{Lu})/gu)) { const e = x.index! + x[0].length; if (e <= mark[0]) from = e; else if (x.index! >= mark[1] - 1 && to === full.length) to = x.index! + 1; }
  }
  return `${from ? "…" : ""}${esc(full.slice(from, mark[0]))}<mark class="asked">${esc(full.slice(mark[0], mark[1]))}</mark>${esc(full.slice(mark[1], to))}${to < full.length ? "…" : ""}`;
}

/* ---------- a note's memory fingerprint: each marker's badge, filled as far as you know it ---------- */
export function fingerprint(noteId: string, max = 12) {
  const ms = liveMarkers().filter(m => m.noteId === noteId && !m.detachedAt).sort((a, b) => a.createdAt - b.createdAt);
  if (!ms.length) return "";
  const shown = ms.slice(0, max);
  const known = ms.filter(m => m.mastery === 2).length;
  return `<span class="fp" role="img" aria-label="${ms.length} marker${ms.length === 1 ? "" : "s"}, ${known} mastered">${shown.map(m => `<i class="homeseal" data-type="${m.type}" data-mastery="${m.mastery}">${sealSVG(m.type, inkState(m))}</i>`).join("")}${ms.length > max ? `<em>+${ms.length - max}</em>` : ""}</span>`;
}

/* ---------- exam readiness ---------- */
export interface Readiness { courseId: string; name: string; goal: string | null; color: string; days: number; pct: number; counts: [number, number, number]; markers: Marker[] }
/** Courses with an exam date coming up, soonest first, with how much of what you marked you've mastered. For someone
 *  using LiveBoard for themselves the date is what they're getting ready for, and `goal` is what they called it. */
export function upcomingExams(): Readiness[] {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return liveCourses().flatMap(c => {
    if (!c.examDate || !/^\d{4}-\d\d-\d\d$/.test(c.examDate)) return [];
    const days = Math.round((new Date(`${c.examDate}T00:00:00`).getTime() - today.getTime()) / DAY);
    if (days < 0 || days > 60) return [];
    const markers = liveMarkers().filter(m => recallable(m) && note(m.noteId)?.courseId === c.id);
    const counts: [number, number, number] = [0, 0, 0];
    markers.forEach(m => counts[m.mastery]++);
    const pct = markers.length ? Math.round(100 * (counts[1] * 0.5 + counts[2]) / markers.length) : 0;
    return [{ courseId: c.id, name: c.name, goal: c.goal?.trim() || null, color: c.color, days, pct, counts, markers }];
  }).sort((a, b) => a.days - b.days);
}

/** How many markers come due on each of the next 7 days (today first; overdue ones count as today). */
export function forecast() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const out = [...Array(7)].map((_, i) => ({ day: new Date(start.getTime() + i * DAY), n: 0 }));
  for (const m of liveMarkers()) {
    if (!recallable(m)) continue;
    const i = Math.max(0, Math.floor((m.due - start.getTime()) / DAY));
    if (i < 7) out[i].n++;
  }
  return out;
}
export const studiedOn = (t: number) => state.meta.studyDays.includes(dayKey(t));

/* ---------- checking a typed answer against the stored one, without AI ---------- */
/** Marks up the stored answer to show which key ideas the typed answer included and which it left out. */
export function compareAnswer(typed: string, answer: string) {
  const { ideas, hit } = matchIdeas(typed, answer);
  let html = "", rest = answer;
  for (const w of ideas) {
    const i = rest.indexOf(w);
    if (i < 0) continue;
    html += esc(rest.slice(0, i)) + (hit.has(w) ? `<mark class="hit">${esc(w)}</mark>` : `<u class="miss">${esc(w)}</u>`);
    rest = rest.slice(i + w.length);
  }
  return { html: html + esc(rest), hit: hit.size, total: ideas.length };
}
