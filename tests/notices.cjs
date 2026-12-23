/* Notices, and the people screens' own fixes, headless, in Chromium and WebKit: notices share one tray and never overlap;
   a phone shows one at a time, the most pressing first, and the next one when it's put away; they wait under a sheet;
   a toast clears them; in Settings a course's name can be read on a small phone; the DEV button stays off a sheet's
   buttons; and what a finger uses in Settings, Classes, Crew, Themes and Feedback is 44px. Part of `npm test`. */
const { chromium, webkit } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

async function open(b, width, height, touch) {
  const ctx = await b.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block", hasTouch: touch });
  await ctx.addInitScript(() => {
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1");
    const d = new Date(); localStorage.setItem("lb-recall-auto", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  });
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open("liveboard");
    r.onsuccess = () => {
      const t = r.result.transaction(["courses"], "readwrite"), day = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
      [["c1", "BIOLOGY", "#2EC4B6"], ["c2", "MODERN HISTORY", "#FF7A1A"]].forEach(([id, name, color]) => t.objectStore("courses").put({ id, name, color, examDate: day, updatedAt: Date.now() }));
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }));
  await p.reload(); await p.waitForSelector("#dial");
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function");
  return { ctx, p };
}
const tap = (p, s) => p.evaluate(s => { const e = document.querySelector(s); if (!e) throw new Error("missing " + s); e.click(); }, s);
/** The real notices' markup, added to the page the way the app adds them, the least pressing first. */
const post = p => p.evaluate(() => {
  const who = "Professor Jean-Baptiste Richardson";
  const add = (cls, html) => { const n = document.createElement("aside"); n.className = cls; n.innerHTML = html; n.querySelector(".lnx, #upLater")?.addEventListener("click", () => n.remove()); document.body.appendChild(n); };
  add("updatebar", `<span>A new version of LiveBoard is ready.</span><button class="btn primary">Reload</button><button class="btn" id="upLater">Later</button>`);
  add("livenotice quiznotice", `<i class="wsseal"></i><div class="lntext"><small>Pop quiz · AP Biology · required</small><b>Membranes check</b><span>5 questions from ${who}</span></div><button class="btn primary">Take it</button><button class="lnx">×</button>`);
  add("livenotice", `<span class="lnpulse"></span><div class="lntext"><small>Live now · AP Biology</small><b>How membranes choose what crosses them</b><span>${who} started it</span></div><button class="btn primary">Join</button><button class="lnx">×</button>`);
});
const showing = p => p.evaluate(() => [...document.querySelectorAll(".livenotice, .updatebar")].map(n => ({ n: n.className.split(" ").pop(), r: n.getBoundingClientRect(), v: getComputedStyle(n).visibility === "visible" }))
  .filter(x => x.v && x.r.height).map(x => ({ n: x.n, t: x.r.top, b: x.r.bottom, l: x.r.left, r: x.r.right })).sort((a, b) => a.t - b.t));

