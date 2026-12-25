/* The top line and its menus, headless. Every width from 320 to 1100 in steps of 5, in the app and in the testing build
   (PILOT_URL), with the Focus timer idle, running and paused: Classes and Settings are on the screen, and a tap on any
   part of a button opens that button. One page is resized, not reloaded. Then one menu at a time: opening any pop-up on
   the top line, on home or on a note closes the one that was open. And the first paint, before the script has run, fits a phone.
   Part of `npm test`. ENGINE=webkit runs it in Safari's engine. */
const pw = require("playwright");
const lineTop = require("./helpers/top.cjs");
const BASE = process.env.BASE_URL || "http://localhost:4173/", PILOT = process.env.PILOT_URL || "http://localhost:4175/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

async function open(b, url, width, height, role = "student") {
  const ctx = await b.newContext({ viewport: { width, height }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: true, isMobile: true });
  await ctx.addInitScript(([day, role]) => { localStorage.setItem("liveboard-role", role); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); }, [day, role]);
  const p = lineTop(await ctx.newPage()); p.setDefaultTimeout(9000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(url); await p.waitForSelector("header.top");
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function"); await p.waitForTimeout(600);
  return { ctx, p };
}

async function sweep(b, url, build, state) {
  const { ctx, p } = await open(b, url, 1100, 800), when = `${build}, the timer ${state}`;
  if (state !== "idle") {
    await p.evaluate(() => document.querySelector("#focusBtn").click()); await p.waitForSelector("#focusSheet"); await p.fill("#fMinsIn", "150");
    await p.evaluate(() => { document.querySelectorAll("#fQuiet:checked, #fHold:checked").forEach(e => e.click()); document.querySelector("#fStart").click(); }); await p.waitForSelector("#focusSheet", { state: "detached" });
    if (state === "paused") {
      await p.evaluate(() => document.querySelector("#focusBtn").click()); await p.waitForSelector("#focusSheet"); await p.evaluate(() => document.querySelector("#fPause").click());
      await p.keyboard.press("Escape"); await p.waitForSelector("#focusSheet", { state: "detached" });
    }
    await p.waitForTimeout(200);
  }
  if (build === "testing build") ok(await p.isVisible("#feedbackBtn"), `Feedback is on the top line, ${when}`);
  const off = [], taps = [], small = []; let n = 0;
  for (let w = 1100; w >= 320; w -= 5, n++) {
    await p.setViewportSize({ width: w, height: 800 });
    const r = await p.evaluate(w => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => {
      const off = [], taps = [], small = [], name = e => e.id || e.className, at = (x, y) => document.elementFromPoint(x, y)?.closest("header.top :is(button, a)");
      const all = [...document.querySelectorAll("header.top :is(button, a)")].filter(e => e.offsetWidth), gap = parseFloat(getComputedStyle(document.querySelector("header.top")).columnGap);
      for (const id of ["discussionJoin", "settingsBtn"]) if (!all.some(e => e.id === id)) off.push(`${id} is gone`);
      for (const e of all) {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (r.left < 0 || r.right > w) off.push(`${name(e)} by ${Math.ceil(Math.max(-r.left, r.right - w))}px`);
        for (const [side, X, Y] of [["left edge", r.left + 1, y], ["right edge", r.right - 1, y], ["top edge", x, r.top + 1], ["bottom edge", x, r.bottom - 1], ["middle", x, y]]) { const t = at(X, Y); if (t !== e) taps.push(`${name(e)}'s ${side} opens ${t ? name(t) : "nothing"}`); }
        // the tap area is 44px tall, and as wide as the gaps allow
        const wide = Math.min(44, r.width + gap) / 2 - 1.5;
        for (const [X, Y] of [[x, y - 20.5], [x, y + 20.5], [x - wide, y], [x + wide, y]]) if (X > 0 && X < w && at(X, Y) !== e) small.push(name(e));
      }
      if (document.documentElement.scrollWidth > w) off.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      done({ off, taps, small: [...new Set(small)] });
    }))), w);
    if (r.off.length) off.push(`${w}: ${r.off.join(", ")}`);
    if (r.taps.length) taps.push(`${w}: ${r.taps.join(", ")}`);
    if (r.small.length) small.push(`${w}: ${r.small.join(", ")}`);
  }
  const say = a => a.length ? `: ${a.length} of ${n} widths (${a.slice(0, 4).join("; ")})` : "";
  ok(!off.length, `Classes, Settings and the rest are on the screen at every width, ${when}${say(off)}`);
  ok(!taps.length, `a tap on any part of a button opens that button, ${when}${say(taps)}`);
  ok(!small.length, `a tap reaches 44px, or as far as the gap gives, ${when}${say(small)}`);
  if (build === "testing build" && state === "idle") {
    await p.setViewportSize({ width: 360, height: 800 }); await p.waitForTimeout(150);
    ok(await p.isVisible("#feedbackBtn"), `Feedback is still there on a 360px phone, ${when}`);
  }
  // and it goes back: with room again, the words are there
  await p.setViewportSize({ width: 1100, height: 800 }); await p.waitForTimeout(150);
  ok(await p.isVisible(".top .brandname") && await p.isVisible("#rvBtn b") && await p.isVisible("#searchBtn span"), `with room again the names are back, ${when}`);
  await ctx.close();
}

