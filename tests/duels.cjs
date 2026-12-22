/* Classmate challenges, end to end, with two real browsers against the sync-test build (Supabase at
   http://sb.test), the challenge functions faked in tests/fake-challenges.cjs (tests/sql/challenges.sql checks the real
   ones) and live play going over the faked Realtime socket:
     a classmate's week shows on the leaderboard; Fran (Pro) sends "beat my score" and plays it; Gus, without Pro, meets
     the paywall, starts the trial and plays the same questions; Fran hears how it went; then a live 1v1: Fran waits,
     Gus gets a notice, joins, and both play the same questions at once, each seeing the other answer; then the same as
     a Pro game: Marker Rush, beat-my-score against Fran's run, and live, with Gus's streak hitting Fran's game; then
     live Summit (both climbers on each board, a streak's rock off the other's climb) and live Pair Up (the same board
     laid out the same, a streak shuffling the other's tiles); then
     the profiles: Gus's week up close, his marker map once he shares it; a page finished; a Pro note review of it; and a
     study crew: Fran's invite link and QR code, Gus joining from it, and Fran removing him after confirming.
   Part of `npm test`. */
const { chromium } = require("playwright");
const { FakeSupabase } = require("./fake-supabase.cjs");
const { FakeClasses } = require("./fake-classes.cjs");
const { FakeChallenges } = require("./fake-challenges.cjs");
const BASE = process.env.SYNC_URL || "http://localhost:4174";
const KEY = "sb-sb-auth-token";
const FRAN = "aaaaaaaa-0000-4000-8000-0000000000f1", GUS = "bbbbbbbb-0000-4000-8000-0000000000f2";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const fake = new FakeSupabase();
  const rows = uid => ({ notes: fake.all("notes", uid), markers: fake.all("markers", uid) });
  const classes = new FakeClasses(rows), duels = new FakeChallenges(classes, rows);
  fake.more = (name, body, uid) => { const r = duels.rpc(name, body, uid); return r !== undefined ? r : classes.rpc(name, body, uid); };
  duels.onChange = (type, row) => fake.push("challenges", type, row);
  fake.canSee = (uid, table, row) => table === "challenges" && duels.canSee(uid, row);

  // Fran and Gus share a study class; Gus linked course "gbio", where this week he finished a long page and put three
  // markers (one mastered) on a short one
  const CLS = "c1a55000-0000-4000-8000-000000000001", now = Date.now();
  classes.classes.set(CLS, { id: CLS, name: "Bio study group", code: "BIOSTD", kind: "study", owner: FRAN, teacher: null, created: now });
  classes.members.push({ class_id: CLS, user_id: FRAN, display: "Fran", course_id: null, shares: false, joined: now }, { class_id: CLS, user_id: GUS, display: "Gus", course_id: "gbio", shares: false, joined: now });
  const put = (kind, id, data) => fake.rows[kind].set(id, { id, user_id: GUS, data: { id, ...data }, updated_at: now, deleted: false, rev: 1, seq: ++fake.seq });
  const note = (title, plain) => ({ courseId: "gbio", title, kind: "blank", doc: null, plain, createdAt: now, updatedAt: now, openedAt: now });
  put("notes", "gpage", note("Krebs cycle", "The cycle turns acetyl groups into carbon dioxide. ".repeat(10)));
  put("notes", "gthin", note("Glycolysis", "Glucose splits."));
  for (const [id, mastery] of [["gm1", 2], ["gm2", 0], ["gm3", 1]]) put("markers", id, { noteId: "gthin", type: "explain", text: "Glucose", thread: [], mastery, due: now, ivl: 1, createdAt: now, updatedAt: now });

  const open = async (uid, pro) => {
    const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, serviceWorkers: "block", colorScheme: "light" });
    await ctx.addInitScript(([key, session, pro]) => {
      try {
        if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student");
        localStorage.setItem("lb-toured", "1");
        localStorage.setItem("lb-recall-auto", (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date())); // the morning's auto recall isn't what this tests
        if (!localStorage.getItem(key)) localStorage.setItem(key, session);
        if (pro && !localStorage.getItem("lb-pro")) localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: false }));
      } catch {}
    }, [KEY, JSON.stringify(FakeSupabase.session(uid)), pro]);
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(uid.slice(-2) + " pageerror: " + e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await fake.attach(p);
    await p.goto(BASE + "/"); await p.waitForSelector("#dial");
    return p;
  };
  /** Answers every question with the first open choice until the result shows. */
  const playThrough = async p => {
    for (let i = 0; i < 400 && !(await p.$(".dlresult")); i++) {
      const c = await p.$(".dlc:not(:disabled)");
      if (c) await c.click().catch(() => {});
      await p.waitForTimeout(150);
    }
    return !!(await p.$(".dlresult"));
  };
  const saved = p => p.waitForFunction(() => /Saved/.test(document.querySelector(".dlresult .frfine")?.textContent || ""));
  /** One Marker Rush answer: waits for the next drop, moves under the right answer (or a wrong one) and drops. */
  const rush = async (p, c, good) => {
    await p.waitForFunction(() => { const b = document.querySelector("#mrB0"); return b && !/right|wrong|gone/.test(b.className) && !!document.querySelector("#mrQ")?.textContent; }, null, { timeout: 10000 });
    const q = await p.textContent("#mrQ"), choices = await p.$$eval(".mrblock", bs => bs.map(x => x.textContent));
    const a = c.questions.find(x => x.q === q).a;
    const lane = good ? choices.indexOf(a) : choices.findIndex(t => t && t !== a);
    await p.keyboard.press(String(lane + 1)); await p.keyboard.press(" ");
  };
  const hub = async (p, tab) => { await p.click("#frBtn"); await p.waitForSelector("#friends .frme"); if (tab) { await p.click(`#friends [data-tab="${tab}"]`); } };

  // ---- Fran sees Gus's week on the leaderboard, counted from the course he linked
  const f = await open(FRAN, true);
  await f.waitForTimeout(2500);
  ok(!(await f.$("#pagedone")), "signing in doesn't count the starter note as a page you finished");
  await hub(f);
  ok(await f.getAttribute("#friends .frmeval b", "data-count") === "0", "and the week starts at no pages");
  await f.waitForSelector('#friends .frbar:has-text("Gus")');
  const gusRow = await f.textContent('#friends .frbar:has-text("Gus")');
  const gusCounts = await f.getAttribute('#friends .frbar:has-text("Gus") .frbreak', "aria-label");
  ok(/class/.test(gusRow) && gusCounts === "2 pages, 3 markers, 1 mastered", `a classmate shows on the board with their pages, markers and mastered (${gusCounts})`);
  ok(!!(await f.$('#friends .frbar:has-text("Gus") .frduel svg.ic')), "with a button to challenge them");
  await f.click('#friends [data-metric="pages"]');
  ok(await f.isVisible('#friends [data-metric="pages"][aria-pressed="true"]') && /2/.test(await f.textContent('#friends .frbar:has-text("Gus") > b')), "the board re-ranks by pages");

  // ---- "beat my score": Fran sends five questions and plays them first
  await f.click('#friends [data-tab="duels"]');
  await f.waitForSelector('#friends .frmate:has-text("Gus")');
  ok(!(await f.$("#frLock")), "with Pro, Fran's challenges are open");
  await f.click('#friends .frmate:has-text("Gus") [data-mode="async"]');
  await f.waitForSelector("#friends .frcompose");
  await f.click('#friends [data-count="5"]');
  ok(await f.isVisible('#friends [data-live="0"][aria-checked="true"]') && /Send & play now/.test(await f.textContent("#friends [data-send]")), "Beat my score is picked, with five questions");
  await f.click("#friends [data-send]");
  await f.waitForSelector(".dlq");
  const c1 = duels.list[0];
  ok(c1 && c1.from_user === FRAN && c1.to_user === GUS && c1.questions.length === 5 && !c1.live && c1.from_name === "Fran" && c1.to_name === "Gus", "the challenge is stored with five questions, from Fran to Gus");
  ok(await f.textContent(".dlq p") === c1.questions[0].q, "Fran plays the stored questions, in order");
  ok(await playThrough(f), "Fran plays it to the end");
  ok(/Score set!/.test(await f.textContent(".dlresult")), "with nobody to compare yet, Fran's result is a score to beat");
  await f.waitForFunction(() => /Saved/.test(document.querySelector(".dlresult .frfine")?.textContent || ""));
  ok(Number.isInteger(c1.from_score) && c1.from_score >= 0 && c1.from_score <= 1000 && Array.isArray(c1.from_detail) && c1.from_detail.length === 5, `Fran's score is saved, question by question (${c1.from_score})`);

  // ---- Gus, without Pro, meets the paywall, starts the trial and plays the same questions
  const g = await open(GUS, false);
  await hub(g, "duels");
  await g.waitForSelector("#frLock");
  ok(/Classmate games are part of Pro/.test(await g.textContent("#frLock")) && /Fran challenged you/.test(await g.textContent("#frLock")), "without Pro, the Challenges tab is the paywall, and says Fran is waiting");
  ok(/PRO/.test(await g.textContent('#friends [data-tab="duels"]')), "the tab is marked Pro");
  await g.click('#friends [data-tab="board"]');
  await g.waitForSelector('#friends .frduel');
  await g.click('#friends .frduel');
  ok(await g.isVisible("#frLock"), "the board's challenge button leads to the paywall too");
  // Gus gets Pro: "Activate Pro" while the launch is on (until 2027-01-16, src/pro/plan.ts); after it, as if he'd bought it
  if (Date.now() < new Date(2027, 0, 16).getTime()) await g.click("#frLock [data-gopro]");
  else await g.evaluate(() => { localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: false })); dispatchEvent(new StorageEvent("storage", { key: "lb-pro" })); });
  await g.waitForSelector('#friends .frch.turn:has-text("Fran")');
  ok(/scored/.test(await g.textContent('#friends .frch.turn')), "the trial opens it: Fran's challenge is Gus's turn, with her score to beat");
  await g.click('#friends .frch.turn [data-play]');
  await g.waitForSelector(".dlq");
  ok(await g.textContent(".dlq p") === c1.questions[0].q, "Gus gets the very same first question");
  ok(await playThrough(g), "Gus plays it to the end");
  const res = (await g.textContent(".dlscores")).replace(/\s+/g, " ");
  ok(res.includes("Fran") && res.includes(c1.from_score.toLocaleString()), `Gus's result shows Fran's score next to his (${res.trim()})`);
  await g.waitForFunction(() => /Saved/.test(document.querySelector(".dlresult .frfine")?.textContent || ""));
  ok(Number.isInteger(c1.to_score) && c1.finished, "both scores are in and the challenge is finished");
  await f.waitForFunction(() => /Gus (played your challenge|beat your score|tied you)/.test(document.querySelector("#toast")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  ok(/Gus (played your challenge|beat your score|tied you)/.test(await f.textContent("#toast")), "Fran hears how it went the moment Gus finishes");
  await f.click("#friends [data-back]");
  await f.waitForSelector('#friends .frch:is(.won, .lost, .tied)');
  ok(/vs Gus/.test(await f.textContent('#friends .frch:is(.won, .lost, .tied)')) && /won|lost|tied/.test(await f.textContent("#friends .frrecord")), "and it moves to her results, with her record");

  // ---- live 1v1: Fran waits, Gus is told, joins, and both play at once
  await g.keyboard.press("Escape"); await g.keyboard.press("Escape");
  await g.waitForSelector("#friends", { state: "detached" });
  await f.click('#friends .frmate:has-text("Gus") [data-mode="live"]');
  await f.click('#friends [data-count="5"]');
  await f.click("#friends [data-send]");
  await f.waitForSelector(".dllobby");
  ok(/Waiting for Gus/.test(await f.textContent(".dllobby")), "Fran waits for Gus in the lobby");
  await g.waitForSelector("#duelnotice", { timeout: 8000 }).catch(() => {});
  ok(/Fran wants to play Quiz Duel live/.test(await g.textContent("#duelnotice").catch(() => "")), "Gus gets a notice, wherever he is in LiveBoard");
  await g.click("#duelnotice [data-go]");
  await Promise.all([f.waitForSelector(".dlq", { timeout: 15000 }), g.waitForSelector(".dlq", { timeout: 15000 })]);
  const c2 = duels.list[1];
  ok(c2 && c2.live && (await f.textContent(".dlq p")) === c2.questions[0].q && (await g.textContent(".dlq p")) === c2.questions[0].q, "both start the live duel on the same question");
  await f.click(".dlc >> nth=0");
  await g.waitForFunction(() => /answered/.test(document.querySelector(".dlp.them [data-st]")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/answered/.test(await g.textContent(".dlp.them [data-st]")), "Gus sees the moment Fran answers, but not how she did");
  ok(await f.isVisible(".dlq") && /Question 1/.test(await f.textContent("[data-qn]")), "Fran waits on question 1 while Gus still has time");
  await g.click(".dlc >> nth=1");
  await f.waitForFunction(() => /Question 2/.test(document.querySelector("[data-qn]")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/Question 2/.test(await f.textContent("[data-qn]")), "once both have answered, both move on together");
  const [fDone, gDone] = await Promise.all([playThrough(f), playThrough(g)]);
  ok(fDone && gDone, "both play the live duel to the end");
  await Promise.all([f, g].map(p => p.waitForFunction(() => /Saved/.test(document.querySelector(".dlresult .frfine")?.textContent || ""))));
  ok(Number.isInteger(c2.from_score) && Number.isInteger(c2.to_score) && c2.finished, `both live scores are saved (${c2.from_score} vs ${c2.to_score})`);
  const fRes = (await f.textContent(".dlscores")).replace(/\s+/g, ""), gRes = (await g.textContent(".dlscores")).replace(/\s+/g, "");
  ok(fRes.includes(c2.from_score.toLocaleString()) && fRes.includes(c2.to_score.toLocaleString()) && gRes.includes(c2.from_score.toLocaleString()) && gRes.includes(c2.to_score.toLocaleString()), "each sees both scores at the end, the same ones");
  ok(fake.broadcasts.some(m => m.topic === `realtime:duel:${c2.id}` && m.event === "ans"), "answers travel over the duel's own channel");

  // ---- a Pro game against a classmate: Fran sets a Marker Rush score for Gus to beat
  await f.click("#friends [data-back]");
  await f.click('#friends .frmate:has-text("Gus") [data-mode="async"]');
  await f.waitForSelector("#friends .frcompose");
  await f.click('#friends [data-game="rush"]');
  ok(await f.isVisible('#friends [data-game="rush"][aria-checked="true"]') && !(await f.$("#friends .frcount")), "Fran picks Marker Rush, which has no question count to choose");
  await f.click("#friends [data-send]");
  await f.waitForSelector(".vg #mrQ:not(:empty)", { timeout: 10000 });
  const c3 = duels.list[2];
  ok(c3 && c3.game === "rush" && !c3.live && c3.questions.length >= 3 && c3.questions.length <= 30, `the challenge is stored as Marker Rush (${c3?.game}, ${c3?.questions.length} questions)`);
  ok(await f.textContent("#mrQ") === c3.questions[0].q, "Fran's Marker Rush deals the stored questions, in order");
  for (const good of [true, true, true, false, false, false]) await rush(f, c3, good);
  await f.waitForSelector(".dlresult", { timeout: 10000 });
  ok(/Score set!/.test(await f.textContent(".dlresult")) && !!(await f.$(".dlresult .vgrace polyline.me")) && /XP/.test(await f.textContent(".dlresult .gmgain").catch(() => "")), "out of hearts: a score set, her run as a race chart, and the XP it earned");
  await saved(f);
  ok(c3.from_right === 3 && c3.from_score >= 600 && Array.isArray(c3.from_detail) && c3.from_detail.length >= 2, `her score is saved with its run (${c3.from_score}, ${c3.from_right} right, ${JSON.stringify(c3.from_detail)})`);
  const xp = await f.evaluate(() => JSON.parse(localStorage.getItem("lb-game-stats") || "{}"));
  ok(xp.games?.rush?.plays === 1 && xp.games?.quiz?.plays === 2 && xp.xp > 0, "her game progress counts both duels and the Marker Rush run");

  await g.click("#friends [data-back]");
  await g.waitForSelector('#friends .frch.turn:has-text("Marker Rush"):has-text("Fran scored")', { timeout: 8000 }).catch(() => {});
  ok(/Fran scored/.test(await g.textContent('#friends .frch.turn:has-text("Marker Rush")')), "Gus sees Fran's Marker Rush score to beat");
  await g.click('#friends .frch.turn:has-text("Marker Rush") [data-play]');
  await g.waitForSelector(".vg #mrQ:not(:empty)", { timeout: 10000 });
  ok(await g.textContent("#mrQ") === c3.questions[0].q && new RegExp(`scored ${c3.from_score}`).test((await g.textContent(".vgrule")).replace(/,/g, "")), "Gus gets the same first drop, and the score to beat");
  ok(/their earlier run|at this point|finished on/.test(await g.textContent(".vgp.them [data-st]")), "Fran's earlier run races him as he plays");
  for (const good of [true, true, true, true, false, false, false]) await rush(g, c3, good);
  await g.waitForSelector(".dlresult", { timeout: 10000 });
  ok(/You win!/.test(await g.textContent(".dlbig")) && (await g.$$(".dlresult .vgrace polyline")).length === 2, "four right beats her three: Gus wins, with both runs on the chart");
  await saved(g);
  ok(c3.to_right === 4 && c3.to_score > c3.from_score && c3.finished, `his score is saved and the challenge finished (${c3.to_score} vs ${c3.from_score})`);
  await f.waitForFunction(() => /Gus beat your score in Marker Rush/.test(document.querySelector("#toast")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  ok(/Gus beat your score in Marker Rush/.test(await f.textContent("#toast")), "Fran hears she was beaten, in Marker Rush");

  // ---- live Marker Rush: three right in a row from Gus hits Fran's game
  await g.keyboard.press("Escape"); await g.keyboard.press("Escape");
  await g.waitForSelector("#friends", { state: "detached" });
  await f.click("#friends [data-back]");
  await f.click('#friends .frmate:has-text("Gus") [data-mode="live"]');
  await f.click('#friends [data-game="rush"]');
  await f.click("#friends [data-send]");
  await f.waitForSelector(".dllobby");
  await g.waitForSelector("#duelnotice", { timeout: 8000 }).catch(() => {});
  ok(/Fran wants to play Marker Rush live/.test(await g.textContent("#duelnotice").catch(() => "")), "Gus is asked to play Marker Rush live");
  await g.click("#duelnotice [data-go]");
  await Promise.all([f, g].map(p => p.waitForSelector(".vg #mrQ:not(:empty)", { timeout: 15000 })));
  const c4 = duels.list[3];
  ok(c4 && c4.live && c4.game === "rush" && (await f.textContent("#mrQ")) === c4.questions[0].q && (await g.textContent("#mrQ")) === c4.questions[0].q, "both start live Marker Rush on the same question");
  for (let i = 0; i < 3; i++) await rush(g, c4, true);
  await f.waitForFunction(() => /Gus's streak/.test(document.querySelector("#mrNews")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/Gus's streak sped up your drop/.test(await f.textContent("#mrNews")), "Gus's three in a row hits Fran's game");
  const gScore = await g.textContent("#mrScore");
  await f.waitForFunction(s => document.querySelector('.vg [data-s="them"]')?.textContent.replace(/,/g, "") === s, gScore, { timeout: 5000 }).catch(() => {});
  ok((await f.textContent('.vg [data-s="them"]')).replace(/,/g, "") === gScore, `Fran sees Gus's score as it climbs (${gScore})`);
  ok(["st", "atk"].every(e => fake.broadcasts.some(m => m.topic === `realtime:duel:${c4.id}` && m.event === e)), "scores and streak hits travel over the duel's channel");
  for (let i = 0; i < 3; i++) await rush(f, c4, false);
  await f.waitForSelector(".vgwait", { timeout: 6000 }).catch(() => {});
  ok(/Waiting for Gus/.test(await f.textContent(".vgwait").catch(() => "")), "out first, Fran waits for Gus to finish");
  for (let i = 0; i < 3; i++) await rush(g, c4, false);
  await Promise.all([f, g].map(p => p.waitForSelector(".dlresult", { timeout: 10000 })));
  await Promise.all([f, g].map(saved));
  ok(Number.isInteger(c4.from_score) && Number.isInteger(c4.to_score) && c4.to_right >= 3 && c4.finished, `both live scores are saved (${c4.from_score} vs ${c4.to_score})`);
  ok(/You win!/.test(await g.textContent(".dlbig")) && /So close!/.test(await f.textContent(".dlbig")) && (await f.textContent(".dlscores")).replace(/[\s,]/g, "").includes(String(c4.to_score)), "Gus wins, and Fran sees the same scores");

  // ---- live Summit: the same questions, both climbers on each board, and a streak's rock knocks a step off
  const tileText = q => q.replace(/^Which word completes this\?\s*/i, "").replace(/^[“"](.*)[”"]$/s, "$1");
  /** One answer in a game's question panel, right or wrong on purpose. */
  const pick = async (p, c, good) => {
    await p.waitForSelector(".vg .gqc:not(:disabled)", { timeout: 10000 });
    const q = await p.textContent(".vg .gqq"), cs = await p.$$eval(".vg .gqc span", s => s.map(x => x.textContent));
    const a = c.questions.find(x => x.q === q).a;
    await p.keyboard.press(String((good ? cs.indexOf(a) : cs.findIndex(x => x !== a)) + 1));
    await p.waitForSelector(".vg .gqc.right");
  };
  const live = async game => {
    await g.keyboard.press("Escape"); await g.keyboard.press("Escape");
    await g.waitForSelector("#friends", { state: "detached" }).catch(() => {});
    await f.click("#friends [data-back]");
    await f.click('#friends .frmate:has-text("Gus") [data-mode="live"]');
    await f.click(`#friends [data-game="${game}"]`);
    await f.click("#friends [data-send]");
    await f.waitForSelector(".dllobby");
    await g.waitForSelector("#duelnotice", { timeout: 8000 }).catch(() => {});
    await g.click("#duelnotice [data-go]");
    return duels.list[duels.list.length - 1];
  };
  const c5 = await live("summit");
  await Promise.all([f, g].map(p => p.waitForSelector(".vg .su .gqq", { timeout: 15000 })));
  ok(c5 && c5.live && c5.game === "summit" && (await f.textContent(".vg .gqq")) === c5.questions[0].q && (await g.textContent(".vg .gqq")) === c5.questions[0].q, "both start live Summit on the same question");
  await pick(f, c5, true); await f.waitForTimeout(800); await pick(f, c5, true);
  ok(await f.textContent("#suHeight") === "2", "Fran climbs a step for each right answer");
  for (let i = 0; i < 3; i++) { await pick(g, c5, true); await g.waitForTimeout(750); }
  await f.waitForFunction(() => /Gus's rock/.test(document.querySelector("#suNews")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/Gus's rock knocked a step off/.test(await f.textContent("#suNews")) && await f.textContent("#suHeight") === "1", "Gus's three in a row drops a rock: Fran is a step lower");
  await f.waitForFunction(() => document.querySelector(".suclimber.them"), null, { timeout: 3000 }).catch(() => {});
  ok(!!(await f.$(".vg .suclimber.them")) && /Gus is 3 up/.test(await f.getAttribute("#suMtn", "aria-label")), "Fran sees Gus's climber beside hers, three steps up");
  await Promise.all([f, g].map(p => p.waitForSelector(".dlresult", { timeout: 120000 }))); // a 75 second climb, from part way in
  await Promise.all([f, g].map(saved));
  ok(c5.from_score === 100 && c5.to_score === 300 && c5.finished, `both climbs are saved at 100 points a step (${c5.from_score} vs ${c5.to_score})`);

  // ---- live Pair Up: the same board, laid out the same; a streak shuffles the other's tiles
  const c6 = await live("pairup");
  await Promise.all([f, g].map(p => p.waitForSelector(".vg .putile", { timeout: 15000 })));
  const layout = p => p.$$eval(".vg .putile", ts => ts.map(t => t.textContent).join("|"));
  const fl = await layout(f);
  ok(c6 && c6.live && c6.game === "pairup" && fl === await layout(g) && (await f.$$(".vg .putile")).length === 12, "both start live Pair Up on the same board of 12 tiles, laid out the same");
  const ans = new Map(c6.questions.map(q => [tileText(q.q), q.a]));
  /** Matches one pair (or picks a wrong answer on purpose). */
  const match = async (p, good) => {
    const ts = await p.$$eval(".vg .putile:not(.done)", ts => ts.map(t => ({ i: t.dataset.i, k: t.dataset.kind, x: t.textContent })));
    const q = ts.find(t => t.k === "q" && ans.has(t.x)), a = ts.find(t => t.k === "a" && (good ? t.x === ans.get(q.x) : t.x !== ans.get(q.x)));
    await p.click(`.vg .putile[data-i="${q.i}"]`); await p.click(`.vg .putile[data-i="${a.i}"]`);
  };
  for (let i = 0; i < 3; i++) await match(g, true);
  await f.waitForFunction(() => /Gus's streak shuffled/.test(document.querySelector("#puNews")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  ok(/Gus's streak shuffled your tiles/.test(await f.textContent("#puNews")), "Gus's three matches in a row shuffle Fran's tiles");
  ok((await layout(f)).split("|").sort().join("|") === fl.split("|").sort().join("|"), "the same tiles, in new places");
  await match(f, true); await match(f, false);
  ok(/−3 seconds/.test(await f.textContent("#puNews")), "a wrong pair costs Fran three seconds");
  await Promise.all([f, g].map(p => p.waitForSelector(".dlresult", { timeout: 100000 }))); // a 60 second board, plus Gus's bonus seconds
  await Promise.all([f, g].map(saved));
  ok(c6.from_score === 100 && c6.to_score === 300 && c6.finished && /You win!/.test(await g.textContent(".dlbig")), `both boards are saved, and three matches beat one (${c6.from_score} vs ${c6.to_score})`);

  // ---- writing a page through is celebrated, once, and counts on the board
  await f.keyboard.press("Escape"); await f.keyboard.press("Escape"); await f.waitForSelector("#friends", { state: "detached" });

  // ---- profiles: tapping a classmate shows their week up close, and their marker map only once they share it
  await hub(f, "board");
  await f.click('#friends .frbar:has-text("Gus") [data-profile]');
  await f.waitForSelector("#friends .frprof");
  ok(/Gus/.test(await f.textContent("#friends .frprof h3")) && (await f.$$("#friends .frpblocks i.on")).length === 2 && /Beat my score/.test(await f.textContent("#friends .frpacts")), "tapping Gus opens his profile: his 2 pages as blocks, and a way to challenge him");
  ok(/hasn't shared their map/.test(await f.textContent("#friends .frpmap")) && !(await f.$("#friends #frSky")), "his marker map stays hidden until he shares it");
  await g.keyboard.press("Escape"); await g.waitForSelector("#friends .frme");
  await g.click('#friends [data-tab="board"]');
  await g.click('#friends [data-profile="me"]');
  await g.waitForSelector("#friends .frsw [data-share]");
  ok(await g.getAttribute("#friends .frsw [data-share]", "aria-checked") === "false" && (await g.$$("#friends #frSky .star")).length >= 3, "on his own profile Gus sees his map, with sharing off");
  await g.click("#friends .frsw [data-share]");
  await g.waitForSelector('#friends .frsw [data-share][aria-checked="true"]', { timeout: 5000 }).catch(() => {});
  ok(classes.members.find(m => m.user_id === GUS && m.class_id === CLS).shares_map === true, "Gus turns on sharing his map with the class");
  await f.keyboard.press("Escape"); await f.keyboard.press("Escape"); await f.waitForSelector("#friends", { state: "detached" });
  await hub(f, "board");
  await f.click('#friends .frbar:has-text("Gus") [data-profile]');
  await f.waitForFunction(() => document.querySelectorAll("#friends #frSky .star").length === 3, null, { timeout: 8000 }).catch(() => {});
  ok((await f.$$("#friends #frSky .star")).length === 3 && !/unsure|getting it|mastered/.test(await f.textContent("#friends #frSky")), "now Fran sees his 3 latest markers as a map, without the mastery key");
  ok(!(await f.$('#friends #frSky .star:not([data-mastery="0"])')) && await f.$eval("#friends #frSky", el => el.classList.contains("plain")), "every star looks the same: how well he knows them isn't shared");
  await f.hover("#friends #frSky .star >> nth=0");
  ok(/Glucose/.test(await f.textContent("#friends #frSky .skytip")) && /Glycolysis/.test(await f.textContent("#friends #frSky .skytip")), "pointing at a star shows the marker and the note it's in");
  await f.click("#friends #frSky .star >> nth=0");
  ok(await f.isVisible("#friends .frprof"), "and clicking it doesn't open anything of his");
  await f.keyboard.press("Escape"); await f.keyboard.press("Escape"); await f.waitForSelector("#friends", { state: "detached" });
  await f.click(".hbtn[data-act='blank']"); await f.waitForSelector(".newpaper, #editor .ProseMirror");
  if (await f.$(".newpaper")) await f.click("[data-newpaper='blank']"); // a new note asks for its paper first
  await f.waitForSelector("#editor .ProseMirror");
  await f.click("#editor .ProseMirror");
  await f.keyboard.type("Mitochondria make ATP from glucose and oxygen in cellular respiration. ".repeat(3));
  await f.waitForTimeout(5500);
  ok(!(await f.$("#pagedone")), "a page part way written isn't finished yet");
  await f.keyboard.type("The Krebs cycle runs in the matrix and feeds electrons to the transport chain. ".repeat(3));
  await f.waitForSelector("#pagedone", { timeout: 8000 }).catch(() => {});
  ok(/Page complete!/.test(await f.textContent("#pagedone").catch(() => "")) && /\+10 pts/.test(await f.textContent("#pagedone").catch(() => "")), "past 400 characters, the page is celebrated: Page complete! +10 pts");
  await f.waitForSelector("#pagedone", { state: "detached", timeout: 10000 }).catch(() => {});
  await f.keyboard.type(" More notes.");
  await f.waitForTimeout(2500);
  ok(!(await f.$("#pagedone")), "only once per page");

  // ---- Pro note review: the page Fran just wrote, reviewed on the device (no AI here)
  // with Pro on, Pro opens from the header's Review menu (the ✦ Pro button is only there without Pro)
  await f.click("#rvBtn"); await f.click('.rvtile[data-rv="review"]'); await f.waitForSelector("#proBody .nrnote");
  await f.click("#proBody .nrnote >> nth=0");
  await f.waitForSelector("#proBody .nrscore", { timeout: 8000 }).catch(() => {});
  ok(/Reviewed on this device/.test(await f.textContent("#proBody .nrverdict").catch(() => "")) && (await f.$$("#proBody .nrcov li")).length >= 1, "a note review scores the page and maps what's marked in it");
  ok((await f.$$("#proBody .nrcov li.blind")).length >= 1 && /Nothing is marked/.test(await f.textContent("#proBody .nrfix")), "a long stretch with no markers is called out as a blind spot to fix");
  await f.click("#proBody [data-reveal] >> nth=0");
  await f.click('#proBody [data-got][data-v="1"] >> nth=0');
  ok(/1 of 1 right/.test(await f.textContent("#proBody .nrtally").catch(() => "")), "check-yourself cards flip, and count what you got");
  await f.click("#nrBack");
  ok(!!(await f.$("#proBody .nrnote >> nth=0 >> .nrlast")), "the review is kept, with its score on the note");

  // ---- a crew from an invite link: the goal changes in place; Fran's link and QR code; Gus opens it and joins; his
  //      week shows read-only; Fran removes him, after confirming
  await f.goto(BASE + "/"); await f.waitForSelector("#dial");
  await hub(f, "crew");
  await f.waitForSelector("#friends .frempty [data-invite]");
  ok(!(await f.$("#friends .frhead .frgoalset")) && !!(await f.$("#friends .frme .frgoalset")), "the weekly goal is set in your week, not the header");
  const goal0 = Number(await f.textContent("#friends .frgoalset b"));
  await f.evaluate(() => { document.querySelector("#friends .frtile").dataset.kept = "1"; });
  await f.click('#friends [data-goal="1"]');
  ok(Number(await f.textContent("#friends .frgoalset b")) === goal0 + 1 && await f.getAttribute("#friends .frtile", "data-kept") === "1" && (await f.textContent("#friends .frmeval small")).includes(String(goal0 + 1)), "+ raises the goal where it shows, without redrawing the screen");
  await f.click('#friends [data-goal="-1"]');
  await f.click("#friends .frempty [data-invite]");
  await f.waitForSelector("#friends [data-nameform] #frMyName");
  ok(!(await f.$("#friends #frLink")), "without a name yet, Fran is asked for hers (not her friend's) before the link is made");
  await f.fill("#friends #frMyName", "Fran"); await f.click("#friends [data-nameform] button");
  await f.waitForSelector("#friends #frLink");
  const link = await f.inputValue("#friends #frLink"), code = link.split("#crew=")[1];
  const crew = [...classes.classes.values()].find(c => c.kind === "crew" && c.owner === FRAN);
  ok(/#crew=[A-Z0-9]{7}$/.test(link) && !!crew && crew.code === code && crew.name === "Fran's crew", `Add a friend makes Fran's crew and shows its link (${link})`);
  ok(!!(await f.$("#friends .frqr svg.qr path")) && !!(await f.$("#friends [data-unview]")) && !(await f.$("#friends input:not(#frLink):not(#frJoin)")), "with a QR code and a way back, and no name or avatar to fill in");
  ok(await f.$$eval("#friends .frqr svg.qr, #friends [data-copy], #friends #frLink", els => els.length === 3 && els.every(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })), "the QR code, the link and Copy sit above the crew screen's sticky bar, nothing covering them");
  await f.keyboard.press("Escape");
  ok(await f.isVisible("#friends .frempty [data-invite]") && !(await f.$("#friends #frLink")), "Esc goes back to Crew");
  await g.goto(BASE + "/#crew=" + code);
  await g.waitForSelector("#friends [data-dojoin]", { timeout: 10000 }).catch(() => {});
  ok(/Join Fran's crew\?/.test(await g.textContent("#friends .frjoincard h3").catch(() => "")) && /1 person is in it/.test(await g.textContent("#friends .frjoincard").catch(() => "")), "Gus opens the link: Join Fran's crew?");
  await g.fill("#friends #frMyName", "Gus").catch(() => {});
  await g.click("#friends [data-dojoin]");
  await g.waitForSelector('#friends .frcard:has-text("Fran")', { timeout: 8000 }).catch(() => {});
  ok(classes.members.some(m => m.class_id === crew.id && m.user_id === GUS) && !!(await g.$('#friends .frcard:has-text("Fran")')), "he joins, and Fran is in his crew");
  ok(!(await g.$("#friends .frcard [data-log], #friends .frcard [data-k], #friends .frcard input")) && /Leave Fran's crew/.test(await g.getAttribute('#friends .frcard:has-text("Fran") [data-rm]', "aria-label").catch(() => "")), "a crew friend's numbers can't be edited; Gus can only leave her crew");
  ok((await g.$$eval("#friends [data-tab]", bs => bs.map(b => b.textContent))).every(t => !/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(t)), "the crew's tabs use line icons, not emoji");
  await f.keyboard.press("Escape"); await f.waitForSelector("#friends", { state: "detached" });
  await hub(f, "crew");
  await f.waitForSelector('#friends .frcard:has-text("Gus")', { timeout: 8000 }).catch(() => {});
  const gusCard = (await f.textContent('#friends .frcard:has-text("Gus")').catch(() => "")).replace(/\s+/g, " ");
  ok(/\d+\s*\/\s*\d+ pages this week/.test(gusCard) && /[3-9] markers/.test(gusCard), `Gus is in Fran's crew, with his week from his own notes (${gusCard.trim()})`);
  await f.click('#friends .frcard:has-text("Gus") [data-rm]');
  await f.waitForSelector(".frconfirm [role=alertdialog]");
  ok(/Remove Gus from your crew\?/.test(await f.textContent(".frconfirm h3")) && await f.evaluate(() => document.activeElement?.hasAttribute("data-rmno")), "removing Gus asks first, with Cancel focused");
  await f.keyboard.press("Escape");
  await f.waitForSelector(".frconfirm", { state: "detached" });
  ok(classes.members.some(m => m.class_id === crew.id && m.user_id === GUS) && !!(await f.$("#friends")), "Esc keeps him, and the crew screen stays open");
  const crewCodeBefore = [...classes.classes.values()].find(c => c.id === crew.id).code;
  await f.click('#friends .frcard:has-text("Gus") [data-rm]');
  await f.click(".frconfirm [data-rmyes]");
  await f.waitForSelector('#friends .frcard:has-text("Gus")', { state: "detached", timeout: 8000 }).catch(() => {});
  ok(!classes.members.some(m => m.class_id === crew.id && m.user_id === GUS) && !(await f.$('#friends .frcard:has-text("Gus")')), "confirming takes him out of the crew");
  const freshCode = [...classes.classes.values()].find(c => c.id === crew.id).code, kept = await f.evaluate(() => localStorage.getItem("lb-crew-code") || "");
  ok(freshCode !== crewCodeBefore && !kept.includes(crewCodeBefore), "and the link he joined with is retired, so he can't come straight back");

  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failed`); process.exit(1); }
  console.log("\nduels: all good");
})().catch(e => { console.error(e); process.exit(1); });
