import { inkState, sealSVG, STATE_NAME, TYPE_NAME } from "../editor/markerInk";
import { courseColor, courseName, liveMarkers, note, state } from "../store";
import { isDue, recallable } from "../study";
import { esc } from "../util";
import { type Garden, type MapMarker, type MapNote, type Plant, garden, isOpen, namePad, nextUp } from "./mapModel";

/* The ink garden as markup, shared by the full map (map.ts) and the small one on the home page. Where everything stands
   comes from mapModel.ts, the seals from the editor (markerInk.ts), and the look from map.css. */

const MASTERY = ["Unsure", "Getting it", "Mastered"];
export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** How a marker is doing, in a word or two. */
export const doing = (m: MapMarker) => (m.closed ? "Closed out" : MASTERY[m.mastery]) + (m.due && !m.closed ? " · due" : "") + (m.understanding === "unresolved" && !m.closed ? " · open question" : "");

export type Beds = { marks: MapMarker[]; notes: Map<string, MapNote>; byId: Map<string, MapMarker>; next: string[] };

/** Every marker that still has its place in a note, and the notes they're in. */
export function beds(): Beds {
  const live = liveMarkers().filter(m => !m.detachedAt);
  const marks: MapMarker[] = live.map(m => ({ id: m.id, note: m.noteId, course: note(m.noteId)?.courseId || "", type: m.type, mastery: m.mastery, due: isDue(m) && recallable(m), dueAt: m.due,
    closed: !!m.closedAt, understanding: m.understanding || null, at: m.createdAt, text: m.text || m.recallQ || "" }));
  // when each note was first marked. Removed markers count too, so taking one off never moves the plant.
  const since = new Map<string, number>();
  for (const m of state.markers.values()) since.set(m.noteId, Math.min(since.get(m.noteId) ?? Infinity, m.createdAt));
  const notes = new Map<string, MapNote>();
  for (const m of marks) if (!notes.has(m.note)) notes.set(m.note, { id: m.note, title: note(m.note)?.title?.trim() || "Untitled note", course: m.course, since: since.get(m.note)! });
  return { marks, notes, byId: new Map(marks.map(m => [m.id, m])), next: nextUp(marks) };
}

const f = (v: number) => v.toFixed(1);
/** What a screen reader hears for one marker. */
const spoken = (m: MapMarker, title: string) => `${TYPE_NAME[m.type as keyof typeof TYPE_NAME] || "Marker"}: ${clip(m.text || "a blank point", 90).replace(/[^.?!…]$/, "$&.")} ${STATE_NAME[inkOf(m)]}${m.due && !m.closed ? ", due" : ""}${m.understanding === "unresolved" && !m.closed ? ", open question" : ""}. In ${title}.`;
const inkOf = (m: MapMarker) => inkState({ mastery: m.mastery as 0 | 1 | 2, closedAt: m.closed ? 1 : null });

/** The sky, the sun and the hills, back to front. */
export function ground(g: Garden, sunOn: Plant | null) {
  const wide = g.rows === 1, r = sunOn ? (wide ? Math.min(235, g.rowH * 0.34, g.w * 0.4) : Math.min(sunOn.slot * (g.rolls ? 0.85 : 0.62), g.rowH * 0.42)) : Math.min(120, g.rowH * 0.24);
  // with nothing left to look at, the sun is simply out
  const sun = sunOn ? `<circle class="mapsun" cx="${f(sunOn.x)}" cy="${f(sunOn.y - sunOn.h * 0.56)}" r="${f(r)}"/>` : `<circle class="mapsun" cx="${f(g.w * 0.82)}" cy="${f(g.rowH * 0.4)}" r="${f(r)}"/>`;
  const at = sunOn ? sunOn.row : 0;
  let s = "";
  for (let i = 0; i < g.rows; i++) {
    const hs = g.hills.filter(h => h.row === i), c = (h: { course: string }) => `style="--c:${courseColor(h.course)}"`;
    if (i === at) s += sun;
    s += hs.map(h => (h.far ? `<path class="mapfar" ${c(h)} d="${h.far}"/>` : "")).join("") + hs.map(h => `<path class="maphill" ${c(h)} d="${h.path}"/>`).join("");
  }
  return `<svg class="mapground" aria-hidden="true" width="1" height="1">${s}</svg>`;
}

const stem = (p: Plant) => `<path class="mapstem" stroke-width="${f(Math.max(1.8, p.q * 0.085))}" d="${p.stem}"/><path class="maptwig" stroke-width="${f(Math.max(1.2, p.q * 0.045))}" d="${p.twigs}"/>`;
const spotCSS = (s: Plant["spots"][number], q: number) => `left:${f(s.x - q / 2)}px;top:${f(s.y - q / 2)}px;width:${f(q)}px;height:${f(q)}px;--s:${(s.s / q).toFixed(2)}`;

/** Moves a plant's stem and seals to another shape (a bushy one straightens up when its note opens). */
export function reshape(el: HTMLElement, p: Plant) {
  el.querySelector(".mapstalk")!.innerHTML = stem(p);
  el.querySelectorAll<HTMLElement>(".mapmark").forEach((m, i) => { m.style.cssText = spotCSS(p.spots[i], p.q); });
}

