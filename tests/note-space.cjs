/* A note has the whole screen (docs/easy-start-plan.md): the sheet reaches every edge, one slim bar stays, the app's top
   line waits past the top edge, the Format bar comes and goes without moving a word, and ink drawn before all this still
   sits on its words at every width (measured on the version before it). Chromium and WebKit. Part of `npm test`. */
const pw = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const near = (a, b, by = 1) => Math.abs(a - b) <= by;

/* [screen width, height]: how wide the writing was, how far in its words started, how many lines the paragraph took and
   how far down the next one was, on the version before the full-screen page. Ink is placed by the first of these. */
const WAS = {
  oldink: [[320, 568, 242.6, 25, 36, 1066], [390, 844, 309.3, 25, 24, 719.5], [700, 900, 604.4, 25, 12, 383.9], [820, 1180, 648.3, 31, 11, 366.1], [844, 390, 668.2, 31, 11, 354.1], [1180, 820, 961.4, 31, 7, 247.1], [1366, 1024, 1138.4, 31, 6, 217.4], [1440, 900, 1192.9, 31, 6, 234.2]],
  oldpage: [[390, 844, 344, 25, 22, 673.8], [620, 800, 553.8, 25, 12, 385], [820, 1180, 677, 31, 10, 336.4], [1180, 820, 988.7, 31, 7, 247.1], [1440, 900, 1219.1, 31, 6, 234.2]],
  oldpaged: [[390, 844, 309.3, 25, 24, 731.5], [820, 1180, 648.3, 31, 11, 366.1], [1180, 820, 961.4, 31, 7, 247.1]]
};

