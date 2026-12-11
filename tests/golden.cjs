/* "Your colour" themes: the golden colour ratio rule, and that any colour gives readable text on both sides. Part of `npm test`. */
const Module = require("node:module");
const { buildSync } = require("esbuild");
const m = new Module("golden", module); m.paths = module.paths;
m._compile(buildSync({ entryPoints: ["src/golden.ts"], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, "golden.cjs");
const { goldenSet, goldenTheme, contrast, hsbHex } = m.exports;
const errs = [];
const ok = (c, msg) => { console.log((c ? "ok   " : "FAIL ") + msg); if (!c) errs.push(msg); };
const near = (a, b, d = 0.6) => Math.abs(a - b) <= d;

// the reel's own example: hue 175°, S 80%, B 70%
const g = goldenSet(hsbHex({ h: 175, s: 80, b: 70 }));
ok(near(g.main.h, 175, 1) && near(g.main.s, 80, 1) && near(g.main.b, 70, 1), "a colour goes in and comes back as the same hue, saturation and brightness");
ok(near(g.accent.h, 37.5, 1.2), `accent is the hue turned back by the golden angle: 175° − 137.5° = 37.5° (${g.accent.h.toFixed(1)}°)`);
ok(near(g.light.s, 80 - 61.8, 1.2) && near(g.light.h, 175, 1), `light is 61.8 points less saturated (${g.light.s.toFixed(1)}%)`);
ok(near(g.dark.b, 70 * 0.382, 1.2) && near(g.dark.s, 80, 1.2), `dark is 0.382 of the brightness (${g.dark.b.toFixed(1)}%)`);
ok(near(goldenSet("#ff0000").accent.h, 222.5, 1.5), "the angle wraps around the wheel (red's accent is 222.5°)");

// any colour someone picks has to give a usable app: ink, muted text and the accent button all read
let worst = 99, where = "";
const picks = [];
for (let h = 0; h < 360; h += 15) for (const s of [0, 25, 60, 100]) for (const b of [15, 50, 85, 100]) picks.push(hsbHex({ h, s, b }));
picks.push("#000000", "#FFFFFF", "#FFFF00", "#00FF00", "#808080");
for (const hex of picks) {
  const t = goldenTheme(hex);
  for (const side of ["light", "dark"]) {
    const v = t[side];
    for (const [fg, bg] of [["ink", "paper"], ["ink", "desk"], ["muted", "paper"], ["muted", "desk"], ["cobalt", "paper"], ["oncobalt", "cobalt"]]) {
      const c = contrast(v[fg], v[bg]);
      if (c < worst) { worst = c; where = `${hex} ${side} ${fg} on ${bg}`; }
    }
  }
}
ok(worst >= 4.5, `for ${picks.length} colours, every text pair reads on both sides (worst ${worst.toFixed(2)}:1, ${where})`);
const t = goldenTheme("#2EC4B6");
ok(Object.values(t.light).concat(Object.values(t.dark)).every(c => /^#[0-9A-F]{6}$/.test(c)), "every value is a plain hex colour (so the Flutter app can read it too)");

// every built-in and seasonal theme in styles.css, both sides: the same text pairs read
const css = require("fs").readFileSync("src/styles.css", "utf8"), bad = [];
let rules = 0;
for (const [, sel, body] of css.matchAll(/(:root\[data-palette="[a-z]+"\][^{]*)\{([^}]*--cobalt:[^}]*)\}/g)) {
  const v = Object.fromEntries([...body.matchAll(/--([a-z0-9]+):\s*(#[0-9A-Fa-f]{6})/g)].map(x => [x[1], x[2]]));
  rules++;
  for (const [fg, bg] of [["ink", "paper"], ["ink", "desk"], ["muted", "paper"], ["muted", "desk"], ["cobalt", "paper"], ["oncobalt", "cobalt"]]) {
    const c = contrast(v[fg], v[bg]);
    if (!(c >= 4.5)) bad.push(`${sel.trim().slice(0, 50)} ${fg} on ${bg} ${c.toFixed(2)}`);
  }
}
ok(rules >= 39 && bad.length === 0, `every app theme in the stylesheet (${rules} rules, light and dark) has readable text, links and buttons${bad.length ? ": " + bad.join("; ") : ""}`);

console.log(errs.length ? `\n${errs.length} FAILED` : "\ngolden: all good");
process.exit(errs.length ? 1 : 0);
