/* The learning map's logic, kept free of the DOM and the store so it can be tested on its own (tests/map-model.cjs):
   what to look at next, where every star, constellation and course stands in the sky, how a note is laid out once it's
   opened, the lines for the links, and what a tap lands on.

   Positions mean something and stay put. Courses stand in the order they were first marked, notes in a course the same
   way, and a constellation runs left to right in the order its markers stand on the page. A constellation's bends come
   from its note's id, so it looks the same every time and marking something at the end of a note only adds a star to it. */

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
/** A note's constellation: its stars in order, its name's box, and the plot of sky it has to itself. */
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

const BAND = 1.55;
/** `n` stars in steps, `cols` to a row: across, then back the other way below. No line crosses another, and neighbours
    are never closer than about 0.8 of a step. The whole thing leans a little, each note its own way. */
export function shape(id: string, n: number, cols: number, level = false): { pts: Pt[]; w: number; h: number } {
  const r = seeded(id), lean = (level ? 0 : (r() - 0.5) * 0.62) * Math.min(1, cols / (Math.ceil(n / cols) * BAND)), shift = level ? 0 : (r() - 0.5) * 0.9, phase = r() * 6.3, turn = 1.5 + r() * 1.1, tall = n <= cols ? 1.5 : 0.66, pts: Pt[] = [];
  for (let k = 0; k < n; k++) {
    const row = Math.floor(k / cols), i = k % cols, wave = 0.5 + 0.38 * Math.sin(phase + k * turn) + 0.24 * (r() - 0.5);
    const x = (row % 2 ? cols - 1 - i + shift : i) + 0.18 * (r() - 0.5), y = row * BAND + tall * wave;
    pts.push({ x: x * Math.cos(lean) - y * Math.sin(lean), y: x * Math.sin(lean) + y * Math.cos(lean) });
  }
  const x0 = Math.min(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y));
  for (const p of pts) { p.x -= x0; p.y -= y0; }
  return { pts, w: Math.max(...pts.map(p => p.x)), h: Math.max(...pts.map(p => p.y)) };
}

/** How many lines a name takes in `w` pixels (two at most), and how wide it comes out, guessing on the safe side. */
export function nameSize(title: string, w: number, size: number) {
  const one = title.length * size * 0.56;
  return one <= w ? { lines: 1, w: one } : { lines: 2, w };
}

/* ---------- the whole sky ---------- */
const EDGE = 24, GAP = 26, NAME_GAP = 17, LABEL = 40;
export type SkyOptions = {
  w: number; h: number;
  /** Steps to try, closest and widest. Fingers need at least TAP between stars. */
  min?: number; max?: number;
  /** The size of a note's name, and the narrowest plot that still holds one. */
  name?: number; plot?: number;
  /** The narrowest patch of sky a course gets before courses go on a second row. */
  patch?: number;
};
export const TAP = 54;

