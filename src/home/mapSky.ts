import { inkState, sealSVG, STATE_NAME, TYPE_NAME } from "../editor/markerInk";
import { courseColor, courseName, liveMarkers, note, state } from "../store";
import { isDue, recallable } from "../study";
import type { MarkerType, Note } from "../types";
import { esc } from "../util";
import { type Con, type MapLink, type MapMarker, type MapNote, type Sky, arc, consOf, isLearned, nameEnd, nextUp, openNote, seeded, sky } from "./mapModel";

/* The learning map's sky as markup, shared by the full map (map.ts) and the small chart on the home page. Every marker is
   a star, a note's stars are joined into its constellation, and each course has its own patch of night sky. Where
   everything stands comes from mapModel.ts and the look from map.css. */

const MASTERY = ["Unsure", "Getting it", "Mastered"];
export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const words = (m: MapMarker) => m.text || "A blank point";
/** How a marker is doing, in a word or two. */
export const doing = (m: MapMarker, brief = false) => (m.closed ? "Closed out" : MASTERY[m.mastery]) + (m.due && !m.closed ? " · due" : "") + (m.understanding === "unresolved" && !m.closed && !brief ? " · open question" : "");

export type Stars = { marks: MapMarker[]; notes: Map<string, MapNote>; byId: Map<string, MapMarker>; links: MapLink[]; next: string | null };

/** A note's markers in the order they stand on the page. */
function onPage(n: Note | undefined): Map<string, number> {
  const at = new Map<string, number>(), add = (id: unknown) => { if (typeof id === "string" && !at.has(id)) at.set(id, at.size); };
  type Node = { type?: string; attrs?: { id?: string }; marks?: { type: string; attrs?: { id?: string } }[]; content?: Node[] };
  const walk = (x: Node) => { if (x.type === "pin") add(x.attrs?.id); x.marks?.forEach(m => { if (m.type === "marker") add(m.attrs?.id); }); x.content?.forEach(walk); };
  if (n?.doc) walk(n.doc as Node);
  else for (const m of (n?.html || "").matchAll(/data-(?:marker|pin)="([^"]+)"/g)) add(m[1]);
  return at;
}

/** Every marker that still has its place in a note, the notes they're in, and the links between them. */
export function gather(): Stars {
  const live = liveMarkers().filter(m => !m.detachedAt), order = new Map([...new Set(live.map(m => m.noteId))].map(id => [id, onPage(note(id))]));
  const marks = live.map((m): MapMarker => ({ id: m.id, note: m.noteId, course: note(m.noteId)?.courseId || "", type: m.type, mastery: m.mastery, due: isDue(m) && recallable(m), dueAt: m.due,
    closed: !!m.closedAt, understanding: m.understanding || null, at: m.createdAt, text: (m.text || m.recallQ || "").trim(), weight: Math.min(1, (m.thread.length + (m.links?.length || 0)) / 6),
    // on a PDF: by page, then down it. In a written note: as it reads. Anything else comes after, oldest first.
    place: m.pdf ? m.pdf.page + (m.pdf.rects[0]?.[1] || 0) : order.get(m.noteId)!.get(m.id) ?? 1e6 }));
  const byId = new Map(marks.map(m => [m.id, m]));
  // when each note was first marked. Removed markers count too, so taking one off never moves the note.
  const since = new Map<string, number>();
  for (const m of state.markers.values()) since.set(m.noteId, Math.min(since.get(m.noteId) ?? Infinity, m.createdAt));
  const notes = new Map<string, MapNote>();
  for (const m of marks) if (!notes.has(m.note)) notes.set(m.note, { id: m.note, title: note(m.note)?.title?.trim() || "Untitled note", course: m.course, since: since.get(m.note)! });
  const links: MapLink[] = [], seen = new Set<string>();
  const join = (l: MapLink) => { const k = l.b ? [l.a, l.b].sort().join(" ") : `${l.a} ${l.note}`; if (!seen.has(k)) { seen.add(k); links.push(l); } };
  for (const m of live) {
    for (const b of m.links || []) if (b !== m.id && byId.has(b)) join({ a: m.id, b });
    for (const n of m.pages || []) if (n !== m.noteId && notes.has(n)) join({ a: m.id, note: n, page: true });
    if (m.linkNoteId && m.linkNoteId !== m.noteId && notes.has(m.linkNoteId)) join({ a: m.id, note: m.linkNoteId });
  }
  return { marks, notes, byId, links, next: nextUp(marks) };
}

/** What a marker is linked to: other markers, and whole notes. */
export type Tie = { marker?: string; note: string; text: string; how: string };
export function ties(s: Stars, id: string): Tie[] {
  const out: Tie[] = [], here = s.byId.get(id)!;
  for (const l of s.links) {
    if (l.a === id && l.note) out.push({ note: l.note, text: s.notes.get(l.note)!.title, how: l.page ? "A page from this" : "The whole note" });
    else if (l.b && (l.a === id || l.b === id)) { const o = s.byId.get(l.a === id ? l.b : l.a)!; out.push({ marker: o.id, note: o.note, text: words(o), how: o.note === here.note ? "In this note" : `In ${s.notes.get(o.note)!.title}` }); }
  }
  return out;
}

