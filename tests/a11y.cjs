/* Accessibility (WCAG 2.1 A and AA, by axe-core) on home, Settings, a note, Review, exam dates, cram and review games, in every app theme, light and dark:
   colour contrast, labels, alt text, roles. Then every study sheet, Crew, Classes and the marker card, with the words over their scenery measured too. Part of `npm test`. */
const { chromium } = require("./helpers/all.cjs");
const lineTop = require("./helpers/top.cjs");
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
const [cramCode, questionCode] = ["src/home/cram.ts", "src/questions.ts"].map(f => ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText);
const checkCram = async (ctx, scheme, pal) => {
  const p = lineTop(await ctx.newPage());
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.evaluate(([code, questions]) => {
    const note = { id: "n", courseId: "c", title: "Cells and energy", plain:
      "The mitochondrion supplies energy through cellular respiration. The chloroplast converts sunlight into sugars through photosynthesis." };
    const markers = [0, 0, 1, 2].map((mastery, i) => ({ id: "m" + i, noteId: note.id, mastery, due: i }));
    const Q = {};
    new Function("exports", questions)(Q);
    const mods = {
      "../questions": Q,
      "../ai": { aiHealth: async () => ({ ai: false }) },
      "../store": { courseName: () => "Biology", courseColor: () => "#ffe396", note: () => note,
        course: () => ({ examDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }),
        liveMarkers: () => markers, liveNotes: () => [note], state: { markers: new Map(markers.map(m => [m.id, m])) } },
      "../study": { recallable: () => true, studiedOn: () => true, gradeMarker: async () => {},
        recallText: () => ({ q: "How do cells get energy?", a: "Respiration: the process of releasing energy from sugars." }),
        keyIdeas: s => s.match(/[a-z]{5,}/gi) || [], compareAnswer: (_, a) => ({ html: a, hit: 1, total: 2 }), sourceHTML: () => "" },
      "../util": { $: (s, root = document) => root.querySelector(s), uid: () => crypto.randomUUID(), DAY: 86400000, esc: String }
    };
    const cram = {};
    new Function("require", "exports", code)(id => mods[id], cram);
    window.startCramTest = () => cram.openCram({ courseId: "c", onClose() {} });
  }, [cramCode, questionCode]);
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
const studentContext = async (b, scheme, pal) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", colorScheme: scheme });
  await ctx.addInitScript(([day, pal]) => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); if (pal) { localStorage.setItem("lb-palette", pal); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); localStorage.setItem("lb-own-colour", "#E8590C"); } }, [day, pal]);
  return ctx;
};
// Keep calendar changes in their own context so the home and note checks stay on fresh data.
const checkReview = async (b, scheme, pal) => {
  const ctx = await studentContext(b, scheme, pal);
  const p = lineTop(await ctx.newPage());
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function");
  const check = async (state, selector) => {
    const label = `review ${state} ${p.viewportSize().width} ${scheme} ${pal}`;
    await run(p, label, selector);
    if (await p.$eval(selector, el => {
      const box = el.getBoundingClientRect();
      return box.left < 0 || box.right > innerWidth || box.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth;
    })) {
      errs.push(label);
      console.log("FAIL review outside viewport or overflowing", label);
    }
  };
  if (!pal) {
    for (const width of [390, 420, 421, 480, 768, 820, 1280]) {
      await p.setViewportSize({ width, height: 844 });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); // the top line refits on the resize event, which comes with the next frame
      const fits = await p.evaluate(() => document.querySelector("#settingsBtn").getBoundingClientRect().right <= innerWidth
        && !!document.querySelector("#rvBtn").offsetWidth && !!document.querySelector("#proBtn").offsetWidth === (innerWidth > 420));
      if (!fits) { errs.push(`Review header ${width} ${scheme}`); console.log(`FAIL the header fits, with Review, ${width} ${scheme}`); }
    }
  }
  const date = offset => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  };
  const sizes = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
  for (const size of sizes) {
    await p.setViewportSize(size);
    await p.click("#rvBtn");
    await check("empty", ".rvpop");
    await p.click('[data-rv="paste"]');
    await check("paste", ".exsheet");
    await p.fill("#exIn", `Calculus quiz, ${date(4)}\nBiology final, ${date(12)}\nOld exam, ${date(-5)}\nField trip, week 3 sometime`);
    await p.waitForSelector(".exrow.past");
    await check("dates", ".exsheet");
    if (size.width === 1280) await p.click(".exclose");
    else await p.click("#exSave");
    await p.waitForSelector(".exsheet", { state: "detached" });
  }
  for (const size of sizes) {
    await p.setViewportSize(size);
    await p.click("#rvBtn");
    await p.waitForSelector(".rvlater");
    await check("countdown", ".rvpop");
    await p.click(".rvstart");
    await p.waitForSelector(".rvbooks");
    await check("courses", ".rvpop");
    await p.keyboard.press("Escape");
  }
  await ctx.close();
};
const checkApp = async (b, scheme, pal) => {
  const ctx = await studentContext(b, scheme, pal);
  const p = lineTop(await ctx.newPage());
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
  await p.click(".hbtn[data-act='blank']"); await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(800);
  await run(p, `note ${scheme} ${pal}`);
};
/* Every study sheet, in every theme, light and dark, wide and on a phone. Each sheet is opened once and the theme is
   changed under it, the way it is when a student picks one. axe can't judge words over a gradient, and the sheets' skies,
   suns and hills are gradients, so those words are measured here against every colour in the scenery behind them. */