/** What a finger can't reliably hit: anything tappable whose 44px middle belongs to something else. */
const small = (p, sel) => p.evaluate(sel => {
  const out = [];
  for (const e of document.querySelectorAll(`${sel} :is(button, a.btn, label.btn, select, input:not([type=checkbox]):not([type=file]):not([type=color]))`)) {
    if (e.disabled || e.closest("[inert]") || !e.getClientRects().length) continue;
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = (dx, dy) => { const x = document.elementFromPoint(cx + dx, cy + dy); return x && (x === e || e.contains(x) || x.closest("label")?.control === e); };
    if (!((r.height >= 43.5 || (hit(0, -21) && hit(0, 21))) && (r.width >= 43.5 || (hit(-21, 0) && hit(21, 0))))) out.push(`${e.id || e.className || e.tagName} "${(e.textContent || "").trim().slice(0, 18)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  return [...new Set(out)];
}, sel);

(async () => {
  const run = async (engine, b, w, h) => {
    const phone = w < 900, at = `(${engine} ${w}x${h})`, { ctx, p } = await open(b, w, h, phone);
    /* ----- the tray ----- */
    await post(p);
    let on = await showing(p);
    if (phone) {
      ok(on.length === 1 && on[0].n === "livenotice", `one notice shows at a time, the live lesson first ${at}: ${on.map(x => x.n)}`);
      await tap(p, ".livenotice:not(.quiznotice) .lnx"); on = await showing(p);
      ok(on.length === 1 && on[0].n === "quiznotice", `putting it away brings up the quiz behind it ${at}: ${on.map(x => x.n)}`);
    } else ok(on.map(x => x.n).join() === "livenotice,quiznotice,updatebar" && on.every((x, i) => !i || x.t >= on[i - 1].b), `three notices stack, none over another ${at}`);
    ok(on.every(x => x.l >= 0 && x.r <= w && x.t >= 0 && x.b <= h), `they fit the screen ${at}`);
    ok(await p.evaluate(() => [...document.querySelectorAll(".lntext b, .lntext small")].every(e => e.scrollWidth <= e.clientWidth + 1)), `nothing in them is cut off sideways ${at}`);
    await p.waitForTimeout(100);
    ok(await p.evaluate(() => { const t = document.querySelector("#toast"); t.style.transition = "none"; t.textContent = "Saved to this device"; t.classList.add("on"); const a = t.getBoundingClientRect(); t.classList.remove("on"); t.style.transition = "";
      return [...document.querySelectorAll("#notices > *")].every(n => { const r = n.getBoundingClientRect(); return !r.height || a.bottom <= r.top || a.right <= r.left; }); }), `a toast is clear of them ${at}`);

    /* ----- Settings ----- */
    await tap(p, "#settingsBtn"); await p.waitForSelector("#sWipe");
    ok(!(await showing(p)).length, `they wait while Settings is open ${at}`);
    const names = await p.$$eval("#classes .cname", es => es.map(e => ({ v: e.value, cut: e.scrollWidth > e.clientWidth })));
    ok(names.length >= 2 && names.every(n => !n.cut), `each course's name in Settings can be read in full ${at}: ${names.map(n => n.v + (n.cut ? " (cut)" : ""))}`);
    if (await p.$("#devSwitch")) ok(!(await p.isVisible("#devDot")), `the DEV button is off the sheet's buttons ${at}`);
    if (phone) { const s = await small(p, ".sheet"); ok(!s.length, `everything in Settings has a 44px target ${at}` + (s.length ? ": " + s.join("; ") : "")); }
    await tap(p, "#sClose");
    ok((await showing(p)).length > 0, `and come back when it closes ${at}`);
    await p.evaluate(() => document.querySelectorAll("#notices > *").forEach(n => n.remove()));

    /* ----- targets on the other people screens ----- */
    if (phone) {
      const check = async (name, sel) => { const s = await small(p, sel); ok(!s.length, `everything in ${name} has a 44px target ${at}` + (s.length ? ": " + s.join("; ") : "")); };
      await tap(p, "#frBtn"); await p.waitForSelector(".frtabs"); await p.waitForTimeout(200); await check("Crew's leaderboard", "#friends");
      await tap(p, '[data-tab="crew"]'); await check("Crew", "#friends");
      await tap(p, '[data-profile^="m-"]'); await check("a profile", "#friends"); await tap(p, "[data-unprofile]");
      await tap(p, '[data-tab="crew"]'); await tap(p, "[data-invite]"); await p.waitForTimeout(100); await check("the invite", "#friends"); await tap(p, ".frclose");
      await tap(p, "#paletteBtn"); await p.waitForSelector(".themepop"); await check("Themes", ".themepop"); await p.keyboard.press("Escape");
      await tap(p, "#settingsBtn"); await p.waitForSelector("#sFeedback"); await tap(p, "#sFeedback"); await p.waitForSelector("#fbForm"); await check("Feedback", "#feedbackSheet"); await tap(p, "#fbClose");
      await p.evaluate(() => { location.hash = "#classes"; }); await p.waitForSelector("#bCode"); await check("Classes", ".binder-screen");
    }
    await ctx.close();
  };
  await Promise.all([["Chromium", chromium], ["WebKit", webkit]].map(async ([name, kind]) => {
    // CI installs Chromium only; WebKit runs wherever it's installed (npx playwright install webkit)
    if (name === "WebKit" && !require("fs").existsSync(kind.executablePath())) return console.log("(skipping WebKit: it isn't installed here)");
    const b = await kind.launch();
    await Promise.all([[1280, 800], [375, 667], [667, 375]].map(([w, h]) => run(name, b, w, h)));
    await b.close();
  }));
  console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\nnotices: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
