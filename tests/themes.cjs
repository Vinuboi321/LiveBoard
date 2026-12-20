/* App themes (src/theme.ts): every palette, light and dark, has readable text, links and buttons; the picker swatches
   match the stylesheet; the seasons, holidays and scenes are Pro, and the ones with a drawn scene have their art; Through
   the year only ever picks a season or a holiday. Part of `npm test`. No browser needed. */
const Module = require("node:module");
const { buildSync } = require("esbuild");
const load = (file, stubs = "") => {
  const m = new Module(file, module); m.paths = module.paths;
  m._compile(stubs + buildSync({ entryPoints: [file], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, file + ".cjs");
  return m.exports;
};
// theme.ts touches localStorage and the page only when a theme is applied; a bare stub is enough to read the list
const { PALETTES, inSeason } = load("src/theme.ts", "globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};globalThis.matchMedia=()=>({matches:false,addEventListener(){}});globalThis.addEventListener=()=>{};\n");
const { contrast } = load("src/golden.ts");
const { seasonArt, hasSeasonArt } = load("src/seasonArt.ts");
const errs = [];
const ok = (c, msg) => { console.log((c ? "ok   " : "FAIL ") + msg); if (!c) errs.push(msg); };

const css = require("fs").readFileSync("src/styles.css", "utf8");
const vars = body => Object.fromEntries([...body.matchAll(/--([a-z0-9]+):\s*(#[0-9A-Fa-f]{3,6})\b/g)].map(x => [x[1], x[2].length === 4 ? "#" + [...x[2].slice(1)].map(c => c + c).join("") : x[2]]));
const rule = sel => { const i = css.indexOf(sel + " {"); return i < 0 ? null : vars(css.slice(i, css.indexOf("}", i))); };
const esc = s => s.replace(/[[\]()"=:.*+?^$|{}\\]/g, "\\$&");
const mediaRule = sel => { const m = new RegExp(`@media \\(prefers-color-scheme: dark\\) \\{\\s*${esc(sel)}\\s*\\{([^}]*)\\}`).exec(css); return m ? vars(m[1]) : null; };
// LiveBoard (violet) is the stylesheet's own :root; the dark side fills in what it changes
const base = rule(":root"), baseDark = { ...base, ...rule(':root[data-theme="dark"]') };
const sides = p => p.id === "violet"
  ? { light: base, dark: baseDark, media: { ...base, ...mediaRule(':root:not([data-theme="light"])') } }
  : { light: rule(`:root[data-palette="${p.id}"]`), dark: rule(`:root[data-palette="${p.id}"][data-theme="dark"]`), media: mediaRule(`:root[data-palette="${p.id}"]:not([data-theme="light"])`) };
const PAIRS = [["ink", "paper"], ["ink", "desk"], ["muted", "paper"], ["muted", "desk"], ["cobalt", "paper"], ["oncobalt", "cobalt"]];

const list = PALETTES.filter(p => p.id !== "own"); // Your colour is worked out at run time; tests/golden.cjs checks it for any colour
ok(new Set(PALETTES.map(p => p.id)).size === PALETTES.length, "every theme has its own id");
const inGroup = g => list.filter(p => p.group === g);
const free = list.filter(p => !p.pro), scenes = inGroup("scene"), seasons = inGroup("season"), holidays = inGroup("holiday");
ok(free.length === 12 && free.every(p => p.group === "everyday"), `twelve everyday themes come free (${free.map(p => p.name).join(", ")})`);
ok(["mint", "sky", "honey", "plum", "slate"].every(id => free.some(p => p.id === id)), "the five new everyday themes are free");
ok(scenes.length === 10 && scenes.every(p => p.pro && hasSeasonArt(p.id)), `ten Pro themes with a drawn scene, all year round (${scenes.map(p => p.name).join(", ")})`);
ok(seasons.length === 4 && holidays.length === 7 && [...seasons, ...holidays].every(p => p.pro), `the four seasons and seven holidays are Pro (${[...seasons, ...holidays].map(p => p.name).join(", ")})`);
ok(list.filter(p => p.pro).length + 1 === 22, "with Your colour, twenty-two themes come with Pro");
ok(!PALETTES.some(p => p.id === "christmas"), "the holidays are ones anyone can celebrate: no religious ones");
// every day of a year: Through the year shows a season, or a holiday near its day, never a scene or an everyday theme
const picks = new Set();
for (let d = 0; d < 366; d++) { const n = inSeason(new Date(2026, 0, 1 + d)); picks.add(n.season); if (n.holiday) picks.add(n.holiday); }
ok([...picks].every(id => seasons.some(p => p.id === id) || holidays.some(p => p.id === id)) && seasons.every(p => picks.has(p.id)) && holidays.every(p => picks.has(p.id)),
  `through a year, Through the year picks every season and holiday and nothing else (${[...picks].join(", ")})`);
ok(list.every(p => p.name.trim() && p.sub.trim() && !/[A-Z]{3,}|!$/.test(p.sub)), "each theme has a plain name and a short line about it");

let pairs = 0;
for (const p of list) {
  const s = sides(p);
  if (!s.light || !s.dark || !s.media) { ok(false, `${p.name} has light, dark and match-device rules in styles.css`); continue; }
  ok(JSON.stringify(s.dark) === JSON.stringify(s.media), `${p.name}: dark looks the same picked by hand or by the device`);
  for (const side of ["light", "dark"]) {
    const v = s[side], bad = [];
    for (const [fg, bg] of PAIRS) { pairs++; const c = v[fg] && v[bg] ? contrast(v[fg], v[bg]) : 0; if (!(c >= 4.5)) bad.push(`${fg} on ${bg} ${c.toFixed(2)}:1`); }
    ok(bad.length === 0, `${p.name} ${side}: text, muted text, links and buttons all reach 4.5:1${bad.length ? " (" + bad.join(", ") + ")" : ""}`);
    // the card in the picker is drawn from theme.ts; it should look like what you get
    const [desk, paper] = p[side];
    if (p.id !== "violet") ok(desk.toUpperCase() === v.desk.toUpperCase() && paper.toUpperCase() === v.paper.toUpperCase(), `${p.name} ${side}: the picker card shows the real desk and sheet colours`);
  }
}
ok(pairs === list.length * 2 * PAIRS.length, `checked ${pairs} colour pairs across ${list.length} themes`);

ok(list.filter(p => hasSeasonArt(p.id)).length === 16, "sixteen themes draw a scene: the four seasons, Halloween, Valentine's and the ten scenes");
for (const p of list.filter(p => hasSeasonArt(p.id))) {
  const day = seasonArt(p.id, false), night = seasonArt(p.id, true);
  ok(day.includes("image/svg+xml") && night.includes("image/svg+xml") && day !== night, `${p.name} has its own day and night scene`);
}

console.log(errs.length ? `\n${errs.length} FAILED` : "\nthemes: all good");
process.exit(errs.length ? 1 : 0);
