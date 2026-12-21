/* The learning map's logic (src/home/mapModel.ts), without a browser: which markers are open and which are settled,
   the "look at next" walk, grouping by course and note, the packed layout (nothing overlaps, every marker inside its
   note, every note inside its course, the same every time, fast at 600 markers), the camera math, tap hits and arrow-key
   steps. Part of `npm test`. */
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
    mk("done", "n1", "c", { mastery: 2, due: true }),
    mk("shut", "n3", "c", { closed: true })
  ];
  const path = M.nextUp(ms, 5);
  ok(!path.includes("done") && !path.includes("shut"), "settled markers are never on the next-up path");
  ok(path[0] === "due0" && path[1] === "due1", "the most pressing come first, the earliest due before the later");
  ok(path.indexOf("q") < path.indexOf("calm"), "the walk keeps a note's markers together after its most pressing one");
  ok(M.nextUp(ms, 2).length === 2 && M.nextUp([], 5).length === 0, "the path is short, and empty when nothing is open");
  ok(JSON.stringify(M.nextUp(ms)) === JSON.stringify(M.nextUp([...ms].reverse())), "the path doesn't depend on the order markers come in");
}

// one badge per cluster on the whole map
{
  const noteOf = id => ({ a: "n1", b: "n1", c: "n2", d: "n1", e: "n3" })[id];
  const t = M.trailBadges(["a", "b", "d", "c", "e"], noteOf);
  ok(t.get("a") === "1·2·3" && t.get("b") === null && t.get("d") === null, "a cluster's trail stars share one badge, on the first, reading 1·2·3");
  ok(t.get("c") === "4" && t.get("e") === "5", "a cluster with one trail star keeps its own number");
  ok(M.trailBadges([], noteOf).size === 0, "no trail, no badges");
}

// grouping
{
  const notes = new Map([["n1", { id: "n1", title: "Cells", course: "bio" }], ["n2", { id: "n2", title: "Atoms", course: "chem" }], ["n3", { id: "n3", title: "Tissues", course: "bio" }]]);
  const ms = [mk("a", "n1", "bio", { mastery: 2 }), mk("b", "n1", "bio"), mk("c", "n2", "chem"), mk("d", "n3", "bio"), mk("e", "n1", "bio", { due: true })];
  const g = M.group(ms, notes);
  ok(g.map(c => c.id).join() === "bio,chem", "the biggest course comes first");
  ok(g[0].notes.map(x => x.note.id).join() === "n1,n3", "and inside it the biggest note");
  ok(g[0].notes[0].markers.map(m => m.id).join() === "e,b,a", "inside a note, open markers (most pressing first) come before settled ones");
}

