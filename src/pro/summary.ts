import { aiHealth, askSummary, type LectureSummary } from "../ai";
import { course, ensureStarterCourse, liveCourses, newMarker, newNote, putMarker, putNote, state } from "../store";
import { esc } from "../util";

/* Lecture summary (Pro): a lecture you paste, or one of your notes, becomes a new note: an overview, sections of points
   to study from, and markers already placed on what matters most, each with a recall question. The AI writes it when
   it's connected; otherwise a simpler summary is made on this device by picking the lecture's most central sentences. */

const STOP = new Set("a an the and or but if then than so of to in on at by for with from as is are was were be been being it its this that these those there here which who whom whose what when where why how not no do does did done can could will would should may might must have has had having i you he she we they them our your their his her my me us also just very more most much many such into over under about between through during before after above below up down out off again further once only own same too s t can't don't isn't aren't wasn't weren't let's we'll you'll it's that's lecture today going really thing things like know okay ok right one two three four five six seven eight nine ten first second third main part parts stage stages called way ways look looking remember".split(" "));
/** Common verbs and fillers that are poor topic names on their own. */
const VERBISH = new Set("produces produce produced makes needs needed happen happens happened gives works worked final without actually across called keeps flows drops combine combines forms splits breaks breaking moves through about these there their which".split(" "));
const words = (s: string) => (s.toLowerCase().match(/[\p{L}][\p{L}'-]{2,}/gu) || []).filter(w => !STOP.has(w));

/** On-device summary: the most central sentences, in lecture order, grouped under the words each part is about. */
export function localSummary(text: string, title: string, keys: number): LectureSummary {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ");
  const sents = clean.split(/(?<=[.!?])\s+|\n{2,}/).map(s => s.replace(/\s+/g, " ").trim()).filter(s => s.length >= 40 && s.length <= 320);
  const freq = new Map<string, number>();
  for (const w of words(clean)) freq.set(w, (freq.get(w) || 0) + 1);
  // two-word terms, counted within sentences
  const pairs = new Map<string, number>();
  for (const s of clean.split(/[.!?\n]+/)) { const ws = words(s); for (let i = 1; i < ws.length; i++) { const k = `${ws[i - 1]} ${ws[i]}`; pairs.set(k, (pairs.get(k) || 0) + 1); } }
  const score = (s: string) => { const ws = words(s); return ws.reduce((t, w) => t + Math.log(1 + (freq.get(w) || 0)), 0) / Math.pow(Math.max(ws.length, 1), 0.45); };
  const ranked = sents.map((s, i) => ({ s, i, v: score(s) })).sort((a, b) => b.v - a.v);
  const take = Math.min(ranked.length, Math.max(6, Math.min(16, Math.round(sents.length / 3))));
  const chosen = ranked.slice(0, take).sort((a, b) => a.i - b.i);
  // two or three parts, each titled by the word it uses most
  const parts = Math.max(1, Math.min(3, Math.floor(chosen.length / 3)));
  const sections: LectureSummary["sections"] = [], used = new Set<string>();
  for (let p = 0; p < parts; p++) {
    const slice = chosen.slice(Math.floor(p * chosen.length / parts), Math.floor((p + 1) * chosen.length / parts));
    const f = new Map<string, number>();
    slice.forEach(x => words(x.s).forEach(w => f.set(w, (f.get(w) || 0) + 1)));
    // the part's heading: the lecture's own terms that this part uses most. Two-word terms that recur ("Krebs cycle")
    // name a topic far better than single words, so they come first.
    const terms = new Map<string, number>();
    slice.forEach(x => { const ws = words(x.s); ws.forEach((w, i) => { const bi = i ? `${ws[i - 1]} ${w}` : ""; if (bi && (pairs.get(bi) || 0) >= 2) terms.set(bi, (terms.get(bi) || 0) + 2); if (w.length >= 5 && !VERBISH.has(w)) terms.set(w, (terms.get(w) || 0) + 1); }); });
    const tops: string[] = [];
    for (const [t] of [...terms.entries()].sort((a, b) => b[1] * Math.log(1 + (pairs.get(b[0]) || freq.get(b[0]) || 1)) - a[1] * Math.log(1 + (pairs.get(a[0]) || freq.get(a[0]) || 1)))) {
      if (tops.length === 2) break;
      if (used.has(t) || t.split(" ").some(w => tops.some(x => x.split(" ").includes(w)))) continue;
      tops.push(t); used.add(t);
    }
    const cap = (t: string) => t.split(" ").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
    const heading = tops.length ? tops.map(cap).join(" & ") : `Part ${p + 1}`;
    sections.push({ heading, points: slice.map(x => x.s) });
  }
  // the key passages: the best-scoring sentences, each quizzed by blanking its most used term
  const blanked = new Set<string>();
  const key = ranked.slice(0, Math.min(keys, ranked.length)).flatMap(x => {
    const cands = words(x.s).filter(w => w.length > 4 && !VERBISH.has(w)).sort((a, b) => (freq.get(b) || 0) - (freq.get(a) || 0));
    const term = cands.find(w => !blanked.has(w)) || cands[0];
    if (!term) return [];
    blanked.add(term);
    const at = x.s.toLowerCase().indexOf(term);
    const shown = x.s.slice(at, at + term.length);
    const gap = x.s.slice(0, at) + "_____" + x.s.slice(at + term.length);
    return [{ quote: x.s, why: `“${shown}” comes up ${freq.get(term)} time${freq.get(term) === 1 ? "" : "s"} in the lecture, so it's central to it.`, q: `Fill in the blank: “${gap}”`, a: shown }];
  });
  const big = [...freq.entries()].filter(([w]) => w.length >= 5 && !VERBISH.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(e => e[0]);
  const overview = big.length ? `The ideas this lecture keeps coming back to: ${big.length > 1 ? `${big.slice(0, -1).join(", ")} and ` : ""}${big[big.length - 1]}. Below are its ${chosen.length} most central points, in the order they came up.` : "";
  return { title: title || (clean.split("\n").find(l => l.trim().length > 3)?.trim().slice(0, 70) ?? "Lecture summary"), overview, sections, key };
}

export interface SummaryResult { noteId: string; summary: LectureSummary; markers: number; byAI: boolean }

/** Summarize and save as a new note with its markers placed. */
export async function summarizeLecture(o: { text: string; title: string; courseId?: string; keys: number; onStep?: (i: number) => void }): Promise<SummaryResult> {
  const text = o.text.trim();
  if (text.length < 200) throw new Error("Give it a bit more of the lecture to summarize (a few paragraphs at least).");
  await ensureStarterCourse();
  const cid = o.courseId && course(o.courseId) && !course(o.courseId)!.deleted ? o.courseId : liveCourses()[0].id;
  o.onStep?.(0);
  let summary: LectureSummary | null = null, byAI = false;
  if ((await aiHealth()).ai) {
    try { summary = await askSummary({ lecture: text, title: o.title, course: course(cid)?.name || "", keys: o.keys }); byAI = true; }
    catch { summary = null; } // fall back to the device's own summary rather than leaving the student with nothing
  }
  o.onStep?.(1);
  if (!summary || !summary.sections?.length) summary = localSummary(text, o.title.trim(), o.keys);
  await new Promise(r => setTimeout(r, 350));
  o.onStep?.(2);

  // Build the note: each key passage becomes a marker span inside the point it was quoted from.
  const n = await newNote(cid, (o.title.trim() || summary.title || "Lecture summary").slice(0, 140), "lecture", null);
  const placed = new Set<string>();
  const markers: ReturnType<typeof newMarker>[] = [];
  const point = (p: string) => {
    const k = summary!.key.find(k => !placed.has(k.quote) && p.includes(k.quote));
    if (!k) return esc(p);
    placed.add(k.quote);
    const m = newMarker(n.id, k.quote, "explain");
    m.thread = [{ role: "marker", text: `**Why this matters:** ${k.why}`, at: Date.now() }];
    m.recallQ = k.q || null; m.recallA = k.a || null;
    markers.push(m);
    const at = p.indexOf(k.quote);
    return `${esc(p.slice(0, at))}<span data-marker="${m.id}">${esc(k.quote)}</span><span data-pin="${m.id}"></span>${esc(p.slice(at + k.quote.length))}`;
  };
  const html = `${summary.overview ? `<p><em>${esc(summary.overview)}</em></p>` : ""}
${summary.sections.map(s => `<h2>${esc(s.heading)}</h2><ul>${s.points.map(p => `<li><p>${point(p)}</p></li>`).join("")}</ul>`).join("\n")}
<p></p><p><strong>Markers were placed on the passages that matter most.</strong> Tap a dot to see why, and they'll come up in Recall.</p>`;
  for (const m of markers) { state.markers.set(m.id, m); await putMarker(m); }
  await putNote({ ...n, html, plain: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() });
  return { noteId: n.id, summary, markers: markers.length, byAI };
}

export const SAMPLE_LECTURE = `Biology 101, Lecture 7: Cellular respiration

Today we're looking at how cells turn the food we eat into energy they can actually use. The molecule cells spend for energy is ATP, adenosine triphosphate. Cellular respiration is the process that makes ATP by breaking down glucose, and it happens in three main stages.

The first stage is glycolysis. Glycolysis happens in the cytoplasm and does not need oxygen. It splits one glucose molecule into two molecules of pyruvate, and it produces a net gain of two ATP and two NADH.

When oxygen is present, pyruvate moves into the mitochondria. There it is converted to acetyl CoA, which enters the Krebs cycle, also called the citric acid cycle. The Krebs cycle releases carbon dioxide as a waste product, which is the carbon dioxide you breathe out. Its main job is loading electron carriers, NADH and FADH2, with high-energy electrons.

The third stage is the electron transport chain, on the inner membrane of the mitochondria. The electron carriers drop off their electrons, and the chain uses that energy to pump hydrogen ions across the membrane. Those ions flow back through ATP synthase, which works like a turbine, and that flow produces most of the cell's ATP, around 32 to 34 molecules per glucose. Oxygen is the final electron acceptor at the end of the chain, and it combines with hydrogen to form water. That's why we need oxygen to live.

Without oxygen, cells fall back on fermentation. Fermentation regenerates NAD+ so that glycolysis can keep running, but it only yields the two ATP from glycolysis. In your muscles, fermentation produces lactic acid during hard exercise. In yeast, it produces ethanol and carbon dioxide, which is how bread rises.

For the exam, remember the big picture: glycolysis in the cytoplasm, the Krebs cycle in the mitochondrial matrix, and the electron transport chain on the inner membrane, with oxygen as the final electron acceptor. Aerobic respiration yields far more ATP than fermentation.`;
