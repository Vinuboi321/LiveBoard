import { hasSeasonArt, seasonArt } from "./seasonArt";
// Light or dark, chosen per device. "system" follows the device setting; an explicit choice sets data-theme on the root,
// which the stylesheet reads. Kept in localStorage (not synced) because a phone and a laptop often want different answers.
export type ThemeChoice = "system" | "light" | "dark";
import { goldenTheme, type ThemeVars } from "./golden";
const KEY = "lb-theme", PKEY = "lb-palette", CKEY = "lb-own-colour";

/* App themes: a palette for the whole app (its desk, paper, ink and accent colours), each with a light and a dark side.
   It's separate from light or dark, so any palette can be either. Saved per device, like light or dark. */
/* Seasons and holidays come with LiveBoard Pro ("pro"). Six have a drawn scene behind the desk (src/seasonArt.ts); the
   other holidays draw a faint line pattern on it (styles.css). Holidays are ones anyone can celebrate, not religious ones. */
export type Palette = { id: string; name: string; sub: string; group: "season" | "holiday" | "scene" | "everyday" | "own"; light: [string, string, string]; dark: [string, string, string]; pro?: boolean };
export const PALETTES: Palette[] = [
  { id: "violet", name: "LiveBoard", sub: "Bright violet", group: "everyday", light: ["#F7F7FB", "#FFFFFF", "#8338EC"], dark: ["#14112A", "#221E3F", "#A77BFF"] },
  { id: "paper", name: "Paper", sub: "Cream and ink", group: "everyday", light: ["#F4EFE6", "#FFFDF8", "#B4532A"], dark: ["#1C1813", "#2A241D", "#E08A5A"] },
  { id: "ocean", name: "Ocean", sub: "Blues and teal", group: "everyday", light: ["#EEF5F8", "#FFFFFF", "#0A7EA4"], dark: ["#0B1A26", "#12283A", "#22B8CF"] },
  { id: "forest", name: "Forest", sub: "Sage and pine", group: "everyday", light: ["#EFF3EC", "#FCFDFB", "#2F7D4F"], dark: ["#121A14", "#1C2A1F", "#4CAF7A"] },
  { id: "sunset", name: "Sunset", sub: "Coral and rose", group: "everyday", light: ["#FCF1EE", "#FFFFFF", "#C14A4F"], dark: ["#1F1219", "#2D1A24", "#FF6B70"] },
  { id: "graphite", name: "Graphite", sub: "Quiet greys", group: "everyday", light: ["#F3F3F3", "#FFFFFF", "#333333"], dark: ["#121212", "#1E1E1E", "#8A8A8A"] },
  { id: "neon", name: "Neon", sub: "Electric, for night", group: "everyday", light: ["#F5F3FF", "#FFFFFF", "#7C3AED"], dark: ["#07060F", "#12102A", "#A855F7"] },
  { id: "mint", name: "Mint", sub: "Mint and white", group: "everyday", light: ["#E1F7EF", "#FBFFFD", "#00735E"], dark: ["#081F1B", "#11332C", "#63EAC3"] },
  { id: "sky", name: "Sky", sub: "Morning blue", group: "everyday", light: ["#E4F2FF", "#FDFEFF", "#165DC8"], dark: ["#091931", "#102B4C", "#80C9FF"] },
  { id: "honey", name: "Honey", sub: "Honey and cream", group: "everyday", light: ["#FFF1CB", "#FFFBF0", "#955400"], dark: ["#211707", "#35260E", "#FFCC54"] },
  { id: "plum", name: "Plum", sub: "Plum and blush", group: "everyday", light: ["#F6E8F4", "#FFFBFE", "#79205E"], dark: ["#210F24", "#371A35", "#F29AD1"] },
  { id: "slate", name: "Slate", sub: "Calm blue-greys", group: "everyday", light: ["#E6ECF1", "#F8FAFC", "#354E64"], dark: ["#101820", "#202E3A", "#B4CBDB"] },
  { id: "spring", name: "Spring", sub: "Cherry blossoms in the meadow", group: "season", light: ["#F4F8EE", "#FFFFFF", "#C0477A"], dark: ["#121A12", "#1C261B", "#F07AAE"], pro: true },
  { id: "summer", name: "Summer", sub: "Coral parasol and turquoise surf", group: "season", light: ["#FFF8EC", "#FFFFFF", "#0C7D88"], dark: ["#0E1A1F", "#16272E", "#34C6D3"], pro: true },
  { id: "fall", name: "Fall", sub: "Amber groves and maple leaves", group: "season", light: ["#F8F0E4", "#FFFCF6", "#B5541C"], dark: ["#1A130D", "#261C14", "#E0803A"], pro: true },
  { id: "winter", name: "Winter", sub: "Frosted peaks and blue pines", group: "season", light: ["#EEF3F9", "#FFFFFF", "#3672C6"], dark: ["#0D1520", "#16212F", "#7FB3E8"], pro: true },
  { id: "newyear", name: "New Year's", sub: "Midnight, gold and confetti", group: "holiday", light: ["#F6F4EE", "#FFFFFF", "#8F6A0B"], dark: ["#0B0D1A", "#161A2E", "#F2C94C"], pro: true },
  { id: "lunar", name: "Lunar New Year", sub: "Lantern red and gold", group: "holiday", light: ["#FBF0E8", "#FFFDF9", "#C0102C"], dark: ["#1A0B0B", "#2A1212", "#F5C04A"], pro: true },
  { id: "valentine", name: "Valentine's", sub: "Heart balloons and love letters", group: "holiday", light: ["#FCF0F3", "#FFFFFF", "#D6336C"], dark: ["#1C1016", "#2A1820", "#F06595"], pro: true },
  { id: "earthday", name: "Earth Day", sub: "Leaf green and ocean blue", group: "holiday", light: ["#EDF6F1", "#FFFFFF", "#1C7449"], dark: ["#0C1A14", "#13261D", "#5BD68F"], pro: true },
  { id: "july4", name: "Fourth of July", sub: "Navy, red and fireworks", group: "holiday", light: ["#F1F4FA", "#FFFFFF", "#1F3A93"], dark: ["#0A1024", "#131B38", "#FF5A6E"], pro: true },
  { id: "halloween", name: "Halloween", sub: "Pumpkins and a moonlit castle", group: "holiday", light: ["#FBF2E8", "#FFFBF5", "#B05809"], dark: ["#120E16", "#1E1724", "#FF8C1A"], pro: true },
  { id: "thanksgiving", name: "Thanks­giving", sub: "Harvest gold and cranberry", group: "holiday", light: ["#F7F0E4", "#FFFDF8", "#962C3C"], dark: ["#18120F", "#261C17", "#E7B75A"], pro: true },
  { id: "library", name: "Library", sub: "Tall shelves and a reading lamp", group: "scene", light: ["#F2EAD9", "#FFFBF0", "#18604F"], dark: ["#171714", "#272520", "#8DD9B5"], pro: true },
  { id: "stars", name: "Night sky", sub: "Stars and a moon over the hills", group: "scene", light: ["#EBEDFF", "#FCFBFF", "#4540AF"], dark: ["#090D25", "#171D41", "#FFDD87"], pro: true },
  { id: "cafe", name: "Café", sub: "A window seat and a warm cup", group: "scene", light: ["#FCEBE1", "#FFFAF6", "#A03D29"], dark: ["#221419", "#352024", "#FFA27B"], pro: true },
  { id: "aurora", name: "Aurora", sub: "Green lights over a snowy ridge", group: "scene", light: ["#E2F5F3", "#FAFFFE", "#006958"], dark: ["#091626", "#112C37", "#70F6C2"], pro: true },
  { id: "deepsea", name: "Deep sea", sub: "Coral, kelp and light from above", group: "scene", light: ["#DFF2FA", "#F6FCFF", "#005C83"], dark: ["#031524", "#092D43", "#46E1F5"], pro: true },
  { id: "dunes", name: "Dunes", sub: "Warm sand under a wide sky", group: "scene", light: ["#FFEDD5", "#FFF9EE", "#9B401B"], dark: ["#24141A", "#3B2421", "#FFB867"], pro: true },
  { id: "city", name: "City lights", sub: "Lit windows across the skyline", group: "scene", light: ["#F1EAFF", "#FEFBFF", "#6435B8"], dark: ["#100F25", "#232041", "#FFAB83"], pro: true },
  { id: "rainforest", name: "Rainforest", sub: "Ferns, vines and a misty canopy", group: "scene", light: ["#E7F3DC", "#FBFEF6", "#22652D"], dark: ["#081D17", "#143127", "#A1E773"], pro: true },
  { id: "lake", name: "Mountain lake", sub: "Still water under tall peaks", group: "scene", light: ["#E6F1F4", "#FAFEFF", "#215F72"], dark: ["#0E202E", "#1B3443", "#92D8DB"], pro: true },
  { id: "orbit", name: "Orbit", sub: "A space station over a blue planet", group: "scene", light: ["#EAEFFF", "#FAFCFF", "#294ACB"], dark: ["#080B21", "#161D41", "#9FA9FF"], pro: true }
];
/* "Your colour" (Pro): one colour in, a whole theme out by the golden colour ratio (src/golden.ts). Its colours are set
   on the root as inline variables, since they aren't known ahead of time like the others in styles.css. */