/** Every course with its plants, in order: course, note, marker from the tip down. `live` makes them buttons. */
export function plants(g: Garden, b: Beds, live: boolean) {
  const no = new Map(b.next.map((id, i) => [id, i + 1])), sway = b.next[0];
  let i = 0;
  return g.courses.map(c => {
    const name = courseName(c.id), hills = g.hills.filter(h => h.course === c.id);
    const label = hills.map(h => `<span class="maphill-label" aria-hidden="true" style="left:${f((h.x0 + h.x1) / 2)}px;top:${f(h.labelY)}px;max-width:${f(h.x1 - h.x0)}px">${esc(name)}</span>`).join("");
    return `<div class="mapcourse" data-course="${esc(c.id)}" style="--c:${courseColor(c.id)}"${live ? ` role="group" aria-label="${esc(`${name}, ${plural(c.plants.length, "note")}`)}"` : ""}>${label}${c.plants.map(p => {
      const title = b.notes.get(p.id)!.title;
      const seals = p.markers.map((id, n) => {
        const m = b.byId.get(id)!, k = no.get(id);
        const data = `class="mapmark" data-m="${esc(id)}" data-type="${esc(m.type)}" data-state="${isOpen(m) ? "open" : "settled"}"${m.due && !m.closed ? " data-due" : ""}${m.closed ? " data-closed" : ""}${k ? ` data-next="${k}"` : ""} style="${spotCSS(p.spots[n], p.q)}"`;
        const inner = `<i class="wsseal" data-mastery="${inkOf(m)}">${sealSVG(m.type as Parameters<typeof sealSVG>[0], inkOf(m), true)}</i>${k && k > 1 ? `<b class="mapno" aria-hidden="true">${k}</b>` : ""}`;
        return live ? `<button type="button" tabindex="-1" ${data} aria-label="${esc(spoken(m, title))}">${inner}</button>` : `<span ${data}>${inner}</span>`;
      }).join("");
      const top = p.h + p.q, says = `${title}. ${plural(p.markers.length, "marker")}: ${p.open} open${p.due ? `, ${p.due} due` : ""}.`;
      return `<div class="mapnote${p.markers.includes(sway) ? " next" : ""}" data-note="${esc(p.id)}" style="left:${f(p.x)}px;top:${f(p.y)}px;--i:${i++}">
        ${live ? `<button class="mapnote-hit" type="button" tabindex="-1" aria-label="${esc(says)}" style="left:${f(-p.slot / 2)}px;top:${f(-top)}px;width:${f(p.slot)}px;height:${f(top + 12 + g.name * 3.42)}px"></button>` : ""}
        <span class="mapnote-name" aria-hidden="true" style="width:${f(p.slot)}px;left:${f(-p.slot / 2)}px;padding:0 ${namePad(title)}px">${esc(title)}</span>
        <div class="mapgrow"><svg class="mapstalk" aria-hidden="true" width="1" height="1">${stem(p)}</svg><div class="mapnote-marks"${live ? " inert" : ""}>${seals}</div></div></div>`;
    }).join("")}</div>`;
  }).join("");
}

export const plantOf = (g: Garden, marker?: string) => (marker && g.plants.find(p => p.markers.includes(marker))) || null;

/* ---------- The small garden on the home page ---------- */
const watching = new WeakMap<HTMLElement, ResizeObserver>();
/** One row of the garden: as many notes as fit, the ones to look at next and the latest first, each where it stands in the
    whole map. A tap anywhere opens the full one (home.ts). */
export function renderGardenPreview(el: HTMLElement) {
  watching.get(el)?.disconnect();
  const all = beds();
  el.hidden = !all.marks.length;
  if (el.hidden) { el.innerHTML = ""; return; }
  let w0 = 0;
  const draw = () => {
    const w = Math.round(el.clientWidth), h = Math.round(el.clientHeight);
    if (!w || Math.abs(w - w0) < 4) return;
    w0 = w;
    const ahead = all.next.map(id => all.byId.get(id)!.note), fresh = [...all.notes.keys()].sort((a, b) => (note(b)?.updatedAt || 0) - (note(a)?.updatedAt || 0));
    const show = new Set([...new Set([...ahead, ...fresh])].slice(0, Math.max(1, Math.floor(w / 92))));
    const b = { ...all, marks: all.marks.filter(m => show.has(m.note)) }, g = garden(b.marks, b.notes, { w, h, oneRow: true });
    el.innerHTML = `<div class="mapworld" role="img" aria-label="${esc(`Your learning map: ${plural(all.marks.length, "marker")} in ${plural(all.notes.size, "note")}.`)}" style="--name:${f(g.name)}px"><div class="mapinner" aria-hidden="true">${ground(g, plantOf(g, b.next[0]))}${plants(g, b, false)}</div></div>`;
  };
  draw();
  const ro = new ResizeObserver(draw);
  ro.observe(el); watching.set(el, ro);
}
