import { seasonArt } from "./seasonArt";
import { canUse, goldenOf, hasArt, inSeason, ownColour, setOwnColour, isDark, onTheme, PALETTES, paletteChoice, setPalette, setTheme, themeChoice, type Palette, type ThemeChoice } from "./theme";

/* Choosing a theme: a card for each app theme, drawn in its own colours (a little desk, sheet and accent), and Light /
   Dark / Match device. A tap applies it straight away, with a short fade, so you can try a few in a row. The same
   cards are in the header's Themes pop-up and in Settings → Appearance. */
const MODES: [ThemeChoice, string][] = [["system", "Match device"], ["light", "Light"], ["dark", "Dark"]];

export function themeCardsHTML() {
  const cur = paletteChoice(), side = isDark() ? "dark" : "light";
  const card = (p: Palette) => {
    const [desk, paper, acc] = p[side], locked = !canUse(p), now = inSeason(p);
    const art = hasArt(p) ? seasonArt(p.id, side === "dark") : "";
    return `<button type="button" class="thcard${locked ? " locked" : ""}" data-palette-pick="${p.id}" aria-pressed="${cur === p.id}"${locked ? ` aria-label="${p.name}, comes with Pro"` : ""} style="--td:${desk};--tp:${paper};--ta:${acc}${art ? `;--tart:${art.replace(/"/g, "&quot;")}` : ""}">${locked ? `<span class="thpro" aria-hidden="true">✦ Pro</span>` : ""}<span class="thprev${art ? " art" : ""}" aria-hidden="true">${art ? "" : "<i></i><b></b><u></u>"}</span><span class="thname">${p.name}${now ? `<span class="thnow">Now</span>` : ""}</span><small>${p.sub}</small></button>`;
  };
  // seasonal ones in season come first, then the rest in calendar order
  const seasonal = PALETTES.filter(p => p.months).sort((a, b) => Number(inSeason(b)) - Number(inSeason(a)));
  return `<h6 class="thsec" style="grid-column:1/-1">Everyday</h6>` + PALETTES.filter(p => !p.pro).map(card).join("")
    + `<h6 class="thsec" style="grid-column:1/-1">Scenes <span class="thpro">✦ Pro</span></h6>`
    + `<div class="season-grid">${PALETTES.filter(p => p.scene).map(card).join("")}</div>`
    + `<h6 class="thsec" style="grid-column:1/-1">Your colour <span class="thpro">✦ Pro</span></h6>` + ownCardHTML(cur === "own")
    + `<h6 class="thsec" style="grid-column:1/-1">Seasonal <span class="thpro">✦ Pro</span></h6>`
    + `<div class="season-grid">${seasonal.map(card).join("")}</div>`;
}
/** "Your colour": pick one colour and see the four the golden ratio gives (main, accent, light, dark). */
function ownCardHTML(on: boolean) {
  const own = PALETTES.find(p => p.id === "own")!, locked = !canUse(own), g = goldenOf().set, hex = ownColour();
  const chip = (c: string, l: string) => `<span class="thchip" style="--c:${c}"><i></i>${l}</span>`;
  return `<div class="thown${locked ? " locked" : ""}" style="grid-column:1/-1" data-own>
    <label class="thownpick" title="Pick your colour">
      <input type="color" value="${hex.toLowerCase()}" data-own-in aria-label="Your colour"${locked ? " disabled" : ""}>
      <span class="thownwell" style="--c:${hex}" aria-hidden="true"></span>
    </label>
    <div class="thownbody">
      <button type="button" class="thownuse" data-palette-pick="own" aria-pressed="${on}">${on ? "Using your colour" : "Use your colour"}</button>
      <div class="thchips" aria-label="Worked out from it">${chip(g.main, "Main")}${chip(g.accent, "Accent")}${chip(g.light, "Light")}${chip(g.dark, "Dark")}</div>
      <small>Pick one colour. The accent, light and dark are worked out with the golden ratio.</small>
    </div>
    ${locked ? `<span class="thpro" aria-hidden="true">✦ Pro</span>` : ""}
  </div>`;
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
  // Your colour: live while dragging in the colour picker, redrawn (chips and all) when it's chosen
  root.addEventListener("input", e => { const i = (e.target as HTMLElement).closest<HTMLInputElement>("[data-own-in]"); if (i) setOwnColour(i.value); });
  root.addEventListener("change", e => { if ((e.target as HTMLElement).closest("[data-own-in]")) render(); });
  root.addEventListener("click", e => {
    const ownBox = (e.target as HTMLElement).closest("[data-own].locked");
    if (ownBox && root.contains(ownBox)) { e.preventDefault(); closeThemePicker(); dispatchEvent(new CustomEvent("lb-open-pro")); return; }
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
    const attr = b.dataset.palettePick ? "data-palette-pick" : "data-theme-pick";
    root.querySelector<HTMLElement>(`[${attr}="${b.getAttribute(attr)}"]`)?.focus({preventScroll:true});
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
  const render = () => { if (pop) pop.innerHTML = `<h5>App theme</h5>${modeSegHTML()}<div class="thgrid">${themeCardsHTML()}</div><p class="pophint">Each note can have its own sheet colour too: open a note, then Page → Sheet colour.</p>`; };
  render();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  // under the button, but never past either edge of a narrow phone screen
  pop.style.right = `${Math.max(8, Math.min(innerWidth - r.right - 40, innerWidth - pop.offsetWidth - 8))}px`;
  wireThemeCards(pop, render);
  anchor.setAttribute("aria-expanded", "true");
  const away = (e: Event) => {
    if (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" : !pop?.contains(e.target as Node) && !anchor.contains(e.target as Node)) closeThemePicker();
  };
  const offT = onTheme(render);
  setTimeout(() => { addEventListener("pointerdown", away, true); addEventListener("keydown", away); });
  off = () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", away); offT(); };
}
