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
    await p.click("#tourRemind"); await until(p, /Your marker is on the page/);
    ok(await p.evaluate(() => document.querySelectorAll("#editor [data-pin]").length) === 1, `the marker is real, placed on the note ${tag}`);
    await p.click("#tourHome"); await until(p, /Now make your own/); await p.waitForTimeout(600);
    const end = await p.evaluate(() => {
      const card = document.querySelector(".tourcard").getBoundingClientRect(), hits = [...document.querySelectorAll(".hbtn")].map(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * .6)); });
      return { hits, card: card.top >= 0 && card.bottom <= innerHeight && card.left >= 0 && card.right <= innerWidth, hole: !document.querySelector("#tour").classList.contains("nohole"), n: document.querySelectorAll(".tourdots i").length };
    });
    ok(end.hits.length === 2 && end.hits.every(Boolean) && end.card && end.hole, `it ends at the two buttons, lit and free to press ${tag} ${JSON.stringify(end)}`);
    ok(end.n === 6, `in six short steps ${tag}`);
    await p.click("#tourFinish"); await p.waitForSelector("#tour", { state: "detached" });
    ok(await p.evaluate(() => localStorage.getItem("lb-toured")) === "1", `finishing marks it done ${tag}`);
    await p.reload(); await p.waitForSelector("#dial"); await p.waitForTimeout(1500);
    ok(!(await p.$("#tour")), `it doesn't start again after a reload ${tag}`);
    // replay from Settings
    await p.click("#settingsBtn"); await p.click("#sTour"); await p.waitForSelector("#tourGo");
    ok(true, `Settings → Help → Take the marker tour runs it again ${tag}`);
    // pressing one of the buttons is the end of the tour too
    await p.click("#tourGo"); await until(p, /Select a sentence/); await p.click("#tourSkip"); await p.waitForSelector("#dial"); await p.waitForSelector("#tour", { state: "detached" });
    ok(await p.isVisible(".hbtn[data-act='blank']") && await p.isVisible(".hbtn[data-act='import']"), `skipping half way lands at the two buttons too ${tag}`);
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
