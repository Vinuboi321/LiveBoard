/* The learning map's logic, kept free of the DOM and the store so it can be tested on its own (tests/map-model.cjs):
   which markers are still open and which are settled, the few to look at next, where every course, note and marker sits,
   and the camera math for zooming and panning. */

/** One marker, with only what the map needs. */
export type MapMarker = {
  id: string; note: string; course: string; type: string;
  mastery: number; due: boolean; dueAt: number; closed: boolean;
  understanding?: string | null; at: number; text: string; links?: string[];
};
/** One note, with only what the map needs. `parent` is set on a page expanded from a marker (the marker's id). */
export type MapNote = { id: string; title: string; course: string; parent?: string | null };

export type Spot = { x: number; y: number; r: number };
export type NoteNode = Spot & { id: string; course: string; title: string; parent: string | null; markers: string[]; open: number; settled: number; due: number };
export type CourseNode = Spot & { id: string; notes: NoteNode[]; count: number; open: number; settled: number; due: number };
export type Atlas = {
  courses: CourseNode[]; notes: NoteNode[];
  marks: Map<string, Spot & { note: string; open: boolean }>;
  bounds: { x: number; y: number; w: number; h: number };
};
export type View = { x: number; y: number; k: number };

/** Distance between neighbouring markers inside a note, in map units. */
export const STEP = 20;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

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

/** The few open markers to look at next, as a walk: the most pressing first, and markers from the same note one after
    another, so the path doesn't zigzag across the map. */
export function nextUp(all: MapMarker[], n = 5): string[] {
  const top = all.filter(isOpen).sort(byUrgency).slice(0, n);
  const notes: string[] = [];
  for (const m of top) if (!notes.includes(m.note)) notes.push(m.note);
  return notes.flatMap(nid => top.filter(m => m.note === nid)).map(m => m.id);
}

/** The trail's number badges as seen from the whole map, where a cluster is small: one badge per note, on the first
    of its trail markers, reading "1·2" when it stands for several. The others get null (no badge until you look inside
    the note, where each star carries its own number). */
export function trailBadges(trail: string[], noteOf: (id: string) => string): Map<string, string | null> {
  const out = new Map<string, string | null>(), first = new Map<string, string>();
  trail.forEach((id, i) => {
    const n = noteOf(id), lead = first.get(n);
    if (lead === undefined) { first.set(n, id); out.set(id, String(i + 1)); }
    else { out.set(lead, out.get(lead) + "·" + (i + 1)); out.set(id, null); }
  });
  return out;
}

/** Course → note → markers. Inside a note, open markers come first (most pressing first), so they sit in its core and
    settled ones ring it. Courses and notes come largest first; ties go by name, then id, so the map never reshuffles. */
