/* Handwriting in a real browser, with simulated Apple Pencil input (pointer events with pointerType "pen" and pressure):
   the pencil writes without any mode, a mouse only writes with Ink on, strokes are saved with the note (through the
   upload queue) and drawn again after a reload, the highlighter, eraser and undo work, a loop around handwriting puts a
   marker on it, and on a PDF page ink is kept per page. A real iPad and Pencil (pressure feel, Scribble staying off)
   can't be checked here. Part of `npm test`. */
const { chromium } = require("playwright");
const lineTop = require("./helpers/top.cjs");
const fs = require("fs"), path = require("path"), os = require("os");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = lineTop(await ctx.newPage());
  p.setDefaultTimeout(15000);
  /* the notebook tools live in the note's Marker menu: open it first when a click is aimed at them */
  { const raw = p.click.bind(p); p.click = async (sel, o) => { if (/\.notetools/.test(sel) && await p.waitForTimeout(80).then(() => p.$("#markMenu[hidden]"))) await raw("#markTools"); return raw(sel, o); }; }
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));

  /** A pencil (or mouse) stroke through screen points, sent as real pointer events to whatever is under them. */
  const stroke = (pts, type = "pen") => p.evaluate(([pts, type]) => {
    const fire = (kind, [x, y], target) => { const t = target || document.elementFromPoint(x, y); t.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: type, isPrimary: true, clientX: x, clientY: y, pressure: 0.6, button: 0, buttons: 1 })); return t; };
    const first = fire("pointerdown", pts[0]);
    for (const q of pts.slice(1)) fire("pointermove", q, first);
    fire("pointerup", pts[pts.length - 1], first);
  }, [pts, type]);
  const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n }, (_, i) => [x0 + (x1 - x0) * i / (n - 1), y0 + (y1 - y0) * i / (n - 1)]);
  const loop = (cx, cy, rx, ry) => Array.from({ length: 28 }, (_, i) => [cx + rx * Math.cos(i / 27 * 6.3), cy + ry * Math.sin(i / 27 * 6.3)]);
  const ink = () => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const id = location.hash.replace("#note-", ""); const q = r.result.transaction("notes").objectStore("notes").get(id); q.onsuccess = () => { res(q.result?.ink || []); r.result.close(); }; }; }));
  const inked = sel => p.$eval(sel, c => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; });

  await p.goto(BASE);
  await p.waitForSelector("#dial");
  await p.click(".folder.open .file.solo");
  await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(900); // the page is still swinging in: measure it once it has landed
  const box = await (await p.$("#ewrap")).boundingBox();
  const X = box.x + 80, Y = Math.min(box.y + box.height, p.viewportSize().height) - 240; // clear of the pen's bar

  /* ----- the pencil writes, no mode needed ----- */
  ok(await p.isHidden(".penbar"), "no pen bar until the pencil is used");
  await stroke(line(X, Y, X + 220, Y + 10));
  await p.waitForTimeout(300);
  let s = await ink();
  ok(s.length === 1 && s[0].tool === "pen" && s[0].page === undefined && s[0].pts.length >= 9 && s[0].pts.every((v, i) => i % 3 === 2 ? v > 0 && v <= 1 : v >= 0 && v < 5), "a pencil stroke is saved with the note as points (as fractions of the writing area, with pressure)");
  ok(await inked("#ewrap .inkcanvas"), "and drawn on the page");
  ok(await p.isVisible(".penbar"), "using the pencil brings up the pen bar");
  ok(await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("outbox").objectStore("outbox").getAll(); q.onsuccess = () => { res(q.result.some(o => o.key === "notes:" + location.hash.replace("#note-", ""))); r.result.close(); }; }; })), "the handwriting goes into the upload queue with the note, so it syncs");

  /* ----- pencil mode: the pencil locks the text (no Scribble), a finger unlocks it to type ----- */
  const editable = () => p.$eval("#editor .ProseMirror", e => e.getAttribute("contenteditable"));
  ok(await editable() === "false" && await p.evaluate(() => document.querySelector("#paper").classList.contains("penmode")), "once the pencil has written, the text is locked, so iPadOS Scribble has nothing to turn into text");
  await p.waitForTimeout(700); // a touch right after the pencil is the hand that holds it (tests/pencil.cjs)
  await p.evaluate(() => { const e = [...document.querySelectorAll("#editor p")].find(e => !e.querySelector(".mk, .pin") && e.textContent.trim()) || document.querySelector("#editor p"), r = e.getBoundingClientRect(); for (const k of ["pointerdown", "pointerup"]) e.dispatchEvent(new PointerEvent(k, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 9, pointerType: "touch", clientX: r.left + 30, clientY: r.top + 8 })); });
  ok(await editable() === "true", "a finger's tap on the text unlocks it for typing, selecting and markers");
  await p.click("#editor p"); await p.click("#ptitle");
  await p.waitForTimeout(100);
  ok(await editable() === "false", "leaving the text locks it again for the pencil");
  await p.click("#editor p");
  ok(await editable() === "true" && await p.evaluate(() => document.activeElement?.classList.contains("ProseMirror")), "a click on the text unlocks it again, with the cursor in it");
  await stroke(line(X, Y + 90, X + 60, Y + 90));
  await p.waitForTimeout(200);
  ok(await editable() === "false", "and the next pencil stroke locks it again");
  await p.evaluate(() => { const s = location.hash.replace("#note-", ""); });
  // tidy: the stroke above is extra; undo it so the counts below stay as they were
  await p.click('.penbar [data-a="undo"]'); await p.waitForTimeout(200);

  /* ----- a mouse only writes with Ink on ----- */
  await stroke(line(X, Y + 30, X + 200, Y + 30), "mouse");
  await p.waitForTimeout(200);
  ok((await ink()).length === 1, "a mouse drag doesn't write while Ink is off (it still selects text)");
  await p.click("#moreBtn"); await p.click("#penBtn");
  await stroke(line(X, Y + 30, X + 200, Y + 34), "mouse");
  await p.waitForTimeout(300);
  ok((await ink()).length === 2, "with Ink on, the mouse writes");

  /* ----- highlighter, eraser, undo ----- */
  await p.click('.notetools .nt[data-t="hl"]');
  await stroke(line(X, Y + 60, X + 180, Y + 60));
  await p.waitForTimeout(300);
  s = await ink();
  ok(s.length === 3 && s[2].tool === "hl", "the highlighter draws a highlighter stroke");
  await p.click('.notetools .nt[data-t="erase"]');
  await stroke(line(X + 90, Y - 14, X + 90, Y + 10, 8));
  await p.waitForTimeout(300);
  s = await ink();
  const first = s.filter(x => x.tool === "pen" && x.pts[1] < s.find(y => y.tool === "hl").pts[1] && x.pts.length && Math.abs(x.pts[1] - s[0].pts[1]) < 0.05);
  const nb = await (await p.$("#ewrap")).boundingBox(), xs = st => st.pts.filter((_, i) => i % 3 === 0).map(v => nb.x + v * nb.width);
  ok(s.length === 4 && s.filter(x => x.tool === "pen").length === 3 && s.some(x => x.tool === "hl"), `the eraser rubs out only the part it goes over: the stroke it crossed is cut in two, the others untouched (${s.length} strokes)`);
  const cut = s.filter(x => x.tool === "pen").sort((a, b) => a.pts[1] - b.pts[1]).slice(0, 2);
  ok(cut.every(st => xs(st).every(v => Math.abs(v - (X + 90)) > 12)) && xs(cut[0]).concat(xs(cut[1])).some(v => v < X + 70) && xs(cut[0]).concat(xs(cut[1])).some(v => v > X + 110), "what's left is either side of a gap where the bubble went " + JSON.stringify(cut.map(st => xs(st).map(v => Math.round(v - X)))));
  ok(cut.some(st => st.id === (first[0] || cut[0]).id) && new Set(s.map(x => x.id)).size === s.length, "one piece keeps the stroke's id (so a marker on the handwriting still finds it) and every piece has its own");
  const eraser = async z => { await p.click('.penbar [data-a="opts"]'); await p.click(`.penbar [data-z="${z}"]`); await p.click('.penbar [data-a="opts"]'); };
  await p.click('.penbar [data-t="erase"]');
  ok(await p.isVisible(".penbar .inkpop") && (await p.$$(".penbar [data-z]")).length === 3, "tapping the eraser in hand shows its three bubble sizes");
  await p.click('.penbar [data-t="erase"]');
  await p.click('.penbar [data-a="undo"]');
  await p.waitForTimeout(300);
  ok((await ink()).length === 3, "undo brings the whole sweep back in one step");
  await eraser(30);
  await p.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 7, pointerType: "pen", clientX: x, clientY: y })), [X + 150, Y]);
  const bub = await p.$eval(".erasebubble", e => ({ shown: !e.hidden, w: e.getBoundingClientRect().width }));
  ok(bub.shown && Math.abs(bub.w - 60) < 2, "the bubble follows the pencil at the size picked " + JSON.stringify(bub));
  await stroke(line(X + 150, Y - 14, X + 150, Y + 10, 8));
  await p.waitForTimeout(300);
  const big = (await ink()).filter(x => x.tool === "pen").sort((a, b) => a.pts[1] - b.pts[1]).slice(0, 2);
  ok(big.length === 2 && big.every(st => xs(st).every(v => Math.abs(v - (X + 150)) > 28)), "a large bubble takes a wider bite");
  await p.click('.penbar [data-a="undo"]'); await p.waitForTimeout(300);
  await eraser(14);
  ok((await ink()).length === 3, "and undo puts that sweep back too");

  /* ----- a loop around handwriting puts a marker on it ----- */
  await p.click('.notetools .nt[data-t="lasso"]');
  await stroke(loop(X + 110, Y + 5, 150, 30));
  await p.waitForSelector(".mws");
  ok(/Your handwriting here/.test(await p.textContent(".mws")), "looping handwriting places a marker on it and opens it");
  const mk = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("markers").objectStore("markers").getAll(); q.onsuccess = () => { res(q.result.filter(m => m.ink?.length && !m.deleted)); r.result.close(); }; }; }));
  ok(mk.length === 1 && mk[0].ink.length >= 1, "the marker remembers which strokes it's on");
  await p.keyboard.press("Escape");

  /* ----- reload ----- */
  await p.reload();
  await p.waitForSelector("#editor .ProseMirror");
  await p.waitForTimeout(500);
  ok((await ink()).length === 3 && await inked("#ewrap .inkcanvas"), "after a reload the handwriting is drawn again");
  // a narrower screen draws it smaller, in the same place relative to the page
  await p.setViewportSize({ width: 820, height: 900 });
  await p.waitForTimeout(500);
  ok(await inked("#ewrap .inkcanvas"), "it's redrawn to fit a narrower screen");
  await p.setViewportSize({ width: 1280, height: 900 });

  /* ----- + Marker, then a pencil tap: that tap drops the marker, it isn't ink ----- */
  const markers = () => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("markers").objectStore("markers").getAll(); q.onsuccess = () => { res(q.result.filter(m => !m.deleted).length); r.result.close(); }; }; }));
  const before = [(await ink()).length, await markers()];
  await p.click("#dropBtn");
  const tapAt = [X + 260, Y - 40];
  await stroke([tapAt, tapAt]);
  await p.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y })), tapAt);
  await p.waitForTimeout(500);
  ok((await ink()).length === before[0] && await markers() === before[1] + 1, `with + Marker on, a pencil tap drops a marker and draws nothing (${JSON.stringify(before)})`);
  await p.keyboard.press("Escape"); await p.waitForTimeout(200);

  /* ----- PDF pages keep their own ink ----- */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-ink-")), pdf = path.join(dir, "Notes.pdf");
  const maker = await (await b.newContext()).newPage();
  await maker.setContent("<h1>Cell membranes</h1><p>Phospholipids form a bilayer.</p>");
  await maker.pdf({ path: pdf });
  await p.click("#backBtn").catch(() => p.evaluate(() => { location.hash = ""; }));
  await p.waitForSelector("#dial");
  await p.setInputFiles("#fileIn", pdf);
  await p.waitForFunction(() => document.querySelector(".pdfpage canvas")?.width > 100, null, { timeout: 20000 });
  await p.$eval(".pdfpage", e => e.scrollIntoView({ block: "center" }));
  await p.waitForTimeout(300);
  const pg = await (await p.$(".pdfpage")).boundingBox();
  await stroke(line(pg.x + pg.width * 0.2, pg.y + pg.height * 0.5, pg.x + pg.width * 0.6, pg.y + pg.height * 0.52));
  await p.waitForTimeout(300);
  s = await ink();
  ok(s.length === 1 && s[0].page === 0 && s[0].pts[0] > 0.15 && s[0].pts[0] < 0.25 && s[0].pts[1] > 0.45 && s[0].pts[1] < 0.55, "on a PDF page, ink is kept as fractions of that page");
  ok(await inked(".pdfpage canvas.pdfink"), "and drawn on the page");
  ok(await p.isVisible("#markTools"), "scrolled down a long note, the Marker control is still in the bar");
  await p.click("#markTools");
  const fm = await p.evaluate(() => { const m = document.querySelector("#markMenu").getBoundingClientRect(), t = document.querySelector("#markTools").getBoundingClientRect(); return { shown: m.height > 0, under: m.top >= t.bottom - 1 && m.top < t.bottom + 30 && m.bottom <= innerHeight + 1 }; });
  ok(fm.shown && fm.under, `it opens the tools right there, without scrolling back up (${JSON.stringify(fm)})`);
  await p.click('.notetools .nt[data-t="lasso"]');
  const closed = await p.waitForSelector("#markMenu", { state: "hidden", timeout: 3000 }).then(() => true, () => false);
  const pg2 = await (await p.$(".pdfpage")).boundingBox();
  ok(closed && Math.abs(pg2.y - pg.y) < 3, `picking a tool there keeps your place on the page and closes the menu (moved ${Math.round(pg2.y - pg.y)}px)`);
  await stroke(loop(pg.x + pg.width * 0.4, pg.y + pg.height * 0.51, pg.width * 0.3, 40));
  await p.waitForSelector(".mws");
  ok((await p.$$(".pdfpin")).length === 1, "looping handwriting on a PDF page puts a marker on the page");

  /* ----- an iPad starts in pencil mode, before any pencil event: Scribble never gets a stroke ----- */
  const { devices } = require("playwright");
  const ictx = await b.newContext({ ...devices["iPad Pro 11"], serviceWorkers: "block" });
  await ictx.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const ip = lineTop(await ictx.newPage());
  ip.on("pageerror", e => errs.push("ipad pageerror: " + e.message));
  await ip.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ip.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await ip.goto(BASE); await ip.waitForSelector("#dial");
  await ip.tap(".folder.open .file.solo"); await ip.waitForSelector("#editor .ProseMirror");
  await ip.waitForTimeout(300);
  ok(await ip.$eval("#editor .ProseMirror", e => e.getAttribute("contenteditable")) === "false", "on an iPad a note opens with its text locked, so the very first pencil stroke is ink, not Scribble");
  await ip.evaluate(() => { const e = [...document.querySelectorAll("#editor p")].find(e => !e.querySelector(".mk, .pin") && e.textContent.trim()); e.id = "plain"; e.scrollIntoView({ block: "center" }); });
  await ip.tap("#plain");
  ok(await ip.$eval("#editor .ProseMirror", e => e.getAttribute("contenteditable")) === "true", "a finger tap on the text unlocks it for typing");
  await ictx.close();

  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\nink: all passed");
})().catch(e => { console.error(e); process.exit(1); });
