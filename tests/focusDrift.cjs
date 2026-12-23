/* Focus drift on a fake clock: the page hidden or the window blurred for 20 s, or no input for 90 s, during a focus
   block drops a Lost me here marker at the passage in view when attention left. Each signal fires at its threshold
   and not before; nothing in a break, while paused, outside Focus or with the option off; drifts close together merge
   and a passage is marked once; Undo removes the marker; the summary shows where, the exit ticket puts drift first;
   nothing about drift goes into the synced profile. The chip, the notices and a toast stack at the bottom without covering
   one another, and the chip waits while a card or sheet is open. Part of `npm test`. ENGINE=webkit runs it in Safari's engine. */
const pw = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const S = 1000, MIN = 60 * S;

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const tag = `(${w}px)`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce" });
    await ctx.addInitScript(() => {
      try { localStorage.setItem("liveboard-role", "student"); } catch {}
      // lets the test hide and show the page
      let vis = "visible";
      Object.defineProperty(document, "visibilityState", { get: () => vis, configurable: true });
      Object.defineProperty(document, "hidden", { get: () => vis === "hidden", configurable: true });
      window.__setVis = v => { vis = v; document.dispatchEvent(new Event("visibilitychange")); };
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(`${w}px pageerror: ${e.message}`));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await p.clock.install({ time: new Date("2026-11-18T15:00:00") });
    await p.goto(BASE); await p.waitForSelector("#dial"); await p.clock.runFor(2500);

    // a long note to read
    await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
    await p.waitForSelector("#editor .ProseMirror");
    await p.click("#editor .ProseMirror");
    for (let i = 1; i <= 40; i++) { await p.keyboard.insertText(`Paragraph ${i}: ${"the cell membrane controls what moves in and out of the cell. ".repeat(2)}`); if (i < 40) await p.keyboard.press("Enter"); }
    await p.clock.runFor(2 * S);

    const markers = () => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("markers").objectStore("markers").getAll(); q.onsuccess = () => res(q.result); }; }));
    const lost = async () => (await markers()).filter(m => !m.deleted && m.thread.some(t => t.from === "focus"));
    const settle = async () => { await p.clock.runFor(300); await p.waitForTimeout(60); await p.clock.runFor(300); };
    /** Scrolls so paragraph k sits on the reading line (a third of the way down the note). */
    const readAt = async k => { await p.evaluate(k => { const st = document.querySelector("#stage"), el = document.querySelectorAll("#editor .ProseMirror > p")[k - 1], box = st.getBoundingClientRect(); const line = box.top + Math.min(box.height, innerHeight - box.top) / 3; st.scrollTop += el.getBoundingClientRect().top - line + 4; }, k); await p.waitForTimeout(80); await settle(); };
    const poke = () => p.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
    /** Time passes with the student still active (input every 30 s). */
    const busy = async ms => { for (let t = 0; t < ms; t += 30 * S) { await p.clock.runFor(Math.min(30 * S, ms - t)); await poke(); } await settle(); };
    const hide = () => p.evaluate(() => window.__setVis("hidden"));
    const show = async () => { await p.evaluate(() => window.__setVis("visible")); await settle(); };
    const blur = () => p.evaluate(() => window.dispatchEvent(new Event("blur")));
    const refocus = async () => { await p.evaluate(() => window.dispatchEvent(new Event("focus"))); await settle(); };
    const startFocus = async (mins, opts = {}) => {
      await p.click("#focusBtn"); await p.waitForSelector("#fStart");
      await p.click(`[data-mode="${opts.cycles ? "cycles" : "block"}"]`);
      await p.fill("#fMinsIn", String(mins));
      if (opts.cycles) { while (await p.textContent("#fRounds") !== "2") await p.click("#fRoundsDown"); }
      const on = await p.isChecked("#fDrift"); if (on !== (opts.drift !== false)) await p.click("#fDrift");
      if (opts.open) await p.evaluate(() => document.querySelectorAll("#fQuiet:checked, #fHold:checked").forEach(e => e.click())); // the whole screen stays, and notices show
      await p.click("#fStart"); await p.waitForSelector(".fcback", { state: "detached" }); await settle();
    };

    // outside Focus: nothing
    await readAt(3); await p.clock.runFor(3 * MIN); await poke(); await settle();
    await hide(); await p.clock.runFor(MIN); await show();
    ok((await lost()).length === 0, `nothing is noticed outside Focus ${tag}`);

    // the option: on by default, with the privacy line
    await p.click("#focusBtn"); await p.waitForSelector("#fDrift");
    ok(await p.isChecked("#fDrift") && /nothing else about drift leaves it/.test(await p.textContent(".fcdrift .fcprivacy")), `Notice drift is on by default and says what stays on the device ${tag}`);
    await p.keyboard.press("Escape"); await p.waitForSelector(".fcback", { state: "detached" });

    // a regular marker placed during the session, before any drift
    await startFocus(60, { open: true });
    await readAt(3);
    await p.dblclick("#editor .ProseMirror > p:nth-child(3)", { position: { x: 30, y: 8 } }); await settle();
    await p.click(".floatbtn.place"); await p.waitForSelector(".mws"); await p.keyboard.press("Escape"); await settle();
    const regular = (await markers()).filter(m => !m.deleted && /^Paragraph|^\w+$/.test(m.text) && !m.thread.some(t => t.from === "focus"));
    ok(regular.length === 1, `a marker placed by hand during the session (${regular.map(m => m.text)}) ${tag}`);

    // idle: 89 s is not a drift, 90 s is, and it lands where the reader was at the last input
    await readAt(5); await p.clock.runFor(89 * S); await poke(); await settle();
    ok((await lost()).length === 0 && !(await p.$(".driftchip")), `89 s without input is not a drift ${tag}`);
    await readAt(8); await p.clock.runFor(90 * S); await readAt(15);
    let L = await lost();
    ok(L.length === 1 && /^Paragraph 8:/.test(L[0].text), `90 s without input drops Lost me here at the passage read last (${L.map(m => m.text.slice(0, 12))}) ${tag}`);
    ok(L[0]?.thread.at(-1).text === "◌ Lost me here" && L[0]?.understanding === "unresolved", `it is the ordinary Lost me here marker, tagged from Focus ${tag}`);
    ok(await p.isVisible(".driftchip") && /Marked where you drifted/.test(await p.textContent(".driftchip")) && (await p.getAttribute(".driftchip", "role")) === "status", `coming back shows a quiet chip, announced politely ${tag}`);
    ok(!(await p.$(".mws:not(.closing)")) && !(await p.$("[role=dialog][aria-modal=true]")), `no modal opens ${tag}`);
    // one stack at the bottom: a toast, a page-done card or a lesson notice that shows while the chip is up sits above it
    // (the tray picks the notice up first, as it does in the app)
    const stacked = await p.evaluate(async () => {
      const t = document.querySelector("#toast"); t.style.transition = "none"; t.textContent = "Saved"; t.classList.add("on");
      const pd = document.createElement("div"); pd.className = "pagedone"; pd.style.animation = "none"; pd.innerHTML = "<div><b>Page complete!</b><span>Notes</span></div>"; document.body.appendChild(pd);
      const chip = document.querySelector(".driftchip").getBoundingClientRect(), r = [t, pd].map(e => e.getBoundingClientRect());
      pd.remove(); t.classList.remove("on");
      const ln = document.createElement("aside"); ln.className = "livenotice"; ln.style.animation = "none"; ln.textContent = "Live now"; document.body.appendChild(ln);
      await new Promise(r => setTimeout(r, 0));
      r.push(ln.getBoundingClientRect()); const trayed = ln.parentElement.id === "notices"; ln.remove(); t.style.transition = "";
      return [...r.map(b => b.height > 0 && b.bottom <= chip.top + 1), trayed];
    });
    await p.waitForTimeout(100);
    ok(stacked.every(Boolean), `a toast, a page-done card and a lesson notice sit above the chip, not behind it (${stacked}) ${tag}`);
    // the notices move up for the chip once, as one, and a toast clears them both
    for (const [vw, vh] of w > 600 ? [[w, h]] : [[375, 667], [667, 375], [w, h]]) {
      await p.setViewportSize({ width: vw, height: vh }); await p.waitForTimeout(100);
      const pile = await p.evaluate(async () => {
        const add = (cls, b) => { const n = document.createElement("aside"); n.className = cls; n.style.animation = "none"; n.innerHTML = `<i></i><div class="lntext"><small>AP Biology</small><b>${b}</b><span>Ms. Rivera started it</span></div><button class="btn primary">Join</button><button class="lnx">×</button>`; document.body.appendChild(n); return n; };
        const made = [add("updatebar", "A new version is ready"), add("livenotice quiznotice", "Membranes check"), add("livenotice", "How membranes choose")];
        const t = document.querySelector("#toast"); t.style.transition = "none"; t.textContent = "Tap where the marker goes"; t.classList.add("on");
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 60)));
        const box = e => e.getBoundingClientRect(), chip = box(document.querySelector(".driftchip")), tray = box(document.querySelector("#notices")), live = made[2], L = box(live), T = box(t);
        const out = { shows: getComputedStyle(live).visibility === "visible" && L.height > 0, chip: getComputedStyle(document.querySelector(".driftchip")).visibility === "visible", inTray: Math.round(L.top - tray.top), gap: Math.round(chip.top - tray.bottom), toast: made.every(n => { const r = box(n); return getComputedStyle(n).visibility !== "visible" || T.bottom <= r.top || T.right <= r.left; }), clear: T.bottom <= chip.top, top: Math.round(T.top) };
        made.forEach(n => n.remove()); t.classList.remove("on"); t.style.transition = "";
        return out;
      });
      ok(pile.shows && pile.chip && !pile.inTray && pile.gap >= 6 && pile.gap <= 24 && pile.toast && pile.clear && pile.top >= 0, `with the chip up the notices rise once, and a toast covers neither at ${vw}x${vh} ${JSON.stringify(pile)}`);
    }

    // an open card or sheet keeps its controls: the chip waits, with the time it had left, and Undo still works after
    const chipShows = () => p.evaluate(() => { const c = document.querySelector(".driftchip"); return !!c && getComputedStyle(c).visibility === "visible"; });
    const covered = sel => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".driftchip"); }).map(e => e.id || e.textContent.trim().slice(0, 20)), sel);
    for (const [vw, vh] of w > 600 ? [[w, h]] : [[667, 375], [375, 667]]) {
      await p.setViewportSize({ width: vw, height: vh }); await p.waitForTimeout(100);
      await p.evaluate(id => document.querySelector(`#editor .pin[data-pin="${id}"]`).click(), regular[0].id); await p.waitForSelector(".mws"); await settle();
      const c1 = await covered(".mws :is(button, textarea)"), s1 = await chipShows();
      await p.clock.runFor(20 * S);
      await p.keyboard.press("Escape"); await p.waitForSelector(".mws", { state: "detached" }); await settle();
      ok(!s1 && !c1.length && await chipShows(), `the chip waits while a marker's card is open and comes back after at ${vw}x${vh} (${c1.join(", ") || "nothing covered"})`);
      await p.evaluate(() => document.querySelector("#settingsBtn").click()); await p.waitForSelector("#sClose"); await settle();
      const c2 = await covered(".sheet :is(button, input, select, label)"), s2 = await chipShows();
      await p.clock.runFor(20 * S);
      await p.evaluate(() => document.querySelector("#sClose").click()); await p.waitForSelector("#sClose", { state: "detached" }); await settle();
      ok(!s2 && !c2.length && await chipShows(), `and while Settings is open at ${vw}x${vh} (${c2.join(", ") || "nothing covered"})`);
      // and every menu on the top line and the note, down to its last row, one straight after the other
      const bad = [];
      for (const [btn, pop, what] of [["#rvBtn", ".rvpop", "Review"], ["#paletteBtn", ".themepop", "the theme picker"], ["#moreBtn", "#noteMenu", "the note's menu"], ["#markTools", "#markMenu", "the tools menu"], ["#courseBtn", "#courseList", "the course list"]]) {
        await p.evaluate(b => document.querySelector(b).click(), btn); await p.waitForSelector(pop); await settle();
        await p.evaluate(s => { const m = document.querySelector(s); m.scrollTop = m.scrollHeight; }, pop);
        const c3 = await covered(`${pop} :is(button, [role=option])`), s3 = await chipShows();
        if (s3 || c3.length) bad.push(`${what}: ${c3.join(", ") || "the chip shows"}`);
      }
      await p.evaluate(() => document.querySelector("#courseBtn").click()); await settle();
      ok(!bad.length && await chipShows(), `and while a menu is open at ${vw}x${vh} (${bad.join("; ") || "nothing covered"})`);
    }
    await p.setViewportSize({ width: w, height: h });

    // Undo
    await p.click(".driftchip .driftundo"); await settle();
    ok((await lost()).length === 0 && !(await p.$(`#editor .pin[data-pin="${L[0].id}"]`)), `Undo removes the marker and its dot ${tag}`);
    await p.clock.runFor(3 * S);

    // hidden: 19 s is not, 20 s is, placed where it was when the page was hidden
    await busy(2.5 * MIN);
    await readAt(12); await hide(); await p.clock.runFor(19 * S); await show();
    ok((await lost()).length === 0, `the page hidden for 19 s is not a drift ${tag}`);
    await hide(); await readAt(22); await p.clock.runFor(20 * S); await show();
    L = await lost();
    ok(L.length === 1 && /^Paragraph 12:/.test(L[0].text), `hidden for 20 s drops a marker where you were when it was hidden, not where you came back (${L.map(m => m.text.slice(0, 13))}) ${tag}`);

    const up = await chipShows(); await p.clock.runFor(9 * S);
    ok(up && !(await p.$(".driftchip")), `left alone, the chip goes after a few seconds ${tag}`);

    // merge: another slip within two minutes is the same drift
    await busy(30 * S); await readAt(25); await blur(); await p.clock.runFor(40 * S); await refocus();
    ok((await lost()).length === 1, `a second slip soon after is merged into the first ${tag}`);
    // one per passage
    await busy(2.5 * MIN); await readAt(12); await blur(); await p.clock.runFor(30 * S); await refocus();
    ok((await lost()).length === 1, `a passage is marked once per session ${tag}`);
    // blur: 19 s is not, 20 s is
    await busy(2.5 * MIN); await readAt(18); await blur(); await p.clock.runFor(19 * S); await refocus();
    ok((await lost()).length === 1, `the window blurred for 19 s is not a drift ${tag}`);
    await blur(); await p.clock.runFor(20 * S); await refocus();
    L = await lost();
    ok(L.length === 2 && L.some(m => /^Paragraph 18:/.test(m.text)), `the window blurred for 20 s is ${tag}`);

    // paused: nothing
    await busy(2.5 * MIN);
    await p.click("#focusBtn"); await p.waitForSelector("#fPause"); await p.click("#fPause"); await p.keyboard.press("Escape");
    await readAt(30); await p.clock.runFor(3 * MIN); await hide(); await p.clock.runFor(MIN); await show(); await poke(); await settle();
    ok((await lost()).length === 2, `nothing is noticed while paused ${tag}`);
    await p.click("#focusBtn"); await p.waitForSelector("#fPause"); await p.click("#fPause");

    // the summary: where you drifted, and the exit ticket with drift first
    await p.click("#fEnd"); await p.waitForSelector(".sessiondone"); await settle();
    const dots = await p.$$eval(".sessiondone .driftdot", ds => ds.map(d => Number(getComputedStyle(d).getPropertyValue("--at"))));
    ok(/Where you drifted/.test(await p.textContent(".sessiondone")) && dots.length === 2 && dots.every(x => x > 0 && x < 1) && /2 times/.test(await p.textContent(".driftcount")), `the summary shows where in the note you drifted (${dots.map(x => x.toFixed(2))}) ${tag}`);
    ok(await p.$eval(".sessiondone", e => e.getBoundingClientRect().right <= innerWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), `the summary fits the screen ${tag}`);
    await p.click(".sessiondone .driftdot"); await p.waitForSelector(".mws"); await settle();
    ok(true, `a dot opens its passage ${tag}`);
    await p.keyboard.press("Escape"); await settle();
    const exitN = Number((await p.textContent("#sdGo")).match(/\d+/)[0]);
    await p.click("#sdGo"); await p.waitForSelector(".rscard"); await settle();
    const first = await p.textContent(".rscard");
    ok(exitN === 3 && /drifted/.test(first), `the exit ticket starts with the drift passages, then the rest (${exitN} in it: ${first.replace(/\s+/g, " ").slice(0, 80)}) ${tag}`);
    await p.keyboard.press("Escape"); await settle();

    // nothing about drift in the synced profile or the Focus log
    const meta = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("meta").objectStore("meta").getAll(); q.onsuccess = () => res(JSON.stringify(q.result)); }; }));
    ok(!/drift/i.test(meta) && /focusLog/.test(meta), `nothing about drift is written to the profile or the Focus log ${tag}`);

    // a break: nothing; the option off: nothing
    const before = (await lost()).length;
    if (!/#note-/.test(await p.evaluate(() => location.hash))) { await p.goBack(); await p.waitForSelector("#editor .ProseMirror"); await settle(); }
    await startFocus(1, { cycles: true });
    await busy(1 * MIN + 5 * S);
    ok(/^Break/.test(await p.textContent("#focusBtn .fbt")), `a break started ${tag}`);
    await readAt(33); await p.clock.runFor(3 * MIN); await hide(); await p.clock.runFor(40 * S); await show(); await poke(); await settle();
    ok((await lost()).length === before, `nothing is noticed in a break ${tag}`);
    await p.click("#focusBtn"); await p.waitForSelector("#fEnd"); await p.click("#fEnd"); await p.waitForSelector(".sessiondone");
    await p.click(".sessiondone #sdNo"); await settle();

    await startFocus(30, { drift: false });
    await readAt(36); await p.clock.runFor(3 * MIN); await poke(); await settle(); await hide(); await p.clock.runFor(MIN); await show();
    ok((await lost()).length === before, `with Notice drift off nothing is noticed ${tag}`);
    await p.click("#focusBtn"); await p.waitForSelector("#fEnd"); await p.click("#fEnd"); await p.waitForSelector(".sessiondone");
    ok(!(await p.$(".sessiondone .driftstrip")), `and the summary has no drift strip ${tag}`);
    await p.click("#focusBtn"); await p.waitForSelector("#fDrift");
    ok(!(await p.isChecked("#fDrift")), `the option is remembered ${tag}`);
    await ctx.close();
  }
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failure(s):\n` + errs.join("\n")); process.exit(1); }
  console.log("\nfocus drift: all passed");
})().catch(e => { console.error(e); process.exit(1); });
