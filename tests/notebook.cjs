/* Notebook tools in a real browser: a new note starts with a choice of paper, the course list is the page's own list
   (as wide as its pill), the pen bar's shape tool snaps rough shapes clean, text boxes and gradient highlights are
   kept with the note, the select lasso moves, resizes, duplicates and deletes what it caught, a note holding only
   handwriting is kept, and on a page expanded from a marker the Format bar stays clear of the buttons above it.
   Part of `npm test`. */
const { chromium } = require("playwright");
const lineTop = require("./helpers/top.cjs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1500 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = lineTop(await ctx.newPage());
  p.setDefaultTimeout(15000);
  /* the notebook tools live in the note's Marker menu: open it first when a click is aimed at them */
  { const raw = p.click.bind(p); p.click = async (sel, o) => { if (/\.notetools/.test(sel) && await p.waitForTimeout(80).then(() => p.$("#markMenu[hidden]"))) await raw("#markTools"); return raw(sel, o); }; }
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));

  const stroke = (pts, type = "pen") => p.evaluate(([pts, type]) => {
    const fire = (kind, [x, y], target) => { const t = target || document.elementFromPoint(x, y); t.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: type, isPrimary: true, clientX: x, clientY: y, pressure: 0.6, button: 0, buttons: 1 })); return t; };
    const first = fire("pointerdown", pts[0]);
    for (const q of pts.slice(1)) fire("pointermove", q, first);
    fire("pointerup", pts[pts.length - 1], first);
  }, [pts, type]);
  const drag = (sel, dx, dy) => p.evaluate(([sel, dx, dy]) => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect(), x = r.left + Math.min(20, r.width / 2), y = r.top + Math.min(20, r.height / 2);
    const ev = (k, x, y) => new PointerEvent(k, { bubbles: true, cancelable: true, pointerId: 3, pointerType: "pen", clientX: x, clientY: y, button: 0, buttons: 1 });
    el.dispatchEvent(ev("pointerdown", x, y)); dispatchEvent(ev("pointermove", x + dx, y + dy)); dispatchEvent(ev("pointerup", x + dx, y + dy));
  }, [sel, dx, dy]);
  const wob = (x, y, i) => [x + Math.sin(i * 1.7) * 2.5, y + Math.cos(i * 2.3) * 2.5];
  const loop = (cx, cy, rx, ry) => Array.from({ length: 36 }, (_, i) => [cx + rx * Math.cos(i / 35 * 6.3), cy + ry * Math.sin(i / 35 * 6.3)]);
  const ink = () => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const id = location.hash.replace("#note-", ""); const q = r.result.transaction("notes").objectStore("notes").get(id); q.onsuccess = () => { res(q.result || {}); r.result.close(); }; }; }));

  await p.goto(BASE);
  await p.waitForSelector("#dial");

  /* ----- a new note: pick the paper ----- */
  await p.click(".hbtn[data-act='blank']");
  await p.waitForSelector("#editor .ProseMirror");
  ok(!(await p.$(".newpaper")) && await p.getAttribute("#paper", "data-paper") === "blank", "a new note opens at once, on blank paper the first time");
  await p.click("#markTools"); await p.click('.notetools [data-a="page"]'); await p.click('.ntpop [data-p="dotted"]');
  await p.waitForTimeout(300); await p.keyboard.press("Escape"); await p.keyboard.press("Escape");
  ok(await p.getAttribute("#paper", "data-paper") === "dotted" && (await ink()).paper === "dotted", "picking Dotted from the Page menu puts the note on dotted paper");
  ok(await p.$eval("#paper", e => { const r = e.getBoundingClientRect(); return r.left <= 0 && r.right >= document.documentElement.clientWidth; }), "the sheet reaches both edges of the screen");

  /* ----- the course list ----- */
  await p.click("#courseBtn");
  await p.waitForSelector("#courseList:not([hidden])");
  const [pill, list] = await p.evaluate(() => ["#courseWrap", "#courseList"].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; }));
  ok(Math.abs(pill[0] - list[0]) <= 2 && Math.abs(pill[1] - list[1]) <= 2, `the course list is exactly as wide as its pill (${pill} / ${list})`);
  await p.keyboard.press("End"); await p.keyboard.press("Enter");
  await p.waitForSelector("#newCourse:not([hidden])");
  await p.fill("#newCourse", "Econ 101"); await p.keyboard.press("Enter");
  await p.waitForTimeout(300);
  ok(/Econ 101/i.test(await p.textContent("#courseName")) && /Econ 101/i.test(await p.$eval("#courseSel", e => e.options[e.selectedIndex].text)), "+ New course… from the list makes the course and moves the note into it");

  /* ----- shapes, text, gradient highlight ----- */
  const box = await (await p.$("#ewrap")).boundingBox();
  const X = box.x + 60, Y = box.y + 120;
  await stroke([[X, Y], [X + 1, Y + 1]]); // the pencil brings up the pen bar
  await p.click('.inkbar [data-a="undo"]').catch(() => {});
  await p.click('.notetools .nt[data-t="shape"]');
  const rect = []; for (let i = 0; i <= 15; i++) rect.push(wob(X + i * 12, Y, i)); for (let i = 0; i <= 8; i++) rect.push(wob(X + 180, Y + i * 10, i)); for (let i = 0; i <= 15; i++) rect.push(wob(X + 180 - i * 12, Y + 80, i)); for (let i = 0; i <= 8; i++) rect.push(wob(X, Y + 80 - i * 10, i));
  await stroke(rect);
  await p.waitForTimeout(250);
  let n = await ink();
  const last = n.ink[n.ink.length - 1];
  ok(last && last.pts.length / 3 === 41 && new Set(last.pts.filter((_, i) => i % 3 === 1).map(v => v.toFixed(3))).size <= 25, "a rough box drawn with the shape tool snaps to a clean rectangle");
  await p.click('.notetools .nt[data-t="text"]');
  await stroke([[X + 260, Y + 40], [X + 260, Y + 40]]);
  await p.waitForSelector(".inktext");
  await p.type(".inktext", "Demand curve");
  await p.click("#ptitle");
  await p.waitForTimeout(250);
  n = await ink();
  ok(n.ink.some(s => s.tool === "text" && s.text === "Demand curve"), "the text tool places a text box on the page and keeps it with the note");
  await p.click('.notetools .nt[data-t="hl"]');
  await p.click('.inkbar [data-hg="lagoon"]');
  await stroke(Array.from({ length: 10 }, (_, i) => [X + i * 20, Y + 130]));
  await p.waitForTimeout(250);
  n = await ink();
  ok(n.ink.some(s => s.tool === "hl" && s.grad === "lagoon"), "a gradient highlighter stroke keeps its gradient");

  /* ----- the select lasso ----- */
  await p.click('.notetools .nt[data-t="select"]');
  await stroke(loop(X + 90, Y + 40, 130, 70));
  await p.waitForSelector(".inksel");
  const before = (await ink()).ink.find(s => s.pts.length / 3 === 41).pts.slice(0, 2);
  await drag(".inksel", 50, 20);
  await p.waitForTimeout(300);
  const moved = (await ink()).ink.find(s => s.pts.length / 3 === 41).pts.slice(0, 2);
  ok(moved[0] > before[0] + 0.03 && moved[1] > before[1] + 0.01, "dragging a selection moves what the lasso caught");
  const w0 = await p.$eval(".inksel", e => e.getBoundingClientRect().width);
  await drag(".inkselh", 60, 30);
  await p.waitForTimeout(300);
  ok(await p.$eval(".inksel", e => e.getBoundingClientRect().width) > w0 + 40, "dragging its corner resizes it");
  const count = (await ink()).ink.length;
  await p.click('.inkselbar [data-sa="dup"]'); await p.waitForTimeout(300);
  ok((await ink()).ink.length === count + 1, "Duplicate copies it");
  await p.click('.inkselbar [data-sa="del"]'); await p.waitForTimeout(300);
  ok((await ink()).ink.length === count, "Delete removes the copy");
  await p.click('.inkbar [data-a="undo"]'); await p.waitForTimeout(300);
  ok((await ink()).ink.length === count + 1, "and undo brings it back");

  /* ----- tools in the Marker menu, the tool's settings on the pen bar; redo, tape, the eraser's modes, draw-and-hold ----- */
  const Y2 = Y + 260;
  const tool = t => p.click(`.notetools .nt[data-t="${t}"]`);
  const closePops = () => p.evaluate(() => document.querySelector("#ptitle").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await tool("pen");
  let c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 12 }, (_, i) => wob(X + i * 14, Y2, i)));
  await p.waitForTimeout(250);
  await p.click('.inkbar [data-a="undo"]'); await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0, "undo takes the stroke back");
  await p.click('.inkbar [data-a="redo"]'); await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0 + 1, "redo on the pen bar puts it back");
  const bars = await p.evaluate(() => ({ topTools: document.querySelectorAll(".notetools .nttools [data-t]").length, barTools: document.querySelectorAll(".inkbar [data-t]").length, barColors: document.querySelectorAll(".inkbar .iopts [data-c]").length, barSizes: document.querySelectorAll(".inkbar .iopts [data-pw]").length, topColors: document.querySelectorAll(".notetools .ntrow [data-c]").length }));
  ok(bars.topTools >= 9 && bars.barTools === 0 && bars.barColors >= 6 && bars.barSizes === 3 && bars.topColors === 0, `the tools are in the Marker menu and the pen bar holds the pen's colors and sizes (${JSON.stringify(bars)})`);
  await p.click('.inkbar [data-a="tools"]');
  const tl = await p.evaluate(() => { const b = document.querySelector('.inkbar [data-a="tools"]').getBoundingClientRect(), q = document.querySelector('.inkpop[data-for="tools"]'), r = q.getBoundingClientRect(); return { shown: !q.hidden, above: r.bottom <= b.top, col: getComputedStyle(q).flexDirection, img: /gradient/.test(getComputedStyle(q).backgroundImage), n: q.querySelectorAll("[data-t]").length }; });
  ok(tl.shown && tl.above && tl.col === "column" && tl.img && tl.n >= 8, `the pen bar's tool button opens the tools as a vertical gradient pop-up (${JSON.stringify(tl)})`);
  await p.click('.inkpop[data-for="tools"] [data-t="hl"]');
  ok(await p.$eval(".inkbar .ibtname", e => e.textContent) === "Highlighter" && (await p.$$(".inkbar .iopts [data-hg]")).length === 3, "picking the highlighter there shows its colors and gradients on the bar");
  await tool("pen");
  await p.click('.inkbar [data-a="opts"]');
  ok(await p.isVisible('.inkpop[data-for="opts"] [data-ps="ball"]') && await p.isVisible('.inkpop[data-for="opts"] [data-wr]'), "⋯ on the pen bar opens all the pen's options (pen type, thickness slider)");
  await closePops();
  await tool("pen"); // the tool in hand, tapped again: its colors and thickness drop down below the top toolbar
  const dd = await p.evaluate(() => { const q = document.querySelector(".ntpop"), r = q.getBoundingClientRect(), t = document.querySelector(".ntrow").getBoundingClientRect(); return { shown: !q.hidden, below: r.top >= t.bottom - 1, colors: q.querySelectorAll("[data-c]").length, sizes: q.querySelectorAll("[data-pw]").length }; });
  ok(dd.shown && dd.below && dd.colors >= 12 && dd.sizes === 3, `tapping the pen in hand opens its colors and thickness under the tools (${JSON.stringify(dd)})`);
  await p.click('.ntpop [data-c="#8338ec"]');
  await p.click('.ntpop [data-pw="4.4"]');
  await closePops();
  await stroke(Array.from({ length: 12 }, (_, i) => wob(X + i * 14, Y2 + 40, i)));
  await p.waitForTimeout(250);
  n = await ink(); let lastS = n.ink[n.ink.length - 1];
  ok(lastS.color === "#8338ec" && lastS.w === 4.4, `a color and thickness picked from the top toolbar are what the pen writes with (${lastS.color} ${lastS.w})`);
  await tool("tape");
  await stroke([[X, Y2 + 90], [X + 80, Y2 + 92], [X + 160, Y2 + 90]]);
  await p.waitForTimeout(250);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(lastS.tool === "tape" && lastS.pts.length === 6, "the tape tool lays a straight strip of tape");
  ok(!(await p.$('.notetools [data-t="laser"]')) && !(await p.$('.inkbar [data-t="laser"]')), "there's no laser pointer");
  await tool("erase");
  await p.click('.inkbar .iopts [data-ew="1"]');
  c0 = (await ink()).ink.length;
  await stroke([[X + 70, Y2 + 25], [X + 70, Y2 + 55]]);
  await p.waitForTimeout(300);
  n = await ink();
  ok(n.ink.length === c0 - 1 && !n.ink.some(s => s.color === "#8338ec"), `the Whole stroke eraser removes the stroke it touches in one piece (${c0} -> ${n.ink.length})`);
  await p.click('.inkbar .iopts [data-ew="0"]');
  await tool("pen");
  await closePops();
  await p.evaluate(([x, y]) => new Promise(res => {
    const t = document.elementFromPoint(x, y), ev = (k, x, y) => new PointerEvent(k, { bubbles: true, cancelable: true, composed: true, pointerId: 8, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: 0.6, button: 0, buttons: 1 });
    t.dispatchEvent(ev("pointerdown", x, y));
    for (let i = 1; i <= 15; i++) t.dispatchEvent(ev("pointermove", x + i * 12, y + Math.sin(i) * 3));
    setTimeout(() => { t.dispatchEvent(ev("pointerup", x + 180, y)); res(); }, 750);
  }), [X, Y2 - 30]);
  await p.waitForTimeout(250);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  const ys = lastS.pts.filter((_, i) => i % 3 === 1);
  ok(ys.length === 17 && ys.every((y, i) => Math.abs(y - (ys[0] + (ys[16] - ys[0]) * i / 16)) < 0.0003), "drawing a wobbly line and holding still snaps it straight");

  /* ----- the sheet runs edge to edge; ink may use all of it and nothing goes past it ----- */
  const edge = await p.evaluate(() => { const w = document.querySelector("#ewrap"), cs = getComputedStyle(w), r = w.getBoundingClientRect(), s = document.querySelector("#paper").getBoundingClientRect(), rail = document.querySelector("#rail").getBoundingClientRect(); return { pl: parseFloat(cs.paddingLeft), pr: parseFloat(cs.paddingRight), W: r.width, hi: (s.right - r.left) / r.width, railIn: rail.right <= s.right && rail.left >= s.left, whole: s.left <= 0 && s.right >= document.documentElement.clientWidth }; });
  ok(edge.whole, "the writing sits on one sheet that reaches the edges of the screen");
  ok(Math.abs(edge.pl - edge.pr) < 1, `the writing has the same margin on both sides (${edge.pl} / ${edge.pr})`);
  ok(edge.railIn, "the markers' rail is on the sheet, not past its edge");
  const hi = edge.hi;
  const eb = await (await p.$("#ewrap")).boundingBox();
  await stroke(Array.from({ length: 24 }, (_, i) => [eb.x + eb.width - 200 + i * 30, Y2 + 200]));
  await p.waitForTimeout(250);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(Math.max(...lastS.pts.filter((_, i) => i % 3 === 0)) <= hi + 1e-3, `writing past the right edge stops at it (${Math.max(...lastS.pts.filter((_, i) => i % 3 === 0))} <= ${hi.toFixed(4)})`);

  /* ----- Insert: a text box, a sticky note, a shape, a picture, a checklist ----- */
  const insert = async k => { await p.click('.notetools [data-a="insert"]'); await p.click(`.ntpop [data-ins="${k}"]`); };
  await insert("text");
  await p.waitForSelector(".inktext");
  await p.type(".inktext", "A long note that keeps going and going so that it has to wrap before the right edge of the page");
  await p.click("#ptitle"); await p.waitForTimeout(300);
  n = await ink(); lastS = n.ink.find(s => s.tool === "text" && /keeps going/.test(s.text));
  ok(lastS && lastS.mw > 0 && lastS.pts[0] + lastS.mw <= hi + 1e-3, "Insert → Text box puts a text box on the page that wraps at the right edge");
  await insert("sticky");
  await p.waitForSelector(".inktext.sticky");
  await p.type(".inktext", "Ask about this");
  await p.click("#ptitle"); await p.waitForTimeout(300);
  ok((await ink()).ink.some(s => s.tool === "text" && s.bg && s.text === "Ask about this"), "Insert → Sticky note puts a sticky note on the page");
  c0 = (await ink()).ink.length;
  await insert("rect");
  await p.waitForSelector(".inksel");
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(n.ink.length === c0 + 1 && lastS.tool === "pen" && lastS.pts.length / 3 === 41, "Insert → Rectangle draws a clean rectangle and selects it");
  await closePops();
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEIGBkZGRgAAB8BA/8i1t0OAAAAAElFTkSuQmCC", "base64");
  await p.click('.notetools [data-a="insert"]');
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click('.ntpop [data-ins="image"]')]);
  await chooser.setFiles({ name: "diagram.png", mimeType: "image/png", buffer: PNG });
  await p.waitForSelector(".inksel");
  await p.waitForTimeout(300);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(lastS.tool === "img" && /^data:image\/jpeg;base64,/.test(lastS.src) && lastS.ar > 0, "Insert → Picture puts the picture on the page, selected");
  await drag(".inksel", 3000, 0);
  await p.waitForTimeout(300);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(lastS.pts[0] + lastS.w / 800 <= hi + 2e-3, `dragging it far to the right stops it at the page's edge (${(lastS.pts[0] + lastS.w / 800).toFixed(4)} <= ${hi.toFixed(4)})`);
  await closePops();
  await insert("check");
  await p.waitForTimeout(200);
  ok(!!(await p.$('#editor ul[data-type="taskList"]')), "Insert → Checklist adds a checklist to the text");

  /* ----- Transcribe ----- */
  await p.click('.notetools [data-a="transcribe"]');
  ok(await p.getAttribute('.notetools [data-a="transcribe"]', "aria-pressed") === "false", "without a way to read handwriting (no iPad Scribble, no recognizer), Transcribe says so and stays off");
  await p.evaluate(() => {
    window.HandwritingStroke = class { constructor() { this.p = []; } addPoint(q) { this.p.push(q); } };
    Object.defineProperty(navigator, "createHandwritingRecognizer", { configurable: true, value: async () => ({ startDrawing: () => { const s = []; return { addStroke: x => s.push(x), getPrediction: async () => (s.length ? [{ text: "hello" }] : []) }; }, finish() {} }) });
  });
  await p.click('.notetools [data-a="transcribe"]');
  ok(await p.getAttribute('.notetools [data-a="transcribe"]', "aria-pressed") === "true", "with one, Transcribe turns on");
  await tool("pen"); await closePops();
  c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 12 }, (_, i) => wob(X + i * 8, Y2 + 240, i)));
  await p.waitForTimeout(1700);
  n = await ink();
  const ty = (Y2 + 240 - eb.y) / eb.width;
  ok(!n.ink.some(s => s.tool === "pen" && Math.abs(s.pts[1] - ty) < 0.006) && n.ink.some(s => s.tool === "text" && s.text === "hello"), `what the pen writes turns into text a moment later (${c0} -> ${n.ink.length}: ${JSON.stringify(n.ink.slice(-2).map(s => [s.tool, s.text, s.pts.length]))})`);
  await p.click('.notetools [data-a="transcribe"]');

  /* ----- pages: the Page menu on the top bar ----- */
  const pageMenu = () => p.click('.notetools [data-a="page"]');
  await pageMenu();
  ok(await p.isVisible('.ntpop.pagemenu .pgpaper[data-p="dotted"][aria-pressed="true"]'), "the Page menu on the top bar shows the paper the page is on");
  await p.click('.ntpop [data-p="ruled"]');
  await p.waitForTimeout(300);
  ok((await ink()).paper === "ruled" && await p.getAttribute("#paper", "data-paper") === "ruled" && await p.isVisible(".ntpop.pagemenu"), "picking Lined there changes the paper and keeps the menu open");
  await p.click('.ntpop [data-lm="manual"]');
  await p.waitForTimeout(300);
  ok(await p.isVisible("#addPage"), "Add pages myself shows an Add page button");
  await p.click("#addPage");
  await p.waitForSelector(".newpaper");
  const offered = await p.$$eval("[data-newpaper]", bs => bs.map(b => b.dataset.newpaper + ":" + b.querySelector("small").textContent));
  ok(offered.length === 4 && /^ruled:Same as the last page/.test(offered[0]), `Add page offers the last page's paper first, then the others (${offered.join(" | ")})`);
  await p.click('[data-newpaper="graph"]');
  await p.waitForTimeout(500);
  n = await ink();
  const pgs = await p.$$eval(".pg", e => e.map(x => x.dataset.paper));
  ok(n.layout && n.layout.mode === "manual" && n.layout.papers.at(-1) === "graph" && pgs.at(-1) === "graph" && pgs.length >= 2, `a new page on graph paper is added (${pgs})`);
  ok(await p.$$eval(".pg", e => e.length >= 2 && e.every(x => x.getBoundingClientRect().left <= 0 && x.getBoundingClientRect().right >= document.documentElement.clientWidth) && e[1].getBoundingClientRect().top - e[0].getBoundingClientRect().bottom >= 20), "each page is its own sheet, with a gap between pages");
  await pageMenu();
  ok((await p.$$(".ntpop .pgjump [data-goto]")).length >= 2, "the Page menu lists the pages to go to");
  await p.click('.ntpop [data-goto="0"]');
  await p.waitForTimeout(500);
  await pageMenu();
  await p.click('.ntpop [data-ls="a4"]');
  await p.click('.ntpop [data-lm="auto"]');
  await p.waitForTimeout(300);
  n = await ink();
  ok(n.layout && n.layout.mode === "auto" && n.layout.size === "a4" && await p.isHidden("#addPage"), "Split into pages, on A4, splits the note into pages by itself");
  await p.click('.ntpop [data-lm=""]');
  await p.waitForTimeout(300);
  ok(!(await ink()).layout && !(await p.$(".paper.paged")) && (await p.$$(".pg")).length === 1, "One long page goes back to one sheet");
  await closePops();
  await p.click('.inkbar [data-a="done"]').catch(() => {});

  /* ----- the title is on the page, the tools in the bar; keyboard shortcuts; the More menu: Read only, Draw with finger ----- */
  ok(await p.evaluate(() => !!document.querySelector("#paper #ptitle") && !!document.querySelector("#noteBar #toolbar") && !document.querySelector("#noteBar #ptitle")), "the note's title is on the page and the Format bar is in the bar above it");
  const pressed = t => p.getAttribute(`.notetools .nt[data-t="${t}"]`, "aria-pressed");
  await p.evaluate(() => document.activeElement?.blur());
  await p.keyboard.press("h");
  ok(await pressed("hl") === "true", "H picks the highlighter");
  await p.keyboard.press("p");
  ok(await pressed("pen") === "true" && /\(P\)/.test(await p.getAttribute('.notetools .nt[data-t="pen"]', "title")), "P picks the pen, and the pen's tooltip says so");
  await closePops();
  await p.evaluate(() => document.activeElement?.blur());
  await p.evaluate(() => { const w = document.querySelector("#ewrap"); scrollBy(0, w.getBoundingClientRect().top - 260); document.querySelectorAll(".stage, main").forEach(e => e.scrollBy(0, w.getBoundingClientRect().top - 260)); });
  const hb = await (await p.$("#ewrap")).boundingBox(), hx = hb.x + 80, hy = hb.y + 140;
  c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 10 }, (_, i) => wob(hx + i * 9, hy, i)));
  await p.waitForTimeout(250);
  const at = y => p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y), w = document.querySelector("#ewrap").getBoundingClientRect(), pp = document.querySelector("#paper"); return `${e.tagName}.${e.className} wrap ${Math.round(w.top)}-${Math.round(w.bottom)} y ${Math.round(y)} ${pp.dataset.inktool} ${pp.className}`; }, [hx, y]);
  ok((await ink()).ink.length === c0 + 1, `a stroke to undo (${await at(hy)})`);
  await p.keyboard.press("Control+z");
  await p.waitForTimeout(300);
  ok((await ink()).ink.length === c0, "Ctrl+Z undoes the last stroke");
  await p.keyboard.press("Control+Shift+z");
  await p.waitForTimeout(300);
  ok((await ink()).ink.length === c0 + 1, "Ctrl+Shift+Z brings it back");
  await p.click('.notetools [data-a="more"]');
  ok(await p.isVisible(".ntpop .kbdlist") && await p.isVisible(".ntpop [data-ro]") && await p.isVisible(".ntpop [data-fi]"), "More on the top bar has Read only, Draw with finger and the keyboard shortcuts");
  await p.click(".ntpop [data-ro]");
  await p.waitForTimeout(200);
  ok(await p.$eval("#paper", e => e.classList.contains("readonly")) && await p.getAttribute(".ntpop [data-ro]", "aria-pressed") === "true", "More → Read only turns it on");
  c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 10 }, (_, i) => wob(hx + i * 9, hy + 40, i)));
  await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0 && !(await p.$eval("#editor .ProseMirror", e => e.isContentEditable)), "in Read only the pen leaves no mark and the text can't be changed");
  await closePops();
  await tool("pen");
  ok(!(await p.$eval("#paper", e => e.classList.contains("readonly"))), "tapping a tool ends Read only");
  await closePops();
  c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 10 }, (_, i) => wob(hx + i * 9, hy + 40, i)), "touch");
  await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0, "a finger doesn't write until Draw with finger is on");
  await p.click('.notetools [data-a="more"]');
  await p.click(".ntpop [data-fi]");
  await closePops();
  await stroke(Array.from({ length: 10 }, (_, i) => wob(hx + i * 9, hy + 40, i)), "touch");
  await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0 + 1 && await p.$eval("#paper", e => e.classList.contains("fingerink")), `with Draw with finger on, a finger writes (${await at(hy + 40)})`);
  await p.click('.notetools [data-a="more"]');
  await p.click(".ntpop [data-fi]");
  await closePops();
  await p.click('.inkbar [data-a="done"]').catch(() => {});

  /* ----- themes: one for the whole app (header → Themes), and a sheet colour for each note (Page menu) ----- */
  await p.click("#paletteBtn");
  await p.waitForSelector(".themepop");
  await p.waitForTimeout(250);
  const popLook = await p.evaluate(() => {
    const pop = document.querySelector(".themepop"), r = pop.getBoundingClientRect(), b = document.querySelector("#paletteBtn").getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height - 10, 240));
    return { groups: [...pop.querySelectorAll("h6")].map(h => h.textContent).join(","), cards: pop.querySelectorAll(".thcard").length, free: pop.querySelectorAll(".thcard:not(.locked)").length, gap: Math.round(r.top - b.bottom), pointer: Math.abs(parseFloat(pop.style.getPropertyValue("--cx")) - (b.left + b.width / 2 - parseFloat(pop.style.left))), onTop: !!hit?.closest(".themepop"), now: pop.querySelectorAll(".thcard.now").length };
  });
  ok(popLook.groups === "Seasons,Holidays,Scenes,Everyday,Your colour" && popLook.cards === 34 && popLook.free === 12 && await p.isVisible('.themepop .thcard[data-palette-pick="violet"][aria-pressed="true"]'), `Themes shows Through the year, then Seasons, Holidays, Everyday and Your colour; the seven everyday themes are free; the current one is picked (${JSON.stringify(popLook)})`);
  ok(popLook.gap >= 6 && popLook.gap <= 14 && popLook.pointer <= 2 && popLook.onTop, `the pop-up hangs from its button, pointer on it, over the dial and notes (${JSON.stringify(popLook)})`);
  ok(popLook.now >= 1 && await p.isVisible('.themepop .thcard[data-palette-pick="halloween"]') && await p.isVisible('.themepop .thcard[data-palette-pick="lunar"]') && !(await p.$('.themepop [data-palette-pick="christmas"]')), "the season in now is marked, and the holidays include Halloween and Lunar New Year (none religious)");
  const cobalt = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--cobalt").trim());
  const was = await cobalt();
  await p.click('.themepop [data-palette-pick="ocean"]');
  await p.waitForTimeout(500);
  ok(await p.evaluate(() => document.documentElement.dataset.palette === "ocean" && localStorage.getItem("lb-palette") === "ocean") && (await cobalt()) !== was && await p.isVisible('.themepop .thcard[data-palette-pick="ocean"][aria-pressed="true"]'), "tapping Ocean recolours the app at once and the pop-up stays open to try another");
  await p.click('.themepop [data-theme-pick="dark"]');
  await p.waitForTimeout(500);
  ok(await p.evaluate(() => document.documentElement.dataset.theme === "dark" && getComputedStyle(document.documentElement).getPropertyValue("--desk").trim().toUpperCase() === "#0B1A26"), "every app theme has a dark side too");
  // seasons and holidays: Pro. Locked without it; a tap shows Pro instead of applying them; with Pro they apply, scene or pattern and all
  const seasons = await p.$$eval(".themepop .thcard.locked", e => e.map(x => x.dataset.palettePick));
  ok(seasons.length === 22 && ["seasonal", "spring", "summer", "fall", "winter", "newyear", "lunar", "valentine", "earthday", "july4", "halloween", "thanksgiving", "library", "stars", "cafe", "aurora", "deepsea", "dunes", "city", "rainforest", "lake", "orbit"].every(k => seasons.includes(k)) && (await p.$$(".themepop .thcard.locked .thpro")).length === 22, `without Pro, Through the year and every season and holiday are marked Pro (${seasons})`);
  await p.click('.themepop [data-palette-pick="halloween"]');
  await p.waitForSelector("#pro");
  ok(await p.evaluate(() => document.documentElement.dataset.palette === "ocean" && !document.documentElement.dataset.season), "a tap on a locked seasonal theme opens Pro and leaves the theme as it was");
  await p.click("#pro .proclose");
  await p.evaluate(() => localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })));
  await p.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "lb-palette" }))); // re-reads; Pro is checked on every apply
  await p.click("#paletteBtn"); await p.waitForSelector(".themepop");
  ok((await p.$$(".themepop .thcard.locked")).length === 0, "with Pro nothing is locked");
  await p.click('.themepop [data-palette-pick="halloween"]');
  await p.waitForTimeout(500);
  ok(await p.evaluate(() => { const r = document.documentElement; return r.dataset.palette === "halloween" && r.dataset.season === "halloween" && /svg/.test(getComputedStyle(document.querySelector('#desk'), '::before').backgroundImage); }), "with Pro, Halloween applies with its scene behind the desk");
  await p.click('.themepop [data-palette-pick="library"]');
  await p.waitForTimeout(500);
  ok(await p.evaluate(() => { const r = document.documentElement; return r.dataset.palette === "library" && r.dataset.season === "library" && /svg/.test(getComputedStyle(document.querySelector('#desk'), '::before').backgroundImage); }), "with Pro, Library (an all-year scene) applies with its drawing behind the desk");
  await p.click('.themepop [data-palette-pick="july4"]');
  await p.waitForTimeout(500);
  ok(await p.evaluate(() => { const r = document.documentElement; return r.dataset.palette === "july4" && !r.dataset.season && getComputedStyle(document.body).backgroundImage.startsWith('url("data:image/svg'); }), "the Fourth of July has no scene: it recolours the app and draws its pattern on the desk");
  const scenes = () => p.$$eval(".themepop .thsect .thprev.art", cards => cards.map(c => getComputedStyle(c).backgroundImage));
  const night = await scenes();
  await p.click('.themepop [data-theme-pick="light"]');
  const day = await scenes();
  ok(day.length === 16 && night.length === 16 && new Set([...day, ...night]).size === 32 && [...day, ...night].every(s => s.includes("image/svg+xml")), "the four seasons, Valentine's, Halloween and the ten scenes have distinct day and night art on their cards");
  await p.click('.themepop [data-theme-pick="dark"]');
  // Your colour: one colour in, the theme follows the golden ratio
  await p.$eval(".themepop [data-own-in]", i => { i.value = "#e8590c"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); });
  await p.waitForTimeout(400);
  const own = await p.evaluate(() => { const r = document.documentElement, cs = getComputedStyle(r); return { pal: r.dataset.palette, g5: cs.getPropertyValue("--g5").trim(), g7: cs.getPropertyValue("--g7").trim(), chips: document.querySelectorAll(".themepop .thchip").length, used: document.querySelector(".themepop [data-palette-pick=own]")?.getAttribute("aria-pressed") }; });
  ok(own.pal === "own" && own.g5 === "#E8590C" && own.g7 !== own.g5 && own.chips === 4 && own.used === "true", `picking your own colour themes the app from it, with its accent, light and dark shown (${JSON.stringify(own)})`);
  await p.click('.themepop [data-palette-pick="halloween"]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.documentElement.style.getPropertyValue("--g5")), "switching away clears your colour from the page");
  await p.click('.themepop [data-palette-pick="seasonal"]');
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => localStorage.getItem("lb-palette") === "seasonal" && ["spring", "summer", "fall", "winter", "newyear", "lunar", "valentine", "earthday", "july4", "halloween", "thanksgiving"].includes(document.documentElement.dataset.palette)), "Through the year picks the season or holiday that's in now");
  await p.keyboard.press("Escape");
  ok(!(await p.$(".themepop")) && await p.evaluate(() => document.activeElement?.id === "paletteBtn"), "Esc closes Themes and goes back to its button");
  await p.evaluate(() => localStorage.setItem("lb-pro", JSON.stringify({ on: false, trial: true })));
  await p.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "lb-palette" })));
  ok(await p.evaluate(() => !document.documentElement.dataset.palette && !document.documentElement.dataset.season && localStorage.getItem("lb-palette") === "seasonal"), "when Pro ends Through the year goes back to the default, and returns if Pro does");
  await p.evaluate(() => localStorage.setItem("lb-palette", "ocean")); await p.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "lb-palette" })));
  await tool("pen");
  await p.click('.notetools [data-a="style"]');
  await p.click('.ntpop [data-c="#1f2430"]');
  await p.click('.notetools [data-a="page"]');
  ok((await p.$$(".ntpop .pgsheet")).length === 11 && await p.isVisible('.ntpop .pgsheet[data-sheet=""][aria-pressed="true"]'), "the Page menu has sheet colours for this note, starting with Match app");
  await p.click('.ntpop .pgsheet[data-sheet="cream"]');
  await p.waitForTimeout(400);
  const sheetLook = () => p.evaluate(() => { return { sheet: document.querySelector("#paper").dataset.sheet, bg: getComputedStyle(document.querySelector("#paper")).backgroundColor, ink: getComputedStyle(document.querySelector('.notetools [data-a="style"]')).getPropertyValue("--ssw").trim().toLowerCase() }; });
  let look = await sheetLook();
  ok((await ink()).sheet === "cream" && look.sheet === "cream" && look.bg === "rgb(251, 245, 230)", `picking Cream puts this note on a cream sheet, even with the app dark (${JSON.stringify(look)})`);
  ok(look.ink !== "#e9e9f2", `on a light sheet black ink stays dark, even with the app dark (${look.ink})`);
  await p.click('.ntpop .pgsheet[data-sheet="chalk"]');
  await p.waitForTimeout(400);
  look = await sheetLook();
  ok(look.sheet === "chalk" && look.ink === "#e9e9f2", `on a Chalkboard sheet black ink shows light (${look.ink})`);
  await p.reload();
  await p.waitForSelector("#editor .ProseMirror");
  ok(await p.evaluate(() => document.querySelector("#paper").dataset.sheet === "chalk" && document.documentElement.dataset.palette === "ocean"), "the note's sheet colour and the app theme both stick after a reload");
  await p.click('.notetools [data-a="page"]');
  await p.click('.ntpop .pgsheet[data-sheet=""]');
  await p.waitForTimeout(300);
  ok(!(await ink()).sheet && !(await p.$eval("#paper", e => e.dataset.sheet)), "Match app takes the note back to the app's theme");
  await closePops();
  await p.click("#settingsBtn");
  await p.waitForSelector("#sClose");
  ok(!(await p.$("#sPalette, #sTheme, .thcard")), "Settings has no themes: they live on the Themes button");
  await p.click("#sClose");
  await p.click("#paletteBtn");
  await p.click('.themepop [data-palette-pick="violet"]');
  await p.click('.themepop [data-theme-pick="system"]');
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => !document.documentElement.dataset.palette), "LiveBoard goes back to the usual look");
  await p.keyboard.press("Escape");

  /* ----- a note with only handwriting is kept when you leave it ----- */
  const id = await p.evaluate(() => location.hash);
  await p.click("#backBtn"); await p.waitForSelector("#dial"); await p.waitForTimeout(600);
  ok(await p.evaluate(h => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").get(h.replace("#note-", "")); q.onsuccess = () => { res(!!q.result && !q.result.deleted); r.result.close(); }; }; }), id), "an untitled note holding only handwriting isn't thrown away");

  /* ----- a page expanded from a marker: the Format bar stays clear of the buttons above it ----- */
  await p.setViewportSize({ width: 796, height: 780 });
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => { const n = q.result.find(x => /^Start here/.test(x.title)); r.result.close(); location.hash = "#note-" + n.id; res(); }; }; }));
  await p.waitForSelector("#rail .rdot");
  await p.click("#rail .rdot"); await p.waitForSelector(".mws");
  await p.click('.mws [data-tab="expand"]');
  await p.click('.mws [data-paper="ruled"]');
  await p.waitForSelector("#paper.frompage"); await p.waitForTimeout(500);
  if (await p.getAttribute("#toolsBtn", "aria-pressed") !== "true") { await p.click("#markTools"); await p.click("#toolsBtn"); }
  await p.click("#editor .ProseMirror"); await p.waitForSelector("#toolbar:not([hidden])"); await p.waitForTimeout(400);
  const gap = await p.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    return { back: r("#sheetClose").right, l: r("#toolbar").left, r: r("#toolbar").right, btn: r("#markTools").left, drop: r("#dropBtn").left };
  });
  ok(gap.l >= gap.back && gap.r <= gap.drop, `the Format bar sits between the way back and the Marker control (${JSON.stringify(gap)})`);

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nall notebook checks pass");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
