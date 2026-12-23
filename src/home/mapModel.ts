/* The learning map's logic, kept free of the DOM and the store so it can be tested on its own (tests/map-model.cjs):
   which markers are still open and which are settled, the few to look at next, where every hill, plant and seal stands,
   and the camera math for zooming and panning. */

/** One marker, with only what the map needs. */
export type MapMarker = {
  id: string; note: string; course: string; type: string;
  mastery: number; due: boolean; dueAt: number; closed: boolean;
  understanding?: string | null; at: number; text: string;
};
/** One note, with only what the map needs. `since` is when it was first marked: notes stand in that order, so a new one
    joins at the end and nothing already planted moves. */
export type MapNote = { id: string; title: string; course: string; since: number };

/** A seal's place: its centre and size in map units, which side of the stem it's on (0 is the tip). */
export type Spot = { x: number; y: number; s: number; side: -1 | 0 | 1 };
/** A plant, drawn around its foot at (x, y). `markers` runs from the tip down: the most pressing first. */
export type Plant = {
  id: string; course: string; title: string; x: number; y: number; row: number; slot: number; foot: number;
  q: number; bend: number; h: number; stem: string; twigs: string; spots: Spot[];
  markers: string[]; open: number; settled: number; due: number;
};
/** A course's stretch of ground in one row. A course with many notes has several. */
export type Hill = { course: string; row: number; x0: number; x1: number; path: string; far: string | null; labelY: number };
export type Garden = {
  w: number; h: number; rows: number; rowH: number; q: number; name: number; foot: number;
  hills: Hill[]; plants: Plant[]; courses: { id: string; plants: Plant[]; count: number; open: number; due: number }[];
  /** One row with sky to spare: the bubble hangs over its plant. Otherwise it goes in the header. */
  roomy: boolean;
  /** Several rows on an upright screen: every row is as tall as what grows in it. */
  rolls: boolean;
  /** Taller than the screen: the map scrolls. */
  tall: boolean;
};
export type View = { x: number; y: number; k: number };
export type Box = { x: number; y: number; w: number; h: number };

/** Settled means the student is done with it for now: closed out, mastered, or marked understood. A question still
    marked unresolved stays open whatever its mastery says. Everything else is open. */
export function isOpen(m: MapMarker) {
  if (m.closed) return false;
  if (m.understanding === "unresolved") return true;
  if (m.mastery >= 2 || m.understanding === "understood") return false;
  return true;
}

/** How much an open marker wants looking at: due for recall, still unsure, an unresolved question. Settled ones score 0. */
export function urgency(m: MapMarker) {
  if (!isOpen(m)) return 0;
  return 1 + (m.due ? 3 : 0) + (m.mastery === 0 ? 2 : m.mastery === 1 ? 1 : 0) + (m.understanding === "unresolved" ? 2 : 0) + (m.type === "question" ? 1 : 0);
}

