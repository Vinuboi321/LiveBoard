/* The line under a marker's words behaves like a string: it gives where it is touched and settles (docs/markers-design.md).
   The line on the page is only a background, so for the half second it moves an overlay is drawn in its place. One at a
   time, never looping, dropped the moment something else happens, and none of it with reduced motion. */

const NS = "http://www.w3.org/2000/svg";
const MS = 620;
export interface Touch { x?: number; y?: number; amp?: number; hold?: boolean }
let live: { id: string; stop: () => void } | null = null;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const words = (id: string) => [...document.querySelectorAll<HTMLElement>(`#editor .mk[data-marker="${CSS.escape(id)}"]`)];
const pins = (id: string) => document.querySelectorAll<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(id)}"]`);

export const dropPluck = () => live?.stop();

export function pluck(id: string, { x, y = 0, amp = 6, hold = false }: Touch = {}) {
  dropPluck();
  const wrap = document.getElementById("ewrap"), els = words(id);
  if (calm() || !wrap || !els.length || wrap.closest(".testing")) return;
  // measure first, then draw: one layout
  const box = wrap.getBoundingClientRect(), cs = getComputedStyle(els[0]), rim = cs.getPropertyValue("--rim"), thin = parseFloat(cs.getPropertyValue("--thin")) || 1.7;
  const lines = els.flatMap(el => {
    const rs = [...el.getClientRects()].filter(r => r.width > 1);
    let ink = rs.reduce((a, r) => a + r.width, 0) * (parseFloat(getComputedStyle(el).getPropertyValue("--got")) || 0) / 100;
    return rs.map(r => { const at = Math.max(0, Math.min(r.width, ink)); ink -= at; return { x: r.left - box.left, y: r.bottom - box.top - 1.65, w: r.width, ink: at, top: r.top, bottom: r.bottom }; });
  }).filter(l => l.bottom > 0 && l.top < innerHeight);
  if (!lines.length) return;
  const near = (x !== undefined && lines.find(l => y >= l.top - 4 && y <= l.bottom + 4)) || lines[lines.length - 1];
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "mkpluck");
  svg.setAttribute("aria-hidden", "true");
  svg.style.color = rim;
  const path = (w: number) => { const p = document.createElementNS(NS, "path"); p.setAttribute("stroke-width", String(w)); svg.appendChild(p); return p; };
  const drawn = lines.map(l => ({ l, thin: path(thin), thick: l.ink ? path(3.4) : null }));
  drawn.forEach(d => d.thick?.setAttribute("stroke-dasharray", `${d.l.ink} 9999`));
  const draw = (t: number) => {
    const k = hold ? Math.min(1, t / 90) : Math.exp(-t / 150) * Math.cos(t / 42) * Math.min(1, t / 16);
    for (const { l, thin, thick } of drawn) {
      const mine = l === near, c = mine && x !== undefined ? Math.max(l.w * .18, Math.min(l.w * .82, x - box.left - l.x)) : l.w / 2;
      const a = (mine ? 1 : .35) * amp * k * Math.min(1, l.w / 110 + .35) * 2, d = `M${l.x} ${l.y}Q${l.x + c} ${l.y + a} ${l.x + l.w} ${l.y}`;
      thin.setAttribute("d", d); thick?.setAttribute("d", d);
    }
  };
  let raf = 0;
  const t0 = performance.now();
  const stop = () => { cancelAnimationFrame(raf); svg.remove(); els.forEach(el => el.classList.remove("plucked")); if (live?.stop === stop) live = null; };
  const tick = () => {
    const t = performance.now() - t0;
    if (!hold && t > MS) return stop();
    draw(t);
    if (!hold || t < 120) raf = requestAnimationFrame(tick);
  };
  draw(0);
  wrap.appendChild(svg);
  els.forEach(el => el.classList.add("plucked"));
  live = { id, stop };
  raf = requestAnimationFrame(tick);
}

/** Pointing at a marker's words lifts its sign and plucks its line; pressing holds both down. */
export function livelyMarkers(ed: HTMLElement): () => void {
  let over: string | null = null, down: string | null = null;
  const pose = (id: string | null, cls: string, on: boolean) => { if (id) pins(id).forEach(el => el.classList.toggle(cls, on)); };
  const hit = (e: Event) => { const el = (e.target as Element).closest?.<HTMLElement>(".mk, .pin:not(.free)"); return el?.dataset.pin || el?.dataset.marker || null; };
  const leave = () => { pose(over, "near", false); over = null; };
  const up = () => { if (!down) return; pose(down, "held", false); if (live?.id === down) dropPluck(); down = null; };
  const on: [EventTarget, string, (e: Event) => void][] = [
    [ed, "pointerover", e => {
      if ((e as PointerEvent).pointerType !== "mouse" || (e as PointerEvent).buttons) return;
      const id = hit(e);
      if (id === over) return;
      leave();
      over = id;
      if (id) { pose(id, "near", true); pluck(id, { x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY, amp: 5.5 }); }
    }],
    [ed, "pointerleave", leave],
    [ed, "pointerdown", e => {
      if ((e as PointerEvent).button > 0) return;
      const id = hit(e);
      if (!id) return;
      down = id;
      pose(id, "held", true);
      pluck(id, { x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY, amp: 7, hold: true });
    }],
    [window, "pointerup", up], [window, "pointercancel", up], [window, "blur", up],
    [ed, "beforeinput", dropPluck], [window, "resize", dropPluck]
  ];
  on.forEach(([t, k, f]) => t.addEventListener(k, f, { passive: true }));
  return () => { dropPluck(); on.forEach(([t, k, f]) => t.removeEventListener(k, f)); };
}
