/* Line icons for the crew, the games and Pro, drawn like the rest of LiveBoard's (src/role.ts, src/editor/formatBar.ts):
   a 24-unit box, round strokes in the text colour, so they sit in a line of text and take its colour. `ic(name)` gives
   the <svg>; `size` sets its width and height in pixels (default 1em, the size of the text around it). */

import { inkState, sealSVG } from "./editor/markerInk";
import type { Marker } from "./types";

const P: Record<string, string> = {
  // the crew
  trophy: `<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v3M8.5 20h7M9.5 20l.5-4h4l.5 4"/>`,
  crown: `<path d="M4 8l4 4 4-6 4 6 4-4-1.5 10h-13z"/><path d="M6 21h12"/>`,
  users: `<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.6-3.400 2.800-5.200 5.500-5.200s4.900 1.800 5.500 5.200"/><path d="M15.500 5.300a3 3 0 0 1 0 5.600M17 14.600c2 .5 3.200 2.200 3.500 4.900"/>`,
  userPlus: `<circle cx="10" cy="8" r="3.400"/><path d="M3.500 20c.6-3.600 3-5.500 6.500-5.500 1.300 0 2.400.3 3.400.8"/><path d="M18 13v7M14.500 16.500h7"/>`,
  page: `<path d="M6 3.500h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M14 3.500V8h4M9 12h6M9 15.500h6"/>`,
  pageCheck: `<path d="M6 3.500h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M14 3.500V8h4"/><path d="M9 14l2 2 4-4.500"/>`,
  pin: `<path d="M12 21s-6.500-6.200-6.500-11a6.500 6.500 0 0 1 13 0c0 4.800-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.300"/>`,
  check: `<circle cx="12" cy="12" r="8.500"/><path d="M8.300 12.300l2.500 2.500 5-5.300"/>`,
  tick: `<path d="M5 12.500l4.500 4.500L19 7.500"/>`,
  flame: `<path d="M12 21c-3.900 0-6.500-2.600-6.500-6.200 0-3.800 3.200-5.600 3.700-9.800 2.600 1.600 4 3.800 4.200 6.300.9-.6 1.500-1.700 1.700-3 1.900 1.800 3.400 4 3.400 6.500 0 3.600-2.600 6.200-6.500 6.200z"/><path d="M12 21c-1.600 0-2.700-1.100-2.700-2.700 0-1.800 1.600-2.600 2.200-4.300 1.900 1 3.200 2.500 3.200 4.300 0 1.600-1.100 2.700-2.700 2.700z"/>`,
  star: `<path d="M12 3.800l2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z"/>`,
  bulb: `<path d="M9 17.500h6M10 20.500h4"/><path d="M8.300 14.500a6 6 0 1 1 7.400 0c-.8.700-1.200 1.500-1.200 2.500v.5h-5V17c0-1-.4-1.800-1.200-2.500z"/>`,
  thumb: `<path d="M7.500 10.500v9.500H4.500v-9.500z"/><path d="M7.500 10.500l3.600-6.300c1.400 0 2.400 1.100 2.100 2.500l-.7 3h5.400a2 2 0 0 1 2 2.300l-1.100 6.300a2 2 0 0 1-2 1.700H7.500"/>`,
  target: `<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.500"/>`,
  bolt: `<path d="M13.500 2.800L5.500 13.500h6l-1 7.700 8-10.700h-6z"/>`,
  swords: `<path d="M5 4.500l10 10M19 4.500l-10 10"/><path d="M12.500 17l4.500-4.500M7 12.500l4.500 4.500M15 15l4 4M9 15l-4 4"/>`,
  medal: `<circle cx="12" cy="15" r="5"/><path d="M8.500 11.300L6 3.500h4l2 5 2-5h4l-2.500 7.800"/><path d="M12 13v4"/>`,
  chart: `<path d="M4 20h16"/><path d="M7 16.500v-4M12 16.500v-9M17 16.500V10"/>`,
  more: `<circle cx="6" cy="12" r="1.200" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.200" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.200" fill="currentColor" stroke="none"/>`,
  back: `<path d="M15 5l-7 7 7 7"/>`,
  forward: `<path d="M9 5l7 7-7 7"/>`,
  up: `<path d="M12 19V5M6 11l6-6 6 6"/>`,
  x: `<path d="M6 6l12 12M18 6L6 18"/>`,
  userMinus: `<circle cx="10" cy="8" r="3.400"/><path d="M3.500 20c.6-3.600 3-5.500 6.500-5.500 1.300 0 2.400.3 3.400.8"/><path d="M14.500 16.500h7"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  minus: `<path d="M5 12h14"/>`,
  link: `<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>`,
  copy: `<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500V6a1.500 1.500 0 0 0-1.500-1.500H6A1.500 1.500 0 0 0 4.500 6v8A1.500 1.500 0 0 0 6 15.500h2.500"/>`,
  share: `<path d="M12 15V4M8 8l4-4 4 4"/><path d="M6 12v6.500A1.500 1.500 0 0 0 7.500 20h9a1.500 1.500 0 0 0 1.500-1.500V12"/>`,
  qr: `<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>`,
  lock: `<rect x="5" y="10.500" width="14" height="10" rx="2"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/><path d="M12 14.500v2.500"/>`,
  eye: `<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>`,
  eyeOff: `<path d="M4 4l16 16"/><path d="M9.900 5.800A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.700M6.500 7.600C4 9.400 2.500 12 2.500 12S6 18.500 12 18.500c1.500 0 2.800-.4 4-1"/>`,
  restore: `<path d="M4.500 12a7.500 7.500 0 1 0 2.200-5.300"/><path d="M4.500 4.500v4h4"/><path d="M12 8.500V12l2.500 2"/>`,
  shield: `<path d="M12 3.500l7 2.800v5.300c0 4.400-3 7.600-7 8.900-4-1.300-7-4.500-7-8.900V6.300z"/><path d="M9 12l2 2 4-4.300"/>`,
  sparkle: `<path d="M12 3.500l1.700 5 5 1.700-5 1.700L12 17l-1.700-5-5-1.700 5-1.700z"/><path d="M18.500 15.500l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>`,
  telescope: `<path d="M3.500 13.500l12-6 2 4-12 6z"/><path d="M15.500 7.500l3-1.500 2 4-3 1.500"/><path d="M10 15l-2.500 6M11.500 14.500l2.500 6.500"/>`,
  upload: `<path d="M12 15V4M8 8l4-4 4 4"/><path d="M4.500 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>`,
  text: `<path d="M5 5.500h14M5 10h14M5 14.500h9M5 19h6"/>`,
  question: `<circle cx="12" cy="12" r="8.500"/><path d="M9.600 9.600a2.500 2.500 0 1 1 3.500 2.300c-.700.300-1.100.900-1.100 1.600v.400"/><circle cx="12" cy="16.800" r=".9" fill="currentColor" stroke="none"/>`,
  sum: `<path d="M17 5H7l5.500 7L7 19h10"/>`,
  image: `<rect x="3.500" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.600"/><path d="M20.500 15.500l-4.500-4.500-8.500 8"/>`,
  clock: `<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>`,
  // Pro and the games
  gamepad: `<path d="M7.500 7.500h9a4.500 4.500 0 0 1 4.300 5.800l-1 3.300a2.500 2.500 0 0 1-4.300.9L13.700 15.500h-3.400L8.500 17.500a2.500 2.500 0 0 1-4.300-.9l-1-3.300A4.500 4.500 0 0 1 7.500 7.500z"/><path d="M8 10v3.500M6.300 11.700h3.500"/><circle cx="15.500" cy="11" r=".9" fill="currentColor" stroke="none"/><circle cx="17.500" cy="13" r=".9" fill="currentColor" stroke="none"/>`,
  review: `<path d="M6 3.500h8l4 4V11"/><path d="M14 3.500V8h4M6 3.500v17h5"/><circle cx="16" cy="16" r="3.300"/><path d="M18.500 18.500l2.300 2.300"/>`,
  snow: `<path d="M12 3.500v17M4.600 7.800l14.800 8.500M19.400 7.800L4.600 16.300"/><path d="M9.500 5l2.500 2 2.500-2M9.500 19l2.500-2 2.500 2"/>`,
  volume: `<path d="M5 9.500v5h3.500l4.500 4v-13l-4.500 4z"/><path d="M16 10a3 3 0 0 1 0 4"/>`,
  volumeUp: `<path d="M4 9.500v5h3.500l4.500 4v-13l-4.500 4z"/><path d="M15 10a3 3 0 0 1 0 4M17.500 7.500a6.500 6.500 0 0 1 0 9"/>`,
  mic: `<rect x="9" y="3.500" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v2.500M9 20.500h6"/>`,
  castle: `<path d="M4 20.500V9h3v2h2V9h2v2h2V9h2v2h2V9h3v11.500z"/><path d="M10 20.500v-4a2 2 0 0 1 4 0v4"/><path d="M12 9V3.500l3 1.300-3 1.200"/>`,
  mountain: `<path d="M2.500 19.500l7-12 4.500 7.500 2.500-3.500 5 8z"/><path d="M7.300 11.300l2.200-1.300 2 1.500"/>`,
  puzzle: `<path d="M4.500 8.500h4a2.300 2.300 0 1 1 4.500 0h4v4a2.300 2.300 0 1 1 0 4.500v3.500h-12.500z"/>`,
  ship: `<path d="M3 15.500h18l-2.500 4.500h-13z"/><path d="M6 15.500V11h12v4.500"/><path d="M12 11V4M12 4.500l4.500 3-4.500 1.500"/>`,
  marker: `<path d="M14.500 4.500l5 5-8.500 8.500H6v-5z"/><path d="M12 7l5 5"/><path d="M4 20.500h9"/>`,
  versus: `<path d="M4 6.500l3.300 9 3.200-9"/><path d="M19.500 7.500c-.6-.7-1.600-1.100-2.700-1.100-1.500 0-2.700.8-2.700 2.100 0 2.800 5.700 1.700 5.700 4.700 0 1.400-1.300 2.300-3 2.300-1.200 0-2.300-.5-3-1.300"/><path d="M5 19.500h14"/>`,
  heart: `<path d="M12 20s-7.500-4.500-7.500-10A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 19.500 10c0 5.500-7.500 10-7.500 10z"/>`,
  ghost: `<path d="M5.500 20.500V10a6.500 6.500 0 0 1 13 0v10.500l-2.200-1.800-2.200 1.800-2.100-1.800-2.100 1.800-2.200-1.800z"/><circle cx="9.500" cy="10.500" r="1" fill="currentColor" stroke="none"/><circle cx="14.500" cy="10.500" r="1" fill="currentColor" stroke="none"/>`,
  pencil: `<path d="M15 4.500l4.500 4.500L9 19.500H4.500V15z"/><path d="M13 6.500l4.500 4.500"/>`,
  wall: `<path d="M3.500 6h17v12.500h-17zM3.500 10.200h17M3.500 14.300h17M9 6v4.200M15 6v4.200M12 10.200v4.100M6.500 14.300v4.200M17.500 14.300v4.200"/>`,
  bat: `<path d="M12 8.500l1.200-2 .8 2.300c2.300-1.500 5.200-1.800 8-.8-1.500 1-2 2.800-1.700 4.500-1.400-.8-3.200-.7-4.300.5-.9-1-2.300-1.400-4-1.200-1.700-.2-3.100.2-4 1.200-1.100-1.200-2.900-1.300-4.300-.5.3-1.700-.2-3.500-1.700-4.500 2.800-1 5.700-.7 8 .8l.8-2.300z"/>`,
  sponge: `<rect x="4" y="7" width="16" height="11" rx="2.500"/><circle cx="8.500" cy="11" r="1"/><circle cx="14" cy="10.500" r="1.300"/><circle cx="11.500" cy="14.500" r="1"/><circle cx="16.500" cy="14.500" r=".8"/>`,
  rock: `<path d="M4 18.500l2.500-8 4.500-4 5 2.500 3.500 5.500-1.500 4z"/><path d="M11 6.500l1 5 4.500 2.500"/>`,
  book: `<path d="M5 4.500h10.500a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z"/><path d="M5 18a2 2 0 0 1 2-2h10.500M9 8.500h5"/>`,
  bug: `<ellipse cx="12" cy="13.500" rx="4.500" ry="6"/><path d="M12 7.500v12M9.500 5.500L8 4M14.500 5.500L16 4M7.500 11H4.500M7.500 15.500h-3M16.500 11h3M16.500 15.500h3"/>`,
  burst: `<path d="M12 3l1.600 4.800 4.500-2.300-2.300 4.500L20.500 11.600l-4.700 1.600 2.300 4.500-4.500-2.300L12 20.200l-1.600-4.800-4.500 2.300 2.300-4.500L3.500 11.600l4.700-1.600L5.900 5.500l4.500 2.300z"/>`,
  wave: `<path d="M3.500 12.500c1.500 0 1.500-2 3-2s1.500 2 3 2 1.500-2 3-2 1.500 2 3 2 1.500-2 3-2 1.500 2 2.500 2"/><path d="M3.500 17c1.500 0 1.500-2 3-2s1.500 2 3 2 1.500-2 3-2 1.500 2 3 2 1.500-2 3-2 1.500 2 2.500 2"/>`
};

