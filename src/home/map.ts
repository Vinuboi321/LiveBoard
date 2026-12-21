import { courseColor, courseName, liveMarkers, note } from "../store";
import { forecast, isDue, recallable } from "../study";
import { $, DAY, esc, reducedMotion } from "../util";
import "./map.css";
import { type Atlas, type MapMarker, type MapNote, type NoteNode, type View, clampView, fit, fitSpot, hit, isOpen, layout, nextUp, step, toWorld, trailBadges, zoomAt } from "./mapModel";

/* The learning map: every marker you've placed, as a star in a night sky. Each note is a cluster sized by how many
   markers it holds, and each course is a soft region holding its notes. Inside a cluster the open markers (unsure,
   getting it, due, an unresolved question) burn bright in the core and the settled ones (mastered, understood, closed
   out) sit quietly around the rim, whose arc shows how much of the note is settled. A dotted trail links the few open
   markers to look at next. Pinch, scroll or drag to move around; tap a cluster to glide into it, tap a star to jump to
   that marker in its note. Beside it, one column answers "how am I doing overall?". Opens out of the small sky chart on
   the home page and folds back into it. The layout and camera math live in mapModel.ts.

   STYLE HOOKS (stable: restyle these from src/home/map.css; the markup and logic depend on nothing else)
   Containers
     #mapView.mapview            the whole map (fixed, over the home page). [data-level="all" | "course" | "note"]
     .maphead, .mapsum           title row and its one-line summary
     .mapbody                    stage + side column
     .mapstage                   the night-sky panel holding the canvas, controls and legend
     .mapcanvas                  the pan/zoom surface (pointer gestures land here). [data-drag] while dragging
     .mapworld                   everything that moves with the camera. [data-pick] when a course is picked,
                                 [data-focus] when a note is open
   On the map
     .mapregion                  a course's region. [data-course], .picked; CSS var --c (course colour)
       .mapregion-label          its name
     .mapnote                    a note's cluster. [data-note] [data-course], .on (the open note), .dim (outside the
                                 picked course, or not the open note); vars --c, --nr (radius, map units), --done (0–100, share settled)
       .mapnote-hit              the cluster's button (focusable; tap or Enter glides in)
       .mapnote-label            its title (shown once the cluster is big enough on screen)
     .mapmark                    one marker. [data-m] [data-type] (note|question|explain|math|visual|link|reminder,
                                 so --tc from styles.css applies) [data-mastery] (0|1|2) [data-state] (open|settled)
                                 [data-due] [data-closed] [data-next] (1–5 on the look-at-next trail; [data-next-all] is the
                                 whole-map badge: "1·2" on a note's first, empty on the rest), .hot (pointed
                                 at from the side list); var --mr (radius, map units)
     .maplines                   the SVG layer: .maptrail (look-at-next path), .maplink (links between markers, .on when
                                 touching the open note), .maptether (a page to the marker it was expanded from)
   Around it
     .mapzoom button[data-zoom]  in | out | fit
     .mapback                    "Whole map" (shown when zoomed in)
     .maplegend                  the key; .maptip, .maptip[data-type] the hover label; .maphint the gesture hint
   Side column (.mapside[data-panel="all" | "note"])
     .mring/.mringin, .mlegend, .mcourses/.mcourse[aria-pressed], .mdone, .mstats  (overall, as before)
     .mapnext, .mapnext-item[data-m]  the look-at-next list; .mapnext-why its reason
     .mapnotehead, .mapsplit (open/settled bar: u.open, u.settled), .mapitems, .mapitem[data-m][data-state]
   CSS variables (on .mapworld, set by the camera; registered so they animate)
     --x, --y  pan in px; --k  zoom scale (1 = one map unit per px). Use calc(1 / var(--k)) to keep things screen-sized.
   Colours (set on .mapview, defaults in map.css; the stage is always a night sky, so they hold in every theme)
     --map-sky, --map-ink, --map-dim, --map-faint, --map-open, --map-settled, --map-trail
   Also: .mapquiet (an empty list's line), .mapsr (the screen-reader announcer; keep it visually hidden).
   The older rules for .mapview, .maphead, .mapclose, .mapbody, .mapside and the overall widgets (.mring … .mstats)
   still sit in src/styles.css; map.css builds on them, and a visual pass can override them from map.css. */

let closing = false;
let escHandler: ((e: KeyboardEvent) => void) | null = null;
let ro: ResizeObserver | null = null;

