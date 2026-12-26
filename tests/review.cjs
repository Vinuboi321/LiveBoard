/* The Review button and menu (src/review/review.ts) and "Paste from your AI" (src/review/parse.ts). Part of `npm test`.
   In Node: pasted AI answers in the shapes AIs write them are read into exams, with the calendar's date rules.
   In a browser: the header for free and Pro, each menu entry, cram for students and individuals but never for teachers
   or parents, and pasted exams saved to the calendar and crammed for. */
const Module = require("node:module");
const { buildSync } = require("esbuild");
const { chromium } = require("./helpers/all.cjs");
const lineTop = require("./helpers/top.cjs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const AXE = require("fs").readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
// roles, names and structure (colour contrast is checked with the look, in tests/a11y.cjs)
const axeOn = async (p, sel) => { if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ content: AXE }); return p.evaluate(async s => (await axe.run(document.querySelector(s), { runOnly: ["wcag2a", "wcag2aa"], rules: { "color-contrast": { enabled: false } } })).violations.map(v => `${v.id} x${v.nodes.length}: ${v.nodes[0].target.join(" ")}`), sel); };
const errs = [];
const ok = (c, msg) => { console.log((c ? "ok   " : "FAIL ") + msg); if (!c) errs.push(msg); };
const load = file => { const m = new Module(file, module); m.paths = module.paths; m._compile(buildSync({ entryPoints: [file], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, file + ".cjs"); return m.exports; };

/* ---------- reading pasted answers (no browser) ---------- */
const { parseExams, AI_PROMPT } = load("src/review/parse.ts");
const { findDate, keyOf } = load("src/voiceDate.ts");
const now = new Date(2026, 11, 19); // a Saturday in December
const courses = [{ id: "bio", name: "Biology" }, { id: "chem", name: "AP Chemistry" }];
const brief = r => r.found.map(x => `${x.title}|${x.date}|${x.courseId || ""}${x.past ? "|past" : ""}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

ok(/one per line/.test(AI_PROMPT) && /name, date/.test(AI_PROMPT), "the prompt to copy asks for one exam per line, as name, date");
{
  const r = parseExams(`Sure! Here are your upcoming exams:

1. **Biology final** – May 14, 2027
2. **AP Chemistry midterm** – Monday, January 12, 2027 at 9:00 AM
3. History essay test: 2027-02-03
- Calculus quiz, Friday, January 8
* Spanish oral exam (Jan 20)

Let me know if you'd like a study plan for any of these!`, courses, now);
  ok(same(brief(r), ["Calculus quiz|2027-01-08|", "AP Chemistry midterm|2027-01-12|chem", "Spanish oral exam|2027-01-20|", "History essay test|2027-02-03|", "Biology final|2027-05-14|bio"]),
    `a chatty answer with numbering, bold, dashes, weekdays and times: five exams, soonest first, names as written, courses matched (${brief(r)})`);
  ok(r.skipped.length === 0, "the AI's opening and closing lines aren't reported as unreadable");
}
{
  const r = parseExams(`| Exam | Date |
|---|---|
| Physics unit test | 03/02/2027 |
| English Lit final | 14 June 2027 |`, courses, now);
  ok(same(brief(r), ["Physics unit test|2027-03-02|", "English Lit final|2027-06-14|"]), `a table answer reads row by row (${brief(r)})`);
}
{
  const r = parseExams(`SAT, March 13 2027
AWS Solutions Architect exam - 2027-04-30
Driving theory test on 5 Feb
Last year's final, March 3, 2026
Psych exam: sometime in spring 2027
Biology final - May 14, 2027
biology final, 2027-05-14`, courses, now);
  ok(same(brief(r), ["Last year's final|2026-03-03||past", "Driving theory test|2027-02-05|", "SAT|2027-03-13|", "AWS Solutions Architect exam|2027-04-30|", "Biology final|2027-05-14|bio"]),
    `plain lines: a name that is also a weekday's short form (SAT), ISO dates, "5 Feb", a past date marked, a repeat dropped (${brief(r)})`);
  ok(same(r.skipped, ["Psych exam: sometime in spring 2027"]), `a line with no day is listed as unreadable, not guessed (${r.skipped})`);
}
ok(parseExams("", courses, now).found.length === 0 && parseExams("Good luck with your studies!", courses, now).found.length === 0, "nothing pasted, or no dates: nothing found");
for (const [said, want] of [["2027-05-14", "2027-05-14"], ["May 14, 2027", "2027-05-14"], ["14 May 2027", "2027-05-14"], ["5/14/2027", "2027-05-14"], ["14 may", "2027-05-14"], ["Feb 30 2027", null]]) {
  const d = findDate(said, now);
  ok((d ? keyOf(d.date) : null) === want, `the date rules read "${said}" as ${want || "no date"}`);
}

/* ---------- in the app ---------- */
(async () => {
  const b = await chromium.launch();
  const open = async (role, { pro = false, w = 1280, h = 800 } = {}) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    await ctx.addInitScript(([role, pro]) => { try { if (!localStorage.getItem("lb-set")) { localStorage.setItem("lb-set", "1"); if (role !== "student") localStorage.setItem("lb-roles", "1"); /* the other sides are kept for later (src/role.ts) */ localStorage.setItem("liveboard-role", role); localStorage.setItem("lb-toured", "1"); const d = new Date(); localStorage.setItem("lb-recall-auto", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); if (pro) localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true })); } } catch {} }, [role, pro]);
    const p = lineTop(await ctx.newPage());
    p.setDefaultTimeout(10000);
    p.on("pageerror", e => errs.push(`pageerror (${role}): ${e.message}`));
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await p.goto(BASE);
    if (role === "student" || role === "individual") await p.waitForSelector("#dial");
    else { await p.waitForLoadState("load"); await p.waitForTimeout(1500); } // a teacher lands in the classroom; a parent on their own page
    return { p, ctx };
  };
  const shown = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none" && !e.hidden; }, sel);
  const menu = async p => { if (!(await p.$(".rvpop"))) await p.click("#rvBtn"); await p.waitForSelector(".rvpop"); };
  const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }); };

  try {
    /* a student without Pro */
    {
      const { p, ctx } = await open("student");
      ok(await shown(p, "#rvBtn") && await shown(p, "#proBtn"), "without Pro the header has Review and a small ✦ Pro beside it");
      await p.setViewportSize({ width: 390, height: 844 });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      ok(await shown(p, "#rvBtn") && !(await shown(p, "#proBtn")) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "on a phone only Review fits, and the header doesn't run off the side");
      await p.setViewportSize({ width: 1280, height: 800 });
      await menu(p);
      ok(await p.isVisible(".rvcram") && await p.isVisible('.rvadd [data-rv="paste"]') && await p.isVisible('.rvadd [data-rv="cal"]'), "a student's Review menu has Exam cram; with no dates it offers Paste from your AI and Add on the calendar");
      ok((await p.$$(".rvtile.locked")).length === 3 && await p.isVisible('.rvtile[data-rv="games"] .rvlock'), "Review games, Note review and Lecture summary are locked tiles marked ✦ Pro");
      ok(!(await p.$(".rvrecall")), "with nothing due, there's no Recall link");
      const ax1 = await axeOn(p, ".rvpop");
      ok(!ax1.length, `the menu has no WCAG A/AA problems in roles and names (${ax1.join("; ") || "none"})`);
      await p.click('.rvtile[data-rv="games"]');
      await p.waitForSelector("#pro .pw");
      ok(await p.$eval('#pro [data-tab="games"]', e => e.getAttribute("aria-selected") === "true") && !(await p.$(".rvpop")), "a locked Review games tile opens the paywall on Review games, and the menu closes");
      await p.click("#pro .proclose");
      await menu(p); await p.click('.rvtile[data-rv="summary"]');
      await p.waitForSelector("#pro .pw");
      ok(await p.$eval('#pro [data-tab="summary"]', e => e.getAttribute("aria-selected") === "true"), "a locked Lecture summary tile opens the paywall on Lecture summary");
      await p.click("#pro .proclose");
      await menu(p); await p.click('.rvtile[data-rv="review"]');
      await p.waitForSelector("#pro .pw");
      ok(await p.$eval('#pro [data-tab="review"]', e => e.getAttribute("aria-selected") === "true"), "a locked Note review tile opens the paywall on Note review");
      await p.click("#pro .proclose");
      await p.click("#proBtn"); await p.waitForSelector("#pro .pw");
      ok(true, "✦ Pro opens what Pro is");
      await p.click("#pro .proclose");
      await menu(p); await p.click('.rvadd [data-rv="cal"]');
      ok(await p.waitForSelector("#calSheet").then(() => true, () => false), "Add on the calendar opens the calendar");
      ok(await p.isVisible('.ckinds [data-kind="exam"]'), "where students add exams");
      await p.keyboard.press("Escape"); await p.waitForTimeout(400);

      // Paste from your AI: copy, paste, confirm in one tap, saved as exams
      await menu(p); await p.click('.rvadd [data-rv="paste"]');
      await p.waitForSelector(".exsheet");
      ok(await p.$eval("#exPrompt", e => e.textContent.includes("one per line")) && await p.isVisible("#exCopy"), "the paste card shows the prompt with a Copy button");
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
      await p.click("#exCopy");
      ok(await p.waitForFunction(() => /Copied|Selected/.test(document.querySelector("#exCopy").textContent)).then(() => true, () => false), "Copy copies it (or selects it where the clipboard is blocked)");
      ok(await p.$eval("#exSave", e => e.disabled), "nothing to add until an answer is pasted");
      await p.fill("#exIn", `Here are your exams:\n1. **My first course midterm** – ${inDays(12)}\n2. Calculus quiz, ${inDays(5)}\n- Old test, March 3, 2025\n- Field trip, week 3 sometime`);
      const ax2 = await axeOn(p, ".exsheet");
      ok(!ax2.length, `the paste card has no WCAG A/AA problems in roles and names (${ax2.join("; ") || "none"})`);
      const rows = await p.$$eval(".exrow", r => r.map(x => ({ t: x.querySelector(".ext").firstChild.textContent, on: x.querySelector("input").checked, past: x.classList.contains("past") })));
      ok(rows.length === 3 && rows.filter(r => r.on).length === 2 && rows.find(r => r.past && !r.on), `it shows what it found, with the one already passed left unticked (${JSON.stringify(rows)})`);
      ok(await p.$eval("#exSave", e => e.textContent.includes("Add 2 exams")) && await p.isVisible(".exskip"), "one tap adds the two; a line it couldn't read is named");
      await p.click("#exSave");
      ok(await p.waitForFunction(() => /Added 2 exams/.test(document.querySelector("#toast").textContent)).then(() => true, () => false) && !(await p.$(".exsheet")), "they're added to the calendar and the card closes");
      await menu(p);
      const next = await p.$eval(".rvnext", e => ({ name: e.querySelector(".rvname").firstChild.textContent, days: e.querySelector(".rvwhen b").textContent }));
      ok(next.name === "Calculus quiz" && next.days === "5", `the menu shows the next exam with its countdown (${JSON.stringify(next)})`);
      ok(await p.$eval(".rvlater", e => e.textContent.includes("exam") && e.textContent.includes("in 12 days")), "and the next one after it: a student's exam for a course becomes that course's exam date");
      ok(await p.isVisible('[data-rv="paste"]'), "with dates in, more can still be pasted");
      // an exam not tied to a course asks which one to practice from, right there; Start then opens cram for it
      await p.click(".rvnext .rvstart");
      await p.waitForSelector(".rvbooks [data-rv-book]");
      await p.click(".rvbooks [data-rv-book]");
      await p.waitForSelector("#cram .crstart");
      ok(await p.$eval("#cram .crnote", e => e.textContent.includes("Calculus quiz")) && !(await p.$(".rvpop")), "Start on an exam without a course asks which course, then opens cram for that exam");
      await p.click("#crClose"); await p.waitForTimeout(300);
      await menu(p); await p.click('.rvlater [data-rv-pick="1"]');
      await p.waitForSelector("#cram .crwhen");
      ok(await p.$eval("#cram .crwhen", e => e.textContent.includes("in 12 days")), "a course's exam starts its cram in one tap, with the countdown");
      await p.click("#crClose"); await p.waitForTimeout(300);
      await p.reload(); await p.waitForSelector("#dial");
      await menu(p);
      ok(await p.$eval(".rvnext .rvname", e => e.textContent.startsWith("Calculus quiz")), "pasted exams are still there after a reload");
      // Recall: a link, nothing more
      await p.keyboard.press("Escape");
      await p.evaluate(() => new Promise(res => { const q = indexedDB.open("liveboard"); q.onsuccess = () => { const t = q.result.transaction("markers", "readwrite"), st = t.objectStore("markers"); st.getAll().onsuccess = e => { for (const m of e.target.result) st.put({ ...m, due: 0, recallOff: false }); }; t.oncomplete = () => { q.result.close(); res(); }; }; }));
      await p.reload(); await p.waitForSelector("#dial");
      await menu(p);
      ok(await p.$eval(".rvrecall", e => /^\d+ due in Recall$/.test(e.textContent)), "with markers due, the menu links to Recall with how many");
      await p.click(".rvrecall");
      ok(await p.waitForSelector("#recallSheet").then(() => true, () => false), "and the link opens Recall");
      await ctx.close();
    }
    /* a student with Pro, on a phone */
    {
      const { p, ctx } = await open("student", { pro: true, w: 390, h: 844 });
      await p.setViewportSize({ width: 1280, height: 800 });
      ok(await shown(p, "#rvBtn") && !(await shown(p, "#proBtn")), "with Pro the ✦ Pro button is gone and only Review stays");
      await p.setViewportSize({ width: 390, height: 844 });
      await menu(p);
      const box = await p.$eval(".rvpop", e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; });
      ok(box.l >= 0 && box.r <= 390, `on a phone the menu fits the screen (${JSON.stringify(box)})`);
      ok((await p.$$(".rvtile.locked")).length === 0 && await p.isVisible(".rvcram"), "with Pro nothing is locked, and Exam cram is still there");
      await p.click('.rvtile[data-rv="games"]');
      ok(await p.waitForSelector("#pro .pgcards").then(() => true, () => false), "Review games opens the games");
      await p.click("#pro .proclose");
      await menu(p); await p.click('.rvtile[data-rv="summary"]');
      await p.waitForSelector("#pro #proBody > *");
      ok(await p.$eval('#pro [data-tab="summary"]', e => e.getAttribute("aria-selected") === "true") && !(await p.$("#pro .pw")), "Lecture summary opens the summary tab");
      await p.click("#pro .proclose");
      await menu(p); await p.click('.rvtile[data-rv="review"]');
      ok(await p.waitForSelector("#pro .nrnote").then(() => true, () => false) && !(await p.$("#pro .pw")), "Note review opens the list of notes to review");
      await p.click("#pro .proclose");
      await p.evaluate(() => { localStorage.removeItem("lb-pro"); dispatchEvent(new StorageEvent("storage", { key: "lb-pro" })); });
      ok(await p.waitForFunction(() => !document.querySelector("#proBtn").hidden).then(() => true, () => false), "if Pro ends, ✦ Pro comes back");
      await ctx.close();
    }
    /* someone using LiveBoard for themselves */
    {
      const { p, ctx } = await open("individual");
      const book = await p.evaluate(() => new Promise(res => { const q = indexedDB.open("liveboard"); q.onsuccess = () => { q.result.transaction("courses").objectStore("courses").getAll().onsuccess = e => { res(e.target.result.find(c => !c.deleted)?.name || ""); q.result.close(); }; }; }));
      ok(await shown(p, "#rvBtn") && await shown(p, "#proBtn"), "an individual has Review (and ✦ Pro without Pro) in the header");
      await menu(p);
      ok(await p.isVisible(".rvcram") && await p.$eval(".rvnote", e => e.textContent.includes("getting ready for")), "and Exam cram, asking for the date of what they're getting ready for");
      await p.click('.rvadd [data-rv="cal"]'); await p.waitForSelector("#calSheet");
      ok(await p.isVisible('.ckinds [data-kind="exam"]'), "individuals can add exams on the calendar too");
      await p.click('.ckinds [data-kind="exam"]');
      ok(await p.isVisible("#calPaste"), "and paste them from there");
      await p.click("#calPaste"); await p.waitForSelector(".exsheet");
      await p.fill("#exIn", `${book} certification exam, ${inDays(9)}`);
      ok((await p.$$(".exrow")).length === 1, "one line, one exam");
      await p.click("#exSave"); await p.waitForTimeout(600);
      await menu(p);
      const n = await p.$eval(".rvnext", e => ({ name: e.querySelector(".rvname").firstChild.textContent, days: e.querySelector(".rvwhen b").textContent }));
      ok(n.name === `${book} certification exam` && n.days === "9", `a pasted exam for one of their notebooks becomes its goal and date (${JSON.stringify(n)}, notebook ${book})`);
      ok(await p.waitForFunction(book => document.querySelector("#morning")?.textContent.includes(`${book} certification exam`), book, { timeout: 6000 }).then(() => true, () => false), "and its countdown shows on home, as goals do");
      await p.click(".rvnext .rvstart");
      await p.waitForSelector("#cram .crwhen");
      ok(await p.$eval("#cram .crwhen", e => e.textContent.includes("certification exam in 9 days")), "Start opens cram for it, called what they called it");
      await ctx.close();
    }
    /* teachers and parents: no Review, no cram */
    for (const role of ["teacher", "parent"]) {
      const { p, ctx } = await open(role);
      ok(!(await shown(p, "#rvBtn")) && !(await shown(p, "#proBtn")), `a ${role} has neither Review nor ✦ Pro in the header (${new URL(p.url()).pathname})`);
      await p.evaluate(() => document.querySelector("#rvBtn")?.click());
      ok(!(await p.$(".rvcram")), `and never gets Exam cram, even if the menu is opened (${role})`);
      await ctx.close();
    }
  } finally { await b.close(); }
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nreview: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