// layout
const big = (() => {
  const ms = [], notes = new Map();
  let k = 0;
  for (let c = 0; c < 5; c++) for (let j = 0; j < 24; j++) {
    const nid = `c${c}n${j}`; notes.set(nid, { id: nid, title: `Note ${c}.${j}`, course: `c${c}` });
    const count = 1 + ((c * 7 + j * 3) % 9);
    for (let i = 0; i < count; i++) ms.push(mk(`m${k++}`, nid, `c${c}`, { mastery: k % 3, due: k % 4 === 0, closed: k % 17 === 0, at: k, links: k % 11 === 0 ? [`m${k - 3}`] : undefined }));
  }
  while (ms.length < 620) { const nid = "c0n0"; ms.push(mk(`m${k++}`, nid, "c0", { mastery: k % 3, at: k })); }
  return { ms, notes };
})();
{
  const t0 = process.hrtime.bigint();
  const a = M.layout(big.ms, big.notes);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(ms < 400, `laying out ${big.ms.length} markers in ${big.notes.size} notes is quick (${ms.toFixed(0)} ms)`);
  ok(a.marks.size === big.ms.length && a.notes.length === big.notes.size && a.courses.length === 5, "every marker, note and course has a place");
  const overlap = (list, gap) => { for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y) < list[i].r + list[j].r + gap - 0.01) return [list[i].id, list[j].id]; return null; };
  ok(!overlap(a.courses, 0), "no two courses overlap");
  ok(a.courses.every(c => !overlap(c.notes, 0)), "no two notes in a course overlap");
  ok(a.courses.every(c => c.notes.every(nn => Math.hypot(nn.x - c.x, nn.y - c.y) + nn.r <= c.r + 0.01)), "every note sits inside its course");
  ok(a.notes.every(nn => nn.markers.every(id => { const s = a.marks.get(id); return Math.hypot(s.x - nn.x, s.y - nn.y) + s.r <= nn.r + 0.01; })), "every marker sits inside its note");
  ok(a.notes.every(nn => { const d = nn.markers.map(id => a.marks.get(id)); for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) if (Math.hypot(d[i].x - d[j].x, d[i].y - d[j].y) < 8) return false; return true; }), "markers in a note keep apart");
  ok(a.notes.every(nn => { const o = nn.markers.filter(id => a.marks.get(id).open), s = nn.markers.filter(id => !a.marks.get(id).open); if (!o.length || !s.length) return true; const d = id => { const p = a.marks.get(id); return Math.hypot(p.x - nn.x, p.y - nn.y); }; return Math.max(...o.map(d)) <= Math.min(...s.map(d)) + 0.01; }), "open markers sit in a note's core, settled ones around them");
  ok(a.notes.every(nn => nn.open + nn.settled === nn.markers.length), "each note counts its open and settled markers");
  const b = a.bounds; ok(a.courses.every(c => c.x - c.r >= b.x - 0.01 && c.x + c.r <= b.x + b.w + 0.01 && c.y - c.r >= b.y - 0.01 && c.y + c.r <= b.y + b.h + 0.01), "the bounds hold the whole map");
  ok(b.w / b.h < 3.2 && b.h / b.w < 3.2, `the map stays roughly screen-shaped (${b.w.toFixed(0)} × ${b.h.toFixed(0)})`);
  const again = M.layout([...big.ms].reverse(), big.notes);
  ok([...a.marks].every(([id, s]) => { const t = again.marks.get(id); return Math.abs(t.x - s.x) < 1e-6 && Math.abs(t.y - s.y) < 1e-6; }), "the layout is the same every time, whatever order the markers come in");
  const tall = M.layout(big.ms, big.notes, undefined, 0.6), wide = M.layout(big.ms, big.notes, undefined, 1.8);
  ok(tall.bounds.h > tall.bounds.w && wide.bounds.w > wide.bounds.h, `the map takes the screen's shape: tall on a phone (${tall.bounds.w.toFixed(0)} × ${tall.bounds.h.toFixed(0)}), wide on a laptop (${wide.bounds.w.toFixed(0)} × ${wide.bounds.h.toFixed(0)})`);
  ok(!overlap(tall.courses, 0) && tall.courses.every(c => !overlap(c.notes, 0)), "and nothing overlaps either way");
  const one = M.layout([mk("solo", "n", "c")], new Map([["n", { id: "n", title: "x", course: "c" }]]));
  ok(one.marks.size === 1 && one.bounds.w > 0, "a single marker still gets a map");
  ok(M.layout([], new Map()).notes.length === 0, "an empty map is empty, not broken");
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
  const s = M.fitSpot({ x: 100, y: 100, r: 50 }, 390, 400, 20);
  ok(Math.abs(100 * s.k + s.x - 195) < 1e-6 && Math.abs(100 * s.k + s.y - 200) < 1e-6, "zooming to a note centres it");
}

// taps and arrow keys
{
  const notes = new Map([["n1", { id: "n1", title: "A", course: "c" }], ["n2", { id: "n2", title: "B", course: "c" }]]);
  const ms = [mk("a", "n1", "c"), mk("b", "n1", "c"), mk("c", "n2", "c")];
  const a = M.layout(ms, notes);
  const pa = a.marks.get("a"), n2 = a.notes.find(x => x.id === "n2");
  ok(M.hit(a, pa.x + 2, pa.y, 10, new Set(["a", "b"])).marker === "a", "a tap on a marker in the open note lands on that marker");
  ok(!M.hit(a, pa.x, pa.y, 10, null).marker && M.hit(a, pa.x, pa.y, 10, null).note === "n1", "at the overview a tap lands on the note, not a marker");
  ok(M.hit(a, n2.x, n2.y, 10, new Set(["a", "b"])).note === "n2", "a tap on another note lands on that note");
  ok(!M.hit(a, 1e5, 1e5, 10, null).note, "a tap on empty space lands on nothing");
  const pts = [{ id: "r", x: 10, y: 0 }, { id: "far", x: 50, y: 1 }, { id: "d", x: 0, y: 10 }, { id: "diag", x: 8, y: 30 }];
  ok(M.step({ x: 0, y: 0 }, pts, "right") === "r" && M.step({ x: 0, y: 0 }, pts, "down") === "d", "arrow keys move to the nearest point that way");
  ok(M.step({ x: 0, y: 0 }, pts, "left") === null && M.step({ x: 0, y: 0 }, pts, "up") === null, "and nowhere when nothing lies that way");
}

console.log(`PASS: ${n} map model checks.`);
