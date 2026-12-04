/* The pilot build (LIVEBOARD_PILOT=1, served on 4175 by tests/run-all.cjs): first run asks only "just me or student",
   the core loop works (dial, import and blank page, markers, recall, search, settings), the extras are gone, the
   Feedback button links out, class and teacher addresses go home, and ?full=1 brings everything back on one device. */
const { chromium } = require("playwright");
const BASE = process.env.PILOT_URL || "http://localhost:4175/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const shown = (p, sel) => p.$$eval(sel, els => els.some(e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden"; }));

(async () => {
  const b = await chromium.launch();
  for (const [w, h] of [[1366, 860], [390, 844]]) {
    const tag = `(${w}px)`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(`${w}px pageerror: ${e.message}`));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));

    // first run: two choices, no teacher, even if a link asks for one
    await p.goto(BASE + "?as=teacher"); await p.waitForSelector(".welcome .wopt");
    const labels = await p.$$eval(".welcome .wopt", os => os.map(o => o.textContent.trim()));
    ok(labels.length === 2 && labels.some(l => /Just me/.test(l)) && labels.some(l => /Student/.test(l)) && !labels.some(l => /Teacher|Education/.test(l)), `the welcome asks only "just me or student" (${labels.join(" / ")}) ${tag}`);
    const stu = await p.$$eval(".welcome .wopt", os => os.findIndex(o => /Student/.test(o.textContent)));
    await p.click(`.welcome .wopt[data-i="${stu}"]`); await p.click(`.welcome .wopt[data-i="${stu}"]`);
    await p.waitForSelector("#dial");
    ok(await p.evaluate(() => localStorage.getItem("liveboard-role")) === "student", `picking Student makes a student account ${tag}`);
    await p.waitForSelector("#tourGo");
    ok((await p.$$(".tourdots i")).length === 9, `the marker tour starts after the welcome, ending on the Feedback button (${(await p.$$(".tourdots i")).length} steps) ${tag}`);
    await p.click("#tourSkip"); await p.waitForSelector("#tour", { state: "detached" }); await p.waitForTimeout(600);

    // the core is there
    for (const [sel, what] of [["#dial", "the time dial"], [".hbtn[data-act='import']", "Import"], [".hbtn[data-act='blank']", "Blank page"], ["#settingsBtn", "Settings"]]) ok(await shown(p, sel), `${what} is there ${tag}`);
    if (w > 600) { ok(await shown(p, "#searchBtn"), `Search is there ${tag}`); ok(await shown(p, ".streakchip"), `the streak is there ${tag}`); }
    // the extras are not
    for (const [sel, what] of [["#focusBtn", "Focus"], ["#discussionJoin", "Classes"], [".lbchip", "the class leaderboard"], ["#calBtn, .calchip", "the calendar"], ["#rotunda", "the folder wheel"], ["#devSwitch", "the dev switch"], ["#presentationsLink", "Presentations"]])
      ok(!(await p.$(sel)) || !(await shown(p, sel)), `${what} is hidden ${tag}`);
    // feedback
    ok(await shown(p, "#feedbackBtn") && await p.$eval("#feedbackBtn", e => e.classList.contains("fresh")), `a Feedback button is in the header, pulsing until it's opened ${tag}`);
    await p.click("#feedbackBtn"); await p.waitForSelector("#fbForm");
    ok(/isn't connected to a server/.test(await p.textContent("#fbForm")) && (await p.getAttribute("#fbForm a", "href")) === "https://forms.gle/liveboard-test", `it opens the form, which falls back to the online form link when there's no server ${tag}`);
    await p.click("#fbClose");
    ok(!(await p.$eval("#feedbackBtn", e => e.classList.contains("fresh"))), `once opened it stops pulsing ${tag}`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `nothing runs off the side ${tag}`);

    // write a note, mark it, and the marker opens
    await p.click(".hbtn[data-act='blank']"); await p.waitForSelector("#editor .ProseMirror");
    await p.click("#editor .ProseMirror"); await p.keyboard.type("Osmosis moves water across a membrane toward the higher solute concentration.");
    await p.evaluate(() => {
      const t = document.querySelector("#editor p").firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 30);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector("#editor .ProseMirror").focus();
    });
    await p.waitForTimeout(250);
    await p.click(".floatbtn.place"); await p.waitForSelector(".mws");
    ok(true, `a marker can be placed and opens ${tag}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);

    // settings: no teacher, no class sharing
    await p.click("#backBtn").catch(() => {}); await p.waitForSelector("#dial"); await p.waitForTimeout(800);
    await p.click("#settingsBtn"); await p.waitForSelector("#sRole");
    const roles = await p.$$eval("#sRole button", bs => bs.map(x => x.textContent.trim()));
    ok(roles.join(",") === "Just me,Student", `Settings offers Just me and Student only (${roles.join(", ")}) ${tag}`);
    ok(!(await shown(p, "#sJoin")) && !(await shown(p, "[data-share]")), `no class joining or sharing in Settings ${tag}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(400);

    // class and teacher addresses go home
    await p.goto(BASE + "#classes"); await p.waitForSelector("#dial"); await p.waitForTimeout(600);
    ok(!(await p.evaluate(() => location.hash)), `#classes goes to the home screen ${tag}`);

    // ?full=1 shows everything on this device, ?full=0 hides it again
    await p.goto(BASE + "?full=1"); await p.waitForSelector("#dial"); await p.waitForTimeout(1500);
    ok(await shown(p, "#focusBtn") && !(await p.$("#feedbackBtn")), `?full=1 brings everything back on this device ${tag}`);
    await p.goto(BASE + "?full=0"); await p.waitForSelector("#dial"); await p.waitForTimeout(800);
    ok(!(await shown(p, "#focusBtn")), `?full=0 hides it again ${tag}`);
    await ctx.close();
  }
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failure(s):\n` + errs.join("\n")); process.exit(1); }
  console.log("\npilot: all passed");
})().catch(e => { console.error(e); process.exit(1); });
