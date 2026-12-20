import { seasonArt } from "./seasonArt";
// Light or dark, chosen per device. "system" follows the device setting; an explicit choice sets data-theme on the root,
// which the stylesheet reads. Kept in localStorage (not synced) because a phone and a laptop often want different answers.
export type ThemeChoice = "system" | "light" | "dark";
import { goldenTheme, type ThemeVars } from "./golden";
const KEY = "lb-theme", PKEY = "lb-palette", CKEY = "lb-own-colour";

/* App themes: a palette for the whole app (its desk, paper, ink and accent colours), each with a light and a dark side.
   It's separate from light or dark, so any palette can be either. Saved per device, like light or dark. */
/* `months`: a seasonal Pro theme, shown first while in season. `scene`: a Pro theme with a drawn scene all year round.
   Both draw their art (src/seasonArt.ts) behind the desk. */
export type Palette = { id: string; name: string; sub: string; light: [string, string, string]; dark: [string, string, string]; pro?: boolean; months?: [number, number]; scene?: boolean };
export const PALETTES: Palette[] = [
  { id: "violet", name: "LiveBoard", sub: "Violet, bright and clean", light: ["#F7F7FB", "#FFFFFF", "#8338EC"], dark: ["#14112A", "#221E3F", "#A77BFF"] },
  { id: "paper", name: "Paper", sub: "Warm cream and ink, like a notebook", light: ["#F4EFE6", "#FFFDF8", "#B4532A"], dark: ["#1C1813", "#2A241D", "#E08A5A"] },
  { id: "ocean", name: "Ocean", sub: "Cool blues and teal", light: ["#EEF5F8", "#FFFFFF", "#0A7EA4"], dark: ["#0B1A26", "#12283A", "#22B8CF"] },
  { id: "forest", name: "Forest", sub: "Sage, moss and pine", light: ["#EFF3EC", "#FCFDFB", "#2F7D4F"], dark: ["#121A14", "#1C2A1F", "#4CAF7A"] },
  { id: "sunset", name: "Sunset", sub: "Peach, coral and rose", light: ["#FCF1EE", "#FFFFFF", "#C14A4F"], dark: ["#1F1219", "#2D1A24", "#FF6B70"] },
  { id: "graphite", name: "Graphite", sub: "Quiet greys, no colour in the way", light: ["#F3F3F3", "#FFFFFF", "#333333"], dark: ["#121212", "#1E1E1E", "#8A8A8A"] },
  { id: "neon", name: "Neon", sub: "Electric colours, best at night", light: ["#F5F3FF", "#FFFFFF", "#7C3AED"], dark: ["#07060F", "#12102A", "#A855F7"] },
  { id: "mint", name: "Mint", sub: "Fresh mint and soft white", light: ["#EEF6F3", "#FFFFFF", "#0B7A64"], dark: ["#0D1B18", "#152824", "#4FD1B0"] },
  { id: "sky", name: "Sky", sub: "Clear blue, like a bright morning", light: ["#EFF4FD", "#FFFFFF", "#2F62D6"], dark: ["#0C1424", "#152036", "#8CB6FF"] },
  { id: "honey", name: "Honey", sub: "Golden honey and warm cream", light: ["#FBF5E8", "#FFFDF7", "#99610A"], dark: ["#19140A", "#262012", "#F2B94A"] },
  { id: "plum", name: "Plum", sub: "Deep plum with a blush of pink", light: ["#F7F0F5", "#FFFFFF", "#8E2C74"], dark: ["#1A0F18", "#281925", "#E592C9"] },
  { id: "slate", name: "Slate", sub: "Calm blue-greys, easy on the eyes", light: ["#F0F3F6", "#FFFFFF", "#3E5C7A"], dark: ["#11161C", "#1B232C", "#9DBBD8"] },
  /* Pro themes with a drawn scene, all year round. */
  { id: "library", name: "Library", sub: "Tall shelves and a reading lamp", light: ["#F3EDE3", "#FFFCF5", "#7A4B2A"], dark: ["#17110C", "#241B14", "#D9A066"], pro: true, scene: true },
  { id: "stars", name: "Night sky", sub: "Stars and a moon over the hills", light: ["#EEF0FA", "#FFFFFF", "#3D47B8"], dark: ["#090C1F", "#131833", "#F2C94C"], pro: true, scene: true },
  { id: "cafe", name: "Café", sub: "A window seat and a warm cup", light: ["#F5EFE8", "#FFFDF9", "#9C4F2E"], dark: ["#19130F", "#261D18", "#E39B6E"], pro: true, scene: true },
  { id: "aurora", name: "Aurora", sub: "Green lights over a snowy ridge", light: ["#EEF5F3", "#FFFFFF", "#11786A"], dark: ["#08131A", "#112029", "#5FE3B5"], pro: true, scene: true },
  { id: "deepsea", name: "Deep sea", sub: "Coral, kelp and light from above", light: ["#ECF3F7", "#FFFFFF", "#0B6E8F"], dark: ["#061420", "#0D2131", "#4CC9E8"], pro: true, scene: true },
  { id: "dunes", name: "Dunes", sub: "Warm sand under a wide sky", light: ["#FAF3E8", "#FFFDF8", "#A04E1C"], dark: ["#1B140C", "#291F14", "#F0A868"], pro: true, scene: true },
  { id: "city", name: "City lights", sub: "Lit windows across the skyline", light: ["#F1F1F7", "#FFFFFF", "#4B3FC7"], dark: ["#0B0B17", "#161628", "#FFC857"], pro: true, scene: true },
  { id: "rainforest", name: "Rainforest", sub: "Ferns, vines and a misty canopy", light: ["#EDF4EC", "#FCFEFB", "#1E7A44"], dark: ["#0A1710", "#13241A", "#6CD48F"], pro: true, scene: true },
  { id: "lake", name: "Mountain lake", sub: "Still water under tall peaks", light: ["#EEF3F6", "#FFFFFF", "#2D6A8A"], dark: ["#0D161D", "#16232D", "#8CC8E8"], pro: true, scene: true },
  { id: "orbit", name: "Orbit", sub: "A space station over a blue planet", light: ["#F0F1F8", "#FFFFFF", "#3156C8"], dark: ["#070915", "#111528", "#7FA8FF"], pro: true, scene: true },
  /* List seasonal Pro themes in their active months first. */
  { id: "christmas", name: "Christmas", sub: "Tree lights and a snowy cabin", light: ["#F6F1EC", "#FFFDF9", "#C0392B"], dark: ["#10160F", "#1B231A", "#E75C51"], pro: true, months: [11, 12] },
  { id: "halloween", name: "Halloween", sub: "Pumpkins and a moonlit castle", light: ["#FBF2E8", "#FFFBF5", "#B05809"], dark: ["#120E16", "#1E1724", "#FF8C1A"], pro: true, months: [10, 10] },
  { id: "fall", name: "Fall", sub: "Amber groves and maple leaves", light: ["#F8F0E4", "#FFFCF6", "#B5541C"], dark: ["#1A130D", "#261C14", "#E0803A"], pro: true, months: [9, 11] },
  { id: "winter", name: "Winter", sub: "Frosted peaks and blue pines", light: ["#EEF3F9", "#FFFFFF", "#3672C6"], dark: ["#0D1520", "#16212F", "#7FB3E8"], pro: true, months: [12, 2] },
  { id: "valentine", name: "Valentine's", sub: "Heart balloons and love letters", light: ["#FCF0F3", "#FFFFFF", "#D6336C"], dark: ["#1C1016", "#2A1820", "#F06595"], pro: true, months: [2, 2] },
  { id: "spring", name: "Spring", sub: "Cherry blossoms in the meadow", light: ["#F4F8EE", "#FFFFFF", "#C0477A"], dark: ["#121A12", "#1C261B", "#F07AAE"], pro: true, months: [3, 5] },
  { id: "summer", name: "Summer", sub: "Coral parasol and turquoise surf", light: ["#FFF8EC", "#FFFFFF", "#0C7D88"], dark: ["#0E1A1F", "#16272E", "#34C6D3"], pro: true, months: [6, 8] }
];
/* "Your colour" (Pro): one colour in, a whole theme out by the golden colour ratio (src/golden.ts). Its colours are set
   on the root as inline variables, since they aren't known ahead of time like the others in styles.css. */
