import { liveMarkers, liveNotes, onChange, onRemote, state } from "../store";
import type { Note } from "../types";
import { $, esc, reducedMotion } from "../util";

/* What the study crew counts: pages finished, markers placed and markers mastered, each week (Monday to Sunday).
   A page is finished once it has real writing in it (about 70 words of your own; an imported PDF doesn't count on its
   own) or three markers. supabase/schema.sql (class_mates) counts classmates' weeks the same way. */

export const PAGE_CHARS = 400, PAGE_MARKERS = 3;
export const POINTS = { page: 10, marker: 2, mastered: 5 } as const;
export type Tally = { pages: number; markers: number; mastered: number };
export const points = (t: Tally) => t.pages * POINTS.page + t.markers * POINTS.marker + t.mastered * POINTS.mastered;

/** Monday 00:00 of the week `t` falls in. */
export function weekStart(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }

/** How close a note is to a finished page (0 to 1), and what would finish it. */
export function pageProgress(n: Note, markers: number) {
  const chars = n.pdf ? 0 : (n.plain || "").trim().length;
  const p = Math.min(1, Math.max(chars / PAGE_CHARS, markers / PAGE_MARKERS));
  const words = Math.max(1, Math.ceil((PAGE_CHARS - chars) / 6)), more = PAGE_MARKERS - markers;
  const need = p >= 1 ? "Finished" : n.pdf ? `${more} more marker${more === 1 ? "" : "s"}` : `~${words} more word${words === 1 ? "" : "s"} or ${more} marker${more === 1 ? "" : "s"}`;
  return { p, done: p >= 1, need };
}

/** The starter note LiveBoard writes for you, and the marker it puts there, aren't your work until you change them
    (the same 5 seconds sync.ts uses to tell an untouched starter note). */
const starterAt = () => { const w = state.meta.welcomeId ? state.notes.get(state.meta.welcomeId) : null; return w ? w.createdAt : null; };
const mine = () => {
  const w = state.meta.welcomeId, at = starterAt();
  return {
    notes: liveNotes().filter(n => !(n.id === w && n.updatedAt - n.createdAt < 5000)),
    markers: liveMarkers().filter(m => !(m.noteId === w && at !== null && m.createdAt - at < 5000))
  };
};
function markersByNote(ms = mine().markers) {
  const by = new Map<string, number>();
  for (const m of ms) by.set(m.noteId, (by.get(m.noteId) || 0) + 1);
  return by;
}

/** Your week, from your own notebook. */
export function myWeek() {
  const ws = weekStart(), { notes: all, markers: ms } = mine(), by = markersByNote(ms);
  const notes = all.filter(n => n.updatedAt >= ws);
  const rows = notes.map(n => ({ n, ...pageProgress(n, by.get(n.id) || 0) }));
  const t: Tally = { pages: rows.filter(r => r.done).length, markers: ms.filter(m => m.createdAt >= ws).length, mastered: ms.filter(m => m.mastery === 2 && m.updatedAt >= ws).length };
  const going = rows.filter(r => !r.done && (r.p > 0 || r.n.updatedAt > Date.now() - 2 * 864e5)).sort((a, b) => b.p - a.p || b.n.updatedAt - a.n.updatedAt).slice(0, 3);
  return { ...t, points: points(t), going };
}

/* ---------- finishing a page, while you write ---------- */
const DONE = "lb-pages-done";
const doneIds = (): Set<string> | null => { try { const v = JSON.parse(localStorage.getItem(DONE) || "null"); return Array.isArray(v) ? new Set(v.map(String)) : null; } catch { return null; } };
const keep = (s: Set<string>) => { try { localStorage.setItem(DONE, JSON.stringify([...s].slice(-400))); } catch { /* storage blocked */ } };
let goalOf: () => number = () => 10;

/** Celebrates each page the moment it's finished: once per page, and only one you worked on here. A page that arrives
    finished (the welcome notes, an import, a lecture summary, an edit synced from another device) is counted quietly. */
const quiet = new Set<string>();
export function watchPages(goal: () => number) {
  goalOf = goal;
  let t = 0;
  onRemote((k, ids) => { for (const id of ids) { const n = k === "notes" ? id : k === "markers" ? state.markers.get(id)?.noteId : null; if (n) quiet.add(n); } });
  onChange(k => { if (k !== "notes" && k !== "markers") return; clearTimeout(t); t = window.setTimeout(check, 400); });
  check(true);
}
function check(first = false) {
  const by = markersByNote(), have = doneIds();
  const now = mine().notes.filter(n => pageProgress(n, by.get(n.id) || 0).done);
  if (!have) { keep(new Set(now.map(n => n.id))); return; } // first run on this device: what's done already isn't news
  const fresh = first ? [] : now.filter(n => !have.has(n.id) && !quiet.has(n.id) && n.updatedAt > Date.now() - 20_000 && n.updatedAt - n.createdAt > 5000);
  quiet.clear();
  now.forEach(n => have.add(n.id));
  keep(have);
  if (fresh.length && document.visibilityState === "visible") celebrate(fresh[0].title);
}

function celebrate(title: string) {
  $("#pagedone")?.remove();
  const w = myWeek(), goal = goalOf(), hit = w.pages === goal;
  const el = document.createElement("div");
  el.id = "pagedone"; el.className = "pagedone" + (hit ? " goal" : "");
  el.setAttribute("role", "status");
  el.innerHTML = `<span class="pdicon" aria-hidden="true">${hit ? "🏆" : "📄"}</span><div><b>${hit ? "Weekly goal hit!" : "Page complete!"} <em>+${POINTS.page} pts</em></b>
    <span>${esc(title)}</span><i class="pdbar" style="--p:${Math.min(100, (100 * w.pages) / Math.max(1, goal))}%"></i><small>${w.pages} of ${goal} pages this week · ${w.points} pts</small></div>`;
  document.body.appendChild(el);
  if (!reducedMotion()) {
    const r = el.getBoundingClientRect();
    for (let i = 0; i < 14; i++) {
      const s = document.createElement("span");
      s.className = "frburst"; s.textContent = ["📄", "✨", "⭐", "🎉"][i % 4];
      const a = -Math.PI / 2 + (i / 13 - 0.5) * Math.PI * 1.1, d = 70 + Math.random() * 70;
      s.style.cssText = `left:${r.left + 28}px;top:${r.top + 24}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--r:${(Math.random() * 2 - 1) * 70}deg`;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 900);
    }
  }
  setTimeout(() => el.classList.add("out"), 4200);
  setTimeout(() => el.remove(), 4700);
}
