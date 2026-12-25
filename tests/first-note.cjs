/* The first note: Blank page opens a page to type on at once, an untitled note is called after its first line, and the
   first real note asks once which course it's for. Part of `npm test`. */
const { chromium, webkit } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const BLANK = ".hbtn[data-act='blank']", ED = "#editor .ProseMirror";

/** Everything in the signed-out notebook. */
const store = p => p.evaluate(() => new Promise(res => {
  const r = indexedDB.open("liveboard");
  r.onsuccess = () => { const t = r.result.transaction(["notes", "courses", "outbox", "meta"]), get = s => t.objectStore(s).getAll(), a = get("notes"), b = get("courses"), c = get("outbox"), d = get("meta");
    t.oncomplete = () => { r.result.close(); res({ notes: a.result.filter(n => !n.deleted), courses: b.result.filter(n => !n.deleted), outbox: c.result, meta: d.result[0] }); }; };
}));
const put = (p, kind, rows) => p.evaluate(([kind, rows]) => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const t = r.result.transaction([kind], "readwrite"); rows.forEach(x => t.objectStore(kind).put(x)); t.oncomplete = () => { r.result.close(); res(); }; }; }), [kind, rows]);
const here = async p => { const id = (await p.evaluate(() => location.hash)).replace("#note-", ""), s = await store(p); return { ...s.notes.find(n => n.id === id), course: s.courses.find(c => c.id === s.notes.find(n => n.id === id)?.courseId)?.name || "" }; };
const saved = p => p.waitForTimeout(800);
/** The dial has finished opening: Blank page has stayed put for a moment, with nothing over it (a click sooner can land beside it). */
const still = p => p.waitForFunction(sel => {
  const b = document.querySelector(sel); if (!b) return false;
  const r = b.getBoundingClientRect(), at = [r.x, r.y, r.width].map(Math.round).join(), w = window.__still ||= { at: "", since: 0 };
  if (at !== w.at || !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) { w.at = at; w.since = performance.now(); }
  return performance.now() - w.since > 250;
}, BLANK);
const home = async (p, covered) => { await saved(p); await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(300); if (!covered) await still(p); };
const typing = p => p.evaluate(() => !!document.activeElement?.closest("#editor .ProseMirror"));
const blank = async p => { await still(p); await p.click(BLANK); await p.waitForSelector(ED); };

