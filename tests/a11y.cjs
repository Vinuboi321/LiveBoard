/* Accessibility (WCAG 2.1 A and AA, by axe-core) on home, Settings, a note, cram and review games, in every app theme, light and dark:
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
    // themes live on the header's Themes button (Settings has none)
    for (const [button, selector] of [["#paletteBtn", ".themepop"]]) {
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
// Use the actual renderer with local data, as in cram.cjs. A pale course colour
// catches controls that accidentally assume all course colours support white text.
const ts = require("typescript");
const cramCode = ts.transpileModule(fs.readFileSync("src/home/cram.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const checkCram = async (ctx, scheme, pal) => {
  const p = await ctx.newPage();
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.evaluate(code => {
    const note = { id: "n", courseId: "c", title: "Cells and energy", plain:
      "The mitochondrion supplies energy through cellular respiration. The chloroplast converts sunlight into sugars through photosynthesis." };
    const markers = [0, 0, 1, 2].map((mastery, i) => ({ id: "m" + i, noteId: note.id, mastery, due: i }));
    const mods = {
      "../ai": { aiHealth: async () => ({ ai: false }) },
      "../store": { courseName: () => "Biology", courseColor: () => "#ffe396", note: () => note,
        course: () => ({ examDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }),
        liveMarkers: () => markers, liveNotes: () => [note], state: { markers: new Map(markers.map(m => [m.id, m])) } },
      "../study": { recallable: () => true, studiedOn: () => true, gradeMarker: async () => {},
        recallText: () => ({ q: "How do cells get energy?", a: "Respiration: the process of releasing energy from sugars." }),
        keyIdeas: s => s.match(/[a-z]{5,}/gi) || [], compareAnswer: (_, a) => ({ html: a, hit: 1, total: 2 }) },
      "../util": { $: (s, root = document) => root.querySelector(s), uid: () => crypto.randomUUID(), DAY: 86400000, esc: String }
    };
    const cram = {};
    new Function("require", "exports", code)(id => mods[id], cram);
    window.startCramTest = () => cram.openCram({ courseId: "c", onClose() {} });
  }, cramCode);
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await p.setViewportSize({ width, height });
    const check = async state => {
      const label = `cram ${state} ${width} ${scheme} ${pal}`;
      await run(p, label, "#cram");
      if (await p.$eval("#crBody", el => el.scrollWidth > el.clientWidth)) {
        errs.push(label);
        console.log("FAIL horizontal overflow", label);
      }
    };
    await p.evaluate(() => window.startCramTest());
    await check("setup");
    await p.click("#crSprint");
    await check("sprint");
    await p.click("#crEnd");
    await p.click("#crQuick");
    for (const kind of ["short", "blank", "explain", "choice", "reverse"]) {
      await p.waitForSelector(".crcard." + kind);
      await check(kind);
      if (kind === "choice") {
        await p.click("[data-opt='0']");
        await check("verdict");
        await p.click("#crNext");
      } else {
        await p.fill("#crAns", "Energy");
        await p.click("#crShow");
        if (kind === "short") await check("grading");
        await p.click('[data-g="got"]');
      }
    }
    await p.click("#crEnd");
    await p.waitForSelector(".crshaky");
    await check("plan");
    await p.click("#crClose");
  }
  await p.close();
};
const checkApp = async (b, scheme, pal) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", colorScheme: scheme });
  await ctx.addInitScript(([day, pal]) => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); if (pal) { localStorage.setItem("lb-palette", pal); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); localStorage.setItem("lb-own-colour", "#E8590C"); } }, [day, pal]);
  const p = await ctx.newPage();
  await p.goto(BASE); await p.waitForSelector("#dial");
  // Keep the original page on its normal motion settings while the cram sheet runs in a separate tab.
  await Promise.all([checkCram(ctx, scheme, pal), checkWorkspace(p, scheme, pal)]);
  await ctx.close();
};
const checkWorkspace = async (p, scheme, pal) => {
  await p.waitForTimeout(3500);
  await run(p, `home ${scheme} ${pal}`);
  await p.click("#settingsBtn"); await p.waitForTimeout(800); await run(p, `settings ${scheme} ${pal}`); await p.keyboard.press("Escape"); await p.waitForTimeout(500);
  await checkThemes(p, scheme, pal);
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.emulateMedia({ reducedMotion: null });
  await p.click(".hbtn[data-act='blank']"); await p.waitForTimeout(600); const np = await p.$("[data-newpaper='blank']"); if (np) await np.click(); await p.waitForTimeout(800);
  await run(p, `note ${scheme} ${pal}`);
};
(async () => {
  const b = await chromium.launch();
  const PALS = ["", "paper", "ocean", "forest", "sunset", "graphite", "neon", "mint", "sky", "honey", "plum", "slate", "library", "stars", "cafe", "aurora", "deepsea", "dunes", "city", "rainforest", "lake", "orbit", "winter", "spring", "summer", "fall", "newyear", "lunar", "valentine", "earthday", "july4", "halloween", "thanksgiving", "own"];
  for (const [scheme, pal] of PALS.flatMap(x => [["light", x], ["dark", x]])) {
    await Promise.all([checkApp(b, scheme, pal), checkGames(b, scheme, pal)]);
  }
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\na11y: all good");
  process.exit(errs.length ? 1 : 0);
})();
