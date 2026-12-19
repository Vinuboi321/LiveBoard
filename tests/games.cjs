/* The Pro review games, solo, in a real browser against the preview build (http://localhost:4173):
     the games tab lists every game with its art; each game starts in one tap, takes answers by number key, and draws
     its board (Tower Siege's canvas actually has pixels on it; Fleet Hunt's cells hold their marks); a finished round
     shows its result; and the game screens have no WCAG A/AA problems in roles, names and structure (axe), at phone and
   desktop sizes, light and dark. Colour contrast on these screens is checked in tests/a11y.cjs, with the look.
   Part of `npm test`. */
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

const open = async (b, { w = 1280, h = 800, scheme = "light", reduced = false, init = {} } = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await ctx.addInitScript(([day, init]) => {
    if (sessionStorage.getItem("lb-test-init")) return;
    sessionStorage.setItem("lb-test-init", "1");
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day);
    localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: false }));
    for (const [k, v] of Object.entries(init)) localStorage.setItem(k, v);
  }, [day, init]);
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  return p;
};
const games = async p => { await p.click("#proBtn"); await p.waitForSelector(".pgcards"); };
const back = async p => { await p.keyboard.press("Escape"); await p.waitForSelector(".pgcards"); };
const axeRun = async (p, label) => {
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ content: axe });
  const r = await p.evaluate(async () => (await axe.run(document.querySelector("#pro"), { runOnly: ["wcag2a", "wcag2aa"], rules: { "color-contrast": { enabled: false } } })).violations.map(v => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(" ")}`));
  ok(!r.length, `${label}: no WCAG A/AA problems in roles, names and structure${r.length ? "\n      " + r.join("\n      ") : ""}`);
};
(async () => {
  const b = await chromium.launch();

  /* ---------- the games tab, and each game starts in one tap ---------- */
  {
    const p = await open(b);
    await games(p);
    const cards = await p.$$eval(".pgcard[data-g]", cs => cs.map(c => ({ id: c.dataset.g, art: c.querySelector(".pgart")?.innerHTML.length || 0 })));
    ok(cards.length >= 3 && cards.every(c => c.art > 10), `the games tab shows every game with its art (${cards.map(c => c.id).join(", ")})`);

    // Tower Siege: the canvas is drawn (lane, towers), and a number key answers
    await p.click("[data-play=siege]"); await p.waitForSelector("#tsCv"); await p.waitForTimeout(600);
    const painted = await p.$eval("#tsCv", cv => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n / (d.length / 4); });
    ok(painted > 0.15, `Tower Siege draws its lane and towers on the canvas (${Math.round(painted * 100)}% painted)`);
    await p.waitForSelector(".gqc:not(:disabled)"); await p.keyboard.press("1"); await p.waitForTimeout(200);
    ok(await p.$(".gqc.right"), "Tower Siege: key 1 answers the question");
    await axeRun(p, "Tower Siege");
    await back(p);

    // Fleet Hunt: answer until a shot is armed, fire, and the cell shows its mark
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    ok(await p.$eval("#fhT", g => g.getAttribute("role") === "group"), "Fleet Hunt: the rival grid is a labelled group of buttons");
    let armed = false;
    for (let i = 0; i < 20 && !armed; i++) {
      await p.waitForSelector(".gqc:not(:disabled)", { timeout: 8000 });
      // we can't see the answer from outside, so pick each option in turn until one is right
      await p.keyboard.press(String((i % 4) + 1));
      await p.waitForTimeout(150);
      armed = !!(await p.$("#fhT.armed"));
      if (!armed) await p.waitForTimeout(2600);
    }
    ok(armed, "Fleet Hunt: a right answer arms a shot");
    if (armed) {
      await p.click("#fhT .fhc:not(:disabled)"); await p.waitForTimeout(150);
      ok(await p.$eval("#fhT", g => !!g.querySelector(".fhc.miss i, .fhc.hit, .fhc.sunk")), "Fleet Hunt: the shot shows in the rival grid");
    }
    await axeRun(p, "Fleet Hunt");
    await back(p);

    // Marker Rush: answers fall, keys move the highlighter, Space drops
    await p.click("[data-play=rush]"); await p.waitForSelector("#mrField");
    ok(await p.$eval("#mrCatch", c => c.textContent.trim().length > 0), "Marker Rush: the highlighter is drawn");
    await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft");
    ok(await p.$eval("#mrField", f => f.style.getPropertyValue("--lane") === "0"), "Marker Rush: ← moves to the first lane");
    await p.keyboard.press(" "); await p.waitForTimeout(150);
    ok(await p.$(".mrblock.right"), "Marker Rush: Space drops the answers and shows the right one");
    await axeRun(p, "Marker Rush");
    await p.close();
  }

  /* ---------- a whole round, to the result ---------- */
  {
    const p = await open(b);
    await games(p);
    await p.click("[data-play=rush]"); await p.waitForSelector("#mrField");
    for (let i = 0; i < 40 && !(await p.$(".gmend")); i++) { await p.keyboard.press(" "); await p.waitForTimeout(1700); }
    ok(await p.$(".gmend"), "Marker Rush: a round ends with its result");
    ok(await p.$eval(".gmscore", s => /\d/.test(s.textContent)), "the result shows a score");
    await axeRun(p, "the result screen");
    await p.close();
  }

  /* ---------- phone and dark ---------- */
  for (const [w, h, scheme] of [[390, 844, "light"], [390, 844, "dark"], [1280, 800, "dark"]]) {
    const p = await open(b, { w, h, scheme });
    await games(p);
    await axeRun(p, `the games tab at ${w}×${h}, ${scheme}`);
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    const fits = await p.evaluate(() => document.querySelector("#pro .gm").scrollWidth <= document.querySelector("#pro .gm").clientWidth + 1);
    ok(fits, `Fleet Hunt fits across at ${w}×${h}`);
    await axeRun(p, `Fleet Hunt at ${w}×${h}, ${scheme}`);
    await p.close();
  }

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n  ${errs.join("\n  ")}` : "\ngames: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
