// Regression checks for reported bugs and the marker features built on them.
// Usage: npx vite preview --port 4173 & node tests/regressions.cjs
const { chromium } = require("playwright");
const BASE = process.env.BASE || "http://localhost:4173";

/** Marks today's automatic recall as already shown, so it doesn't open over what a check is looking at. */
const noAutoRecall = () => { try { const d = new Date(); localStorage.setItem("lb-recall-auto", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); } catch {} };
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const ok = (c, msg) => { if (c) console.log("ok  ", msg); else errs.push(msg); };
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); } catch {} }); // the role picker is covered on its own
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.request().method() === "GET"
    ? r.fulfill({ json: { ai: true, model: "mock" } })
    : r.fulfill({ json: { sources:[{field:"passage",quote:r.request().postDataJSON().passage}], kind: "insert", type: "explain", markdown: "Inserted explanation for testing.", recall: { q: "Mock question?", a: "Mock answer." } } }));
  const home = async () => { await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(400); };
  const select = async (re, chars = 16) => {
    await p.evaluate(({ src, n }) => {
      const r = new RegExp(src);
      const para = [...document.querySelectorAll("#editor p")].find(x => r.test(x.textContent) && !x.querySelector(".pin"));
      const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      const t = walker.nextNode();
      const range = document.createRange(); range.setStart(t, 0); range.setEnd(t, Math.min(n, t.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(range);
      document.querySelector("#editor .ProseMirror").focus();
    }, { src: re.source, n: chars });
    await p.waitForTimeout(200);
  };

  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.waitForTimeout(600);

  /* 1. A marker-only note survives leaving it */
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
  await p.waitForSelector("#editor .ProseMirror");
  await p.click("#dropBtn");
  const wb = await p.locator("#ewrap").boundingBox();
  await p.mouse.click(wb.x + 120, wb.y + 60);
  await p.waitForSelector(".mws #wDraft");
  await p.fill("#wDraft", "Mitochondrial thought kept only inside a marker");
  await p.click("#wKeep");
  await p.waitForTimeout(300);
  await p.keyboard.press("Escape");
  await home();
  await p.keyboard.press("Control+k");
  await p.fill("#qIn", "kept only inside");
  await p.waitForTimeout(150);
  ok((await p.$$(".qrow2[data-m]")).length === 1, "1 · an untitled note with only marker writing is kept");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".mws");
  ok(true, "search opens the marker in its note");
  await p.keyboard.press("Escape");

  /* Set up a lecture-style note with two text markers */
  await home();
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
  await p.waitForSelector("#editor .ProseMirror");
  await p.fill("#ptitle", "Regression lecture");
  await p.click("#editor .ProseMirror");
  await p.keyboard.type("The derivative of x^2 is 2x for every real x.");
  await p.keyboard.press("Enter");
  await p.keyboard.type("Glycolysis happens first, then the citric acid cycle.");
  await p.waitForTimeout(300);
  await select(/derivative/, 22);
  await p.click(".floatbtn.place");
  await p.waitForSelector(".mws");
  await p.fill('#mIn','Explain using my note'); await p.click('#aGo');
  await p.waitForSelector('.answer-sources');
  ok((await p.textContent('.answer-sources summary')).includes('Quoted from your note'),'AI response exposes its source quotes');
  const chips = await p.$$eval(".sugg button", bs => bs.map(x => x.textContent));
  ok(chips.includes("Show the steps"), `contextual actions fit math (${chips.slice(0, 3).join(", ")})`);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);
  await select(/Glycolysis/, 30);
  await p.click(".floatbtn.place");
  await p.waitForSelector(".mws");
  const chips2 = await p.$$eval(".sugg button", bs => bs.map(x => x.textContent));
  ok(chips2.includes("Turn into numbered steps"), `contextual actions fit a process (${chips2.slice(0, 2).join(", ")})`);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);

  /* 2. Editing a marked passage updates the marker */
  await p.evaluate(() => {
    const mk = document.querySelector("#editor .mk");
    const t = mk.firstChild;
    const r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 4);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    document.querySelector("#editor .ProseMirror").focus();
  });
  await p.keyboard.type("first ");
  await p.waitForTimeout(900);
  await p.locator("#editor .pin").first().click();
  await p.waitForSelector(".mws blockquote");
  const quote = await p.textContent(".mws .wsanchor blockquote");
  ok(/The first derivative/.test(quote), `marker follows edits to its passage (“${quote.trim().slice(0, 32)}…”)`);

  ok((await p.textContent('.answer-sources summary')).includes('Source changed'),'editing the source flags the older AI answer');

  /* 4. Delayed saves stay with their marker */
  await p.click("[data-tab='recall']");
  await p.fill("#rcQ", "Question typed into marker one");
  await p.locator("#editor .pin").nth(1).dispatchEvent("click"); // switch before the delayed save fires
  await p.waitForTimeout(700);
  await p.click("[data-tab='recall']");
  const q2 = await p.inputValue("#rcQ");
  ok(!/marker one/.test(q2), "a pending save doesn't leak into the next marker");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);
  await p.locator("#editor .pin").first().click();
  await p.waitForSelector(".mws");
  await p.click("[data-tab='recall']");
  ok((await p.inputValue("#rcQ")) === "Question typed into marker one", "the pending save lands on the marker it was typed into");

  /* 5. Precise math */
  await p.click("[data-tab='calc']");
  await p.fill("#cIn", "9007199254740993 - 9007199254740992");
  await p.click("#cForm button");
  await p.waitForFunction(() => /=\s*\S/.test(document.querySelector("#cOut")?.textContent || ""), null, { timeout: 8000 }).catch(() => {}); // the math engine loads on first use
  ok(/=\s*1$/.test((await p.textContent("#cOut")).trim()), `large-integer subtraction is right (${(await p.textContent("#cOut")).trim()})`);

  /* Traceable writing: output reopens its marker and keeps versions */
  await p.click("[data-tab='ask']");
  await p.fill("#mIn", "explain this");
  await p.click("#aGo");
  await p.waitForSelector(".mout");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);
  await p.click(".mout [data-act='keep']");
  await p.waitForTimeout(900);
  await p.evaluate(() => {
    const t = document.querySelector("#editor .mout .moutbody p").firstChild;
    const r = document.createRange(); r.setStart(t, t.length); r.setEnd(t, t.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    document.querySelector("#editor .ProseMirror").focus();
  });
  await p.keyboard.type(" Edited by me.");
  await p.waitForTimeout(1000);
  await p.hover("#editor .mout");
  await p.click("#editor .mout .moutsrc");
  await p.waitForSelector(".mws .written");
  ok(/2 versions/.test(await p.textContent(".mws .written")), "writing reopens its marker and keeps its versions");
  await p.click(".wrevs summary");
  await p.click("[data-restore]");
  await p.waitForTimeout(300);
  ok(!/Edited by me/.test(await p.textContent("#editor .mout")), "an earlier version can be restored");

  /* Multi-marker study guide */
  await p.click("[data-tab='related']");
  const opt = await p.$$eval("#rSel option", os => os.map(o => o.value).filter(Boolean));
  await p.selectOption("#rSel", opt[0]);
  await p.click("#rLink");
  await p.waitForSelector("#rGuide");
  await p.click("#rGuide");
  await p.waitForFunction(() => /Study guide/.test(document.querySelector("#ptitle")?.value || ""));
  await p.waitForTimeout(500);
  ok((await p.$$("#editor .pin")).length >= 2, "study guide gets a section per connected point");
  ok((await p.$$(".stringtag")).length >= 2, "each section links back to its point");

  // Light and dark: the header button flips the theme, the choice survives a reload, and Settings can hand it back to the device.
  const themeOf = () => p.evaluate(() => ({ attr: document.documentElement.getAttribute("data-theme"), desk: getComputedStyle(document.documentElement).getPropertyValue("--desk").trim() }));
  const before = await themeOf();
  await p.click("#themeBtn");
  const flipped = await themeOf();
  ok(flipped.attr && flipped.desk !== before.desk, `theme button switches light and dark (${before.desk} → ${flipped.desk})`);
  await p.reload(); await p.waitForSelector("#themeBtn");
  ok((await themeOf()).attr === flipped.attr, "the theme choice is remembered on this device");
  await p.waitForFunction(() => !!document.querySelector("#paletteBtn")?.onclick); // the header's buttons work once the app has started
  await p.click("#paletteBtn"); await p.waitForSelector('.themepop [data-theme-pick="system"]');
  await p.click('.themepop [data-theme-pick="system"]');
  ok((await themeOf()).attr === null, "Themes can set it back to match the device");

  // The morning line and the learning map: where to recall from is a word in the heading, and the chart under the dial
  // opens into a full map with an overall summary, then folds away again.
  await p.keyboard.press("Escape");
  await p.goto(BASE); await p.waitForSelector("#mapOpen");
  await p.waitForTimeout(3300); // the dial's 3D rise (2.8s)
  ok(!(await p.$("#dial.intro3d")), "the dial's opening animation finishes and hands back to the flat dial");
  await p.click("#scopeBtn"); await p.click(".scope button[data-s='week']");
  const scoped = await p.waitForFunction(() => /this week/.test(document.querySelector("#scopeBtn")?.textContent || ""), null, { timeout: 4000 }).then(() => true, () => false);
  ok(scoped, "the recall scope is chosen from the heading");
  await p.click("#scopeBtn"); await p.click(".scope button[data-s='due']");
  await p.click("#mapOpen"); await p.waitForSelector("#mapView .mapmark");
  ok((await p.$$("#mapView .mapmark")).length >= 2 && /still open|all settled/.test(await p.textContent("#mapSum")) && (await p.$$("#mapView .mapcourse")).length >= 1, "the small garden opens into the learning map with every marker and a summary");
  await p.waitForTimeout(700); // the map unfolding
  await p.evaluate(() => document.querySelector("#mapView .mapnote-hit").click()); await p.waitForSelector("#mapView .mapnote.on", { state: "attached" });
  ok(await p.isVisible("#mapBack") && (await p.$$("#mapView .mapnote.on .mapwords")).length >= 1, "tapping a plant opens its note's markers to read");
  await p.keyboard.press("Escape"); // steps back to the whole map
  await p.keyboard.press("Escape");
  await p.waitForSelector("#mapView", { state: "detached" });
  ok(true, "Escape closes the map");
  await p.click("#mapOpen"); await p.waitForSelector("#mapView .mapmark");
  await p.waitForTimeout(900);
  await p.evaluate(() => document.querySelector("#mapView .mapnote-hit").click()); await p.waitForSelector("#mapView .mapnote.on", { state: "attached" });
  await p.waitForTimeout(600); // walking up to it
  await p.click("#mapView .mapnote.on .mapmark", { force: true });
  await p.waitForSelector(".mws");
  ok(!(await p.$("#mapView")), "a marker on the map opens its marker in its note");

  // The marker's Write box is a real writing space (it used to collapse to a sliver), and the count under it follows along.
  ok((await p.evaluate(() => document.querySelector("#wDraft")?.getBoundingClientRect().height || 0)) >= 150 || (await p.click('.wstabs [data-tab="write"]').then(() => p.evaluate(() => document.querySelector("#wDraft").getBoundingClientRect().height))) >= 150, "the Write box is tall enough to write in");
  await p.click('.wstabs [data-tab="write"]');
  await p.fill("#wDraft", "three small words");
  ok(/3 words/.test(await p.textContent("#wCount")), "the Write box counts words as you type");
  await p.fill("#wDraft", "");
  await p.click('.wstabs [data-tab="recall"]');
  ok(await p.evaluate(() => !!document.querySelector(".wstabs .tabink") && document.querySelector('.wstabs [aria-selected="true"]').dataset.tab === "recall"), "switching tabs moves the highlight to the new tab");
  // the marker is the toolbox: every tool on one arc, the one in use turned to the middle
  const tools = await p.$$eval(".mws .toolarc [data-tab]", bs => bs.map(b => b.textContent.trim()));
  ok(["Ask", "Write", "New page", "Calculate", "Draw", "Format", "Quiz me", "Link", "Focus", "Journey"].every(t => tools.includes(t)), "a marker carries every tool: " + tools.join(", "));
  await p.click('.mws .toolarc [data-tab="focus"]'); await p.waitForTimeout(700);
  const centred = await p.evaluate(() => { const n = document.querySelector(".mws .toolarc"), b = n.querySelector('[aria-selected="true"]'), nr = n.getBoundingClientRect(), br = b.getBoundingClientRect(); return Math.abs((br.left + br.width / 2) - (nr.left + nr.width / 2)); });
  ok(centred < 12, `the tool in use turns to the middle of the arc (${Math.round(centred)}px off)`);
  await p.click('.mws .toolarc [data-tab="format"]'); await p.waitForTimeout(500);
  const enabled = await p.$$eval(".fmtgrid [data-fmt]:not([disabled])", bs => bs.length);
  if (enabled) {
    await p.click('.fmtgrid [data-fmt="heading"]'); await p.waitForTimeout(300);
    ok(await p.evaluate(() => { const id = document.querySelector(".mws")?.dataset.mid, pin = document.querySelector(`#editor [data-pin="${id}"]`); return !!pin?.closest("h1, h2, h3"); }), "Format → Heading turns the marked passage into a heading");
    await p.click('.fmtgrid [data-fmt="plain"]'); await p.waitForTimeout(200);
  } else ok(true, "Format is off for a marker that isn't on a passage");
  await p.keyboard.press("Escape");

  // Under the dial: resting on a marker card peeks inside it, and the peek opens the marker.
  await p.goto(BASE); await p.waitForSelector(".fcard"); await p.waitForTimeout(2200);
  await p.evaluate(() => document.querySelector(".fcards").scrollIntoView({ block: "center" }));
  await p.hover(".fcard");
  await p.waitForSelector("#fpeek");
  ok(/Open marker/.test(await p.textContent("#fpeek")), "hovering a marker card shows a peek of the marker");
  await p.click("#fpeek .ptop");
  await p.waitForSelector(".mws");
  ok(!(await p.$("#fpeek")) && /#note-/.test(await p.evaluate(() => location.hash)), "clicking the peek opens the marker in its note");
  await p.keyboard.press("Escape");

  // Capture confusion without leaving the lecture; keep a correction and compare across markers.
  await home();
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
  await p.waitForSelector("#editor .ProseMirror");
  await p.click("#editor .ProseMirror");
  await p.keyboard.type("Velocity and acceleration are not the same.");
  await p.click("#moreBtn"); await p.click("#captureLost");
  await p.waitForSelector("#editor .pin");
  ok(!(await p.$(".mws:not(.closing)")), "Lost me here captures a point without interrupting note taking");
  await p.click("#editor .pin");
  await p.click('[data-tab="journey"]');
  ok((await p.textContent(".thoughttrail")).includes("Lost me here"), "confusion appears in the marker journey");
  await p.fill("#thoughtBefore", "I thought a moving object always accelerates.");
  await p.fill("#thoughtAfter", "Acceleration changes velocity; constant velocity has zero acceleration.");
  await p.waitForFunction(() => document.querySelector('.mws .saved')?.textContent.includes('Journey draft saved'));
  await p.click('[data-understanding="working"]');
  await p.waitForFunction(()=>document.querySelector('[data-understanding="working"]')?.getAttribute('aria-pressed')==='true');
  await p.reload(); await p.waitForSelector("#editor .pin");
  await p.click("#editor .pin"); await p.click('[data-tab="journey"]');
  ok((await p.inputValue('#thoughtBefore')).includes('always accelerates') && (await p.inputValue('#thoughtAfter')).includes('zero acceleration'), 'unfinished Journey drafts survive a reload');
  ok(await p.getAttribute('[data-understanding="working"]','aria-pressed') === 'true', 'understanding progress survives a reload');
  await p.click('#journeyForm button');
  await p.waitForSelector(".thoughtshift");
  await p.reload(); await p.waitForSelector("#editor .pin");
  await p.click("#editor .pin"); await p.click('[data-tab="journey"]');
  ok(await p.getAttribute('[data-understanding="understood"]','aria-pressed') === 'true' && (await p.inputValue('#thoughtBefore')) === '', 'a breakthrough completes understanding and clears its durable draft');
  ok((await p.textContent(".thoughtshift")).includes("zero acceleration"), "both sides of a breakthrough survive a reload");
  await p.click("#mCompare");
  await p.selectOption("#comparePick", {index:1});
  ok((await p.textContent("#compareA")).includes("Velocity") && (await p.textContent("#compareB")).trim().length>0, "comparison shows two distinct markers");
  await p.keyboard.press("Escape");
  ok(!(await p.$(".compareveil")) && !!(await p.$(".mws:not(.closing)")), "Escape closes comparison and leaves the marker open");
  await p.keyboard.press("Escape");

  await p.keyboard.press('Control+k'); await p.fill('#qIn','Velocity');
  await p.check('#qUnresolved');
  ok(await p.locator('.qrow2[data-m]').count()===0,'unfinished filter excludes understood markers');
  await p.uncheck('#qUnresolved');
  ok(await p.locator('.qrow2[data-m]').count()===1,'all-marker search still finds the understood point');
  await p.keyboard.press('Escape');

  // Scale: a folder holding far more than the dial shows opens into a shelf of everything, searchable.
  await p.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("liveboard"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = await new Promise(res => { const r = db.transaction("notes").objectStore("notes").getAll(); r.onsuccess = () => res(r.result); });
    const base = all.find(n => !n.deleted), now = Date.now(), tx = db.transaction("notes", "readwrite"), st = tx.objectStore("notes");
    for (let i = 0; i < 240; i++) { const at = now - (1.5 + (i % 50) / 10) * 864e5; st.put({ ...base, id: "bulk-" + i, title: (i === 7 ? "Needle in the stack" : "Bulk note " + i), openedAt: at, updatedAt: at, createdAt: at }); }
    await new Promise(res => { tx.oncomplete = res; });
  });
  await p.goto(BASE); await p.waitForSelector("#folders .folder:not(.loose)"); await p.waitForTimeout(2300);
  const dialItems = (await p.$$("#folders .folder")).length;
  ok(dialItems <= 8, `240 extra notes still make at most 8 things on the dial (${dialItems})`);
  const wk = await p.evaluate(() => [...document.querySelectorAll("#folders .folder:not(.loose)")].findIndex(f => /This week/.test(f.textContent)));
  { const bx = await (await p.$$("#folders .folder:not(.loose)"))[wk].boundingBox(); await p.mouse.click(bx.x + bx.width / 2, bx.y + bx.height * 0.88); } // select the folder by its front, below its files
  await p.waitForTimeout(500);
  if (!(await p.$("#shelf"))) { // the click landed beside the folder's own See all pill: use the hub's instead
    await p.mouse.move(4, 300);
    await p.waitForSelector("#hubAll");
    await p.click("#hubAll");
  }
  await p.waitForSelector("#shelf .snote");
  ok(/24\d/.test(await p.textContent("#shelfN")) && (await p.$$("#shelf .snote")).length === 120, "See all opens a shelf of the whole folder, drawn a screenful at a time");
  await p.fill("#shelfQ", "needle");
  await p.waitForFunction(() => document.querySelectorAll("#shelf .snote").length === 1);
  await p.click("#shelf .snote");
  await p.waitForSelector("#ptitle");
  ok((await p.inputValue("#ptitle")) === "Needle in the stack" && !(await p.$("#shelf")), "searching the shelf finds one note among hundreds and opens it");

  // A study session: start the timer, mark something, end it, and the exit ticket quizzes exactly what was marked.
  await p.goto(BASE); await p.waitForSelector("#focusBtn"); await p.waitForTimeout(2300);
  await p.click("#focusBtn"); await p.click('[data-min="15"]'); await p.click("#fStart");
  ok(/^1[45]:\d\d$/.test((await p.textContent("#focusBtn .fbt")).trim()), "starting a study session shows the countdown in the header");
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
  await p.waitForSelector("#editor .ProseMirror");
  await p.fill("#ptitle", "Session note");
  await p.click("#editor .ProseMirror");
  await p.keyboard.type("Osmosis moves water across a membrane toward the side with more solute.");
  await p.waitForTimeout(300);
  await select(/Osmosis/, 20);
  await p.click(".floatbtn.place");
  await p.waitForSelector(".mws");
  await p.waitForTimeout(700);

  // The marker card resizes from its sides and corners, remembers the size, and springs back on a double-click.
  const cardBox = () => p.evaluate(() => { const r = document.querySelector(".mws").getBoundingClientRect(); return { x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height) }; });
  const b0 = await cardBox();
  const vw = await p.evaluate(() => innerWidth);
  const west = b0.x > vw - (b0.x + b0.w), grabX = west ? b0.x + 3 : b0.x + b0.w - 3, dirX = west ? -1 : 1; // pull whichever side has more room
  await p.mouse.move(grabX, b0.y + b0.h / 2); await p.mouse.down();
  await p.mouse.move(grabX + dirX * 90, b0.y + b0.h / 2, { steps: 5 });
  const mid = await p.evaluate(() => { const c = document.querySelector(".mws"); return { on: c.classList.contains("resizing"), lit: !!c.querySelector(".wsresize.pulling"), chip: c.querySelector(".wssize")?.textContent || "" }; });
  ok(mid.on && mid.lit && /\d+ × \d+/.test(mid.chip), `while pulling, the edge lights up and the card shows its size (${mid.chip})`);
  await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector(".mws").classList.contains("resizing"), null, { timeout: 4000 });
  const b1 = await cardBox();
  ok(Math.abs(b1.w - (b0.w + 90)) <= 3, `pulling a side of the marker card resizes it (${b0.w} → ${b1.w})`);
  const kept = JSON.parse(await p.evaluate(() => localStorage.getItem("lb-card-size")) || "{}");
  ok(Math.abs((kept.width || 0) - b1.w) <= 1, `the card remembers its size on this device (${kept.width})`);
  // pulled far past its smallest size it gives a little, then snaps back to the smallest size on release
  const gx = west ? b1.x + 3 : b1.x + b1.w - 3;
  await p.mouse.move(gx, b1.y + b1.h / 2); await p.mouse.down();
  await p.mouse.move(gx - dirX * 900, b1.y + b1.h / 2, { steps: 6 }); await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector(".mws").classList.contains("resizing"), null, { timeout: 4000 });
  ok((await cardBox()).w === 320, `the card can't be pulled smaller than its minimum (${(await cardBox()).w})`);
  await p.dblclick(".mws .wsresize-s");
  await p.waitForTimeout(150);
  await p.waitForFunction(() => !document.querySelector(".mws").classList.contains("resizing"), null, { timeout: 4000 });
  const b2 = await cardBox(), keptAfter = await p.evaluate(() => localStorage.getItem("lb-card-size"));
  ok(b2.w === b0.w && keptAfter === null, `double-clicking a side springs the card back to its standard size (${b2.w}, ${keptAfter})`);
  await p.keyboard.press("Escape");

  // The note's more menu exports the note as Markdown, without the app's own buttons in it.
  await p.click("#moreBtn");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click('#noteMenu [data-act="file"]')]);
  const mdText = require("fs").readFileSync(await dl.path(), "utf8");
  ok(/^# Session note/.test(mdText) && /Osmosis moves water across a membrane/.test(mdText) && !/↗|Keep|Remove/.test(mdText), "a note downloads as clean Markdown");

  await p.click("#focusBtn"); await p.click("#fEnd");
  await p.waitForSelector(".sessiondone #sdGo");
  ok(/1 marker placed/.test(await p.textContent(".sessiondone")), "ending the session counts the markers placed during it");
  await p.click("#sdGo");
  await p.waitForSelector("#recallSheet .rscard", { timeout: 8000 });
  ok(/Exit ticket/.test(await p.textContent("#recallSheet .rskick")) && (await p.textContent("#recallSheet .rcount")).trim() === "1 / 1", "the exit ticket quizzes exactly what was marked in the session");

  // Pictures: an image file becomes an inline picture in the note, shrunk on the device, resizable, captioned, and kept across a reload.
  await p.goto(BASE); await p.waitForSelector(".hbtn[data-act='blank']"); await p.waitForTimeout(2200);
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']"); await p.waitForSelector("#ptitle");
  await p.fill("#ptitle", "Picture note");
  await p.click("#editor .ProseMirror"); await p.keyboard.type("Slide 4:");
  const png = await p.evaluate(async () => { const c = document.createElement("canvas"); c.width = 2400; c.height = 1500; const g = c.getContext("2d"); for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 7},70%,${30 + (i % 5) * 10}%)`; g.fillRect((i * 97) % 2400, (i * 61) % 1500, 260, 180); } return c.toDataURL("image/png").split(",")[1]; });
  await p.click("#moreBtn");
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click('#noteMenu [data-act="picture"]')]);
  await chooser.setFiles({ name: "slide.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await p.waitForSelector("#editor figure.pic img[src^='data:image/']");
  const pic = await p.evaluate(() => { const i = document.querySelector("#editor figure.pic img"); return { len: i.src.length, kind: i.src.slice(5, 15) }; });
  ok(pic.len < 260000 && /webp|jpeg/.test(pic.kind), `a large picture is shrunk before it's stored (${Math.round(pic.len / 1024)} KB, ${pic.kind})`);
  await p.click("#editor figure.pic img");
  await p.click('#editor .picbar [data-w="l"]');
  ok((await p.getAttribute("#editor figure.pic", "data-w")) === "l", "a selected picture can be resized");
  await p.click("#editor figure.pic img");
  await p.click('#editor .picbar [data-do="cap"]'); await p.fill("#editor .picbar input", "Supply and demand curves"); await p.keyboard.press("Enter");
  ok(/Supply and demand curves/.test(await p.textContent("#editor figure.pic figcaption")), "a picture can be captioned");
  await p.waitForTimeout(900);
  await p.reload(); await p.waitForSelector("#editor figure.pic img[src^='data:image/']");
  ok((await p.getAttribute("#editor figure.pic", "data-w")) === "l" && /Slide 4/.test(await p.textContent("#editor")), "the picture, its size and the text around it survive a reload");
  await p.click("#editor .ProseMirror p");
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/html", '<p>pasted words</p><img src="https://example.com/track.png">');
    document.querySelector("#editor .ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await p.waitForFunction(() => /pasted words/.test(document.querySelector("#editor").textContent));
  ok((await p.$$("#editor img")).length === 1 && !(await p.$("#editor img:not([src^='data:image/'])")), "pasting a web page keeps its words but never an image that loads from the web");

  // The note header: three tools on the page, everything else in the menu, which always opens fully on screen.
  ok((await p.$$(".big3 > .b3")).length === 2 && await p.isVisible("#dropBtn") && await p.isVisible("#markTools") && !(await p.isVisible("#toolsBtn")) && /Return to dial/.test((await p.textContent("#backBtn")).replace(/\u00a0/g, " ")) && (await p.$$("#moreBtn .bars u")).length === 3 && !(await p.isVisible("#delNote")), "the header has Return to dial and a three-bar Menu on the left, and one Marker control on the right (its menu holds Format); Delete lives in the menu");
  const joined = await p.evaluate(() => { const a = document.querySelector("#dropBtn").getBoundingClientRect(), b = document.querySelector("#markTools").getBoundingClientRect(); return Math.abs(a.right - b.left) < 3 && Math.abs(a.top - b.top) < 2; });
  ok(joined, "Marker and its tools menu read as one control");
  for (const w of [1280, 700, 520, 380]) {
    await p.setViewportSize({ width: w, height: 760 });
    const orbAt = await p.evaluate(() => Math.round(document.querySelector("#moreBtn").getBoundingClientRect().left));
    await p.hover("#moreBtn"); await p.waitForTimeout(350);
    ok(orbAt === await p.evaluate(() => Math.round(document.querySelector("#moreBtn").getBoundingClientRect().left)) && (await p.evaluate(() => getComputedStyle(document.querySelector(".orblabel")).opacity)) > "0.5", `resting on the menu button says "Menu" without moving anything (${w}px)`);
    await p.click("#moreBtn"); await p.waitForSelector("#noteMenu:not([hidden])");
    await p.waitForTimeout(450);
    const box = await p.evaluate(() => { const r = document.querySelector("#noteMenu").getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom, vw: document.documentElement.clientWidth, vh: innerHeight }; });
    ok(box.l >= 0 && box.r <= box.vw + 1 && box.b <= box.vh + 1, `the menu opens fully on screen at ${w}px wide (${Math.round(box.l)}–${Math.round(box.r)} of ${box.vw})`);
    await p.keyboard.press("Escape");
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.click("#moreBtn");
  await p.click("#delNote");
  ok(/Tap again/.test(await p.textContent("#delNote")), "Delete asks for a second tap");
  await p.click("#noteMenuTop");
  ok((await p.textContent("#delNote")) === "Delete note", "tapping anywhere else cancels the delete");
  await p.click("#delNote"); await p.keyboard.press("Escape");
  ok(await p.evaluate(() => document.querySelector("#delNote").textContent === "Delete note") && !!(await p.$("#ptitle")), "Escape cancels it too, and the note is still there");

  // A marker's status is changed from its head, and a finished marker can be closed out instead of deleted.
  await p.goto(BASE); await p.waitForSelector(".hbtn[data-act='blank']"); await p.waitForTimeout(2200);
  await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']"); await p.waitForSelector("#ptitle");
  await p.fill("#ptitle", "Closing note");
  await p.click("#editor .ProseMirror"); await p.keyboard.type("The four phases are prophase, metaphase, anaphase and quokkaphase.");
  await p.keyboard.down("Shift"); for (let i = 0; i < 30; i++) await p.keyboard.press("ArrowLeft"); await p.keyboard.up("Shift");
  await p.click(".floatbtn.place"); await p.waitForSelector(".mws");
  await p.click("#mMast"); await p.click('.mastpick [data-mast="1"]');
  await p.waitForSelector('#mMast[data-mastery="1"]');
  ok(/Getting it/.test(await p.textContent("#mMast")) && (await p.getAttribute("#editor .pin", "data-mastery")) === "1", "the status chip at the top of a marker changes how well you know it");
  ok(!(await p.$("#mFinish")), "Close out isn't offered until the marker is mastered");
  await p.click("#mMast"); await p.click('.mastpick [data-mast="2"]'); await p.waitForSelector("#mFinish");
  await p.click("#mMast"); await p.click('.mastpick [data-mast="0"]'); await p.waitForSelector('#mMast[data-mastery="0"]');
  ok(!(await p.$("#mFinish")), "and it goes away again if the status goes back to Unsure");
  // the ••• menu opens over the tabs, not under them
  await p.click("#mMore");
  ok(await p.evaluate(() => { const b = document.querySelector('#mMenu [data-t="question"]').getBoundingClientRect(); const top = document.elementFromPoint(b.left + 40, b.top + b.height / 2); return !!top?.closest("#mMenu"); }), "the marker's ••• menu sits on top of the tabs it overlaps");
  await p.click("#mMore");
  await p.click("#mMast"); await p.click('.mastpick [data-mast="2"]'); await p.waitForSelector("#mFinish");
  await p.click("#mFinish");
  await p.waitForSelector(".mws", { state: "detached" });
  ok(await p.evaluate(() => document.querySelector("#editor .pin").classList.contains("closed")), "closing a marker out leaves it on the page, quietly");
  await p.click("#backBtn"); await p.waitForSelector("#dial");
  ok(!/quokkaphase/.test(await p.textContent("#follow .fcards").catch(() => "")), "a closed-out marker leaves the home page's cards");
  await p.waitForTimeout(600);
  if (await p.$("#mapOpen")) {
    await p.click("#mapOpen"); await p.waitForSelector("#mapView .mapmark[data-closed]");
    ok((await p.$$("#mapView .mapmark[data-closed]")).length === 1 && /quokkaphase.*closed out/.test(await p.getAttribute("#mapView .mapmark[data-closed]", "aria-label")), "it is kept in the learning map, quietly");
    await p.waitForTimeout(700); // the map unfolding out of the chart
    await p.evaluate(() => document.querySelector("#mapView .mapmark[data-closed]").closest(".mapnote").querySelector(".mapnote-hit").click());
    await p.waitForTimeout(600); // walking up to its plant
    await p.click("#mapView .mapmark[data-closed]"); await p.waitForSelector(".mws #mReopen");
    await p.click("#mReopen");
    await p.waitForFunction(() => !document.querySelector("#editor .pin.closed"));
    ok(!(await p.$(".closedout")) && !!(await p.$("#mFinish")), "a closed-out marker can be reopened from the map");
    await p.keyboard.press("Escape");
  }

  // cram without AI: extra questions are built on the device from the notes, and no request leaves for the model
  {
    const c2 = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    await c2.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    await c2.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); } catch {} }); // the role picker is covered on its own
    const q = await c2.newPage();
    q.on("pageerror", e => errs.push("pageerror: " + e.message));
    let posts = 0;
    await q.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await q.route("**/api/marker", r => { if (r.request().method() === "GET") return r.fulfill({ json: { ai: false } }); posts++; return r.fulfill({ status: 501, json: { error: "off" } }); });
    await q.goto(BASE); await q.waitForSelector(".hbtn[data-act='blank']"); await q.waitForTimeout(2300);
    await q.click(".hbtn[data-act='blank']"); await q.click("[data-newpaper='blank']"); await q.waitForSelector("#editor .ProseMirror");
    await q.fill("#ptitle", "Membranes");
    await q.click("#editor .ProseMirror");
    await q.keyboard.type("Osmosis moves water across a membrane toward the side with more dissolved solute. Diffusion spreads molecules from crowded regions into emptier regions without any energy. Active transport pushes molecules against their gradient and therefore spends energy from ATP. Aquaporins are channel proteins that let water cross the membrane quickly.");
    await q.waitForTimeout(900);
    await q.click("#settingsBtn"); await q.waitForSelector(".crow .exam input");
    const soon = new Date(Date.now() + 4 * 864e5), ymd = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
    await q.fill(".crow .exam input", ymd); await q.dispatchEvent(".crow .exam input", "change");
    await q.keyboard.press("Escape");
    await q.click("#backBtn"); await q.waitForSelector(".examchip");
    await q.click(".examchip"); await q.click(".exampop:not([hidden]) [data-cram]");
    await q.waitForSelector("#cram #crGen"); await q.waitForTimeout(300);
    await q.click("#crGen"); await q.waitForSelector(".crgq");
    const made = await q.$$eval(".crgqt", els => els.map(e => e.textContent));
    ok(made.length >= 2 && made.every(t => t.includes("_____")) && posts === 0, `with AI off, cram builds fill-in-the-blank questions from the notes on the device (${made.length}, ${posts} model requests)`);
    await q.click("#crStart"); await q.waitForSelector(".crcard");
    ok(!(await q.$("#crCheck")), "and never offers an AI check there");
    await q.keyboard.press("Escape"); await q.waitForTimeout(200); await q.keyboard.press("Escape");
    await q.waitForSelector("#cram", { state: "detached" });
    await c2.close();
  }

  // touch screens (iPad): hover styles are off, and what a mouse gets by resting has another way in
  {
    const { devices } = require("playwright");
    const c3 = await b.newContext({ ...devices["iPad Pro 11 landscape"], serviceWorkers: "block" });
    await c3.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    await c3.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); } catch {} }); // the role picker is covered on its own
    const t = await c3.newPage();
    t.on("pageerror", e => errs.push("pageerror: " + e.message));
    await t.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await t.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await t.goto(BASE); await t.waitForSelector(".fcard"); await t.waitForTimeout(2400);
    const look = await t.evaluate(() => {
      const hoverRules = [...document.styleSheets].flatMap(sh => { try { return [...sh.cssRules]; } catch { return []; } }).filter(r => r.selectorText && r.selectorText.includes(":hover")).length;
      return { hoverRules, touchHint: getComputedStyle(document.querySelector(".spinhint .tch")).display, mouseHint: getComputedStyle(document.querySelector(".spinhint .hov")).display };
    });
    ok(look.hoverRules === 0, `no :hover style sits outside a hover media query, so taps can't leave things stuck (${look.hoverRules} found)`);
    ok(look.touchHint !== "none" && look.mouseHint === "none", "the dial's hint is worded for touch");
    const cdp = await c3.newCDPSession(t);
    await t.evaluate(() => document.querySelector(".fcard").scrollIntoView({ block: "center" })); await t.waitForTimeout(300);
    const fb = await (await t.$(".fcard")).boundingBox(), pt = { x: Math.round(fb.x + fb.width / 2), y: Math.round(fb.y + fb.height / 2) };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
    await t.waitForTimeout(650);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await t.waitForTimeout(400);
    ok(!!(await t.$("#fpeek")) && !!(await t.$("#dial")), "press and hold on a marker card shows its peek without opening it");
    await t.touchscreen.tap(40, 300); await t.waitForTimeout(400);
    ok(!(await t.$("#fpeek")), "tapping elsewhere puts the peek away");
    await t.touchscreen.tap(pt.x, pt.y);
    await t.waitForSelector(".mws", { timeout: 6000 }).then(() => ok(true, "a plain tap still opens the marker"), () => ok(false, "a plain tap still opens the marker"));
    ok(await t.evaluate(() => [...document.querySelectorAll("kbd")].every(k => getComputedStyle(k).display === "none")), "keyboard hints are hidden on touch");
    await c3.close();
  }

  // one personal account (src/role.ts): nothing asks who LiveBoard is for, Settings shows the account with no side to
  // pick, and a device that picked another side before, or a ?as= link, opens as the personal account
  {
    const ca = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    await ca.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    const r = await ca.newPage();
    r.on("pageerror", e => errs.push("pageerror: " + e.message));
    await r.route(/fonts\.(googleapis|gstatic)\.com/, x => x.abort());
    await r.route("**/api/marker", x => x.fulfill({ json: { ai: false } }));
    const role = () => r.evaluate(() => localStorage.getItem("liveboard-role"));
    await r.goto(BASE); await r.waitForSelector(".fcard");
    ok(!(await r.$(".welcome")) && await role() === "student", "a first run asks nothing and opens the notes as the one personal account");
    await r.waitForSelector("#tourGo");
    ok(true, "and the marker tour starts, as it did after the welcome");
    await r.click("#tourSkip"); await r.waitForSelector("#tour", { state: "detached" });
    ok(await r.isVisible("#discussionJoin") && await r.isVisible("#calBtn") && await r.isVisible("#frBtn") && !(await r.isVisible("#teacherLink")), "it has classes, the calendar and the crew, and no teaching tools");
    await r.click("#settingsBtn"); await r.waitForSelector("#account .acctkind");
    ok(/Personal account/.test(await r.textContent("#account .acctkind")) && !(await r.$("#sRole")) && !(await r.isVisible("#parents")), "Settings → Account shows the personal account, with no Just me, Student, Parent or Teacher to pick, and no parents to connect");
    await r.keyboard.press("Escape");
    await r.evaluate(() => localStorage.setItem("liveboard-role", "teacher")); // as if this device had picked Teacher before
    await r.goto(BASE + "?as=parent"); await r.waitForSelector(".fcard");
    ok(!new URL(r.url()).pathname.endsWith("/classroom.html") && await role() === "student" && !new URL(r.url()).searchParams.has("as") && await r.isVisible("#discussionJoin"), "a device that picked Teacher before, opened with a ?as=parent link, opens as the personal account (and the link is tidied)");
    ok(!(await r.$("#tour")), "without starting the tour again");
    await r.click("#devDot");
    ok((await r.$$eval("#devSwitch .devopts button", bs => bs.map(x => x.textContent.trim()))).join() === "Start over", "the developer switch has only Start over: there's no side to switch to");
    await r.click('#devSwitch [data-dev="welcome"]'); await r.waitForSelector("#tourGo");
    ok(!(await r.$(".welcome")) && await role() === "student", "Start over opens as a new personal account, with the tour and no welcome dial");
    await ca.close();
  }

  // with the other sides back on for development (kept for later, src/role.ts): who LiveBoard is for, chosen once per
  // device on the welcome dial. Individuals and students get the notes app (students with class things), teachers the
  // classroom.
  {
    const c4 = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    await c4.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    await c4.addInitScript(() => { try { localStorage.setItem("lb-roles", "1"); } catch {} });
    const r = await c4.newPage();
    r.on("pageerror", e => errs.push("pageerror: " + e.message));
    await r.route(/fonts\.(googleapis|gstatic)\.com/, x => x.abort());
    await r.route("**/api/marker", x => x.fulfill({ json: { ai: false } }));
    const role = () => r.evaluate(() => localStorage.getItem("liveboard-role"));
    const lit = () => r.evaluate(() => document.querySelector('.wopt[aria-pressed="true"]')?.textContent.trim() || null);

    await r.goto(BASE);
    await r.waitForSelector(".welcome");
    const boxes = await r.$$eval(".wopt", els => els.map(e => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }));
    ok(!(await r.$(".fcard")) && boxes.length === 2 && await lit() === null, "the first screen is the welcome dial, before any notes, with nothing chosen yet");
    ok(Math.abs(boxes[0].y - boxes[1].y) < 4 && boxes[1].x - boxes[0].x > 100, "Just me and Education sit side by side at the top of the dial");
    await r.click('.wopt:has-text("Education")');
    ok(await lit() === "Education" && !/Student/.test(await r.textContent("#wRing")) && /again/.test(await r.textContent("#wHub")), "one click lights a choice up and says what it is, without going in");
    await r.click('.wopt:has-text("Just me")');
    ok(await lit() === "Just me" && await r.isVisible(".welcome"), "clicking the other one moves the light across");
    await r.click('.wopt:has-text("Education")'); await r.click('.wopt:has-text("Education")');
    await r.waitForSelector('.wopt:has-text("Teacher")');
    ok(await lit() === null && /Student/.test(await r.textContent("#wRing")) && await r.isVisible("#wBack"), "a second click goes in: Education turns the dial over to Student or Teacher, with a way back");
    await r.click("#wBack");
    ok(await lit() === "Education" && /Just me/.test(await r.textContent("#wRing")), "Back returns to the first choice");
    // dragging the ring a notch brings the neighbouring choice to the pointer
    const box = await r.locator("#wDial").boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2, rad = box.width / 2 - 34;
    const at = deg => [cx + rad * Math.cos(deg * Math.PI / 180), cy + rad * Math.sin(deg * Math.PI / 180)];
    await r.mouse.move(...at(-60)); await r.mouse.down();
    for (let d = -60; d <= -18; d += 6) await r.mouse.move(...at(d));
    await r.mouse.up(); await r.waitForTimeout(200);
    ok(await lit() === "Just me" && await r.isVisible(".welcome"), "dragging the ring turns it and it settles on the nearest choice, still without going in");
    await r.keyboard.press("ArrowRight"); await r.keyboard.press("ArrowLeft");
    ok(await lit() === "Just me", "the arrow keys move between the choices");
    await r.keyboard.press("Enter");
    await r.waitForSelector(".fcard");
    ok(await role() === "individual" && !(await r.$(".welcome")), "choosing Just me opens the notes and remembers it");
    ok(!(await r.isVisible("#discussionJoin")) && !(await r.$("#lbWrap")) && !(await r.$(".examchip")) && !(await r.isVisible("#teacherLink")), "an individual has no Join class, class or exam chips, or teaching tools");
    ok(/Personal/i.test(await r.textContent(".fcard")), "their first notebook is called Personal, not a course");
    // getting ready for something without a date: one "Get ready" chip lists the notebooks, and one tap crams from one
    ok((await r.$$(".readychip")).length === 1 && /Get ready/.test(await r.textContent(".readychip")), "an individual has one Get ready chip for practising a notebook");
    await r.click(".readychip"); await r.waitForSelector(".readypop:not([hidden]) .readybook");
    ok(/Personal/i.test(await r.textContent(".readypop")) && !/\bexams?\b|\bclass/i.test(await r.textContent(".readypop")), "Get ready lists their notebooks, with no talk of exams or classes");
    await r.click('.readypop .readybook:has-text("Personal")'); await r.waitForSelector("#cram");
    ok(await r.isVisible("#cram #crStart"), "a notebook in the Get ready list opens a cram for it");
    await r.keyboard.press("Escape"); await r.waitForSelector("#cram", { state: "detached" }); await r.waitForSelector(".fcard");
    // the calendar: add a deadline, tick it, and it is still there after a reload
    await r.click("#calBtn"); await r.waitForSelector(".calsheet");
    await r.fill("#calTitle", "Renew passport"); await r.click("#calAdd .btn.primary");
    await r.waitForSelector('.crow:has-text("Renew passport")');
    await r.keyboard.press("Escape"); await r.waitForSelector(".calsheet", { state: "detached" });
    ok(/Today/.test(await r.textContent("#calBtn")), "a deadline added in the calendar shows on the chip");
    await r.reload(); await r.waitForSelector(".fcard");
    await r.click("#calBtn"); await r.waitForSelector(".calsheet");
    ok(await r.isVisible('.crow:has-text("Renew passport")') && (await r.$$(".cday.isnow .cchip")).length === 1 && /Renew passport/.test(await r.textContent(".cwk.isnow")), "deadlines are saved on the device, and show on their day in the month and the week strip");
    await r.click('.crow:has-text("Renew passport") input'); await r.waitForSelector('.crow.done:has-text("Renew passport")');
    await r.keyboard.press("Escape"); await r.waitForSelector(".calsheet", { state: "detached" });
    ok(!/Today/.test(await r.textContent("#calBtn")), "ticking a deadline off takes it off the chip, and it stays on its day, ticked, so it can be unticked");
    await r.click("#settingsBtn"); await r.waitForSelector("#sRole");
    ok(/Notebooks/.test(await r.textContent("#classes h3")) && !(await r.isVisible("#classes .exam")) && !(await r.isVisible("#sJoin")), "Settings calls them notebooks for an individual, with no exam dates or class codes");
    // ...but each notebook can be getting ready for something, named their way, with a date: that's the countdown
    ok(await r.isVisible("#classes .goal .cgoal") && /Getting ready for/.test(await r.textContent("#classes .goal")), "a notebook in Settings can be getting ready for something");
    { const soon = new Date(Date.now() + 5 * 864e5), ymd = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
      await r.fill("#classes .cgoal", "AWS cert"); await r.dispatchEvent("#classes .cgoal", "change");
      await r.fill("#classes .goal .cexam", ymd); await r.dispatchEvent("#classes .goal .cexam", "change");
      await r.keyboard.press("Escape"); await r.waitForSelector(".goalchip");
      ok(/5d/.test(await r.textContent(".goalchip")) && /AWS cert/.test(await r.textContent(".goalchip")) && !(await r.$(".readychip")), "a named date brings up a countdown worded their way, in place of the Get ready chip");
      await r.click(".goalchip"); await r.waitForSelector(".exampop:not([hidden]) [data-cram]");
      const popText = await r.textContent(".exampop:not([hidden])");
      ok(/AWS cert · in 5 days/.test(popText) && /Get ready/.test(await r.textContent(".exampop:not([hidden]) [data-cram]")) && !/\bexams?\b|\bclass/i.test(popText), "its pop-up says when, and Get ready, never exam or class");
      await r.click(".exampop:not([hidden]) [data-cram]"); await r.waitForSelector("#cram #crStart");
      ok(true, "Get ready opens the cram screen for that notebook");
      await r.keyboard.press("Escape"); await r.waitForSelector("#cram", { state: "detached" }); await r.waitForSelector(".fcard");
      await r.click("#calBtn"); await r.waitForSelector(".calsheet");
      await r.click(`.cwk[data-day="${ymd}"]`);
      ok(await r.isVisible('.cdaypanel .crow:has-text("AWS cert")') && !/exam/i.test(await r.textContent('.cdaypanel .crow:has-text("AWS cert")')), "the calendar shows it on its day, called what they called it");
      await r.keyboard.press("Escape"); await r.waitForSelector(".calsheet", { state: "detached" });
      await r.click("#settingsBtn"); await r.waitForSelector("#sRole"); }
    await r.click('#sRole [data-to="student"]'); await r.waitForSelector("#lbWrap");
    ok(await role() === "student" && await r.isVisible("#discussionJoin") && await r.isVisible("#calBtn"), "switching to Student in Settings brings back the class features and keeps the calendar");
    await r.reload(); await r.waitForSelector(".fcard");
    ok(!(await r.$(".welcome")), "the choice isn't asked again");
    await r.click("#settingsBtn"); await r.waitForSelector("#sRole");
    const nav = r.waitForURL(u => u.pathname.endsWith('/classroom.html'), { timeout: 8000 });
    await r.click('#sRole [data-to="teacher"]');
    await nav.then(() => ok(true, "switching to Teacher in Settings opens the classroom"), () => ok(false, "switching to Teacher in Settings opens the classroom"));
    await r.waitForSelector(".lb-top");
    ok(new URL(r.url()).search === "?view=library" && await r.isVisible('.lb-top a:has-text("Student notes")'), "the classroom link carries only which screen to open, and the classroom offers the way back to student notes");
    await r.goto(BASE);
    await r.waitForURL(u => u.pathname.endsWith('/classroom.html'), { timeout: 8000 }).then(() => ok(true, "a teacher opening LiveBoard lands on presentations"), () => ok(false, "a teacher opening LiveBoard lands on presentations"));
    await r.goto(BASE + "#teacher"); await r.waitForTimeout(800);
    ok(new URL(r.url()).origin === new URL(BASE).origin && await r.isVisible("#teacherLink") && await r.isVisible("#presentationsLink") && !(await r.isVisible("#discussionJoin")), "a teacher can still open Worksheets here, with teaching tools in the header");
    // the developer switch (temporary): flips between the three sides from any screen
    await r.click("#devDot");
    await r.click('#devSwitch [data-dev="individual"]'); await r.waitForSelector(".fcard");
    ok(await role() === "individual" && !(await r.isVisible("#discussionJoin")), "the developer switch flips this device to Just me and opens that side");
    await r.click("#devDot");
    await Promise.all([r.waitForURL(u => u.pathname.endsWith('/classroom.html')), r.click('#devSwitch [data-dev="teacher"]')]);
    await r.waitForSelector("#devSwitch");
    ok(await role() === "teacher", "and to Teacher, where the switch is there too");
    await r.click("#devDot"); await r.click('#devSwitch [data-dev="welcome"]'); await r.waitForSelector(".welcome");
    ok(await role() === null, "its Start over button forgets the choice and shows the welcome dial again");
    await r.goto(BASE + "?as=student"); await r.waitForSelector(".fcard");
    ok(await role() === "student" && !new URL(r.url()).searchParams.has("as"), "a ?as=student link sets the role and tidies the address");
    await c4.close();
  }

  // dial-first home: the dial takes most of the screen; the top line and what's under the dial stay tucked away
  // (small and faint) and come up to full size when you go to them.
  {
    const c5 = await b.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: "block" });
    await c5.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    await c5.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); } catch {} });
    const h = await c5.newPage();
    h.on("pageerror", e => errs.push("pageerror: " + e.message));
    await h.route(/fonts\.(googleapis|gstatic)\.com/, x => x.abort());
    await h.route("**/api/marker", x => x.fulfill({ json: { ai: false } }));
    await h.goto(BASE); await h.waitForSelector(".fcard");
    await h.waitForFunction(() => !document.querySelector("#dial.intro3d"), null, { timeout: 8000 }).catch(() => {}); await h.waitForTimeout(2600); // the opening swing-up changes the measured size
    await h.mouse.move(683, 500);
    const look = sel => h.$eval(sel, e => { const c = getComputedStyle(e), m = new DOMMatrixReadOnly(c.transform); return { scale: +m.a.toFixed(2), opacity: +(+c.opacity).toFixed(2), h: e.getBoundingClientRect().height }; });
    const dialBox = await h.locator("#dial").boundingBox(), stageH = await h.$eval("#stage", e => e.clientHeight);
    ok(dialBox.height / stageH > 0.7, `the dial takes most of the screen (${Math.round(dialBox.height)}px of ${stageH}px)`);
    const tucked = await look("#morning");
    ok(tucked.scale < 0.8 && tucked.opacity < 0.8, `the top line starts tucked away: smaller and faint (but its text still readable) (scale ${tucked.scale}, opacity ${tucked.opacity})`);
    const dialTop = dialBox.y;
    await h.hover("#morning .greet"); await h.waitForTimeout(500);
    const awake = await look("#morning");
    ok(awake.scale === 1 && awake.opacity === 1, "pointing at it brings it up to full size");
    ok(Math.abs((await h.locator("#dial").boundingBox()).y - dialTop) < 1, "and the dial doesn't move when it does");
    await h.mouse.move(683, 500); await h.waitForTimeout(500);
    ok((await look("#morning")).scale < 0.8, "it tucks away again when you leave");
    await h.mouse.move(60, 400); await h.mouse.wheel(0, -120); await h.waitForTimeout(450);
    ok((await look("#morning")).scale === 1, "scrolling up toward it wakes it too");
    await h.mouse.wheel(0, 120); await h.waitForTimeout(450);
    await h.click(".streakchip"); await h.waitForSelector(".fcpop:not([hidden])"); await h.mouse.move(683, 600); await h.waitForTimeout(450);
    ok((await look("#morning")).scale === 1, "it stays full size while one of its panels is open");
    await h.keyboard.press("Escape"); await h.mouse.click(60, 500);
    const sleepy = await look("#follow");
    ok(sleepy.scale < 1 && sleepy.opacity < 0.5, "what's under the dial is tucked away as well");
    await h.mouse.move(60, 400); await h.mouse.wheel(0, 500); await h.waitForTimeout(500);
    const up = await look("#follow");
    ok(up.scale === 1 && up.opacity === 1, "and comes up to full size as you scroll down to it");
    await c5.close();
  }

  // your own folders on the dial: made from the hub, with a colour, background and mark; they sit just left of the
  // pointer, outside the run of time, hold the notes in their course, and can be changed or taken off again
  {
    const c5 = await b.newContext({ viewport: { width: 1366, height: 850 }, serviceWorkers: "block" });
    await c5.addInitScript(noAutoRecall); // recall opening by itself is checked on its own
    await c5.addInitScript(() => { try { localStorage.setItem("lb-roles", "1"); localStorage.setItem("liveboard-role", "individual"); } catch {} }); // Just me, kept for later (src/role.ts)
    const f = await c5.newPage();
    f.on("pageerror", e => errs.push("pageerror: " + e.message));
    await f.route(/fonts\.(googleapis|gstatic)\.com/, x => x.abort());
    await f.route("**/api/marker", x => x.fulfill({ json: { ai: false } }));
    await f.goto(BASE); await f.waitForSelector(".fcard"); await f.waitForTimeout(800);
    ok(!(await f.$('.hbtn[data-act="folder"]')) && await f.isVisible(".folder.addf"), "making a folder isn't a hub button: an empty folder sits at the end of the ring");
    const ends = await f.evaluate(() => { const all = [...document.querySelectorAll("#folders .folder")]; const add = all.findIndex(x => x.classList.contains("addf")); const past = all.findIndex(x => /In the past|ago/i.test(x.querySelector(".ffront b")?.textContent || "")); return { add, past, last: all.filter(x => !x.classList.contains("mine")).length - 1 }; });
    ok(ends.add === ends.last && (ends.past < 0 || ends.past < ends.add), "it comes right after the oldest folder, past “In the past” (" + JSON.stringify(ends) + ")");
    const tuck = await f.evaluate(() => { const all = [...document.querySelectorAll("#folders .folder:not(.mine)")], add = all.findIndex(x => x.classList.contains("addf"));
      const r = (el) => el.getBoundingClientRect(), A = r(all[add]), P = r(all[add - 1]);
      const ox = Math.min(A.right, P.right) - Math.max(A.left, P.left), oy = Math.min(A.bottom, P.bottom) - Math.max(A.top, P.top);
      return { overlap: ox > 0 && oy > 0, behind: +getComputedStyle(all[add]).zIndex < +getComputedStyle(all[add - 1]).zIndex }; });
    ok(tuck.overlap && tuck.behind, "New folder tucks in behind the last folder, wherever the dial ends, not stranded further round the ring (" + JSON.stringify(tuck) + ")");
    // the newest marker stands out of the dial as a pin, up and to the left of the newest note (2π/3), and opens it
    await f.waitForFunction(() => !document.querySelector("#dial.intro3d"), null, { timeout: 8000 }).catch(() => {}); await f.waitForTimeout(400);
    const pin = await f.evaluate(() => { const p = document.querySelector("#mPin .mphead"), d = document.querySelector("#dial"); if (!p) return null; const a = p.getBoundingClientRect(), b = d.getBoundingClientRect();
      const x = a.left + a.width / 2 - (b.left + b.width / 2), y = a.top + a.height / 2 - (b.top + b.height / 2); return { deg: Math.round(Math.atan2(x, -y) * 180 / Math.PI), out: Math.hypot(x, y) / (b.width / 2), id: document.querySelector("#mPin").dataset.marker }; });
    ok(!!pin && pin.deg > -70 && pin.deg < -35 && pin.out > 0.6, "the latest marker leans out of the dial as a pin, up and to the left of the newest note " + JSON.stringify(pin));
    ok(await f.evaluate(() => { const s = document.querySelector("#mPin .mpstem").getBoundingClientRect(), d = document.querySelector("#dial").getBoundingClientRect(), hub = document.querySelector("#hub").getBoundingClientRect(); const cx = d.left + d.width / 2, cy = d.top + d.height / 2; const near = (x, y) => Math.hypot(x - cx, y - cy); return near(s.right, s.bottom) <= hub.width / 2 + 30; }), "its foot is in the hub, so it grows out of the middle of the dial");
    ok(/\S/.test(await f.textContent("#mPin .mplabel b")), "and its flag shows the marker's words");
    const pa = () => f.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#mPin")).getPropertyValue("--pa")));
    const pa0 = await pa();
    await f.hover("#dial"); await f.mouse.wheel(0, 120); await f.waitForTimeout(1200);
    const pa1 = await pa();
    ok(Math.abs(pa1 - pa0) > 10, `it turns with the dial like the folders do (${pa0.toFixed(0)}° → ${pa1.toFixed(0)}°)`);
    await f.mouse.wheel(0, -120); await f.waitForTimeout(1200);
    if (pin) {
      await f.click("#mPin .mphead"); await f.waitForSelector(".mws");
      ok(await f.evaluate(id => document.querySelector(".mws")?.dataset.mid === id, pin.id) && /#note-/.test(f.url()), "tapping the pin opens that marker in its note");
      await f.keyboard.press("Escape"); await f.click("#backBtn"); await f.waitForSelector("#dial"); await f.waitForTimeout(900);
    }
    await f.click(".folder.addf .addbtn"); await f.waitForSelector(".fedit");
    await f.fill("#feNameIn", "Recipes"); await f.click('.fe-sw[data-color="#FF9F1C"]'); await f.click('.fe-bg[data-bg="dots"]'); await f.click('.fe-ic[data-icon="☕"]');
    ok(await f.$eval("#fePrev", e => e.dataset.bg) === "dots" && await f.textContent("#feName") === "Recipes" && await f.textContent("#feTabIcon") === "☕", "the folder maker shows a live preview of the name, background and mark");
    await f.click("#feSave"); await f.waitForSelector(".folder.mine"); await f.mouse.move(5, 840); await f.waitForTimeout(900);
    const mine = await f.$eval(".folder.mine", e => ({ bg: e.dataset.bg, name: e.querySelector(".ffront b").textContent, icon: e.querySelector(".ftab i")?.textContent, color: e.style.getPropertyValue("--fc") }));
    ok(mine.name === "Recipes" && mine.bg === "dots" && mine.icon === "☕" && /ff9f1c/i.test(mine.color), "a new folder appears on the dial with its name, colour, background and mark (" + JSON.stringify(mine) + ")");
    const where = await f.evaluate(() => { const d = document.querySelector("#dial").getBoundingClientRect(), r = document.querySelector(".folder.mine").getBoundingClientRect(); return { mid: Math.abs(r.left + r.width / 2 - (d.left + d.width / 2)) < 12, top: r.top + r.height / 2 < d.top + d.height / 3 }; });
    ok(where.mid && where.top && /Empty/.test(await f.textContent("#info")), "the dial turns to the new folder under the pointer, and the hub says it is empty");
    await f.click("#hubNewIn"); await f.click("[data-newpaper='blank']"); await f.waitForSelector(".ProseMirror"); await f.waitForTimeout(300);
    await f.keyboard.type("Pancakes"); await f.waitForTimeout(500);
    ok(/RECIPES/.test(await f.$eval("#courseSel", e => e.options[e.selectedIndex].text)), "New note here starts the note inside the folder");
    await f.click("#backBtn"); await f.waitForSelector(".folder.mine"); await f.waitForTimeout(1200);
    ok(/1 note/.test(await f.textContent(".folder.mine .ffront")) && !(await f.$$eval(".folder:not(.mine):not(.loose) .file", fs => fs.length)), "the note lives in the folder, not in a time folder");
    await f.reload(); await f.waitForSelector(".folder.mine"); await f.waitForTimeout(800);
    ok(await f.$eval(".folder.mine", e => e.dataset.bg) === "dots", "the folder and its look are saved");
    // change its look, then take it off the dial: its notes go back to the run of time
    // the opening turns the dial slowly, so key presses during it pile up and carry the dial past the folder
    await f.waitForFunction(() => !document.querySelector("#dial.intro3d"), null, { timeout: 8000 }).catch(() => {});
    await f.focus("#dial");
    for (let i = 0; i < 6 && !(await f.$("#hubLook")); i++) { await f.keyboard.press("ArrowLeft"); await f.waitForTimeout(700); }
    ok(!!(await f.$("#hubLook")), "spinning back from now (left arrow) reaches the folder");
    await f.click("#hubLook"); await f.waitForSelector(".fedit");
    await f.click('.fe-bg[data-bg="stripes"]'); await f.click("#feSave"); await f.mouse.move(5, 840); await f.waitForTimeout(900);
    ok(await f.$eval(".folder.mine", e => e.dataset.bg) === "stripes", "Customize changes an existing folder");
    await f.click("#hubLook"); await f.waitForSelector(".fedit");
    ok(/Take off the dial/.test(await f.textContent("#feRemove")), "a folder with notes in it is taken off the dial, not deleted");
    await f.click("#feRemove"); await f.waitForTimeout(900);
    ok(!(await f.$(".folder.mine")) && await f.evaluate(() => [...document.querySelectorAll("#folders .file")].some(x => /Pancakes|Untitled/.test(x.textContent))), "taking it off puts its notes back in the run of time");
    await f.click(".folder.addf .addbtn"); await f.fill("#feNameIn", "Scratch"); await f.click("#feSave"); await f.waitForSelector(".folder.mine"); await f.mouse.move(5, 840); await f.waitForTimeout(900);
    await f.click("#hubLook"); await f.waitForSelector("#feRemove");
    ok(/Delete folder/.test(await f.textContent("#feRemove")), "an empty folder can simply be deleted");
    await f.click("#feRemove"); await f.waitForTimeout(700);
    ok(!(await f.$(".folder.mine")), "and it is gone from the dial");
    await c5.close();
  }

  // The first open of the day with markers due: recall opens by itself once the dial settles, and only once that day.
  {
    const c6 = await b.newContext({ viewport: { width: 1366, height: 850 }, serviceWorkers: "block" });
    await c6.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
    const r = await c6.newPage();
    await r.route("**/api/marker", rt => rt.fulfill({ json: { ai: false } }));
    await r.goto(BASE); await r.waitForSelector("#dial");
    await r.evaluate(() => new Promise(res => { const q = indexedDB.open("liveboard"); q.onsuccess = () => { const t = q.result.transaction("markers", "readwrite"), st = t.objectStore("markers"); st.getAll().onsuccess = e => { for (const m of e.target.result) st.put({ ...m, due: 0, recallOff: false }); }; t.oncomplete = () => { q.result.close(); res(); }; }; }));
    await r.evaluate(() => localStorage.removeItem("lb-recall-auto"));
    await r.reload(); await r.waitForSelector("#dial");
    ok(await r.waitForSelector("#recallSheet", { timeout: 6000 }).then(() => true, () => false), "the first open of the day with markers due, recall opens by itself");
    await r.keyboard.press("Escape"); await r.waitForTimeout(400);
    await r.reload(); await r.waitForSelector("#dial"); await r.waitForTimeout(3500);
    ok(!(await r.$("#recallSheet")), "and only once that day");
    await c6.close();
  }

  // Opening LiveBoard and a note contacts nobody but LiveBoard itself: fonts are served locally, there's no tracking.
  {
    const c8 = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await c8.addInitScript(noAutoRecall);
    await c8.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
    const r = await c8.newPage(), base = new URL(BASE).origin, outside = new Set();
    r.on("request", q => { const u = new URL(q.url()); if (/^https?:$/.test(u.protocol) && u.origin !== base) outside.add(u.origin); });
    await r.goto(BASE); await r.waitForSelector("#dial"); await r.waitForTimeout(3300);
    await r.click(".hbtn[data-act='blank']").catch(() => {}); await r.waitForTimeout(800);
    const fam = await r.evaluate(async () => Promise.all(["Bricolage Grotesque", "Literata", "JetBrains Mono"].map(async f => (await document.fonts.load(`16px "${f}"`, "Ab")).length > 0)));
    ok(outside.size === 0, `no request leaves LiveBoard's own address (${[...outside].join(", ") || "none"})`);
    ok(fam.every(Boolean), `the three fonts load from LiveBoard itself (${fam})`);
    await c8.close();
  }

  // On a short window: the Pro games screen keeps its margins (the notebook's page class once stretched it edge to edge),
  // and the Crew panel's own weekly card isn't squeezed into a sliver above the tabs.
  {
    const c9 = await b.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: "block" });
    await c9.addInitScript(noAutoRecall);
    await c9.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); } catch {} });
    const r = await c9.newPage();
    await r.goto(BASE); await r.waitForSelector("#dial"); await r.waitForTimeout(3300);
    await r.click("#rvBtn"); await r.click('.rvtile[data-rv="games"]'); await r.waitForSelector("#proBody > *");
    const inset = await r.evaluate(() => { const s = document.querySelector(".prosheet").getBoundingClientRect(), c = document.querySelector("#proBody").firstElementChild.getBoundingClientRect(); return Math.round(Math.min(c.left - s.left, s.right - c.right)); });
    ok(inset >= 14, `the Pro games screen sits inside the sheet with room at the sides (${inset}px)`);
    await r.click("#pro .proclose").catch(() => r.keyboard.press("Escape")); await r.waitForTimeout(500);
    await r.click("#frBtn"); await r.waitForSelector(".frme");
    const me = await r.evaluate(() => { const e = document.querySelector(".frme"), b = e.getBoundingClientRect(), kids = [...e.children].map(k => k.getBoundingClientRect()); return { h: Math.round(b.height), over: Math.round(Math.max(...kids.map(k => k.bottom)) - b.bottom) }; });
    ok(me.over <= 0 && me.h > 150, `Crew's weekly card shows in full above the tabs (${me.h}px tall, nothing cut off: ${me.over}px)`);
    await c9.close();
  }

  // The games tab on a phone and a laptop: nothing runs off the side (the daily challenge, the cards, their extra
  // versions), every game's Play button shows; and leaving a game part way (Escape) goes back to the games tab, keeps
  // nothing from that round and leaves no game running behind it (its keys and clock stop).
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    const cg = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    await cg.addInitScript(noAutoRecall);
    await cg.addInitScript(() => { try { if (sessionStorage.getItem("rg")) return; sessionStorage.setItem("rg", "1"); localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: false })); localStorage.setItem("lb-game-stats", JSON.stringify({ xp: 2800, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } })); } catch {} });
    const r = await cg.newPage();
    const perr = []; r.on("pageerror", e => perr.push(e.message));
    await r.goto(BASE); await r.waitForSelector("#dial"); await r.waitForTimeout(1500);
    await r.click("#rvBtn"); await r.click('.rvtile[data-rv="games"]'); await r.waitForSelector(".pgcards");
    const wide = await r.evaluate(() => { const b = document.querySelector("#proBody"); return [...document.querySelectorAll(".pgdaily, .pgcard, .pgmodes, .pghand")].filter(e => e.getBoundingClientRect().right > b.getBoundingClientRect().right + 1).map(e => e.className); });
    ok(wide.length === 0 && await r.evaluate(() => document.querySelector("#proBody").scrollWidth <= document.querySelector("#proBody").clientWidth + 1), `at ${w}×${h} the games tab fits across (${wide.join(", ") || "nothing runs off"})`);
    const plays = await r.$$eval(".pgcard [data-play]", bs => bs.filter(b => { const c = b.closest(".pgcard").getBoundingClientRect(), x = b.getBoundingClientRect(); return x.width > 0 && x.left >= c.left && x.right <= c.right + 1; }).length);
    ok(plays === 5, `at ${w}×${h} every game's Play button shows inside its card (${plays} of 5)`);
    const before = await r.evaluate(() => localStorage.getItem("lb-game-stats"));
    for (const g of ["pairup", "summit"]) {
      await r.click(`[data-play=${g}]`); await r.waitForSelector(g === "pairup" ? ".putile" : ".su .gqc");
      if (g === "summit") await r.keyboard.press("1");
      await r.waitForTimeout(300);
      await r.keyboard.press("Escape"); await r.waitForSelector(".pgcards");
    }
    for (const k of ["ArrowRight", "1", "Enter", "ArrowDown"]) await r.keyboard.press(k);
    await r.waitForTimeout(1200);
    ok(await r.$(".pgcards") && !(await r.$(".putile, .su")) && await r.evaluate(() => localStorage.getItem("lb-game-stats")) === before && perr.length === 0, `at ${w}×${h} leaving a game part way goes back to the games, records nothing and leaves nothing running (${perr.join("; ") || "no errors"})`);
    await cg.close();
  }

  // The Themes pop-up covers the dial: no folder, note card or side tab shows through it.
  {
    const c7 = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await c7.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date())); } catch {} });
    const r = await c7.newPage();
    await r.goto(BASE); await r.waitForSelector("#dial"); await r.waitForTimeout(3300);
    await r.click("#paletteBtn"); await r.waitForSelector(".themepop");
    const through = await r.evaluate(() => {
      const q = document.querySelector(".themepop").getBoundingClientRect(), bad = [];
      for (let x = q.left + 6; x < q.right - 6; x += 24) for (let y = q.top + 6; y < q.bottom - 6; y += 24) { const e = document.elementFromPoint(x, y); if (e && !e.closest(".themepop")) bad.push(e.className || e.tagName); }
      return [...new Set(bad)];
    });
    ok(through.length === 0, `nothing on the home screen shows through the Themes pop-up (${through.join(", ")})`);
    await c7.close();
  }

  /* A note's plain text decodes HTML entities: sample notes (and summaries, study guides and imports) built their plain
     text by stripping tags only, so a game tile read "If |E| &gt; 1". (tests/preview.cjs checks the sample notes.) */
  {
    const m = { exports: {} };
    new Function("module", "exports", require("esbuild").buildSync({ entryPoints: [require("path").join(__dirname, "../src/util.ts")], bundle: true, format: "cjs", platform: "node", write: false }).outputFiles[0].text)(m, m.exports);
    const { htmlText } = m.exports;
    ok(htmlText("<p>If |E| &gt; 1 it's elastic; if |E| &lt; 1 it's not.</p><p>A &amp; B&nbsp;&quot;x&quot; &#39;y&#39; &#x3B1; &#8594;</p>") === `If |E| > 1 it's elastic; if |E| < 1 it's not. A & B "x" 'y' α →`, "plain text from HTML decodes entities (named, decimal and hex)");
    ok(htmlText("&amp;lt; &bogus; &#0;") === "&lt; &bogus; &#0;", "an escaped entity decodes once, and an unknown or invalid one is left as written");
  }

  await b.close();
  console.log(errs.length ? "\nFAILURES:\n" + errs.join("\n") : "\nALL REGRESSIONS PASS");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