export const OWN_DEFAULT = "#2EC4B6";
export function ownColour() { try { const v = localStorage.getItem(CKEY) || ""; return /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : OWN_DEFAULT; } catch { return OWN_DEFAULT; } }
const own: Palette = { id: "own", name: "Your colour", sub: "Pick one colour; the rest follow the golden ratio", light: ["", "", ""], dark: ["", "", ""], pro: true };
function syncOwn() { const t = goldenTheme(ownColour()); own.light = [t.light.desk, t.light.paper, t.light.cobalt]; own.dark = [t.dark.desk, t.dark.paper, t.dark.cobalt]; return t; }
syncOwn();
PALETTES.push(own);
export const goldenOf = () => goldenTheme(ownColour());
export function setOwnColour(hex: string) {
  try { localStorage.setItem(CKEY, hex.toUpperCase()); } catch { /* private mode: applies until reload */ }
  syncOwn();
  setPalette("own");
}
const VARS: (keyof ThemeVars)[] = ["desk", "paper", "ink", "muted", "line", "cobalt", "oncobalt", "g4", "g5", "g6", "g7"];
export const paletteOf = (id: string) => PALETTES.find(p => p.id === id) || PALETTES[0];
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
/* Whether Pro is on. plan.ts registers it at start-up (setProCheck) so this file stays free of the Pro code; until then,
   or without Pro, a seasonal theme that was picked falls back to the default rather than staying on for free. */