(async () => {
  // Safari's engine too, where it's installed (CI has only Chromium)
  const engines = { chromium: await chromium.launch() };
  if (require("fs").existsSync(webkit.executablePath())) engines.webkit = await webkit.launch(); else console.log("(WebKit isn't installed here: Chromium only)");
  const page = async (o = {}) => {
    const { w = 1440, h = 900, touch = false, first = false, engine = "chromium", ua } = o;
    const ctx = await engines[engine].newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", hasTouch: touch, ...(ua ? { userAgent: ua } : {}) });
    if (!first) await ctx.addInitScript(() => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); });
    const p = await ctx.newPage(); p.setDefaultTimeout(10000);
    p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await p.goto(BASE); await p.waitForSelector(BLANK); if (!first) await still(p);
    return p;
  };
  const checks = {
    /* ----- open the app, one tap, type ----- */
    async typeAtOnce() {
      for (const engine of Object.keys(engines)) {
        const p = await page({ w: 390, h: 844, touch: true, engine }), at = `(${engine})`;
        await p.tap(BLANK); await p.waitForSelector(ED);
        ok(!(await p.$(".newpaper")) && await typing(p), `on a phone one tap on Blank page puts the cursor on the page ${at}`);
        await p.keyboard.type("Osmosis"); 
        ok(/^Osmosis/.test(await p.textContent(ED)) && await p.inputValue("#ptitle") === "Osmosis", `what's typed is on the page, and is its title straight away ${at}`);
        await p.waitForTimeout(300);
        ok(!(await p.$(".typeahead")), `nothing is left over from opening it ${at}`);
        await p.context().close();
      }
      // letters typed while the page is still being drawn
      const p = await page();
      await p.evaluate(s => { document.querySelector(s).click(); document.execCommand("insertText", false, "Early "); }, BLANK);
      await p.waitForSelector(ED); await p.waitForTimeout(200); await p.keyboard.type("words");
      ok((await p.textContent(ED)).startsWith("Early words"), "letters typed before the page is drawn are kept, in order");
      await p.context().close();
      // two quick taps make one note
      const q = await page();
      await q.evaluate(s => { document.querySelector(s).click(); document.querySelector(s).click(); }, BLANK);
      await q.waitForSelector(ED); await q.waitForTimeout(300);
      ok((await store(q)).notes.length === 2, "two quick taps make one page (and the sample)");
      await q.context().close();
    },
    /* ----- a first run: Not now, Blank page, type ----- */
    async firstRun() {
      const p = await page({ w: 390, h: 844, touch: true, first: true });
      await p.waitForSelector("#tourSkip"); await p.tap("#tourSkip"); await p.waitForSelector("#tour", { state: "detached" }); await still(p);
      await p.tap(BLANK); await p.waitForSelector(ED);
      ok(await typing(p), "on a first run it's two taps: Not now, then Blank page");
      await p.context().close();
      const q = await page({ first: true });
      await q.evaluate(s => document.querySelector(s).click(), BLANK); await q.waitForSelector(ED); // at once, before the tour comes up over the dial
      await q.keyboard.type("Before the tour"); await q.waitForTimeout(1500);
      ok(!(await q.$("#tour")) && await typing(q) && /Before the tour/.test(await q.textContent(ED)), "the tour never opens over a page someone is writing on");
      await home(q, true); await q.waitForSelector("#tourGo");
      ok(true, "it waits, and starts back on the dial");
      await q.evaluate(s => document.querySelector(s).click(), BLANK); await q.waitForSelector(ED); await q.waitForSelector("#tour", { state: "detached" });
      ok(await q.evaluate(() => localStorage.getItem("lb-toured")) !== "1", "opening a page while it's asking to start puts it away for later, not for good");
      await home(q, true); await q.click("#tourGo"); await q.waitForFunction(() => /Try it/.test(document.querySelector("#ptitle")?.value || ""));
      await saved(q);
      ok((await here(q)).course === "MY FIRST COURSE" && !(await q.$("#askCourse")), "its practice note goes with the sample note, and doesn't ask about courses");
      await q.context().close();
    },
    /* ----- the paper used last ----- */
    async paper() {
      const p = await page();
      await blank(p);
      ok(await p.getAttribute("#paper", "data-paper") === "blank", "the first page is blank");
      await p.keyboard.type("Graphs"); await p.click("#markTools"); await p.click('.notetools [data-a="page"]'); await p.click('.ntpop [data-p="graph"]');
      await home(p); await blank(p);
      ok(await p.getAttribute("#paper", "data-paper") === "graph" && (await here(p)).paper === "graph", "the next one is on the paper picked last");
      await p.reload(); await p.waitForSelector(ED); await p.keyboard.type("x"); await home(p); await p.reload(); await p.waitForSelector(BLANK); await blank(p);
      ok(await p.getAttribute("#paper", "data-paper") === "graph", "and still is after a reload");
      await p.context().close();
    },
    /* ----- names ----- */
    async names() {
      const p = await page();
      await blank(p); await p.click("#acSkip");
      ok(await p.inputValue("#ptitle") === "" && await p.getAttribute("#ptitle", "placeholder") === "Untitled note", "a page with nothing on it shows Untitled note as a hint");
      await p.keyboard.type("Supply and demand"); await p.keyboard.press("Enter"); await p.keyboard.type("Prices settle where they meet.");
      ok(await p.inputValue("#ptitle") === "Supply and demand", "the first line is the title, and the second leaves it alone");
      await saved(p);
      let n = await here(p);
      ok(n.title === "Supply and demand" && (await store(p)).outbox.some(o => o.key === `notes:${n.id}` && o.ver === n.updatedAt), "the name is saved with the words, and queued to sync with them");
      await p.reload(); await p.waitForSelector(ED); await p.evaluate(() => { const t = document.querySelector("#editor p").firstChild, r = document.createRange(); r.setStart(t, t.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector("#editor .ProseMirror").focus(); });
      await p.keyboard.type(" curves"); await saved(p);
      ok((await here(p)).title === "Supply and demand curves", "it keeps up with that line later on too");
      await p.fill("#ptitle", "Econ week 2"); await p.click("#editor p"); await p.keyboard.press("Home"); await p.keyboard.type("New: "); await saved(p);
      ok((await here(p)).title === "Econ week 2" && await p.inputValue("#ptitle") === "Econ week 2", "a title the student typed is never changed");
      await p.fill("#ptitle", (await p.textContent("#editor p")).trim()); await p.click("#editor p"); await p.keyboard.press("End"); await p.keyboard.type(" again"); await saved(p);
      ok(!/again/.test((await here(p)).title), "not even when they typed the same words as the first line");
      await p.fill("#ptitle", ""); await p.click("#editor p:nth-child(2)"); await saved(p);
      n = await here(p);
      ok(/again$/.test(n.title) && await p.inputValue("#ptitle") === n.title, "clearing the title goes back to the first line");
      // an older copy of the app renames it without knowing about autoTitle
      await put(p, "notes", [{ ...(({ course, ...x }) => x)(n), title: "Named on the old app", updatedAt: n.updatedAt + 1 }]);
      await p.reload(); await p.waitForSelector(ED); await p.click("#editor p"); await p.keyboard.press("Home"); await p.keyboard.type("Z"); await saved(p);
      ok((await here(p)).title === "Named on the old app", "a name typed in an older copy of the app is kept");
      // headings, long lines, nothing left
      await home(p); await blank(p); await p.keyboard.type("# Chapter 4"); await p.keyboard.press("Enter"); await p.keyboard.type("Cells"); await saved(p);
      ok((await here(p)).title === "Chapter 4", "a heading names it too");
      await home(p); await blank(p); await p.keyboard.type("The mitochondrion supplies energy to the cell through a long chain of reactions that ends with oxygen"); await saved(p);
      n = await here(p);
      ok(n.title.length <= 81 && /…$/.test(n.title) && !/\s…$/.test(n.title), `a long first line is cut at a word (${n.title})`);
      await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.press("Backspace"); await saved(p);
      ok((await here(p)).title === "Untitled note" && await p.inputValue("#ptitle") === "", "with its words gone it's untitled again");
      const id = n.id; await home(p);
      ok(!(await store(p)).notes.some(x => x.id === id), "and an empty page still isn't kept");
      await p.context().close();
    },
    /* ----- notes from before ----- */
    async old() {
      const p = await page();
      const t = Date.now() - 9e8, old = { courseId: (await store(p)).courses[0].id, title: "Untitled note", kind: "blank", createdAt: t, updatedAt: t, openedAt: t, html: null };
      const doc = (...ls) => ({ type: "doc", content: ls.map(text => ({ type: "paragraph", content: [{ type: "text", text }] })) });
      await put(p, "notes", [{ ...old, id: "old-a", doc: doc("Krebs cycle", "It turns."), plain: "Krebs cycle\nIt turns." }, { ...old, id: "old-b", doc: doc("Left alone"), plain: "Left alone" }, { ...old, id: "old-c", doc: null, html: "<p>From an import</p>", plain: "From an import" }]);
      await p.reload(); await p.waitForSelector("#dial");
      for (const id of ["old-b", "old-c", "old-a"]) { await p.evaluate(id => { location.hash = "note-" + id; }, id); await p.waitForFunction(() => document.querySelector("#editor p")); await saved(p); }
      let s = await store(p), title = id => s.notes.find(n => n.id === id).title;
      ok(["old-a", "old-b", "old-c"].every(id => title(id) === "Untitled note"), "opening an old untitled note doesn't rename it");
      await p.click("#editor p:nth-child(2)"); await p.keyboard.press("End"); await p.keyboard.type(" Slowly."); await saved(p); s = await store(p);
      ok(title("old-a") === "Krebs cycle" && title("old-b") === "Untitled note" && s.notes.find(n => n.id === "old-b").updatedAt === t, "changing one names that one, and no other is touched");
      await p.context().close();
    },
    /* ----- which course ----- */
    async course() {
      const p = await page();
      await blank(p); await p.waitForSelector("#askCourse");
      ok(await typing(p), "the first note asks which course it's for, without taking the cursor");
      await p.keyboard.type("Price ceilings");
      ok(/Price ceilings/.test(await p.textContent(ED)) && await p.isVisible("#askCourse"), "typing carries on under it");
      ok(/No course/.test(await p.textContent("#courseName")), "until it's answered the note is in no course, not in My first course");
      await p.fill("#acNames", "Econ 101, Bio,, Calc 2 , bio"); await p.keyboard.press("Enter"); await p.waitForSelector(".acchip");
      ok((await p.$$eval(".acchip", e => e.map(x => x.textContent))).join() === "ECON 101,BIO,CALC 2", "several names typed at once each become a course, once, in the order typed");
      await p.click(".acchip:has-text('ECON 101')");
      ok(!(await p.$("#askCourse")) && await typing(p) && /ECON 101/.test(await p.textContent("#courseName")), "choosing one files the note and goes back to the page");
      await saved(p);
      ok((await here(p)).course === "ECON 101", "and it's saved there");
      await home(p); await blank(p); await p.keyboard.type("Second");
      await saved(p);
      ok(!(await p.$("#askCourse")) && (await here(p)).course === "ECON 101", "it never asks again: the next note goes to the course used last");
      await p.click("#courseBtn"); await p.click("#courseList li:has-text('BIO')"); await home(p); await blank(p); await p.keyboard.type("Third"); await saved(p);
      ok((await here(p)).course === "BIO", "changing the course from the page changes where the next one goes");
      // opening the sample doesn't make its course the one used last
      const s = await store(p), sample = s.notes.find(n => /Start here/.test(n.title));
      ok(s.courses.find(c => c.id === sample.courseId)?.name === "MY FIRST COURSE" && s.notes.filter(n => n.courseId === sample.courseId).length === 1, "the sample stays in My first course, alone");
      await p.evaluate(id => { location.hash = "note-" + id; }, sample.id); await p.waitForFunction(() => /Start here/.test(document.querySelector("#ptitle")?.value || "")); await home(p); await blank(p); await p.keyboard.type("Fourth"); await saved(p);
      ok((await here(p)).course === "BIO", "and looking at it doesn't send the next note there");
      await p.context().close();
    },
    async skip() {
      const p = await page();
      await blank(p); await p.keyboard.type("Skipped"); await p.click("#acSkip");
      ok(!(await p.$("#askCourse")) && await typing(p), "Not now puts the question away and leaves the cursor on the page");
      await p.keyboard.type(" it"); await home(p); await blank(p);
      ok(!(await p.$("#askCourse")), "and it isn't asked again");
      await p.keyboard.type("Next");
      await p.click("#courseBtn"); await p.click("#courseList .cnew"); await p.fill("#newCourse", "Bio"); await p.keyboard.press("Enter"); await saved(p);
      ok((await here(p)).course === "BIO" && !/No course/.test(await p.$eval("#courseSel", e => e.textContent)), "the course button still makes a course");
      await home(p);
      // a note with no course goes through a backup
      await p.click("#settingsBtn");
      const [dl] = await Promise.all([p.waitForEvent("download"), p.evaluate(() => [...document.querySelectorAll(".sheetwrap button")].find(b => /backup/i.test(b.textContent) && !/restore/i.test(b.textContent)).click())]);
      const file = JSON.parse(require("fs").readFileSync(await dl.path(), "utf8"));
      ok(file.notes.some(n => n.title === "Skipped it" && n.courseId === "" && n.autoTitle === "Skipped it"), "a backup has the note that was never put in a course");
      const q = await page(); await q.click("#settingsBtn");
      await q.setInputFiles(".sheetwrap input[type=file]", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
      await q.waitForTimeout(500); const go = q.locator(".sheetwrap button:visible, [role=dialog] button:visible").filter({ hasText: /^(Restore|Add|Merge)/ }).first(); if (await go.count()) await go.click().catch(() => {});
      await q.waitForTimeout(800); const s = await store(q), back = s.notes.find(n => n.title === "Skipped it");
      ok(back && back.courseId === "" && back.autoTitle === "Skipped it", "and restoring it brings it back the same");
      await q.context().close();
      // ignored: written on and left counts as an answer; an empty page doesn't
      const r = await page(); await blank(r); await home(r); await blank(r);
      ok(!!(await r.$("#askCourse")), "a page left empty doesn't use up the question");
      await r.keyboard.type("Ignored it"); await home(r); await blank(r);
      ok(!(await r.$("#askCourse")), "one that was written on does");
      await r.context().close(); await p.context().close();
    },
    /* ----- imports ----- */
    async imports() {
      const p = await page();
      const add = async (name, text) => { await p.setInputFiles("#fileIn", { name, mimeType: name.endsWith("md") ? "text/markdown" : "text/plain", buffer: Buffer.from(text) }); await p.waitForSelector("#editor p"); await saved(p); return here(p); };
      let n = await add("scan_0042.txt", "\n  Lecture 3: Elasticity\nProf. Rao\n\nDemand responds to price.");
      ok(n.title === "Lecture 3: Elasticity" && await p.isVisible("#askCourse") && n.courseId === "", `an imported text is called after its first line, and asks its course (${n.title})`);
      await p.click("#editor p:last-child"); await p.keyboard.press("End"); await p.keyboard.type(" More."); await saved(p);
      ok((await here(p)).title === "Lecture 3: Elasticity", "adding to it doesn't change the name");
      await home(p); n = await add("notes.md", "# Cell *division*\n\nMitosis has stages.");
      ok(n.title === "Cell division", `Markdown is called after its heading (${n.title})`);
      await home(p); n = await add("empty_page.txt", "   \n ");
      ok(n.title === "empty page", "a file with no words keeps its file name");
      await p.context().close();
    }
  };
  // each check has pages of its own, so they can share the browsers
  const only = process.env.ONLY?.split(",");
  await Promise.all(Object.entries(checks).filter(([k]) => !only || only.includes(k)).map(([k, f]) => f().catch(e => { ok(false, `${k}: ${e.message.split("\n")[0]}`); })));
  await Promise.all(Object.values(engines).map(b => b.close()));
  console.log(errs.length ? `\n${errs.length} FAILED\n- ${errs.join("\n- ")}` : "\nALL FIRST NOTE CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
