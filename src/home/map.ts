import { sealSVG } from "../editor/markerInk";
import { courseName, note, state } from "../store";
import { $, esc, reducedMotion } from "../util";
import "./map.css";
import { beds, clip, doing, ground, plantOf, plants, plural, reshape } from "./mapGarden";
import { type Box, type Garden, type Plant, type View, bubbleSpot, clampView, fit, garden, hit, isOpen, openUp, toWorld, zoomAt } from "./mapModel";

/* The learning map: an ink garden (docs/markers-map-plan.md). Each note is a plant with its name at the foot, and each
   course is the hill its notes grow on. Open markers are bright at the top in their own colours, learned ones are leaves
   in the course's colour, closed-out ones sit quietly at the bottom. The sun stands behind the note to look at next, with
   its question in a bubble, and numbers 2 to 5 mark the rest. Tap a plant to walk up to it and read its markers; tap a
   marker to open it in its note. The layout and camera maths are in mapModel.ts, the drawing in mapGarden.ts.

   #mapView.mapview[data-level="all" | "note"]   the whole view, over the home page
     .maphead       .mapname (title and summary), .mapslot (the bubble when there's no room for it in the sky, and
                    .mapback once a note is open), .mapzoom, .mapclose
     .mapcanvas     takes every gesture; [data-drag] while dragging, [data-tall] when the garden scrolls
       .mapworld    moved by one transform; [data-focus] when a note is open
         .mapground, .mapcourse > .maphill-label, .mapnote (.on when open, .next has the sun) > .mapnote-hit,
         .mapnote-name, .mapmark[data-m][data-state][data-next] > .wsseal, .mapno, .mapwords
         .mapbubble[data-m]   what to look at next */

let closing = false;
let escHandler: ((e: KeyboardEvent) => void) | null = null;
let ro: ResizeObserver | null = null;

export const mapOpen = () => !!$("#mapView");