const f = (v: number) => v.toFixed(1);
const inkOf = (m: MapMarker) => inkState({ mastery: m.mastery as 0 | 1 | 2, closedAt: m.closed ? 1 : null });
/** What a screen reader hears for one marker. */
const spoken = (s: Stars, m: MapMarker) => { const t = ties(s, m.id); return `${TYPE_NAME[m.type as MarkerType] || "Marker"}: ${clip(words(m), 90).replace(/[^.?!…]$/, "$&.")} ${STATE_NAME[inkOf(m)]}${m.due && !m.closed ? ", due" : ""}${m.understanding === "unresolved" && !m.closed ? ", open question" : ""}.${t.length ? ` Linked to ${t.slice(0, 3).map(x => clip(x.text, 50)).join("; ")}${t.length > 3 ? ` and ${t.length - 3} more` : ""}.` : ""}`; };

const TICK = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.8 6.3 5 8.5 9.3 3.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const dataOf = (m: MapMarker, next: string | null) => `data-m="${esc(m.id)}" data-type="${esc(m.type)}" data-mastery="${inkOf(m)}"${m.closed ? " data-closed" : ""}${m.id === next ? " data-next" : ""}`;

/** The lines of a constellation: a thin one all along, and a bright one over every stretch between two learned stars. */
function lines(id: string, course: string, stars: { x: number; y: number; id: string }[], byId: Map<string, MapMarker>) {
  const lit = stars.slice(1).map((q, i) => (isLearned(byId.get(q.id)!) && isLearned(byId.get(stars[i].id)!) ? `M${f(stars[i].x)} ${f(stars[i].y)}L${f(q.x)} ${f(q.y)}` : "")).join("");
  return `<g class="mapcon" data-note="${esc(id)}" style="--c:${courseColor(course)}"><path class="mapline" d="M${stars.map(q => `${f(q.x)} ${f(q.y)}`).join("L")}"/>${lit ? `<path class="mapline lit" d="${lit}"/>` : ""}</g>`;
}
/** A few still, faint stars far behind. */
function dust(w: number, h: number) {
  const r = seeded("dust"); let s = "";
  for (let i = 0, n = Math.min(160, Math.round(w * h / 9000)); i < n; i++) s += `<circle cx="${f(r() * w)}" cy="${f(r() * h)}" r="${f(0.4 + r() * 0.6)}" opacity="${(0.12 + r() * 0.3).toFixed(2)}"/>`;
  return `<g class="mapdust">${s}</g>`;
}
/** Where a link to a whole note ends, by its name. */
const RING = "m-2.6 0a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0";
const learnedAll = (c: Con, s: Stars) => c.stars.every(q => isLearned(s.byId.get(q.id)!));

/** The whole sky. `live` makes the notes buttons; the stars themselves are found by where a tap lands (mapModel hit). */
export function skyHTML(g: Sky, s: Stars, live: boolean) {
  const cons = consOf(g), at = new Map(cons.flatMap(c => c.stars.map(q => [q.id, q] as const))), of = new Map(cons.map(c => [c.id, c])), all = [...at.values()], names = cons.map(c => c.name);
  const shown = s.links.filter(l => at.has(l.a) && (l.b ? at.has(l.b) : of.has(l.note!)));
  const threads = shown.map(l => { const a = at.get(l.a)!, b = l.b ? at.get(l.b)! : l.page ? of.get(l.note!)!.stars[0] : nameEnd(a, of.get(l.note!)!); return `<path class="maplink${l.page ? " page" : ""}" data-a="${esc(l.a)}" data-b="${esc(l.b || "")}" d="${arc(a, b, all, names, g.w, g.h)}${l.note && !l.page ? RING : ""}"/>`; }).join("");
  const big = Math.min(17, Math.max(9.5, g.step * 0.3));
  let i = 0;
  return `<svg class="mapground" aria-hidden="true" width="${f(g.w)}" height="${f(g.h)}" style="--veil:${(shown.length > 60 ? 0.16 : shown.length > 25 ? 0.34 : 0.5)}">${dust(g.w, g.h)}${cons.map(c => lines(c.id, c.course, c.stars, s.byId)).join("")}${threads}</svg>` + g.patches.map(p => {
    const name = courseName(p.id);
    return `<div class="mapcourse" data-course="${esc(p.id)}" style="--c:${courseColor(p.id)}"${live ? ` role="group" aria-label="${esc(`${name}, ${plural(p.cons.length, "note")}`)}"` : ""}>
      <span class="maplabel" aria-hidden="true" style="left:${f(p.label.x)}px;top:${f(p.label.y)}px;max-width:${f(p.box.w - 16)}px"><i></i><b>${esc(name)}</b></span>${p.cons.map(c => {
      const ms = c.stars.map(q => s.byId.get(q.id)!), done = ms.filter(isLearned).length, due = ms.filter(m => m.due && !m.closed).length, full = learnedAll(c, s);
      const stars = c.stars.map((q, n) => { const d = big + ms[n].weight * 4; return `<span class="mapmark" ${dataOf(ms[n], s.next)}${live ? ` aria-hidden="true"` : ""} style="left:${f(q.x)}px;top:${f(q.y)}px;--d:${f(d)}px">${ms[n].closed ? TICK : ""}</span>`; }).join("");
      return `<div class="mapnote${full ? " full" : ""}" data-note="${esc(c.id)}" style="--i:${i++}">${live ? `<button class="mapnote-hit" type="button" tabindex="-1" aria-label="${esc(`${c.title}. ${plural(ms.length, "marker")}, ${done} learned${due ? `, ${due} due` : ""}${s.next && c.stars.some(q => q.id === s.next) ? ", look at this next" : ""}.`)}" style="left:${f(c.box.x + 3)}px;top:${f(c.box.y)}px;width:${f(c.box.w - 6)}px;height:${f(c.box.h - 12)}px"></button>` : ""}
        <span class="mapnote-name${/\S{17}/.test(c.title) ? " longword" : ""}" aria-hidden="true" style="left:${f(c.name.x + c.name.w / 2)}px;top:${f(c.name.y)}px;width:${f(Math.min(c.box.w - 14, c.name.w + 34))}px">${full ? `${TICK}&#8288;` : ""}${esc(c.title)}</span>${stars}</div>`;
    }).join("")}</div>`;
  }).join("");
}

