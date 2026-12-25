import { inkState, sealSVG } from "../editor/markerInk";
import { courseColor, courseName, note, state, streak } from "../store";
import { forecast, ownQuestion } from "../study";
import { $, $$, DAY, esc, reducedMotion } from "../util";
import "./map.css";
import { type Sky, TAP, consOf, group, hit, isLearned, sky } from "./mapModel";
import { clip, doing, gather, noteHTML, plural, skyHTML, ties, words } from "./mapSky";

/* The learning map: the small sky chart from the home page, opened up (docs/markers-map-plan.md). Every marker is a star,
   each note a constellation, each course a patch of night sky, with one quiet column beside it that says how it's going
   overall. Point at a star, or tap it, and its card says what it's linked to,
   those stars stay bright and the rest dims; tap a note to read its markers. The layout is in mapModel.ts and the drawing
   in mapSky.ts.

   #mapView.mapview[data-level="all" | "note"][data-narrow]   the whole view, over the home page
     .maphead       .mapname (title and summary), .mapback once a note is open, .mapclose
     .mapchips      on a phone: one course at a time
     .mapbody
       .mapsky#mapCanvas    the night sky, dark in every theme; scrolls when there's a lot in it
         .mapworld[data-lit][data-pick]
           .mapground > .mapcon > .mapline(.lit)
           .mapcourse > .maplabel, .mapnote > .mapnote-hit, .mapnote-name, .mapmark[data-m][data-mastery][data-next]
           with a note open: .mapnote.on > .mapmark > .wsseal, .mapwords
       .maptip#mapTip       the words of the star pointed at or tapped, and its links as buttons
       aside.mapside        .mapnext, .mring, .mlegend, .mcourses, .mdone, .mstats
     .mapdock       on a narrow screen: what to look at next, or the star that was tapped */

let closing = false;
let escHandler: ((e: KeyboardEvent) => void) | null = null;
let ro: ResizeObserver | null = null;

export const mapOpen = () => !!$("#mapView");