/** The first paint: with the app's script held back, the styles alone give a line that fits, and starting barely moves it. */
async function firstPaint(b, url, build, width) {
  const at = `${build} at ${width}px`, ctx = await b.newContext({ viewport: { width, height: 800 }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: true, isMobile: true });
  const p = lineTop(await ctx.newPage()); p.setDefaultTimeout(9000);
  let start, held = 0; const until = new Promise(r => start = r);
  await p.route(/\/assets\/main-[^/]*\.js/, async r => { held++; await until; await r.continue(); });
  await p.goto(url, { waitUntil: "commit" }); await p.waitForSelector("#settingsBtn", { state: "attached" });
  await p.waitForFunction(() => getComputedStyle(document.querySelector("header.top")).display === "flex"); await p.waitForTimeout(300);
  const look = () => p.evaluate(w => {
    const all = [...document.querySelectorAll("header.top :is(button, a)")].filter(e => e.offsetWidth), at = {}, off = [];
    for (const e of all) {
      const r = e.getBoundingClientRect(), y = r.top + r.height / 2, n = e.id || e.classList[0]; at[n] = [r.left, r.right];
      if (r.left < 0 || r.right > w) off.push(`${n} by ${Math.ceil(Math.max(-r.left, r.right - w))}px`);
      else if (![r.left + 1, r.right - 1].every(x => e.contains(document.elementFromPoint(x, y)))) off.push(`${n} is covered`);
    }
    return { at, off, fitted: "fit" in document.querySelector("header.top").dataset };
  }, width);
  const a = await look();
  ok(held && !a.fitted, `the script is held back, ${at}`);
  ok(!a.off.length && a.at.settingsBtn && a.at.discussionJoin, `before the script runs no button is cut off, ${at}` + (a.off.length ? ": " + a.off.join(", ") : a.at.discussionJoin ? "" : ": Classes is missing"));
  start(); await p.waitForSelector("#dial"); await p.waitForTimeout(500);
  const z = await look(), moved = n => a.at[n] && z.at[n] ? Math.round(Math.max(...[0, 1].map(i => Math.abs(a.at[n][i] - z.at[n][i])))) : 999;
  ok(z.fitted && moved("settingsBtn") <= 10, `Settings stays where it was once it runs, ${at} (${moved("settingsBtn")}px)`);
  if (build === "the app") { // the testing build's script adds Feedback, which the rest makes room for
    const far = [...new Set([...Object.keys(a.at), ...Object.keys(z.at)])].filter(n => moved(n) > 10);
    ok(!far.length, `and so does every other button, ${at}` + (far.length ? ": not " + far.join(", ") : ""));
  }
  await ctx.close();
}

