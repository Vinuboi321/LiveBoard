/* The learning map's logic, kept free of the DOM and the store so it can be tested on its own (tests/map-model.cjs):
   what to look at next, where every star, constellation and course stands in the sky, how a note is laid out once it's
   opened, and what a tap lands on.

   A note is one strand through its markers, left to right in the order they stand on the page. Which way it leans and
   bends comes from the note's id, and every strand is put where it has the most empty sky around it. Nothing about how a
   marker is going is used, so nothing moves when one is learned, and the same notes always give the same sky. */

/** One marker, with only what the map needs. `place` is where it stands in its note, first to last. `weight` is how much
    has been written on it and linked to it: a marker with more in it is a slightly bigger star. */
export type MapMarker = {
  id: string; note: string; course: string; type: string;
  mastery: number; due: boolean; dueAt: number; closed: boolean;
  understanding?: string | null; at: number; text: string; place: number; weight: number;
};
/** One note, with only what the map needs. `since` is when it was first marked. */
export type MapNote = { id: string; title: string; course: string; since: number };
/** A link the student made: marker to marker, or marker to a whole note. `page` is a page grown from the marker. */
export type MapLink = { a: string; b?: string; note?: string; page?: boolean };

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Star = Pt & { id: string };
/** A note's constellation: its stars in order, its name's box, and the box around both. */
export type Con = { id: string; course: string; title: string; box: Box; name: Box; stars: Star[] };
export type Patch = { id: string; box: Box; label: Pt; cons: Con[] };
/** `step` is the distance between neighbouring stars. `tall`: the sky is taller than the screen and scrolls. */
export type Sky = { w: number; h: number; step: number; size: number; tall: boolean; labelTop: boolean; patches: Patch[] };

/** Open means there's still something to do: not closed out, not mastered or marked understood. A question still marked
    unresolved stays open whatever its mastery says. */
export function isOpen(m: MapMarker) {
  if (m.closed) return false;
  if (m.understanding === "unresolved") return true;
  return m.mastery < 2 && m.understanding !== "understood";
}
/** A learned star is fully lit: mastered, or closed out. */
export const isLearned = (m: MapMarker) => m.closed || m.mastery >= 2;

