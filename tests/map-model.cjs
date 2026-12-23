/* The learning map's logic (src/home/mapModel.ts), without a browser: which markers are open and which are settled,
   what to look at next, the order of courses, notes and markers, the garden's layout (every plant keeps its place when
   markers change, long courses wrap onto more rows, no plant or name runs into another, fast at 600 markers), opening a
   note up, the camera math and what a tap lands on. Part of `npm test`. */
const assert = require("node:assert/strict");
const Module = require("node:module");
const { buildSync } = require("esbuild");
const mod = new Module("map-model", module); mod.paths = module.paths;
mod._compile(buildSync({ entryPoints: ["src/home/mapModel.ts"], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, "map-model.cjs");
const M = mod.exports;
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

const mk = (id, note, course, o = {}) => ({ id, note, course, type: "note", mastery: 0, due: false, dueAt: 0, closed: false, understanding: null, at: 0, text: id, ...o });

// open and settled
ok(M.isOpen(mk("a", "n", "c")), "an unsure marker is open");
ok(M.isOpen(mk("a", "n", "c", { mastery: 1 })), "a getting-it marker is open");
ok(!M.isOpen(mk("a", "n", "c", { mastery: 2 })), "a mastered marker is settled");
ok(!M.isOpen(mk("a", "n", "c", { closed: true, understanding: "unresolved" })), "a closed-out marker is settled, whatever else it says");
ok(!M.isOpen(mk("a", "n", "c", { understanding: "understood" })), "a marker marked understood is settled");
ok(M.isOpen(mk("a", "n", "c", { mastery: 2, understanding: "unresolved" })), "an unresolved question stays open even when mastered");
ok(M.urgency(mk("a", "n", "c", { mastery: 2 })) === 0, "settled markers never ask for attention");
ok(M.urgency(mk("a", "n", "c", { due: true })) > M.urgency(mk("b", "n", "c")), "being due makes a marker more pressing");
ok(M.urgency(mk("a", "n", "c", { type: "question", understanding: "unresolved" })) > M.urgency(mk("b", "n", "c", { mastery: 1 })), "an unresolved question beats a getting-it note");

// look at next
{
  const ms = [
    mk("calm", "n1", "c", { mastery: 1 }),
    mk("due1", "n2", "c", { due: true, dueAt: 5 }),
    mk("due0", "n2", "c", { due: true, dueAt: 1 }),
    mk("q", "n1", "c", { type: "question", understanding: "unresolved", mastery: 1 }),
    mk("done", "n4", "c", { mastery: 2, due: true }),
    mk("shut", "n3", "c", { closed: true }),
    mk("fresh", "n5", "c")
  ];
  const next = M.nextUp(ms, 5);
  ok(next.join() === "due0,q,fresh", `the most pressing come first, one to a note, never a settled one (${next})`);
  ok(M.nextUp(ms, 2).length === 2 && M.nextUp([], 5).length === 0, "the list is short, and empty when nothing is open");
  ok(JSON.stringify(M.nextUp(ms)) === JSON.stringify(M.nextUp([...ms].reverse())), "it doesn't depend on the order markers come in");
}

const nt = (id, course, since, title = id) => [id, { id, title, course, since }];

// grouping
{
  const notes = new Map([nt("n1", "bio", 5), nt("n2", "chem", 1), nt("n3", "bio", 9)]);
  const ms = [mk("a", "n1", "bio", { mastery: 2 }), mk("x", "n1", "bio", { closed: true }), mk("b", "n1", "bio"), mk("c", "n2", "chem"), mk("d", "n3", "bio"), mk("e", "n1", "bio", { due: true })];
  const g = M.group(ms, notes);
  ok(g.map(c => c.id).join() === "chem,bio" && g[1].notes.map(x => x.note.id).join() === "n1,n3", "courses and notes stand in the order they were first marked");
  ok(g[1].notes[0].markers.map(m => m.id).join() === "e,b,a,x", "a plant runs from open (most pressing first) through learned to closed out");
}

// names
ok(M.nameLines("Limits", 80, 12) === 1 && M.nameLines("Cell membranes and transport", 80, 12) === 3 && M.nameLines("word ".repeat(40).trim(), 80, 12) === 3, "a name takes one to three lines");

/* ---- the garden ---- */
const STAGES = [[1280, 664], [834, 1050], [390, 610], [375, 440], [430, 700], [667, 255], [507, 1000]];
const UPRIGHT = STAGES.filter(([w, h]) => h > w);
const make = (courses, perCourse, count) => {
  const ms = [], notes = new Map(); let k = 0;
  for (let c = 0; c < courses; c++) for (let j = 0; j < perCourse(c); j++) {
    const id = `c${c}n${j}`; notes.set(...nt(id, `c${c}`, c * 100 + j, ["Notes", "Photosynthesis", "Causes of the First World War", "Supercalifragilisticexpialidocious antidisestablishmentarianism"][(c + j) % 4]));
    for (let i = 0, n = count(c, j); i < n; i++) ms.push(mk(`m${k++}`, id, `c${c}`, { mastery: k % 3, due: k % 4 === 0, closed: k % 17 === 0, at: k }));
  }
  return { ms, notes };
};
const SETS = {
  "one marker": make(1, () => 1, () => 1), "one course": make(1, () => 6, (c, j) => 1 + j * 2), "three courses": make(3, () => 4, (c, j) => 2 + ((c + j) % 5) * 3),
  "ten courses": make(10, c => 1 + c % 3, (c, j) => 1 + (c * j) % 9), "45 notes, 540 markers": make(3, () => 15, () => 12), "a note with 60 markers": make(2, () => 3, (c, j) => c + j ? 4 : 60),
  "40 notes in one course": make(1, () => 40, (c, j) => 1 + j % 7)
};
const cross = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
for (const [label, { ms, notes }] of Object.entries(SETS)) for (const [w, h] of STAGES) {
  const g = M.garden(ms, notes, { w, h, bubble: 122 }), at = `${label} at ${w}×${h}`;
  assert(g.plants.length === notes.size && g.plants.reduce((t, p) => t + p.markers.length, 0) === ms.length, `${at}: everything is planted`);
  // the plant and the room for its name, as map.ts draws it
  const box = g.plants.map(p => M.plantBox(p)), name = g.plants.map(p => ({ x: p.x - p.slot / 2, y: p.y + 12, w: p.slot, h: M.nameLines(p.title, p.slot - 2 * M.namePad(p.title), g.name) * g.name * 1.14 }));
  g.plants.forEach((p, i) => {
    assert(box[i].x >= -0.5 && box[i].x + box[i].w <= w + 0.5 && name[i].x >= -0.5 && name[i].x + name[i].w <= w + 0.5 && box[i].y >= -0.5 && name[i].y + name[i].h <= g.h, `${at}: ${p.id} is inside the garden`);
    for (let j = 0; j < i; j++) assert(!cross(box[i], box[j]) && !cross(name[i], name[j]) && !cross(name[i], box[j]) && !cross(box[i], name[j]), `${at}: ${p.id} and ${g.plants[j].id} keep apart`);
    const label = g.hills.find(x => x.row === p.row && x.course === p.course);
    assert(name[i].y + name[i].h <= label.labelY - 7, `${at}: ${p.id}'s name clears its course's (${(label.labelY - 7 - name[i].y - name[i].h).toFixed(1)})`);
  });
  n++;
}
{
  const { ms, notes } = SETS["40 notes in one course"], g = M.garden(ms, notes, { w: 390, h: 640 });
  ok(g.rows === 10 && g.tall && g.hills.length === 10, `a long course wraps onto more rows, and the garden scrolls (${g.rows})`);
  const wide = M.garden(SETS["three courses"].ms, SETS["three courses"].notes, { w: 1280, h: 664, bubble: 122 });
  ok(wide.rows === 1 && !wide.tall && wide.roomy && wide.hills.length === 3, "a few courses share one ridge, with room for the bubble in the sky");
  const big = M.garden(SETS["a note with 60 markers"].ms, SETS["a note with 60 markers"].notes, { w: 1280, h: 664 });
  ok(big.plants[0].q >= 12 && big.plants[1].q > big.plants[0].q, "60 markers shrink their own plant, not the rest");
}
// an upright screen scrolls rather than shrinking its seals to specks
for (const [w, h] of UPRIGHT) for (const label of ["three courses", "ten courses", "45 notes, 540 markers", "a note with 60 markers", "40 notes in one course"]) {
  const { ms, notes } = SETS[label], g = M.garden(ms, notes, { w, h }), at = `${label} at ${w}×${h}`;
  if (!g.rolls) continue;
  const small = g.plants.filter(p => p.markers.length <= 20 && p.q < M.SEAL);
  assert(!small.length, `${at}: seals are at least ${M.SEAL}px (${small[0]?.q})`);
  const tip = r => Math.min(...g.plants.filter(p => p.row === r).map(p => M.plantBox(p).y)), end = r => g.hills.find(x => x.row === r).labelY;
  if (g.tall) for (let r = 1; r < g.rows; r++) assert(tip(r) - end(r - 1) < 60, `${at}: no wide band of bare hill above row ${r + 1} (${(tip(r) - end(r - 1)).toFixed(0)}px)`);
  // wherever the sun is, its plant and name are on screen when the map opens, and so is the start of what comes after
  for (const p of g.plants) {
    const y = M.opening(g, p, h), top = M.plantBox(p).y + y, foot = p.y + p.foot - 26 + y;
    assert(y <= 0 && y >= Math.min(0, h - g.h) - 0.5 && top >= 0 && (foot <= h + 0.5 || p.h + p.foot > h - 30), `${at}: the sun's plant ${p.id} is on screen (${top.toFixed(0)} to ${foot.toFixed(0)} of ${h})`);
    if (p.row < g.rows - 1 && p.h + p.foot + M.PEEK + 40 < h) assert(tip(p.row + 1) + y < h - 12, `${at}: the row after ${p.id}'s peeks in`);
  }
  n++;
}
// a plant keeps its place
for (const [w, h] of STAGES) {
  const { ms, notes } = SETS["45 notes, 540 markers"], place = g => JSON.stringify(g.plants.map(p => [p.id, p.x, p.y, p.q, p.h]));
  const was = place(M.garden(ms, notes, { w, h }));
  ok(place(M.garden(ms.map((m, i) => ({ ...m, mastery: (m.mastery + 1) % 3, closed: i % 5 === 0, due: !m.due })), notes, { w, h })) === was, `${w}×${h}: learning, closing out or falling due moves nothing`);
  ok(place(M.garden([...ms].reverse(), new Map([...notes].reverse()), { w, h })) === was, `${w}×${h}: the layout is the same whatever order things come in`);
}
{
  const { ms, notes } = SETS["three courses"], ids = g => g.plants.map(p => p.id).join();
  const more = new Map([...notes, nt("late", "c1", 999)]);
  const g = M.garden([...ms, mk("z", "late", "c1", { at: 999 })], more, { w: 1280, h: 664 });
  ok(ids(g).replace(",late", "") === ids(M.garden(ms, notes, { w: 1280, h: 664 })) && g.courses[1].plants.at(-1).id === "late", "a newly marked note joins the end of its hill, and the order of the rest stays");
}
{
  const big = make(5, () => 24, () => 5), t0 = process.hrtime.bigint();
  M.garden(big.ms, big.notes, { w: 1280, h: 664 });
  const t = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(t < 400, `laying out ${big.ms.length} markers in ${big.notes.size} notes is quick (${t.toFixed(0)} ms)`);
  ok(M.garden([], new Map(), { w: 1280, h: 664 }).plants.length === 0, "an empty garden is empty, not broken");
}

// opening a note up
for (const [w, h] of STAGES) for (const label of ["one marker", "three courses", "a note with 60 markers"]) {
  const { ms, notes } = SETS[label], g = M.garden(ms, notes, { w, h });
  for (const p of g.plants) {
    const { view, plant, words } = M.openUp(p, w, h), s = plant.spots.map(q => ({ x: (p.x + q.x) * view.k + view.x, y: (p.y + q.y) * view.k + view.y }));
    assert(plant.q * view.k >= 44 && words >= 70, `${label} at ${w}×${h}: every seal in ${p.id} is a finger wide`);
    assert(s[0].y - 22 >= 0 && s[0].y < h, `${label} at ${w}×${h}: the marker to look at first is on screen`);
    assert(s.every((a, i) => s.every((b, j) => i <= j || Math.hypot(a.x - b.x, a.y - b.y) >= 30)), `${label} at ${w}×${h}: seals keep apart`);
    assert(s.every(a => a.x > 22 && a.x < w - 22), `${label} at ${w}×${h}: nothing hangs off the side`);
  }
  n++;
}

// camera
{
  const box = { x: -500, y: -200, w: 1000, h: 400 };
  const v = M.fit(box, 1000, 600, 20);
  ok(Math.abs(v.k - 0.96) < 1e-9 && Math.abs(v.x - 500) < 1e-6 && Math.abs(v.y - 300) < 1e-6, "fit centres the map and fills the narrower side");
  const z = M.zoomAt(v, 2, 300, 200), w0 = M.toWorld(v, 300, 200), w1 = M.toWorld(z, 300, 200);
  ok(Math.abs(z.k - 1.92) < 1e-9 && Math.abs(w0.x - w1.x) < 1e-9 && Math.abs(w0.y - w1.y) < 1e-9, "zooming keeps the point under the finger still");
  ok(M.zoomAt(v, 1e6, 0, 0).k === M.MAX_K && M.zoomAt(v, 1e-9, 0, 0).k === M.MIN_K, "zoom stays within its limits");
  const lost = M.clampView({ k: 1, x: -5000, y: 9000 }, box, 1000, 600, 80);
  ok(box.x + box.w + lost.x >= 80 - 1e-9 && box.y + lost.y <= 600 - 80 + 1e-9, "panning can't lose the map off screen");
}

// what a tap lands on
{
  const { ms, notes } = SETS["three courses"], g = M.garden(ms, notes, { w: 1280, h: 664 });
  const p = g.plants[1], o = g.plants[3], at = { x: p.x + p.spots[0].x, y: p.y + p.spots[0].y };
  ok(M.hit(g, at.x + 2, at.y).marker === p.markers[0] && M.hit(g, at.x, at.y).note === p.id, "a tap on a seal finds the marker and its note");
  ok(M.hit(g, p.x, p.y + 20).note === p.id && !M.hit(g, p.x, p.y + 20).marker, "a tap on a name finds the note");
  ok(!M.hit(g, o.x, o.y - 20, 5, p).note, "with a note open, a tap elsewhere lands on nothing");
  ok(!M.hit(g, 1e5, 1e5, 10).note, "a tap on empty sky lands on nothing");
  const b = M.bubbleSpot(g, p, 270);
  ok(b.x >= 0 && b.x + 270 <= 1280 && b.y <= b.tip.y, "the bubble hangs over its plant, inside the screen");
}

console.log(`PASS: ${n} map model checks.`);
