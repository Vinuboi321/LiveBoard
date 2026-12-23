import { hasSeasonArt, seasonArt } from "./seasonArt";
import { canUse, canUseSeasonal, goldenOf, inSeason, isDark, nextHoliday, onTheme, ownColour, paletteChoice, paletteOf, PALETTES, SEASON_MONTHS, SEASONAL, setOwnColour, setPalette, setTheme, themeChoice, type Palette, type ThemeChoice } from "./theme";
import { oneMenu } from "./util";

/* Choosing a theme, from the Themes button in the header. A card for each theme, drawn in its own colours (a little desk,
   sheet and accent; a season or holiday shows its scene or pattern), in groups: Seasons, Holidays (soonest first),
   Everyday, and Your colour. At the top, Through the year follows the calendar by itself. Seasons, holidays, Through the
   year and Your colour come with Pro: without it they're marked Pro, and a tap shows what Pro is. A tap applies a theme
   straight away, with a short fade, so you can try a few in a row; Light / Dark / Match device sit at the top. */
const MODES: [ThemeChoice, string][] = [["system", "Match device"], ["light", "Light"], ["dark", "Dark"]];
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
const PRO = `<span class="thpro" aria-hidden="true">✦ Pro</span>`, STAR = `<span class="thpro star" aria-hidden="true">✦</span>`; // a row of cards says Pro once, then marks each

/** A little picture of a theme: its scene when it has one, else a desk, a sheet and its accent (and its pattern). */
function preview(id: string, side: "light" | "dark") {
  const art = hasSeasonArt(id) ? seasonArt(id, side === "dark") : "";
  return { art, style: art ? `;--tart:${art.replace(/"/g, "&quot;")}` : "", html: `<span class="thprev${art ? " art" : ""}" aria-hidden="true">${art ? "" : "<i></i><b></b><u></u>"}</span>` };
}
function card(p: Palette, picked: string, now: Set<string>, side: "light" | "dark") {
  const [desk, paper, acc] = p[side], on = now.has(p.id), locked = !canUse(p), pv = preview(p.id, side);
  const when = on ? "In season" : p.group === "season" ? SEASON_MONTHS[p.id] : p.group === "holiday" ? (() => { const d = nextHoliday(p.id); return d ? dayLabel(d) : "Jan–Feb"; })() : p.sub;
  return `<button type="button" class="thcard${p.group === "everyday" ? "" : " deco"}${on ? " now" : ""}${locked ? " locked" : ""}" data-palette-pick="${p.id}"${pv.art ? "" : ` data-deco="${p.id}"`} aria-pressed="${picked === p.id}" title="${esc(p.sub)}"${locked ? ` aria-label="${esc(p.name)}, comes with Pro"` : ""} style="--td:${desk};--tp:${paper};--ta:${acc}${pv.style}">${locked ? STAR : ""}${pv.html}<span class="thname">${esc(p.name)}</span><small>${esc(when)}</small></button>`;
}

export function themeCardsHTML() {
  const picked = paletteChoice(), side = isDark() ? "dark" : "light", n = inSeason();
  const now = new Set([n.season, n.holiday].filter((x): x is string => !!x));
  const live = paletteOf(n.holiday || n.season), [desk, paper, acc] = live[side], pv = preview(live.id, side), autoLocked = !canUseSeasonal();
  const soon = (p: Palette) => nextHoliday(p.id)?.getTime() ?? Infinity;
  const group = (g: Palette["group"], title: string) => {
    const list = PALETTES.filter(p => p.group === g);
    if (g === "holiday") list.sort((a, b) => soon(a) - soon(b));
    return `<section class="thsect" aria-label="${title}"><h6>${title}</h6>${list.every(p => !canUse(p)) ? PRO : ""}<div class="thgrid">${list.map(p => card(p, picked, now, side)).join("")}</div></section>`;
  };
  return `<button type="button" class="thcard thauto${autoLocked ? " locked" : ""}" data-palette-pick="${SEASONAL}"${pv.art ? "" : ` data-deco="${live.id}"`} aria-pressed="${picked === SEASONAL}"${autoLocked ? ` aria-label="Through the year, comes with Pro"` : ""} style="--td:${desk};--tp:${paper};--ta:${acc}${pv.style}">${autoLocked ? PRO : ""}${pv.html}<span class="thautotxt"><span class="thname">Through the year</span><small>Changes by itself with the seasons and holidays. Now: <b>${esc(live.name)}</b></small></span></button>
    ${group("season", "Seasons")}${group("holiday", "Holidays")}${group("scene", "Scenes")}${group("everyday", "Everyday")}
    <section class="thsect" aria-label="Your colour"><h6>Your colour</h6>${ownCardHTML(picked === "own")}</section>`;
}
/** "Your colour": pick one colour and see the four the golden ratio gives (main, accent, light, dark). */
function ownCardHTML(on: boolean) {
  const own = PALETTES.find(p => p.id === "own")!, locked = !canUse(own), g = goldenOf().set, hex = ownColour();
  const chip = (c: string, l: string) => `<span class="thchip" style="--c:${c}"><i></i>${l}</span>`;
  return `<div class="thown${locked ? " locked" : ""}" data-own>
    <label class="thownpick" title="Pick your colour">
      <input type="color" value="${hex.toLowerCase()}" data-own-in aria-label="Your colour"${locked ? " disabled" : ""}>
      <span class="thownwell" style="--c:${hex}" aria-hidden="true"></span>
    </label>
    <div class="thownbody">
      <button type="button" class="thownuse" data-palette-pick="own" aria-pressed="${on}">${on ? "Using your colour" : "Use your colour"}</button>
      <div class="thchips" aria-label="Worked out from it">${chip(g.main, "Main")}${chip(g.accent, "Accent")}${chip(g.light, "Light")}${chip(g.dark, "Dark")}</div>
      <small>Pick one colour. The accent, light and dark are worked out with the golden ratio.</small>
    </div>
    ${locked ? PRO : ""}
  </div>`;
}
export const modeSegHTML = () => `<div class="seg themeseg" role="radiogroup" aria-label="Light or dark">${MODES.map(([t, l]) => `<button type="button" role="radio" data-theme-pick="${t}" aria-checked="${themeChoice() === t}">${l}</button>`).join("")}</div>`;

