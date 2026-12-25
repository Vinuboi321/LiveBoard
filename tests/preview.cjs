/* The single-file preview holds the whole app in one page: the notes side and the classroom swap in place, since a
   single file can't have a second page. This builds that file and walks across both sides in a real browser (the
   teacher side is kept for later, src/role.ts, so with the sides on), so the preview can't quietly lose the teacher
   side again. Part of `npm test`. */
const { chromium } = require("playwright");
const { execSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-preview-")), file = path.join(dir, "preview.html");
  execSync("npx vite build", { env: { ...process.env, ARTIFACT: "1" }, stdio: "ignore" });
  execSync(`node scripts-artifact.mjs ${JSON.stringify(file)}`, { stdio: "ignore" });
  // `npm run sample` opens the same build straight from disk: it must say it's UTF-8 and come up on the sample notes
  const sample = path.join(dir, "sample.html");
  execSync(`node scripts/sample.mjs --no-build --no-open --out ${JSON.stringify(sample)}`, { stdio: "ignore" });
  ok(/^<!doctype html>\s*<html[^>]*><head><meta charset="utf-8">/i.test(fs.readFileSync(sample, "utf8").slice(0, 300)), "npm run sample's file starts with a doctype and declares UTF-8");
  {
    const b0 = await chromium.launch(), p0 = await b0.newPage({ viewport: { width: 1280, height: 800 } });
    const bad = []; p0.on("pageerror", e => bad.push(e.message));
    await p0.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p0.goto("file://" + sample); await p0.waitForSelector(".fcard", { timeout: 30000 }).catch(() => {});
    const got = await p0.evaluate(() => ({ cs: document.characterSet, pro: document.querySelector("#proBtn")?.textContent.trim(), cards: document.querySelectorAll(".fcard").length, welcome: !!document.querySelector(".welcome"), crew: !!document.querySelector("#frBtn") }));
    ok(got.cs === "UTF-8" && /^✦/.test(got.pro || "") && bad.length === 0, `opened from disk, it reads as UTF-8 and the app runs (${got.cs}, "${got.pro}", ${bad[0] || "no errors"})`);
    ok(got.cards > 0 && !got.welcome && got.crew, `and it opens on the sample notes, with Crew (${got.cards} notes on the dial)`);
    // no made-up teacher, class of theirs or lesson, on a first visit or a later one
    const teacher = async () => { const out = []; for (const h of ["", "#classes", "#note-demo-n-bio", ""]) {
      await p0.evaluate(h => { location.hash = h; }, h); await p0.waitForSelector(h === "#classes" ? ".bnotes li" : h ? "#editor .ProseMirror" : ".fcard"); await p0.waitForTimeout(300);
      out.push(...await p0.evaluate(() => [...document.body.innerText.matchAll(/.{0,20}(rivera|ortiz|live now|lesson|teacher).{0,20}/gi)].map(m => m[0]).concat([...document.querySelectorAll("#liveNotice, .blive")].map(e => e.id || e.className)))); } return out; };
    const met = await teacher(); await p0.reload(); await p0.waitForSelector(".fcard"); met.push(...await teacher());
    ok(!met.length, "the sample has no teacher or live lesson in it, fresh or reopened" + (met.length ? ": " + met.join(" | ") : ""));
    // no pop quiz from the sample teacher: not on a first visit, nor on a later one with what the first left saved
    const quiz = () => p0.evaluate(() => { const s = document.querySelector("#recallSlip"); return { state: s?.dataset.state, label: s?.querySelector(".rslip-l").textContent, seen: /pop quiz|required quiz|cell respiration check|take it/i.test(document.body.innerText + (s?.textContent || "")) || !!document.querySelector("#quizNotice, .bquiz, .quizcard, [data-state='quiz']") }; });
    const none = q => q.state === "due" && q.label === "Recall" && !q.seen;
    await p0.waitForSelector("#recallSlip"); await p0.waitForTimeout(600);
    const first0 = await quiz();
    await p0.evaluate(() => localStorage.setItem("lb-quizzes", JSON.stringify([{ id: "demo-quiz", title: "Cell respiration check", teacher: "Ms Rivera", required: true }])));
    await p0.reload(); await p0.waitForSelector("#recallSlip"); await p0.waitForTimeout(600);
    const later0 = await quiz();
    ok(none(first0) && none(later0), `the Recall tab leads with recall, never a pop quiz, on a first visit and a later one (${JSON.stringify([first0, later0])})`);
    await p0.click("#recallSlip"); await p0.waitForSelector("#recallSheet .rscard");
    ok((await p0.textContent("#recallSheet .rskick")) === "Recall", "and opens the student's own recall");
    await p0.keyboard.press("Escape"); await p0.waitForSelector("#recallSheet", { state: "detached" });
    await p0.evaluate(() => { location.hash = "#classes"; }); await p0.waitForSelector(".bnotes li");
    ok(!(await quiz()).seen, "nor do the sample classes"); await p0.evaluate(() => { location.hash = ""; }); await p0.waitForSelector(".fcard");
    // their plain text (what Recall, search and the games read) has > and <, not &gt; and &lt;
    const plains = await p0.evaluate(() => new Promise(res => { const o = indexedDB.open("liveboard"); o.onsuccess = () => { const q = o.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => { res(q.result.filter(n => n.id.startsWith("demo-n-")).map(n => n.plain)); o.result.close(); }; }; }));
    ok(plains.length > 5 && plains.some(x => x.includes("If |E| > 1")) && plains.some(x => x.includes("p < α")) && !plains.some(x => /&(gt|lt|amp|nbsp|quot|#\d+);/.test(x)), `the sample notes' plain text decodes entities (${plains.length} notes)`);
    await b0.close();
  }
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${fs.readFileSync(file, "utf8")}</body></html>`;
  ok(Buffer.byteLength(page) < 16 * 1024 * 1024, `the preview fits the 16 MB limit for a published page (${(Buffer.byteLength(page) / 1048576).toFixed(1)} MB)`);
  const server = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(page); }).listen(0);
  const BASE = "http://localhost:" + server.address().port + "/";
  const b = await chromium.launch();
  { // one personal account: the preview opens straight on the notes, and the dev switch has no side to switch to
    const p1 = await b.newPage({ viewport: { width: 1280, height: 800 } });
    p1.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p1.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p1.goto(BASE); await p1.waitForSelector(".fcard", { timeout: 30000 });
    ok(!(await p1.$(".welcome")) && (await p1.$$eval("#devSwitch .devopts button", bs => bs.map(x => x.textContent.trim()))).join() === "Start over", "the preview opens straight on the notes as the one personal account, with no side to switch to");
    await p1.close();
  }
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  // the sides and live lessons, kept for later; and recall opening by itself (checked in regressions.cjs) would sit over the buttons this
  // clicks if a side switch landed on the home screen just as it opened, so it has already opened today
  await p.addInitScript(() => { try { localStorage.setItem("lb-roles", "1"); localStorage.setItem("lb-teaching", "1"); const d = new Date(); localStorage.setItem("lb-recall-auto", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); } catch {} });
  await p.goto(BASE); await p.waitForSelector(".welcome", { timeout: 30000 });
  await p.click('.wopt:has-text("Education")'); await p.click('.wopt:has-text("Education")');
  await p.click('.wopt:has-text("Teacher")'); await p.click('.wopt:has-text("Teacher")');
  await p.waitForSelector(".reel-card", { timeout: 20000 });
  ok(p.url() === BASE && await p.evaluate(() => document.querySelector(".app").hidden), "choosing Teacher on the welcome dial opens the classroom in the same page");
  await p.click(".deck-open"); await p.waitForSelector(".slide-canvas");
  await p.click(".lb-back"); await p.waitForSelector(".reel-card");
  ok(p.url() === BASE, "opening a presentation and coming back happen in place, with no page load");
  await p.click('.lb-top a:has-text("Student notes")'); await p.waitForSelector(".fcard");
  ok(!(await p.$("#classroom-root")) && await p.evaluate(() => getComputedStyle(document.querySelector(".top")).display !== "none"), "Student notes swaps back to the notes side with its own styles restored");
  await p.click("#devDot"); await p.click('#devSwitch [data-dev="student"]'); await p.waitForSelector(".fcard", { timeout: 15000 });
  ok(await p.isVisible("#discussionJoin"), "the developer switch goes to Student");
  await p.click('#devSwitch [data-dev="teacher"]'); await p.waitForSelector(".reel-card");
  ok(await p.evaluate(() => localStorage.getItem("liveboard-role")) === "teacher", "and to Teacher, which works in the preview too");
  await p.click('#devSwitch [data-dev="individual"]'); await p.waitForSelector(".fcard");
  ok(!(await p.isVisible("#discussionJoin")) && !(await p.$("#classroom-root")), "and to Just me");
  await p.click('#devSwitch [data-dev="student"]'); await p.waitForSelector("#lbWrap");
  await p.click("#discussionJoin"); await p.waitForSelector(".bnotes li");
  ok((await p.textContent(".bpage")).includes("Calc II study group"), "Classes opens the binder on the sample study group");
  await p.click(".btab.bjoin"); await p.fill("#bCode", "AB12CD34"); await p.click("#bGo"); await p.waitForSelector(".join-card");
  await p.click('.lb-top a:has-text("My notes")'); await p.waitForSelector(".fcard");
  ok(true, "a lesson code under Classes opens the join screen in place and My notes comes back");
  /* Coming back days later: the sample notes move forward in time, but a note the viewer opened keeps its real time, so
     whatever is opened next goes to the front of the dial (it used to land second behind a note pushed into the future). */
  await p.evaluate(() => { location.hash = ""; });
  await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const db = r.result, t = db.transaction(["meta", "notes"], "readwrite"), now = Date.now();
    const m = t.objectStore("meta").get("meta"); m.onsuccess = () => t.objectStore("meta").put({ ...m.result, demoAnchor: now - 3 * 864e5 });
    const n = t.objectStore("notes").get("demo-n-limits"); n.onsuccess = () => t.objectStore("notes").put({ ...n.result, openedAt: now - 2 * 864e5 }); // opened after the last visit
    t.oncomplete = () => { db.close(); res(); }; }; }));
  await p.reload(); await p.waitForSelector("#dial [data-n]", { timeout: 20000 }); await p.waitForTimeout(500);
  const lim = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").get("demo-n-limits"); q.onsuccess = () => { res(q.result.openedAt); r.result.close(); }; }; }));
  ok(lim <= Date.now(), "a sample note the viewer opened isn't pushed into the future on a later visit");
  const other = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => { const ns = q.result.filter(n => n.id.startsWith("demo-n-") && n.id !== "demo-n-limits" && !n.deleted).sort((a, b) => a.openedAt - b.openedAt); res({ id: ns[3].id, title: ns[3].title }); r.result.close(); }; }; }));
  await p.evaluate(id => { location.hash = "#note-" + id; }, other.id); await p.waitForSelector("#editor .ProseMirror");
  await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial [data-n]"); await p.waitForTimeout(600);
  const first = await p.evaluate(() => { const e = document.querySelector("#dial [data-n]"); return e?.dataset.n; });
  ok(first === other.id, `opening an older note puts it first on the dial (${other.title}; first is ${first})`);

  // the dev switch's Start over starts over as a new user: the welcome dial (with the sides on), then the role picked
  // opens fresh, with the sample notes and the tour, and nothing made before (a note written above is gone)
  await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const t = r.result.transaction("notes", "readwrite"); t.objectStore("notes").put({ id: "mine-1", courseId: "", title: "MY OWN NOTE", kind: "blank", html: "<p>x</p>", plain: "x", createdAt: Date.now(), updatedAt: Date.now(), openedAt: Date.now() }); t.oncomplete = () => { r.result.close(); res(); }; }; }));
  await p.evaluate(() => localStorage.setItem("lb-toured", "1"));
  await p.click("#devDot"); await p.click('#devSwitch [data-dev="welcome"]'); await p.waitForSelector(".welcome .wopt", { timeout: 20000 });
  await p.click('.wopt:has-text("Just me")'); await p.click('.wopt:has-text("Just me")');
  await p.waitForSelector("#dial [data-n]", { timeout: 20000 });
  const after = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => { res({ mine: q.result.some(n => n.id === "mine-1"), demo: q.result.filter(n => n.id.startsWith("demo-n-")).length }); r.result.close(); }; }; }));
  ok(!after.mine && after.demo > 5, `Welcome, then a role, opens a fresh start with the sample notes (${JSON.stringify(after)})`);
  ok(await p.waitForSelector("#tourGo", { timeout: 8000 }).then(() => true, () => false), "and the tour starts, as it would for a new user");
  await b.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(errs.length ? "\nFAILURES:\n" + errs.join("\n") : "\nALL PREVIEW CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
