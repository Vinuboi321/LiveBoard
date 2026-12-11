/* Accessibility (WCAG 2.1 A and AA, by axe-core) on home, Settings and a note, in every app theme, light and dark:
   colour contrast, labels, alt text, roles. Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const fs = require("fs");
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const run = async (p, label) => {
  await p.addScriptTag({ content: axe });
  const r = await p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, ex: v.nodes.slice(0, 3).map(n => n.target.join(" ") + " :: " + (n.failureSummary || "").split("\n").slice(1, 2).join("").slice(0, 110)) })));
  if (r.length) { errs.push(label); console.log(`FAIL ${label}`); for (const v of r) console.log(`  - ${v.id} (${v.impact}) x${v.n}\n      ${v.ex.join("\n      ")}`); }
  else console.log(`ok   ${label}: no WCAG A/AA problems`);
};
(async () => {
  const b = await chromium.launch();
  const PALS = ["", "paper", "ocean", "forest", "sunset", "graphite", "neon", "christmas", "winter", "valentine", "spring", "summer", "fall", "halloween", "own"];
  for (const [scheme, pal] of PALS.flatMap(x => [["light", x], ["dark", x]])) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", colorScheme: scheme });
    await ctx.addInitScript(([day, pal]) => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); if (pal) { localStorage.setItem("lb-palette", pal); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); localStorage.setItem("lb-own-colour", "#E8590C"); } }, [day, pal]);
    const p = await ctx.newPage();
    await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(3500);
    await run(p, `home ${scheme} ${pal}`);
    await p.click("#settingsBtn"); await p.waitForTimeout(800); await run(p, `settings ${scheme} ${pal}`); await p.keyboard.press("Escape"); await p.waitForTimeout(500);
    await p.click(".hbtn[data-act='blank']"); await p.waitForTimeout(600); const np = await p.$("[data-newpaper='blank']"); if (np) await np.click(); await p.waitForTimeout(800);
    await run(p, `note ${scheme} ${pal}`);
    await ctx.close();
  }
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\na11y: all good");
  process.exit(errs.length ? 1 : 0);
})();