/** How much an open marker wants looking at: due for recall, still unsure, an unresolved question. Settled ones score 0. */
export function urgency(m: MapMarker) {
  if (!isOpen(m)) return 0;
  return 1 + (m.due ? 3 : 0) + (m.mastery === 0 ? 2 : m.mastery === 1 ? 1 : 0) + (m.understanding === "unresolved" ? 2 : 0) + (m.type === "question" ? 1 : 0);
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** The one marker to look at next, or null when nothing is open. */
export function nextUp(all: MapMarker[]): string | null {
  const [m] = all.filter(isOpen).sort((a, b) => urgency(b) - urgency(a) || (a.due && b.due ? a.dueAt - b.dueAt : 0) || a.at - b.at || cmp(a.id, b.id));
  return m ? m.id : null;
}

/** Course, note, markers: courses and notes in the order they were first marked, markers as they stand in the note.
    Nothing about a marker's status changes that order. */
export function group(all: MapMarker[], notes: Map<string, MapNote>) {
  const byNote = new Map<string, MapMarker[]>();
  for (const m of all) { const l = byNote.get(m.note); if (l) l.push(m); else byNote.set(m.note, [m]); }
  const courses = new Map<string, { id: string; notes: { note: MapNote; markers: MapMarker[] }[] }>();
  for (const [id, ms] of byNote) {
    const note = notes.get(id) || { id, title: "", course: ms[0].course, since: Math.min(...ms.map(m => m.at)) };
    if (!courses.has(note.course)) courses.set(note.course, { id: note.course, notes: [] });
    courses.get(note.course)!.notes.push({ note, markers: ms.sort((a, b) => a.place - b.place || a.at - b.at || cmp(a.id, b.id)) });
  }
  const out = [...courses.values()];
  for (const c of out) c.notes.sort((a, b) => a.note.since - b.note.since || cmp(a.note.id, b.note.id));
  return out.sort((a, b) => a.notes[0].note.since - b.notes[0].note.since || cmp(a.id, b.id));
}

/* ---------- a constellation ---------- */

/** Numbers from 0 to 1 that are always the same for the same words. */
export function seeded(key: string) {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) { h = Math.imul(h ^ key.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** `n` stars in steps, as one loose strand that drifts to the right and never doubles back on itself. Each note bends its
    own way. A note with more stars than `most` folds: back under itself, a good way below. */
export function strand(id: string, n: number, most = n): Pt[] {
  const r = seeded(id), phase = r() * 6.3, turn = 0.65 + r() * 0.75, sway = 0.42 + r() * 0.26, pts: Pt[] = [];
  let x = 0, y = 0;
  for (let k = 0; k < n; k++) {
    const row = Math.floor(k / most), i = k % most, back = row % 2 ? -1 : 1;
    if (most < n) { pts.push({ x: (back > 0 ? i : most - 1 - i) + 0.24 * (r() - 0.5), y: row * 1.9 + 0.34 * Math.sin(phase + k * turn) }); continue; }
    pts.push({ x, y });
    const a = sway * Math.sin(phase + k * turn) + 0.3 * (r() - 0.5), d = 0.88 + 0.3 * r();
    x += d * Math.cos(a); y += d * Math.sin(a);
  }
  return pts;
}

/** How many lines a name takes in `w` pixels (two at most), and how wide it comes out, guessing on the safe side and
    leaving room for its tick. */
export function nameSize(title: string, w: number, size: number) {
  const one = title.length * size * 0.56 + 18;
  return one <= w ? { lines: 1, w: one } : { lines: 2, w };
}

/* ---------- the whole sky ---------- */
const NAME_GAP = 16, LABEL = 42;
/** The margin inside a patch: slimmer in a slim one, so names keep their words whole. */
const edge = (w: number) => Math.max(8, Math.min(24, w * 0.08));
export type SkyOptions = {
  w: number; h: number;
  /** Steps to try, closest and widest. Fingers need at least TAP between stars. */
  min?: number; max?: number;
  /** The empty sky wanted around every strand. */
  air?: number;
  /** Only a note with more stars than this may fold back under itself; the sky grows taller for the rest. */
  fold?: number;
  /** The size of a note's name. */
  name?: number;
  /** The narrowest patch of sky a course gets before courses go on a second row. */
  patch?: number;
};
export const TAP = 54;
/** How far a strand leans, from climbing steeply to falling steeply, always reading left to right. */
const LEANS = [-80, -66, -52, -38, -24, -12, 0, 12, 24, 38, 52, 66, 80].map(a => a * Math.PI / 180);

type Item = { id: string; title: string; ids: string[] };
type Look = { pts: Pt[]; name: Box; marks: Pt[]; w: number; h: number; lean: number };
type Put = Look & { x: number; y: number };

/** The ways one note can lie: every lean, and folded when it's too long to stretch out. Each fits in w × h. */
function looks(it: Item, step: number, size: number, w: number, h: number, fold: number): Look[] {
  const out: Look[] = [], n = it.ids.length, label = nameSize(it.title, Math.min(170, w), size), nw = label.w, nh = label.lines * size * 1.25, own = (seeded(it.id + "lean")() - 0.5) * 0.2;
  for (let most = n; !out.length && (most === n || (n > fold && most > 2)); most = most === n ? Math.min(n - 1, Math.ceil(n / 2)) : most - 1) {
    const base = strand(it.id, n, most), folded = most < n;
    for (const l of folded ? LEANS.slice(4, 9) : LEANS) {
      const a = (folded ? l * 0.6 : l) + own, c = Math.cos(a) * step, s = Math.sin(a) * step, pts = base.map(p => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
      const low = pts.reduce((a, b) => (b.y > a.y ? b : a)), sx0 = Math.min(...pts.map(p => p.x)), sx1 = Math.max(...pts.map(p => p.x));
      // the name goes under the lowest star, nudged in so it doesn't stick out past the strand
      let nx = Math.min(Math.max(low.x - nw / 2, sx0 - 14), Math.max(sx0 - 14, sx1 + 14 - nw));
      if (sx1 - sx0 + 28 < nw) nx = (sx0 + sx1 - nw) / 2;
      const under = pts.filter(p => p.x > nx - 16 && p.x < nx + nw + 16), name = { x: nx, y: Math.max(low.y, ...under.map(p => p.y)) + NAME_GAP, w: nw, h: nh };
      const x0 = Math.min(sx0 - 9, nx), x1 = Math.max(sx1 + 9, nx + nw), y0 = Math.min(...pts.map(p => p.y)) - 9, y1 = name.y + nh;
      if (x1 - x0 > w || y1 - y0 > h) continue;
      for (const p of pts) { p.x -= x0; p.y -= y0; }
      name.x -= x0; name.y -= y0;
      // what has to keep clear of other notes: points all along the strand, and around the name
      const marks: Pt[] = [];
      pts.forEach((p, i) => { marks.push(p); const q = pts[i + 1]; if (q) for (let k = 1, m = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 16); k < m; k++) marks.push({ x: p.x + (q.x - p.x) * k / m, y: p.y + (q.y - p.y) * k / m }); });
      for (let k = 0, m = Math.max(1, Math.ceil(nw / 16)); k <= m; k++) marks.push({ x: name.x + nw * k / m, y: name.y + 2 }, { x: name.x + nw * k / m, y: name.y + nh - 2 });
      out.push({ pts, name, marks, w: x1 - x0, h: y1 - y0, lean: a });
    }
  }
  return out;
}

/** How far every spot in a patch of sky is from the notes already in it, up to FAR, on a grid of small squares. */
const CELL = 8, FAR = 96;
function space(w: number, h: number) {
  const cols = Math.ceil(w / CELL) + 1, rows = Math.ceil(h / CELL) + 1, far = new Float32Array(cols * rows).fill(FAR), reach = FAR / CELL;
  return {
    /** The least room around a look put at (x, y); stops counting once it's under `enough`. */
    room(l: Look, x: number, y: number, enough: number) {
      let d = FAR;
      for (const m of l.marks) { const v = far[Math.round((m.y + y) / CELL) * cols + Math.round((m.x + x) / CELL)]; if (v < d) { d = v; if (d < enough) break; } }
      return d;
    },
    add(p: Put) {
      for (const m of p.marks) {
        const cx = (m.x + p.x) / CELL, cy = (m.y + p.y) / CELL;
        for (let r = Math.max(0, Math.ceil(cy - reach)); r <= Math.min(rows - 1, cy + reach); r++) for (let c = Math.max(0, Math.ceil(cx - reach)); c <= Math.min(cols - 1, cx + reach); c++) {
          const d = Math.hypot(c - cx, r - cy) * CELL, k = r * cols + c;
          if (d < far[k]) far[k] = d;
        }
      }
    }
  };
}
const favourite = (id: string) => LEANS[Math.floor(seeded(id + "at")() * LEANS.length)];

/** Puts a course's notes in its patch of sky, each where it has the most room. Null when they can't all have `air`.
    Only the notes themselves decide it, so it always comes out the same. */
function settle(items: Item[], w: number, h: number, step: number, size: number, air: number, fold: number): Put[] | null {
  const ways = items.map(it => looks(it, step, size, w, h, fold));
  if (ways.some(x => !x.length)) return null;
  const put: (Put | null)[] = items.map(() => null), turn = items.map((_, i) => i).sort((a, b) => items[b].ids.length - items[a].ids.length || a - b);
  const cols = Math.max(1, Math.floor(w / 260)), rows = Math.ceil(items.length / cols);
  const place = (i: number) => {
    const sky = space(w, h), like = favourite(items[i].id), aim = (Math.floor(i / cols) + 0.5) / rows * h;
    put.forEach((p, j) => { if (p && j !== i) sky.add(p); });
    let top: Put | null = null, most = -Infinity, clear = 0;
    for (const l of ways[i]) {
      const fx = w - l.w, fy = h - l.h, nx = Math.max(1, Math.min(10, Math.ceil(fx / 20))), ny = Math.max(1, Math.min(30, Math.ceil(fy / 20)));
      for (let a = 0; a <= nx; a++) for (let b = 0; b <= ny; b++) {
        // earlier notes stand higher up, each has a favourite lean, and none sits hard against an edge
        const x = fx * a / nx, y = fy * b / ny, taste = -Math.abs(y + l.h / 2 - aim) * 0.09 - Math.abs(l.lean - like) * 7 + (Math.min(18, x, fx - x) + Math.min(18, y, fy - y)) * 0.5;
        const near = sky.room(l, x, y, most - taste), score = near + taste - Math.max(0, air - near) * 6;
        if (score > most) { most = score; clear = near; top = { ...l, x, y }; }
      }
    }
    put[i] = top; return clear;
  };
  // once they're all up, each looks again for a better place among the rest
  let least = 0;
  for (let k = 0; k < 5; k++) { least = Infinity; for (const i of turn) least = Math.min(least, place(i)); if (k && least < air * 0.5) return null; }
  return least >= air ? (put as Put[]) : null;
}

/** For more notes than one screen holds: each in turn goes in the first gap with `air` around it, down a sky as tall as
    it takes. */
function pour(items: Item[], w: number, step: number, size: number, air: number, fold: number): { put: Put[]; h: number } {
  const lie = (it: Item, folds: number) => looks(it, step, size, w, Math.max(320, it.ids.length * step * 1.3 + 80), folds);
  const ways = items.map(it => { const l = lie(it, fold); return l.length ? l : lie(it, 0); }), put: Put[] = [];
  const sky = space(w, ways.reduce((t, ls) => t + Math.max(...ls.map(l => l.h)) + air * 2, 0));
  let h = 0, from = 0;
  items.forEach((it, i) => {
    const like = favourite(it.id);
    let top: Put | null = null, least = Infinity;
    for (const l of ways[i]) {
      const fx = w - l.w, nx = Math.max(1, Math.min(8, Math.ceil(fx / 24)));
      for (let a = 0; a <= nx; a++) {
        const x = fx * a / nx, extra = l.h + Math.abs(l.lean - like) * 60;
        for (let y = from; y + extra < least; y += 12) if (sky.room(l, x, y, air) >= air) { least = y + extra; top = { ...l, x, y }; break; }
      }
    }
    sky.add(top!); put.push(top!); h = Math.max(h, top!.y + top!.h);
    from = Math.max(from, top!.y - 160); // later notes never go far above earlier ones
  });
  return { put, h };
}

export function sky(all: MapMarker[], notes: Map<string, MapNote>, o: SkyOptions): Sky {
  const { w, h, min = 38, max = 92, air = 44, fold = 20, name = 13, patch = 215 } = o, courses = group(all, notes);
  if (!courses.length) return { w, h, step: max, size: name, tall: false, labelTop: false, patches: [] };

  // courses side by side, on as many rows as they need, wider for the ones with more in them
  const perRow = Math.max(1, Math.min(courses.length, Math.floor(w / patch))), rowCount = Math.ceil(courses.length / perRow), rows: { c: (typeof courses)[number]; items: Item[]; w: number; load: number }[][] = [];
  for (let i = 0, at = 0; i < rowCount; i++) {
    const n = Math.ceil((courses.length - at) / (rowCount - i)), row = courses.slice(at, at += n), load = row.map(c => c.notes.reduce((t, x) => t + x.markers.length + 5, 0)), sum = load.reduce((t, v) => t + Math.sqrt(v), 0), least = Math.min(patch, w / n);
    rows.push(row.map((c, j) => ({ c, load: load[j], w: least + (w - least * n) * Math.sqrt(load[j]) / sum, items: c.notes.map(x => ({ id: x.note.id, title: x.note.title, ids: x.markers.map(m => m.id) })) })));
  }
  const busy = rows.map(r => Math.max(...r.map(p => p.load / p.w))), all1 = busy.reduce((a, b) => a + b, 0);
  const fill = (step: number, gap: number, hs: number[]) => {
    const out: Put[][][] = [];
    for (let i = 0; i < rows.length; i++) { const row: Put[][] = []; for (const p of rows[i]) { const s = settle(p.items, p.w - 2 * edge(p.w), hs[i] - LABEL - 22, step, name, gap, fold); if (!s) return null; row.push(s); } out.push(row); }
    return out;
  };
  // as loose as the screen allows; past that, the sky grows taller instead of tighter
  let hs = busy.map(b => h * (0.5 / rows.length + 0.5 * b / all1)), step = max, plan: Put[][][] | null = null;
  const full = rows.some((r, i) => r.some(p => p.items.length > 10 || p.items.reduce((s, it) => s + (it.ids.length * min + 60) * air, 0) > p.w * hs[i]));
  if (!full && !(plan = fill(max, air, hs)) && (plan = fill(step = min, air, hs) || fill(min, air * 0.75, hs)))
    for (let lo = min, hi = max, k = 0; k < 4; k++) { const mid = (lo + hi) / 2, p = fill(mid, air, hs); if (p) { plan = p; step = lo = mid; } else hi = mid; }
  const tall = !plan;
  if (!plan) {
    step = Math.min(max, Math.max(min, 46));
    const poured = rows.map(row => row.map(p => pour(p.items, p.w - 2 * edge(p.w), step, name, air, fold)));
    plan = poured.map(row => row.map(p => p.put));
    hs = poured.map(row => Math.max(rows.length > 1 ? 200 : h, ...row.map(p => p.h + LABEL + 30)));
  }

  const labelTop = tall || rows.length > 1, patches: Patch[] = [];
  let y = 0;
  rows.forEach((row, i) => {
    let x = 0;
    row.forEach((p, j) => {
      const ox = x + edge(p.w), oy = y + (labelTop ? LABEL : 14);
      patches.push({ id: p.c.id, box: { x, y, w: p.w, h: hs[i] }, label: { x: x + p.w / 2, y: labelTop ? y + 20 : y + hs[i] - 20 }, cons: plan![i][j].map((q, k): Con => {
        const it = p.items[k], dx = ox + q.x, dy = oy + q.y;
        return { id: it.id, course: p.c.id, title: it.title, box: { x: dx - 8, y: dy - 6, w: q.w + 16, h: q.h + 12 }, stars: it.ids.map((id, n) => ({ id, x: dx + q.pts[n].x, y: dy + q.pts[n].y })), name: { x: dx + q.name.x, y: dy + q.name.y, w: q.name.w, h: q.name.h } };
      }) });
      x += p.w;
    });
    y += hs[i];
  });
  return { w, h: Math.max(h, y), step, size: name, tall, labelTop, patches };
}

export const consOf = (s: Sky) => s.patches.flatMap(p => p.cons);

/* ---------- a note, opened up ---------- */
/** A star with its words: `side` is where they stand. */
export type Word = Star & { box: Box; side: "below" | "above" | "right" };
/** The same strand with room for every marker's words, still in page order. A narrow screen runs it down the page. */
export function openNote(id: string, ids: string[], w: number, h: number): { h: number; stars: Word[] } {
  const n = ids.length, r = seeded(id), phase = r() * 6.3, turn = 0.65 + r() * 0.75;
  if (w < 560) {
    const row = Math.max(90, Math.min(110, (h - 40) / n)), top = Math.max(16, (h - row * n) / 2);
    const stars = ids.map((m, i): Word => { const x = 34 + 34 * (0.5 + 0.5 * Math.sin(phase + i * turn)), y = top + row * (i + 0.5); return { id: m, x, y, side: "right", box: { x: 102, y: y - row / 2 + 4, w: w - 116, h: row - 8 } }; });
    return { h: Math.max(h, top + row * n + 16), stars };
  }
  // where the strand turns to go down, the words stand above the star, so the line doesn't run through them
  const cols = Math.max(2, Math.min(n < 5 ? n : 6, Math.floor((w - 24) / 160))), rows = Math.ceil(n / cols), WORDS = 78, over = rows > 1 ? WORDS : 0;
  const across = Math.min(cols, n), sx = Math.min(210, (w - 40) / across), least = rows > 2 ? 212 : 134, pitch = Math.max(least, Math.min(230, (h - 30 - over) / rows)), sway = Math.min(104, pitch - least + 8);
  const x0 = (w - sx * (across - 1)) / 2, need = over + pitch * rows + 30, top = Math.max(15, (h - over - pitch * rows) / 2) + over;
  const stars = ids.map((m, i): Word => {
    const k = Math.floor(i / cols), j = i % cols, x = x0 + (k % 2 ? cols - 1 - j : j) * sx, y = top + k * pitch + 24 + sway * (0.5 + 0.5 * Math.sin(phase + i * turn));
    const side = j === cols - 1 && i < n - 1 ? "above" : "below";
    return { id: m, x, y, side, box: { x: x - sx / 2 + 7, y: side === "above" ? y - 23 - WORDS : y + 23, w: sx - 14, h: WORDS } };
  });
  return { h: Math.max(h, need), stars };
}

/** How far a point is from a stretch of line. */
function off(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** What a tap at (x, y) lands on: the nearest star within `reach`, else the note whose strand or name is nearest. */
export function hit(s: Sky, x: number, y: number, reach = 22): { marker?: string; note?: string } {
  let best: { marker: string; note: string } | null = null, d = reach, on = "", near = 34;
  for (const c of consOf(s)) {
    const n = c.name, side = Math.hypot(Math.max(n.x - x, 0, x - n.x - n.w), Math.max(n.y - y, 0, y - n.y - n.h));
    if (side < near) { near = side; on = c.id; }
    c.stars.forEach((q, i) => {
      const e = Math.hypot(q.x - x, q.y - y), l = off({ x, y }, q, c.stars[i + 1] || q);
      if (e <= d) { d = e; best = { marker: q.id, note: c.id }; }
      if (l < near) { near = l; on = c.id; }
    });
  }
  return best || (on ? { note: on } : {});
}
