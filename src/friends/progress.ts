import { liveMarkers, liveNotes, onChange, onRemote, state } from "../store";
import type { Note } from "../types";
import { $, esc, reducedMotion } from "../util";
import { ic } from "../icons";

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
  const finished = rows.filter(r => r.done).map(r => r.n).sort((a, b) => b.updatedAt - a.updatedAt);
  return { ...t, points: points(t), going, finished };
}

/* ---------- finishing a page, while you write ---------- */
const DONE = "lb-pages-done";
const doneIds = (): Set<string> | null => { try { const v = JSON.parse(localStorage.getItem(DONE) || "null"); return Array.isArray(v) ? new Set(v.map(String)) : null; } catch { return null; } };
const keep = (s: Set<string>) => { try { localStorage.setItem(DONE, JSON.stringify([...s].slice(-400))); } catch { /* storage blocked */ } };
let goalOf: () => number = () => 10;
/** Who you just passed on the leaderboard, if anyone (src/friends/friends.ts knows the board). */
let passedOf: (before: number, after: number) => string | null = () => null;

/** Celebrates each page the moment it's finished: once per page, and only one you worked on here. A page that arrives
    finished (the welcome notes, an import, a lecture summary, an edit synced from another device) is counted quietly. */
const quiet = new Set<string>();
export function watchPages(goal: () => number, passed?: (before: number, after: number) => string | null) {
  goalOf = goal;
  if (passed) passedOf = passed;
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

/** A finished page, made a moment of: the page gets stamped, its block drops into the week, the milestone it reached is
    named, confetti, and then the card flies into the Crew tab. Nothing takes the focus, so writing carries on. */
function celebrate(title: string) {
  $("#pagedone")?.remove();
  const w = myWeek(), goal = goalOf(), n = w.pages, hit = n === goal, over = n > goal;
  const passed = passedOf(w.points - POINTS.page, w.points);
  const half = Math.ceil(goal / 2);
  const line = hit ? `That's ${goal} page${goal === 1 ? "" : "s"} this week. Weekly goal hit!`
    : n === 1 ? "First page this week. The streak starts here."
    : over ? `${n - goal} past your weekly goal. Unstoppable.`
    : goal >= 4 && n === half ? `Halfway to your goal: ${goal - n} to go.`
    : `${goal - n} more to hit your weekly goal.`;
  const blocks = Array.from({ length: Math.min(30, Math.max(goal, n)) }, (_, i) => `<i class="${i < n - 1 ? (i >= goal ? "over" : "on") : i === n - 1 ? "new" + (i >= goal ? " over" : "") : ""}" style="--i:${i}"></i>`).join("");
  const el = document.createElement("div");
  el.id = "pagedone"; el.className = "pagedone" + (hit ? " goal" : over ? " over" : "");
  el.setAttribute("role", "status");
  el.innerHTML = `<div class="pdpage" aria-hidden="true"><i></i><i></i><i></i><i></i><span class="pdstamp">${hit ? "GOAL!" : "DONE"}</span></div>
    <div class="pdtext"><b>${hit ? "Weekly goal hit!" : "Page complete!"} <em>+${POINTS.page} pts</em></b>
      <span class="pdtitle">${esc(title || "Untitled")}</span>
      <span class="pdline">${esc(line)}</span>${passed ? `<span class="pdpass">${ic("up")} ${esc(passed)}</span>` : ""}
      <div class="pdblocks" aria-hidden="true">${blocks}</div>
      <small>${n} of ${goal} pages this week · ${w.points} pts</small></div>`;
  document.body.appendChild(el);
  dispatchEvent(new Event("lb-crew")); // the Crew tab's ring and count catch up
  if (!reducedMotion()) {
    const r = el.querySelector(".pdpage")!.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const colors = ["var(--g1)", "var(--g2)", "var(--g3)", "var(--g4)", "var(--g5)", "var(--g6)", "var(--g7)"], count = hit ? 56 : 34;
    for (let i = 0; i < count; i++) {
      const s = document.createElement("span"), emoji = i % 6 === 0;
      s.className = emoji ? "frburst" : "pdconf";
      if (emoji) { s.innerHTML = ic(hit ? ["trophy", "star", "medal"][i % 3] : ["page", "sparkle", "star"][i % 3]); s.style.color = colors[i % colors.length]; }
      else s.style.background = colors[i % colors.length];
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5, d = 90 + Math.random() * (hit ? 190 : 130);
      s.style.cssText += `;left:${cx}px;top:${cy}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--r:${(Math.random() * 2 - 1) * 540}deg;--d:${Math.round(Math.random() * 120)}ms`;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 1500);
    }
  }
  // off into the Crew tab, which takes the points with a little bounce
  setTimeout(() => {
    const tab = $("#frBtn");
    if (tab && !reducedMotion()) {
      const a = el.getBoundingClientRect(), b = tab.getBoundingClientRect();
      el.style.setProperty("--fx", `${b.left + b.width / 2 - (a.left + a.width / 2)}px`);
      el.style.setProperty("--fy", `${b.top + b.height / 2 - (a.top + a.height / 2)}px`);
      el.classList.add("fly");
      setTimeout(() => { tab.classList.remove("gain"); void tab.offsetWidth; tab.classList.add("gain"); tab.dataset.gain = `+${POINTS.page}`; setTimeout(() => tab.classList.remove("gain"), 1400); }, 520);
    } else el.classList.add("out");
  }, hit ? 4600 : 4000);
  setTimeout(() => el.remove(), hit ? 5200 : 4600);
}