const byUrgency = (a: MapMarker, b: MapMarker) => urgency(b) - urgency(a) || (a.due && b.due ? a.dueAt - b.dueAt : 0) || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The few to look at next, most pressing first and one to a note, so each number stands on its own plant. */
export function nextUp(all: MapMarker[], n = 5): string[] {
  const out: MapMarker[] = [], seen = new Set<string>();
  for (const m of all.filter(isOpen).sort(byUrgency)) {
    if (seen.has(m.note)) continue;
    seen.add(m.note); out.push(m);
    if (out.length === n) break;
  }
  return out.map(m => m.id);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Course → note → markers, courses and notes in the order they were first marked. Nothing about a marker's status
    changes that order. A note's markers run open (most pressing first), then learned, then closed out: tip to foot. */
export function group(all: MapMarker[], notes: Map<string, MapNote>) {
  const byNote = new Map<string, MapMarker[]>();
  for (const m of all) { const l = byNote.get(m.note); if (l) l.push(m); else byNote.set(m.note, [m]); }
  const courses = new Map<string, { id: string; notes: { note: MapNote; markers: MapMarker[] }[] }>();
  for (const [nid, ms] of byNote) {
    const note = notes.get(nid) || { id: nid, title: "", course: ms[0].course, since: Math.min(...ms.map(m => m.at)) };
    const rank = (m: MapMarker) => (m.closed ? 2 : isOpen(m) ? 0 : 1);
    const markers = [...ms].sort((a, b) => rank(a) - rank(b) || (rank(a) ? b.at - a.at || cmp(a.id, b.id) : byUrgency(a, b)));
    if (!courses.has(note.course)) courses.set(note.course, { id: note.course, notes: [] });
    courses.get(note.course)!.notes.push({ note, markers });
  }
  const out = [...courses.values()];
  for (const c of out) c.notes.sort((a, b) => a.note.since - b.note.since || cmp(a.note.id, b.note.id));
  return out.sort((a, b) => a.notes[0].note.since - b.notes[0].note.since || cmp(a.id, b.id));
}

/* ---------- The garden ---------- */

/** The narrowest a plant's plot gets: room for a word like "Photosynthesis" at 11px. */
export const PLOT = 84;
const NAME_LINES = 3;
const longest = (title: string) => Math.max(...title.split(/\s+/).map(w => w.length));
/** Air on each side of a name, so neighbours don't run together. A long word needs all the room there is. */
export const namePad = (title: string) => { const n = longest(title); return n > 16 ? 4 : n > 11 ? 1 : 5; };
/** How many lines a name takes in `w` pixels, guessing on the safe side. */
export function nameLines(title: string, w: number, size: number) {
  const most = Math.max(1, Math.floor(w / (size * 0.56)));
  let lines = 1, at = 0;
  for (const word of title.split(/\s+/)) {
    if (at && at + 1 + word.length > most) { lines++; at = 0; }
    at += (at ? 1 : 0) + word.length;
    if (at > most) { lines += Math.ceil(at / most) - 1; at %= most; }
  }
  return Math.min(NAME_LINES, lines);
}
/** The least a seal measures on an upright screen with several rows, and how much of the next row shows at the bottom. */
export const SEAL = 21.5, PEEK = 28;
/** About the least height a row can do with. */
const LEAST = 190;

/** A number from 0 to 1 that is always the same for the same note, for the lean of its stem. */
export function lean(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** One plant around its foot (0, 0). `per` is how many seals hang on each side at one height: a note with a great many
    markers grows bushier instead of taller. */
export function grow(ids: string[], openCount: number, q: number, per: number, gap: number, bend: number, flip: boolean) {
  const n = ids.length, levels = Math.ceil((n - 1) / (2 * per)), step = q * gap, h = step * levels + q * 0.95;
  const at = (t: number) => ({ x: bend * (t * t - 0.55 * t), y: -h * t });
  const tip = at(1), spots: Spot[] = [], f = (v: number) => v.toFixed(1);
  let twigs = "";
  // from the foot up, so the tip is always the first marker in the list
  for (let k = 0; k < n; k++) {
    const m = n - 1 - k;
    if (k === n - 1) { spots[m] = { ...tip, s: q * 1.04, side: 0 }; break; }
    const level = Math.floor(k / (2 * per)), col = Math.floor((k % (2 * per)) / 2), side = (k % 2 === 0) === flip ? 1 : -1;
    const t = (q * 0.62 + level * step + (side > 0 ? step * 0.3 : 0)) / h, p = at(t), b = at(Math.max(0, t - (q * 0.3) / h));
    const x = p.x + side * q * (0.74 + col), y = p.y - col * q * 0.1;
    spots[m] = { x, y, s: q * (m < openCount ? 0.92 : 0.8), side };
    twigs += `M${f(b.x)} ${f(b.y)}Q${f(b.x + side * q * 0.5)} ${f(b.y)} ${f(x)} ${f(y)}`;
  }
  return { h, spots, twigs, stem: `M0 6Q${f(-bend * 0.275)} ${f(-h * 0.5)} ${f(tip.x)} ${f(tip.y)}` };
}
/** Height of a plant above its foot, in seals, badge aside. */
const tallness = (n: number, per: number, gap: number) => Math.ceil((n - 1) / (2 * per)) * gap + 1.47;
const spread = (per: number) => 2.6 + 2 * (per - 1);

/** Lays the garden out for a stage of w × h pixels. Each course is a hill and each note a plot on it. All the courses
    stand on one ridge if they fit, and otherwise a row each (small ones share); a course too big for one row takes several. Where a plant stands depends only on the notes there are
    and the size of the stage, never on how its markers are doing. `bubble` is the height to keep free for the bubble. */
export function garden(all: MapMarker[], notes: Map<string, MapNote>, o: { w: number; h: number; left?: number; right?: number; bottom?: number; bubble?: number; oneRow?: boolean }): Garden {
  const left = o.left || 0, right = o.right || 0, W = Math.max(PLOT, o.w - left - right);
  const fits = Math.max(1, Math.floor(W / PLOT));
  type Group = ReturnType<typeof group>[number];
  type Row = { parts: { g: Group; notes: Group["notes"] }[]; n: number; full: boolean };
  const groups = group(all, notes), count = groups.reduce((t, g) => t + g.notes.length, 0);
  // everyone on one ridge if they fit; otherwise a hill to a row, unless that would make a short garden a long one
  const each = groups.reduce((t, g) => t + Math.ceil(g.notes.length / fits), 0), apart = !o.oneRow && count > fits && each * LEAST <= o.h * 1.15;
  const share = (cap: number) => {
    const rows: Row[] = [];
    for (const g of groups) {
      if (g.notes.length > fits && !o.oneRow) {
        for (let i = 0; i < g.notes.length; i += fits) rows.push({ parts: [{ g, notes: g.notes.slice(i, i + fits) }], n: fits, full: true });
        continue;
      }
      let r = rows[rows.length - 1];
      if (!r || r.full || apart || (!o.oneRow && r.n + g.notes.length > cap)) rows.push(r = { parts: [], n: 0, full: false });
      r.parts.push({ g, notes: g.notes }); r.n += g.notes.length;
    }
    return rows;
  };
  // courses that share are spread evenly: as few plants to a row as still makes the same number of rows
  let rows = share(fits);
  for (let cap = fits - 1; cap > 0; cap--) { const r = share(cap); if (r.length > rows.length) break; rows = r; }
  const R = Math.max(1, rows.length), slotOf = (r: Row) => W / (r.n + (r.full ? 0 : 0.3));
  const slim = rows.length ? Math.min(...rows.map(slotOf)) : W;
  // names as large as the narrowest plot takes without breaking a word (only one longer than 16 letters is ever broken)
  const word = Math.max(8, ...groups.flatMap(g => g.notes.flatMap(n => n.note.title.split(/\s+/).map(w => Math.min(16, w.length)))));
  const rolls = R > 1 && o.h > o.w;
  const name = Math.max(11, Math.min(rolls ? 16 : 24, rolls ? 16 : (o.h / R) * 0.055, slim * (rolls ? 0.13 : 0.138), slim / (word * 0.57)));
  const wave = R === 1 && o.h > 480 ? 20 : 7, bottom = o.bottom || 0, label = R === 1 ? 41 : rolls ? 43 : 39;
  const footFor = (r: Row, slot: number) => label + Math.max(1, ...r.parts.flatMap(p => p.notes.map(n => nameLines(n.note.title, slot - 2 * namePad(n.note.title), name)))) * name * 1.14 + wave;
  const foot = Math.max(label + name * 1.14 + wave, ...rows.map(r => footFor(r, slim)));
  const least = foot + 118, rowH = Math.max((o.h - bottom) / R, R === 1 ? 0 : least);
  const bubble = o.bubble || 0, roomy = R === 1 && bubble > 0 && rowH - foot - bubble > 230;
  const sky = rolls ? o.h * 0.8 : rowH - foot - wave - 14 - (roomy ? bubble : 0); // what a plant can fill

  // One seal size for the whole garden, so a taller plant always means more markers. Only a note with a great many shrinks its own.
  const cap = Math.min(104, sky * 0.34), wide = Math.min(cap, slim / spread(1));
  const best = (n: number, top: number) => {
    let q = 0, per = 1;
    for (let p = 1; p <= (n > 20 ? 5 : 1); p++) { const v = Math.min(top, slim / spread(p), sky / tallness(n, p, 1.02)); if (v > q * (p === 1 ? 1 : 1.15)) { q = v; per = p; } }
    return { q, per };
  };
  const sizes = groups.flatMap(g => g.notes.map(n => n.markers.length)), usual = sizes.filter(n => n <= 20);
  let q = Math.min(...(usual.length ? usual : sizes.length ? sizes : [1]).map(n => best(n, wide).q));
  // An upright screen scrolls rather than shrinking its seals: they fill the screen if they can, and never go below SEAL.
  const feet = rows.map(r => (rolls ? footFor(r, slotOf(r)) : foot)), HEAD = 18, GAP = 1.1;
  const reach = (r: Row, q: number) => Math.max(...r.parts.flatMap(p => p.notes.map(n => { const z = best(n.markers.length, q); return tallness(n.markers.length, z.per, GAP) * z.q; })));
  const heights = (q: number) => rows.map((r, i) => reach(r, q) + feet[i] + wave + HEAD), sum = (l: number[]) => l.reduce((t, v) => t + v, 0);
  if (rolls) {
    const most = Math.min(44, wide), room = o.h - bottom;
    q = Math.min(most, SEAL * Math.min(1.25, Math.max(1, o.w / 480)));
    while (q < most && sum(heights(q + 0.5)) <= room) q += 0.5;
    // The bottom of the screen shouldn't cut a row off at its names, or fall just where a row ends, which would look like the
    // end of the garden. Take the largest size, up to a little more, where the first screen ends on whole rows with the next peeking in.
    const cut = (q: number) => { let top = 0; return heights(q).some((h, i) => { const names = top + h - feet[i] - (h - feet[i]) / 2; top += h; return room > names && room < top + HEAD + PEEK; }); };
    if (sum(heights(q)) > room) for (let t = Math.min(most, q * 1.15); t >= q; t -= 0.25) if (!cut(t)) { q = t; break; }
  }
  const tops = [0], own = rolls ? heights(q) : rows.map(() => rowH), over = rolls ? Math.max(0, o.h - bottom - sum(own)) / R : 0;
  for (const h of own) tops.push(tops[tops.length - 1] + h + over);
  const total = Math.max(rowH, tops[tops.length - 1]);
  const plan = new Map(sizes.map(n => [n, best(n, q)]));
  const loose = rolls ? GAP : Math.max(1.02, Math.min(1.27, ...[...plan].map(([n, p]) => { const lv = Math.ceil((n - 1) / (2 * p.per)); return lv ? (sky / p.q - 1.47) / lv : 9; })));

  const hills: Hill[] = [], plants: Plant[] = [];
  rows.forEach((r, ri) => {
    const slot = slotOf(r), bot = tops[ri + 1], foot = feet[ri], x0 = left + (W - slot * r.n) / 2;
    const ground = (x: number) => bot - foot - wave * Math.sin((x / o.w) * 5.2 + ri * 2.1 + 0.5);
    let i = 0;
    const spans = r.parts.map((p, k) => {
      const a = x0 + i * slot; i += r.full ? r.n : p.notes.length;
      const b = x0 + i * slot, m = (a + b) / 2, edge = ((b - a) / 2) * 0.94, first = k === 0, last = k === r.parts.length - 1;
      return { p, a, b, y: (x: number) => ground(x) + Math.min(Math.max(0, first && x < m || last && x > m ? 0 : Math.abs(x - m) - edge) ** 1.35 * 0.17, R > 1 ? foot + wave - 6 : Infinity) };
    });
    // the ground runs on past the screen's edges, so zooming in beside one never shows where it stops
    const line = (y: (x: number) => number) => { let d = `M${-o.w} ${(y(-o.w)).toFixed(1)}`; for (let x = -o.w + 14; x < 2 * o.w + 14; x += x > -20 && x < o.w + 20 ? 14 : 60) d += `L${x.toFixed(0)} ${y(x).toFixed(1)}`; return d + `V${(total + o.h * 2).toFixed(0)}H${-o.w}Z`; };
    spans.forEach(({ p, a, b, y }, k) => {
      hills.push({ course: p.g.id, row: ri, x0: a, x1: b, path: line(y), far: wave > 7 ? line(x => y(x) - 46 - 30 * Math.sin(x / 170 + k * 2)) : null, labelY: bot - (R === 1 ? 13 : 11) });
      p.notes.forEach(({ note, markers }, j) => {
        const x = a + (j + 0.5) * slot, z = plan.get(markers.length)!, openCount = markers.filter(isOpen).length;
        const most = Math.max(0, Math.min(slot * 0.2, (slot / 2 - z.q * (spread(z.per) / 2 - 0.1)) / 0.45)), l = lean(note.id);
        const g = grow(markers.map(m => m.id), openCount, z.q, z.per, loose, (l - 0.5) * 2 * Math.min(most, 46), l * 97 % 1 > 0.5);
        plants.push({ id: note.id, course: p.g.id, title: note.title, x, y: Math.min(...spans.map(s => s.y(x))) + 5, row: ri, slot, foot, q: z.q, bend: (l - 0.5) * 2 * Math.min(most, 46), ...g,
          markers: markers.map(m => m.id), open: openCount, settled: markers.length - openCount, due: markers.filter(m => m.due && !m.closed).length });
      });
    });
  });
  const courses = groups.map(g => {
    const ps = plants.filter(p => p.course === g.id), sum = (f: (p: Plant) => number) => ps.reduce((t, p) => t + f(p), 0);
    return { id: g.id, plants: ps, count: sum(p => p.markers.length), open: sum(p => p.open), due: sum(p => p.due) };
  });
  return { w: o.w, h: total + bottom, rows: R, rowH: total / R, q, name, foot, hills, plants, courses, roomy, rolls, tall: total + bottom > o.h + 1 };
}

/** The box a plant takes up, seals and all, without its name. */
export function plantBox(p: Plant): Box {
  const x0 = Math.min(...p.spots.map(s => s.x - s.s / 2)), x1 = Math.max(...p.spots.map(s => s.x + s.s / 2)), y0 = Math.min(...p.spots.map(s => s.y - s.s / 2));
  return { x: p.x + x0, y: p.y + y0, w: x1 - x0, h: -y0 };
}

/** The least a seal's button measures on screen once its note is open: a finger's 44px, and two lines of words beside it. */
export const TARGET = 52;
/** The space under an open plant for its name, in pixels. */
const OPEN_FOOT = 66;

/** A note opened up: how far to zoom, where to look, and (for a bushy one) its seals on one long stem, so each has room for
    its words beside it. The top of the plant comes first when it is taller than the stage. `words` is the width in pixels
    left for the words on each side. */
export function openUp(p: Plant, vw: number, vh: number): { view: View; plant: Plant; words: number; lines: number; box: Box } {
  // on a narrow screen the words get their room in height instead
  const slim = vw < 560, gap = slim ? 1.62 : 1.27;
  const plant = slim || p.spots.some(s => Math.abs(s.x) > p.q * 1.4) ? { ...p, ...grow(p.markers, p.open, p.q, 1, gap, slim ? 0 : p.bend * 0.3, false) } : p;
  const up = plant.h + plant.q * 0.6, k = Math.max(TARGET / plant.q, Math.min((slim ? 56 : 84) / plant.q, (vh - OPEN_FOOT - 20) / up));
  const spare = vh - OPEN_FOOT - up * k;
  const y = spare >= 0 ? vh - OPEN_FOOT - spare * 0.3 : up * k + 12; // where the foot goes
  const sides = plant.spots.filter(s => s.side === plant.spots[1]?.side).map(s => s.y), step = sides.length > 1 ? (sides[1] - sides[0]) * k : 90;
  return { view: { k, x: vw / 2 - p.x * k, y: y - p.y * k }, plant, words: Math.max(70, Math.min(250, vw / 2 - 1.28 * plant.q * k - 10)), lines: Math.min(4, Math.max(2, Math.floor((step - 17) / 15.7))),
    box: { x: p.x - vw / 2 / k, y: p.y - up, w: vw / k, h: up + OPEN_FOOT / k } };
}

/** The top of the bubble's stem: clear of every plant the bubble would otherwise sit on. */
export function bubbleSpot(g: Garden, p: Plant, bw: number, pad = 12): { x: number; y: number; tip: { x: number; y: number } } {
  const tip = { x: p.x + p.spots[0].x, y: p.y + p.spots[0].y - p.spots[0].s / 2 };
  const x = Math.min(g.w - bw - pad, Math.max(pad, tip.x - bw / 2));
  let y = tip.y - 12;
  for (const o of g.plants) { const b = plantBox(o); if (o !== p && b.x < x + bw + 8 && b.x + b.w > x - 8) y = Math.min(y, b.y - 22); }
  return { x, y, tip };
}

/** How far down a long garden opens: at the top if the sun's plant is on that first screen, otherwise around the plant, with
    the row after it peeking in when there's room for both. */
export function opening(g: Garden, sun: Plant | null, h: number): number {
  if (!g.tall || !sun) return 0;
  if (!g.rolls) return sun.y + g.foot < h ? 0 : Math.min(0, Math.max(h - g.h, h / 2 - (sun.y - sun.h / 2)));
  const top = sun.y - sun.h - sun.q * 0.6, end = sun.y + sun.foot - 26;
  const next = Math.min(Infinity, ...g.plants.filter(p => p.row === sun.row + 1).map(p => p.y - p.h - p.q * 0.6));
  const y = Math.min(end <= h ? 0 : h / 2 - (top + end) / 2, h - PEEK * 0.6 - next);
  return Math.min(0, Math.max(h - g.h, 14 - top, y));
}

/* ---------- The camera: screen = world × k + (x, y) ---------- */

export const MIN_K = 0.05, MAX_K = 8;
const clampK = (k: number, min = MIN_K, max = MAX_K) => Math.min(max, Math.max(min, k));

/** The view that shows this box whole, centred, with `pad` pixels to spare around it. */
export function fit(box: Box, vw: number, vh: number, pad = 24, maxK = 2.2): View {
  const k = clampK(Math.min((vw - 2 * pad) / Math.max(1, box.w), (vh - 2 * pad) / Math.max(1, box.h)), MIN_K, maxK);
  return { k, x: vw / 2 - (box.x + box.w / 2) * k, y: vh / 2 - (box.y + box.h / 2) * k };
}

/** Zooms by `factor` keeping the screen point (px, py) still, as a pinch or a scroll wheel should. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = clampK(v.k * factor);
  const f = k / v.k;
  return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
}

/** Keeps at least `keep` pixels of the map on screen, so it can't be flung away and lost. */
export function clampView(v: View, box: Box, vw: number, vh: number, keep = 80): View {
  const l = box.x * v.k + v.x, r = (box.x + box.w) * v.k + v.x, t = box.y * v.k + v.y, b = (box.y + box.h) * v.k + v.y;
  let { x, y } = v;
  if (r < keep) x += keep - r; else if (l > vw - keep) x -= l - (vw - keep);
  if (b < keep) y += keep - b; else if (t > vh - keep) y -= t - (vh - keep);
  return { k: v.k, x, y };
}

export const toWorld = (v: View, px: number, py: number) => ({ x: (px - v.x) / v.k, y: (py - v.y) / v.k });

/** What a tap at map point (x, y) lands on: the nearest seal within `reach` (map units) of the allowed plant, else the plant
    whose plot holds the point, else nothing. */
export function hit(g: Garden, x: number, y: number, reach = 0, only?: Plant | null): { marker?: string; note?: string } {
  let best = "", bestD = Infinity;
  for (const p of only ? [only] : g.plants) p.spots.forEach((s, i) => {
    const d = Math.hypot(p.x + s.x - x, p.y + s.y - y) - s.s / 2;
    if (d < bestD) { bestD = d; best = p.markers[i]; }
  });
  const on = only || g.plants.find(p => Math.abs(p.x - x) <= p.slot / 2 && y >= p.y - p.h - p.q && y <= p.y + p.foot);
  if (best && bestD <= reach) return { marker: best, note: (only || g.plants.find(p => p.markers.includes(best)))!.id };
  return on && !only ? { note: on.id } : {};
}