export function openMap(opts: { from: HTMLElement | null; openMarker: (id: string) => void }) {
  if (mapOpen()) return;
  closing = false;
  const data = beds(), { marks, notes, byId, next } = data, empty = !marks.length;
  const open = marks.filter(isOpen).length;
  const first = next.length ? byId.get(next[0])! : null;
  const question = first ? state.markers.get(first.id)?.recallQ?.trim() || first.text || "A blank point" : "";
  const summary = empty ? "Nothing planted yet" : `${plural(marks.length, "marker")} in ${plural(notes.size, "note")}, ${open ? `${open} still open` : "all settled"}`;
  const bubble = first ? `<button class="mapbubble" type="button" data-m="${esc(first.id)}"><small>Look at this next, in ${esc(clip(notes.get(first.note)!.title, 44))}</small><b>${esc(clip(question, 150))}</b></button>` : "";

  const el = document.createElement("div");
  el.id = "mapView";
  el.className = "mapview";
  el.dataset.level = "all";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "Your learning map");
  el.style.top = ($(".top")?.getBoundingClientRect().bottom ?? 0) + "px";
  const chevron = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  el.innerHTML = `<header class="maphead">
      <div class="mapname"><h2 id="mapTitle">Your learning map</h2><p class="mapsum" id="mapSum">${summary}</p></div>
      <div class="mapslot" id="mapSlot"><button class="mapback" id="mapBack" type="button" hidden>${chevron}Whole map</button></div>
      ${empty ? "" : `<div class="mapzoom" role="group" aria-label="Zoom">
        <button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="fit" aria-label="Show the whole map"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>`}
      <button class="mapclose" id="mapClose" type="button" aria-label="Close the map">Close</button></header>
    ${empty ? `<section class="mapempty"><svg class="mapground" viewBox="0 0 400 300" preserveAspectRatio="xMidYMax meet" aria-hidden="true"><circle class="mapsun" cx="200" cy="170" r="92"/><path class="maphill" d="M-900 214Q200 150 1300 214V900H-900Z"/><path class="mapstem" stroke-width="3.4" d="M200 186Q199 160 204 136"/><path class="maptwig" stroke-width="2" d="M201 166Q212 166 218 156M202 158Q190 157 184 146"/><g class="mapseed" data-type="note" transform="translate(186 101) scale(1.5)">${sealSVG("note").replace(/<\/?svg[^>]*>/g, "")}</g></svg>
      <div><h3>Your garden is ready to plant</h3><p>Mark something in a note and it starts growing here.</p><button class="btn primary" id="mapPlant" type="button">Back to your notes</button></div></section>`
    : `<div class="mapcanvas" id="mapCanvas" role="group" aria-roledescription="map" aria-describedby="mapHow" aria-label="${esc(`${plural(notes.size, "note")} in ${plural(new Set(marks.map(m => m.course)).size, "course")}`)}"><div class="mapworld" id="mapWorld"></div></div>
      <p class="mapsr" id="mapHow">Left and right move between notes, up and down between courses. Enter opens a note, then the arrows move through its markers and Enter opens one. Escape goes back.</p>
      <div class="maptip" id="mapTip" hidden></div>`}
    <i class="mapsafe" aria-hidden="true"></i><span class="mapsr" aria-live="polite" id="mapLive"></span>`;
  document.body.appendChild(el);
  $("#mapClose", el)!.onclick = () => closeMap();
  let stepOut: () => boolean = () => false;
  escHandler = e => {
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    if (!stepOut()) closeMap();
  };
  document.addEventListener("keydown", escHandler, true);
  if (empty) $("#mapPlant", el)!.onclick = () => closeMap();
  else stepOut = plantGarden();
  ($("#mapClose", el) as HTMLElement).focus({ preventScroll: true });

  // grow out of the small garden it was opened from
  const fr = opts.from?.getBoundingClientRect(), vr = el.getBoundingClientRect();
  if (fr && fr.width > 40 && !reducedMotion() && el.animate) {
    const s = Math.max(0.2, fr.width / vr.width);
    const dx = fr.left + fr.width / 2 - (vr.left + vr.width / 2), dy = fr.top + fr.height / 2 - (vr.top + vr.height / 2);
    el.dataset.from = `${dx.toFixed(0)},${dy.toFixed(0)},${s.toFixed(3)}`;
    el.animate([{ opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { opacity: 1, offset: 0.35 }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }

  /** Draws the garden and wires it up. Returns what Escape does first: step back from a note, if one is open. */
  function plantGarden() {
    const canvas = $("#mapCanvas", el)!, world = $("#mapWorld", el)!, tip = $("#mapTip", el)!, back = $("#mapBack", el) as HTMLButtonElement, slot = $("#mapSlot", el)!, live = $("#mapLive", el)!;
    const size = () => ({ w: canvas.clientWidth || 1, h: canvas.clientHeight || 1 });
    let g!: Garden, bounds: Box | null = null, view: View = { x: 0, y: 0, k: 1 }, focused: Plant | null = null, scrolls = false, drawn = { w: 0, h: 0 };
    const noteEl = (id: string) => world.querySelector<HTMLElement>(`.mapnote[data-note="${CSS.escape(id)}"]`)!;
    const markEl = (id: string) => world.querySelector<HTMLButtonElement>(`.mapmark[data-m="${CSS.escape(id)}"]`);

    // ---- the camera
    const apply = (v: View, glide = false) => {
      const { w, h } = size();
      view = clampView(v, bounds || { x: 0, y: 0, w: g.w, h: g.h }, w, h, Math.min(w, h) * 0.45);
      world.classList.toggle("glide", glide && !reducedMotion());
      world.style.transform = `translate(${view.x.toFixed(2)}px, ${view.y.toFixed(2)}px) scale(${view.k.toFixed(4)})`;
      world.querySelectorAll<HTMLElement>(".mapbubble, .mapnote.on").forEach(x => x.style.setProperty("--ik", (1 / view.k).toFixed(4)));
    };
    world.addEventListener("transitionend", e => { if (e.target === world) world.classList.remove("glide"); });
    /** The whole garden as wide as the screen. A long one starts where the sun is. */
    const home = (): View => {
      const { h } = size(), p = plantOf(g, next[0]);
      const y = g.tall && p ? Math.min(0, Math.max(h - g.h, h / 2 - (p.y - p.h / 2))) : 0;
      return { k: 1, x: 0, y: g.tall && p && p.y + g.foot < h ? 0 : y };
    };
    const reset = (glide = true) => { apply(focused ? openUp(plantOf(g, focused.markers[0])!, size().w, size().h).view : home(), glide); };

    const draw = () => {
      const safe = getComputedStyle($(".mapsafe", el)!), px = (v: string) => parseFloat(v) || 0;
      const o = { left: px(safe.paddingLeft), right: px(safe.paddingRight), bottom: px(safe.paddingBottom) };
      delete el.dataset.bar;
      slot.querySelector(".mapbubble")?.remove();
      let s = size();
      g = garden(marks, notes, { ...o, ...s, bubble: 122 });
      // no room in the sky: the bubble goes in the title row, which keeps the same height whatever the question (and with none)
      if (!g.roomy) { el.dataset.bar = ""; slot.insertAdjacentHTML("afterbegin", bubble); s = size(); g = garden(marks, notes, { ...o, ...s }); }
      drawn = s;
      const sun = plantOf(g, next[0]);
      let say = "";
      if (sun && g.roomy) {
        const at = bubbleSpot(g, sun, Math.min(270, s.w - 24)), x = at.x + Math.min(270, s.w - 24) / 2;
        say = `<i class="maptail" style="left:${at.tip.x.toFixed(1)}px;top:${(at.y - 4).toFixed(1)}px;height:${Math.max(0, at.tip.y - at.y - 1).toFixed(1)}px"></i>${bubble.replace("<button", `<button style="left:${x.toFixed(1)}px;top:${at.y.toFixed(1)}px;--tail:${(at.tip.x - x).toFixed(1)}px"`)}`;
      }
      world.style.setProperty("--name", g.name.toFixed(1) + "px");
      world.innerHTML = ground(g, sun) + plants(g, data, true) + say;
      canvas.toggleAttribute("data-tall", g.tall); world.toggleAttribute("data-small", g.q < 30);
      el.querySelectorAll<HTMLElement>(".mapbubble").forEach(b => b.onclick = () => { if (Date.now() - tappedAt > 600 || !canvas.contains(b)) pick(b.dataset.m!); });
      roving = null;
      rove(noteEl(g.plants[0].id).querySelector(".mapnote-hit"), false);
    };

    // ---- a note, opened up
    const words = (p: Plant, w: number, lines: number) => {
      const n = noteEl(p.id);
      n.style.setProperty("--words", w.toFixed(0) + "px");
      n.style.setProperty("--lines", String(lines));
      n.querySelectorAll<HTMLElement>(".mapmark").forEach((m, i) => {
        const d = byId.get(m.dataset.m!)!;
        m.insertAdjacentHTML("beforeend", `<span class="mapwords" data-side="${p.spots[i].side || -1}" aria-hidden="true"><b>${esc(clip(d.text || "A blank point", 160))}</b><small>${doing(d)}</small></span>`);
      });
    };
    const level = (glide = true) => {
      el.dataset.level = focused ? "note" : "all";
      world.toggleAttribute("data-focus", !!focused);
      back.hidden = !focused;
      scrolls = g.tall; bounds = null;
      world.querySelectorAll<HTMLElement>(".mapnote").forEach(n => {
        const on = n.dataset.note === focused?.id;
        if (n.classList.contains("on") && !on) { n.querySelectorAll(".mapwords").forEach(x => x.remove()); reshape(n, g.plants.find(p => p.id === n.dataset.note)!); }
        n.classList.toggle("on", on);
        (n.querySelector(".mapnote-marks") as HTMLElement).inert = !on;
        n.toggleAttribute("inert", !!focused && !on);
      });
      el.querySelectorAll<HTMLElement>(".mapbubble").forEach(b => { b.inert = !!focused; });
      if (!focused) {
        $("#mapTitle", el)!.textContent = "Your learning map"; $("#mapSum", el)!.textContent = summary;
        reset(glide); return;
      }
      const p = plantOf(g, focused.markers[0])!, { w, h } = size(), up = openUp(p, w, h), n = noteEl(p.id), from = note(p.id)?.from, src = from && note(from.note);
      focused = { ...up.plant };
      scrolls = up.plant.h * up.view.k > h - 90;
      bounds = up.box; apply(up.view, glide);
      if (!n.querySelector(".mapwords")) { reshape(n, up.plant); words(up.plant, up.words, up.lines); }
      $("#mapTitle", el)!.textContent = notes.get(p.id)!.title;
      $("#mapSum", el)!.textContent = `${src ? `A page from ${clip(src.title || "a note", 40)}` : courseName(p.course)} · ${plural(p.markers.length, "marker")}, ${p.open ? `${p.open} still open` : "all settled"}`;
    };
    const walkTo = (id: string, keys = false) => {
      hideTip();
      focused = g.plants.find(p => p.id === id)!;
      level();
      live.textContent = `${notes.get(id)!.title}: ${plural(focused.markers.length, "marker")}, ${focused.open} open.`;
      rove(markEl(focused.markers[0]), keys);
    };
    const out = () => {
      if (!focused) return false;
      const was = focused.id, had = canvas.contains(document.activeElement) || document.activeElement === back;
      focused = null; level();
      rove(noteEl(was).querySelector(".mapnote-hit"), had);
      live.textContent = "Back to the whole map.";
      return true;
    };
    back.onclick = () => out();
    const pick = (id: string) => { closeMap(true); opts.openMarker(id); };

    // ---- keyboard: one tab stop. In the garden, left and right go note by note and up and down course by course, in the
    // order they stand; in a note every arrow follows the stem, from the marker to look at first down to the closed-out ones.
    let roving: HTMLElement | null = null;
    function rove(t: HTMLElement | null, focus = true) {
      if (!t) return;
      if (roving) roving.tabIndex = -1;
      roving = t; t.tabIndex = 0;
      if (focus) { t.focus({ preventScroll: true }); inView(t); }
    }
    const inView = (t: HTMLElement) => {
      const { w, h } = size(), p = g.plants.find(p => p.id === t.closest<HTMLElement>(".mapnote")!.dataset.note)!, m = focused && t.dataset.m ? focused.spots[focused.markers.indexOf(t.dataset.m)] : null;
      const box = m ? { x: p.x + m.x, y: p.y + m.y, l: 30 / view.k, u: 34 / view.k, d: 34 / view.k } : { x: p.x, y: p.y, l: p.slot / 2, u: p.h + p.q, d: g.foot - 26 };
      const top = (box.y - box.u) * view.k + view.y, bot = (box.y + box.d) * view.k + view.y, lf = (box.x - box.l) * view.k + view.x, rt = (box.x + box.l) * view.k + view.x;
      const dy = top < 8 ? 8 - top : bot > h - 8 ? h - 8 - bot : 0, dx = lf < 0 ? -lf : rt > w ? w - rt : 0;
      if (Math.abs(dy) > 0.5 || Math.abs(dx) > 0.5) apply({ k: view.k, x: view.x + dx, y: view.y + dy }, true);
    };
    canvas.addEventListener("keydown", e => {
      const t = e.target as HTMLElement, go = ({ ArrowLeft: -1, ArrowUp: -2, ArrowRight: 1, ArrowDown: 2 } as Record<string, number>)[e.key];
      if (go || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        if (focused) {
          const ids = focused.markers, i = ids.indexOf(t.dataset.m || ids[0]);
          rove(markEl(ids[e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : Math.min(ids.length - 1, Math.max(0, i + Math.sign(go)))]));
          return;
        }
        const order = g.courses.flatMap(c => c.plants), id = t.closest<HTMLElement>(".mapnote")?.dataset.note, i = Math.max(0, order.findIndex(p => p.id === id));
        let to = e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : i + go;
        if (Math.abs(go) === 2) { const c = g.courses.findIndex(c => c.id === order[i].course), n = g.courses[c + Math.sign(go)]; to = n ? order.indexOf(n.plants[0]) : go < 0 ? 0 : i; }
        const p = order[Math.min(order.length - 1, Math.max(0, to))];
        if (p.course !== order[i].course) live.textContent = courseName(p.course);
        rove(noteEl(p.id).querySelector(".mapnote-hit"));
      } else if (e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_") { e.preventDefault(); zoomBy(e.key === "+" || e.key === "=" ? 1.4 : 1 / 1.4); }
      else if (e.key === "0") { e.preventDefault(); reset(); }
    });

    // ---- zoom buttons
    const zoomBy = (f: number) => { const { w, h } = size(); apply(zoomAt(view, f, w / 2, h / 2), true); };
    el.querySelectorAll<HTMLButtonElement>(".mapzoom [data-zoom]").forEach(x => x.onclick = () => {
      if (x.dataset.zoom !== "fit") { zoomBy(x.dataset.zoom === "in" ? 1.5 : 1 / 1.5); return; }
      out();
      const { w, h } = size();
      if (g.tall) { apply(fit({ x: 0, y: 0, w: g.w, h: g.h }, w, h, 0, 1), true); } else reset();
    });

    // ---- pointer: drag to look around, pinch to zoom, tap to walk up to a plant or open a marker. Mouse, touch and pen alike.
    // Taps are worked out here rather than left to the buttons, so a tap near a small seal still finds it.
    const pts = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; view: View; dist: number; mx: number; my: number } | null = null, dragged = false, tappedAt = 0, downOn: Element | null = null, coast = 0, speed = 0, lastY = 0, lastT = 0;
    const local = (e: { clientX: number; clientY: number }) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    /** Where the camera is right now: mid-glide that's somewhere between two views, so read it back. */
    const shown = (): View => {
      if (!world.classList.contains("glide")) return view;
      const m = new DOMMatrix(getComputedStyle(world).transform);
      return m.a > 0 ? { x: m.e, y: m.f, k: m.a } : view;
    };
    const gesture = () => {
      const [a, c] = [...pts.values()];
      start = { x: a.x, y: a.y, view, dist: c ? Math.hypot(a.x - c.x, a.y - c.y) : 0, mx: c ? (a.x + c.x) / 2 : a.x, my: c ? (a.y + c.y) / 2 : a.y };
    };
    canvas.addEventListener("pointerdown", e => {
      if (e.button > 0) return;
      cancelAnimationFrame(coast);
      if (world.classList.contains("glide")) apply(shown());
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { dragged = false; downOn = e.target as Element; speed = 0; lastT = 0; }
      gesture(); hideTip();
    });
    canvas.addEventListener("pointermove", e => {
      if (!pts.has(e.pointerId)) { if (e.pointerType !== "touch") hover(local(e), e.target as Element); return; }
      pts.set(e.pointerId, local(e));
      if (!start) return;
      const [a, c] = [...pts.values()];
      if (c && start.dist) {
        const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2, v = zoomAt(start.view, Math.hypot(a.x - c.x, a.y - c.y) / start.dist, start.mx, start.my);
        dragged = true;
        apply({ k: v.k, x: v.x + mx - start.mx, y: v.y + my - start.my });
      } else if (!c) {
        const dx = a.x - start.x, dy = a.y - start.y;
        if (!dragged && Math.hypot(dx, dy) < (e.pointerType === "mouse" ? 4 : 9)) return;
        if (!dragged) { try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer may already be gone */ } }
        if (lastT && e.timeStamp > lastT) speed = 0.7 * ((a.y - lastY) / (e.timeStamp - lastT)) + 0.3 * speed;
        lastY = a.y; lastT = e.timeStamp;
        dragged = true;
        canvas.dataset.drag = "";
        apply({ k: start.view.k, x: start.view.x + dx, y: start.view.y + dy });
      }
    });
    const lift = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId)!;
      pts.delete(e.pointerId);
      delete canvas.dataset.drag;
      if (pts.size) { gesture(); speed = 0; return; }
      start = null;
      if (e.type !== "pointerup") return;
      if (!dragged) { tappedAt = Date.now(); tap(p, downOn); return; }
      // a flick keeps a long garden rolling for a moment, like any page
      if (scrolls && e.pointerType !== "mouse" && Math.abs(speed) > 0.25 && e.timeStamp - lastT < 60 && !reducedMotion()) {
        let v = speed, t = performance.now();
        const roll = (now: number) => {
          const dt = Math.min(40, now - t); t = now; v *= Math.exp(-dt / 320);
          const was = view.y; apply({ k: view.k, x: view.x, y: view.y + v * dt });
          if (Math.abs(v) > 0.03 && was !== view.y) coast = requestAnimationFrame(roll);
        };
        coast = requestAnimationFrame(roll);
      }
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener("pointerleave", e => { if (e.pointerType !== "touch" && !pts.size) hideTip(); });
    canvas.addEventListener("wheel", e => {
      e.preventDefault(); hideTip(); cancelAnimationFrame(coast);
      const p = local(e), px = e.deltaMode === 1 ? 16 : 1;
      if (scrolls && !e.ctrlKey && !e.metaKey) apply({ k: view.k, x: view.x - e.deltaX * px, y: view.y - e.deltaY * px });
      else apply(zoomAt(view, Math.exp(-e.deltaY * px * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y));
    }, { passive: false });
    // a button pressed with the keyboard (or a screen reader) clicks without a pointer tap; a pointer tap was handled above
    canvas.addEventListener("click", e => {
      if (Date.now() - tappedAt < 600) return;
      const t = (e.target as Element).closest<HTMLElement>(".mapmark, .mapnote-hit");
      if (!t) return;
      if (t.classList.contains("mapmark")) pick(t.dataset.m!); else walkTo(t.closest<HTMLElement>(".mapnote")!.dataset.note!, true);
    });
    const tap = (p: { x: number; y: number }, on: Element | null) => {
      const direct = on?.closest<HTMLElement>(".mapbubble, .mapnote.on .mapmark");
      if (direct) { pick(direct.dataset.m!); return; }
      const v = shown(), w = toWorld(v, p.x, p.y);
      if (focused) { const h = hit(g, w.x, w.y, 14 / v.k, focused); if (h.marker) pick(h.marker); else out(); return; }
      // a seal that's already the size of a fingertip opens straight away; a smaller one takes you to its plant first
      const h = hit(g, w.x, w.y), n = h.note || hit(g, w.x, w.y, 14 / v.k).note, plant = n && g.plants.find(x => x.id === n);
      if (h.marker && plant && plant.q * 0.8 * v.k >= 44) pick(h.marker);
      else if (n) walkTo(n);
    };

    // ---- a label for whatever a mouse or pen rests on
    function hideTip() { tip.hidden = true; canvas.style.cursor = ""; }
    const hover = (p: { x: number; y: number }, on: Element) => {
      if (on.closest(".mapbubble")) { hideTip(); return; }
      const v = shown(), w = toWorld(v, p.x, p.y);
      if (focused) { canvas.style.cursor = on.closest(".mapmark") ? "pointer" : ""; return; }
      const h = hit(g, w.x, w.y);
      if (!h.note) { hideTip(); return; }
      canvas.style.cursor = "pointer";
      const m = h.marker && byId.get(h.marker), n = g.plants.find(x => x.id === h.note)!;
      tip.innerHTML = m ? `<b>${esc(clip(m.text || "A blank point", 90))}</b><small>${doing(m)}</small>` : `<b>${esc(notes.get(n.id)!.title)}</b><small>${plural(n.markers.length, "marker")} · ${n.open} open${n.due ? ` · ${n.due} due` : ""}</small>`;
      tip.hidden = false;
      const r = canvas.getBoundingClientRect(), o = el.getBoundingClientRect(), half = tip.offsetWidth / 2 + 8;
      tip.style.left = Math.min(Math.max(p.x, half), r.width - half) + "px";
      tip.style.top = p.y + r.top - o.top + "px";
      tip.classList.toggle("below", p.y < 90);
    };

    // ---- first frame and resizes
    draw(); level(false);
    world.classList.add("growing");
    window.setTimeout(() => world.classList.remove("growing"), 1500);
    ro = new ResizeObserver(() => {
      const s = size();
      if (Math.abs(s.w - drawn.w) < 2 && Math.abs(s.h - drawn.h) < 2) return;
      const had = canvas.contains(document.activeElement), was = focused ? (document.activeElement as HTMLElement)?.dataset.m : (document.activeElement?.closest(".mapnote") as HTMLElement | null)?.dataset.note;
      world.classList.remove("growing");
      draw(); level(false);
      if (focused) rove(markEl(was && focused.markers.includes(was) ? was : focused.markers[0]), had);
      else if (was && had) rove(noteEl(was)?.querySelector(".mapnote-hit"), true);
    });
    ro.observe(canvas);
    return out;
  }
}

/** `now` skips the fold-back animation (used when a marker is opening its note, or the home screen is going away). */
export function closeMap(now = false) {
  const el = $("#mapView");
  if (escHandler) { document.removeEventListener("keydown", escHandler, true); escHandler = null; }
  ro?.disconnect(); ro = null;
  if (!el || closing) return;
  const from = el.dataset.from?.split(",").map(Number);
  const back = () => { el.remove(); closing = false; ($("#mapOpen") as HTMLElement | null)?.focus({ preventScroll: true }); };
  if (now) { el.remove(); return; }
  if (!from || reducedMotion() || !el.animate) { back(); return; }
  closing = true;
  el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translate(${from[0]}px, ${from[1]}px) scale(${from[2]})` }], { duration: 260, easing: "cubic-bezier(.5, 0, .8, .4)", fill: "forwards" }).finished.then(back, back);
}
