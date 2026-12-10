// Light or dark, chosen per device. "system" follows the device setting; an explicit choice sets data-theme on the root,
// which the stylesheet reads. Kept in localStorage (not synced) because a phone and a laptop often want different answers.
export type ThemeChoice = "system" | "light" | "dark";
const KEY = "lb-theme", PKEY = "lb-palette";

/* App themes: a palette for the whole app (its desk, paper, ink and accent colours), each with a light and a dark side.
   It's separate from light or dark, so any palette can be either. Saved per device, like light or dark. */
export const PALETTES: { id: string; name: string; sub: string; light: [string, string, string]; dark: [string, string, string] }[] = [
  { id: "violet", name: "LiveBoard", sub: "Violet, bright and clean", light: ["#F7F7FB", "#FFFFFF", "#8338EC"], dark: ["#14112A", "#221E3F", "#A77BFF"] },
  { id: "paper", name: "Paper", sub: "Warm cream and ink, like a notebook", light: ["#F4EFE6", "#FFFDF8", "#B4532A"], dark: ["#1C1813", "#2A241D", "#E08A5A"] },
  { id: "ocean", name: "Ocean", sub: "Cool blues and teal", light: ["#EEF5F8", "#FFFFFF", "#0A7EA4"], dark: ["#0B1A26", "#12283A", "#22B8CF"] },
  { id: "forest", name: "Forest", sub: "Sage, moss and pine", light: ["#EFF3EC", "#FCFDFB", "#2F7D4F"], dark: ["#121A14", "#1C2A1F", "#4CAF7A"] },
  { id: "sunset", name: "Sunset", sub: "Peach, coral and rose", light: ["#FCF1EE", "#FFFFFF", "#E0565B"], dark: ["#1F1219", "#2D1A24", "#FF6B70"] },
  { id: "graphite", name: "Graphite", sub: "Quiet greys, no colour in the way", light: ["#F3F3F3", "#FFFFFF", "#333333"], dark: ["#121212", "#1E1E1E", "#8A8A8A"] },
  { id: "neon", name: "Neon", sub: "Electric colours, best at night", light: ["#F5F3FF", "#FFFFFF", "#7C3AED"], dark: ["#07060F", "#12102A", "#A855F7"] }
];
export const paletteOf = (id: string) => PALETTES.find(p => p.id === id) || PALETTES[0];
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
export function paletteChoice(): string {
  try { const v = localStorage.getItem(PKEY) || ""; return PALETTES.some(p => p.id === v) ? v : "violet"; } catch { return "violet"; }
}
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
  addEventListener("storage", e => { if (e.key === KEY || e.key === PKEY) applyTheme(); }); // another tab changed it
}
