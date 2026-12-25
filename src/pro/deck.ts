import { courseColor, liveMarkers, liveNotes, note } from "../store";
import { recallable, recallText } from "../study";
import { localQuestions } from "../home/cram";
import { holds } from "../questions";

/* The questions every review game is played with: multiple choice, written from the student's own markers first, then
   fill-in-the-blanks made from their notes, then (only to fill the round) a small sample deck so a new student can still
   play. Games never touch the recall schedule: a marker's mastery moves only in Recall and Cram. */

export interface GameQ { q: string; a: string; choices: string[]; from: string; color: string; own: boolean; course?: string | null }

/** A short, readable version of an answer, so four of them fit as buttons. */
function short(s: string, max = 70) {
  const t = s.replace(/[#*_`>]/g, "").replace(/\s+/g, " ").trim();
  const first = t.split(/(?<=[.!?])\s/)[0] || t;
  const pick = first.length >= 3 ? first : t;
  return pick.length > max ? pick.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : pick;
}
const clip = (s: string, max = 70) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t; };
/** How far apart two answers look: what they're made of first, then how long they are. */
const kindOf = (a: string) => (/^[\d.,%\s-]+$/.test(a) ? 0 : /[=+^/²³→()]/.test(a) ? 1 : a.split(/\s+/).length <= 3 ? 2 : 3);
const unlike = (p: { a: string; form: string }, x: { a: string; form: string }) => (kindOf(p.a) === kindOf(x.a) ? 0 : 3) + (p.form === x.form ? 0 : 1) + Math.min(2, Math.abs(p.a.length - x.a.length) / 30);
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

const SAMPLE: [string, string, string[]][] = [
  ["What does a cell's mitochondrion mainly do?", "Releases energy as ATP", ["Stores genetic code", "Builds proteins", "Controls what enters the cell"]],
  ["Why do we see seasons on Earth?", "Earth's axis is tilted", ["Earth's orbit is very oval", "The Sun's output changes", "The Moon blocks sunlight"]],
  ["What is the derivative of x²?", "2x", ["x", "x³ / 3", "2"]],
  ["What does photosynthesis turn light into?", "Chemical energy in sugar", ["Heat in the soil", "Oxygen only", "Electric charge"]],
  ["Which force keeps planets in orbit?", "Gravity", ["Magnetism", "Friction", "Air pressure"]],
  ["What is a thesis statement?", "The main claim an essay argues", ["A list of sources", "The essay's last line", "A summary of each paragraph"]],
  ["What happens to supply when price rises (all else equal)?", "Quantity supplied rises", ["Quantity supplied falls", "Demand rises", "Nothing changes"]],
  ["What does DNA stand for?", "Deoxyribonucleic acid", ["Dinitrogen acid", "Dual nucleus array", "Deoxyribose amino"]],
  ["What is the active-recall study method?", "Testing yourself from memory", ["Rereading notes", "Highlighting everything", "Copying the textbook"]],
  ["Which is a renewable energy source?", "Wind", ["Coal", "Natural gas", "Oil"]],
  ["What does the slope of a line measure?", "Rise over run", ["Where it crosses the y-axis", "Its length", "The area under it"]],
  ["Why does ice float on water?", "Ice is less dense than water", ["Ice is warmer", "Ice holds air bubbles only", "Water pushes it up magnetically"]]
];

/** `prefer`: a course whose questions go first (a classmate challenge asks about the course the class is for). `only`:
    just that course's questions, when it has at least 4 of them (a game played on one topic). */
export function gameDeck(max = 40, prefer?: string | null, only = false): { deck: GameQ[]; own: number } {
  const out: GameQ[] = [];
  // 1. markers: their recall question, with other markers' answers as the wrong options
  const ms = liveMarkers().filter(recallable);
  const qa = ms.flatMap(m => { const t = recallText(m); const n = note(m.noteId);
    // nothing to pick between: the note never answers it, or the "answer" is just whatever was marked
    if (t.form === "ask" && /^Your note asks this/.test(t.a) || t.form === "explain") return [];
    return [{ q: t.q, form: t.form, a: t.form === "own" ? short(t.a) : clip(t.a), from: n?.title || "Your notes", color: courseColor(n?.courseId), course: n?.courseId || null }]; })
    .filter(x => x.a.length > (x.form === "own" ? 1 : 0));
  const answers = [...new Map(qa.map(x => [x.a.toLowerCase(), x])).values()];
  for (const x of qa) {
    // wrong options that look like the right one (a formula among formulas, a word among words), and that the question
    // doesn't already show
    const wrong = shuffle(answers.filter(y => y.a.toLowerCase() !== x.a.toLowerCase() && !holds(x.q, y.a) && !holds(y.a, x.a)))
      .sort((p, q) => unlike(p, x) - unlike(q, x)).slice(0, 3).map(y => y.a);
    if (wrong.length < 3) continue;
    out.push({ q: x.q, a: x.a, choices: shuffle([x.a, ...wrong]), from: x.from, color: x.color, own: true, course: x.course });
  }
  // 2. fill-in-the-blanks from the notes' own sentences
  if (out.length < max) {
    const notes = liveNotes(), seen = new Set<string>();
    const qs = [...(prefer ? localQuestions(notes.filter(n => n.courseId === prefer), "", 12) : []), ...localQuestions(notes, "", 12)];
    for (const q of qs) {
      if (q.kind !== "choice" || !q.choices || seen.has(q.q)) continue;
      seen.add(q.q);
      const n = note(q.noteId);
      out.push({ q: q.q, a: q.a, choices: q.choices, from: n?.title || "Your notes", color: courseColor(n?.courseId), own: true, course: n?.courseId || null });
    }
  }
  const own = out.length;
  // 3. a sample deck, so a round is always long enough to be a game
  if (out.length < 8) for (const [q, a, w] of shuffle(SAMPLE)) out.push({ q, a, choices: shuffle([a, ...w]), from: "Sample deck", color: "#8338EC", own: false });
  const mixed = shuffle(out);
  const mine = prefer ? mixed.filter(q => q.course === prefer) : [];
  if (only && mine.length >= 4) return { deck: mine.slice(0, max), own: mine.length };
  return { deck: (prefer ? [...mixed.filter(q => q.course === prefer), ...mixed.filter(q => q.course !== prefer)] : mixed).slice(0, max), own };
}

/** How many of your own questions each course has (for choosing a topic to play). */
export function topicCounts() {
  const by = new Map<string, number>();
  for (const q of gameDeck(400).deck) if (q.own && q.course) by.set(q.course, (by.get(q.course) || 0) + 1);
  return by;
}

/** Deals questions forever: reshuffles once the deck runs out. `ordered`: deal them as given, round and round, with the
    options as given (a classmate challenge, so both players see the same thing). */
export function dealer(deck: GameQ[], ordered = false) {
  if (ordered) { let i = 0; return () => ({ ...deck[i++ % deck.length] }); }
  let pile = shuffle(deck), i = 0;
  return () => { if (i >= pile.length) { pile = shuffle(deck); i = 0; } return { ...pile[i++], choices: shuffle(pile[i - 1].choices) }; };
}