export const mapOpen = () => !!$("#mapView");

const MASTERY = ["Unsure", "Getting it", "Mastered"];
const TYPE: Record<string, string> = { note: "Note", question: "Question", explain: "Explain", math: "Math", visual: "Visual", link: "Link", reminder: "Reminder" };
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Why a marker is on the look-at-next list, in a word or two. */
function why(m: MapMarker) {
  if (m.understanding === "unresolved") return "open question";
  if (m.due) return m.mastery === 0 ? "due · unsure" : "due";
  return m.mastery === 0 ? "unsure" : "getting it";
}

/** What a screen reader hears for one marker. */
function markerLabel(m: MapMarker, noteTitle: string) {
  const state = m.closed ? "closed out" : isOpen(m) ? MASTERY[m.mastery].toLowerCase() : "settled";
  return `${TYPE[m.type] || "Marker"}: ${clip(m.text || "a blank point", 90)}. ${state}${m.due && !m.closed ? ", due" : ""}${m.understanding === "unresolved" ? ", open question" : ""}. In ${noteTitle}.`;
}

export function openMap(opts: { from: HTMLElement | null; openMarker: (id: string) => void; streak: number }) {
  if (mapOpen()) return;
  closing = false;
  // ---- the data
  const live = liveMarkers().filter(m => !m.detachedAt);
  const ids = new Set(live.map(m => m.id));
  const marks: MapMarker[] = live.map(m => ({ id: m.id, note: m.noteId, course: note(m.noteId)?.courseId || "", type: m.type, mastery: m.mastery, due: isDue(m) && recallable(m), dueAt: m.due,
    closed: !!m.closedAt, understanding: m.understanding || null, at: m.createdAt, text: m.text || m.recallQ || "", links: m.links }));
  const byId = new Map(marks.map(m => [m.id, m]));
  const notes = new Map<string, MapNote>();
  for (const m of marks) if (!notes.has(m.note)) {
    const n = note(m.note);
    notes.set(m.note, { id: m.note, title: n?.title?.trim() || "Untitled note", course: n?.courseId || "", parent: n?.from && ids.has(n.from.marker) ? n.from.marker : null });
  }
  // the stage's shape (as map.css lays it out), so a phone gets a tall map and a laptop a wide one
  const vw = innerWidth, vh = innerHeight, narrow = vw <= 900;
  const aspect = narrow ? (vw - 40) / Math.max(320, vh * 0.62) : (Math.min(1480, vw - 40) - 316) / Math.max(300, vh - 190);
  const atlas: Atlas = layout(marks, notes, courseName, Math.min(2.4, Math.max(0.45, aspect)));
  const trail = nextUp(marks, 5);
  const nodeOf = new Map(atlas.notes.map(n => [n.id, n]));

  const counts = [0, 0, 0];
  marks.forEach(m => counts[m.mastery]++);
  const pct = marks.length ? Math.round(100 * (counts[1] * 0.5 + counts[2]) / marks.length) : 0;
  const open = marks.filter(isOpen).length;
  const due = marks.filter(m => m.due).length;
  const closed = live.filter(m => m.closedAt).sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
  const week = live.filter(m => m.createdAt > Date.now() - 7 * DAY).length;
  const ahead = forecast().reduce((t, d) => t + d.n, 0);

  // ---- the markup
  const b = atlas.bounds;
  const lines = (() => {
    let s = "";
    const seen = new Set<string>();
    for (const m of marks) for (const o of m.links || []) {
      const key = [m.id, o].sort().join("|"), p = atlas.marks.get(m.id), q = atlas.marks.get(o);
      if (seen.has(key) || !p || !q) continue;
      seen.add(key);
      s += `<path class="maplink" data-na="${esc(p.note)}" data-nb="${esc(q.note)}" d="M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}"/>`;
    }
    for (const n of atlas.notes) if (n.parent) {
      const p = atlas.marks.get(n.parent); if (!p) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y) || 1, ex = n.x - (n.x - p.x) * n.r / d, ey = n.y - (n.y - p.y) * n.r / d;
      s += `<path class="maptether" d="M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}"/>`;
    }
    const pts = trail.map(id => atlas.marks.get(id)!).filter(Boolean);
    if (pts.length > 1) s += `<path class="maptrail" d="M${pts.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}"/>`;
    return s;
  })();
  const regions = atlas.courses.map(c => `<div class="mapregion" data-course="${esc(c.id)}" style="--c:${courseColor(c.id)};left:${(c.x - c.r).toFixed(1)}px;top:${(c.y - c.r).toFixed(1)}px;width:${(2 * c.r).toFixed(1)}px;height:${(2 * c.r).toFixed(1)}px"><span class="mapregion-label">${esc(courseName(c.id))}</span></div>`).join("");
  const nextNo = new Map(trail.map((id, i) => [id, i + 1]));
  const badge = trailBadges(trail, id => byId.get(id)!.note); // one badge per cluster on the whole map, so they never stack
  const clusters = atlas.notes.map(n => {
    const ox = n.x - n.r, oy = n.y - n.r, title = notes.get(n.id)!.title;
    const ms = n.markers.map(id => {
      const m = byId.get(id)!, s = atlas.marks.get(id)!;
      return `<button class="mapmark" type="button" tabindex="-1" data-m="${esc(id)}" data-type="${esc(m.type)}" data-mastery="${m.mastery}" data-state="${s.open ? "open" : "settled"}"${m.due && !m.closed ? ' data-due="true"' : ""}${m.closed ? ' data-closed="true"' : ""}${nextNo.has(id) ? ` data-next="${nextNo.get(id)}" data-next-all="${badge.get(id) ?? ""}"` : ""} style="--mr:${s.r};left:${(s.x - ox).toFixed(1)}px;top:${(s.y - oy).toFixed(1)}px" aria-label="${esc(markerLabel(m, title))}"></button>`;
    }).join("");
    const label = `${title}, ${courseName(n.course)}. ${plural(n.markers.length, "marker")}: ${n.open} open${n.due ? `, ${n.due} due` : ""}.`;
    return `<div class="mapnote" data-note="${esc(n.id)}" data-course="${esc(n.course)}" style="--c:${courseColor(n.course)};--nr:${n.r.toFixed(1)};--done:${Math.round(100 * n.settled / Math.max(1, n.markers.length))};left:${ox.toFixed(1)}px;top:${oy.toFixed(1)}px;width:${(2 * n.r).toFixed(1)}px;height:${(2 * n.r).toFixed(1)}px">
      <button class="mapnote-hit" type="button" tabindex="-1" aria-label="${esc(label)}"></button>
      <span class="mapnote-label" aria-hidden="true">${esc(clip(title, 34))}</span><div class="mapnote-marks" inert>${ms}</div></div>`;
  }).join("");

  // one row per course, biggest first (the side column's "By course")
  const rows = atlas.courses.map(c => {
    const cs = [0, 0, 0];
    for (const n of c.notes) for (const id of n.markers) cs[byId.get(id)!.mastery]++;
    return { c, cs };
  });
  const overview = `
    <div class="mring" style="--p:${pct}"><div class="mringin"><b>${pct}%</b><small>learned</small></div></div>
    <div class="mlegend">${(["Unsure", "Getting it", "Mastered"] as const).map((l, i) => `<span><i data-mastery="${i}"></i><b>${counts[i]}</b>${l}</span>`).join("")}</div>
    <h3>Look at next</h3>
    ${trail.length ? `<ol class="mapnext">${trail.map((id, i) => { const m = byId.get(id)!; return `<li><button class="mapnext-item" type="button" data-m="${esc(id)}" data-type="${esc(m.type)}" title="Open this marker in its note"><i aria-hidden="true">${i + 1}</i><span>${esc(clip(m.text || "A blank point", 70))}<small>${esc(clip(notes.get(m.note)!.title, 40))} · <em class="mapnext-why">${why(m)}</em></small></span></button></li>`; }).join("")}</ol>`
      : `<p class="mapquiet">Nothing open right now. Everything you've marked is settled.</p>`}
    <h3>By course</h3>
    <div class="mcourses">${rows.map(({ c, cs }) => `<button class="mcourse" type="button" data-c="${esc(c.id)}" style="--c:${courseColor(c.id)}" aria-pressed="false" title="Zoom to ${esc(courseName(c.id))}">
        <span class="mcn"><i></i>${esc(courseName(c.id))}</span><span class="mcc">${c.count}${c.open ? ` · ${c.open} open` : ""}${c.due ? ` · <em>${c.due} due</em>` : ""}</span>
        <span class="mbar">${cs.map((v, i) => (v ? `<u data-mastery="${i}" style="flex:${v}"></u>` : "")).join("")}</span></button>`).join("")}</div>
    ${closed.length ? `<h3>Closed out · ${plural(closed.length, "milestone")}</h3>
    <div class="mdone">${closed.slice(0, 6).map(m => `<button type="button" data-m="${esc(m.id)}" title="Open this marker"><i aria-hidden="true">✓</i><span>${esc(clip(m.text || m.recallQ || note(m.noteId)?.title || "Marker", 60))}</span><small>${new Date(m.closedAt!).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small></button>`).join("")}${closed.length > 6 ? `<p>and ${closed.length - 6} more on the map</p>` : ""}</div>` : ""}
    <div class="mstats"><div><b>${opts.streak}</b><small>day streak</small></div><div><b>${week}</b><small>marked this week</small></div><div><b>${ahead}</b><small>due in 7 days</small></div></div>`;

  const el = document.createElement("div");
  el.id = "mapView";
  el.className = "mapview";
  el.dataset.level = "all";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "Your learning map");
  el.style.top = ($(".top")?.getBoundingClientRect().bottom ?? 0) + "px";
  el.innerHTML = `<header class="maphead"><div><h2>Your learning map</h2>
      <p class="mapsum">${plural(marks.length, "marker")} in ${plural(notes.size, "note")} · ${open ? `${open} open` : "all settled"} · ${due ? `${due} due for recall` : "nothing due"}</p></div>
      <button class="mapclose" id="mapClose" type="button" aria-label="Close the map">Close<kbd>Esc</kbd></button></header>
    <div class="mapbody">
      <section class="mapstage" aria-label="Map of your markers">
        <div class="mapcanvas" id="mapCanvas" role="group" aria-roledescription="map" aria-label="${esc(`${plural(atlas.notes.length, "note")} in ${plural(atlas.courses.length, "course")}. Arrow keys move between notes, Enter looks inside one, Escape steps back out.`)}">
          <div class="mapworld" id="mapWorld">
            <svg class="maplines" aria-hidden="true" style="left:${b.x.toFixed(1)}px;top:${b.y.toFixed(1)}px;width:${b.w.toFixed(1)}px;height:${b.h.toFixed(1)}px" viewBox="${b.x.toFixed(1)} ${b.y.toFixed(1)} ${b.w.toFixed(1)} ${b.h.toFixed(1)}">${lines}</svg>
            ${regions}${clusters}
          </div>
        </div>
        <button class="mapback" id="mapBack" type="button" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Whole map</button>
        <div class="mapzoom" role="group" aria-label="Zoom">
          <button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="fit" aria-label="Show the whole map"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        </div>
        <div class="maplegend" aria-hidden="true"><span><i class="k-open"></i>open</span><span><i class="k-settled"></i>settled</span>${due ? `<span><i class="k-due"></i>due</span>` : ""}${trail.length > 1 ? `<span><i class="k-trail"></i>look at next</span>` : ""}</div>
        <p class="maphint" aria-hidden="true">Tap a cluster to look inside, a star to open it</p>
        <div class="maptip" id="mapTip" hidden></div>
        <span class="mapsr" aria-live="polite" id="mapLive"></span>
      </section>
      <aside class="mapside" id="mapSide" data-panel="all" aria-label="How you're doing">${overview}</aside></div>`;
  document.body.appendChild(el);

  const canvas = $("#mapCanvas", el)!, world = $("#mapWorld", el)!, side = $("#mapSide", el)!, tip = $("#mapTip", el)!, back = $("#mapBack", el) as HTMLButtonElement, live$ = $("#mapLive", el)!;
  const noteEl = new Map<string, HTMLElement>();
  world.querySelectorAll<HTMLElement>(".mapnote").forEach(n => noteEl.set(n.dataset.note!, n));
  const markEl = (id: string) => world.querySelector<HTMLButtonElement>(`.mapmark[data-m="${CSS.escape(id)}"]`);

  // ---- the camera
  let view: View = { x: 0, y: 0, k: 1 };
  let focusNote: string | null = null, pickCourse: string | null = null, moved = false;
  const size = () => ({ w: canvas.clientWidth || 1, h: canvas.clientHeight || 1 });
  const apply = (v: View, glide = false) => {
    const { w, h } = size();
    view = clampView(v, b, w, h, Math.min(80, w / 4));
    world.classList.toggle("glide", glide && !reducedMotion());
    world.style.setProperty("--x", view.x.toFixed(2));
    world.style.setProperty("--y", view.y.toFixed(2));
    world.style.setProperty("--k", view.k.toFixed(4));
  };
  /** Where the camera should be for the current level. */
  const target = (): View => {
    const { w, h } = size();
    if (focusNote) return fitSpot(nodeOf.get(focusNote)!, w, h, 36, 4);
    const c = pickCourse && atlas.courses.find(x => x.id === pickCourse);
    if (c) return fitSpot(c, w, h, 24, 3);
    return fit(b, w, h, 20, 1.6);
  };
  const reset = (glide = true) => { moved = false; apply(target(), glide); };

  // ---- levels: the whole map, one course, one note
  const setLevel = () => {
    el.dataset.level = focusNote ? "note" : pickCourse ? "course" : "all";
    back.hidden = !focusNote && !pickCourse;
    world.toggleAttribute("data-focus", !!focusNote);
    world.toggleAttribute("data-pick", !!pickCourse);
    world.querySelectorAll<HTMLElement>(".mapregion").forEach(r => r.classList.toggle("picked", r.dataset.course === pickCourse));
    noteEl.forEach((n, id) => {
      const on = id === focusNote;
      n.classList.toggle("on", on);
      n.classList.toggle("dim", (!!pickCourse && n.dataset.course !== pickCourse) || (!!focusNote && !on));
      (n.querySelector(".mapnote-marks") as HTMLElement).inert = !on;
    });
    world.querySelectorAll<SVGPathElement>(".maplink").forEach(l => l.classList.toggle("on", !!focusNote && (l.dataset.na === focusNote || l.dataset.nb === focusNote)));
    el.querySelectorAll<HTMLButtonElement>(".mcourse").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.c === pickCourse)));
  };
  const lookInside = (id: string, focusFirst = true) => {
    focusNote = id;
    const n = nodeOf.get(id)!;
    if (pickCourse && pickCourse !== n.course) pickCourse = n.course;
    setLevel(); reset(); renderNotePanel(n);
    live$.textContent = `${notes.get(id)!.title}: ${plural(n.markers.length, "marker")}, ${n.open} open.`;
    if (focusFirst) rove(markEl(n.markers[0]));
  };
  const stepOut = () => {
    if (focusNote) {
      const was = focusNote;
      focusNote = null; setLevel(); reset(); renderOverview();
      rove(noteEl.get(was)?.querySelector(".mapnote-hit") as HTMLElement, true);
      live$.textContent = pickCourse ? `Back to ${courseName(pickCourse)}.` : "Back to the whole map.";
      return true;
    }
    if (pickCourse) { pickCourse = null; setLevel(); reset(); live$.textContent = "Back to the whole map."; return true; }
    return false;
  };
  const pickCourseTo = (cid: string | null) => { focusNote = null; pickCourse = cid; setLevel(); reset(); if (side.dataset.panel !== "all") renderOverview(); };

  // ---- jumping to a marker in its note
  const pick = (id: string) => { closeMap(true); opts.openMarker(id); };

  // ---- the side column
  const wireJumps = (root: HTMLElement) => root.querySelectorAll<HTMLButtonElement>("button[data-m]").forEach(x => {
    x.onclick = () => pick(x.dataset.m!);
    const hot = (on: boolean) => markEl(x.dataset.m!)?.classList.toggle("hot", on);
    x.addEventListener("pointerenter", () => hot(true)); x.addEventListener("pointerleave", () => hot(false));
    x.addEventListener("focus", () => hot(true)); x.addEventListener("blur", () => hot(false));
  });
  const wireOverview = () => {
    wireJumps(side);
    side.querySelectorAll<HTMLButtonElement>(".mcourse").forEach(x => x.onclick = () => pickCourseTo(x.getAttribute("aria-pressed") === "true" ? null : x.dataset.c!));
    side.querySelectorAll<HTMLButtonElement>(".mcourse").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.c === pickCourse)));
  };
  const renderOverview = () => { side.dataset.panel = "all"; side.innerHTML = overview; wireOverview(); };
  const item = (id: string) => {
    const m = byId.get(id)!;
    return `<li><button class="mapitem" type="button" data-m="${esc(id)}" data-type="${esc(m.type)}" data-mastery="${m.mastery}" data-state="${isOpen(m) ? "open" : "settled"}" title="Open this marker in its note"><i aria-hidden="true"></i><span>${esc(clip(m.text || "A blank point", 80))}<small>${m.closed ? "Closed out" : MASTERY[m.mastery]}${m.due && !m.closed ? " · due" : ""}${m.understanding === "unresolved" ? " · open question" : ""}</small></span></button></li>`;
  };
  const renderNotePanel = (n: NoteNode) => {
    const o = n.markers.filter(id => isOpen(byId.get(id)!)), s = n.markers.filter(id => !isOpen(byId.get(id)!));
    side.dataset.panel = "note";
    side.innerHTML = `<div class="mapnotehead" style="--c:${courseColor(n.course)}"><small><i></i>${esc(courseName(n.course))}</small><h3>${esc(notes.get(n.id)!.title)}</h3>
        <div class="mapsplit" role="img" aria-label="${o.length} open, ${s.length} settled">${o.length ? `<u class="open" style="flex:${o.length}"></u>` : ""}${s.length ? `<u class="settled" style="flex:${s.length}"></u>` : ""}</div>
        <p>${o.length} open · ${s.length} settled${n.due ? ` · ${n.due} due` : ""}</p></div>
      ${o.length ? `<h3>Open</h3><ul class="mapitems">${o.map(item).join("")}</ul>` : `<p class="mapquiet">Nothing open in this note.</p>`}
      ${s.length ? `<h3>Settled</h3><ul class="mapitems">${s.map(item).join("")}</ul>` : ""}`;
    wireJumps(side);
  };
  wireOverview();

  // ---- keyboard: one tab stop in the map; arrows move between clusters (or the stars of the open note)
  let roving: HTMLElement | null = null;
  const rove = (t: HTMLElement | null, focus = true) => {
    if (!t) return;
    if (roving && roving !== t) roving.tabIndex = -1;
    roving = t; t.tabIndex = 0;
    if (focus) { t.focus({ preventScroll: true }); keepInView(t); }
  };
  const keepInView = (t: HTMLElement) => {
    const r = t.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    if (r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom) return;
    const p = posOf(t); if (!p) return;
    const { w, h } = size();
    apply({ k: view.k, x: w / 2 - p.x * view.k, y: h / 2 - p.y * view.k }, true);
  };
  const posOf = (t: HTMLElement) => {
    if (t.classList.contains("mapmark")) return atlas.marks.get(t.dataset.m!) || null;
    const n = t.closest<HTMLElement>(".mapnote"); return n ? nodeOf.get(n.dataset.note!) || null : null;
  };
  const firstNote = () => noteEl.get((pickCourse ? atlas.notes.find(n => n.course === pickCourse) : atlas.notes[0])?.id || "")?.querySelector<HTMLElement>(".mapnote-hit") || null;
  rove(firstNote(), false);
  canvas.addEventListener("keydown", e => {
    const t = e.target as HTMLElement;
    const dir = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const)[e.key as "ArrowLeft"];
    if (dir) {
      e.preventDefault();
      const from = posOf(t); if (!from) return;
      const pool = focusNote ? nodeOf.get(focusNote)!.markers.map(id => ({ id, ...atlas.marks.get(id)! }))
        : atlas.notes.filter(n => !pickCourse || n.course === pickCourse).map(n => ({ id: n.id, x: n.x, y: n.y }));
      const next = step(from, pool, dir);
      if (next) rove(focusNote ? markEl(next) : noteEl.get(next)!.querySelector<HTMLElement>(".mapnote-hit"));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const list = focusNote ? nodeOf.get(focusNote)!.markers : atlas.notes.filter(n => !pickCourse || n.course === pickCourse).map(n => n.id);
      const id = e.key === "Home" ? list[0] : list[list.length - 1];
      rove(focusNote ? markEl(id) : noteEl.get(id)!.querySelector<HTMLElement>(".mapnote-hit"));
    } else if (e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_") {
      e.preventDefault(); zoomBy(e.key === "+" || e.key === "=" ? 1.4 : 1 / 1.4);
    } else if (e.key === "0") { e.preventDefault(); reset(); }
  });
  const zoomBy = (f: number) => { const { w, h } = size(); moved = true; apply(zoomAt(view, f, w / 2, h / 2), true); };
  el.querySelectorAll<HTMLButtonElement>(".mapzoom [data-zoom]").forEach(x => x.onclick = () => {
    if (x.dataset.zoom === "fit") { focusNote = null; pickCourse = null; setLevel(); reset(); if (side.dataset.panel !== "all") renderOverview(); }
    else zoomBy(x.dataset.zoom === "in" ? 1.5 : 1 / 1.5);
  });
  back.onclick = () => {
    if (focusNote && pickCourse) stepOut(); else { focusNote = null; pickCourse = null; setLevel(); reset(); renderOverview(); }
    if (!focusNote && !pickCourse) rove(firstNote());
  };

  // ---- pointer: drag to pan, pinch or scroll to zoom, tap to look inside or to jump. Mouse, touch and Pencil alike.
  // Taps are hit-tested here rather than left to the buttons, so a tap near a small star still finds it.
  const pts = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number; view: View; dist: number; mx: number; my: number } | null = null, dragged = false, tappedAt = 0, downOn: Element | null = null;
  const local = (e: { clientX: number; clientY: number }) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const gesture = () => {
    const [a, c] = [...pts.values()];
    const mx = c ? (a.x + c.x) / 2 : a.x, my = c ? (a.y + c.y) / 2 : a.y;
    start = { x: a.x, y: a.y, view, dist: c ? Math.hypot(a.x - c.x, a.y - c.y) : 0, mx, my };
  };
  canvas.addEventListener("pointerdown", e => {
    if (e.button > 0) return;
    pts.set(e.pointerId, local(e));
    if (pts.size === 1) { dragged = false; downOn = e.target as Element; }
    gesture();
    hideTip();
  });
  canvas.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) { if (e.pointerType !== "touch") hover(local(e)); return; }
    pts.set(e.pointerId, local(e));
    if (!start) return;
    const [a, c] = [...pts.values()];
    if (c && start.dist) {
      const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2;
      const v = zoomAt(start.view, Math.hypot(a.x - c.x, a.y - c.y) / start.dist, start.mx, start.my);
      dragged = moved = true;
      apply({ k: v.k, x: v.x + mx - start.mx, y: v.y + my - start.my });
    } else if (!c) {
      const dx = a.x - start.x, dy = a.y - start.y;
      if (!dragged && Math.hypot(dx, dy) < (e.pointerType === "mouse" ? 4 : 9)) return;
      if (!dragged) { try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer may already be gone */ } }
      dragged = moved = true;
      canvas.dataset.drag = "";
      apply({ k: start.view.k, x: start.view.x + dx, y: start.view.y + dy });
    }
  });
  const lift = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId)!;
    pts.delete(e.pointerId);
    delete canvas.dataset.drag;
    if (pts.size) { gesture(); return; }
    start = null;
    if (e.type === "pointerup" && !dragged) { tappedAt = Date.now(); tap(p, downOn); }
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  canvas.addEventListener("pointerleave", e => { if (e.pointerType !== "touch" && !pts.size) hideTip(); });
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    const p = local(e), f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
    moved = true; apply(zoomAt(view, f, p.x, p.y));
  }, { passive: false });
  // a button pressed with the keyboard (or a screen reader) clicks without a pointer tap; a pointer tap was handled above
  canvas.addEventListener("click", e => {
    if (Date.now() - tappedAt < 600) return;
    const t = (e.target as Element).closest<HTMLElement>(".mapmark, .mapnote-hit");
    if (!t) return;
    if (t.classList.contains("mapmark")) pick(t.dataset.m!);
    else lookInside(t.closest<HTMLElement>(".mapnote")!.dataset.note!);
  });
  /** Where the camera is right now: mid-glide that's between the last view and the next, so read it back. */
  const shown = (): View => {
    if (!world.classList.contains("glide")) return view;
    const cs = getComputedStyle(world), n = (v: string) => parseFloat(cs.getPropertyValue(v));
    const v = { x: n("--x"), y: n("--y"), k: n("--k") };
    return Number.isFinite(v.x) && Number.isFinite(v.y) && v.k > 0 ? v : view;
  };
  const tap = (p: { x: number; y: number }, on: Element | null) => {
    // a tap right on a star of the open note is that star; otherwise find the nearest within a finger's width
    const direct = on?.closest<HTMLElement>(".mapnote.on .mapmark");
    if (direct) { pick(direct.dataset.m!); return; }
    const v = shown(), w = toWorld(v, p.x, p.y);
    const h = hit(atlas, w.x, w.y, 22 / v.k, focusNote ? new Set(nodeOf.get(focusNote)!.markers) : null);
    if (h.marker) { pick(h.marker); return; }
    if (h.note && h.note !== focusNote) { lookInside(h.note, false); return; }
    if (!h.note && focusNote) stepOut();
  };

  // ---- hover label (mouse and Pencil hover)
  const hideTip = () => { tip.hidden = true; world.querySelectorAll(".mapmark.hot").forEach(x => x.classList.remove("hot")); };
  const hover = (p: { x: number; y: number }) => {
    const v = shown(), w = toWorld(v, p.x, p.y);
    const h = hit(atlas, w.x, w.y, 14 / v.k, focusNote ? new Set(nodeOf.get(focusNote)!.markers) : null);
    world.querySelectorAll(".mapmark.hot").forEach(x => x.classList.remove("hot"));
    if (!h.note) { tip.hidden = true; canvas.style.cursor = ""; return; }
    canvas.style.cursor = "pointer";
    if (h.marker) {
      const m = byId.get(h.marker)!;
      markEl(h.marker)?.classList.add("hot");
      tip.dataset.type = m.type;
      tip.innerHTML = `<b>${esc(clip(m.text || "A blank point", 90))}</b><small>${m.closed ? "Closed out" : MASTERY[m.mastery]}${m.due && !m.closed ? " · due" : ""} · tap to open</small>`;
    } else {
      const n = nodeOf.get(h.note)!;
      delete tip.dataset.type;
      tip.innerHTML = `<b>${esc(notes.get(n.id)!.title)}</b><small>${plural(n.markers.length, "marker")} · ${n.open} open${n.due ? ` · ${n.due} due` : ""}</small>`;
    }
    tip.hidden = false;
    const { w: cw } = size();
    tip.style.left = Math.min(Math.max(p.x, 130), cw - 130) + "px";
    tip.style.top = p.y + "px";
    tip.classList.toggle("below", p.y < 80);
  };

  // ---- first frame, resizes, closing
  setLevel();
  reset(false);
  ro = new ResizeObserver(() => { if (moved) apply(view); else reset(false); });
  ro.observe(canvas);
  $("#mapClose", el)!.onclick = () => closeMap();
  escHandler = e => {
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    if (!stepOut()) closeMap();
  };
  document.addEventListener("keydown", escHandler, true);
  ($("#mapClose", el) as HTMLElement).focus({ preventScroll: true });

  // grow out of the small chart it was opened from
  const fr = opts.from?.getBoundingClientRect(), vr = el.getBoundingClientRect();
  if (fr && fr.width > 40 && !reducedMotion() && el.animate) {
    const s = Math.max(0.2, fr.width / vr.width);
    const dx = fr.left + fr.width / 2 - (vr.left + vr.width / 2), dy = fr.top + fr.height / 2 - (vr.top + vr.height / 2);
    el.dataset.from = `${dx.toFixed(0)},${dy.toFixed(0)},${s.toFixed(3)}`;
    el.animate([
      { opacity: 0, transform: `perspective(1600px) translate(${dx}px, ${dy}px) scale(${s}) rotateX(14deg)` },
      { opacity: 1, offset: 0.35 },
      { opacity: 1, transform: "perspective(1600px) translate(0, 0) scale(1) rotateX(0deg)" }
    ], { duration: 520, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
}

/** `now` skips the fold-back animation (used when a star is opening its note, or the home screen is going away). */
export function closeMap(now = false) {
  const el = $("#mapView");
  if (escHandler) { document.removeEventListener("keydown", escHandler, true); escHandler = null; }
  ro?.disconnect(); ro = null;
  if (!el || closing) return;
  const from = el.dataset.from?.split(",").map(Number);
  const back = () => { el.remove(); closing = false; ($("#mapOpen") as HTMLElement | null)?.focus({ preventScroll: true }); };
  if (now || !from || reducedMotion() || !el.animate) { el.remove(); return; }
  closing = true;
  el.animate([{ opacity: 1, transform: "perspective(1600px) translate(0, 0) scale(1) rotateX(0deg)" }, { opacity: 0, transform: `perspective(1600px) translate(${from[0]}px, ${from[1]}px) scale(${from[2]}) rotateX(10deg)` }],
    { duration: 300, easing: "cubic-bezier(.5, 0, .8, .4)", fill: "forwards" }).finished.then(back, back);
}