export const OWN_DEFAULT = "#2EC4B6";
export function ownColour() { try { const v = localStorage.getItem(CKEY) || ""; return /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : OWN_DEFAULT; } catch { return OWN_DEFAULT; } }
const own: Palette = { id: "own", name: "Your colour", sub: "Pick one colour; the rest follow the golden ratio", group: "own", light: ["", "", ""], dark: ["", "", ""], pro: true };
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

/* "Through the year": the theme follows the calendar, a holiday's theme in the days around it and the season's otherwise.
   Seasons are by month, as in the northern hemisphere: Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov fall. */
export const SEASONAL = "seasonal";
const SEASON_OF = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"];
export const SEASON_MONTHS: Record<string, string> = { spring: "Mar–May", summer: "Jun–Aug", fall: "Sep–Nov", winter: "Dec–Feb" };
/** Lunar New Year moves with the moon: its day for each year, as [month (0-based), day]. */
const LUNAR: Record<number, [number, number]> = { 2025: [0, 29], 2026: [1, 17], 2027: [1, 6], 2028: [0, 26], 2029: [1, 13], 2030: [1, 3], 2031: [0, 23], 2032: [1, 11], 2033: [0, 31], 2034: [1, 19], 2035: [1, 8] };
/** Each holiday's day in year y, and how many days before and after it its theme is in season. */
function holidaysOf(y: number): { id: string; day: Date; before: number; after: number }[] {
  const tg = new Date(y, 10, 1), tgDay = 1 + (4 - tg.getDay() + 7) % 7 + 21; // the fourth Thursday of November
  const out = [
    { id: "newyear", day: new Date(y, 0, 1), before: 6, after: 5 },
    { id: "valentine", day: new Date(y, 1, 14), before: 13, after: 0 },
    { id: "earthday", day: new Date(y, 3, 22), before: 7, after: 0 },
    { id: "july4", day: new Date(y, 6, 4), before: 7, after: 0 },
    { id: "halloween", day: new Date(y, 9, 31), before: 30, after: 0 },
    { id: "thanksgiving", day: new Date(y, 10, tgDay), before: tgDay - 1, after: 3 }
  ];
  const l = LUNAR[y];
  if (l) out.push({ id: "lunar", day: new Date(y, l[0], l[1]), before: 7, after: 14 });
  return out;
}
const DAY_MS = 864e5;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** What's in season on a day: always a season, and a holiday when one is near. */
export function inSeason(now = new Date()): { season: string; holiday: string | null } {
  const t = midnight(now);
  let holiday: string | null = null, near = Infinity;
  for (const y of [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]) for (const h of holidaysOf(y)) {
    const d = midnight(h.day), gap = Math.abs(t - d);
    if (t >= d - h.before * DAY_MS && t <= d + h.after * DAY_MS && gap < near) { holiday = h.id; near = gap; }
  }
  return { season: SEASON_OF[now.getMonth()], holiday };
}
/** The next time a holiday comes round (today counts), or null when its date isn't known that far ahead. */
export function nextHoliday(id: string, now = new Date()): Date | null {
  const t = midnight(now);
  for (const y of [now.getFullYear(), now.getFullYear() + 1]) {
    const h = holidaysOf(y).find(x => x.id === id);
    if (h && midnight(h.day) + h.after * DAY_MS >= t) return h.day;
  }
  return null;
}
/** The theme showing now: the picked one, or for Through the year, the holiday or season in season today. */
export function activePalette(): string {
  const c = paletteChoice();
  if (c !== SEASONAL) return c;
  const n = inSeason();
  return n.holiday || n.season;
}
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
/* Whether Pro is on. plan.ts registers it at start-up (setProCheck) so this file stays free of the Pro code; until then,
   or without Pro, a seasonal theme (or Through the year) that was picked falls back to the default rather than staying on for free. */
let proCheck: () => boolean = () => false;
export function setProCheck(f: () => boolean) { proCheck = f; applyTheme(); }
export const canUse = (p: Palette) => !p.pro || proCheck();
/** Through the year is made of the seasonal themes, so it comes with Pro too. */
export const canUseSeasonal = () => proCheck();
export function paletteChoice(): string {
  try {
    const v = localStorage.getItem(PKEY) || "";
    if (v === SEASONAL) return canUseSeasonal() ? v : "violet";
    const p = PALETTES.find(x => x.id === v);
    return p && canUse(p) ? v : "violet";
  } catch { return "violet"; }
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
  const p = activePalette();
  if (p === "violet") root.removeAttribute("data-palette"); else root.setAttribute("data-palette", p);
  if (hasSeasonArt(p)) {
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
  // Through the year moves on by itself: check again when LiveBoard comes back to the front, and every hour while it's open.
  const roll = () => { if (paletteChoice() === SEASONAL && (document.documentElement.getAttribute("data-palette") || "violet") !== activePalette()) applyTheme(); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) roll(); });
  setInterval(roll, 36e5);
}
