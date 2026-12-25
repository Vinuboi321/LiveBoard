/* A clear way to start, in Chromium and WebKit: the middle of the dial is two big buttons for everyone, someone with no
   notes of their own gets a calm home, everything is one press away, and the rest arrives with their first note. Part of
   `npm test`. */
const { chromium, webkit } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const REST = ["#rvBtn", "#proBtn", "#focusBtn", "#discussionJoin", "#frBtn", "#rotunda", "#calBtn", ".streakchip", ".mrail", "#recallSlip", "#mPin", ".fcard", ".folder.addf"];

async function run(eng, name) {
  const b = await eng.launch(), ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m + ` (${name})`); if (!c) errs.push(m + ` (${name})`); };
  for (const [w, h] of [[390, 844], [820, 1180], [1180, 820], [1366, 1024], [1440, 900]]) {
    const at = `at ${w}x${h}`, ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce" });
    await ctx.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
    const p = await ctx.newPage(); p.setDefaultTimeout(12000); p.on("pageerror", e => errs.push(`${name} pageerror: ${e.message}`));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    const seen = () => p.evaluate(q => q.filter(s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")), REST);
    await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(700);

    // the buttons: most of the hub, their words inside the circle
    const hub = () => p.evaluate(() => {
      const H = document.querySelector("#hub").getBoundingClientRect(), cx = H.left + H.width / 2, cy = H.top + H.height / 2, R = H.width / 2;
      const words = [...document.querySelectorAll(".hbtn span")].map(e => { const r = e.getBoundingClientRect(); return [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].every(([x, y]) => Math.hypot(x - cx, y - cy) < R - 6); });
      const btn = [...document.querySelectorAll(".hbtn")].map(e => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim(), a: r.width * r.height, h: r.height, px: parseFloat(getComputedStyle(e).fontSize) }; });
      return { words: words.every(Boolean), btn, share: btn.reduce((t, x) => t + x.a, 0) / (H.width * H.height) };
    });
    const x = await hub();
    ok(x.words && x.share > 0.75 && x.btn[0].t === "New note" && x.btn[1].t === "Import lecture" && x.btn[0].a > x.btn[1].a && x.btn.every(q => q.h >= 60 && q.px >= 17), `New note and Import lecture fill the hub, New note the larger ${at} ${JSON.stringify(x)}`);
    const early = await seen();
    ok(!early.length, `with no notes of their own, home is only the greeting, the hub and one line ${at}` + (early.length ? ": also " + early.join(", ") : ""));
    ok(w < 700 || await p.$eval("#showAll", e => e.getBoundingClientRect().bottom <= innerHeight), `Show everything is on the screen ${at}`);
    ok(/Write a note or bring in a lecture/.test(await p.textContent(".mline")) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the line says what to do ${at}`);

    // everything else is one press away, for this visit
    await p.click("#showAll"); await p.waitForTimeout(400);
    const now = await seen();
    ok(["#rvBtn", "#focusBtn", "#discussionJoin", "#frBtn", "#rotunda", "#calBtn"].every(s => now.includes(s)) && !(await p.$("#showAll")), `Show everything brings the rest out ${at} (${now.length})`);
    await p.evaluate(() => sessionStorage.clear()); await p.reload(); await p.waitForSelector("#showAll");

    // the card in front opens its note, by hand and with Enter
    await p.waitForTimeout(500); await p.click(".folder.open .file.solo"); await p.waitForSelector("#editor .ProseMirror");
    ok(/Start here/.test(await p.inputValue("#ptitle")), `tapping the card in front opens it ${at}`);
    await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(400);
    await p.press("#dial", "Enter"); await p.waitForSelector("#editor .ProseMirror");
    await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(400);
    ok(/In front: Start here/.test(await p.textContent("#info")), `and a screen reader is told what's in front ${at}`);

    // one tap to a page of their own, and then the rest has something to show
    await p.click(".hbtn[data-act='blank']"); await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(400);
    await p.keyboard.type("My own words"); await p.waitForTimeout(700);
    await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(700);
    const later = await seen();
    ok(["#rvBtn", "#focusBtn", "#calBtn", ".folder.addf"].every(s => later.includes(s)) && !(await p.$("#showAll")) && !/day streak/.test(await p.textContent("#morning")), `after their first note the rest is there, and a streak still waits for a first recall ${at}`);
    ok((await hub()).words && (await p.textContent("#hub")).includes("New note"), `the two buttons stay ${at}`);

    // a lecture dropped on the hub comes in
    if (w === 1440) {
      const dt = await p.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(["Cells divide by mitosis."], "Mitosis.txt", { type: "text/plain" })); return d; });
      await p.dispatchEvent(".hbtn[data-act='import']", "drop", { dataTransfer: dt }); await p.waitForSelector("#editor .ProseMirror");
      ok(/Cells divide/.test(await p.textContent("#editor")), "a file dropped on the hub is imported");
    }
    await ctx.close();
  }
  await b.close();
}
(async () => {
  const jobs = [run(chromium, "Chromium")];
  if (fs.existsSync(webkit.executablePath())) jobs.push(run(webkit, "WebKit")); else console.log("(WebKit isn't installed: skipped)");
  await Promise.all(jobs);
  if (errs.length) { console.error(`\n${errs.length} failure(s):\n` + errs.join("\n")); process.exit(1); }
  console.log("\nstart: all passed");
})().catch(e => { console.error(e); process.exit(1); });
