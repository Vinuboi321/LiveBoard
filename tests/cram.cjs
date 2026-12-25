// Exercise the real cram UI with deterministic local notes and an unavailable AI service.
const { chromium } = require("playwright");
const ts = require("typescript");
const fs = require("fs");
const assert = require("node:assert/strict");
const compile = f => ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const code = compile("src/home/cram.ts"), questions = compile("src/questions.ts"); // the real question maker, not a stand-in
(async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [1366, 390]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 500, reducedMotion: "reduce", colorScheme: dark ? "dark" : "light" });
      await page.addInitScript(() => localStorage.setItem("liveboard-role", "student"));
      await page.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
      await page.goto(process.env.BASE_URL || "http://localhost:4173");
      await page.waitForSelector("#dial");
      await page.evaluate(({ code, questions, dark }) => {
        document.documentElement.dataset.theme = dark ? "dark" : "light";
        const notes = ["n1", "n2"].map((id, i) => ({ id, title: "Topic " + i, courseId: "c", openedAt: i,
          plain: [
            "The mitochondrion produces chemical energy through cellular respiration.",
            "The chloroplast converts sunlight into chemical energy through photosynthesis.",
            "The membrane regulates substances moving into and out of the living cell.",
            "The nucleus contains genetic information that directs cellular development.",
            "The ribosome assembles protein molecules using instructions from messenger RNA."
          ].join("\n") }));
        const markers = Array.from({ length: 6 }, (_, i) => ({ id: "m" + i, noteId: notes[i % 2].id, mastery: 0, due: i }));
        window.grades = [];
        const store = { state: { markers: new Map(markers.map(m => [m.id, m])), meta: { studyDays: [] } },
          course: () => ({ examDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }), courseName: () => "Biology", courseColor: () => "#587d50",
          liveNotes: () => notes, liveMarkers: () => markers, note: id => notes.find(n => n.id === id), putMeta: async () => {} };
        const Q = {};
        new Function("exports", questions)(Q);
        const mods = {
          "../questions": Q,
          "../ai": { aiHealth: async () => ({ ai: false }), askQuiz: async () => { throw Error("Unavailable"); }, askMarker: async () => { throw Error("Unavailable"); } },
          "../store": store,
          "../study": { recallable: () => true, recallText: m => ({ q: "Recall " + m.id, a: "Mitochondrion: a structure producing energy through cellular respiration." }),
            keyIdeas: s => s.match(/[a-z]{5,}/gi) || [], compareAnswer: (s, a) => ({ hit: 1, total: 2, html: a }), sourceHTML: () => "",
            gradeMarker: async (m, got) => { window.grades.push([m.id, got]); }, studiedOn: () => true },
          "../util": { $: (s, root = document) => root.querySelector(s), DAY: 86400000, dayKey: () => "", uid: () => crypto.randomUUID(),
            esc: s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) }
        };
        const exports = {};
        new Function("require", "exports", code)(id => mods[id], exports);
        window.cram = { ...exports, unlabel: Q.unlabel };
        window.opened = null;
        window.launch = () => exports.openCram({ courseId: "c", purpose: "goal", goalName: "the interview",
          onClose: () => {}, openNote: (n, m) => { window.opened = [n, m]; } });
        window.launch();
      }, { code, questions, dark });
      assert.match(await page.textContent("#cram"), /the interview/);
      // slide, page and lecture labels are headings run into the text, never part of a question (the games use these too)
      const labelled = await page.evaluate(() => {
        const plain = "Slide 3 If f has derivatives of every order at x = a, we can build a power series that matches f there. " +
          "Lecture 14: Taylor polynomials approximate smooth functions near a chosen center point. " +
          "Page 2 of 9 \u2014 Maclaurin series are Taylor series centered at zero for convenient functions. " +
          "SLIDE 12. Radius of convergence describes where the power series actually converges. " +
          "Chapter 4 Problems include estimating remainders using the Lagrange error bound formula.";
        const qs = window.cram.localQuestions([{ id: "s", plain }, { id: "t", plain }], "", 12, true);
        return { qs, kept: window.cram.unlabel("We graphed the remainder, see Slide 3 for the picture of the curve."), a: window.cram.unlabel("Slide 3 If f has derivatives"), b: window.cram.unlabel("Week 2 - Unit 4: Cells divide by mitosis.") };
      });
      assert.ok(labelled.qs.length >= 3, "questions are made from labelled notes");
      for (const q of labelled.qs) for (const t of [q.q, q.a, q.why || "", ...(q.choices || [])]) assert.doesNotMatch(t, /\b(slide|lecture|page|chapter)\s*\d/i, `no slide label in a question: ${t}`);
      assert.equal(labelled.a, "If f has derivatives");
      assert.equal(labelled.b, "Cells divide by mitosis.");
      assert.match(labelled.kept, /see Slide 3 for the picture/, "a slide mentioned mid-sentence stays");
      assert.doesNotMatch(await page.textContent("#cram"), /your exam|the exam/);
      await page.screenshot({ path: `/tmp/cram-setup-${width}-${dark}.png` });
      await page.click("#crQuick");
      await page.screenshot({ path: `/tmp/cram-run-${width}-${dark}.png` });
      const kinds = new Set();
      const track = async () => kinds.add((await page.getAttribute(".crcard", "class")).split(" ")[1]);
      await track();
      const first = await page.getAttribute(".crcard", "data-key");
      await page.click("#crShow"); await page.click('[data-g="again"]');
      assert.notEqual(await page.getAttribute(".crcard", "data-key"), first);
      await track();
      await page.click("#crShow"); await page.click('[data-g="got"]');
      await track();
      await page.click("#crShow"); await page.click('[data-g="got"]');
      assert.equal((await page.getAttribute(".crcard", "data-key")).split(":")[0], first.split(":")[0]);
      for (let i = 0; i < 50 && !await page.locator(".crdone").count(); i++) {
        kinds.add((await page.getAttribute(".crcard", "class")).split(" ")[1]);
        if (await page.locator(".cropt").count()) {
          await page.locator(".cropt").first().click();
          await page.click("#crNext");
        } else {
          await page.click("#crShow"); await page.click('[data-g="got"]');
        }
      }
      await page.waitForSelector(".crdone");
      assert.match(await page.textContent(".crplan"), /10 minutes a day.*Tomorrow/);
      assert.match(await page.textContent(".crdone"), /Solid now/);
      assert.equal(await page.evaluate(() => grades.filter(([id]) => id === "m0").length), 1);
      assert(await page.evaluate(() => grades.every(([id]) => id.startsWith("m"))));
      for (const kind of ["short", "explain", "reverse", "blank", "choice"]) assert(kinds.has(kind), "question kind: " + kind);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: "/tmp/cram-" + width + "-" + (dark ? "dark" : "light") + ".png", fullPage: true });
      await page.click("#crSetup");
      await page.click("#crSprint");
      await page.clock.install();
      await page.clock.fastForward(301000);
      await page.waitForSelector("#crQuick"); // no answers: returns to setup
      await page.evaluate(() => { cram.closeCram(); launch(); });
      await page.click("#crStart");
      await page.click("#crShow"); await page.click('[data-g="almost"]');
      await page.click("#crEnd");
      const before = await page.evaluate(() => grades.length);
      await page.click("#crRedo");
      await page.click("#crShow"); await page.click('[data-g="got"]');
      await page.waitForSelector(".crdone");
      assert.equal(await page.evaluate(() => grades.length), before, "Almost then redo never changes mastery");
      await page.evaluate(() => { cram.closeCram(); launch(); });
      await page.click("#crStart");
      await page.click("#crShow"); await page.click('[data-g="again"]');
      await page.click("#crEnd");
      await page.locator("[data-open]").first().click();
      assert.deepEqual(await page.evaluate(() => opened), ["n1", "m0"]);
      await page.close();
      console.log("ok cram: " + width + "px " + (dark ? "dark" : "light"));
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
