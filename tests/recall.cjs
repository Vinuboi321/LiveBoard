/* Recall's questions in the real app: a marker nobody touched gets a real question the next morning, the answer shows
   where it came from, the Quiz me tab shows and changes it, and "Write better questions" is one request, only when
   tapped, that never touches a question the student wrote.
   SHOTS=/some/dir saves screenshots. BROWSER=webkit runs it in WebKit. */
const pw = require("playwright"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const lineTop = require("./helpers/top.cjs");
const BASE = process.env.BASE_URL || process.env.BASE || "http://localhost:4173/", SYNC = process.env.SYNC_URL || "http://localhost:4174", SHOTS = process.env.SHOTS || "";
const all = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "passages.json"), "utf8"));
const S = "Price elasticity of demand measures how much quantity demanded changes when price changes.";
const DAY = 864e5;
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); console.log("ok  ", msg); n++; };

(async () => {
  const b = await pw[process.env.BROWSER || "chromium"].launch(), errs = [];
  /** A page with this many markers due, or with `markers` put in as they are. `ai`: what the AI endpoint does. */
  async function open(markers, { w = 1440, h = 900, dark = false, ai = null, pro = false, base = BASE } = {}) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce", colorScheme: dark ? "dark" : "light", hasTouch: w < 1000 });
    await ctx.addInitScript(pro => {
      const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", key);
      if (pro) localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true }));
    }, pro);
    const p = lineTop(await ctx.newPage()), posts = [];
    p.on("pageerror", e => errs.push(e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: { ai: !!ai } });
      const body = r.request().postDataJSON(); posts.push(body);
      return ai(body, r);
    });
    await p.goto(base); await p.waitForSelector("#dial", { state: "attached" });
    const now = Date.now();
    const put = {
      courses: [{ id: "c0", name: "Economics", color: "#2EC4B6", examDate: null, updatedAt: now }],
      notes: [{ id: "n0", courseId: "c0", title: "Elasticity", kind: "blank", html: null, plain: markers.map(m => m.text).join("\n"), createdAt: now - DAY, updatedAt: now, openedAt: now,
        doc: { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Demand" }] }, ...markers.map(m => ({ type: "paragraph", content: [...(m.text ? [{ type: "text", marks: [{ type: "marker", attrs: { id: m.id } }], text: m.text }] : []), { type: "pin", attrs: { id: m.id } }] }))] } }],
      markers: markers.map((m, i) => ({ noteId: "n0", type: "note", thread: [], recallQ: null, recallA: null, mastery: 0, due: now - 1000 + i, ivl: 1, links: [], linkNoteId: null, closedAt: null, createdAt: now - DAY, updatedAt: now, ...m }))
    };
    await p.evaluate(put => new Promise((res, rej) => {
      const r = indexedDB.open("liveboard");
      r.onsuccess = () => {
        const t = r.result.transaction(["courses", "notes", "markers"], "readwrite");
        for (const s of Object.keys(put)) { t.objectStore(s).clear(); for (const v of put[s]) t.objectStore(s).put(v); }
        t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
      };
    }), put);
    await p.reload(); await p.waitForSelector("#dial"); await p.waitForTimeout(400);
    return { ctx, p, posts };
  }
  const stored = (p, id) => p.evaluate(id => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { r.result.transaction("markers").objectStore("markers").get(id).onsuccess = e => { r.result.close(); res(e.target.result); }; }; }), id);
  const start = async p => { await p.waitForSelector("#recallSlip:not([disabled])"); await p.click("#recallSlip"); await p.waitForSelector("#reveal"); };
  const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.waitForTimeout(250); await p.screenshot({ path: path.join(SHOTS, name + ".png") }); } };
  const text = (p, s) => p.textContent(s).then(t => t.replace(/\s+/g, " ").trim());

  // ---- the day after placing one marker and nothing else, at every size, light and dark
  for (const [w, h] of [[1440, 900], [834, 1194], [390, 844]]) for (const dark of [false, true]) {
    const { ctx, p } = await open([{ id: "a", text: S }], { w, h, dark });
    await start(p);
    const label = `${w}${dark ? "-dark" : ""}`;
    assert.equal(await text(p, ".rq"), "What does price elasticity of demand measure?");
    assert.ok(!(await text(p, ".rscard")).includes("how much quantity"), "the answer isn't on the card yet");
    await shot(p, `after-question-${label}`);
    await p.fill("#rAns", "how much quantity demanded changes");
    ok(await p.locator("#rBeads i.hit").count() > 1, `${label}: the beads fill as the answer is typed`);
    await p.click("#reveal"); await p.waitForSelector(".racts");
    assert.match(await text(p, ".ra"), /^how much quantity demanded changes when price changes$/);
    assert.equal(await text(p, ".rfrom mark.asked"), "how much quantity demanded changes when price changes");
    ok(await p.evaluate(() => { // painted the way the note paints it: an even tint of the marker's own colour
      const el = document.querySelector(".rfrom mark.asked"), probe = Object.assign(document.createElement("i"), { style: "background: color-mix(in srgb, var(--t-note) 24%, transparent)" });
      el.append(probe); const want = getComputedStyle(probe).backgroundColor; probe.remove();
      return getComputedStyle(el).backgroundColor === want;
    }), `the words under "In your note" have the marker's own highlight, ${label}`);
    assert.ok((await text(p, ".rfrom")).includes(S), "the whole sentence is there");
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector(".rscard").scrollWidth <= document.querySelector(".rscard").clientWidth + 1), `${label}: the answer fits, with the sentence it came from`);
    await shot(p, `after-answer-${label}`);
    if (w === 1440 && !dark) {
      await p.click("#rNote");
      await p.waitForSelector("#editor .pin"); await p.waitForSelector(".mws", { timeout: 6000 });
      ok(!(await p.$("#recallSheet")) && (await stored(p, "a")).mastery === 0, "Open it in the note goes to the marker, and leaves the question ungraded");
      // the Quiz me tab: the question it'll be asked, and nothing saved by looking
      await p.click(".wstabs [data-tab='recall']");
      assert.equal(await p.inputValue("#rcQ"), "What does price elasticity of demand measure?");
      assert.equal(await p.inputValue("#rcA"), "how much quantity demanded changes when price changes");
      await shot(p, "quiz-me-tab");
      await p.waitForTimeout(700);
      ok(!(await stored(p, "a")).recallQ && !(await stored(p, "a")).recallA, "Quiz me shows the question it will ask without saving it as the student's");
      await p.fill("#rcQ", "Who cares most about elasticity?"); await p.fill("#rcA", "Firms setting prices"); await p.waitForTimeout(800);
      ok((await stored(p, "a")).recallQ === "Who cares most about elasticity?", "changing it saves the student's own");
      await p.fill("#rcQ", ""); await p.press("#rcQ", "Tab"); await p.waitForTimeout(800);
      ok(!(await stored(p, "a")).recallQ && !(await stored(p, "a")).recallA && await p.inputValue("#rcQ") === "What does price elasticity of demand measure?", "clearing it goes back to the one made from the note");
    }
    await ctx.close();
  }

  // ---- short answers, own questions, old stand-ins and a marker with no words, in one run
  {
    const { ctx, p, posts } = await open([
      { id: "f", text: "F = ma" }, { id: "own", text: "Opportunity cost is what you give up.", recallQ: "What does a free lunch cost?", recallA: "The next best thing you could have done." },
      { id: "old", text: S, recallQ: "What does this mean, in your own words?", recallA: S }, { id: "none", text: "" }]);
    ok(await text(p, "#recallSlip .rslip-n") === "3", "a marker with no words is never asked about");
    await start(p);
    assert.equal(await text(p, ".rq"), "Finish the formula: F = _____");
    ok(await p.locator("#rBeads i").count() === 1 && /0 of 1 key idea$/.test(await text(p, "#rBeads small")), "a one-word answer has one bead");
    await p.fill("#rAns", "m times a"); await p.click("#reveal"); await p.waitForSelector(".rscore.ok");
    ok(await p.locator(".ra mark.hit").count() === 1 && await p.evaluate(() => document.activeElement.classList.contains("got")), "“m times a” counts as “ma”");
    await shot(p, "short-answer");
    await p.click(".racts .got"); await p.waitForSelector("#reveal");
    ok(await text(p, ".rq") === "What does a free lunch cost?", "a question the student wrote is asked as written");
    await p.click("#reveal"); await p.click(".racts .got"); await p.waitForSelector("#reveal");
    ok(await text(p, ".rq") === "What does price elasticity of demand measure?", "a marker from before gets the new question with nothing to migrate");
    ok(!(await p.$("#rBetter")) && !posts.length, "without AI there's no button and nothing is sent");
    await ctx.close();
  }

  // ---- "Write better questions": one request, only when tapped
  {
    let mode = "fail";
    const ai = (body, r) => mode === "fail" ? r.fulfill({ status: 429, json: { error: "You've used today's 60 AI markers." } })
      : r.fulfill({ json: { questions: body.items.map((x, i) => ({ i, q: i === 1 ? `Is it true that ${x.passage}` : `Better question ${i + 1}?`, a: i === 1 ? x.passage : "A better answer" })) } });
    const texts = all.economics.slice(0, 30), seeds = texts.map((t, i) => ({ id: "m" + i, text: t }));
    seeds[2] = { ...seeds[2], recallQ: "My own question?", recallA: "My own answer" };
    const { ctx, p, posts } = await open(seeds, { ai });
    await start(p); await p.waitForSelector("#rBetter");
    const first = await text(p, ".rq");
    await p.click("#reveal"); await p.click(".racts .got"); await p.waitForSelector("#rBetter");
    ok(!posts.length, "nothing marked is sent while questions are asked and answered");
    await shot(p, "write-better-questions");
    const q2 = await text(p, ".rq");
    await p.click("#rBetter"); await p.waitForFunction(() => /stay as they are/.test(document.querySelector("#toast").textContent));
    ok(await text(p, ".rq") === q2 && await p.isEnabled("#rBetter") && !(await stored(p, "m1")).recallQ, "when it fails, the questions stay and the button is still there");
    mode = "work"; await p.click("#rBetter");
    await p.waitForFunction(() => /rewritten/.test(document.querySelector("#toast").textContent)); await p.waitForTimeout(200);
    ok(posts.length === 2 && posts[1].action === "questions" && posts[1].items.length === texts.length - 2, `one request carries all ${posts[1].items.length} questions still to come`);
    ok(!JSON.stringify(posts[1]).includes(texts[0]) && !JSON.stringify(posts[1]).includes(texts[2]), "not the one already answered, nor the student's own");
    ok(await text(p, ".rq") === "Better question 1?" && (await stored(p, "m1")).recallA === "A better answer", "the card on screen gets its better question");
    ok(!(await stored(p, "m3")).recallQ, "one that gives its answer away is turned down, and the device's stays");
    ok((await stored(p, "m2")).recallQ === "My own question?" && first !== q2, "a question the student wrote is never overwritten");
    await ctx.close();
  }

  // ---- signed out, on a build with accounts: the questions still come, and there's nothing to tap that needs signing in
  if (await fetch(SYNC).then(r => r.ok, () => false)) {
    const { ctx, p, posts } = await open([{ id: "a", text: S }], { base: SYNC, ai: (_, r) => r.abort() });
    await start(p); await p.waitForTimeout(300);
    ok(await text(p, ".rq") === "What does price elasticity of demand measure?" && !(await p.$("#rBetter")) && !posts.length, "signed out: a real question, no AI button, nothing sent");
    await ctx.close();
  } else console.log("(skipped: no accounts build at " + SYNC + ")");

  // ---- day one with 1, 3 and 30 markers
  for (const k of [1, 3, 30]) {
    const pool = [...all.biology, ...all.chemistry, ...all.history];
    const { ctx, p } = await open(pool.slice(0, k).map((t, i) => ({ id: "m" + i, text: t })));
    ok(await text(p, "#recallSlip .rslip-n") === String(Math.min(k, 20)), `${k} marker${k > 1 ? "s" : ""}: Recall has ${Math.min(k, 20)} waiting`);
    await start(p);
    const seen = new Set();
    for (let i = 0; i < Math.min(k, 20); i++) {
      const q = await text(p, ".rq"); seen.add(q);
      assert.ok(!/in your own words\?/.test(q), q);
      await p.click("#reveal"); await p.waitForSelector(".racts");
      const a = await text(p, ".ra");
      assert.ok(!` ${q.toLowerCase()} `.includes(` ${a.toLowerCase()} `), `“${q}” gives away “${a}”`);
      await p.click(".racts .got"); await p.waitForSelector("#reveal, #doneBtn");
    }
    ok(seen.size === Math.min(k, 20) && await p.isVisible("#doneBtn"), `${k} marker${k > 1 ? "s" : ""}: every question is its own, and the run finishes`);
    if (k === 30) await shot(p, "done");
    await ctx.close();
  }
  // ---- a review game on these questions
  {
    const { ctx, p } = await open(all.economics.map((t, i) => ({ id: "m" + i, text: t })), { pro: true });
    await p.click("#rvBtn"); await p.click('.rvtile[data-rv="games"]'); await p.waitForSelector("#proBody > *"); await p.waitForTimeout(300);
    await shot(p, "games");
    ok(!/undefined|\[object/.test(await text(p, "#proBody")), "the games open on these questions");
    await ctx.close();
  }
  await b.close();
  assert.deepEqual(errs, [], "no page errors");
  console.log(`\nALL ${n} RECALL CHECKS PASS`);
})().catch(e => { console.error(e); process.exit(1); });
