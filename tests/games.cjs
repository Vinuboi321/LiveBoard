/* The Pro review games, solo, in a real browser against the preview build (http://localhost:4173):
     the games tab lists every game with its art; each game starts in one tap, takes answers by number key, and draws
     its board (Tower Siege's canvas actually has pixels on it; Fleet Hunt's cells hold their marks); a finished round
     shows its result; the daily challenge (the same game, version and questions all day, a run of days that grows on
     days in a row and ends on a missed day); unlocks by level (the next one and how far, Siege's hand and Flash Card,
     Blitz); best answer streaks and the "new best" moment; the other versions (Quick siege, Quick hunt, Calm practice);
     Summit (the ridge and the ice wall chosen at each camp with ← →, a rope on three in a row, never below a camp, the
     storm that catches a climber who stalls, the summit and its bonus, the ghost of your best climb, height scored at
     the end of 75 seconds; Thin air at level 6); the newer layers of every game, both as plain rules (rules.ts, run
     here directly: same answers, same moments, same game, so versus and the daily challenge are fair) and on screen
     (Siege's Deadline boss, Fleet's torpedo, Rush's freeze and heart back, Pair Up's chain and lightning round);
     reduced motion; Pair Up (match a question to its answer, a wrong pair costs 3 seconds, three
     in a row gives 3 back, arrow keys and Enter, a cleared board deals a new one; Big board at level 7);
     and the game screens have no WCAG A/AA problems in roles, names and structure (axe), at phone and
   desktop sizes, light and dark. Colour contrast on these screens is checked in tests/a11y.cjs, with the look.
   Part of `npm test`. */
const { chromium } = require("./helpers/all.cjs");
const lineTop = require("./helpers/top.cjs");
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

