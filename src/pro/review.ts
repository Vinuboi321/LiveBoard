import { aiHealth, askReview } from "../ai";
import { courseName, liveMarkers, note } from "../store";
import { recallable, recallText } from "../study";
import { localQuestions } from "../home/cram";
import type { Marker, Note } from "../types";

/* Note review (Pro): one of your notes, looked over the way a tutor would. Where it's covered by markers and where it
   isn't (a long stretch with nothing marked is a blind spot), what already works, what to fix, and a few questions to
   check yourself with. The AI writes the strengths, fixes and questions when it's connected; otherwise the device does,
   from the note's structure and your own markers. */

export interface Section { title: string; chars: number; markers: string[]; start: string }
export interface NoteReview {
  noteId: string; at: number; updatedAt: number; byAI: boolean;
  verdict: string; strengths: string[]; fixes: { quote: string; issue: string; fix: string }[]; questions: { q: string; a: string }[];
  score: number; words: number; sections: Section[]; blind: number; markers: number;
}

type PMNode = { type?: string; text?: string; content?: PMNode[]; marks?: { type: string; attrs?: { id?: string } }[]; attrs?: { id?: string; level?: number } };
const flat = (n: PMNode): string => (n.text || "") + (n.content || []).map(flat).join(n.type === "paragraph" || n.type === "heading" ? "" : " ");
function markerIds(n: PMNode, into: Set<string>) {
  for (const m of n.marks || []) if (m.type === "marker" && m.attrs?.id) into.add(m.attrs.id);
  if (n.type === "pin" && n.attrs?.id) into.add(n.attrs.id);
  (n.content || []).forEach(c => markerIds(c, into));
}
const first = (s: string, n = 60) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t; };

/** The note in sections: at each heading, or every few paragraphs when it has none, with the markers in each. */
export function sectionsOf(n: Note, ms: Marker[]): Section[] {
  const out: Section[] = [];
  const blocks = (n.doc && typeof n.doc === "object" ? ((n.doc as PMNode).content || []) : []) as PMNode[];
  if (n.pdf?.text?.length) {
    // a PDF: a section a page, with each marker on the page it was placed on
    n.pdf.text.forEach((t, i) => out.push({ title: `Page ${i + 1}`, chars: t.trim().length, markers: ms.filter(m => m.pdf?.page === i || (!m.pdf && m.text && t.includes(m.text.slice(0, 40)))).map(m => m.id), start: first(t, 140) }));
  } else if (blocks.some(b => flat(b).trim())) {
    const hasHeadings = blocks.some(b => b.type === "heading");
    let cur: Section | null = null;
    for (const b of blocks) {
      const text = flat(b).trim(), ids = new Set<string>();
      markerIds(b, ids);
      const head = b.type === "heading";
      if (!cur || (head && cur.chars + cur.markers.length > 0) || (!hasHeadings && cur.chars > 650)) {
        cur = { title: head ? first(text, 70) : "", chars: 0, markers: [], start: "" };
        out.push(cur);
      }
      if (head && !cur.title) cur.title = first(text, 70);
      if (!head) { cur.chars += text.length; if (!cur.start && text) cur.start = first(text, 140); }
      ids.forEach(id => { if (!cur!.markers.includes(id)) cur!.markers.push(id); });
    }
  } else {
    // an import not opened yet, or a PDF: paragraphs of its text, with markers found by their words
    const paras = (n.plain || "").split(/\n{2,}|\n(?=[A-Z])/).map(p => p.trim()).filter(Boolean);
    let cur: Section | null = null;
    for (const p of paras) {
      if (!cur || cur.chars > 650) { cur = { title: "", chars: 0, markers: [], start: first(p, 140) }; out.push(cur); }
      cur.chars += p.length;
      for (const m of ms) if (m.text && p.includes(m.text.slice(0, 40)) && !cur.markers.includes(m.id)) cur.markers.push(m.id);
    }
  }
  const known = new Set(ms.map(m => m.id));
  return out.filter(s => s.chars > 0 || s.markers.length).map((s, i) => ({ ...s, title: s.title || `Part ${i + 1}`, markers: s.markers.filter(id => known.has(id)) }));
}

/** A blind spot: a real stretch of writing with nothing marked in it. */
export const isBlind = (s: Section) => s.chars >= 260 && !s.markers.length;

/** The numbers a review is built on, and its score: half for how much is covered by markers, a quarter for having
    enough written, a quarter for having enough markers to recall from. */
function measure(n: Note) {
  const ms = liveMarkers().filter(m => m.noteId === n.id && !m.detachedAt);
  const sections = sectionsOf(n, ms);
  const real = sections.filter(s => s.chars >= 120 || s.markers.length);
  const covered = real.filter(s => s.markers.length).length;
  const words = ((n.plain || "").match(/\S+/g) || []).length;
  const coverage = real.length ? covered / real.length : 0;
  const score = Math.round(50 * coverage + 25 * Math.min(1, words / 350) + 25 * Math.min(1, ms.length / Math.max(3, real.length)));
  return { ms, sections, real, covered, words, coverage, score, blind: sections.filter(isBlind).length };
}