export function group(all: MapMarker[], notes: Map<string, MapNote>, courseName: (c: string) => string = c => c) {
  const byNote = new Map<string, MapMarker[]>();
  for (const m of all) { const l = byNote.get(m.note); if (l) l.push(m); else byNote.set(m.note, [m]); }
  const courses = new Map<string, { id: string; notes: { note: MapNote; markers: MapMarker[] }[] }>();
  for (const [nid, ms] of byNote) {
    const note = notes.get(nid) || { id: nid, title: "", course: ms[0].course };
    const cid = note.course ?? ms[0].course;
    const open = ms.filter(isOpen).sort(byUrgency), settled = ms.filter(m => !isOpen(m)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    if (!courses.has(cid)) courses.set(cid, { id: cid, notes: [] });
    courses.get(cid)!.notes.push({ note, markers: [...open, ...settled] });
  }
  const size = (c: { notes: { markers: unknown[] }[] }) => c.notes.reduce((t, n) => t + n.markers.length, 0);
  const out = [...courses.values()];
  for (const c of out) c.notes.sort((a, b) => b.markers.length - a.markers.length || a.note.title.localeCompare(b.note.title) || (a.note.id < b.note.id ? -1 : 1));
  return out.sort((a, b) => size(b) - size(a) || courseName(a.id).localeCompare(courseName(b.id)) || (a.id < b.id ? -1 : 1));
}

/** Where the i-th of a note's markers sits, from its centre: a sunflower spiral, so markers spread evenly and the first
    ones (the open ones) sit in the middle. */
export function sunflower(i: number, step = STEP) {
  const c = step / 1.8, r = c * Math.sqrt(i + 0.5), a = i * GOLDEN;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

/** The radius of a note holding n markers, with room for its rim. */
export const noteRadius = (n: number, step = STEP) => (step / 1.8) * Math.sqrt(Math.max(1, n)) + step * 0.9;

/** Packs circles (largest first) around the origin so none overlap: each one goes at the free spot nearest the middle,
    touching one already placed. `aspect` (width ÷ height of the screen it's for) shapes the pile: above 1 it spreads
    wide, below 1 tall. Returns centres in the input's order. Deterministic. */
export function pack(radii: number[], gap: number, aspect = 1.3): { x: number; y: number }[] {
  const order = radii.map((r, i) => i).sort((a, b) => radii[b] - radii[a] || a - b);
  const placed: Spot[] = [];
  const out: { x: number; y: number }[] = radii.map(() => ({ x: 0, y: 0 }));
  const free = (x: number, y: number, r: number) => placed.every(p => Math.hypot(p.x - x, p.y - y) >= p.r + r + gap - 1e-6);
  for (const i of order) {
    const r = radii[i];
    if (!placed.length) { placed.push({ x: 0, y: 0, r }); continue; }
    let best: { x: number; y: number } | null = null, bestD = Infinity;
    const tries = 24;
    for (const p of placed) {
      const d = p.r + r + gap;
      if ((Math.hypot(p.x, p.y) - d) * Math.min(Math.sqrt(aspect), 1 / Math.sqrt(aspect)) > bestD) continue; // every spot around this one is further out than the best so far
      for (let t = 0; t < tries; t++) {
        const a = (t / tries) * Math.PI * 2 + (placed.length % 2 ? 0 : Math.PI / tries);
        const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
        const dist = Math.hypot(x / Math.sqrt(aspect), y * Math.sqrt(aspect)); // nearest the middle, stretched to the screen's shape
        if (dist < bestD && free(x, y, r)) { best = { x, y }; bestD = dist; }
      }
    }
    // there's always room further out; this only happens if every try collided
    if (!best) { const far = Math.max(...placed.map(p => Math.hypot(p.x, p.y) + p.r)) + r + gap; best = { x: far, y: 0 }; }
    placed.push({ ...best, r });
    out[i] = best;
  }
  return out;
}

/** The smallest circle (centred on the bounding box) holding these circles. */
function enclose(cs: Spot[]): Spot {
  const x0 = Math.min(...cs.map(c => c.x - c.r)), x1 = Math.max(...cs.map(c => c.x + c.r));
  const y0 = Math.min(...cs.map(c => c.y - c.r)), y1 = Math.max(...cs.map(c => c.y + c.r));
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  return { x, y, r: Math.max(...cs.map(c => Math.hypot(c.x - x, c.y - y) + c.r)) };
}

/** Lays the whole map out: each note a cluster sized by how many markers it holds, packed into its course's region,
    with the regions packed together to suit a screen of the given shape (width ÷ height). Positions are in map units
    around (0, 0); the camera scales them. */
export function layout(all: MapMarker[], notes: Map<string, MapNote>, courseName?: (c: string) => string, aspect = 1.4): Atlas {
  const groups = group(all, notes, courseName);
  const marks: Atlas["marks"] = new Map();
  const courses: CourseNode[] = [];
  const NOTE_GAP = STEP * 1.6, COURSE_GAP = STEP * 2.8, COURSE_PAD = STEP * 2;
  // first each course on its own, around its own origin
  const local = groups.map(g => {
    const radii = g.notes.map(n => noteRadius(n.markers.length));
    const at = pack(radii, NOTE_GAP, Math.min(1.4, Math.max(0.8, aspect)));
    const ring = enclose(at.map((p, i) => ({ ...p, r: radii[i] })));
    return { g, radii, at, ring: { ...ring, r: ring.r + COURSE_PAD } };
  });
  const centres = pack(local.map(l => l.ring.r), COURSE_GAP, aspect);
  local.forEach(({ g, radii, at, ring }, ci) => {
    const dx = centres[ci].x - ring.x, dy = centres[ci].y - ring.y;
    const nodes: NoteNode[] = g.notes.map(({ note, markers }, ni) => {
      const x = at[ni].x + dx, y = at[ni].y + dy, r = radii[ni];
      let open = 0, due = 0;
      markers.forEach((m, i) => {
        const o = isOpen(m), s = sunflower(i);
        if (o) open++;
        if (m.due && !m.closed) due++;
        marks.set(m.id, { x: x + s.x, y: y + s.y, r: o ? 6 : 4, note: note.id, open: o });
      });
      return { id: note.id, course: g.id, title: note.title, parent: note.parent || null, x, y, r, markers: markers.map(m => m.id), open, settled: markers.length - open, due };
    });
    const sum = (k: "open" | "settled" | "due") => nodes.reduce((t, n) => t + n[k], 0);
    courses.push({ id: g.id, x: centres[ci].x, y: centres[ci].y, r: ring.r, notes: nodes, count: nodes.reduce((t, n) => t + n.markers.length, 0), open: sum("open"), settled: sum("settled"), due: sum("due") });
  });
  const x0 = courses.length ? Math.min(...courses.map(c => c.x - c.r)) : -100, x1 = courses.length ? Math.max(...courses.map(c => c.x + c.r)) : 100;
  const y0 = courses.length ? Math.min(...courses.map(c => c.y - c.r)) : -100, y1 = courses.length ? Math.max(...courses.map(c => c.y + c.r)) : 100;
  return { courses, notes: courses.flatMap(c => c.notes), marks, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

/* ---------- The camera: screen = world × k + (x, y) ---------- */

export const MIN_K = 0.05, MAX_K = 6;
const clampK = (k: number, min = MIN_K, max = MAX_K) => Math.min(max, Math.max(min, k));

/** The view that shows this box whole, centred, with `pad` pixels to spare around it. */
export function fit(box: { x: number; y: number; w: number; h: number }, vw: number, vh: number, pad = 24, maxK = 2.2): View {
  const k = clampK(Math.min((vw - 2 * pad) / Math.max(1, box.w), (vh - 2 * pad) / Math.max(1, box.h)), MIN_K, maxK);
  return { k, x: vw / 2 - (box.x + box.w / 2) * k, y: vh / 2 - (box.y + box.h / 2) * k };
}

/** The view that shows one circle (a course or a note) filling most of the screen. */
export const fitSpot = (s: Spot, vw: number, vh: number, pad = 28, maxK = 4) => fit({ x: s.x - s.r, y: s.y - s.r, w: 2 * s.r, h: 2 * s.r }, vw, vh, pad, maxK);

/** Zooms by `factor` keeping the screen point (px, py) still, as a pinch or a scroll wheel should. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = clampK(v.k * factor);
  const f = k / v.k;
  return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
}

/** Keeps at least `keep` pixels of the map on screen, so it can't be flung away and lost. */
export function clampView(v: View, box: { x: number; y: number; w: number; h: number }, vw: number, vh: number, keep = 80): View {
  const l = box.x * v.k + v.x, r = (box.x + box.w) * v.k + v.x, t = box.y * v.k + v.y, b = (box.y + box.h) * v.k + v.y;
  let { x, y } = v;
  if (r < keep) x += keep - r; else if (l > vw - keep) x -= l - (vw - keep);
  if (b < keep) y += keep - b; else if (t > vh - keep) y -= t - (vh - keep);
  return { k: v.k, x, y };
}

export const toWorld = (v: View, px: number, py: number) => ({ x: (px - v.x) / v.k, y: (py - v.y) / v.k });

/** What a tap at map point (x, y) lands on: the nearest marker within `reach` (map units) among those allowed, else the
    note whose circle holds the point, else nothing. */
export function hit(a: Atlas, x: number, y: number, reach: number, markersOf?: Set<string> | null): { marker?: string; note?: string } {
  let best = "", bestD = Infinity;
  if (markersOf) for (const id of markersOf) {
    const s = a.marks.get(id); if (!s) continue;
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < bestD) { bestD = d; best = id; }
  }
  if (best && bestD <= reach) return { marker: best, note: a.marks.get(best)!.note };
  let note = "", nd = Infinity;
  for (const n of a.notes) { const d = Math.hypot(n.x - x, n.y - y); if (d <= Math.max(n.r, reach) && d - n.r < nd) { nd = d - n.r; note = n.id; } }
  return note ? { note } : {};
}

/** For arrow keys: the nearest point in the pressed direction, favouring ones straight ahead over ones off to the side. */
export function step(from: { x: number; y: number }, pts: { id: string; x: number; y: number }[], dir: "left" | "right" | "up" | "down"): string | null {
  const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
  let best: string | null = null, bestS = Infinity;
  for (const p of pts) {
    const vx = p.x - from.x, vy = p.y - from.y, ahead = vx * dx + vy * dy, side = Math.abs(vx * dy - vy * dx);
    if (ahead <= 0.5 || side > ahead * 2.2) continue;
    const s = ahead + side * 2;
    if (s < bestS) { bestS = s; best = p.id; }
  }
  return best;
}