export function sky(all: MapMarker[], notes: Map<string, MapNote>, o: SkyOptions): Sky {
  const { w, h, min = 34, max = 88, name = 13, plot = 148, patch = 215 } = o;
  const courses = group(all, notes), shapes = new Map<string, ReturnType<typeof shape>>();
  const shaped = (id: string, n: number, cols: number) => { const k = `${id} ${n} ${cols}`; let s = shapes.get(k); if (!s) shapes.set(k, s = shape(id, n, cols)); return s; };
  if (!courses.length) return { w, h, step: max, size: name, tall: false, labelTop: false, patches: [] };

  // courses side by side, on as many rows as they need
  const perRow = Math.max(1, Math.min(courses.length, Math.floor(w / patch))), rowCount = Math.ceil(courses.length / perRow), rows: (typeof courses)[] = [];
  for (let i = 0, at = 0; i < rowCount; i++) { const n = Math.ceil((courses.length - at) / (rowCount - i)); rows.push(courses.slice(at, at += n)); }

  type Put = { note: MapNote; markers: MapMarker[]; s: ReturnType<typeof shape>; h: number; label: ReturnType<typeof nameSize> };
  const lay = (step: number) => rows.map(row => {
    const want = row.map(c => Math.sqrt(c.notes.reduce((t, x) => t + x.markers.length + 4, 0))), sum = want.reduce((a, b) => a + b, 0), least = Math.min(patch, w / row.length);
    const spare = w - least * row.length, patches = row.map((c, i) => {
      const pw = least + spare * want[i] / sum;
      let best: { cols: Put[][]; h: number } | null = null;
      for (let k = 1; k <= Math.max(1, Math.min(c.notes.length, Math.floor(pw / plot))); k++) {
        const cw = pw / k, wide = Math.max(2, Math.min(7, Math.floor((cw - 2 * EDGE) / step) + 1)), cols: Put[][] = [...Array(k)].map(() => []), hs: number[] = cols.map((_, j) => (j % 2 ? 30 : 0));
        for (const x of c.notes) {
          let across = wide, s = shaped(x.note.id, x.markers.length, across);
          while (across > 2 && s.w * step > cw - 2 * EDGE) s = shaped(x.note.id, x.markers.length, --across);
          const label = nameSize(x.note.title, cw - 16, name), j = hs.indexOf(Math.min(...hs));
          const ph = s.h * step + NAME_GAP + label.lines * name * 1.25 + GAP + 14;
          cols[j].push({ ...x, s, h: ph, label }); hs[j] += ph;
        }
        const ch = Math.max(...hs);
        if (!best || ch < best.h - 1) best = { cols, h: ch };
      }
      return { c, pw, ...best! };
    });
    return { patches, h: Math.max(...patches.map(p => p.h)) + LABEL };
  });

  let step = max, plan = lay(step), fits = false;
  for (; step >= min; step -= 2) { plan = lay(step); if (plan.reduce((t, r) => t + r.h, 0) <= h) { fits = true; break; } }
  if (!fits) { step = Math.min(max, Math.max(min, 42)); plan = lay(step); }
  const need = plan.reduce((t, r) => t + r.h, 0), tall = need > h, extra = tall ? 0 : (h - need) / plan.length, labelTop = tall || plan.length > 1;

  const patches: Patch[] = [];
  let y = 0;
  for (const row of plan) {
    const rh = row.h + extra;
    let x = 0;
    for (const p of row.patches) {
      const cw = p.pw / p.cols.length, cons: Con[] = [], top = y + (labelTop ? LABEL : 14);
      p.cols.forEach((col, j) => {
        // what's left of the column goes between its notes, so a few notes still fill their patch of sky
        const used = col.reduce((t, q) => t + q.h, 0) + (j % 2 ? 30 : 0), air = Math.min(150, Math.max(0, rh - LABEL - used) / (col.length + 1));
        let cy = top + (j % 2 ? 30 : 0) + (air * (col.length + 1) < rh - LABEL - used ? (rh - LABEL - used - air * (col.length - 1)) / 2 : air);
        for (const q of col) {
          const r = seeded(q.note.id + "at"), sw = q.s.w * step, room = cw - 2 * EDGE - sw, sx = x + j * cw + EDGE + room * (room > 60 ? 0.18 + 0.64 * r() : 0.5), sy = cy + 14;
          const nw = Math.min(cw - 16, q.label.w), nx = Math.min(x + (j + 1) * cw - 8 - nw / 2, Math.max(x + j * cw + 8 + nw / 2, sx + sw / 2));
          cons.push({ id: q.note.id, course: p.c.id, title: q.note.title, box: { x: x + j * cw, y: cy, w: cw, h: q.h }, stars: q.markers.map((m, i) => ({ id: m.id, x: sx + q.s.pts[i].x * step, y: sy + q.s.pts[i].y * step })),
            name: { x: nx - nw / 2, y: sy + q.s.h * step + NAME_GAP, w: nw, h: q.label.lines * name * 1.25 } });
          cy += q.h + air;
        }
      });
      const order = new Map(p.c.notes.map((n, i) => [n.note.id, i]));
      cons.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      patches.push({ id: p.c.id, box: { x, y, w: p.pw, h: rh }, label: { x: x + p.pw / 2, y: labelTop ? y + 20 : y + rh - 20 }, cons });
      x += p.pw;
    }
    y += rh;
  }
  return { w, h: Math.max(h, y), step, size: name, tall, labelTop, patches };
}

export const consOf = (s: Sky) => s.patches.flatMap(p => p.cons);

