import type { MarkerType } from "./types";
import { sealSVG, type InkState } from "./editor/markerInk";

/* Little pieces of the learning map's ink garden (src/home/map.ts), for the people screens: a plant for a person on the
   crew's leaderboard, and a hillside for a page with nothing on it yet. Drawn once, decoration only; the look is at the
   end of people.css. */

const f = (v: number) => v.toFixed(1);
const LEAF = "M0 0C1.5-7 8-10.5 15-9.5 15-2.5 9 2.5 0 0Z";

/** A stem `h` pixels tall with a leaf for each finished page, from the foot up. Leaves past the twelfth don't fit. */
export function stemSVG(h: number, leaves: number, bend = 6) {
  const n = Math.min(12, leaves), w = 44, mid = w / 2;
  const at = (t: number) => mid + bend * 4 * t * (1 - t);
  let s = "";
  for (let i = 0; i < n; i++) {
    const t = (i + 0.7) / (Math.max(n, 3) + 0.6), side = i % 2 ? 1 : -1;
    s += `<path class="ga-leaf" style="--i:${i}" d="${LEAF}" transform="translate(${f(at(t))} ${f(h - h * t)}) scale(${side} 1)"/>`;
  }
  return `<svg class="ga-stem" width="${w}" height="${f(h)}" viewBox="0 0 ${w} ${f(h)}" aria-hidden="true" focusable="false"><path class="ga-stalk" d="M${mid} ${f(h)}Q${f(mid + bend * 2)} ${f(h / 2)} ${mid} 0"/>${s}</svg>`;
}

type Seed = { x: number; h: number; c: string; seals: [MarkerType, InkState][] };
const BED: Seed[] = [
  { x: 74, h: 62, c: "var(--g4)", seals: [["question", "0"], ["note", "1"], ["explain", "2"]] },
  { x: 176, h: 92, c: "var(--g6)", seals: [["explain", "0"], ["math", "1"], ["link", "1"], ["note", "2"]] },
  { x: 286, h: 48, c: "var(--g2)", seals: [["visual", "1"], ["reminder", "2"]] }
];
const TYPED = (t: MarkerType) => `var(--t-${t})`;
/** Three hills, a sun and a few plants: what a class or a crew grows into. The outer hills run on past the drawing, so a
    wide page gets more hill at the same size; whatever holds it clips the rest. */
export function hillsideSVG() {
  const plant = (p: Seed) => {
    const foot = 158, step = p.h / Math.max(1, p.seals.length - 1);
    return `<g><path class="ga-stalk" style="--c:${p.c}" d="M${p.x} ${foot}V${foot - p.h}"/>${p.seals.map(([t, s], i) => {
      const side = i === 0 ? 0 : i % 2 ? 1 : -1, x = p.x + side * 17, y = foot - p.h + i * step * 0.8;
      return `${side ? `<path class="ga-stalk thin" style="--c:${p.c}" d="M${p.x} ${f(y + 9)}Q${p.x + side * 8} ${f(y + 9)} ${x} ${f(y)}"/>` : ""}<g class="wsseal inked" data-mastery="${s}" style="--tc:${s === "2" ? p.c : TYPED(t)}" transform="translate(${f(x - 11)} ${f(y - 11)}) scale(.92)">${sealSVG(t, s).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g>`;
    }).join("")}</g>`;
  };
  return `<svg class="hillside" viewBox="0 0 360 200" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false"><circle class="ga-sun" cx="176" cy="92" r="66"/>
    <path class="ga-hill" style="--c:var(--g4)" d="M-420 200V170Q-160 96 170 164V200Z"/><path class="ga-hill" style="--c:var(--g2)" d="M220 168Q420 110 780 172V200H220Z"/><path class="ga-hill" style="--c:var(--g6)" d="M92 200Q120 152 182 152T282 200Z"/>${BED.map(plant).join("")}</svg>`;
}
