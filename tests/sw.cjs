/* The installed app's offline cache (service worker) in a real browser: once it's in charge, the notes app still opens
   from any address, and classroom addresses, with or without ?view=…, still open the classroom, not the notes app.
   (Every other suite turns the service worker off.) Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-teacher-toured", "1"); } catch {} });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30000 });
  ok(true, "the offline cache takes over");
  for (const q of ["classroom.html", "classroom.html?view=library", "classroom.html?view=classes"]) {
    await p.goto(BASE + q);
    const isClassroom = await p.waitForSelector(".lb-top", { timeout: 15000 }).then(() => true, () => false);
    ok(isClassroom && await p.evaluate(() => !!navigator.serviceWorker.controller), `/${q} opens the classroom with the offline cache in charge`);
  }
  // with no internet, a PowerPoint nobody has opened on this device before can still be imported
  const O = require("./helpers/office.cjs");
  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await ctx.setOffline(true);
  await p.setInputFiles("#fileIn", { name: "Offline.pptx", mimeType: "", buffer: O.pptx([{ title: "Read offline" }]) });
  ok(await p.waitForFunction(() => /1 · Read offline/.test(document.querySelector("#editor")?.textContent || ""), null, { timeout: 15000 }).then(() => true, () => false), "a PowerPoint can be imported offline, the first time");
  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\nsw: all passed");
})().catch(e => { console.error(e); process.exit(1); });
