/* PDF notes in a real browser: an imported PDF is shown as its real pages (picture plus selectable text), markers sit on
   the words you select, what a marker writes appears as a card on the page that can be kept, folded, dragged and edited,
   everything survives a reload, the file stays on the device (and the note says so, and takes the same file back, on a
   device that doesn't have it), Ask sends the page's text as context, and deleting the note deletes the file.
   Part of `npm test`. */
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const os = require("os");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "lb-pdf-"));

(async () => {
  const b = await chromium.launch();
  // two PDFs made on the fly: a two-page lecture with a picture, and a different file for the "wrong PDF" check
  const maker = await (await b.newContext()).newPage();
  await maker.setContent(`<style>body{font:16px Georgia;margin:60px}</style><h1>Lecture 9: Sequences</h1>
    <p>A sequence converges if its terms approach a single limit.</p><p>Monotone and bounded implies convergent.</p>
    <svg width="300" height="120"><rect x="10" y="10" width="280" height="100" fill="#4a7"/></svg>
    <div style="page-break-before:always"></div><h2>Series tests</h2><p>The ratio test compares consecutive terms of a series.</p>`);
  const lecture = path.join(DIR, "Lecture-9.pdf"), other = path.join(DIR, "Other.pdf");
  await maker.pdf({ path: lecture });
  await maker.setContent("<p>Something else entirely.</p>");
  await maker.pdf({ path: other });

  const asks = [];
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => {
    if (r.request().method() === "GET") return r.fulfill({ json: { ai: true, model: "mock" } });
    const body = r.request().postDataJSON();
    asks.push(body);
    return r.fulfill({ json: { kind: "insert", type: "explain", markdown: "**Converges** means the terms settle on one number.\n\n- e.g. 1/n goes to 0", recall: { q: "What does converge mean?", a: "The terms approach one limit." } } });
  });
  const pdfMarkers = () => p.evaluate(async () => {
    const dbs = await indexedDB.databases();
    const name = dbs.map(d => d.name).find(n => n === "liveboard");
    return new Promise(res => { const rq = indexedDB.open(name); rq.onsuccess = () => { const t = rq.result.transaction("markers").objectStore("markers").getAll(); t.onsuccess = () => { res(t.result.filter(m => m.pdf && !m.deleted)); rq.result.close(); }; }; });
  });
  const files = () => p.evaluate(() => new Promise(res => { const rq = indexedDB.open("liveboard"); rq.onsuccess = () => { const t = rq.result.transaction("files").objectStore("files").getAllKeys(); t.onsuccess = () => { res(t.result); rq.result.close(); }; }; }));
  const selectText = re => p.evaluate(src => {
    const s = [...document.querySelectorAll(".pdfpage .textLayer span")].find(x => new RegExp(src).test(x.textContent));
    if (!s) return false;
    s.scrollIntoView({ block: "center" }); // only words on the screen can be selected by hand
    const r = document.createRange(); r.selectNodeContents(s);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    return true;
  }, re.source);

  await p.goto(BASE);
  await p.waitForSelector("#dial");

  /* ----- import shows the real pages ----- */
  await p.setInputFiles("#fileIn", lecture);
  await p.waitForSelector(".pdfpage");
  await p.waitForFunction(() => [...document.querySelectorAll(".pdfpage .textLayer span")].some(s => /converges/.test(s.textContent)), null, { timeout: 20000 });
  ok((await p.$$eval(".pdfpage", e => e.length)) === 2, "the PDF opens as its two real pages");
  ok(await p.$eval(".pdfpage[data-page='0'] canvas", c => c.width > 300 && c.height > 300), "each page is drawn as a picture, so layout and images are kept");
  ok(await p.evaluate(() => { const n = [...document.querySelectorAll("#editor")].length; return n === 1 && /Your notes/i.test(document.querySelector(".pdfbelow")?.textContent || ""); }), "there's still room for your own writing under the pages");
  ok((await files()).length === 1, "the PDF is saved on this device");
  ok(await p.evaluate(async () => {
    const rq = indexedDB.open("liveboard");
    return new Promise(res => { rq.onsuccess = () => { const t = rq.result.transaction("outbox").objectStore("outbox").getAll(); t.onsuccess = () => { res(!t.result.some(o => o.kind === "files")); rq.result.close(); }; }; });
  }), "the PDF itself never goes in the upload queue");

  /* ----- a marker on selected words ----- */
  ok(await selectText(/converges/), "words on the page can be selected");
  await p.waitForSelector(".pdfplace:not([hidden])");
  await p.click(".pdfplace");
  await p.waitForSelector(".mws");
  ok((await p.$$eval(".pdfpin", e => e.length)) === 1 && (await p.$$eval(".pdfhl", e => e.length)) >= 1, "placing it draws a highlight and a dot on the page");
  ok(await p.evaluate(() => {
    const hl = [...document.querySelectorAll(".pdfhl")].at(-1).getBoundingClientRect(), badge = document.querySelector(".pdfpin").getBoundingClientRect();
    return badge.height <= hl.height && badge.bottom < hl.top + hl.height * .2 && Math.abs((badge.left + badge.right) / 2 - hl.right) < 2;
  }), "its badge is no taller than the words and stands on the corner of their highlight, clear of what comes next");
  let ms = await pdfMarkers();
  ok(ms.length === 1 && ms[0].pdf.page === 0 && /converges/.test(ms[0].text) && ms[0].pdf.rects.every(r => r.every(v => v >= 0 && v <= 1.01)), "the marker remembers its page, its words and where they are on the page");
  ok(await p.evaluate(() => /converges/.test(document.querySelector(".mws")?.textContent || "")), "it opens the usual marker card");

  /* ----- Ask: the page's text is the context, and the reply becomes a card on the page ----- */
  await p.fill(".mws [data-autofocus]", "explain this simpler");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".pdfcard");
  const ask = asks[asks.length - 1] || {};
  ok(/converges/.test(ask.passage || "") && /Lecture 9/.test(JSON.stringify(ask)) && /ratio test/.test(JSON.stringify(ask)), "Ask sends the marked words with the PDF's text around them");
  ok(await p.$eval(".pdfcard", c => c.closest(".pdfpage")?.dataset.page === "0" && c.dataset.status === "pending" && /settle on one number/.test(c.textContent)), "the reply is written onto the page as a card, tinted until kept");
  await p.keyboard.press("Escape");
  await p.click(".pdfcard .pckeep");
  ok(await p.waitForFunction(() => document.querySelector(".pdfcard")?.dataset.status === "accepted", null, { timeout: 5000 }).then(() => true, () => false), "Keep keeps it");

  // overlapping markers are refused
  await selectText(/converges/);
  await p.waitForSelector(".pdfplace:not([hidden])");
  await p.click(".pdfplace");
  await p.waitForTimeout(300);
  ok((await pdfMarkers()).length === 1, "a second marker over the same words is refused");

  // fold, drag, edit
  await p.click(".pdfcard .pcfold");
  await p.waitForFunction(() => document.querySelector(".pdfcard")?.classList.contains("folded"));
  ok(true, "a card folds down to a small tab");
  await p.click(".pdfcard .pcfold");
  const head = await (await p.$(".pdfcard .pchead")).boundingBox();
  await p.mouse.move(head.x + 80, head.y + 10); await p.mouse.down(); await p.mouse.move(head.x - 200, head.y + 220, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(300);
  await p.click(".pdfcard .pcbody");
  await p.keyboard.press("End"); await p.keyboard.type(" My own words.");
  await p.click("#ptitle");
  await p.waitForTimeout(400);
  ms = await pdfMarkers();
  const card = ms[0].cards[0];
  ok(card && card.y > 0.2 && /My own words/.test(card.text) && Object.keys(ms[0].outputs || {}).length === 1, "dragging moves it, and edits are saved with a revision history");

  /* ----- "make this a list" without AI and a dropped marker on a picture ----- */
  await selectText(/Monotone/);
  await p.waitForSelector(".pdfplace:not([hidden])");
  await p.click(".pdfplace");
  await p.waitForSelector(".mws");
  await p.route("**/api/marker", r => r.request().method() === "GET" ? r.fulfill({ json: { ai: false } }) : r.fulfill({ status: 501, json: {} }));
  await p.fill(".mws [data-autofocus]", "make this a list");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelectorAll(".pdfcard").length === 2);
  ok(true, "formatting a PDF passage writes it, reshaped, as a card beside it");
  await p.keyboard.press("Escape"); await p.waitForSelector(".mws", { state: "detached" }); // the card fades out: the next one to look for is a new one
  await p.click("#dropBtn");
  // a spot no card lies over: where the cards end up depends on the fonts the machine has
  const pic = await p.evaluate(() => { const pg = document.querySelector(".pdfpage[data-page='0']"); pg.scrollIntoView({ block: "center" }); const r = pg.getBoundingClientRect(); for (const fy of [0.42, 0.5, 0.58, 0.35]) for (const fx of [0.3, 0.5, 0.7, 0.15, 0.85]) { const x = r.left + r.width * fx, y = r.top + r.height * fy, e = document.elementFromPoint(x, y); if (e?.closest(".pdfpage") && !e.closest(".pdfcard, .pin")) return { x, y }; } return null; });
  ok(!!pic, "there's a clear spot on the page to drop one");
  await p.mouse.click(pic.x, pic.y);
  await p.waitForSelector(".mws");
  ms = await pdfMarkers();
  ok(ms.length === 3 && ms.some(m => !m.text && m.pdf.page === 0), "+ Marker drops a marker on a spot on the page (for pictures and diagrams)");
  await p.keyboard.press("Escape");

  /* ----- reload ----- */
  await p.reload();
  await p.waitForFunction(() => document.querySelectorAll(".pdfpin").length === 3 && document.querySelectorAll(".pdfcard").length === 2, null, { timeout: 20000 });
  ok(true, "after a reload the markers and cards are back on the page");

  /* ----- search finds words that are only in the PDF ----- */
  ok(await p.evaluate(() => { const rq = indexedDB.open("liveboard"); return new Promise(res => { rq.onsuccess = () => { const t = rq.result.transaction("notes").objectStore("notes").getAll(); t.onsuccess = () => { res(t.result.some(n => n.pdf && /ratio test/.test(n.plain) && /Page 2/.test(n.plain))); rq.result.close(); }; }; }); }), "the PDF's text is kept with the note for search, related notes and recall");

  /* ----- another device: the PDF isn't there ----- */
  const fileId = (await files())[0];
  await p.evaluate(id => new Promise(res => { const rq = indexedDB.open("liveboard"); rq.onsuccess = () => { const t = rq.result.transaction("files", "readwrite"); t.objectStore("files").delete(id); t.oncomplete = () => { rq.result.close(); res(); }; }; }), fileId);
  await p.reload();
  await p.waitForSelector(".pdfmissing");
  ok(/isn't on this device/.test(await p.textContent(".pdfmissing")) && /ratio test/.test(await p.textContent(".pdfdoc")), "without the file, the note says so and still shows the page text");
  ok((await p.$$eval(".pdfpin", e => e.length)) === 3 && (await p.$$eval(".pdfcard", e => e.length)) === 2, "markers and cards still show without the file");
  await p.setInputFiles(".pdfmissing input[type=file]", other);
  await p.waitForTimeout(600);
  ok(!!(await p.$(".pdfmissing")) && /different file/.test(await p.textContent("#toast").catch(() => "")), "a different PDF is refused");
  await p.setInputFiles(".pdfmissing input[type=file]", lecture);
  await p.waitForSelector(".pdfmissing", { state: "detached" });
  await p.waitForFunction(() => [...document.querySelectorAll(".pdfpage .textLayer span")].some(s => /converges/.test(s.textContent)), null, { timeout: 20000 });
  ok((await files()).length === 1, "adding the same PDF brings the pages back");

  /* ----- phone width: pages fit and cards stay usable ----- */
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(800);
  ok(await p.evaluate(() => { const pg = document.querySelector(".pdfpage").getBoundingClientRect(); return pg.width <= 390 && pg.width > 250; }), "on a phone the pages fit the screen");
  await p.setViewportSize({ width: 1366, height: 900 });

  /* ----- deleting the note deletes the file ----- */
  await p.click("#moreBtn");
  await p.click("#delNote"); await p.click("#delNote");
  await p.waitForSelector("#dial");
  await p.waitForTimeout(400);
  ok((await files()).length === 0, "deleting the note deletes the PDF from the device");

  /* ----- a marker dropped on words reads them: from the text layer, or from a scanned page by reading the picture ----- */
  {
    const mk = await (await b.newContext()).newPage();
    await mk.setContent(`<style>body{font:16px Georgia;margin:60px}</style><h1>Lecture 10: Limits</h1>
      <p>Some opening remarks about the course and the week ahead.</p>
      <p style="margin-top:80px">Definition. A function is continuous at a point when its limit there equals its value.</p>
      <p style="margin-top:80px">Office hours are on Thursday.</p>`);
    const textPdf = path.join(DIR, "Lecture-10.pdf"), scanPdf = path.join(DIR, "Scanned-handout.pdf");
    await mk.pdf({ path: textPdf });
    // a "scan": the same kind of page as a picture only, so it has no text layer at all
    const png = await mk.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 1700; c.height = 2200;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#111";
      g.font = "bold 64px Georgia"; g.fillText("Handout 3", 140, 220);
      g.font = "46px Georgia"; g.fillText("Some notes about the reading for this week.", 140, 420);
      g.fillText("Definition. A sequence converges if its", 140, 900); g.fillText("terms approach a single limit.", 140, 970);
      g.fillText("Bring a calculator on Friday.", 140, 1500);
      return c.toDataURL("image/png");
    });
    await mk.setContent(`<style>@page{size:8.5in 11in;margin:0}body{margin:0}img{display:block;width:8.5in;height:11in}</style><img src="${png}">`);
    await mk.pdf({ path: scanPdf, width: "8.5in", height: "11in", printBackground: true });
    await mk.close();

    const c2 = await b.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
    await c2.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
    const q = await c2.newPage();
    q.setDefaultTimeout(20000);
    q.on("pageerror", e => errs.push("pageerror: " + e.message));
    const asks2 = [];
    await q.route("**/api/marker", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: { ai: true, model: "mock" } });
      asks2.push(r.request().postDataJSON());
      return r.fulfill({ json: { kind: "insert", type: "explain", markdown: "It means the terms settle on one number.", recall: { q: "What does converge mean?", a: "The terms approach one limit." } } });
    });
    await q.goto(BASE); await q.waitForSelector("#dial");
    const dropOn = async (fx, fy) => {
      await q.click("#dropBtn");
      const pt = await q.evaluate(([fx, fy]) => {
        // bring that exact spot to the middle of the screen (not under the sticky Format bar)
        const pg = document.querySelector(".pdfpage[data-page='0']"), probe = document.createElement("i");
        probe.style.cssText = `position:absolute;left:${fx * 100}%;top:${fy * 100}%;width:1px;height:1px`;
        pg.appendChild(probe); probe.scrollIntoView({ block: "center" }); probe.remove();
        const r = pg.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy };
      }, [fx, fy]);
      await q.waitForTimeout(250);
      await q.mouse.click(pt.x, pt.y);
      await q.waitForSelector(".mws", { timeout: 5000 }).catch(async e => { await q.screenshot({ path: "/tmp/dropfail.png" }); console.log("DBG", await q.evaluate(() => [document.querySelector("#dropBtn")?.getAttribute("aria-pressed"), document.querySelector("#dropBtn")?.className, document.querySelectorAll(".pdfpin").length].join(" "))); throw e; });
    };
    const readDone = () => q.waitForFunction(() => !document.querySelector(".mws .readingdots"), null, { timeout: 60000 });

    // text PDF: drop just right of the definition's line
    await q.setInputFiles("#fileIn", textPdf);
    await q.waitForSelector(".pdfpage .textLayer span");
    await q.waitForTimeout(600);
    const def = await q.evaluate(() => { const s = [...document.querySelectorAll(".pdfpage .textLayer span")].find(x => /Definition/.test(x.textContent)); const pg = s.closest(".pdfpage").getBoundingClientRect(), r = s.getBoundingClientRect(); return { fx: (r.left - pg.left) / pg.width + 0.05, fy: (r.top + r.height / 2 - pg.top) / pg.height }; });
    await dropOn(def.fx, def.fy);
    await readDone();
    let shown = await q.$eval(".mws .wsanchor blockquote", e => e.textContent);
    ok(/continuous at a point/.test(shown) && /Read from the page/.test(shown) && !/Office hours|opening remarks/.test(shown), `a marker dropped beside a definition reads that definition from the PDF, and nothing around it (${shown.slice(0, 120)})`);
    ok(await q.$eval('.mws [data-tab="ask"]', t => t.getAttribute("aria-selected") === "true" || t.classList.contains("on")).catch(() => false) || await q.isVisible(".mws #mIn"), "and it opens ready to ask about it");
    await q.fill(".mws [data-autofocus]", "explain this definition");
    await q.keyboard.press("Enter");
    await q.waitForFunction(() => document.querySelectorAll(".pdfcard").length === 1);
    let a2 = asks2[asks2.length - 1] || {};
    ok(/continuous at a point/.test(a2.passage || "") && /Lecture 10/.test(JSON.stringify(a2)), "asking about it sends the definition as the passage, with the lecture as context");
    await q.keyboard.press("Escape");
    await q.click("#backBtn").catch(() => q.goto(BASE));
    await q.waitForSelector("#dial");

    // scanned PDF: no text layer, so the page is read on the device
    await q.setInputFiles("#fileIn", scanPdf);
    await q.waitForSelector(".pdfpage canvas");
    await q.waitForTimeout(800);
    ok(await q.evaluate(() => !document.querySelector(".pdfpage .textLayer span")), "the scanned handout has no text layer (nothing to select)");
    const outside = [];
    q.on("request", r => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.origin !== new URL(BASE).origin) outside.push(u.origin); });
    await dropOn(0.62, 910 / 2200);
    await readDone();
    shown = await q.$eval(".mws .wsanchor blockquote", e => e.textContent);
    ok(/converge/i.test(shown) && /limit/i.test(shown) && !/calculator|reading for this week/i.test(shown), `on a scanned page it reads the definition from the picture (${shown.slice(0, 120)})`);
    ok(outside.length === 0, `the page is read on this device: nothing goes anywhere but LiveBoard (${outside.join(", ") || "none"})`);
    const kept = await q.evaluate(() => new Promise(res => { const rq = indexedDB.open("liveboard"); rq.onsuccess = () => { const t = rq.result.transaction("notes").objectStore("notes").getAll(); t.onsuccess = () => res(t.result.find(n => n.pdf && /Scanned/.test(n.pdf.name))?.pdf.text[0] || ""); }; }));
    ok(/converge/i.test(kept) && /calculator/i.test(kept), "what was read is kept as the page's text, so search, Related and later markers see it too");
    await q.fill(".mws [data-autofocus]", "explain the definition");
    await q.keyboard.press("Enter");
    await q.waitForFunction(() => document.querySelectorAll(".pdfcard").length === 1);
    a2 = asks2[asks2.length - 1] || {};
    ok(/converge/i.test(a2.passage || "") && /calculator/i.test(JSON.stringify(a2)), "asking sends what was read as the passage, and the rest of the page as context");
    await q.keyboard.press("Escape");

    // a spot with no words near it (the blank bottom of the page) says so instead of guessing
    await dropOn(0.5, 0.92);
    await readDone();
    shown = await q.$eval(".mws .wsanchor blockquote", e => e.textContent);
    ok(/No words right here/.test(shown), "a spot with no words nearby says so instead of reading something far away");
    await c2.close();
  }

  await b.close();
  fs.rmSync(DIR, { recursive: true, force: true });
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\npdf: all passed");
})().catch(e => { console.error(e); process.exit(1); });
