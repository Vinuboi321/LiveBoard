/* Accessibility (WCAG 2.1 A and AA, by axe-core) on home, Settings, a note and review games, in every app theme, light and dark:
   colour contrast, labels, alt text, roles. Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const fs = require("fs");
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const run = async (p, label, scope) => {
  if (!await p.evaluate(() => !!window.axe)) await p.addScriptTag({ content: axe });
  const r = await p.evaluate(async selector => (await axe.run(selector || document, { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, ex: v.nodes.slice(0, 3).map(n => n.target.join(" ") + " :: " + (n.failureSummary || "").split("\n").slice(1, 2).join("").slice(0, 110)) })), scope);
  if (r.length) { errs.push(label); console.log(`FAIL ${label}`); for (const v of r) console.log(`  - ${v.id} (${v.impact}) x${v.n}\n      ${v.ex.join("\n      ")}`); }
  else console.log(`ok   ${label}: no WCAG A/AA problems`);
};
const checkGames = async (b, scheme, pal) => {
  // A fresh student gets the sample deck. Keep the original home and note checks on their usual plan.
  const games = await b.newPage({ serviceWorkers: "block", colorScheme: scheme, reducedMotion: "reduce" });
  await games.addInitScript(([day, pal]) => {
    localStorage.setItem("liveboard-role", "student");
    localStorage.setItem("lb-toured", "1");
    localStorage.setItem("lb-recall-auto", day);
    localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true }));
    if (pal) localStorage.setItem("lb-palette", pal);
    localStorage.setItem("lb-own-colour", "#E8590C");
  }, [day, pal]);
  await games.goto(BASE);
  // The header is visible before startup finishes wiring the Review button; with Pro on, the games are in its menu.
  await games.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function");
  await games.waitForSelector("#dial");
  await games.click("#rvBtn"); await games.click('.rvtile[data-rv="games"]');
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await games.setViewportSize({ width, height });
    for (const [id, selector] of [["picker", ".pgcards"], ["siege", ".tscard"], ["fleet", ".fhc"], ["rush", ".mrblock"], ["summit", ".suclimber"], ["pairup", ".putile"]]) {
      if (id !== "picker") await games.click(`[data-play="${id}"]`);
      await games.waitForSelector(selector);
      const label = `${id} ${width} ${scheme} ${pal}`;
      await run(games, label, "#proBody");
      if (await games.$eval("#proBody", el => el.scrollWidth > el.clientWidth)) {
        errs.push(label);
        console.log("FAIL horizontal overflow", label);
      }
      if (id !== "picker") await games.click("#gmBack");
    }
  }
  await games.close();
};
const checkThemes = async (p, scheme, pal) => {
  await p.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await p.setViewportSize({ width, height });
    for (const [button, selector] of [["#paletteBtn", ".themepop"], ["#settingsBtn", "#sPalette"]]) {
      await p.click(button);
      await p.waitForSelector(selector);
      await p.$eval(selector, el => el.scrollIntoView({ block: "nearest" }));
      const label = `themes ${selector} ${width} ${scheme} ${pal}`;
      await run(p, label, selector);
      // The pop-up is positioned relative to its header button, which moves on phones.
      if (await p.$eval(selector, el => {
        const box = el.getBoundingClientRect();
        return box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth;
      })) {
        errs.push(label);
        console.log("FAIL theme picker outside viewport or overflowing", label);
      }
      await p.keyboard.press("Escape");
      await p.waitForSelector(selector, { state: "hidden" });
    }
  }
};
const checkApp = async (b, scheme, pal) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", colorScheme: scheme });
  await ctx.addInitScript(([day, pal]) => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); if (pal) { localStorage.setItem("lb-palette", pal); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); localStorage.setItem("lb-own-colour", "#E8590C"); } }, [day, pal]);
  const p = await ctx.newPage();
  await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(3500);
  await run(p, `home ${scheme} ${pal}`);
  await p.click("#settingsBtn"); await p.waitForTimeout(800); await run(p, `settings ${scheme} ${pal}`); await p.keyboard.press("Escape"); await p.waitForTimeout(500);
  await checkThemes(p, scheme, pal);
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.emulateMedia({ reducedMotion: null });
  await p.click(".hbtn[data-act='blank']"); await p.waitForTimeout(600); const np = await p.$("[data-newpaper='blank']"); if (np) await np.click(); await p.waitForTimeout(800);
  await run(p, `note ${scheme} ${pal}`);
  await ctx.close();
};
(async () => {
  const b = await chromium.launch();
  const PALS = ["", "paper", "ocean", "forest", "sunset", "graphite", "neon", "mint", "sky", "honey", "plum", "slate", "library", "stars", "cafe", "aurora", "deepsea", "dunes", "city", "rainforest", "lake", "orbit", "christmas", "winter", "valentine", "spring", "summer", "fall", "halloween", "own"];
  for (const [scheme, pal] of PALS.flatMap(x => [["light", x], ["dark", x]])) {
    await Promise.all([checkApp(b, scheme, pal), checkGames(b, scheme, pal)]);
  }
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\na11y: all good");
  process.exit(errs.length ? 1 : 0);
})();