/** The games name their pieces with emoji (src/pro/games.ts); a menu draws those as line icons too. */
const DRAWN: Record<string, string> = { "🏰": "castle", "⚓": "ship", "🖍️": "marker", "🏔️": "mountain", "🧩": "puzzle", "✏️": "pencil", "🧽": "sponge", "📒": "book", "⚡": "bolt", "🧱": "wall" };

export type IconName = keyof typeof P;
export const hasIcon = (name: string) => Object.prototype.hasOwnProperty.call(P, name);
export const ic = (name: IconName | string, size?: number, cls = "") =>
  `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${size ? ` width="${size}" height="${size}"` : ""}>${P[name] || P[DRAWN[name]] || P.sparkle}</svg>`;

/** A marker's own seal, for a list of markers outside the note: its shape says what kind it is, its ink how well it's known. */
export const sealOf = (m: Marker) => { const s = inkState(m); return `<span class="qseal" data-ink="${s}" style="--tc:var(--t-${m.type})">${sealSVG(m.type, s)}</span>`; };
/** A note's markers as a short row of seals. */
export const sealRow = (ms: Marker[], max = 9) => ms.length ? `<span class="fsseals" role="img" aria-label="${ms.length} marker${ms.length === 1 ? "" : "s"}">${ms.slice(0, ms.length > max ? max - 1 : max).map(sealOf).join("")}${ms.length > max ? `+${ms.length - max + 1}` : ""}</span>` : "";

/** Draws an icon on a canvas, centred on (x, y), `size` pixels across, in `color`: the games' sprites. */
const paths = new Map<string, { p: Path2D; fill: boolean }[]>();
export function drawIcon(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, color: string, width = 1.9) {
  let list = paths.get(name);
  if (!list) {
    list = [];
    for (const m of (P[name] || P.sparkle).matchAll(/<(path|circle|rect|ellipse)\b([^>]*)>/g)) {
      const a: Record<string, string> = {};
      for (const x of m[2].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = x[2];
      const n = (k: string) => parseFloat(a[k] || "0"), p = new Path2D();
      if (m[1] === "path") p.addPath(new Path2D(a.d));
      else if (m[1] === "circle") p.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
      else if (m[1] === "ellipse") p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2);
      else p.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx"));
      list.push({ p, fill: a.fill === "currentColor" });
    }
    paths.set(name, list);
  }
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2); ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const { p, fill } of list) fill ? ctx.fill(p) : ctx.stroke(p);
  ctx.restore();
}