/** The review the device can write on its own: from the note's structure, its markers and its own sentences. */
export function localReview(n: Note): Omit<NoteReview, "at" | "updatedAt" | "byAI"> {
  const x = measure(n), { ms, sections, words } = x;
  const strengths: string[] = [], fixes: NoteReview["fixes"] = [];
  const answered = ms.filter(m => m.recallA || m.thread.some(t => t.role === "marker" && t.text && !t.text.startsWith("⚠")));
  const linked = ms.filter(m => m.links?.length);
  if (x.covered && x.coverage >= 0.6) strengths.push(`Most of it is marked: ${x.covered} of ${x.real.length} parts have a marker, so Recall can test you on them.`);
  else if (ms.length) strengths.push(`You've marked ${ms.length} passage${ms.length === 1 ? "" : "s"} to come back to.`);
  const heads = n.pdf ? 0 : sections.filter(s => !/^Part \d+$/.test(s.title)).length;
  if (heads >= 2) strengths.push(`It's organised under ${heads} headings, which makes it quick to review.`);
  if (answered.length >= 2) strengths.push(`${answered.length} of your markers already have an answer worked out.`);
  else if (linked.length) strengths.push(`You've linked ${linked.length} marker${linked.length === 1 ? "" : "s"} to other ideas.`);
  if (words >= 350 && strengths.length < 3) strengths.push(`There's a full page of writing here (${words} words) to study from.`);
  // what to fix: blind spots first, then open questions, then length and structure
  for (const s of sections.filter(isBlind).slice(0, 2)) fixes.push({ quote: n.pdf ? "" : s.start.replace(/…$/, "").slice(0, 90), issue: `Nothing is marked in “${s.title}”, so it never comes up in Recall.`, fix: "Place a marker on its main idea and turn it into a question you can answer from memory." });
  const open = ms.filter(m => (m.type === "question" || m.understanding === "unresolved") && !answered.includes(m));
  if (open.length) fixes.push({ quote: open[0].text.length >= 4 ? first(open[0].text, 90).replace(/…$/, "") : "", issue: `${open.length} marker${open.length === 1 ? " is" : "s are"} still an open question.`, fix: "Work through it in the marker's Write or Ask tab, then answer it in your own words." });
  if (words < 150) fixes.push({ quote: "", issue: "It's still short to study from.", fix: "Add the key definitions and one worked example in your own words." });
  else if (!n.pdf && sections.length === 1 && words > 400) fixes.push({ quote: "", issue: "It's one long block.", fix: "Break it up with a few headings, one for each idea, so it's easier to review." });
  if (!ms.length) fixes.push({ quote: "", issue: "There are no markers on it yet.", fix: "Mark the three passages you'd most want to be tested on." });
  // questions: your own markers first, then blanks made from the note's sentences
  const questions = ms.filter(recallable).slice(0, 5).map(m => { const t = recallText(m); return { q: t.q, a: t.a.slice(0, 400) }; });
  if (questions.length < 3) for (const q of localQuestions([n], "", 6)) { if (questions.length >= 5) break; if (!questions.some(o => o.q === q.q)) questions.push({ q: q.q, a: q.a }); }
  const verdict = x.score >= 80 ? "Ready to study from: it's well covered by markers. Keep testing yourself on it in Recall."
    : x.score >= 55 ? `A solid start. ${x.blind ? `Mark the ${x.blind === 1 ? "blind spot" : `${x.blind} blind spots`} below` : "Add a couple more markers"} and it's ready to study from.`
    : words < 150 ? "Not much here yet: write it out a little more, then mark what matters." : "It needs markers before it's useful for review: right now most of it never comes up in Recall.";
  return { noteId: n.id, verdict, strengths: strengths.slice(0, 3), fixes: fixes.slice(0, 4), questions, score: x.score, words, sections, blind: x.blind, markers: ms.length };
}

/** Reviews a note: with the AI when it's connected (the coverage map and score are always the device's), on the device
    otherwise or if the AI fails. */
export async function reviewNote(id: string): Promise<NoteReview> {
  const n = note(id);
  if (!n || n.deleted) throw new Error("That note isn't here any more.");
  const base = localReview(n), stamp = { at: Date.now(), updatedAt: n.updatedAt };
  if ((n.plain || "").trim().length >= 120 && (await aiHealth()).ai) {
    try {
      const marked = liveMarkers().filter(m => m.noteId === id && m.text).map(m => m.text);
      const r = await askReview({ note: n.plain, marked, title: n.title, course: courseName(n.courseId) });
      if (r && (r.verdict || r.fixes?.length || r.questions?.length)) {
        // the AI's own blind spots aren't checked against the markers, so the device's stay first
        const blind = base.fixes.filter(f => f.issue.startsWith("Nothing is marked"));
        return { ...base, ...stamp, byAI: true, verdict: r.verdict || base.verdict, strengths: r.strengths?.length ? r.strengths : base.strengths,
          fixes: [...blind, ...(r.fixes || [])].slice(0, 5), questions: r.questions?.length ? r.questions : base.questions };
      }
    } catch { /* the device's review below */ }
  }
  return { ...base, ...stamp, byAI: false };
}

/* the last review of each note, kept on this device */
const KEY = "lb-note-reviews";
export function savedReviews(): Record<string, NoteReview> { try { const v = JSON.parse(localStorage.getItem(KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } }
export function keepReview(r: NoteReview) {
  const all = savedReviews();
  all[r.noteId] = r;
  const keep = Object.values(all).sort((a, b) => b.at - a.at).slice(0, 30);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep.map(x => [x.noteId, x])))); } catch { /* storage full or blocked */ }
}