export function openMap(opts: { from: HTMLElement | null; openMarker: (id: string) => void }) {
  if (mapOpen()) return;
  closing = false;
  const data = gather(), { marks, notes, byId, next } = data, empty = !marks.length, order = group([...marks], notes);
  const due = marks.filter(m => m.due && !m.closed).length;
  const summary = empty ? "No stars yet" : `${plural(marks.length, "marker")} in ${plural(notes.size, "note")} · ${due ? `${due} due for recall` : "nothing due"}`;

  const el = document.createElement("div");
  el.id = "mapView";
  el.className = "mapview";
  el.dataset.level = "all";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "Your learning map");
  el.style.top = ($(".top")?.getBoundingClientRect().bottom ?? 0) + "px";
  el.innerHTML = `<header class="maphead">
      <button class="mapback" id="mapBack" type="button" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Whole map</button>
      <div class="mapname"><h2 id="mapTitle">Your learning map</h2><p id="mapSum">${summary}</p></div>
      <button class="mapclose" id="mapClose" type="button" aria-label="Close the map">Close<kbd>Esc</kbd></button></header>
    ${empty ? `<section class="mapsky mapempty"><div><h3>No stars yet</h3><p>Mark something in a note and its first star shows up here.</p><button class="btn primary" id="mapStart" type="button">Back to your notes</button></div></section>`
    : `<div class="mapchips" id="mapChips" role="group" aria-label="Show one course">${order.map(c => `<button type="button" data-c="${esc(c.id)}" style="--c:${courseColor(c.id)}" aria-pressed="false"><i></i>${esc(courseName(c.id))}</button>`).join("")}</div>
      <div class="mapbody"><div class="mapsky" id="mapCanvas" role="group" aria-roledescription="map" aria-describedby="mapHow" aria-label="${esc(`${plural(notes.size, "note")} in ${plural(order.length, "course")}`)}"><div class="mapworld" id="mapWorld"></div><div class="maptip" id="mapTip" hidden></div></div>
      ${side()}</div>
      <div class="mapdock" id="mapDock"></div>
      <p class="mapsr" id="mapHow">Left and right move between notes, up and down between courses. Enter opens a note, then the arrows move through its markers and Enter opens one. Escape goes back.</p>`}
    <span class="mapsr" aria-live="polite" id="mapLive"></span>`;
  document.body.appendChild(el);
  $("#mapClose", el)!.onclick = () => closeMap();
  let stepOut: () => boolean = () => false;
  escHandler = e => {
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    if (!stepOut()) closeMap();
  };
  document.addEventListener("keydown", escHandler, true);
  if (empty) $("#mapStart", el)!.onclick = () => closeMap();
  else stepOut = openSky();
  $("#mapClose", el)!.focus({ preventScroll: true });

  // grow out of the small chart it was opened from
  const fr = opts.from?.getBoundingClientRect(), vr = el.getBoundingClientRect();
  if (fr && fr.width > 40 && !reducedMotion() && el.animate) {
    const s = Math.max(0.2, fr.width / vr.width), dx = fr.left + fr.width / 2 - (vr.left + vr.width / 2), dy = fr.top + fr.height / 2 - (vr.top + vr.height / 2);
    el.dataset.from = `${dx.toFixed(0)},${dy.toFixed(0)},${s.toFixed(3)}`;
    el.animate([{ opacity: 0, transform: `perspective(1600px) translate(${dx}px, ${dy}px) scale(${s}) rotateX(14deg)` }, { opacity: 1, offset: 0.35 }, { opacity: 1, transform: "perspective(1600px) translate(0, 0) scale(1) rotateX(0deg)" }], { duration: 520, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }

  /** What to look at next: its question if it has one, else its words, and the way into its note. */
  function nextCard() {
    if (!next) return `<div class="mapnext"><small>Nothing left to look at</small><p>Every marker is mastered or closed out.</p></div>`;
    const m = byId.get(next)!, full = state.markers.get(next);
    return `<div class="mapnext" data-type="${esc(m.type)}"><small>Look at this next</small><p>${esc(clip((full && ownQuestion(full)) || words(m), 140))}</p>
      <span><i class="wsseal" aria-hidden="true">${sealSVG(full!.type, inkState(full!))}</i>In ${esc(clip(notes.get(m.note)!.title, 60))} · ${doing(m, true)}</span><button class="btn primary small" type="button" data-open="${esc(next)}">Open in note</button></div>`;
  }

  /** The quiet column: how much is learned, course by course, what's closed out, and the week. */
  function side() {
    const counts = [0, 0, 0];
    marks.forEach(m => counts[m.mastery]++);
    const pct = Math.round(100 * (counts[1] * 0.5 + counts[2]) / marks.length), week = marks.filter(m => m.at > Date.now() - 7 * DAY).length, ahead = forecast().reduce((t, d) => t + d.n, 0);
    const closed = marks.filter(m => m.closed).sort((a, b) => state.markers.get(b.id)!.closedAt! - state.markers.get(a.id)!.closedAt!);
    const rows = order.map(c => { const ms = c.notes.flatMap(n => n.markers), n = [0, 0, 0]; ms.forEach(m => n[m.mastery]++); return { id: c.id, n, all: ms.length, due: ms.filter(m => m.due && !m.closed).length }; });
    return `<aside class="mapside" aria-label="How you're doing overall">
        ${nextCard()}
        <div class="mrow"><div class="mring" style="--pct:${pct}"><div class="mringin"><b>${pct}%</b><small>learned</small></div></div>
        <div class="mlegend">${MARKS.map((l, i) => `<span><i data-mastery="${i}"></i><b>${counts[i]}</b>${l}</span>`).join("")}</div></div>
        <h3>By course</h3>
        <div class="mcourses">${rows.map(r => `<button class="mcourse" type="button" data-c="${esc(r.id)}" style="--c:${courseColor(r.id)}" aria-pressed="false" title="Show only ${esc(courseName(r.id))} on the map">
            <span class="mcn"><i></i><span>${esc(courseName(r.id))}</span></span><span class="mcc">${r.all}${r.due ? ` · <em>${r.due} due</em>` : ""}</span>
            <span class="mbar" role="img" aria-label="${r.n[0]} unsure, ${r.n[1]} getting it, ${r.n[2]} mastered">${r.n.map((v, i) => (v ? `<u data-mastery="${i}" style="flex:${v}"></u>` : "")).join("")}</span></button>`).join("")}</div>
        ${closed.length ? `<h3>Closed out · ${plural(closed.length, "milestone")}</h3>
        <div class="mdone">${closed.slice(0, 3).map(m => `<button type="button" data-open="${esc(m.id)}" title="Open this marker"><i aria-hidden="true">✓</i><span>${esc(clip(m.text || notes.get(m.note)!.title, 60))}</span><small>${new Date(state.markers.get(m.id)!.closedAt!).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small></button>`).join("")}</div>` : ""}
        <div class="mstats"><div><b>${streak()}</b><small>day streak</small></div><div><b>${week}</b><small>marked this week</small></div><div><b>${ahead}</b><small>due in 7 days</small></div></div>
      </aside>`;
  }

  /** Draws the sky and wires it up. Returns what Escape does first: let go of a star, or step back from a note. */
  function openSky() {
    const box = $("#mapCanvas", el)!, world = $("#mapWorld", el)!, tip = $("#mapTip", el)!, dock = $("#mapDock", el)!, back = $("#mapBack", el)!, live = $("#mapLive", el)!;
    const ofNote = new Map(order.flatMap(c => c.notes.map(n => [n.note.id, n.markers.map(m => m.id)] as const))), allNotes = [...ofNote.keys()];
    let g!: Sky, open: string | null = null, course: string | null = null, held: string | null = null, roving: HTMLElement | null = null, drawn = "", touch = matchMedia("(pointer: coarse)").matches, homeTop = 0;
    const narrow = () => el.clientWidth <= 900, phone = () => el.clientWidth < 640;
    const pick = (id: string) => { closeMap(true); opts.openMarker(id); };
    const noteEl = (id: string) => world.querySelector<HTMLElement>(`.mapnote[data-note="${CSS.escape(id)}"]`), hitEl = (id: string) => noteEl(id)?.querySelector<HTMLElement>(".mapnote-hit") || null, markEl = (id: string) => world.querySelector<HTMLElement>(`.mapmark[data-m="${CSS.escape(id)}"]`);

    // ---- drawing
    const draw = () => {
      el.toggleAttribute("data-narrow", narrow());
      if (phone() && course === null) course = next ? byId.get(next)!.course : order[0].id;
      const w = box.clientWidth, h = box.clientHeight || 320, ms = phone() ? marks.filter(m => m.course === course) : marks;
      drawn = `${w} ${narrow() ? 0 : h}`;
      roving = null;
      if (open) {
        const v = noteHTML(open, ofNote.get(open)!, data, w, narrow() ? 0 : h);
        world.style.height = v.h + "px"; world.innerHTML = v.html;
      } else {
        g = sky(ms, notes, { w, h: phone() ? 300 : narrow() ? Math.round(innerHeight * .55) : h, name: 13, ...(touch ? { min: TAP, max: Math.max(TAP, 70) } : {}), ...(phone() ? { patch: w } : {}) });
        world.style.height = g.h + "px"; world.innerHTML = skyHTML(g, data, true);
        tag();
      }
      choose();
      card();
    };
    /** The word beside the star to look at next, on whichever side has room. */
    const tag = () => {
      const cons = consOf(g), all = cons.flatMap(c => c.stars), q = all.find(x => x.id === next);
      if (!q) return;
      const at = [[0, -25], [0, 25], [38, 0], [-38, 0]].map(([x, y]) => ({ x: q.x + x, y: q.y + y })).map(p => ({ ...p, bad: (p.x < 24 || p.x > g.w - 24 || p.y < 12 ? 9 : 0) + g.patches.filter(c => Math.abs(c.label.x - p.x) < 80 && Math.abs(c.label.y - p.y) < 20).length * 6 + all.filter(s => s !== q && Math.abs(s.x - p.x) < 31 && Math.abs(s.y - p.y) < 20).length * 3 + cons.filter(c => p.x + 22 > c.name.x && p.x - 22 < c.name.x + c.name.w && p.y + 11 > c.name.y && p.y - 11 < c.name.y + c.name.h).length * 3 }));
      const p = at.reduce((a, b) => (b.bad < a.bad ? b : a));
      world.insertAdjacentHTML("beforeend", `<span class="maptag" aria-hidden="true" style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px">Next</span>`);
    };
    /** One course picked: on a phone only it is drawn, elsewhere the others dim. */
    const choose = () => {
      const on = phone() ? null : course;
      world.toggleAttribute("data-pick", !!on && !open);
      $$<HTMLElement>(".mcourse, .mapchips button", el).forEach(b => b.setAttribute("aria-pressed", String(b.dataset.c === course)));
      world.querySelectorAll<HTMLElement>(".mapcourse, .mapcon").forEach(x => x.classList.toggle("picked", on !== null && (x.dataset.course ?? notes.get(x.dataset.note!)?.course) === on));
    };

    // ---- what a star is linked to
    /** Lights a star with everything it's linked to, or a whole constellation; the rest dims. */
    const light = (t: { marker?: string; note?: string } | null) => {
      world.querySelectorAll(".on:not(.mapnote.on)").forEach(x => x.classList.remove("on"));
      world.querySelectorAll(".hot").forEach(x => x.classList.remove("hot"));
      world.toggleAttribute("data-lit", !!t);
      if (!t) return;
      if (t.marker) {
        markEl(t.marker)?.classList.add("on", "hot");
        for (const x of ties(data, t.marker)) { if (x.marker) markEl(x.marker)?.classList.add("on"); else if (!open) world.querySelectorAll(`[data-note="${CSS.escape(x.note)}"]`).forEach(n => n.classList.add("hot")); }
        if (!open) noteEl(byId.get(t.marker)!.note)?.querySelector(".mapnote-name")?.classList.add("on");
      } else if (t.note) world.querySelectorAll(`[data-note="${CSS.escape(t.note)}"]`).forEach(n => n.classList.add("hot"));
    };
    /** The words of a star and what it's linked to, each a way there. `full` adds the way into its note, for a finger. */
    const says = (id: string, full: boolean) => {
      const m = byId.get(id)!, t = ties(data, id), most = full ? 4 : 3;
      return `<div data-type="${esc(m.type)}"><small>${doing(m)}${open ? "" : ` · ${esc(clip(notes.get(m.note)!.title, 60))}`}</small><b>${esc(clip(words(m), 140))}</b>
        ${t.length ? `<ul aria-label="Linked to">${full ? "" : `<li class="mapto"><small>Linked to</small></li>`}${t.slice(0, most).map(x => { const say = `<span>${esc(clip(x.text, 60))}</span><small>${esc(clip(x.how, 44))}</small>`; return `<li><button type="button" ${x.marker ? `data-go="${esc(x.marker)}"` : `data-note-go="${esc(x.note)}"`}>${say}</button></li>`; }).join("")}${t.length > most ? `<li><small>and ${t.length - most} more</small></li>` : ""}</ul>` : ""}
        ${full ? `<button class="btn primary small" type="button" data-open="${esc(id)}">Open in note</button>` : ""}</div>`;
    };
    /** Puts the tip by its star, inside the sky. */
    const showTip = (id: string, full: boolean) => {
      const m = markEl(id);
      if (!m) return;
      tip.innerHTML = says(id, full); tip.toggleAttribute("data-full", full); tip.hidden = false;
      // above, below or to a side: wherever it covers the fewest of the stars it lights up
      const at = (e: HTMLElement) => ({ x: parseFloat(e.style.left), y: parseFloat(e.style.top) }), { x, y } = at(m), w = tip.offsetWidth, h = tip.offsetHeight, gap = open ? 28 : 20, y0 = box.scrollTop + 8, y1 = Math.max(y0, box.scrollTop + box.clientHeight - h - 8), x1 = Math.max(8, box.clientWidth - w - 8);
      const lit = [...world.querySelectorAll<HTMLElement>(".mapmark.on")].map(at), spots = [[x - w / 2, y - h - gap], [x - w / 2, y + (open ? 96 : gap)], [x + gap, y - h / 2], [x - w - gap, y - h / 2]].map(([a, b]) => {
        const l = Math.min(x1, Math.max(8, a)), t = Math.min(y1, Math.max(y0, b));
        return { l, t, bad: lit.filter(q => q.x > l - 12 && q.x < l + w + 12 && q.y > t - 12 && q.y < t + h + 12).length + (x > l - 9 && x < l + w + 9 && y > t - 9 && y < t + h + 9 ? 9 : 0) };
      }), p = spots.reduce((a, b) => (b.bad < a.bad ? b : a));
      tip.style.left = p.l.toFixed(0) + "px"; tip.style.top = p.t.toFixed(0) + "px";
    };
    const hideTip = () => { tip.hidden = true; };
    /** Under a narrow screen's thumb: the star just tapped, or what to look at next. */
    const card = () => { dock.innerHTML = !narrow() ? "" : held ? says(held, true) : nextCard(); dock.toggleAttribute("data-star", !!held); };
    /** A tapped star stays lit until another tap. */
    const hold = (id: string | null) => {
      held = id; hideTip();
      light(id ? { marker: id } : null); card();
      if (id && !narrow()) showTip(id, true);
      if (id) live.textContent = `${words(byId.get(id)!)}. ${doing(byId.get(id)!)}.`;
    };

    // ---- into a note and back out
    const glide = (was: Map<string, DOMRect>) => {
      if (reducedMotion()) return;
      for (const [id, r] of was) {
        const m = markEl(id), n = m?.getBoundingClientRect();
        m?.animate([{ transform: `translate(calc(-50% + ${(r.x + r.width / 2 - n!.x - n!.width / 2).toFixed(1)}px), calc(-50% + ${(r.y + r.height / 2 - n!.y - n!.height / 2).toFixed(1)}px)) scale(${Math.max(0.3, r.width / n!.width).toFixed(2)})` }, { transform: "translate(-50%, -50%)" }], { duration: 420, easing: "cubic-bezier(.3, .75, .2, 1)" });
      }
      world.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 300 });
    };
    const rects = (id: string) => new Map(ofNote.get(id)!.map(m => [m, markEl(m)?.getBoundingClientRect()] as const).filter((x): x is [string, DOMRect] => !!x[1]));
    const head = () => {
      el.dataset.level = open ? "note" : "all";
      back.hidden = !open;
      const n = open ? notes.get(open)! : null, from = open ? note(open)?.from : null, src = from && note(from.note), ids = open ? ofNote.get(open)! : [];
      $("#mapTitle", el)!.textContent = n ? n.title : "Your learning map";
      $("#mapSum", el)!.textContent = n ? `${src ? `A page from ${clip(src.title || "a note", 40)}` : courseName(n.course)} · ${plural(ids.length, "marker")}, ${ids.filter(x => isLearned(byId.get(x)!)).length} learned` : summary;
    };
    const scroller = () => (narrow() ? el : box);
    const walkTo = (id: string, keys = false, on?: string) => {
      const was = rects(id);
      if (!open) homeTop = scroller().scrollTop;
      open = id; held = null; hideTip(); light(null);
      if (phone()) course = notes.get(id)!.course;
      head(); draw(); scroller().scrollTop = 0; glide(was);
      const ids = ofNote.get(id)!;
      live.textContent = `${notes.get(id)!.title}: ${plural(ids.length, "marker")}, ${ids.filter(x => isLearned(byId.get(x)!)).length} learned.`;
      rove(markEl(on || ids[0]), keys);
    };
    const out = () => {
      if (held) { hold(null); return true; }
      if (!open) return false;
      const was = open, r = rects(was), had = box.contains(document.activeElement) || document.activeElement === back;
      open = null; hideTip(); head(); draw(); scroller().scrollTop = homeTop; glide(r);
      rove(hitEl(was), had);
      live.textContent = "Back to the whole map.";
      return true;
    };
    back.onclick = () => { held = null; out(); };
    /** To a star anywhere: its note if one is open, else where it stands in the sky. */
    const go = (id: string) => {
      const n = byId.get(id)!.note;
      if (open && open !== n) walkTo(n, false, id);
      else if (phone() && course !== byId.get(id)!.course) { course = byId.get(id)!.course; draw(); }
      hold(id);
      markEl(id)?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    };
    el.addEventListener("click", e => {
      const t = (e.target as Element).closest<HTMLElement>("[data-open], [data-go], [data-note-go], .mcourse, .mapchips button");
      if (!t) return;
      if (t.dataset.open) pick(t.dataset.open);
      else if (t.dataset.go) {
        const id = t.dataset.go, n = byId.get(id)!.note, keys = !e.detail && !!open && tip.contains(t);
        if (keys && n !== open) walkTo(n, true, id); else if (keys) rove(markEl(id)); else go(id);
      } else if (t.dataset.noteGo) walkTo(t.dataset.noteGo, !e.detail);
      else {
        const c = t.dataset.c!, same = course === c && !open;
        held = null; open = null; course = same && !phone() ? null : c;
        light(null); hideTip(); head(); draw(); start();
        if (phone()) el.scrollTop = 0; else if (course !== null) box.scrollTo({ top: (g.patches.find(p => p.id === c)?.box.y || 0) - 10 });
      }
    });

    // ---- keyboard: one tab stop. In the sky, left and right go note by note and up and down course by course, in the order
    // they stand; in a note every arrow follows the constellation.
    function rove(t: HTMLElement | null, focus = true) {
      if (!t) return;
      if (roving) roving.tabIndex = -1;
      roving = t; t.tabIndex = 0;
      if (focus) { t.focus({ preventScroll: true }); t.scrollIntoView({ block: "nearest" }); }
    }
    const start = () => rove(hitEl(consOf(g)[0].id), false);
    box.addEventListener("keydown", e => {
      const t = e.target as HTMLElement, d = ({ ArrowLeft: -1, ArrowUp: -2, ArrowRight: 1, ArrowDown: 2 } as Record<string, number>)[e.key];
      if ((!d && e.key !== "Home" && e.key !== "End") || tip.contains(t)) return;
      e.preventDefault();
      if (open) {
        const ids = ofNote.get(open)!, i = Math.max(0, ids.indexOf(t.dataset.m!));
        rove(markEl(ids[e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : Math.min(ids.length - 1, Math.max(0, i + Math.sign(d)))]));
        return;
      }
      const i = Math.max(0, allNotes.indexOf(t.closest<HTMLElement>(".mapnote")?.dataset.note || "")), at = notes.get(allNotes[i])!.course;
      let to = e.key === "Home" ? 0 : e.key === "End" ? allNotes.length - 1 : i + d;
      if (Math.abs(d) === 2) { const c = order[order.findIndex(c => c.id === at) + Math.sign(d)]; to = c ? allNotes.indexOf(c.notes[0].note.id) : d < 0 ? 0 : i; }
      const id = allNotes[Math.min(allNotes.length - 1, Math.max(0, to))], c = notes.get(id)!.course;
      if (c !== at) { live.textContent = courseName(c); if (phone()) { course = c; draw(); } }
      rove(hitEl(id));
    });
    box.addEventListener("focusin", e => {
      const t = e.target as HTMLElement;
      if (held || !t.matches(":focus-visible")) return;
      if (t.dataset.m && open) { light({ marker: t.dataset.m }); if (!narrow() && ties(data, t.dataset.m).length) showTip(t.dataset.m, false); } else if (t.classList.contains("mapnote-hit")) light({ note: t.closest<HTMLElement>(".mapnote")!.dataset.note });
    });
    // Tab goes on from a marker into its card, where its links are
    box.addEventListener("focusout", e => { if (!held && !tip.contains(e.relatedTarget as Node | null)) { light(null); hideTip(); } });

    // ---- mouse, finger and pen. Where a tap lands is worked out here, so one near a star still finds it.
    let kind = "mouse", over = "", wait = 0;
    const local = (e: MouseEvent) => { const r = world.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const at = (e: MouseEvent) => {
      if (open) { const m = (e.target as Element).closest<HTMLElement>(".mapmark"); return m ? { marker: m.dataset.m!, note: open } : {}; }
      const p = local(e); return hit(g, p.x, p.y, kind === "mouse" ? 18 : 26);
    };
    box.addEventListener("pointerdown", e => { clearTimeout(wait); kind = e.pointerType || "mouse"; });
    box.addEventListener("pointermove", e => {
      if (e.pointerType !== "mouse" || held) return;
      if (tip.contains(e.target as Element)) { clearTimeout(wait); return; }
      kind = "mouse";
      const t = at(e), key = t.marker || t.note || "";
      if (key === over) { clearTimeout(wait); return; }
      const show = () => {
        over = key; box.style.cursor = key ? "pointer" : "";
        light(t.marker ? { marker: t.marker } : t.note && !open ? { note: t.note } : null);
        if (t.marker && (!open || ties(data, t.marker).length)) showTip(t.marker, false); else hideTip();
      };
      clearTimeout(wait);
      // a card with links in it waits a moment, so the pointer can get across to them
      if (!tip.hidden && tip.querySelector("button")) wait = window.setTimeout(show, 280); else show();
    });
    box.addEventListener("pointerleave", () => { clearTimeout(wait); over = ""; box.style.cursor = ""; if (!held) { light(null); hideTip(); } });
    box.addEventListener("click", e => {
      const el = e.target as Element;
      if (tip.contains(el)) return;
      if (!e.detail) { // pressed with the keyboard or a screen reader: no place to go by
        const b = el.closest<HTMLElement>(".mapmark, .mapnote-hit");
        if (b?.dataset.m) pick(b.dataset.m); else if (b) walkTo(b.closest<HTMLElement>(".mapnote")!.dataset.note!, true);
        return;
      }
      const t = at(e);
      if (t.marker) { if (kind === "mouse" || held === t.marker) pick(t.marker); else hold(t.marker); }
      else if (held) hold(null);
      else if (t.note) walkTo(t.note);
      else if (open) out();
    });
    // a pinch, on glass or a trackpad, goes into a note and back out
    let spread = 0, waited = 0;
    const zoom = (into: boolean, x: number, y: number) => { if (into === !!open) return; if (!into) { held = null; out(); return; } const r = world.getBoundingClientRect(), n = hit(g, x - r.left, y - r.top).note; if (n) walkTo(n); };
    box.addEventListener("wheel", e => { if (!e.ctrlKey) return; e.preventDefault(); if (e.timeStamp - waited > 500 && Math.abs(e.deltaY) > 1) { waited = e.timeStamp; zoom(e.deltaY < 0, e.clientX, e.clientY); } }, { passive: false });
    const two = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    box.addEventListener("touchstart", e => { spread = e.touches.length === 2 ? two(e) : 0; }, { passive: true });
    box.addEventListener("touchmove", e => {
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const k = spread ? two(e) / spread : 1;
      if (k > 1.25 || k < 0.8) { spread = 0; zoom(k > 1, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2); }
    }, { passive: false });

    // ---- first frame and resizes
    draw(); start();
    world.classList.add("growing");
    window.setTimeout(() => world.classList.remove("growing"), 1600);
    if (narrow()) { const n = next && markEl(next); if (n && parseFloat(n.style.top) > el.clientHeight * 0.55) el.scrollTop = parseFloat(n.style.top) - el.clientHeight * 0.4; }
    else if (g.tall) { const n = next && markEl(next); if (n) box.scrollTop = Math.max(0, parseFloat(n.style.top) - box.clientHeight / 2); }
    ro = new ResizeObserver(() => {
      if (drawn === `${box.clientWidth} ${narrow() ? 0 : box.clientHeight}`) return;
      const f = document.activeElement as HTMLElement | null, had = !!f && box.contains(f), id = f?.dataset.m, n = f?.closest<HTMLElement>(".mapnote")?.dataset.note;
      world.classList.remove("growing"); hideTip(); touch = matchMedia("(pointer: coarse)").matches;
      if (phone() && n) course = notes.get(n)!.course; else if (!phone() && el.hasAttribute("data-narrow") && !narrow()) course = null;
      draw();
      if (open) rove(markEl(had && id ? id : ofNote.get(open)![0]), had); else if (had && n) rove(hitEl(n), true); else start();
      if (held) hold(held);
    });
    ro.observe(box);
    return out;
  }
}
const MARKS = ["Unsure", "Getting it", "Mastered"];

/** `now` skips the fold-back animation (used when a marker is opening its note, or the home screen is going away). */
export function closeMap(now = false) {
  const el = $("#mapView");
  if (escHandler) { document.removeEventListener("keydown", escHandler, true); escHandler = null; }
  ro?.disconnect(); ro = null;
  if (!el || closing) return;
  const from = el.dataset.from?.split(",").map(Number);
  const back = () => { el.remove(); closing = false; $("#mapOpen")?.focus({ preventScroll: true }); };
  if (now) { el.remove(); return; }
  if (!from || reducedMotion() || !el.animate) { back(); return; }
  closing = true;
  el.animate([{ opacity: 1, transform: "perspective(1600px) translate(0, 0) scale(1) rotateX(0deg)" }, { opacity: 0, transform: `perspective(1600px) translate(${from[0]}px, ${from[1]}px) scale(${from[2]}) rotateX(10deg)` }], { duration: 300, easing: "cubic-bezier(.5, 0, .8, .4)", fill: "forwards" }).finished.then(back, back);
}