/** One note, opened up: its constellation with every marker's words, and the links between them. */
export function noteHTML(id: string, ids: string[], s: Stars, w: number, h: number) {
  const g = openNote(id, ids, w, h), at = new Map(g.stars.map(q => [q.id, q])), course = s.notes.get(id)!.course;
  const links = s.links.filter(l => at.has(l.a) && l.b && at.has(l.b)).map(l => `<path class="maplink" data-a="${esc(l.a)}" data-b="${esc(l.b)}" d="${arc(at.get(l.a)!, at.get(l.b!)!, g.stars, g.stars.map(q => q.box), w, g.h)}"/>`).join("");
  return { h: g.h, html: `<svg class="mapground" aria-hidden="true" width="${f(w)}" height="${f(g.h)}" style="--veil:.6">${dust(w, g.h)}${lines(id, course, g.stars, s.byId)}${links}</svg>
    <div class="mapnote on" data-note="${esc(id)}" style="--c:${courseColor(course)}">${g.stars.map((q, i) => {
      const m = s.byId.get(q.id)!, n = ties(s, q.id).length;
      return `<button class="mapmark" type="button" tabindex="-1" ${dataOf(m, s.next)} aria-label="${esc(spoken(s, m))}" style="left:${f(q.x)}px;top:${f(q.y)}px;--i:${i}"><i class="wsseal">${sealSVG(m.type as MarkerType, inkOf(m))}</i>
        <span class="mapwords" data-side="${q.side}" aria-hidden="true" style="left:${f(q.box.x - q.x)}px;top:${f(q.box.y - q.y)}px;width:${f(q.box.w)}px;height:${f(q.box.h)}px"><b>${esc(clip(words(m), 160))}</b><small>${m.id === s.next ? "Next · " : ""}${doing(m, true)}${n ? ` · ${plural(n, "link")}` : ""}</small></span></button>`;
    }).join("")}</div>` };
}

/* ---------- the small chart on the home page ---------- */
const watching = new WeakMap<HTMLElement, ResizeObserver>();
/** The same sky, as many notes as can still be read: the one to look at next and the latest first, each where it stands
    among the rest. A tap anywhere opens the full map (home.ts). */
export function renderMapPreview(el: HTMLElement) {
  watching.get(el)?.disconnect();
  const all = gather();
  el.hidden = !all.marks.length;
  if (el.hidden) { el.innerHTML = ""; return; }
  let w0 = 0;
  const draw = () => {
    const w = Math.round(el.clientWidth), h = Math.round(el.clientHeight);
    if (!w || Math.abs(w - w0) < 4) return;
    w0 = w;
    const first = all.next ? [all.byId.get(all.next)!.note] : [], fresh = [...all.notes.keys()].sort((a, b) => (note(b)?.updatedAt || 0) - (note(a)?.updatedAt || 0)), order = [...new Set([...first, ...fresh])];
    const at = (n: number) => { const show = new Set(order.slice(0, n)); return sky(all.marks.filter(m => show.has(m.note)), all.notes, { w, h, min: 22, max: 60, name: 12, plot: 118, patch: 118 }); };
    let n = Math.min(order.length, Math.max(1, Math.floor(w / 118) * 2)), g = at(n);
    while (n > 1 && (g.tall || g.patches.some(p => p.box.h < h))) g = at(--n);
    el.innerHTML = `<div class="mapworld" role="img" aria-label="${esc(`Your learning map: ${plural(all.marks.length, "marker")} in ${plural(all.notes.size, "note")}.`)}"><div aria-hidden="true">${skyHTML(g, all, false)}</div></div>`;
  };
  draw();
  const ro = new ResizeObserver(draw);
  ro.observe(el); watching.set(el, ro);
}
