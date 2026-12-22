import { courseColor, courseName, liveMarkers, note } from "../store";
import { isDue, recallable } from "../study";
import { esc } from "../util";

/* The sky: every marker you've placed, drawn as a star. Markers in the same note join into a constellation, courses
   sit side by side, and the links you made between markers cross the sky as threads. A hollow star is one you're
   unsure of, a bright one is mastered, and a twinkling one is due for recall. Tap a star to open its marker. */

const MASTERY = ["Unsure", "Getting it", "Mastered"];
const MAX_STARS = 320;
const ros = new WeakMap<HTMLElement, ResizeObserver>(); // one per sky: the small chart and the full map can both be up

/** A repeatable random number generator from a string, so the sky looks the same every time it's drawn. */
function seeded(key: string) {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) { h = Math.imul(h ^ key.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** One star: a marker, with only what the drawing needs. The parent side builds these from counts, without any text. */
export type SkyStar = { id: string; group: string; course: string; mastery: number; type: string; due: boolean; closed: boolean; at: number; size: number; links?: string[]; parent?: string | null; pages?: number };
/** Where the stars come from: the student's own markers here, or a parent's view of a student (src/parents). */
/** `mastery: false` leaves the unsure / getting it / mastered key off the map (each star's card still says). `plain`: someone
    else's markers, seen and not opened: every star looks the same (how well they know it isn't shared), and pointing at
    one, or tapping it, only shows what it is. */
export type SkyData = { stars: SkyStar[]; courseName: (c: string) => string; courseColor: (c: string) => string; groupTitle: (g: string) => string; tip: (s: SkyStar) => string; label?: string; mastery?: boolean; plain?: boolean };

/** The student's own markers, as stars. */
function ownSky(): SkyData {
  const all = liveMarkers().filter(m => !m.detachedAt).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_STARS);
  const ids = new Set(all.map(m => m.id)), byId = new Map(all.map(m => [m.id, m]));
  const parentOf = (nid: string) => { const f = note(nid)?.from; return f && ids.has(f.marker) ? f.marker : null; };
  return {
    stars: all.map(m => ({ id: m.id, group: m.noteId, course: note(m.noteId)?.courseId || "", mastery: m.mastery, type: m.type, due: isDue(m) && recallable(m), closed: !!m.closedAt, at: m.createdAt,
      size: Math.min(3, m.thread.length * 0.5 + (m.links?.length || 0) * 0.4), links: m.links, parent: parentOf(m.noteId), pages: (m.pages || []).filter(id => note(id) && !note(id)!.deleted).length })),
    courseName, courseColor, groupTitle: g => note(g)?.title || "", mastery: false,
    tip: st => { const m = byId.get(st.id)!, n = note(m.noteId); return `<b>${m.text ? esc(m.text.length > 90 ? m.text.slice(0, 90) + "…" : m.text) : "A blank point"}</b><small>${n?.from ? "Page " : ""}${esc(n?.title || "")} · ${MASTERY[m.mastery]}${st.due ? " · due" : ""}${st.pages ? ` · ${st.pages} page${st.pages > 1 ? "s" : ""}` : ""}</small>`; }
  };
}

/** `tall` draws the full-size map: it fills whatever height its box has, spreads constellations out and names more of them. */
export function renderSky(el: HTMLElement, open: (id: string) => void, opts: { tall?: boolean; data?: SkyData } = {}) {
  ros.get(el)?.disconnect();
  ros.delete(el);
  const tall = !!opts.tall;
  const data = opts.data || ownSky(), all = data.stars;
  if (all.length < 2) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  let lastW = 0, lastH = 0;
  const draw = () => {
    const W = Math.round(el.clientWidth), Hb = Math.round(el.clientHeight);
    if (!W || (Math.abs(W - lastW) < 8 && (!tall || Math.abs(Hb - lastH) < 8))) return;
    lastW = W; lastH = Hb;
    paint(el, data, W, open, tall);
  };
  draw();
  const ro = new ResizeObserver(draw);
  ro.observe(el);
  ros.set(el, ro);
}

function paint(el: HTMLElement, data: SkyData, W: number, open: (id: string) => void, tall: boolean) {
  const all = data.stars, { courseName, courseColor } = data;
  const H = tall ? Math.max(280, Math.round(el.clientHeight)) : Math.round(Math.max(200, Math.min(300, W * 0.25)));
  const k = tall ? Math.min(1.9, Math.max(1.15, H / 300)) : 1; // how much the full map spreads things out
  const top = tall ? 46 : 30, bottom = H - (tall ? 56 : 40);
  // Pages expanded from a marker don't get a place of their own: their markers hang off the star they came from, as a
  // small cluster on a dashed tether (placed after everything else). A page whose marker isn't drawn is placed as usual.
  const groupParent = new Map<string, string>(); // a page's markers hang off the marker the page came from
  for (const m of all) if (m.parent) groupParent.set(m.group, m.parent);
  const parentOf = (g: string) => groupParent.get(g) || null;
  const pageMarkers = new Map<string, SkyStar[]>();
  // course → note → markers (oldest first, so a constellation grows in the order it was marked)
  const byCourse = new Map<string, Map<string, SkyStar[]>>();
  for (const m of [...all].sort((a, b) => a.at - b.at)) {
    if (parentOf(m.group)) { pageMarkers.set(m.group, [...(pageMarkers.get(m.group) || []), m]); continue; }
    const cid = m.course;
    if (!byCourse.has(cid)) byCourse.set(cid, new Map());
    const notes = byCourse.get(cid)!;
    notes.set(m.group, [...(notes.get(m.group) || []), m]);
  }
  const courses = [...byCourse].map(([cid, notes]) => ({ cid, notes, n: [...notes.values()].reduce((t, ms) => t + ms.length, 0) })).sort((a, b) => courseName(a.cid).localeCompare(courseName(b.cid)));
  const weights = courses.map(c => 1.4 + Math.sqrt(c.n)), total = weights.reduce((a, b) => a + b, 0);
  const pos = new Map<string, { x: number; y: number }>();
  const noteCount = courses.reduce((t, c) => t + c.notes.size, 0);
  const placed: { x: number; y: number; w: number }[] = []; // note names already drawn, so two never overlap
  let x0 = 0, body = "", labels = "";
  courses.forEach((c, ci) => {
    // neighbouring courses sit a little higher and lower, so the sky doesn't read as one straight row
    const slot = W * weights[ci] / total, cx = x0 + slot / 2, cy = (top + bottom) / 2 + (ci % 2 ? 1 : -1) * (bottom - top) * 0.16, color = courseColor(c.cid);
    const rx = Math.max(10, slot * 0.3), ry = (bottom - top) * (tall ? 0.3 : 0.26);
    const noteList = [...c.notes];
    noteList.forEach(([nid, ms], j) => {
      const rnd = seeded(nid);
      const ang = j * 2.399963 + rnd() * 6.283, rad = noteList.length === 1 ? 0.15 : Math.sqrt((j + 0.5) / noteList.length);
      let x = cx + Math.cos(ang) * rad * rx, y = cy + Math.sin(ang) * rad * ry, heading = rnd() * 6.283;
      const pts: [number, number][] = [];
      ms.forEach(m => {
        x = Math.min(Math.max(x, x0 + 10), x0 + slot - 10);
        y = Math.min(Math.max(y, top), bottom);
        pts.push([x, y]);
        pos.set(m.id, { x, y });
        heading += (rnd() - 0.5) * 1.9;
        const step = (24 + rnd() * 18) * k;
        x += Math.cos(heading) * step; y += Math.sin(heading) * step * 0.85;
      });
      const stars = ms.map((m, k) => {
        const [sx, sy] = pts[k], r = (4 + m.size) * (tall ? 1.35 : 1);
        const tick = m.closed ? `<path class="tick" d="M${(sx - r * 0.5).toFixed(1)} ${sy.toFixed(1)}l${(r * 0.38).toFixed(1)} ${(r * 0.42).toFixed(1)}l${(r * 0.68).toFixed(1)} -${(r * 0.85).toFixed(1)}"/>` : "";
        return `<g class="star${m.due ? " due" : ""}${m.closed ? " closed" : ""}" data-m="${m.id}" data-type="${m.type}" data-mastery="${m.mastery}" style="--tw:${(rnd() * 3).toFixed(2)}s"><circle class="hit" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="13"/><circle class="dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r.toFixed(1)}"/>${tick}</g>`;
      }).join("");
      // the note's name sits under its lowest star; with a crowded sky it only shows for the constellation you point at
      const low = pts.reduce((a, b) => (b[1] > a[1] ? b : a)), title = data.groupTitle(nid);
      const shown = title.length > 26 ? title.slice(0, 25) + "…" : title, lw = shown.length * (tall ? 6.6 : 5.6) + 10;
      const lx = Math.min(Math.max(low[0], lw / 2 + 4), W - lw / 2 - 4), ly = low[1] + (tall ? 26 : 20);
      const clash = noteCount > (tall ? 44 : 14) || placed.some(p => Math.abs(p.y - ly) < 14 && Math.abs(p.x - lx) < (p.w + lw) / 2);
      if (!clash) placed.push({ x: lx, y: ly, w: lw });
      const name = `<text class="${clash ? "quiet" : ""}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle">${esc(shown)}</text>`;
      body += `<g class="con" data-n="${nid}" data-c="${esc(c.cid)}" style="--c:${color};--ci:${j + ci}">${pts.length > 1 ? `<polyline points="${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}"/>` : ""}${name}${stars}</g>`;
    });
    if (slot > courseName(c.cid).length * 6.6 + 22) labels += `<span style="left:${(100 * cx / W).toFixed(2)}%;--c:${color}"><i></i>${esc(courseName(c.cid))}</span>`;
    x0 += slot;
  });
  // pages: each one's markers in a small cluster beside the star it was expanded from (pages of pages follow on)
  let tethers = "";
  let waiting = [...pageMarkers], guard = 0;
  while (waiting.length && guard++ < 12) {
    const later: typeof waiting = [];
    for (const [nid, ms] of waiting) {
      const pid = parentOf(nid)!, a = pos.get(pid);
      if (!a) { later.push([nid, ms]); continue; }
      const rnd = seeded("page" + nid), color = courseColor(ms[0].course);
      // up and out from its marker (note names sit below constellations, so going up keeps clear of them)
      let heading = -Math.PI / 2 + (rnd() - 0.5) * 1.8, x = a.x + Math.cos(heading) * 42 * k, y = a.y + Math.sin(heading) * 34 * k;
      if (y < top + 4) { heading = -heading; y = a.y + Math.sin(heading) * 34 * k; }
      const pts: [number, number][] = [];
      ms.forEach(m => {
        x = Math.min(Math.max(x, 10), W - 10); y = Math.min(Math.max(y, top), bottom);
        pts.push([x, y]); pos.set(m.id, { x, y });
        heading += (rnd() - 0.5) * 1.6;
        x += Math.cos(heading) * (14 + rnd() * 8) * k; y += Math.sin(heading) * (12 + rnd() * 6) * k;
      });
      const stars = ms.map((m, i) => {
        const [sx, sy] = pts[i], r = (3 + Math.min(2, m.size * 0.8)) * (tall ? 1.3 : 1);
        return `<g class="star page${m.due ? " due" : ""}${m.closed ? " closed" : ""}" data-m="${m.id}" data-type="${m.type}" data-mastery="${m.mastery}" style="--tw:${(rnd() * 3).toFixed(2)}s"><circle class="hit" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="11"/><circle class="dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r.toFixed(1)}"/></g>`;
      }).join("");
      tethers += `<path class="tether" d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}"/>`;
      body += `<g class="con page" data-n="${nid}" data-parent="${pid}" style="--c:${color}">${pts.length > 1 ? `<polyline points="${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}"/>` : ""}${stars}</g>`;
    }
    if (later.length === waiting.length) break;
    waiting = later;
  }

  // threads: links the student made between markers
  let threads = "";
  const seen = new Set<string>();
  for (const m of all) for (const oid of m.links || []) {
    const key = [m.id, oid].sort().join("|"), a = pos.get(m.id), b = pos.get(oid);
    if (seen.has(key) || !a || !b) continue;
    seen.add(key);
    const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - Math.min(46, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
    threads += `<path class="thread" data-a="${m.id}" data-b="${oid}" d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}"/>`;
  }
  // faint background stars
  const rnd = seeded("sky" + W);
  let dust = "";
  for (let i = 0; i < Math.round(W / 14); i++) dust += `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * H).toFixed(0)}" r="${(0.4 + rnd() * 0.8).toFixed(1)}" opacity="${(0.12 + rnd() * 0.3).toFixed(2)}"/>`;

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(data.label || `A map of your ${all.length} markers, grouped by course. The cards below list the most recent ones.`)}">
      <g class="dust">${dust}</g><g class="threads">${threads}</g><g class="tethers">${tethers}</g>${body}</svg>
    <div class="skylabels" aria-hidden="true">${labels}</div>
    <div class="skykey" aria-hidden="true">${data.mastery === false || data.plain ? "" : `<span><i data-mastery="0"></i>unsure</span><span><i data-mastery="1"></i>getting it</span><span><i data-mastery="2"></i>mastered</span>`}${all.some(m => m.closed) ? `<span><i class="done"></i>closed out</span>` : ""}${threads ? `<span><i class="ln"></i>your links</span>` : ""}${tethers ? `<span title="Pages expanded from a marker"><i class="tl"></i>pages</span>` : ""}</div>
    <div class="skytip" id="skyTip" hidden></div>`;
  if (!tall) el.style.height = H + "px";
  el.classList.toggle("plain", !!data.plain);

  const svg = el.querySelector("svg")!, tip = el.querySelector<HTMLElement>("#skyTip")!;
  const byId = new Map(all.map(m => [m.id, m]));
  const focus = (g: SVGGElement | null) => {
    svg.querySelectorAll(".on").forEach(x => x.classList.remove("on"));
    svg.classList.toggle("focus", !!g);
    tip.hidden = !g;
    if (!g) return;
    const m = byId.get(g.dataset.m!), p = pos.get(g.dataset.m!);
    if (!m || !p) return;
    g.closest(".con")?.classList.add("on");
    // a page lights up with the marker it came from, and a marker with its pages
    const con = g.closest<SVGGElement>(".con");
    if (con?.dataset.parent) svg.querySelector(`.star[data-m="${CSS.escape(con.dataset.parent)}"]`)?.closest(".con")?.classList.add("on");
    svg.querySelectorAll<SVGGElement>(`.con.page[data-parent="${CSS.escape(m.id)}"]`).forEach(c => c.classList.add("on"));
    svg.querySelectorAll<SVGPathElement>(`.thread[data-a="${CSS.escape(m.id)}"], .thread[data-b="${CSS.escape(m.id)}"]`).forEach(t => {
      t.classList.add("on");
      const other = t.dataset.a === m.id ? t.dataset.b! : t.dataset.a!;
      svg.querySelector(`.star[data-m="${CSS.escape(other)}"]`)?.closest(".con")?.classList.add("on");
    });
    tip.dataset.type = m.type;
    tip.innerHTML = data.tip(m);
    tip.style.left = Math.min(Math.max(p.x, 120), W - 120) + "px";
    tip.style.top = p.y + "px";
    tip.classList.toggle("below", p.y < 70);
  };
  // With a mouse, resting on a star says what it is and a click opens it. Touch has no resting, so the first tap says what
  // it is and a second tap on the same star opens it; tapping empty sky puts the label away.
  let byTouch = false, armed = "";
  svg.addEventListener("pointerdown", e => { byTouch = e.pointerType === "touch"; });
  svg.addEventListener("pointerover", e => { if (e.pointerType !== "touch") focus((e.target as Element).closest<SVGGElement>(".star")); });
  svg.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") focus(null); });
  svg.addEventListener("click", e => {
    const g = (e.target as Element).closest<SVGGElement>(".star");
    if (data.plain) { if (byTouch) focus(g); return; }
    if (!byTouch) { if (g) open(g.dataset.m!); return; }
    if (g && armed === g.dataset.m) { armed = ""; open(g.dataset.m!); return; }
    armed = g?.dataset.m || "";
    focus(g);
    if (g) tip.insertAdjacentHTML("beforeend", `<small class="tapagain">Tap again to open</small>`);
  });
}