const { open: openSeeded, SHEETS } = require("./helpers/sheets.cjs");
/** Words under AA, worst case: over a gradient, against every solid colour in it. */
const unreadable = (p, sel) => p.evaluate(sel => {
  const x = (window.__c ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })), seen = {};
  const rgb = c => seen[c] ??= (() => { x.clearRect(0, 0, 1, 1); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; })();
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const [r, g, b] = c.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const colours = s => (s.match(/(?:rgba?|color|oklab|oklch|lab|lch|hsla?)\([^()]*\)/g) || []).map(rgb).filter(c => c[3] > .98);
  const bad = {}, root = document.querySelector(sel); if (!root) return ["missing " + sel];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const words = walk.currentNode.data.trim(), e = walk.currentNode.parentElement; if (!words) continue;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest(":disabled, svg, option, .pgart, [aria-hidden=true]")) continue;
    const dial = e.closest(".fcdialwrap"), films = []; let backs = null, dim = 1;
    if (dial) backs = [...dial.querySelectorAll("svg :is(circle, path, ellipse)")].filter(s => !s.closest("clipPath, defs")).map(s => getComputedStyle(s).fill).filter(f => f !== "none").map(rgb);
    for (let n = e; n; n = n.parentElement) {
      const b = getComputedStyle(n), c = rgb(b.backgroundColor); dim *= +b.opacity;
      if (backs) continue;
      if (b.backgroundImage !== "none") backs = /(linear|radial)-gradient/.test(b.backgroundImage) ? colours(b.backgroundImage) : [];
      else if (c[3] > .98) backs = [c]; else if (c[3]) films.push(c);
    }
    const cs = getComputedStyle(e), px = parseFloat(cs.fontSize), need = px >= 24 || px >= 18.66 && +cs.fontWeight >= 700 ? 3 : 4.5, ink = rgb(cs.color);
    for (const back of backs || []) {
      const under = films.reduceRight((b, f) => over(f, b), back), l = lum(under.slice(0, 3)), f = lum(over([ink[0], ink[1], ink[2], ink[3] * dim], under).slice(0, 3));
      const r = (Math.max(l, f) + .05) / (Math.min(l, f) + .05), k = `${e.tagName.toLowerCase()}.${e.className} "${words.slice(0, 24)}"`;
      if (r < need - .03 && !(bad[k] <= r)) bad[k] = r;
    }
  }
  return Object.entries(bad).map(([k, r]) => `${k} ${r.toFixed(2)}`);
}, sel);
/** Crew, Classes and the marker card have no scenery, and lay some words over a neighbour's colour: axe looks at what's painted. */
const NO_SCENERY = /^(Crew|Classes|Marker card)$/;
const axeContrast = (p, sel) => p.evaluate(async s => (await axe.run(s, { runOnly: ["color-contrast"], resultTypes: ["violations"] })).violations.flatMap(v => v.nodes.map(n => `${n.target.join(" ")} ${n.any[0]?.data?.contrastRatio ?? ""}`)), sel);
const checkSheets = async (b, pals) => {
  const only = new RegExp(process.argv[3] || ".");
  const jobs = Object.entries(SHEETS).filter(([name]) => only.test(name)).flatMap(([name, s]) => [[1280, 800, false], [390, 844, true]].map(size => [name, ...s.slice(0, 2), s[2], size]));
  await Promise.all(Array.from({ length: 5 }, async () => {
    let job;
    while ((job = jobs.shift())) {
      const [name, sel, go, opts, [w, h, touch]] = job, at = `${name} ${w}`, bad = new Set();
      const { ctx, p } = await openSeeded(b, w, h, { touch, pro: true, errs, ...opts });
      try {
        await p.evaluate(() => localStorage.setItem("lb-own-colour", "#E8590C"));
        await go(p); await p.waitForTimeout(300); await run(p, at, sel);
        for (const pal of pals) for (const dark of [false, true]) {
          await p.emulateMedia({ colorScheme: dark ? "dark" : "light", reducedMotion: "reduce" });
          await p.evaluate(v => { localStorage.setItem("lb-palette", v); dispatchEvent(new StorageEvent("storage", { key: "lb-palette" })); document.getAnimations().forEach(a => { try { a.finish(); } catch { /* endless */ } }); }, pal || "violet");
          const found = await (NO_SCENERY.test(name) ? axeContrast : unreadable)(p, sel);
          for (const f of found) bad.add(`${pal || "violet"} ${dark ? "dark" : "light"}: ${f}`);
        }
        console.log(`${bad.size ? "FAIL" : "ok  "} ${at}: words are readable in every theme${[...bad].slice(0, 12).map(x => "\n      " + x).join("")}${bad.size > 12 ? `\n      and ${bad.size - 12} more` : ""}`);
      } catch (e) { bad.add(e.message); console.log(`FAIL ${at}: ${e.message.split("\n")[0]}`); }
      if (bad.size) errs.push(at);
      await ctx.close();
    }
  }));
};
(async () => {
  const b = await chromium.launch();
  const PALS = ["", "paper", "ocean", "forest", "sunset", "graphite", "neon", "mint", "sky", "honey", "plum", "slate", "library", "stars", "cafe", "aurora", "deepsea", "dunes", "city", "rainforest", "lake", "orbit", "winter", "spring", "summer", "fall", "newyear", "lunar", "valentine", "earthday", "july4", "halloween", "thanksgiving", "own"];
  // `node tests/a11y.cjs sheets` (or `app`) runs one half by itself; `sheets Focus` only the sheets with that name
  const part = process.argv[2];
  if (part !== "app") await checkSheets(b, PALS);
  if (part !== "sheets") for (const [scheme, pal] of PALS.flatMap(x => [["light", x], ["dark", x]])) {
    await Promise.all([checkApp(b, scheme, pal), checkGames(b, scheme, pal), checkReview(b, scheme, pal)]);
  }
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\na11y: all good");
  process.exit(errs.length ? 1 : 0);
})();
