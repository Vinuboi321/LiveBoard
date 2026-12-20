import { findDate, findTime, hear, keyOf } from "../voiceDate";

/* "Paste from your AI": someone asks their own AI for their exam dates and pastes the answer here. Each line is read
   with the same plain date rules as the calendar's Say it (src/voiceDate.ts): no AI, nothing sent anywhere. AIs dress
   answers up (a heading, bullets, numbers, bold, a table, a note at the end), so lines without a date are left out,
   and the name keeps the capitals it was written with. Pure, so tests/review.cjs runs it in Node. */

export const AI_PROMPT = "List my upcoming exams and tests, one per line, as: name, date. For example: Biology final, May 14, 2027";

export interface FoundExam { title: string; date: string; courseId: string | null; past: boolean; line: string }
type CourseLike = { id: string; name: string };

const WEEKDAY = /^(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?$/i;
const FILLER = /^(on|at|by|due|is|date|dated|the|-|–|—|:|\||@)$/i;

/** One word at a time, as findDate sees them (lower case, no commas or full stops), keeping where each came from. */
function words(line: string) {
  return [...line.matchAll(/[^\s]+/g)].map(m => ({ raw: m[0], at: m.index!, low: m[0].toLowerCase().replace(/[,.!?]/g, "") }));
}
/** Takes the words of `span` (as findDate returned it) out of `line`, keeping everything else exactly as written. */
function without(line: string, span: string) {
  const ws = words(line), want = span.split(" ").filter(Boolean);
  for (let i = 0; i + want.length <= ws.length; i++) {
    const got = ws.slice(i, i + want.length).filter(w => w.low);
    if (got.length === want.length && got.every((w, k) => w.low === want[k])) {
      const a = ws[i].at, last = ws[i + want.length - 1];
      return line.slice(0, a) + " " + line.slice(last.at + last.raw.length);
    }
  }
  return line;
}

/** Reads a pasted answer. Returns what it found (soonest first, past ones marked) and the lines it couldn't read. */
export function parseExams(text: string, courses: CourseLike[] = [], now = new Date()): { found: FoundExam[]; skipped: string[] } {
  const found: FoundExam[] = [], skipped: string[] = [], today = keyOf(now), seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    // a table row "| Biology final | May 14 |" reads like a line; the line under a table heading is skipped
    let line = raw.replace(/^\s*\|/, "").replace(/\|\s*$/, "").replace(/\s*\|\s*/g, ", ").trim();
    if (!line || /^[-:,\s]+$/.test(line)) continue;
    line = line.replace(/^(?:[-*•·▪◦–—>]+|\d{1,2}[.)]|\(\d{1,2}\))\s*/, "") // bullets and numbering
      .replace(/\*\*|__|`/g, "").replace(/[()[\]]/g, " ").replace(/\s+/g, " ").trim();
    const d = findDate(line, now);
    if (!d) { if (/\d/.test(line) && !/:$/.test(line) && line.length < 120) skipped.push(line); continue; }
    let title = without(line, d.span);
    const t = findTime(title); if (t) title = without(title, t.span);
    // trim words that only joined the name to its date: "Biology final on Monday, …" → "Biology final"
    const ws = title.split(/\s+/).filter(Boolean);
    const all = [...ws], bare = (w: string) => w.replace(/[,:;.–—-]+$/, "");
    while (ws.length && (FILLER.test(bare(ws[ws.length - 1])) || WEEKDAY.test(bare(ws[ws.length - 1])) || !bare(ws[ws.length - 1]))) ws.pop();
    while (ws.length && (FILLER.test(bare(ws[0])) || WEEKDAY.test(bare(ws[0])))) ws.shift();
    if (!ws.length) ws.push(...all.filter(w => !FILLER.test(bare(w)))); // "SAT, March 13": the name was the weekday's word
    let name = ws.join(" ").replace(/[\s,:;–—-]+$/, "").replace(/^[\s,:;–—-]+/, "").replace(/\s+([,:;])/g, "$1").trim();
    if (!name) { skipped.push(line); continue; }
    name = name[0].toUpperCase() + name.slice(1);
    const date = keyOf(d.date), key = name.toLowerCase() + "@" + date;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ title: name.slice(0, 120), date, courseId: hear(line, courses, now).courseId, past: date < today, line });
  }
  found.sort((a, b) => a.date.localeCompare(b.date));
  return { found, skipped };
}
