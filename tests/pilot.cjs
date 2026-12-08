/* The testing build (LIVEBOARD_PILOT=1, served on 4175 by tests/run-all.cjs) is the whole app plus what testers need:
   the welcome offers every role, students get the marker tour ending on Feedback, everything is there (Focus, the
   calendar, classes) except the developer switch, the Feedback button falls back to a link without a server, teachers
   land on the presentations with their own tour and a Feedback button that asks teaching questions, and ?full=1 turns
   the testing extras off on one device. */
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

    // first run: every role is offered
    await p.goto(BASE); await p.waitForSelector(".welcome .wopt");
    const tap = async re => { const i = await p.$$eval(".welcome .wopt", (os, s) => os.findIndex(o => new RegExp(s).test(o.textContent)), re.source); await p.click(`.welcome .wopt[data-i="${i}"]`); await p.click(`.welcome .wopt[data-i="${i}"]`); };
    const labels = await p.$$eval(".welcome .wopt", os => os.map(o => o.textContent.trim()));
    ok(labels.some(l => /Just me/.test(l)) && labels.some(l => /Education/.test(l)), `the welcome offers just me or a class (${labels.join(" / ")}) ${tag}`);
    await tap(/Education/); await p.waitForTimeout(400);
    ok((await p.$$eval(".welcome .wopt", os => os.map(o => o.textContent))).some(l => /Teacher/.test(l)), `and under a class, Student or Teacher ${tag}`);
    await tap(/Student/);
    await p.waitForSelector("#dial");
    ok(await p.evaluate(() => localStorage.getItem("liveboard-role")) === "student", `picking Student makes a student account ${tag}`);
    await p.waitForSelector("#tourGo");
    ok((await p.$$(".tourdots i")).length === 16, `the marker tour starts after the welcome: the marker, then every part of the home screen, ending on the Feedback button (${(await p.$$(".tourdots i")).length} steps) ${tag}`);
    await p.click("#tourSkip"); await p.waitForSelector("#tour", { state: "detached" }); await p.waitForTimeout(600);

    // the core is there
    for (const [sel, what] of [["#dial", "the time dial"], [".hbtn[data-act='import']", "Import"], [".hbtn[data-act='blank']", "Blank page"], ["#settingsBtn", "Settings"]]) ok(await shown(p, sel), `${what} is there ${tag}`);
    if (w > 600) { ok(await shown(p, "#searchBtn"), `Search is there ${tag}`); ok(await shown(p, ".streakchip"), `the streak is there ${tag}`); }
    // the whole app is there now, except the developer switch
    if (w > 600) for (const [sel, what] of [["#focusBtn", "Focus"], ["#discussionJoin", "Classes"]]) ok(await shown(p, sel), `${what} is there ${tag}`);
    ok(!(await p.$("#devSwitch")) || !(await shown(p, "#devSwitch")), `the developer switch is hidden ${tag}`);
    // feedback
    ok(await shown(p, "#feedbackBtn") && await p.$eval("#feedbackBtn", e => e.classList.contains("fresh")), `a Feedback button is in the header, pulsing until it's opened ${tag}`);
    await p.click("#feedbackBtn"); await p.waitForSelector("#fbForm");
    ok(/isn't connected to a server/.test(await p.textContent("#fbForm")) && (await p.getAttribute("#fbForm a", "href")) === "https://forms.gle/liveboard-test", `it opens the form, which falls back to the online form link when there's no server ${tag}`);
    await p.click("#fbClose");
    ok(!(await p.$eval("#feedbackBtn", e => e.classList.contains("fresh"))), `once opened it stops pulsing ${tag}`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `nothing runs off the side ${tag}`);

    // write a note, mark it, and the marker opens
    await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']"); await p.waitForSelector("#editor .ProseMirror");
    await p.click("#editor .ProseMirror"); await p.keyboard.type("Osmosis moves water across a membrane toward the higher solute concentration.");
    await p.evaluate(() => {
      const t = document.querySelector("#editor p").firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 30);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector("#editor .ProseMirror").focus();
    });
    await p.waitForTimeout(250);
    await p.click(".floatbtn.place"); await p.waitForSelector(".mws");
    ok(true, `a marker can be placed and opens ${tag}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);

    // settings: every role, and the sign-in box doesn't assume a school email
    await p.click("#backBtn").catch(() => {}); await p.waitForSelector("#dial"); await p.waitForTimeout(800);
    await p.click("#settingsBtn"); await p.waitForSelector("#sRole");
    const roles = await p.$$eval("#sRole button", bs => bs.map(x => x.textContent.trim()));
    ok(roles.join(",") === "Just me,Student,Teacher", `Settings offers every role (${roles.join(", ")}) ${tag}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(400);

    // ?full=1 turns the testing extras off on this device, ?full=0 back on
    await p.goto(BASE + "?full=1"); await p.waitForSelector("#dial"); await p.waitForTimeout(1500);
    ok(!(await p.$("#feedbackBtn")), `?full=1 turns the Feedback button off on this device ${tag}`);
    await p.goto(BASE + "?full=0"); await p.waitForSelector("#dial"); await p.waitForTimeout(800);
    ok(await shown(p, "#feedbackBtn"), `?full=0 brings it back ${tag}`);
    await ctx.close();

    // a teacher lands on the presentations, with a tour that ends on Feedback
    const tctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    const t = await tctx.newPage();
    t.on("pageerror", e => errs.push(`${w}px teacher pageerror: ${e.message}`));
    await t.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await t.goto(BASE); await t.waitForSelector(".welcome .wopt");
    const ttap = async re => { const i = await t.$$eval(".welcome .wopt", (os, s) => os.findIndex(o => new RegExp(s).test(o.textContent)), re.source); await t.click(`.welcome .wopt[data-i="${i}"]`); await t.click(`.welcome .wopt[data-i="${i}"]`); };
    await ttap(/Education/); await t.waitForTimeout(400); await ttap(/Teacher/);
    await t.waitForURL(/classroom\.html/, { timeout: 15000 });
    await t.waitForSelector(".ttcard", { timeout: 15000 });
    ok(/LiveBoard for teaching/.test(await t.textContent(".ttcard")), `choosing Teacher opens the presentations with a teacher tour ${tag}`);
    let steps = 0;
    while ((await t.$("#ttNext")) && steps++ < 12) { if (/Got it/.test(await t.textContent("#ttNext"))) break; await t.click("#ttNext"); await t.waitForTimeout(250); }
    ok(/Tell us what you think/.test(await t.textContent(".ttcard")) && await shown(t, "#classFeedbackBtn"), `the teacher tour ends on the classroom's Feedback button (${steps} steps) ${tag}`);
    await t.click("#ttNext"); await t.waitForSelector(".ttcard", { state: "detached" });
    await t.reload(); await t.waitForTimeout(1200);
    ok(!(await t.$(".ttcard")), `the teacher tour runs once ${tag}`);
    await t.click("#classFeedbackBtn"); await t.waitForSelector("#fbForm");
    ok(/What did you try with LiveBoard/.test(await t.textContent("#fbForm")) && /with a class/.test(await t.textContent("#fbForm")), `the classroom's Feedback asks teachers teaching questions ${tag}`);
    ok(await t.$eval("#feedbackSheet", e => getComputedStyle(e).position === "fixed" && e.querySelector(".sheet").getBoundingClientRect().width > 300), `and it's styled as a sheet in the classroom too ${tag}`);
    await t.click("#fbClose");
    await tctx.close();
  }
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failure(s):\n` + errs.join("\n")); process.exit(1); }
  console.log("\npilot: all passed");
})().catch(e => { console.error(e); process.exit(1); });
