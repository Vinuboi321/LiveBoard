/* Notebook tools in a real browser: a new note starts with a choice of paper, the course list is the page's own list
   (as wide as its pill), the pen bar's shape tool snaps rough shapes clean, text boxes and gradient highlights are
   kept with the note, the select lasso moves, resizes, duplicates and deletes what it caught, a note holding only
   handwriting is kept, and on a page expanded from a marker the Format bar stays clear of the buttons above it.
   Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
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
  await p.waitForSelector(".newpaper");
  ok((await p.$$("[data-newpaper]")).length === 4, "a new note asks for its paper: Blank, Lined, Graph or Dotted");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  ok(!(await p.$(".newpaper")) && !!(await p.$("#dial")), "Esc closes the picker without making a note");
  await p.click(".hbtn[data-act='blank']");
  await p.click("[data-newpaper='dotted']");
  await p.waitForSelector("#editor .ProseMirror");
  ok(await p.getAttribute("#paper", "data-paper") === "dotted" && (await ink()).paper === "dotted", "picking Dotted opens the note on dotted paper");
  ok(await p.$eval("#paper", e => parseFloat(getComputedStyle(e).borderLeftWidth) >= 1 && parseFloat(getComputedStyle(e).borderRightWidth) >= 1), "the paper's edges are drawn on both sides");

  /* ----- the course list ----- */
  await p.click("#courseBtn");
  await p.waitForSelector("#courseList:not([hidden])");
  const [pill, list] = await p.evaluate(() => ["#courseWrap", "#courseList"].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; }));
  ok(Math.abs(pill[0] - list[0]) <= 2 && Math.abs(pill[1] - list[1]) <= 2, `the course list is exactly as wide as its pill (${pill} / ${list})`);
  await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter");
  await p.waitForSelector("#newCourse:not([hidden])");
  await p.fill("#newCourse", "Econ 101"); await p.keyboard.press("Enter");
  await p.waitForTimeout(300);
  ok(/Econ 101/i.test(await p.textContent("#courseName")) && /Econ 101/i.test(await p.$eval("#courseSel", e => e.options[e.selectedIndex].text)), "+ New course… from the list makes the course and moves the note into it");

  /* ----- shapes, text, gradient highlight ----- */
  const box = await (await p.$("#ewrap")).boundingBox();
  const X = box.x + 60, Y = box.y + 120;
  await stroke([[X, Y], [X + 1, Y + 1]]); // the pencil brings up the pen bar
  await p.click('.inkbar [data-a="undo"]').catch(() => {});
  await p.click('.inkbar [data-t="shape"]');
  const rect = []; for (let i = 0; i <= 15; i++) rect.push(wob(X + i * 12, Y, i)); for (let i = 0; i <= 8; i++) rect.push(wob(X + 180, Y + i * 10, i)); for (let i = 0; i <= 15; i++) rect.push(wob(X + 180 - i * 12, Y + 80, i)); for (let i = 0; i <= 8; i++) rect.push(wob(X, Y + 80 - i * 10, i));
  await stroke(rect);
  await p.waitForTimeout(250);
  let n = await ink();
  const last = n.ink[n.ink.length - 1];
  ok(last && last.pts.length / 3 === 41 && new Set(last.pts.filter((_, i) => i % 3 === 1).map(v => v.toFixed(3))).size <= 25, "a rough box drawn with the shape tool snaps to a clean rectangle");
  await p.click('.inkbar [data-t="text"]');
  await stroke([[X + 260, Y + 40], [X + 260, Y + 40]]);
  await p.waitForSelector(".inktext");
  await p.type(".inktext", "Demand curve");
  await p.click("#ptitle");
  await p.waitForTimeout(250);
  n = await ink();
  ok(n.ink.some(s => s.tool === "text" && s.text === "Demand curve"), "the text tool places a text box on the page and keeps it with the note");
  await p.click('.inkbar [data-t="hl"]');
  await p.click('.inkbar [data-hg="lagoon"]');
  await stroke(Array.from({ length: 10 }, (_, i) => [X + i * 20, Y + 130]));
  await p.waitForTimeout(250);
  n = await ink();
  ok(n.ink.some(s => s.tool === "hl" && s.grad === "lagoon"), "a gradient highlighter stroke keeps its gradient");

  /* ----- the select lasso ----- */
  await p.click('.inkbar [data-t="select"]');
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

  /* ----- redo, the top toolbar, the pop-ups, tape, laser, the eraser's modes, draw-and-hold ----- */
  const Y2 = Y + 260;
  await p.click('.inkbar [data-t="pen"]');
  let c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 12 }, (_, i) => wob(X + i * 14, Y2, i)));
  await p.waitForTimeout(250);
  await p.click('.inkbar [data-a="undo"]'); await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0, "undo takes the stroke back");
  await p.click('.inkbar [data-a="redo"]'); await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0 + 1, "redo on the pen bar puts it back");
  if (await p.$eval('.inkpop[data-for="pen"]', e => e.hidden)) await p.click('.inkbar [data-t="pen"]');
  const pop = await p.evaluate(() => { const b = document.querySelector('.inkbar .ib[data-t="pen"]').getBoundingClientRect(), q = document.querySelector('.inkpop[data-for="pen"]'); const r = q.getBoundingClientRect(); return { shown: !q.hidden, above: r.bottom <= b.top, col: getComputedStyle(q).flexDirection, img: getComputedStyle(q).backgroundImage }; });
  ok(pop.shown && pop.above && pop.col === "column" && /gradient/.test(pop.img), `tapping the active pen opens its options as a vertical gradient pop-up above the bar (${JSON.stringify({ ...pop, img: pop.img.slice(0, 20) })})`);
  await p.click('.inkbar [data-t="pen"]');
  ok(await p.isVisible(".notetools .ntcolors") && (await p.$$(".notetools .ntcolors [data-c]")).length >= 12 && (await p.$$(".notetools .ntsizes [data-pw]")).length === 3, "the top toolbar shows the pen's colors and thicknesses");
  await p.click('.notetools .ntcolors [data-c="#8338ec"]');
  await p.click('.notetools .ntsizes [data-pw="4.4"]');
  await stroke(Array.from({ length: 12 }, (_, i) => wob(X + i * 14, Y2 + 40, i)));
  await p.waitForTimeout(250);
  n = await ink(); let lastS = n.ink[n.ink.length - 1];
  ok(lastS.color === "#8338ec" && lastS.w === 4.4, `a color and thickness picked on the top toolbar are what the pen writes with (${lastS.color} ${lastS.w})`);
  await p.click('.notetools [data-a="more"]');
  ok(await p.isVisible(".ntpop") && await p.$eval(".ntpop", e => getComputedStyle(e).flexDirection === "column"), "the top toolbar's more button opens the tool's full options");
  await p.click('.notetools [data-a="more"]');
  await p.click('.inkbar [data-t="tape"]');
  await stroke([[X, Y2 + 90], [X + 80, Y2 + 92], [X + 160, Y2 + 90]]);
  await p.waitForTimeout(250);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  ok(lastS.tool === "tape" && lastS.pts.length === 6, "the tape tool lays a straight strip of tape");
  await p.click('.inkbar [data-t="laser"]');
  c0 = (await ink()).ink.length;
  await stroke(Array.from({ length: 10 }, (_, i) => [X + i * 15, Y2 + 130]));
  await p.waitForTimeout(250);
  ok((await ink()).ink.length === c0, "the laser pointer never saves its trail");
  await p.click('.inkbar [data-t="erase"]');
  await p.click('.inkpop[data-for="erase"] [data-ew="1"]');
  c0 = (await ink()).ink.length;
  await stroke([[X + 70, Y2 + 25], [X + 70, Y2 + 55]]);
  await p.waitForTimeout(300);
  n = await ink();
  ok(n.ink.length === c0 - 1 && !n.ink.some(s => s.color === "#8338ec"), `the Whole stroke eraser removes the stroke it touches in one piece (${c0} -> ${n.ink.length})`);
  await p.click('.inkpop[data-for="erase"] [data-ew="0"]');
  await p.click('.inkbar [data-t="pen"]');
  await p.evaluate(([x, y]) => new Promise(res => {
    const t = document.elementFromPoint(x, y), ev = (k, x, y) => new PointerEvent(k, { bubbles: true, cancelable: true, composed: true, pointerId: 8, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: 0.6, button: 0, buttons: 1 });
    t.dispatchEvent(ev("pointerdown", x, y));
    for (let i = 1; i <= 15; i++) t.dispatchEvent(ev("pointermove", x + i * 12, y + Math.sin(i) * 3));
    setTimeout(() => { t.dispatchEvent(ev("pointerup", x + 180, y)); res(); }, 750);
  }), [X, Y2 - 30]);
  await p.waitForTimeout(250);
  n = await ink(); lastS = n.ink[n.ink.length - 1];
  const ys = lastS.pts.filter((_, i) => i % 3 === 1);
  ok(Math.max(...ys) - Math.min(...ys) < 0.002, "drawing a wobbly line and holding still snaps it straight");

  /* ----- a note with only handwriting is kept when you leave it ----- */
  const id = await p.evaluate(() => location.hash);
  await p.click('.inkbar [data-a="done"]');
  await p.click("#backBtn"); await p.waitForSelector("#dial"); await p.waitForTimeout(600);
  ok(await p.evaluate(h => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").get(h.replace("#note-", "")); q.onsuccess = () => { res(!!q.result && !q.result.deleted); r.result.close(); }; }; }), id), "an untitled note holding only handwriting isn't thrown away");

  /* ----- a page expanded from a marker: the Format bar stays clear of the buttons above it ----- */
  await p.setViewportSize({ width: 796, height: 780 });
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => { const n = q.result.find(x => /^Start here/.test(x.title)); r.result.close(); location.hash = "#note-" + n.id; res(); }; }; }));
  await p.waitForSelector("#rail .rdot");
  await p.click("#rail .rdot"); await p.waitForSelector(".mws");
  await p.click(".mws >> text=Expand");
  await p.click('.mws [data-paper="ruled"]');
  await p.waitForSelector(".stage.sheeting #toolsBtn");
  if (await p.getAttribute("#toolsBtn", "aria-pressed") !== "true") await p.click("#toolsBtn", { force: true });
  await p.waitForTimeout(400);
  const gap = await p.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    return { btn: r("#toolsBtn").bottom, label: r("#toolsBtn span").bottom, bar: r("#toolbar").top };
  });
  ok(gap.label <= gap.btn + 0.5 && gap.bar >= gap.btn + 6, `the Format bar sits clear of the Marker / Format buttons (${JSON.stringify(gap)})`);

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nall notebook checks pass");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
