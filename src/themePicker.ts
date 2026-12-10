import { canUse, inSeason, isDark, onTheme, PALETTES, paletteChoice, setPalette, setTheme, themeChoice, type Palette, type ThemeChoice } from "./theme";

/* Choosing a theme: a card for each app theme, drawn in its own colours (a little desk, sheet and accent), and Light /
   Dark / Match device. A tap applies it straight away, with a short fade, so you can try a few in a row. The same
   cards are in the header's Themes pop-up and in Settings → Appearance. */
const MODES: [ThemeChoice, string][] = [["system", "Match device"], ["light", "Light"], ["dark", "Dark"]];

export function themeCardsHTML() {
  const cur = paletteChoice(), side = isDark() ? "dark" : "light";
  const card = (p: Palette) => {
    const [desk, paper, acc] = p[side], locked = !canUse(p), now = inSeason(p);
    return `<button type="button" class="thcard${locked ? " locked" : ""}" data-palette-pick="${p.id}" aria-pressed="${cur === p.id}"${locked ? ` aria-label="${p.name}, comes with Pro"` : ""} style="--td:${desk};--tp:${paper};--ta:${acc}${p.art ? `;--tart:${p.art.replace(/"/g, "&quot;")}` : ""}">${locked ? `<span class="thpro" aria-hidden="true">✦ Pro</span>` : ""}<span class="thprev${p.art ? " art" : ""}" aria-hidden="true"><i></i><b></b><u></u></span><span class="thname">${p.name}${now ? `<span class="thnow">Now</span>` : ""}</span><small>${p.sub}</small></button>`;
  };
  // seasonal ones in season come first, then the rest in calendar order
  const seasonal = PALETTES.filter(p => p.pro).sort((a, b) => Number(inSeason(b)) - Number(inSeason(a)));
  return PALETTES.filter(p => !p.pro).map(card).join("")
    + `<h6 class="thsec" style="grid-column:1/-1">Seasonal <span class="thpro">✦ Pro</span></h6>`
    + seasonal.map(card).join("");
}
export const modeSegHTML = () => `<div class="seg themeseg" role="radiogroup" aria-label="Light or dark">${MODES.map(([t, l]) => `<button type="button" role="radio" data-theme-pick="${t}" aria-checked="${themeChoice() === t}">${l}</button>`).join("")}</div>`;

/** Fade the colours over instead of snapping, then apply. */
function fade(apply: () => void) {
  const root = document.documentElement;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) { root.classList.add("themefade"); setTimeout(() => root.classList.remove("themefade"), 450); }
  apply();
}
/** Clicks on theme cards (and, with `modes`, on Light / Dark) anywhere inside `root`. Re-renders through `render`. */
export function wireThemeCards(root: HTMLElement, render: () => void, modes = true) {
  root.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-palette-pick], [data-theme-pick]");
    if (!b || !root.contains(b)) return;
    if (b.dataset.palettePick) {
      const p = PALETTES.find(x => x.id === b.dataset.palettePick);
      if (p && !canUse(p)) { closeThemePicker(); dispatchEvent(new CustomEvent("lb-open-pro")); return; } // a Pro theme without Pro: show what Pro is
      fade(() => setPalette(b.dataset.palettePick!));
    }
    else if (modes && b.dataset.themePick) fade(() => setTheme(b.dataset.themePick as ThemeChoice));
    else return;
    render();
  });
}

let pop: HTMLElement | null = null, off: (() => void) | null = null;
export function closeThemePicker() {
  pop?.remove(); pop = null; off?.(); off = null;
  document.querySelector("#paletteBtn")?.setAttribute("aria-expanded", "false");
}
/** The header's Themes pop-up, under its button. */
export function toggleThemePicker(anchor: HTMLElement) {
  if (pop) { closeThemePicker(); return; }
  pop = document.createElement("div");
  pop.className = "themepop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Themes");
  const render = () => { if (pop) pop.innerHTML = `<h5>App theme</h5><div class="thgrid">${themeCardsHTML()}</div>${modeSegHTML()}<p class="pophint">Each note can have its own sheet colour too: open a note, then Page → Sheet colour.</p>`; };
  render();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.right = `${Math.max(8, innerWidth - r.right - 40)}px`;
  wireThemeCards(pop, render);
  anchor.setAttribute("aria-expanded", "true");
  const away = (e: Event) => {
    if (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" : !pop?.contains(e.target as Node) && !anchor.contains(e.target as Node)) closeThemePicker();
  };
  const offT = onTheme(render);
  setTimeout(() => { addEventListener("pointerdown", away, true); addEventListener("keydown", away); });
  off = () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", away); offT(); };
}
