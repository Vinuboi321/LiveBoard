/* "Your colour": a whole app theme from one colour, using the golden colour ratio.
     accent = the main hue turned back by the golden angle (137.5°)
     light  = the main colour with 61.8 points less saturation
     dark   = the main colour at 0.382 of its brightness
   The desk, sheet, ink and lines are worked out from those four, and every pair that carries text is nudged until it
   reads (WCAG AA, 4.5:1), so any colour someone picks still gives a usable app. Pure functions, no DOM: tests/golden.cjs. */

export type HSB = { h: number; s: number; b: number }; // h 0–360, s and b 0–100
export const GOLDEN_ANGLE = 137.5;
export const PHI_SMALL = 0.382, PHI_BIG = 61.8;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (h: number) => ((h % 360) + 360) % 360;

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return [46, 196, 182];
  const x = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
  return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
}
export const rgbToHex = ([r, g, b]: number[]) => "#" + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("").toUpperCase();

export function rgbToHsb([r, g, b]: number[]): HSB {
  const R = r / 255, G = g / 255, B = b / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
  let h = 0;
  if (d) h = mx === R ? 60 * (((G - B) / d) % 6) : mx === G ? 60 * ((B - R) / d + 2) : 60 * ((R - G) / d + 4);
  return { h: wrap(h), s: mx ? (d / mx) * 100 : 0, b: mx * 100 };
}
export function hsbToRgb({ h, s, b }: HSB): [number, number, number] {
  const S = clamp(s, 0, 100) / 100, V = clamp(b, 0, 100) / 100, c = V * S, hh = wrap(h) / 60, x = c * (1 - Math.abs((hh % 2) - 1)), m = V - c;
  const [r, g, bl] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (bl + m) * 255];
}
export const hsbHex = (c: HSB) => rgbToHex(hsbToRgb(c));

/** The four colours of the golden ratio rule, from one main colour. */
export function goldenSet(hex: string) {
  const main = rgbToHsb(hexToRgb(hex));
  return {
    main,
    accent: { ...main, h: wrap(main.h - GOLDEN_ANGLE) },
    light: { ...main, s: Math.max(0, main.s - PHI_BIG) },
    dark: { ...main, b: main.b * PHI_SMALL }
  };
}

function lum(hex: string) {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a: string, b: string) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const mix = (a: string, b: string, t: number) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
/** Darken (or lighten) a colour along its brightness until it reads against `bg`. */
function readable(c: HSB, bg: string, min = 4.5, lighten = false): HSB {
  let x = { ...c };
  for (let i = 0; i < 40 && contrast(hsbHex(x), bg) < min; i++) x = lighten ? { ...x, b: Math.min(100, x.b + 3), s: Math.max(0, x.s - 2) } : { ...x, b: Math.max(0, x.b - 3) };
  return x;
}

export type ThemeVars = Record<"desk" | "paper" | "ink" | "muted" | "line" | "cobalt" | "oncobalt" | "g4" | "g5" | "g6" | "g7", string>;

/** Light and dark sides of an app theme built from one colour. */
export function goldenTheme(hex: string): { light: ThemeVars; dark: ThemeVars; set: Record<"main" | "accent" | "light" | "dark", string> } {
  const g = goldenSet(hex), main = hsbHex(g.main), accent = hsbHex(g.accent), light = hsbHex({ ...g.light, b: Math.max(g.light.b, 90) }), dark = hsbHex(g.dark);
  // light side: a pale desk from the light colour, white sheets, ink from the dark colour
  const lDesk = mix(light, "#FFFFFF", 0.82), lPaper = "#FFFFFF";
  const lInk = hsbHex(readable({ ...g.dark, s: Math.min(g.dark.s, 45), b: Math.min(g.dark.b, 22) }, lPaper, 12));
  const lCobalt = hsbHex(readable({ ...g.main, b: Math.max(g.main.b, 30) }, lPaper));
  const L: ThemeVars = {
    desk: lDesk, paper: lPaper, ink: lInk, muted: mix(lInk, lDesk, 0.42), line: mix(light, lDesk, 0.55),
    cobalt: lCobalt, oncobalt: contrast("#FFFFFF", lCobalt) >= 4.5 ? "#FFFFFF" : lInk,
    g4: hsbHex({ ...g.main, s: Math.max(g.main.s * 0.6, 20), b: 95 }), g5: main, g6: lCobalt, g7: accent
  };
  for (const bg of [L.paper, L.desk]) if (contrast(L.muted, bg) < 4.5) L.muted = hsbHex(readable(rgbToHsb(hexToRgb(L.muted)), bg));
  // dark side: desk and sheets from the dark colour, light ink, the main colour brightened to read on the sheet
  const dDesk = hsbHex({ ...g.dark, s: Math.min(g.dark.s, 50), b: 9 }), dPaper = hsbHex({ ...g.dark, s: Math.min(g.dark.s, 45), b: 15 });
  const dInk = mix(light, "#FFFFFF", 0.8);
  const dCobalt = hsbHex(readable({ ...g.main, b: Math.max(g.main.b, 70) }, dPaper, 4.5, true));
  const D: ThemeVars = {
    desk: dDesk, paper: dPaper, ink: dInk, muted: mix(dInk, dPaper, 0.38), line: mix(dark, dPaper, 0.35),
    cobalt: dCobalt, oncobalt: dDesk,
    g4: hsbHex({ ...g.main, b: 95 }), g5: main, g6: dCobalt, g7: hsbHex({ ...g.accent, b: Math.max(g.accent.b, 75) })
  };
  for (const bg of [D.paper, D.desk]) if (contrast(D.muted, bg) < 4.5) D.muted = hsbHex(readable(rgbToHsb(hexToRgb(D.muted)), bg, 4.5, true));
  if (contrast(D.oncobalt, D.cobalt) < 4.5) D.oncobalt = "#FFFFFF";
  return { light: L, dark: D, set: { main, accent, light: hsbHex(g.light), dark } };
}