const open = async (b, { w = 1280, h = 800, scheme = "light", reduced = false, init = {}, at = null } = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await ctx.addInitScript(([day, init]) => {
    if (sessionStorage.getItem("lb-test-init")) return;
    sessionStorage.setItem("lb-test-init", "1");
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day);
    localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: false }));
    for (const [k, v] of Object.entries(init)) localStorage.setItem(k, v);
  }, [day, init]);
  const p = lineTop(await ctx.newPage());
  if (at) { await p.clock.install({ time: at }); await p.clock.resume(); }
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  return p;
};
// with Pro on, the games are in the header's Review menu (the ✦ Pro button is only there without Pro)
const games = async p => { await p.click("#rvBtn"); await p.click('.rvtile[data-rv="games"]'); await p.waitForSelector(".pgcards"); };
const back = async p => { await p.keyboard.press("Escape"); await p.waitForSelector(".pgcards"); };
const axeRun = async (p, label) => {
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ content: axe });
  const r = await p.evaluate(async () => (await axe.run(document.querySelector("#pro"), { runOnly: ["wcag2a", "wcag2aa"], rules: { "color-contrast": { enabled: false } } })).violations.map(v => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(" ")}`));
  ok(!r.length, `${label}: no WCAG A/AA problems in roles, names and structure${r.length ? "\n      " + r.join("\n      ") : ""}`);
};
/* What we've seen the right answer to be, by question, so a test can answer right on purpose: an unknown question is
   answered with the first option, and the answer shown afterwards is remembered. */
const known = new Map([ // the sample deck (src/pro/deck.ts), which tops up a new player's questions
  ["What does a cell's mitochondrion mainly do?", "Releases energy as ATP"],
  ["Why do we see seasons on Earth?", "Earth's axis is tilted"],
  ["What is the derivative of x\u00b2?", "2x"],
  ["What does photosynthesis turn light into?", "Chemical energy in sugar"],
  ["Which force keeps planets in orbit?", "Gravity"],
  ["What is a thesis statement?", "The main claim an essay argues"],
  ["What happens to supply when price rises (all else equal)?", "Quantity supplied rises"],
  ["What does DNA stand for?", "Deoxyribonucleic acid"],
  ["What is the active-recall study method?", "Testing yourself from memory"],
  ["Which is a renewable energy source?", "Wind"],
  ["What does the slope of a line measure?", "Rise over run"],
  ["Why does ice float on water?", "Ice is less dense than water"]
]);
const learn = async p => { for (const [q, a] of await p.$$eval(".gq", gs => gs.map(g => [g.querySelector(".gqq")?.textContent, g.querySelector(".gqc.right span")?.textContent]))) if (q && a) known.set(q, a); };
/** Answers the question panel: right when we know the answer (or by luck), or wrong on purpose. Returns true if right. */
const answer = async (p, want = true) => {
  await p.waitForSelector(".gqc:not(:disabled)", { timeout: 10000 });
  const q = await p.textContent(".gqq"), cs = await p.$$eval(".gqc span", s => s.map(x => x.textContent));
  const a = known.get(q);
  let i = a !== undefined ? (want ? cs.indexOf(a) : cs.findIndex(c => c !== a)) : 0;
  if (i < 0) i = 0;
  await p.keyboard.press(String(i + 1));
  await p.waitForSelector(".gqc.right"); await learn(p);
  return cs[i] === known.get(q);
};
/** Answers until `n` right in a row (learning answers on the way). */
const streak = async (p, n, between = async () => {}) => {
  let run = 0;
  for (let k = 0; k < 80 && run < n; k++) { run = (await answer(p, true)) ? run + 1 : 0; await between(); }
  return run >= n;
};
const stats = p => p.evaluate(() => JSON.parse(localStorage.getItem("lb-game-stats") || "{}"));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;


/* ---------- the rules of the newer layers, straight from src/pro/games/rules.ts (no page, no clock: deterministic) ---------- */
const rulesOf = () => {
  const src = require("esbuild").buildSync({ entryPoints: [require("path").join(__dirname, "../src/pro/games/rules.ts")], bundle: true, format: "cjs", platform: "node", write: false }).outputFiles[0].text;
  const m = { exports: {} }; new Function("module", "exports", src)(m, m.exports); return m.exports;
};
function pureRules() {
  const R = rulesOf();
  const play = (c, answers) => { let run = 0; const ev = []; for (const good of answers) { run = good ? run + 1 : 0; ev.push(...R.climbAnswer(c, good, run)); } return ev; };
  // routes
  let c = R.newClimb();
  ok(c.route === "ridge" && c.open && R.pickRoute(c, "ice") && c.route === "ice", "Summit rules: you start on the ridge and can switch to the ice wall at the start");
  play(c, [true]);
  ok(c.h === 2 && !c.open && !R.pickRoute(c, "ridge") && c.route === "ice", "a right answer on the ice wall climbs 2, and the route then holds");
  play(c, [true, false]);
  ok(c.h === 2 && !c.open, "a wrong one on the ice wall drops 2 (4 → 2)");
  c = R.newClimb(); R.pickRoute(c, "ice"); play(c, [true, true, false]);
  ok(c.h === 2, `ice wall: 2, 4, then a wrong answer drops to 2 (${c.h})`);
  c = R.newClimb(); play(c, [true, true, false]);
  ok(c.h === 1 && c.rope === false, "ridge: a step up for each right answer, a step down for a wrong one");
  // camps
  c = R.newClimb(); play(c, Array(10).fill(true));
  ok(c.h === 10 && R.campOf(c) === 10 && c.open, "ten steps up is a camp, and the route opens again");
  c.rope = false; play(c, [false]);
  ok(c.h === 10, "a wrong answer can't take you below a camp");
  c = R.newClimb(); R.pickRoute(c, "ice"); play(c, Array(5).fill(true));
  ok(c.h === 10 && c.open, "climbing past a camp on the ice wall also opens the route");
  // rope and clear skies
  c = R.newClimb(); const ev = play(c, [true, true, true]);
  ok(c.rope && ev.some(e => e.k === "rope"), "three in a row clips on a rope");
  const caught = play(c, [false]);
  ok(c.h === 3 && !c.rope && caught[0].k === "caught", "the rope catches the next fall and is used up");
  c = R.newClimb(); const ev6 = play(c, Array(6).fill(true));
  ok(c.rope && ev6.some(e => e.k === "clear") && c.calm === R.STORM.calm, "six in a row with a rope on clears the sky");
  const s0 = c.storm; R.climbWeather(c, 20, 5);
  ok(c.storm === s0 && c.calm === R.STORM.calm - 5, "while the sky is clear the storm holds still");
  // the storm: stall and it catches you; at a camp it can't; a steady climber outruns it
  c = R.newClimb(); play(c, [true, true]);
  let t = 0, when = -1;
  for (; t < 75 && when < 0; t += 0.25) for (const e of R.climbWeather(c, t, 0.25)) if (e.k === "down" && e.why === "storm") when = t;
  ok(when > R.STORM.delay && c.h === 1 && R.stormGap(c) === R.STORM.back, `stalling 2 up, the storm catches you (at ${when} s), pushes you a step down and drops back ${R.STORM.back}`);
  c = R.newClimb(); play(c, Array(10).fill(true));
  for (t = 0; t < 75; t += 0.25) R.climbWeather(c, t, 0.25);
  ok(c.h === 10, "at a camp the storm never reaches you");
  c = R.newClimb(); let caughtSteady = 0;
  for (t = 0; t < 75; t += 0.25) { if (Math.abs(t % 3.5) < 1e-9) play(c, [true]); caughtSteady += R.climbWeather(c, t, 0.25).length; }
  ok(caughtSteady === 0 && c.h >= 20, `a right answer every 3.5 seconds stays ahead of it (${c.h} up)`);
  c = R.newClimb(); c.rope = true; play(c, [true]); // 1 up, rope on
  let roped = null;
  for (t = 0; t < 75 && !roped; t += 0.25) roped = R.climbWeather(c, t, 0.25)[0] || null;
  ok(roped?.k === "caught" && roped.why === "storm" && c.h === 1 && !c.rope, "a rope catches the storm too");
  // the peak
  c = R.newClimb(); R.pickRoute(c, "ice");
  const up = []; for (let k = 0; k < 20 && !c.summited; k++) { up.push(...R.climbAnswer(c, true, 1)); if (c.open) R.pickRoute(c, "ice"); }
  ok(c.summited && c.h === 30 && up.some(e => e.k === "peak") && R.climbAnswer(c, false, 0).length === 0, "the ice wall all the way: the summit at 30, and then the climb is done");
  ok(R.climbScore(c, 100, 40.6, true) === 3000 + R.SUMMIT.peakBonus + 40 * R.SUMMIT.perSec && R.climbScore(c, 100, 40, false) === 3000, "the summit bonus counts the seconds left (solo); against a classmate it's 100 a step");
  // thin air
  c = R.newClimb(true); play(c, [true, true, true]); c.rope = false; play(c, [false]);
  ok(c.every === 20 && c.peak === 40 && c.h === 1, "Thin air: camps every 20, the summit at 40, and a wrong answer on the ridge drops two");
  // rocks
  c = R.newClimb(false, false); play(c, [true, true]);
  ok(R.climbRock(c).k === "down" && c.h === 1 && c.storm === null && R.climbWeather(c, 30, 30).length === 0, "against a classmate: no storm, and a rock knocks a step off");
  // the ghost
  ok(R.ghostAt([0, 1, 1, 3], 2.7) === 1 && R.ghostAt([0, 1, 1, 3], 99) === 3 && R.ghostAt([], 5) === 0, "the ghost reads your best climb second by second");
  // versus fairness: the same answers at the same moments give the same climb, every time
  const run = () => { const x = R.newClimb(false, false), log = []; const ans = [true, true, false, true, true, true, true, false, true]; let k = 0, streak = 0;
    for (let tt = 0; tt < 75; tt += 0.25) { if (Math.abs(tt % 2) < 1e-9 && k < ans.length) { streak = ans[k] ? streak + 1 : 0; if (tt === 8) R.pickRoute(x, "ice"); log.push(JSON.stringify(R.climbAnswer(x, ans[k++], streak))); } if (tt === 12) R.climbRock(x); log.push(JSON.stringify(R.climbWeather(x, tt, 0.25))); }
    return JSON.stringify(x) + log.join(""); };
  ok(run() === run(), "two climbers with the same answers at the same moments climb exactly alike (nothing random)");
  const solo = () => { const x = R.newClimb(); let streak = 0; for (let tt = 0; tt < 75; tt += 0.25) { if (Math.abs(tt % 4) < 1e-9) { streak = tt % 12 ? streak + 1 : 0; R.climbAnswer(x, tt % 12 !== 0, streak); } R.climbWeather(x, tt, 0.25); } return JSON.stringify(x); };
  ok(solo() === solo(), "the storm is the same for everyone at the same moment (a daily challenge plays the same all day)");

  // Tower Siege's Deadline
  ok(Math.abs(746 / R.bossSpeed(746, 30) - 24) < 1e-9 && R.BOSS.hp / R.BOSS.hit < 6 && R.BOSS.hp / R.BOSS.hit > 5, "the Deadline reaches your tower with a fifth of the last stretch to spare, and six right answers knock it down");
  // Fleet Hunt's torpedo
  const N = 7, ship = Array(49).fill(-1), shot = Array(49).fill(0);
  ship[7 + 4] = 0; ship[7 + 5] = 0; shot[7 + 2] = 1;
  ok(JSON.stringify(R.torpedoPath(ship, shot, 7 + 1, N)) === JSON.stringify([8, 10, 11]), "a torpedo runs along its row, past squares already shot, and stops at the first ship");
  ok(JSON.stringify(R.torpedoPath(ship, shot, 14 + 3, N)) === JSON.stringify([17, 18, 19, 20]), "with no ship in its way it runs to the edge, and never into the next row");
  // Marker Rush's freezes and hearts
  ok(R.rushReward(5, true, 3).freeze && !R.rushReward(4, true, 3).freeze && R.rushReward(10, true, 2).heart && !R.rushReward(10, true, 3).heart && !R.rushReward(10, false, 0).heart, "Marker Rush: a freeze at five in a row, a heart back at ten (only with one to win back, and only with hearts)");
  // Pair Up's chain and lightning round
  ok([1, 2, 3, 4, 5, 9].map(n => R.pairPoints(100, n, false, true)).join() === "100,150,200,250,300,300" && R.pairPoints(100, 3, true, true) === 400, "Pair Up: a chain of matches is worth ×1.5, ×2… up to ×3, and double in the lightning round");
  ok(R.pairPoints(100, 5, false, false) === 100 && R.pairPoints(100, 5, true, false) === 200, "against a classmate every pair counts the same, and the lightning round is the same for both");
}

(async () => {
  const b = await chromium.launch();
  pureRules();

  /* ---------- the games tab, and each game starts in one tap ---------- */
  {
    const p = await open(b);
    await games(p);
    const cards = await p.$$eval(".pgcard[data-g]", cs => cs.map(c => ({ id: c.dataset.g, art: c.querySelector(".pgart")?.innerHTML.length || 0 })));
    ok(cards.length >= 5 && cards.every(c => c.art > 10), `the games tab shows every game with its art (${cards.map(c => c.id).join(", ")})`);

    // Tower Siege: the canvas is drawn (lane, towers), and a number key answers
    await p.click("[data-play=siege]"); await p.waitForSelector("#tsCv"); await p.waitForTimeout(600);
    const painted = await p.$eval("#tsCv", cv => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n / (d.length / 4); });
    ok(painted > 0.15, `Tower Siege draws its lane and towers on the canvas (${Math.round(painted * 100)}% painted)`);
    await p.waitForSelector(".gqc:not(:disabled)"); await p.keyboard.press("1"); await p.waitForTimeout(200);
    ok(await p.$(".gqc.right"), "Tower Siege: key 1 answers the question");
    await axeRun(p, "Tower Siege");
    await back(p);

    // Fleet Hunt: answer until a shot is armed, fire, and the cell shows its mark
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    ok(await p.$eval("#fhT", g => g.getAttribute("role") === "group"), "Fleet Hunt: the rival grid is a labelled group of buttons");
    let armed = false;
    for (let i = 0; i < 20 && !armed; i++) {
      await p.waitForSelector(".gqc:not(:disabled)", { timeout: 8000 });
      // we can't see the answer from outside, so pick each option in turn until one is right
      await p.keyboard.press(String((i % 4) + 1));
      await p.waitForTimeout(150);
      armed = !!(await p.$("#fhT.armed"));
      if (!armed) await p.waitForTimeout(2600);
    }
    ok(armed, "Fleet Hunt: a right answer arms a shot");
    if (armed) {
      await p.click("#fhT .fhc:not(:disabled)"); await p.waitForTimeout(150);
      ok(await p.$eval("#fhT", g => !!g.querySelector(".fhc.miss i, .fhc.hit, .fhc.sunk")), "Fleet Hunt: the shot shows in the rival grid");
    }
    await axeRun(p, "Fleet Hunt");
    await back(p);

    // Marker Rush: answers fall, keys move the highlighter, Space drops
    await p.click("[data-play=rush]"); await p.waitForSelector("#mrField");
    ok(await p.$eval("#mrCatch", c => c.textContent.trim().length > 0), "Marker Rush: the highlighter is drawn");
    await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft");
    ok(await p.$eval("#mrField", f => f.style.getPropertyValue("--lane") === "0"), "Marker Rush: ← moves to the first lane");
    await p.keyboard.press(" "); await p.waitForTimeout(150);
    ok(await p.$(".mrblock.right"), "Marker Rush: Space drops the answers and shows the right one");
    await axeRun(p, "Marker Rush");
    await p.close();
  }

  /* ---------- a whole round, to the result ---------- */
  {
    const p = await open(b);
    await games(p);
    await p.click("[data-play=rush]"); await p.waitForSelector("#mrField");
    for (let i = 0; i < 40 && !(await p.$(".gmend")); i++) { await p.keyboard.press(" "); await p.waitForTimeout(1700); }
    ok(await p.$(".gmend"), "Marker Rush: a round ends with its result");
    ok(await p.$eval(".gmscore", s => /\d/.test(s.textContent)), "the result shows a score");
    await axeRun(p, "the result screen");
    await p.close();
  }


  /* ---------- the daily challenge and its run of days ---------- */
  {
    // 17 Dec 2026 is a Quick hunt day (the rotation goes Fleet, Siege, Rush, Summit, Pair Up, one a day)
    const AT = new Date(2026, 11, 17, 10, 0, 0);
    const yesterday = ymd(new Date(2026, 11, 16)), twoAgo = ymd(new Date(2026, 11, 15));
    const p = await open(b, { at: AT, init: { "lb-game-stats": JSON.stringify({ xp: 0, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 }, daily: { last: yesterday, run: 3, best: 3, score: 900 } }) } });
    await games(p);
    const tile = (await p.textContent(".pgdaily")).replace(/\s+/g, " ");
    ok(/Today's challenge/.test(tile) && /Quick hunt/.test(tile) && /60 seconds/.test(tile), `the daily challenge sits at the top of the games tab (${tile.trim().slice(0, 90)})`);
    ok(/3\s*days running/.test(tile) && /make it 4 days in a row/.test(tile), "it shows the run of days, and what playing today makes it");
    await p.click("#pgDaily"); await p.waitForSelector("#fhT .fhc");
    const first = await p.textContent(".gqq");
    ok(/Today's challenge/.test(await p.textContent(".gmhead")) && await p.$(".fh[data-mode=quick] #fhClock"), "one tap starts today's round: Quick hunt, against the clock");
    await p.keyboard.press("Escape"); await p.waitForSelector(".pgcards");
    await p.click("#pgDaily"); await p.waitForSelector("#fhT .fhc");
    ok(await p.textContent(".gqq") === first, "played again the same day, it deals the same questions in the same order");
    await answer(p); await p.waitForTimeout(300);
    await p.clock.fastForward("01:05"); // the minute runs out
    await p.waitForSelector(".gmend", { timeout: 15000 });
    const end = (await p.textContent(".gmend")).replace(/\s+/g, " ");
    ok(/4 days running, your longest yet/.test(end), `finishing it makes the run 4 days, a new longest (${end.match(/[^.]*days running[^.]*/)?.[0] || end.slice(0, 80)})`);
    const st = await stats(p);
    ok(st.daily.last === "2026-12-17" && st.daily.run === 4 && st.daily.best === 4 && st.games["fleet:daily"]?.plays === 1, "the run and the day's round are kept in the games stats");
    await p.click("#gmOther"); await p.waitForSelector(".pgdaily");
    ok(await p.$eval(".pgdaily", t => t.dataset.done === "true" && /Done today/.test(t.textContent) && /Play again/.test(t.textContent)), "the tile then says it's done for today");
    await p.close();

    // a missed day ends the run: nothing is said about it, the count is just back to zero
    const q = await open(b, { at: AT, init: { "lb-game-stats": JSON.stringify({ xp: 0, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 }, daily: { last: twoAgo, run: 6, best: 6, score: 900 } }) } });
    await games(q);
    ok(/0\s*days running/.test(await q.textContent(".pgdaily")) && /build a run/.test(await q.textContent(".pgdaily")), "after a missed day, the run starts again from nothing");
    await q.close();

    // the next day, a different game
    const r = await open(b, { at: new Date(2026, 11, 18, 9) });
    await games(r);
    ok(/Quick siege/.test(await r.textContent(".pgdaily")) && /90 seconds/.test(await r.textContent(".pgdaily")), "the next day's challenge is a different game (Quick siege)");
    await r.close();
    for (const [d, name, secs] of [[20, "Summit", 75], [21, "Pair Up", 60]]) {
      const x = await open(b, { at: new Date(2026, 11, d, 9) });
      await games(x);
      ok(new RegExp(name).test(await x.textContent(".pgdaily")) && new RegExp(`${secs} seconds`).test(await x.textContent(".pgdaily")), `the new games take their turn as the daily challenge (${name}, ${secs} s)`);
      await x.close();
    }
  }

  /* ---------- unlocks by level ---------- */
  {
    const p = await open(b);
    await games(p);
    const nx = (await p.textContent(".pgnext")).replace(/\s+/g, " ");
    ok(/Level 2 unlocks Flash Card/.test(nx) && /200 XP to go/.test(nx), `a new player sees the next unlock and how far it is (${nx.trim()})`);
    ok(!(await p.$(".pghand")) && await p.$eval("[data-mode=blitz]", b => b.disabled && /level 4/.test(b.textContent)), "with nothing unlocked, there's no hand to pick and Blitz says the level it opens at");
    await p.close();

    // level 2 (200 XP): Flash Card can go in the Siege hand; a right answer casts it
    const q = await open(b, { init: { "lb-game-stats": JSON.stringify({ xp: 350, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(q);
    ok(/Level 3 unlocks Sonar/.test(await q.textContent(".pgnext")) && /150 XP to go/.test(await q.textContent(".pgnext")), "at level 2 the next unlock is Sonar, 150 XP away");
    await q.click(".pghand summary"); await q.click("[data-card=flash]");
    ok(await q.$eval("[data-card=flash]", b => b.getAttribute("aria-pressed") === "true") && await q.$eval("[data-card=knight]", b => b.getAttribute("aria-pressed") === "false"), "picking Flash Card puts it in the hand in place of the oldest card");
    await q.click("[data-play=siege]"); await q.waitForSelector(".tscard[data-c=flash]");
    const keys = await q.$$eval(".tscard kbd", ks => ks.map(k => k.textContent).join(""));
    ok(keys === "QWER" && (await q.$$(".tscard")).length === 4, "the Siege deck is your four cards, on Q W E R");
    await q.keyboard.press("r"); // Flash Card is the fourth
    ok(await q.$eval(".tscard[data-c=flash]", b => b.classList.contains("armed") && b.getAttribute("aria-pressed") === "true"), "R readies the Flash Card");
    let cast = false;
    for (let k = 0; k < 30 && !cast; k++) {
      const armed = await q.$eval(".tscard[data-c=flash]", b => b.classList.contains("armed"));
      if (!armed) { await q.waitForFunction(() => !document.querySelector(".tscard[data-c=flash]").disabled, null, { timeout: 15000 }); await q.keyboard.press("r"); }
      const good = await answer(q, true);
      if (good) cast = /Flash Card/.test(await q.textContent("#tsBanner")) && await q.$eval("#tsFoe", f => parseInt(f.textContent) < 100);
      await q.waitForTimeout(700);
    }
    ok(cast, "a right answer casts it: it hits the rival's side of the lane");
    await q.close();

    // level 4: Blitz opens
    const r = await open(b, { init: { "lb-game-stats": JSON.stringify({ xp: 950, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(r);
    ok(await r.$eval("[data-mode=blitz]", b => !b.disabled), "at level 4, Blitz can be played");
    await r.click("[data-mode=blitz]"); await r.waitForSelector(".mr[data-mode=blitz] #mrClock");
    ok(!(await r.$("#mrHearts")) && /1:0\d|0:5\d/.test(await r.textContent("#mrClock")), "Blitz is a minute on the clock with no hearts");
    await r.close();
  }

  /* ---------- best streaks, the "new best" moment, and unlocking at the end of a round ---------- */
  {
    const p = await open(b, { init: { "lb-game-stats": JSON.stringify({ xp: 180, games: { siege: { plays: 1, wins: 0, best: 300, right: 2, asked: 4, recent: [300], streak: 1 } }, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(p);
    await p.click("[data-play=siege]"); await p.waitForSelector("#tsCv");
    await answer(p); await answer(p);
    await p.keyboard.press("Escape"); await p.waitForSelector(".pgcards");
    const st0 = await stats(p);
    ok((st0.games.siege?.plays || 0) === 1, "leaving a round part way records nothing");
    // a whole Calm practice round: no score or best, but the answers and the streak count
    await p.click("[data-mode=practice]"); await p.waitForSelector(".mr[data-mode=practice]");
    ok(!(await p.$("#mrHearts")) && /Calm practice/.test(await p.textContent(".mrhud")), "Calm practice has no hearts");
    let run = 0;
    for (let k = 0; k < 40 && run < 3; k++) {
      await p.waitForFunction(() => { const b = document.querySelector("#mrB0"); return b && !/right|wrong|gone/.test(b.className); }, null, { timeout: 15000 });
      const q = await p.textContent("#mrQ"), cs = await p.$$eval(".mrblock", bs => bs.map(x => x.textContent));
      const a = known.get(q), lane = a !== undefined ? Math.max(0, cs.indexOf(a)) : 0;
      await p.keyboard.press(String(lane + 1)); await p.keyboard.press(" ");
      await p.waitForSelector(".mrblock.right");
      const right = await p.$eval(".mrblock.right", x => x.textContent); known.set(q, right);
      run = cs[lane] === right ? run + 1 : 0;
    }
    await p.keyboard.press("f");
    await p.waitForSelector(".gmend");
    const end = (await p.textContent(".gmend")).replace(/\s+/g, " ");
    ok(/Practice/.test(end) && /right of \d+/.test(end) && !/points/.test(end), "a practice round ends with how many were right, not points");
    ok(/Unlocked: Flash Card/.test(end), `crossing into level 2 says what it unlocked (${end.match(/Unlocked[^.]*/)?.[0] || "nothing"})`);
    const st = await stats(p);
    ok(st.games["rush:practice"]?.plays === 1 && st.games["rush:practice"].best === 0 && st.games["rush:practice"].streak >= 3, "practice is kept apart, with no best score, and its answer streak counts");
    await p.close();

    // a best streak beaten in a real round shows as a new best
    const q = await open(b, { init: { "lb-game-stats": JSON.stringify({ xp: 0, games: { rush: { plays: 2, wins: 0, best: 99999, right: 2, asked: 6, recent: [100, 200], streak: 1 } }, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(q);
    await q.click("[data-play=rush]"); await q.waitForSelector(".mr[data-mode=hearts]");
    for (let k = 0; k < 60 && !(await q.$(".gmend")); k++) {
      const live = await q.waitForFunction(() => document.querySelector(".gmend") || (() => { const b = document.querySelector("#mrB0"); return b && !/right|wrong|gone/.test(b.className); })(), null, { timeout: 15000 }).catch(() => null);
      if (!live || await q.$(".gmend")) break;
      const qq = await q.textContent("#mrQ"), cs = await q.$$eval(".mrblock", bs => bs.map(x => x.textContent));
      const a = known.get(qq), run3 = (await q.evaluate(() => window.__run || 0));
      // right until three in a row, then wrong on purpose to finish
      const lane = a !== undefined ? (run3 < 3 ? Math.max(0, cs.indexOf(a)) : cs.findIndex(c => c !== a)) : 0;
      await q.keyboard.press(String(lane + 1)); await q.keyboard.press(" ");
      await q.waitForSelector(".mrblock.right");
      const right = await q.$eval(".mrblock.right", x => x.textContent); known.set(qq, right);
      await q.evaluate(good => { window.__run = good ? (window.__run || 0) + 1 : (window.__run >= 3 ? window.__run : 0); }, cs[lane] === right);
    }
    await q.waitForSelector(".gmend", { timeout: 20000 });
    const e2 = (await q.textContent(".gmend")).replace(/\s+/g, " ");
    ok(/New best streak: [3-9] right in a row/.test(e2) && await q.$(".gmbest"), `beating your best answer streak says so (${e2.match(/New best streak[^A-Z]*/)?.[0] || "no"})`);
    await q.click("#gmOther"); await q.waitForSelector(".pgcards");
    ok(/best streak/.test(await q.textContent(".pgcard[data-g=rush] .pgstats")), "and the game's card shows the best streak");
    await q.close();
  }

  /* ---------- the other versions ---------- */
  {
    const p = await open(b, { init: { "lb-game-stats": JSON.stringify({ xp: 600, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(p);
    await p.click("[data-mode=quick][data-g=siege]"); await p.waitForSelector(".ts[data-mode=quick]");
    ok(/1:(30|29|28)/.test(await p.textContent("#tsClock")) && /Quick siege/.test(await p.textContent(".gmhead")), "Quick siege is 90 seconds");
    await back(p);
    // Fleet Hunt with Sonar (level 3): three in a row offers a scan; arrows aim, Enter fires
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    let offered = false;
    for (let k = 0; k < 40 && !offered; k++) {
      const good = await answer(p, true);
      if (!good) { await p.waitForTimeout(2600); continue; }
      await p.waitForSelector("#fhT.armed");
      offered = await p.$eval("#fhSonar", b => !b.hidden);
      if (offered) break;
      // aim with the keyboard and fire with Enter
      await p.keyboard.press("ArrowRight"); await p.keyboard.press("Enter");
      await p.waitForFunction(() => !document.querySelector("#fhT.armed"), null, { timeout: 5000 });
      await p.waitForTimeout(3000);
    }
    ok(offered, "in Fleet Hunt, three in a row offers a sonar scan");
    if (offered) {
      await p.keyboard.press("s");
      ok(await p.$eval("#fhT", g => g.classList.contains("sonar")) && await p.$eval("#fhSonar", b => b.getAttribute("aria-pressed") === "true"), "S switches the double shot to a scan");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(200);
      ok(/Sonar:/.test(await p.textContent("#fhStatus")) && await p.$("#fhT.armed") && !(await p.$("#fhT.sonar")), "the scan reports what it found and leaves one shot to fire");
      const spots = await p.$$eval("#fhT .fhc.spot", cs => cs.map(c => c.getAttribute("aria-label")));
      ok(spots.every(l => /spotted/.test(l)), `spotted squares are marked and named (${spots.length})`);
    }
    await p.close();
  }


  /* ---------- Summit ---------- */
  // The clock is paused here and moved on by hand, so the storm only moves when the test says so: each answer is
  // checked straight after the key press, then the clock runs on to the next question.
  // (with the clock paused, waiting on a selector stalls: Playwright polls on animation frames, which are paused too,
  // so this reads the page directly and moves the clock on in small steps until the next question is up)
  const sAnswer = async (p, want = true) => {
    for (let k = 0; k < 40 && !(await p.$(".gqc:not(:disabled)")); k++) await p.clock.runFor(100);
    const q = await p.textContent(".gqq"), cs = await p.$$eval(".gqc span", s => s.map(x => x.textContent));
    const a = known.get(q);
    let i = a !== undefined ? (want ? cs.indexOf(a) : cs.findIndex(c => c !== a)) : 0;
    if (i < 0) i = 0;
    await p.keyboard.press(String(i + 1));
    await learn(p);
    const good = cs[i] === known.get(q);
    await p.clock.runFor(good ? 700 : 1600);
    return good;
  };
  /** Stops the page's clock where it is (it then moves only by runFor). */
  const hold = async p => p.clock.pauseAt(await p.evaluate(() => Date.now() + 20));
  const sh = async p => +(await p.textContent("#suHeight"));
  const startSummit = async (p, mode) => { await games(p); await p.click(mode ? `[data-mode=${mode}][data-g=summit]` : "[data-play=summit]"); await p.waitForSelector(".su .gqc:not(:disabled)"); await hold(p); };
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10) });
    await games(p);
    ok(await p.$(".pgcard[data-g=summit] .pgart .sucard") && await p.$eval("[data-mode=thin]", b => b.disabled && /level 6/.test(b.textContent)), "Summit has a card on the games tab; Thin air opens at level 6");
    await p.click("[data-play=summit]"); await p.waitForSelector(".su .gqc:not(:disabled)");
    await hold(p);
    ok(/1:1[45]/.test(await p.textContent("#suClock")) && await sh(p) === 0 && /Summit at 30|Camp at 10/.test(await p.textContent("#suCheck")), "one tap starts a 75 second climb from the bottom");
    ok(await p.$eval(".suroute[data-r=ridge]", b => b.getAttribute("aria-pressed") === "true") && await p.$eval("#suRoutes", r => r.dataset.open === "true") && await p.$eval(".su", s => s.dataset.route === "ridge"), "the climb starts on the ridge, with the route open to change");
    // → picks the ice wall: a right answer climbs two
    await p.keyboard.press("ArrowRight");
    ok(await p.$eval(".suroute[data-r=ice]", b => b.getAttribute("aria-pressed") === "true") && await p.$eval(".su", s => s.dataset.route === "ice"), "→ picks the ice wall");
    for (let k = 0; k < 20 && await sh(p) === 0; k++) await sAnswer(p, true);
    ok(await sh(p) === 2 && (await p.$$("#suMtn .sustep.built")).length === 2, "on the ice wall a right answer climbs two steps");
    ok(await p.$eval("#suRoutes", r => r.dataset.open === "false") && await p.$eval(".suroute[data-r=ridge]", b => b.disabled), "once you've answered, the route holds until the next camp");
    await p.keyboard.press("ArrowLeft");
    ok(await p.$eval(".su", s => s.dataset.route === "ice"), "← can't change it part way up a pitch");
    await sAnswer(p, false);
    ok(await sh(p) === 0 && /2 steps crumbled/.test(await p.textContent("#suNews")) && await p.$eval("#suRoutes", r => r.dataset.open === "true"), "a wrong answer on the ice wall drops two, and back at camp you can pick again");
    // the ridge: a step at a time; three in a row clips on a rope that catches the next fall
    await p.keyboard.press("ArrowLeft");
    ok(await p.$eval(".su", s => s.dataset.route === "ridge"), "← goes back to the ridge");
    let roped = false;
    for (let k = 0; k < 30 && !roped; k++) { await sAnswer(p, true); roped = await p.$eval(".su", s => s.dataset.rope === "on"); }
    ok(roped && await p.isVisible("#suRope") && /rope/.test(await p.textContent("#suNews")), "three right in a row clips on a rope");
    const hr = await sh(p);
    await sAnswer(p, false);
    ok(await sh(p) === hr && /rope caught you/.test(await p.textContent("#suNews")) && await p.$eval(".su", s => s.dataset.rope === "off"), "the rope catches the next wrong answer, and is used up");
    await sAnswer(p, false);
    ok(await sh(p) === hr - 1 && /a step crumbled/.test(await p.textContent("#suNews")), "without a rope, a wrong answer on the ridge crumbles a step");
    for (let k = 0; k < 40 && await sh(p) < 10; k++) await sAnswer(p, true);
    ok(await sh(p) === 10 && /Camp 10/.test(await p.textContent("#suNews")) && await p.$("#suMtn .sustep.cp") && await p.$eval("#suRoutes", r => r.dataset.open === "true"), "ten steps up is a camp, and the route opens again");
    // at a camp the storm can't reach you
    if (await p.$eval(".su", s => s.dataset.rope === "on")) await sAnswer(p, false); // use up a rope first
    for (let k = 0; k < 6 && await sh(p) > 10; k++) await sAnswer(p, false);
    await sAnswer(p, false);
    ok(await sh(p) === 10 && /camp held/.test(await p.textContent("#suNews")), "a wrong answer can't take you below a camp");
    await p.clock.runFor(15000);
    ok(await sh(p) === 10 && await p.$eval(".su", s => s.dataset.storm === "shelter") && /Sheltered/.test(await p.textContent("#suSky")), "standing at a camp, you're sheltered from the storm");
    await p.clock.resume(); // axe waits on timers of its own
    await axeRun(p, "Summit");
    await p.clock.fastForward("01:20");
    await p.waitForSelector(".gmend", { timeout: 15000 });
    ok(/1,000/.test(await p.textContent(".gmscore")) && /10 steps/.test(await p.textContent(".gmend")), "when the time's up, the height is the score (100 a step)");
    const ghost = await p.evaluate(() => JSON.parse(localStorage.getItem("lb-summit-ghost") || "{}"));
    ok(ghost.full?.score === 1000 && ghost.full.series.length >= 70 && ghost.full.series[ghost.full.series.length - 1] === 10, `the climb is kept as your best, second by second (${ghost.full?.series.length} seconds)`);
    // play again: the ghost of that climb goes up beside you
    await p.click("#gmAgain"); await p.waitForSelector(".su .gqc:not(:disabled)");
    ok(await p.$("#suMtn .suclimber.ghost") && /Your best climb was \d+ up by now/.test(await p.getAttribute("#suMtn", "aria-label")), "playing again, the ghost of your best climb climbs beside you");
    await p.close();
  }
  // the storm: stall above a camp and it catches you
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10) });
    await startSummit(p);
    for (let k = 0; k < 20 && await sh(p) < 2; k++) await sAnswer(p, true);
    const h = await sh(p);
    ok(h >= 1 && h < 10, `a climber above the camp (${h} up)`);
    let near = false, hit = false;
    for (let k = 0; k < 60 && !hit; k++) { await p.clock.runFor(1000); near ||= await p.$eval(".su", s => s.dataset.storm === "near"); hit = await sh(p) < h || /storm caught you|rope held/.test(await p.textContent("#suNews")); }
    ok(near && hit && await sh(p) === h - 1 && /The storm caught you/.test(await p.textContent("#suNews")), "if you stop answering, the storm comes up from below (it says so as it nears) and pushes you a step down");
    ok(/Storm \d steps? below/.test(await p.textContent("#suSky")) && await p.$("#suMtn .sustorm"), "the storm's height shows on the mountain and in words");
    await p.close();
  }
  // the summit: the ice wall all the way up ends the climb early, with a bonus for the time left
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10) });
    await startSummit(p);
    for (let k = 0; k < 60 && !(await p.$(".su[data-phase=summit]")); k++) {
      if (await p.$eval("#suRoutes", r => r.dataset.open === "true")) await p.keyboard.press("ArrowRight");
      await sAnswer(p, true);
    }
    ok(await p.$(".su[data-phase=summit]") && await p.$("#suMtn .suflag") && /Summit!/.test(await p.textContent("#suNews")) && await sh(p) === 30, "thirty steps up is the summit: a flag, and the climb is done");
    await p.clock.runFor(2000);
    await p.waitForSelector(".gmend", { timeout: 15000 });
    const sc = +(await p.textContent(".gmscore")).replace(/[^\d]/g, "").slice(0, 5);
    ok(sc > 3500 && /reached the summit/.test(await p.textContent(".gmend")), `the score is the height plus a summit bonus for the seconds left (${sc})`);
    await p.close();
  }
  // Thin air (level 6): camps every 20, a deeper fall, 150 a step
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10), init: { "lb-game-stats": JSON.stringify({ xp: 2100, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await startSummit(p, "thin");
    ok(await p.$(".su[data-mode=thin]") && /Camp at 20/.test(await p.textContent("#suCheck")), "Thin air has its first camp at 20");
    for (let k = 0; k < 20 && await sh(p) < 3; k++) await sAnswer(p, true);
    const h = await sh(p);
    if (await p.$eval(".su", s => s.dataset.rope === "on")) await sAnswer(p, false);
    const h2 = await sh(p);
    await sAnswer(p, false);
    ok(h >= 3 && await sh(p) === Math.max(0, h2 - 2), "in Thin air a wrong answer on the ridge drops two");
    await p.close();
  }
  // reduced motion: the same climb, with nothing moving
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10), reduced: true });
    await startSummit(p);
    for (let k = 0; k < 20 && await sh(p) < 1; k++) await sAnswer(p, true);
    ok(await sh(p) >= 1 && await p.$eval(".su", s => !s.classList.contains("ev")) && await p.$$eval("#suMtn .sustep, #suMtn .suclimber", es => es.every(e => getComputedStyle(e).animationName === "none")), "with reduced motion, Summit's steps and climber don't animate, but the climb still shows");
    await p.close();
  }

  /* ---------- notices wait while the games are open ---------- */
  // On a phone the Live now card and a toast sat over the bottom answers, and on any screen it covered the Pro
  // screen's buttons. While the games (an open dialog) are up, the lesson notice waits, and comes back when
  // they close; a toast during a round shows at the top, clear of the question panel.
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    const p = await open(b, { w, h, at: new Date(2026, 11, 19, 10) });
    const notice = () => p.evaluate(() => { for (const [id, cls] of [["liveNotice", "livenotice"]]) if (!document.getElementById(id)) { const a = document.createElement("aside"); a.id = id; a.className = cls; a.innerHTML = `<div class="lntext"><small>Live now</small><b>A lesson</b></div><button class="btn primary">Join</button>`; document.body.appendChild(a); } });
    const shown = () => p.$$eval(".livenotice", ns => ns.map(n => getComputedStyle(n).display !== "none"));
    await games(p); await notice();
    ok((await shown()).every(x => !x), `${w} wide: on the games tab the lesson notice waits under it`);
    await p.click("[data-play=summit]"); await p.waitForSelector(".su .gqc:not(:disabled)"); await hold(p);
    ok((await shown()).every(x => !x), `${w} wide: once a round starts it waits, off the answers`);
    await p.evaluate(() => { const t = document.querySelector("#toast"); t.textContent = "Pro is on. Have fun!"; t.classList.add("on"); });
    await p.clock.runFor(400);
    const [tb, qb] = await p.evaluate(() => [document.querySelector("#toast").getBoundingClientRect().bottom, document.querySelector(".gq").getBoundingClientRect().top]);
    ok(tb <= qb, `${w} wide: a toast during a round shows above the question panel (toast ends at ${Math.round(tb)}, questions start at ${Math.round(qb)})`);
    await p.clock.resume(); await p.clock.fastForward("01:20"); await p.waitForSelector(".gmend", { timeout: 15000 });
    ok((await shown()).every(x => !x), `${w} wide: when the round ends it still waits, with the games open`);
    await p.click("#pro .proclose"); await p.waitForSelector("#pro", { state: "detached" });
    ok((await shown()).every(Boolean), `${w} wide: closing the games brings the notice back`);
    await p.close();
  }

  /* ---------- Pair Up ---------- */
  {
    const tileText = q => q.replace(/^Which word completes this\?\s*/i, "").replace(/^[“"](.*)[”"]$/s, "$1");
    const p = await open(b, { at: new Date(2026, 11, 19, 10), init: { "lb-game-stats": JSON.stringify({ xp: 2800, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } }) } });
    await games(p);
    ok(await p.$(".pgcard[data-g=pairup] .pgart .pucard") && await p.$eval("[data-mode=big]", b => !b.disabled), "Pair Up has a card on the games tab; at level 7 Big board is open");
    await p.click("[data-play=pairup]"); await p.waitForSelector(".pu .putile");
    const tiles = () => p.$$eval(".putile", ts => ts.map(t => ({ i: +t.dataset.i, k: t.dataset.kind, x: t.textContent, done: t.classList.contains("done") })));
    let ts = await tiles();
    ok(ts.length === 12 && ts.filter(t => t.k === "q").length === 6 && /1:00|0:59/.test(await p.textContent("#puClock")), "one tap deals 6 questions and their 6 answers, with a minute on the clock");
    ok(ts.every(t => !/^Which word completes this/.test(t.x)), "a fill-in-the-blank shows just its sentence on the tile");
    const answerOf = new Map([...known].map(([q, a]) => [tileText(q), a]));
    const findPair = (ts, good) => { const q = ts.find(t => t.k === "q" && !t.done && answerOf.has(t.x)); if (!q) return null; const a = ts.find(t => t.k === "a" && !t.done && (good ? t.x === answerOf.get(q.x) : t.x !== answerOf.get(q.x))); return a && [q, a]; };
    // keyboard: arrows move between tiles, Enter picks
    const [q1, a1] = findPair(ts, true);
    const at = async i => { const cur = await p.evaluate(() => +document.activeElement.dataset.i); const cols = await p.evaluate(() => +getComputedStyle(document.querySelector("#puGrid")).getPropertyValue("--cols")); let c = cur;
      while (Math.floor(c / cols) < Math.floor(i / cols)) { await p.keyboard.press("ArrowDown"); c = await p.evaluate(() => +document.activeElement.dataset.i); }
      while (Math.floor(c / cols) > Math.floor(i / cols)) { await p.keyboard.press("ArrowUp"); c = await p.evaluate(() => +document.activeElement.dataset.i); }
      while (c < i) { await p.keyboard.press("ArrowRight"); c = await p.evaluate(() => +document.activeElement.dataset.i); }
      while (c > i) { await p.keyboard.press("ArrowLeft"); c = await p.evaluate(() => +document.activeElement.dataset.i); }
      return c === i; };
    ok(await at(q1.i), "arrow keys move between the tiles");
    await p.keyboard.press("Enter");
    ok(await p.$eval(`.putile[data-i="${q1.i}"]`, t => t.classList.contains("sel") && t.getAttribute("aria-pressed") === "true"), "Enter picks a tile");
    await at(a1.i); await p.keyboard.press("Enter");
    ok(await p.$eval(`.putile[data-i="${q1.i}"]`, t => t.classList.contains("done")) && await p.textContent("#puScore") === "100", "picking its answer matches the pair: 100 points");
    // a wrong pair costs three seconds
    await p.waitForTimeout(400);
    const before = await p.textContent("#puClock");
    const [q2, a2] = findPair(await tiles(), false);
    await p.click(`.putile[data-i="${q2.i}"]`); await p.click(`.putile[data-i="${a2.i}"]`);
    ok(/−3 seconds/.test(await p.textContent("#puNews")) && await p.$(".putile.wrong"), "a wrong pair says so and costs 3 seconds");
    const secs = s => { const [m, x] = s.split(":").map(Number); return m * 60 + x; };
    await p.waitForTimeout(400);
    ok(secs(before) - secs(await p.textContent("#puClock")) >= 3, `the clock drops by 3 (${before} → ${await p.textContent("#puClock")})`);
    // three right in a row gives three back; clearing the board deals a new one
    for (let k = 0; k < 10; k++) {
      ts = await tiles();
      if (ts.every(t => t.done)) break;
      const pr = findPair(ts, true);
      if (!pr) { // a question we don't know yet: try its answers until one fits, and remember it
        const q = ts.find(t => t.k === "q" && !t.done);
        for (const a of ts.filter(t => t.k === "a" && !t.done)) { await p.click(`.putile[data-i="${q.i}"]`); await p.click(`.putile[data-i="${a.i}"]`); if (await p.$eval(`.putile[data-i="${q.i}"]`, t => t.classList.contains("done"))) { answerOf.set(q.x, a.x); break; } }
        continue;
      }
      await p.click(`.putile[data-i="${pr[0].i}"]`); await p.click(`.putile[data-i="${pr[1].i}"]`);
      if (/Three in a row/.test(await p.textContent("#puNews"))) ok(true, "three in a row gives 3 seconds back");
    }
    await p.waitForFunction(() => /Board cleared|A match|Three/.test(document.querySelector("#puNews").textContent));
    await p.waitForTimeout(700);
    ts = await tiles();
    ok(ts.length === 12 && ts.every(t => !t.done) && +(await p.textContent("#puScore")).replace(/,/g, "") >= 800, "a cleared board scores a bonus and deals a new one");
    await axeRun(p, "Pair Up");
    await p.clock.fastForward("01:30");
    await p.waitForSelector(".gmend", { timeout: 15000 });
    ok(/pairs matched/.test(await p.textContent(".gmend")) && /board/.test(await p.textContent(".gmend")), "when the time's up, the result counts pairs and boards");
    await p.click("#gmOther"); await p.waitForSelector(".pgcards");
    await p.click("[data-mode=big]"); await p.waitForSelector(".pu[data-mode=big] .putile");
    ok((await p.$$(".putile")).length === 16, "Big board deals 8 pairs");
    await p.close();
  }

  /* ---------- Tower Siege: the Deadline marches in the last stretch; right answers hit it ---------- */
  {
    const p = await open(b, { at: new Date(2026, 11, 19, 10) });
    await games(p);
    // the rival plays only Pencil Knights: with cards at random, a few Golems (they walk past your units) let your
    // Knights knock its tower down early, and a won round never gets to the last stretch
    await p.evaluate(() => { const random = Math.random; Math.random = () => 0.1; window.randomAgain = () => { Math.random = random; }; });
    await p.click("[data-mode=quick][data-g=siege]"); await p.waitForSelector(".ts[data-mode=quick] .gqc:not(:disabled)");
    await p.evaluate(() => window.randomAgain()); // the battle keeps the one it started with
    ok(await p.$eval(".ts", t => t.dataset.boss === "none") && await p.$eval("#tsBoss", x => x.hidden), "no Deadline before the last stretch");
    // keep the tower standing with a few cards while the clock runs to the last stretch
    for (let s = 0; s < 16 && !(await p.$(".ts[data-boss=on]")); s++) { await p.clock.runFor(4000); for (const k of ["q", "w"]) await p.keyboard.press(k); }
    ok(await p.$(".ts[data-boss=on]") && await p.isVisible("#tsBoss") && /Deadline/.test(await p.textContent("#tsBanner")), "the last stretch starts: the Deadline marches, with its health showing");
    const f0 = +(await p.$eval(".tsbossbar i", i => i.style.getPropertyValue("--f")));
    let hits = 0;
    for (let k = 0; k < 20 && !(await p.$(".ts[data-boss=down]")) && !(await p.$(".gmend")); k++) { if (await sAnswer(p, true)) hits++; }
    ok(f0 > 0.9 && hits >= 1 && await p.$(".ts[data-boss=down]") && /knocked down the Deadline/.test(await p.textContent("#tsBanner")), `right answers hit it until it falls (${hits} right)`);
    await p.close();
  }

  /* ---------- Fleet Hunt: five in a row fires a torpedo along a row ---------- */
  {
    const p = await open(b);
    await games(p);
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    let torpedo = false;
    for (let k = 0; k < 40 && !torpedo; k++) {
      await p.waitForFunction(() => document.querySelector(".gqc:not(:disabled)") || document.querySelector(".gmend"), null, { timeout: 15000 });
      if (await p.$(".gmend")) break;
      await answer(p, true);
      while (await p.$("#fhT.armed")) {
        if (await p.$("#fhT.torpedo")) { torpedo = true; break; }
        await p.click("#fhT .fhc:not(:disabled)");
      }
    }
    ok(torpedo && /torpedo/.test(await p.textContent("#fhStatus")), "five right in a row arms a torpedo, and says what it does");
    if (torpedo) {
      // fire it from the first open square of the top row with an open square
      const at = await p.$eval("#fhT", g => { const cs = [...g.querySelectorAll(".fhc")]; return +cs.find(c => !c.disabled).dataset.i; });
      await p.click(`#fhT .fhc[data-i="${at}"]`);
      const trail = await p.$$eval("#fhT .fhc.trail", cs => cs.map(c => +c.dataset.i));
      ok(trail.length >= 1 && trail[0] === at && trail.every(i => Math.floor(i / 7) === Math.floor(at / 7)) && /torpedo/i.test(await p.textContent("#fhStatus")), `the torpedo runs along the row from that square (${trail.join(", ")})`);
    }
    await p.close();
  }

  /* ---------- Marker Rush: a freeze at five in a row, a heart back at ten ---------- */
  {
    const p = await open(b);
    await games(p);
    await p.click("[data-play=rush]"); await p.waitForSelector(".mr[data-mode=hearts]");
    ok(await p.$eval("#mrFreeze", b => b.disabled && b.dataset.n === "0"), "Marker Rush starts with no freezes");
    const drop = async good => {
      await p.waitForFunction(() => { const b = document.querySelector("#mrB0"); return b && !/right|wrong|gone/.test(b.className); }, null, { timeout: 15000 });
      const q = await p.textContent("#mrQ"), cs = await p.$$eval(".mrblock", bs => bs.map(x => x.textContent));
      const a = known.get(q);
      const lane = a !== undefined ? (good ? Math.max(0, cs.indexOf(a)) : cs.findIndex(c => c !== a)) : 0;
      await p.keyboard.press(String(lane + 1)); await p.keyboard.press(" ");
      await p.waitForSelector(".mrblock.right");
      const right = await p.$eval(".mrblock.right", x => x.textContent); known.set(q, right);
      return cs[lane] === right;
    };
    let run = 0;
    for (let k = 0; k < 30 && run < 5; k++) run = (await drop(true)) ? run + 1 : 0;
    ok(run === 5 && await p.$eval("#mrFreeze", b => b.dataset.n === "1") && /freeze/.test(await p.textContent("#mrNews")), "five in a row earns a freeze");
    await p.waitForFunction(() => !document.querySelector("#mrFreeze").disabled, null, { timeout: 5000 }).catch(() => {});
    ok(await p.$eval("#mrFreeze", b => !b.disabled), "it can be used once the next answers start falling");
    await p.keyboard.press("z");
    const p0 = await p.$eval("#mrField", f => f.style.getPropertyValue("--p"));
    await p.waitForTimeout(1000);
    ok(await p.$("#mrField.frozen") && await p.$eval("#mrField", f => f.style.getPropertyValue("--p")) === p0 && await p.$eval("#mrFreeze", b => b.disabled && b.dataset.n === "0"), "Z uses it: the answers hang still");
    await p.waitForFunction(() => !document.querySelector("#mrField.frozen"), null, { timeout: 8000 });
    ok(true, "and after a few seconds they fall again");
    // lose a heart, then ten in a row wins it back
    await p.keyboard.press(" "); await p.waitForSelector(".mrblock.right");
    for (let k = 0; k < 5 && (await p.$$("#mrHearts i.on")).length === 3; k++) await drop(false);
    const lost = (await p.$$("#mrHearts i.on")).length;
    run = 0;
    for (let k = 0; k < 40 && run < 10 && !(await p.$(".gmend")); k++) run = (await drop(true)) ? run + 1 : 0;
    ok(lost === 2 && run === 10 && (await p.$$("#mrHearts i.on")).length === 3 && await p.$("#mrHearts i.back") && /heart back/.test(await p.textContent("#mrNews")), "ten in a row wins a heart back");
    await p.close();
  }

  /* ---------- Pair Up: the match chain and the lightning round ---------- */
  {
    const tileText = q => q.replace(/^Which word completes this\?\s*/i, "").replace(/^[“"](.*)[”"]$/s, "$1");
    const p = await open(b, { at: new Date(2026, 11, 19, 10) });
    await games(p);
    await p.click("[data-play=pairup]"); await p.waitForSelector(".pu .putile");
    const answerOf = new Map([...known].map(([q, a]) => [tileText(q), a]));
    const tiles = () => p.$$eval(".putile", ts => ts.map(t => ({ i: +t.dataset.i, k: t.dataset.kind, x: t.textContent, done: t.classList.contains("done") })));
    const pair = async good => { const ts = await tiles(); const q = ts.find(t => t.k === "q" && !t.done && answerOf.has(t.x)); const a = ts.find(t => t.k === "a" && !t.done && (good ? t.x === answerOf.get(q.x) : t.x !== answerOf.get(q.x))); await p.click(`.putile[data-i="${q.i}"]`); await p.click(`.putile[data-i="${a.i}"]`); };
    const score = async () => +(await p.textContent("#puScore")).replace(/,/g, "");
    ok(/Chain ×1/.test(await p.textContent("#puChain")), "Pair Up shows the match chain");
    await pair(true); await pair(true);
    ok(await score() === 250 && /×1\.5/.test(await p.textContent("#puChain")) && await p.$(".putile.got"), "a second match in a row is worth ×1.5 (100 + 150)");
    await pair(false);
    ok(/chain breaks/.test(await p.textContent("#puNews")) && await p.$eval("#puChain", c => c.dataset.x === "1"), "a wrong pair breaks the chain");
    await p.clock.fastForward("00:44");
    await p.waitForSelector(".pu[data-phase=lightning]", { timeout: 5000 });
    ok(/Lightning round/.test(await p.textContent("#puNews")), "the last 15 seconds are the lightning round");
    const s0 = await score(); await pair(true);
    ok(await score() - s0 === 200, `in the lightning round a match counts double (${await score() - s0})`);
    await p.close();
  }

  /* ---------- reduced motion ---------- */
  {
    const p = await open(b, { reduced: true });
    await games(p);
    await p.click("[data-play=siege]"); await p.waitForSelector("#tsCv"); await p.waitForTimeout(500);
    const painted = await p.$eval("#tsCv", cv => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n / (d.length / 4); });
    ok(painted > 0.15, "with reduced motion, Tower Siege still draws its lane and towers");
    await p.close();
  }

  /* ---------- phone and dark ---------- */
  for (const [w, h, scheme] of [[390, 844, "light"], [390, 844, "dark"], [1280, 800, "dark"]]) {
    const p = await open(b, { w, h, scheme });
    await games(p);
    await axeRun(p, `the games tab at ${w}×${h}, ${scheme}`);
    await p.click("[data-play=fleet]"); await p.waitForSelector("#fhT .fhc");
    const fits = await p.evaluate(() => document.querySelector("#pro .gm").scrollWidth <= document.querySelector("#pro .gm").clientWidth + 1);
    ok(fits, `Fleet Hunt fits across at ${w}×${h}`);
    await axeRun(p, `Fleet Hunt at ${w}×${h}, ${scheme}`);
    await p.close();
  }

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n  ${errs.join("\n  ")}` : "\ngames: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