const POPS = ".themepop, .rvpop, .notemenu, .markmenu, .clist, .fbpop, .lbpop, .inkpop";
/** Opens each of these after each of the others, by keyboard (no pointer to close things) and by tap. */
async function menus(b, width, height, note) {
  const where = `${note ? "on a note" : "on home"} at ${width}x${height}`, { ctx, p } = await open(b, BASE, width, height);
  if (note) {
    await p.evaluate(() => document.querySelector(".hbtn[data-act='blank']").click());
    await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(500);
    await p.evaluate(() => { document.querySelector("#barPull").click(); document.querySelector("#editor .ProseMirror").focus(); }); await p.waitForTimeout(500);
    if (!(await p.isVisible("#fbHlMore"))) { await p.evaluate(() => document.querySelector("#toolsBtn").click()); await p.waitForTimeout(200); await p.evaluate(() => { const m = document.querySelector("#markMenu"); if (!m.hidden) document.querySelector("#markTools").click(); }); }
    await p.evaluate(() => { document.querySelector(".inkbar").hidden = false; }); // the pen's bar, as writing brings it up
  } else await p.waitForSelector("#dial");
  const btns = await p.evaluate(sel => { const out = []; document.querySelectorAll(sel).forEach((e, i) => { if (e.offsetWidth) { e.dataset.probe = e.id || e.dataset.a || `strip${i}`; out.push(e.dataset.probe); } }); return out; },
    note ? "#paletteBtn, #rvBtn, #moreBtn, #courseBtn, #markTools, #fbHlMore, .inkbar [data-a='tools'], .inkbar [data-a='opts']" : "#paletteBtn, #rvBtn, #morning [data-popbtn]");
  ok(btns.length >= (note ? 7 : 3), `there are menus to open ${where} (${btns.join(", ")})`);
  const shown = () => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.offsetHeight && getComputedStyle(e).visibility === "visible").map(e => e.id || e.dataset.pop || e.dataset.for || e.className), POPS);
  const press = (t, tap) => tap ? p.tap(`[data-probe="${t}"]`, { timeout: 1500 }) : p.evaluate(t => document.querySelector(`[data-probe="${t}"]`).click(), t);
  const clear = () => p.evaluate(({ btns, sel }) => { for (const t of btns) { const e = document.querySelector(`[data-probe="${t}"]`); if (e.getAttribute("aria-expanded") === "true") e.click(); } return [...document.querySelectorAll(sel)].filter(e => e.offsetHeight).length; }, { btns, sel: POPS });
  const bad = [], hooks = new Set(); let n = 0;
  for (const a of btns) for (const c of btns) if (a !== c) {
    await clear(); await press(a); const one = await shown(); await press(c); const two = await shown(); n++;
    if (one.length !== 1 || two.length !== 1 || one[0] === two[0]) bad.push(`${a} then ${c}: ${one.join("+") || "none"}, then ${two.join("+") || "none"}`);
    (await p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.offsetHeight && !e.hasAttribute("data-pop")).map(e => e.id || e.className), POPS)).forEach(x => hooks.add(x));
  }
  ok(!bad.length, `opening a menu closes the one that was open ${where} (${n} pairs)` + (bad.length ? `: ${bad.length} don't (${bad.slice(0, 5).join("; ")})` : ""));
  ok(!hooks.size, `every open menu carries data-pop, which keeps the drift chip off it ${where}` + (hooks.size ? ": not " + [...hooks].join(", ") : ""));
  if (note) {
    await clear();
    const over = await p.evaluate(async () => { // the drift chip, with the pen's bar up: over it, not on it
      const c = document.createElement("div"); c.className = "driftchip"; c.style.animation = "none"; c.innerHTML = '<span>Marked where you drifted</span><button class="driftundo">Undo</button>'; document.body.append(c);
      await new Promise(r => setTimeout(r, 100)); const gap = document.querySelector(".inkbar").getBoundingClientRect().top - c.getBoundingClientRect().bottom; c.remove(); return Math.round(gap);
    });
    ok(over >= 4, `the drift chip sits above the pen's bar ${where} (${over}px)`);
  }
  if (note) for (const [a, c] of [["moreBtn", "markTools"], ["markTools", "moreBtn"]]) {
    await clear(); await press(a, true); const covered = await press(c, true).then(() => "", () => "covered"), s = await shown();
    ok(s.length === 1 && (covered || s[0] === (c === "moreBtn" ? "noteMenu" : "markMenu")), `tapping ${a}, then ${c}, leaves one menu ${where}: ${s.join("+")} ${covered}`);
  }
  await ctx.close();
}

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  const jobs = [];
  for (const [url, build] of [[BASE, "the app"], [PILOT, "testing build"]]) for (const s of ["idle", "running", "paused"]) jobs.push(() => sweep(b, url, build, s));
  for (const [url, build] of [[BASE, "the app"], [PILOT, "testing build"]]) for (const w of [320, 375, 430]) jobs.push(() => firstPaint(b, url, build, w));
  for (const [w, h] of [[667, 375], [390, 844], [1280, 800]]) jobs.push(() => menus(b, w, h, true), () => menus(b, w, h, false));
  const next = async () => { for (let j; (j = jobs.shift());) await j().catch(e => ok(false, e.message.split("\n")[0])); };
  await Promise.all([next(), next(), next(), next()]);
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\ntop line: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