async function run(engine) {
  const ok = (c, m) => { console.log(`${c ? "ok   " : "FAIL "}[${engine}] ${m}`); if (!c) errs.push(`[${engine}] ${m}`); };
  const b = await pw[engine].launch();
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  await ctx.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on("pageerror", e => { if (!/localStorage/.test(e.message)) errs.push(`[${engine}] ${e.message}`); });
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const tx = r.result.transaction("notes", "readwrite"), s = tx.objectStore("notes"), q = s.getAll(); q.onsuccess = () => {
    const html = "<p>" + "Osmosis moves water across a membrane toward the side with more dissolved solute, and it needs no energy from the cell. ".repeat(6) + "</p><p>Second paragraph here for the ink.</p>";
    const old = { id: "s1", tool: "pen", color: "#1d1b2e", w: 2.4, pts: [0.1, 0.1, 0.5, 0.5, 0.12, 0.5] }, base = { ...q.result[0], html, doc: null, plain: "x", ink: [old], updatedAt: Date.now() };
    s.put({ ...base, id: "oldink", title: "Old ink" }); s.put({ ...base, id: "oldpage", title: "Old page", from: { note: "oldink", marker: "none" } });
    s.put({ ...base, id: "oldpaged", title: "Old paged", layout: { mode: "auto", size: "letter" } });
    s.put({ ...base, id: "plain", title: "A plain note", ink: null, html: html + "<p>More.</p>".repeat(60) }); s.put({ ...base, id: "ruled", title: "Lined", ink: null, paper: "ruled", sheet: "legal" });
    s.put({ ...base, id: "margin", title: "Ink in the margin", ink: [{ ...old, f: 1, pts: [-0.3, 0.1, 0.5, -0.2, 0.12, 0.5] }] }); };
    tx.oncomplete = () => res(); }; }));
  const open = async (id, w = 1180, h = 820) => { await p.setViewportSize({ width: w, height: h }); await p.goto("about:blank"); await p.goto(`${BASE}#note-${id}`); await p.waitForSelector("#editor .ProseMirror p"); await p.waitForTimeout(700); };
  const words = () => p.evaluate(() => { const e = document.querySelector("#ewrap").getBoundingClientRect(), ps = [...document.querySelectorAll("#editor .ProseMirror p")], r = document.createRange(); r.selectNodeContents(ps[0]); const l = [...r.getClientRects()]; return { W: e.width, x: l[0].left - e.left, n: l.length, next: ps[1].getBoundingClientRect().top - e.top, top: l[0].top, left: l[0].left }; });
  const ink = () => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").get(location.hash.slice(6)); q.onsuccess = () => { r.result.close(); res(q.result.ink || []); }; }; }));

  /* ----- old ink stays on its words ----- */
  for (const [id, sizes] of Object.entries(WAS)) {
    await open(id);
    const off = [];
    for (const [w, h, W, x, n, next] of sizes) {
      await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(200);
      const now = await words();
      if (!near(now.W, W, 0.3) || !near(now.x, x, 0.3) || now.n !== n || !near(now.next, next, 1)) off.push(`${w}: ${JSON.stringify(now)}`);
    }
    ok(!off.length, `${id}: ink from before is measured by the same column, over the same lines, at ${sizes.length} widths ${off.join(" ")}`);
  }

  /* ----- the sheet and the bar ----- */
  await open("plain");
  for (const [w, h] of [[1440, 900], [1180, 820], [820, 1180], [390, 844]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(250);
    const s = await p.evaluate(() => { const r = document.querySelector("#paper").getBoundingClientRect(), t = document.querySelector("#editor .ProseMirror p").getBoundingClientRect(), v = s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().bottom > 1; }; const st = document.querySelector("#stage"); return { l: r.left, r: r.right, t: r.top, text: t.width, head: v("header.top"), back: v("#backBtn"), drop: v("#dropBtn"), pull: v("#barPull"), over: st.scrollWidth - st.clientWidth }; });
    ok(s.l === 0 && s.r === w && s.t === 0 && s.over === 0, `${w}: the sheet reaches the top and both sides, and nothing scrolls sideways`);
    ok(s.text <= 760 && s.text >= Math.min(w - 64, 640), `${w}: the text keeps a comfortable line (${Math.round(s.text)}px)`);
    ok(!s.head && s.back && s.drop && s.pull, `${w}: back, Marker and the tab stay; the app's top line is off the screen`);
  }
  await p.setViewportSize({ width: 1180, height: 820 });
  const still = await words();
  const same = async what => { const now = await words(); ok(now.top === still.top && now.left === still.left, `the words don't move when ${what}`); };
  await p.click("#barPull"); await p.waitForTimeout(400);
  ok(await p.isVisible("#settingsBtn") && await p.isVisible("#searchBtn") && await p.getAttribute("#barPull", "aria-expanded") === "true", "the tab brings the app's top line down");
  await same("the top line comes down");
  ok(await p.evaluate(() => { const a = document.querySelector("header.top").getBoundingClientRect(), b = document.querySelector("#backBtn").getBoundingClientRect(); return b.top >= a.bottom - 1; }), "and it pushes the bar down rather than covering the way back");
  await p.mouse.click(600, 500); await p.waitForTimeout(400);
  ok(await p.isHidden("#settingsBtn"), "a tap on the page puts it away");
  await p.mouse.move(500, 300); await p.mouse.move(500, 1); await p.waitForTimeout(500);
  ok(await p.isVisible("#settingsBtn"), "so does it come for a mouse resting on the top edge");
  await p.mouse.move(500, 400); await p.waitForTimeout(450);
  ok(await p.isHidden("#settingsBtn"), "and goes when the mouse moves off");
  await p.focus("#barPull"); await p.keyboard.press("Enter"); await p.waitForTimeout(450);
  ok(await p.evaluate(() => !!document.activeElement.closest("header.top")), "from the keyboard it opens with the focus in it");
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  ok(await p.isHidden("#settingsBtn") && await p.evaluate(() => document.activeElement.id) === "barPull", "Escape closes it and gives the focus back");
  await p.click("#barPull"); await p.waitForTimeout(350); await p.click("#settingsBtn"); await p.waitForSelector('[aria-modal="true"], .sheetwrap');
  await p.waitForTimeout(400); ok(await p.evaluate(() => !document.body.classList.contains("topout")), "picking something from it puts the line away again");
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);

  /* ----- the Format bar ----- */
  await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(300);
  ok(await p.isHidden("#toolbar"), "reading: no Format bar");
  await p.click("#editor .ProseMirror p"); await p.waitForTimeout(300);
  ok(await p.isVisible("#toolbar"), "with the cursor in the writing the Format bar is up");
  await same("the Format bar comes up");
  await p.click('#toolbar [data-t="bold"]'); await p.waitForTimeout(250); ok(await p.isVisible("#toolbar"), "it stays while it's used");
  await p.focus("#ptitle"); await p.waitForTimeout(400); ok(await p.isHidden("#toolbar"), "and goes when the cursor leaves the writing");
  await p.setViewportSize({ width: 390, height: 844 }); await p.click("#editor .ProseMirror p"); await p.waitForTimeout(300);
  ok(await p.$eval("#toolbar", e => { const r = e.getBoundingClientRect(); return r.bottom === innerHeight && r.width === innerWidth; }), "on a phone it lies along the bottom of the screen");
  await p.setViewportSize({ width: 1180, height: 820 }); await p.evaluate(() => document.activeElement?.blur());
  await p.$eval("#stage", s => { s.scrollTop = 500; }); await p.waitForTimeout(300);
  ok(await p.isVisible("#nbTitle") && (await p.textContent("#nbTitle")).trim() === "A plain note", "scrolled past its title, the note's name is in the bar");
  await p.click("#nbTitle"); await p.waitForTimeout(900); ok(await p.$eval("#stage", s => s.scrollTop) === 0 && await p.isHidden("#nbTitle"), "tapping it goes back to the top");

  /* ----- a running Focus timer ----- */
  await p.evaluate(() => { const n = Date.now(); localStorage.setItem("x", "1"); document.querySelector("#focusBtn").classList.add("on"); document.querySelector("#focusBtn .fbt").textContent = "24:59"; });
  await p.waitForTimeout(100); ok(await p.isVisible("#nbFocus") && /24:59/.test(await p.textContent("#nbFocus")), "a running Focus timer stays in the bar");

  /* ----- colour, paper, new ink ----- */
  await open("ruled");
  const c = await p.evaluate(() => { const g = s => getComputedStyle(document.querySelector(s)).backgroundColor, pg = document.querySelector(".pg").getBoundingClientRect(); return { sheet: g("#paper"), bar: g("#noteBar"), l: pg.left, r: pg.right, b: pg.bottom, ph: document.querySelector("#paper").getBoundingClientRect().bottom }; });
  ok(c.sheet === "rgb(255, 246, 191)" && c.bar === c.sheet && c.l === 0 && c.r === 1180 && Math.abs(c.b - c.ph) < 2, "the sheet's colour and lines run from edge to edge, bar included");
  const pen = pts => p.evaluate(pts => { const at = (k, [x, y], t) => { t ||= document.elementFromPoint(x, y); t.dispatchEvent(new PointerEvent(k, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: .5, button: 0 })); return t; }; const t = at("pointerdown", pts[0]); for (const q of pts.slice(1)) at("pointermove", q, t); at("pointerup", pts[pts.length - 1], t); }, pts);
  const before = await words();
  await pen(Array.from({ length: 14 }, (_, i) => [40 + i * 8, 400 + i])); await p.waitForTimeout(400);
  const s = await ink();
  ok(s.length === 1 && s[0].pts[0] < 0 && s[0].f === 1, "the pencil writes beside the text too, right out to the edge of the sheet");
  ok(await p.$eval(".inkcanvas", (cv) => { const r = cv.getBoundingClientRect(), k = cv.width / r.width, d = cv.getContext("2d").getImageData((40 - r.left) * k, (400 - r.top) * k - 4, 90 * k, 30 * k).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; }), "and it shows where it was written");
  await open("ruled"); const after = await words();
  ok(near(after.W, before.W, 0.1) && after.n === before.n, "opened again, the note with new ink keeps its column");
  await open("margin", 390, 844);
  const m = await p.evaluate(() => { const st = document.querySelector("#stage"), t = document.querySelector("#editor .ProseMirror p").getBoundingClientRect(); return { more: st.scrollWidth - st.clientWidth, at: st.scrollLeft, x: t.left }; });
  ok(m.more > 40 && m.at > 40 && m.x > 0 && m.x < 60, "ink a small screen has no room for is a sideways scroll away, and the note opens on its words");

  /* ----- a page from a marker, and back ----- */
  await open("oldpage"); ok(await p.isVisible("#sheetClose") && !(await p.$("#backBtn")), "a page from a marker has the same bar, leading back to the marker");
  await p.click("#sheetClose"); await p.waitForFunction(() => location.hash === "#note-oldink"); ok(true, "and goes back to its note");
  await p.waitForSelector("#backBtn"); await p.waitForTimeout(500); if (await p.$(".mws")) await p.keyboard.press("Escape");
  await p.click("#backBtn"); await p.waitForSelector("#dial"); await p.waitForTimeout(500);
  ok(await p.isVisible("header.top #settingsBtn") && !(await p.$("#noteBar")), "back on the dial the top line is in its place");
  await b.close();
}
const engines = ["chromium", "webkit"].filter(e => e === "chromium" || require("fs").existsSync(pw[e].executablePath()) || void console.log("(WebKit isn't installed here: Chromium only)"));
Promise.all(engines.map(run)).catch(e => errs.push(String(e))).then(() => { console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\nNOTE SPACE OK"); process.exit(errs.length ? 1 : 0); });
