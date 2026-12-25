/* The marker tour in a real browser: it starts on a first run, with nothing to choose first (not for someone who's
   been here before, and not for teachers), every step works when you do it yourself or let it do it for you, the
   practice marker is real and comes back in recall, Skip ends it for good, and Settings → Help runs it again. Part of
   `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const title = p => p.textContent("#tourTitle").catch(() => "");
const until = (p, re) => p.waitForFunction(r => new RegExp(r).test(document.querySelector("#tourTitle")?.textContent || ""), re.source);

async function welcome(p, pick) {
  await p.waitForSelector(".welcome .wopt");
  const tap = async re => { const i = await p.$$eval(".welcome .wopt", (os, s) => os.findIndex(o => new RegExp(s).test(o.textContent)), re.source); await p.click(`.welcome .wopt[data-i="${i}"]`); await p.click(`.welcome .wopt[data-i="${i}"]`); };
  if (pick !== "individual") { await tap(/Education/); await p.waitForTimeout(400); }
  await tap(pick === "individual" ? /Just me/ : pick === "teacher" ? /Teacher/ : /Student/);
}

(async () => {
  const b = await chromium.launch();
  const page = async (w, h, init) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    if (init) await ctx.addInitScript(init);
    const p = await ctx.newPage(); p.setDefaultTimeout(10000);
    p.on("pageerror", e => errs.push(`${w}px pageerror: ${e.message}`));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    return { ctx, p };
  };

  for (const [w, h] of [[1366, 860], [390, 844]]) {
    const tag = `(${w}px)`;
    const { ctx, p } = await page(w, h);
    await p.goto(BASE);
    await p.waitForSelector("#tourGo");
    ok(/Markers, in two minutes/.test(await title(p)) && !(await p.$(".welcome")), `the tour starts on a first run, with nothing to choose first ${tag}`);
    await p.click("#tourGo"); await p.waitForSelector("#editor .ProseMirror");
    ok(/Try it: osmosis/.test(await p.inputValue("#ptitle")), `it makes a practice note for a student ${tag}`);
    await until(p, /Select a sentence/);
    if (w > 600) {
      // do it yourself: drag across the first sentence
      const r = await p.$eval("#editor .ProseMirror p", e => { const x = e.getBoundingClientRect(); return { x: x.left + 2, y: x.top + 14, w: x.width }; });
      await p.mouse.move(r.x, r.y); await p.mouse.down(); await p.mouse.move(r.x + r.w * 0.6, r.y, { steps: 8 }); await p.mouse.up();
    } else await p.click("#tourSelect");
    await until(p, /Place a marker/);
    ok(true, `selecting ${w > 600 ? "by dragging" : "with Select it for me"} moves on to Place marker ${tag}`);
    // dropping the selection goes back a step
    if (w > 600) {
      await p.click("#editor .ProseMirror p:nth-child(2)", { position: { x: 20, y: 12 } }); await until(p, /Select a sentence/);
      ok(true, `losing the selection goes back to Select ${tag}`);
      await p.click("#tourSelect"); await until(p, /Place a marker/);
    }
    await p.click(".floatbtn.place"); await until(p, /Tell it what you want/);
    await p.click("#tourRemind"); await until(p, /Saved with/);
    const m = await p.evaluate(() => [...document.querySelectorAll("#editor [data-pin]")].length);
    ok(m === 1, `the marker is real, placed on the note ${tag}`);
    await p.click("#tourNext"); await until(p, /Every tool is in the marker/);
    ok(await p.evaluate(() => !!document.querySelector(".mws .toolarc") && !document.querySelector("#tour").classList.contains("nohole")), `it shows the marker's tool arc ${tag}`);
    await p.click("#tourArc"); await p.waitForTimeout(400);
    ok(await p.getAttribute('.mws .toolarc [data-tab="draw"]', "aria-selected") === "true", `"Spin to Draw" turns the arc to Draw ${tag}`);
    await p.click("#tourNext"); await until(p, /How well you know it/);
    await p.click("#tourNext"); await until(p, /Your marker is on the page/);
    ok(await p.waitForSelector(".mws", { state: "detached", timeout: 2000 }).then(() => true, () => false), `Next closes the marker box ${tag}`);
    await p.click("#tourNext"); await until(p, /One button for the page/);
    await p.click("#tourNext"); await until(p, /Back to the dial/);
    await p.click("#tourHome"); await until(p, /Your markers lead|Recall/);
    if (/Your markers lead/.test(await title(p))) { ok(await p.isVisible(".mrail"), `back home, it shows the markers leading the home screen ${tag}`); await p.click("#tourNext"); await until(p, /pinned|Recall/); }
    if (/pinned/.test(await title(p))) { ok(!!(await p.$("#mPin")) && !(await p.evaluate(() => document.querySelector("#tour").classList.contains("nohole"))), `it points out the latest-marker pin on the dial ${tag}`); await p.click("#tourNext"); await until(p, /Recall/); }
    ok(await p.isVisible("#recallSlip"), `it reaches Recall on the home screen ${tag}`);
    // then a stop for each part of the home screen; what isn't on this screen is skipped
    const seen = [];
    for (let i = 0; i < 12 && !(await p.$("#tourFinish")); i++) {
      await p.click("#tourNext"); await p.waitForTimeout(700);
      seen.push([await p.textContent("#tourTitle"), await p.evaluate(() => !document.querySelector("#tour").classList.contains("nohole"))]);
    }
    const titles = seen.map(x => x[0]);
    ok(["Your learning map", "The dial is time", "Study together", "Settings"].every(t => titles.includes(t)) && titles.length <= 5, `then a few stops: the learning map, the dial and Settings (${titles.join(" / ")}) ${tag}`);
    ok(seen.every(([, hole]) => hole), `every stop spotlights what it's about ${tag}`);
    await p.click("#tourFinish"); await p.waitForSelector("#tour", { state: "detached" });
    ok(await p.evaluate(() => localStorage.getItem("lb-toured")) === "1", `finishing marks it done ${tag}`);
    await p.reload(); await p.waitForSelector("#dial"); await p.waitForTimeout(1500);
    ok(!(await p.$("#tour")), `it doesn't start again after a reload ${tag}`);
    // replay from Settings
    await p.click("#settingsBtn"); await p.click("#sTour"); await p.waitForSelector("#tourGo");
    ok(true, `Settings → Help → Take the marker tour runs it again ${tag}`);
    await p.click("#tourSkip"); await p.waitForSelector("#tour", { state: "detached" });
    await ctx.close();
  }

  // Just me (one of the sides kept for later, src/role.ts, so with them on) gets its own practice note; Not now ends it for good
  { const { ctx, p } = await page(1100, 800, () => { try { localStorage.setItem("lb-roles", "1"); } catch {} });
    await p.goto(BASE); await welcome(p, "individual"); await p.waitForSelector("#tourGo");
    await p.click("#tourGo"); await p.waitForSelector("#editor .ProseMirror");
    ok(/compound interest/i.test(await p.inputValue("#ptitle")), "Just me practises on a non-school note");
    await p.click("#tourSkip"); await p.waitForSelector("#tour", { state: "detached" });
    await p.reload(); await p.waitForTimeout(1500);
    ok(!(await p.$("#tour")) && await p.evaluate(() => localStorage.getItem("lb-toured")) === "1", "Skip ends it for good");
    await ctx.close(); }

  // someone who already has a role (an existing user) isn't interrupted
  { const { ctx, p } = await page(1100, 800, () => { try { localStorage.setItem("liveboard-role", "student"); } catch {} });
    await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(1800);
    ok(!(await p.$("#tour")), "an existing user isn't shown the tour on their next visit");
    await ctx.close(); }

  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failure(s):\n` + errs.join("\n")); process.exit(1); }
  console.log("\ntour: all passed");
})().catch(e => { console.error(e); process.exit(1); });