/** Fade the colours over instead of snapping, then apply. */
function fade(apply: () => void) {
  const root = document.documentElement;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) { root.classList.add("themefade"); setTimeout(() => root.classList.remove("themefade"), 450); }
  apply();
}
/** A Pro theme without Pro: show what Pro is instead. */
function showPro() { closeThemePicker(); dispatchEvent(new CustomEvent("lb-open-pro")); }
/** Clicks on theme cards and on Light / Dark anywhere inside `root`. Re-renders through `render`. */
export function wireThemeCards(root: HTMLElement, render: () => void) {
  // Your colour: live while dragging in the colour picker, redrawn (chips and all) when it's chosen
  root.addEventListener("input", e => { const i = (e.target as HTMLElement).closest<HTMLInputElement>("[data-own-in]"); if (i) setOwnColour(i.value); });
  root.addEventListener("change", e => { if ((e.target as HTMLElement).closest("[data-own-in]")) render(); });
  root.addEventListener("click", e => {
    const ownBox = (e.target as HTMLElement).closest("[data-own].locked");
    if (ownBox && root.contains(ownBox)) { e.preventDefault(); showPro(); return; }
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-palette-pick], [data-theme-pick]");
    if (!b || !root.contains(b)) return;
    const id = b.dataset.palettePick;
    if (id) {
      const p = PALETTES.find(x => x.id === id);
      if (id === SEASONAL ? !canUseSeasonal() : p && !canUse(p)) { showPro(); return; }
      fade(() => setPalette(id));
    }
    else if (b.dataset.themePick) fade(() => setTheme(b.dataset.themePick as ThemeChoice));
    else return;
    render();
    const attr = id ? "data-palette-pick" : "data-theme-pick";
    root.querySelector<HTMLElement>(`[${attr}="${b.getAttribute(attr)}"]`)?.focus({ preventScroll: true });
  });
}

let pop: HTMLElement | null = null, btn: HTMLElement | null = null, off: (() => void) | null = null;
export function closeThemePicker(refocus = false) {
  pop?.remove(); pop = null; off?.(); off = null;
  btn?.setAttribute("aria-expanded", "false");
  if (refocus) btn?.focus();
  btn = null;
}
/** Pins the pop-up under its button, its pointer on the button's middle, kept inside the window. */
function place() {
  if (!pop || !btn) return;
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, cx = r.left + r.width / 2;
  const left = Math.round(Math.min(Math.max(8, cx - w + 34), innerWidth - w - 8));
  pop.style.top = `${Math.round(r.bottom + 10)}px`;
  pop.style.left = `${left}px`;
  pop.style.setProperty("--cx", `${Math.round(cx - left)}px`);
  pop.style.setProperty("--maxh", `${Math.max(200, Math.floor(innerHeight - r.bottom - 22))}px`);
}
/** The header's Themes pop-up, attached to its button, over everything on the desk (the dial and notes included). */
export function toggleThemePicker(anchor: HTMLElement) {
  if (pop) { closeThemePicker(); return; }
  oneMenu(closeThemePicker);
  btn = anchor;
  pop = document.createElement("div");
  pop.className = "themepop"; pop.dataset.pop = "";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Themes");
  const body = document.createElement("div");
  body.className = "thbody";
  pop.append(body);
  const render = () => {
    const top = body.scrollTop;
    body.innerHTML = `<div class="thhead"><h5>Themes</h5>${modeSegHTML()}</div>${themeCardsHTML()}<p class="pophint">Each note can have its own sheet colour too: open a note, then Page → Sheet colour.</p>`;
    body.scrollTop = top;
  };
  render();
  document.body.append(pop);
  place();
  wireThemeCards(body, render);
  anchor.setAttribute("aria-expanded", "true");
  body.querySelector<HTMLElement>('.thcard[aria-pressed="true"]')?.focus({ preventScroll: true });
  const away = (e: Event) => {
    if (e.type === "keydown") { if ((e as KeyboardEvent).key === "Escape") { e.stopPropagation(); closeThemePicker(true); } return; }
    if (!pop?.contains(e.target as Node) && !anchor.contains(e.target as Node)) closeThemePicker();
  };
  const offT = onTheme(render);
  setTimeout(() => { addEventListener("pointerdown", away, true); addEventListener("keydown", away, true); });
  addEventListener("resize", place);
  off = () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", away, true); removeEventListener("resize", place); offT(); };
}