let proCheck: () => boolean = () => false;
export function setProCheck(f: () => boolean) { proCheck = f; applyTheme(); }
export const canUse = (p: Palette) => !p.pro || proCheck();
/** Seasonal themes whose months include today (a range like Dec–Feb wraps the new year). */
export function inSeason(p: Palette, d = new Date()) {
  if (!p.months) return false;
  const m = d.getMonth() + 1, [a, b] = p.months;
  return a <= b ? m >= a && m <= b : m >= a || m <= b;
}
/** Themes that draw a scene behind the desk: the seasonal ones and the all-year scenes. */
export const hasArt = (p: Palette) => !!(p.months || p.scene);
export function paletteChoice(): string {
  try { const v = localStorage.getItem(PKEY) || "", p = PALETTES.find(x => x.id === v); return p && canUse(p) ? v : "violet"; } catch { return "violet"; }
}
/** What was picked, even if it's a seasonal theme that's locked right now (so it comes back when Pro does). */
export const pickedPalette = () => { try { return localStorage.getItem(PKEY) || "violet"; } catch { return "violet"; } };
export function setPalette(id: string) {
  try { if (id === "violet") localStorage.removeItem(PKEY); else localStorage.setItem(PKEY, id); } catch { /* private mode: applies until reload */ }
  applyTheme();
}
export const isDark = () => { const c = themeChoice(); return c === "dark" || (c === "system" && matchMedia("(prefers-color-scheme: dark)").matches); };

export function applyTheme() {
  const c = themeChoice(), root = document.documentElement;
  if (c === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", c);
  const p = paletteChoice();
  if (p === "violet") root.removeAttribute("data-palette"); else root.setAttribute("data-palette", p);
  if (hasArt(paletteOf(p))) {
    root.setAttribute("data-season", p);
    root.style.setProperty("--season-art", seasonArt(p, isDark()));
  } else {
    root.removeAttribute("data-season");
    root.style.removeProperty("--season-art");
  }
  const t = p === "own" ? syncOwn()[isDark() ? "dark" : "light"] : null;
  for (const k of VARS) if (t) root.style.setProperty(`--${k}`, t[k]); else root.style.removeProperty(`--${k}`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", paletteOf(p)[isDark() ? "dark" : "light"][0]);
  listeners.forEach(f => f());
}
export function setTheme(c: ThemeChoice) {
  try { if (c === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, c); } catch { /* private mode: applies until reload */ }
  if (c === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", c);
  applyTheme();
}
/** The header button: flips to the opposite of what's showing now. */
export const toggleTheme = () => setTheme(isDark() ? "light" : "dark");
export const onTheme = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };

export function initTheme() {
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (themeChoice() === "system") applyTheme(); });
  addEventListener("storage", e => { if (e.key === KEY || e.key === PKEY || e.key === CKEY) applyTheme(); }); // another tab changed it
}
