/* Expand → a new page, in a real browser: from a marker's Expand tab you pick ruled, blank or graph paper and get a new
   page attached to that marker. With AI the page is written in full (its title from the reply); without, it starts from
   the passage. The page links back to its marker, the marker lists its pages, the paper can be changed, and it all
   survives a reload. Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  /* the notebook tools live in the note's Marker menu: open it first when a click is aimed at them */
  { const raw = p.click.bind(p); p.click = async (sel, o) => { if (/\.notetools/.test(sel) && await p.waitForTimeout(80).then(() => p.$("#markMenu[hidden]"))) await raw(await p.isVisible("#fbTools") ? "#fbTools" : "#markTools"); return raw(sel, o); }; }
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  let aiOn = true, asked = null;
  await p.route("**/api/marker", r => {
    if (r.request().method() === "GET") return r.fulfill({ json: aiOn ? { ai: true, model: "mock" } : { ai: false } });
    if (!aiOn) return r.fulfill({ status: 501, json: {} });
    asked = r.request().postDataJSON();
    return r.fulfill({ json: { kind: "insert", type: "explain", markdown: "# Markers, in depth\n\n## The idea\nA marker turns a passage into something you can work with.\n\n## Worked example\nSelect a definition, ask for an example, keep the card.", recall: { q: "What does a marker do?", a: "Turns a passage into something you can work with." } } });
  });
  const db = (store, key) => p.evaluate(([s, k]) => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s)[k ? "get" : "getAll"](k); q.onsuccess = () => { res(q.result); r.result.close(); }; }; }), [store, key]);

  await p.goto(BASE);
  await p.waitForSelector("#dial");
  // the welcome note has a marker to start from
  await p.click("#info .openlink");
  await p.waitForSelector("#editor .pin");
  const sourceId = await p.evaluate(() => location.hash.replace("#note-", ""));
  await p.click("#editor .pin");
  await p.waitForSelector(".mws");
  const markerId = await p.$eval("#editor .pin", e => e.dataset.pin);
  await p.click("[data-tab='expand']");
  await p.waitForSelector(".paperpick[data-paper='ruled']");
  ok((await p.$$eval(".paperpick", e => e.map(x => x.dataset.paper))).join() === "ruled,blank,graph,dotted", "Expand offers a new page on lined, blank, graph or dotted paper");

  /* ----- with AI: a full page, on ruled paper ----- */
  await p.click(".paperpick[data-paper='ruled']");
  await p.waitForFunction(id => location.hash !== `#note-${id}` && document.querySelector("#paper")?.dataset.paper === "ruled", sourceId);
  await p.waitForSelector("#editor .ProseMirror");
  const pageId = await p.evaluate(() => location.hash.replace("#note-", ""));
  ok((await p.inputValue("#ptitle")) === "Markers, in depth", "the new page opens, titled from what the AI wrote");
  ok(/Worked example/.test(await p.textContent("#editor")) && /Markers are the only tool/.test(await p.textContent("#editor blockquote")), "it's written in full, under the passage it came from");
  ok(/explain|expand/i.test(asked?.intent || "") && /Markers are the only tool/.test(asked?.passage || ""), "the AI is asked to expand the marked passage, with its note as context");
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('#ewrap .pg[data-paper="ruled"]') || document.body).backgroundImage.includes("gradient")), "the page is drawn on ruled paper");
  ok(/Expanded from/.test(await p.textContent(".originbar")) && /Start here/.test(await p.textContent(".originbar")), "the top of the page says which marker it came from");
  ok(await p.evaluate(() => {
    const stage = document.querySelector("#stage"), sheet = document.querySelector("#paper").getBoundingClientRect(), back = document.querySelector(".sheetback .ghost");
    return stage.classList.contains("sheeting") && !!back && /Start here/.test(back.textContent) && sheet.left > 20 && sheet.right < innerWidth - 20 && sheet.width > innerWidth * 0.8;
  }), "the page opens as a sheet over most of the screen, with the note it came from still behind it at the edges");
  ok(!!(await p.$("#sheetClose")), "a written page has a close button");
  // markers work inside the page, and they lead back to where the page came from
  await p.evaluate(() => { const para = [...document.querySelectorAll("#editor p")].find(x => /turns a passage/.test(x.textContent)); const r = document.createRange(); r.setStart(para.firstChild, 2); r.setEnd(para.firstChild, 8); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.waitForSelector(".floatbtn.place:not([hidden])");
  await p.click(".floatbtn.place");
  await p.waitForSelector(".mws");
  await p.waitForFunction(() => /a page from/.test(document.querySelector(".mws .wsmeta")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  const meta = await p.textContent(".mws .wsmeta").catch(() => "(no card)");
  ok(/a page from/.test(meta) && !!(await p.$(".mws [data-trail]")), `a marker placed on the page says it's on a page from the original note (${meta.slice(0, 90)})`);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  let page = await db("notes", pageId), marker = await db("markers", markerId);
  ok(page.paper === "ruled" && page.from?.marker === markerId && page.from?.note === sourceId && marker.pages?.includes(pageId), "the page and the marker point at each other");

  /* ----- change the paper; reload keeps it ----- */
  await p.click('.notetools [data-a="page"]');
  await p.click(".ntpop [data-p='graph']");
  await p.waitForTimeout(800);
  await p.reload();
  await p.waitForSelector("#editor .ProseMirror");
  ok((await p.$eval("#paper", e => e.dataset.paper)) === "graph" && (await db("notes", pageId)).paper === "graph", "switching to graph paper sticks after a reload");

  /* ----- back to the marker, which lists its page ----- */
  await p.keyboard.press("Escape");
  await p.waitForSelector(".mws");
  ok(await p.evaluate(id => location.hash === `#note-${id}` && !document.querySelector("#stage").classList.contains("sheeting"), sourceId), "Esc closes the sheet back onto the marker it came from, with the marker open");
  ok(await p.$eval(`#editor .pin[data-pin="${markerId}"]`, e => e.classList.contains("haspages")), "that marker's dot shows it has a page");
  await p.click("[data-tab='expand']");
  await p.waitForSelector(".mpage");
  ok(/Markers, in depth/.test(await p.textContent(".mpages")), "the marker's Expand tab lists the pages made from it");
  await p.click(".mpage");
  await p.waitForFunction(id => location.hash === `#note-${id}`, pageId);
  ok(true, "and opens them");

  /* ----- without AI: the page starts from the passage, on blank paper ----- */
  aiOn = false;
  await p.reload();
  await p.click("#originBack");
  await p.waitForSelector(".mws");
  await p.click("[data-tab='expand']");
  await p.waitForSelector(".paperpick[data-paper='blank']");
  await p.click(".paperpick[data-paper='blank']");
  await p.waitForFunction(() => document.querySelector("#paper")?.dataset.paper === "blank");
  await p.waitForSelector("#editor .ProseMirror");
  ok(/Markers are the only tool/.test(await p.textContent("#editor blockquote")) && !/In my words|An example|Questions I still have/.test(await p.textContent("#paper")) && !(await p.$(".pagehints")), "without AI the page starts with just the passage: no suggested sections, faded or otherwise");
  await p.evaluate(() => { const ed = document.querySelector("#editor .ProseMirror"); ed.focus(); const s = getSelection(); s.selectAllChildren(ed); s.collapseToEnd(); });
  await p.keyboard.press("Enter"); await p.keyboard.type("Mark a definition.");
  await p.waitForFunction(() => /Mark a definition/.test(document.querySelector("#editor")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/Mark a definition/.test(await p.textContent("#editor")), "and you write straight onto it");
  marker = await db("markers", markerId);
  ok(marker.pages?.length === 2, "the marker now lists both pages");

  /* ----- the learning map: a page has its own constellation ----- */
  await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  await p.evaluate(() => { location.hash = ""; });
  await p.waitForSelector("#dial");
  await p.waitForTimeout(600);
  await p.click("#mapOpen"); await p.waitForSelector("#mapView .mapmark");
  ok(!!(await p.$(`#mapView .mapmark[data-m="${markerId}"]`)), "the learning map has the marker the pages came from");
  await p.waitForSelector("#mapWorld:not(.growing)"); // the sky opens out first; a star is only where it stands after that
  const seen = await p.$eval(`#mapView .mapmark[data-m="${markerId}"]`, e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.move(seen.x, seen.y);
  ok(!!(await p.waitForSelector(`#mapTip [data-note-go="${pageId}"]`, { timeout: 3000 }).catch(() => null)), "and its card lists the page as a way there");
  const grown = await p.evaluate(id => { const n = document.querySelector(`#mapView .mapnote[data-note="${id}"] .mapnote-hit`); n?.click(); return !!n; }, pageId);
  ok(grown && /^A page from /.test(await p.textContent("#mapSum")), `and the page has a constellation of its own, which says where it came from (${await p.textContent("#mapSum")})`);
  await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await p.waitForSelector("#mapView", { state: "detached" });

  /* ----- phone width ----- */
  await p.evaluate(id => { location.hash = "#note-" + id; }, pageId);
  await p.waitForSelector(".originbar");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => { const r = document.querySelector(".originbar").getBoundingClientRect(); return r.right <= 392; }), "the page's top strip fits on a phone");

  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\npages: all passed");
})().catch(e => { console.error(e); process.exit(1); });
