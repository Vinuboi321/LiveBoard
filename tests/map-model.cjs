/* The learning map's logic (src/home/mapModel.ts), without a browser: which marker to look at next, the order of courses,
   notes and markers, the sky's layout (stars inside it and apart, no name or label run into, nothing moves when markers
   change, no cap on how many, fast at 600), no strand crosses itself or another, a note opened up and what a tap lands on.
   Part of `npm test`. */
const assert = require("node:assert/strict");
const Module = require("node:module");
const { buildSync } = require("esbuild");
const mod = new Module("map-model", module); mod.paths = module.paths;
mod._compile(buildSync({ entryPoints: ["src/home/mapModel.ts"], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, "map-model.cjs");
const M = mod.exports;
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

const mk = (id, note, course, o = {}) => ({ id, note, course, type: "note", mastery: 0, due: false, dueAt: 0, closed: false, understanding: null, at: 0, text: id, place: 0, weight: 0, ...o });
const nt = (id, course, since, title = id) => [id, { id, title, course, since }];

// open, learned, and what to look at next
ok(M.isOpen(mk("a", "n", "c")) && M.isOpen(mk("a", "n", "c", { mastery: 1 })), "unsure and getting-it markers are open");
ok(!M.isOpen(mk("a", "n", "c", { mastery: 2 })) && !M.isOpen(mk("a", "n", "c", { understanding: "understood" })), "mastered and understood ones aren't");
ok(!M.isOpen(mk("a", "n", "c", { closed: true, understanding: "unresolved" })), "nor is a closed-out one, whatever else it says");
ok(M.isOpen(mk("a", "n", "c", { mastery: 2, understanding: "unresolved" })), "an unresolved question stays open even when mastered");
ok(M.isLearned(mk("a", "n", "c", { mastery: 2 })) && M.isLearned(mk("a", "n", "c", { closed: true })) && !M.isLearned(mk("a", "n", "c", { mastery: 1 })), "a star is fully lit once mastered or closed out");
{
  const ms = [mk("calm", "n1", "c", { mastery: 1 }), mk("due1", "n2", "c", { due: true, dueAt: 5 }), mk("due0", "n2", "c", { due: true, dueAt: 1 }), mk("q", "n1", "c", { type: "question", understanding: "unresolved", mastery: 1 }), mk("done", "n4", "c", { mastery: 2, due: true }), mk("shut", "n3", "c", { closed: true })];
  ok(M.nextUp(ms) === "due0" && M.nextUp([...ms].reverse()) === "due0", "next is the most pressing one, whatever order they come in");
  ok(M.nextUp(ms.slice(4)) === null && M.nextUp([]) === null, "and nothing when nothing is open");
}
{
  const notes = new Map([nt("n1", "bio", 5), nt("n2", "chem", 1), nt("n3", "bio", 9)]);
  const g = M.group([mk("a", "n1", "bio", { place: 2, at: 1 }), mk("b", "n1", "bio", { place: 0, at: 9, mastery: 2 }), mk("e", "n1", "bio", { place: 1, at: 5, closed: true }), mk("c", "n2", "chem"), mk("d", "n3", "bio")], notes);
  ok(g.map(c => c.id).join() === "chem,bio" && g[1].notes.map(x => x.note.id).join() === "n1,n3", "courses and notes stand in the order they were first marked");
  ok(g[1].notes[0].markers.map(m => m.id).join() === "b,e,a", "a constellation follows its note's own order, not status or date");
}

/* ---- the sky ---- */
const TITLES = ["Notes", "Photosynthesis", "Causes of the First World War", "Supercalifragilisticexpialidocious antidisestablishmentarianism", "The whole of the exam revision, every chapter from start to finish"];
const make = (courses, perCourse, count) => {
  const ms = [], notes = new Map(); let k = 0;
  for (let c = 0; c < courses; c++) for (let j = 0; j < perCourse(c); j++) {
    const id = `c${c}n${j}`; notes.set(...nt(id, `c${c}`, c * 100 + j, TITLES[(c + j) % 5]));
    for (let i = 0, n = count(c, j); i < n; i++) ms.push(mk(`m${k++}`, id, `c${c}`, { mastery: k % 3, due: k % 4 === 0, closed: k % 17 === 0, at: k, place: i }));
  }
  return { ms, notes };
};
const SETS = {
  "one marker": make(1, () => 1, () => 1), "a new student": make(2, () => 1, c => 3 - c), "one course": make(1, () => 6, (c, j) => 1 + j * 2), "three courses": make(3, () => 4, (c, j) => 2 + ((c + j) % 5) * 2),
  "seven courses": make(7, c => 1 + c % 3, (c, j) => 1 + (c * j) % 9), "540 markers": make(3, () => 15, () => 12), "a note with 30": make(2, () => 3, (c, j) => c + j ? 4 : 30), "40 notes in one course": make(1, () => 40, (c, j) => 1 + j % 7)
};
const wide = [[922, 632], [1130, 700], [622, 520]].map(([w, h]) => ({ w, h })), touch = { min: M.TAP, max: 70 };
const mini = { w: 922, h: 296, min: 26, max: 54, air: 32, fold: 4, name: 12, patch: 118 };
const SCREENS = [...wide, mini, { w: 794, h: 300, ...touch }, { w: 360, h: 300, patch: 360, ...touch }, { w: 290, h: 300, patch: 290, ...touch }];
const cross = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x), over = ([a, b], [c, d]) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
/** The first two stretches of line that cross, in one strand or two. */
const crossing = cons => { const segs = cons.flatMap(c => c.stars.slice(1).map((b, i) => [c.stars[i], b])); for (let i = 0; i < segs.length; i++) for (let j = 0; j < i; j++) if (over(segs[i], segs[j])) return `${segs[i][0].id} and ${segs[j][0].id}`; return ""; };
for (const [label, { ms, notes }] of Object.entries(SETS)) for (const o of SCREENS) {
  const s = M.sky(ms, notes, o), cons = M.consOf(s), stars = cons.flatMap(c => c.stars), at = `${label} at ${o.w}×${o.h}`;
  assert(stars.length === ms.length && cons.length === notes.size, `${at}: every marker is a star, however many`);
  for (const q of stars) assert(q.x >= 10 && q.x <= o.w - 10 && q.y >= 10 && q.y <= s.h - 10, `${at}: ${q.id} is inside the sky (${q.x.toFixed(0)}, ${q.y.toFixed(0)})`);
  let near = Infinity;
  stars.forEach((a, i) => { for (let j = 0; j < i; j++) near = Math.min(near, Math.hypot(a.x - stars[j].x, a.y - stars[j].y)); });
  assert(!crossing(cons), `${at}: no strand crosses itself or another (${crossing(cons)})`);
  assert(near >= (o.min === M.TAP ? 40 : 24), `${at}: stars keep apart (${near.toFixed(1)}px)`);
  cons.forEach((c, i) => {
    assert(c.name.x >= 0 && c.name.x + c.name.w <= o.w && c.name.y + c.name.h <= s.h, `${at}: ${c.id}'s name is inside`);
    for (let j = 0; j < i; j++) assert(!cross(c.name, cons[j].name), `${at}: ${c.id} and ${cons[j].id} keep apart`);
    for (const q of stars) assert(!cross({ x: q.x - 6, y: q.y - 6, w: 12, h: 12 }, c.name), `${at}: ${q.id} isn't on ${c.id}'s name`);
    for (const p of s.patches) assert(!cross({ x: p.label.x - 40, y: p.label.y - 7, w: 80, h: 14 }, c.name), `${at}: ${c.id}'s name clears ${p.id}'s label`);
  });
  n++;
}
ok(!M.sky(SETS["three courses"].ms, SETS["three courses"].notes, wide[0]).tall, "a dozen notes fit a laptop without scrolling");
ok(M.sky(SETS["540 markers"].ms, SETS["540 markers"].notes, wide[0]).tall, "540 markers scroll rather than shrink");
ok(M.sky([], new Map(), wide[0]).patches.length === 0, "an empty sky is empty, not broken");
for (const o of SCREENS) {
  const { ms, notes } = SETS["540 markers"], place = s => JSON.stringify(M.consOf(s).map(c => [c.id, c.stars, c.name]));
  const was = place(M.sky(ms, notes, o));
  ok(place(M.sky(ms.map((m, i) => ({ ...m, mastery: (m.mastery + 1) % 3, closed: i % 5 === 0, due: !m.due })), notes, o)) === was && place(M.sky([...ms].reverse(), new Map([...notes].reverse()), o)) === was, `${o.w}px: learning, closing out or a new order from the database moves nothing`);
}
{
  const a = M.strand("n1", 5), b = M.strand("n1", 6);
  ok(a.every((p, i) => p.x === b[i].x && p.y === b[i].y), "marking something at the end of a note adds a star and keeps the shape of the rest");
  const ways = [...Array(40)].map((_, i) => M.strand("n" + i, 12));
  ok(ways.every(w => w.every((p, i) => !i || p.x > w[i - 1].x)), "a strand drifts one way and never doubles back");
  ok(new Set(ways.map(w => w.map(p => p.y.toFixed(1)).join())).size === 40, "and every note's bends its own way");
  const lean = c => Math.round(Math.atan2(c.stars.at(-1).y - c.stars[0].y, c.stars.at(-1).x - c.stars[0].x) * 9), leans = M.consOf(M.sky(SETS["three courses"].ms, SETS["three courses"].notes, wide[1])).map(lean);
  ok(new Set(leans).size >= 5, `notes lean different ways (${leans})`);
  const big = make(5, () => 24, () => 5), t0 = process.hrtime.bigint(); M.sky(big.ms, big.notes, wide[0]); const t = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(t < 400, `laying out ${big.ms.length} markers in ${big.notes.size} notes is quick (${t.toFixed(0)} ms)`);
}

// a note, opened up
for (const count of [1, 2, 5, 7, 12, 30, 60]) for (const [w, h] of [[922, 632], [794, 0], [560, 0], [360, 0], [290, 0]]) {
  const ids = [...Array(count)].map((_, i) => `m${i}`), g = M.openNote("n1", ids, w, h), at = `${count} markers at ${w}px`;
  assert(g.stars.map(q => q.id).join() === ids.join(), `${at}: in order`);
  g.stars.forEach((a, i) => {
    assert(a.x >= 22 && a.x <= w - 22 && a.y >= 22 && a.y <= g.h - 22 && a.box.x >= 0 && a.box.x + a.box.w <= w && a.box.y + a.box.h <= g.h, `${at}: ${a.id} and its words are inside`);
    for (let j = 0; j < i; j++) { const b = g.stars[j]; assert(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= 44, `${at}: ${a.id} and ${b.id} are a fingertip apart`); assert(!cross(a.box, b.box), `${at}: the words of ${a.id} and ${b.id} keep apart`); }
  });
  assert(!crossing([g]), `${at}: its strand doesn't cross itself`);
  n++;
}

// taps
{
  const { ms, notes } = SETS["three courses"], s = M.sky(ms, notes, wide[0]), cons = M.consOf(s), a = cons[0].stars[0];
  ok(M.hit(s, a.x + 9, a.y + 5).marker === a.id && M.hit(s, a.x + 9, a.y + 5).note === cons[0].id, "a tap near a star finds it and its note");
  ok(M.hit(s, cons[0].name.x + 4, cons[0].name.y + 4, 4).note === cons[0].id && !M.hit(s, cons[0].name.x + 4, cons[0].name.y + 4, 4).marker, "a tap on a name finds the note");
  ok(!M.hit(s, 1e5, 1e5).note, "a tap on empty sky lands on nothing");
}
console.log(`PASS: ${n} map model checks.`);