/* ---------- a note, opened up ---------- */
/** A star with its words: `side` is where they stand. */
export type Word = Star & { box: Box; side: "below" | "above" | "right" };
/** The same constellation with room for every marker's words, still in page order. A narrow screen runs it down the page. */
export function openNote(id: string, ids: string[], w: number, h: number): { h: number; stars: Word[] } {
  const n = ids.length, r = seeded(id);
  if (w < 560) {
    const row = Math.max(76, Math.min(104, (h - 40) / n)), top = Math.max(16, (h - row * n) / 2);
    const phase = r() * 6.3, turn = 1.3 + r();
    const stars = ids.map((m, i): Word => { const x = 34 + 34 * (0.5 + 0.5 * Math.sin(phase + i * turn)), y = top + row * (i + 0.5); return { id: m, x, y, side: "right", box: { x: 102, y: y - row / 2 + 4, w: w - 116, h: row - 8 } }; });
    return { h: Math.max(h, top + row * n + 16), stars };
  }
  const cols = Math.max(2, Math.min(n < 5 ? n : 6, Math.floor((w - 24) / 160))), s = shape(id, n, cols, true), rows = Math.ceil(n / cols), WORDS = 82;
  const across = Math.min(cols, n), sx = Math.min(210, (w - 40) / across), pitch = Math.max(126, Math.min(230, (h - 30) / rows)), sway = pitch - 118;
  const x0 = (w - sx * (across - 1)) / 2, need = pitch * rows + 30, top = Math.max(15, (h - pitch * rows) / 2);
  const inRow = s.pts.map((p, i) => p.y - Math.floor(i / cols) * BAND), lo = Math.min(...inRow), hi = Math.max(...inRow);
  const stars = ids.map((m, i): Word => {
    const k = Math.floor(i / cols), j = i % cols, x = x0 + (k % 2 ? cols - 1 - j : j) * sx, y = top + k * pitch + 24 + sway * (hi > lo ? (inRow[i] - lo) / (hi - lo) : 0.5);
    return { id: m, x, y, side: "below", box: { x: x - sx / 2 + 7, y: y + 23, w: sx - 14, h: WORDS - 12 } };
  });
  return { h: Math.max(h, need), stars };
}

/* ---------- links ---------- */
const inside = (p: Pt, b: Box, g: number) => p.x > b.x - g && p.x < b.x + b.w + g && p.y > b.y - g && p.y < b.y + b.h + g;
/** A curve from one star to another: of a few bends, the one that runs over the fewest stars and names. The lines of a
    constellation are straight, so a curve is always a link. */
export function arc(a: Pt, b: Pt, stars: Pt[], names: Box[], w: number, h: number): string {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  let best = "", least = Infinity;
  const near = stars.filter(s => (s.x - a.x) ** 2 + (s.y - a.y) ** 2 > 9 && (s.x - b.x) ** 2 + (s.y - b.y) ** 2 > 9);
  for (const bend of [0.18, -0.18, 0.32, -0.32, 0.5, -0.5]) {
    const c = { x: Math.min(w - 6, Math.max(6, (a.x + b.x) / 2 - dy * bend)), y: Math.min(h - 6, Math.max(6, (a.y + b.y) / 2 + dx * bend)) };
    let bad = Math.abs(bend) * (1 + d / 400);
    for (let i = 1, n = Math.min(24, Math.ceil(d / 14)); i < n; i++) {
      const t = i / n, p = { x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y };
      for (const s of near) if (Math.abs(s.x - p.x) < 12 && Math.abs(s.y - p.y) < 12) bad += 1;
      for (const q of names) if (inside(p, q, 2)) bad += 0.8;
    }
    if (bad < least) { least = bad; best = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`; }
  }
  return best;
}
/** Where a link to a whole note arrives: the nearer end of its name. */
export function nameEnd(from: Pt, c: Con): Pt {
  const y = c.name.y + c.name.h / 2;
  return from.x < c.name.x + c.name.w / 2 ? { x: c.name.x - 5, y } : { x: c.name.x + c.name.w + 5, y };
}

/** What a tap at (x, y) lands on: the nearest star within `reach`, else the constellation whose plot holds the point. */
export function hit(s: Sky, x: number, y: number, reach = 22): { marker?: string; note?: string } {
  let best: Star | null = null, on: Con | null = null, d = reach;
  for (const c of consOf(s)) {
    if (inside({ x, y }, c.box, 0)) on = c;
    for (const q of c.stars) { const e = Math.hypot(q.x - x, q.y - y); if (e <= d) { d = e; best = q; } }
  }
  if (best) return { marker: best.id, note: consOf(s).find(c => c.stars.includes(best!))!.id };
  return on ? { note: on.id } : {};
}
