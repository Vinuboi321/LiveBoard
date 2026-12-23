/* The study sheets on small and turned screens, headless: Marker Rush's question and its answers are on screen
   together with a phone held sideways, a long search with no match stays inside the sheet, and the calendar's arrows
   are 44px to a finger; then every sheet at phone, iPad and laptop sizes, and a lesson notice arriving over each one and over a game. Part of `npm test`. */
const { chromium } = require("playwright");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const { open: openSeeded, tap, LONG, SHEETS } = require("./helpers/sheets.cjs");
const open = (b, w, h, o) => openSeeded(b, w, h, { errs, ...o });

/* Marker Rush asks one thing: read the question, move under the right answer. Both have to be on screen. */
async function rush(b, w, h) {
  const { ctx, p } = await open(b, w, h, { pro: true });
  await tap(p, "#rvBtn"); await tap(p, '.rvtile[data-rv="games"]'); await p.waitForSelector(".pgcards");
  await tap(p, '[data-play="rush"]'); await p.waitForSelector(".mrblock");
  const r = await p.evaluate(LONG => {
    const q = document.querySelector("#mrQ"); q.textContent = LONG;
    const s = document.querySelector("#proBody"), v = s.getBoundingClientRect(), box = e => e.getBoundingClientRect();
    const field = box(document.querySelector("#mrField")), qq = box(q), drop = box(document.querySelector("#mrDrop"));
    const inside = r => r.top >= v.top - 1 && r.bottom <= Math.min(v.bottom, innerHeight) + 1;
    return { q: inside(qq), field: inside(field), drop: inside(drop), h: Math.round(field.height), apart: Math.round(field.top - qq.bottom), wide: s.scrollWidth <= s.clientWidth };
  }, LONG);
  ok(r.q && r.field && r.drop, `Marker Rush at ${w}×${h}: the question, the falling answers and Drop are on screen together ${JSON.stringify(r)}`);
  ok(r.h >= 130 && r.wide, `and the answers have room to fall (${r.h}px)`);
  await ctx.close();
}
async function search(b, w, h) {
  const { ctx, p } = await open(b, w, h);
  await tap(p, "#searchBtn"); await p.waitForSelector("#qIn");
  await p.fill("#qIn", "PhotosynthesisABCDEF".repeat(6)); await p.waitForSelector(".qempty");
  ok(await p.$eval("#qRes", e => e.scrollWidth <= e.clientWidth) && await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".qempty")); return r.getBoundingClientRect().right <= document.querySelector(".searchbox").getBoundingClientRect().right; }),
    `a long search with no match stays inside the sheet (${w}px)`);
  await ctx.close();
}
async function calendar(b, w, h) {
  const { ctx, p } = await open(b, w, h);
  await tap(p, "#calBtn"); await p.waitForSelector(".calsheet");
  const small = await p.$$eval(".calsheet .calnav", bs => bs.map(b => b.getBoundingClientRect()).filter(r => r.width < 43.5 || r.height < 43.5).map(r => `${Math.round(r.width)}×${Math.round(r.height)}`));
  ok(!small.length, `the calendar's arrows and Today are 44px (${w}px)${small.length ? ": " + small.join(", ") : ""}`);
  await ctx.close();
}

/** A live lesson's notice arrives while `sel` is open. Where the two would meet, the sheet is what you see and tap. */
const noticeWaits = (p, sel) => p.evaluate(async sel => {
  const n = document.createElement("aside"); n.className = "livenotice"; n.innerHTML = `<span class="lnpulse"></span><div class="lntext"><small>Live now</small><b>Membranes</b><span>Your teacher started it</span></div><button class="btn primary">Join</button>`;
  document.body.appendChild(n); await new Promise(r => setTimeout(r, 60));
  const s = document.querySelector(sel).getBoundingClientRect(), r = n.getBoundingClientRect(), inTray = !!n.closest("#notices"); let over = false;
  for (const fx of [.05, .5, .95]) for (const fy of [.1, .5, .9]) { const x = r.left + r.width * fx, y = r.top + r.height * fy; if (r.width && x > s.left && x < s.right && y > s.top && y < s.bottom && n.contains(document.elementFromPoint(x, y))) over = true; }
  n.remove(); return inTray && !over;
}, sel);
const GAMES = { siege: ".tscard", fleet: ".fhc", rush: ".mrblock", summit: ".suclimber", pairup: ".putile" };
async function gameNotices(b, w, h) {
  const { ctx, p } = await open(b, w, h, { pro: true }), bad = [];
  await tap(p, "#rvBtn"); await tap(p, '.rvtile[data-rv="games"]'); await p.waitForSelector(".pgcards");
  for (const [id, sel] of Object.entries(GAMES)) { await tap(p, `[data-play="${id}"]`); await p.waitForSelector(sel); if (!await noticeWaits(p, "#pro")) bad.push(id); await tap(p, "#gmBack"); await p.waitForSelector(".pgcards"); }
  ok(!bad.length, `a lesson notice never covers a game in play (${w}×${h})${bad.length ? ": " + bad.join(", ") : ""}`);
  await ctx.close();
}

/* Every study sheet at every size: nothing runs off the side, no words under 11px, and on a touch screen every control
   takes a tap 21px either side of its middle (a control's ::before can reach past what's drawn). */
const SIZES = [[390, 844, true], [375, 667, true], [667, 375, true], [932, 430, true], [507, 834, true], [834, 1194, true], [1194, 834, true], [1280, 800, false]];
async function fits(b, name, [w, h, touch]) {
  const [sel, go, opts] = SHEETS[name]; let ctx;
  try {
    const o = await open(b, w, h, { touch, pro: true, ...opts }), p = o.p; ctx = o.ctx;
    await go(p); await p.waitForTimeout(250);
    const bad = await p.evaluate(([sel, touch]) => {
      const root = document.querySelector(sel), out = [], name = e => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : e.classList[0] ? "." + e.classList[0] : ""} "${(e.getAttribute("aria-label") || e.textContent).trim().slice(0, 18)}"`;
      const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
      for (const e of [root, ...root.querySelectorAll("*")]) {
        const cs = getComputedStyle(e); if (!seen(e)) continue;
        if (/auto|scroll/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1 && !e.matches(".cweek")) out.push(`${name(e)} scrolls sideways by ${e.scrollWidth - e.clientWidth}px`);
        if (parseFloat(cs.fontSize) < 11 && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.closest(".pgart, svg")) out.push(`${name(e)} is ${cs.fontSize}`);
      }
      if (touch) for (const e of root.querySelectorAll("button, a[href], select, input, textarea, summary")) {
        const own = e.matches("input") && e.closest("label"), t = own || e; if (!seen(t) || e.disabled) continue;
        t.scrollIntoView({ block: "center", inline: "center" });
        const r = t.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; if (!r.width) continue;
        const hit = (dx, dy) => { const X = x + dx, Y = y + dy, n = document.elementFromPoint(X, Y); return X < 0 || Y < 0 || X >= innerWidth || Y >= innerHeight || !n || t.contains(n); };
        if (!t.contains(document.elementFromPoint(x, y))) continue; // under something that stays put
        if ((r.width < 43.5 && !(hit(-21, 0) && hit(21, 0))) || (r.height < 43.5 && !(hit(0, -21) && hit(0, 21)))) out.push(`${name(t)} is ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return [...new Set(out)];
    }, [sel, touch]);
    if (!await noticeWaits(p, sel)) bad.push("a lesson notice covers it");
    ok(!bad.length, `${name} at ${w}×${h}: fits, readable, easy to tap${bad.slice(0, 9).map(x => "\n       " + x).join("")}${bad.length > 9 ? `\n       and ${bad.length - 9} more` : ""}`);
  } catch (e) { ok(false, `${name} at ${w}×${h}: ${e.message.split("\n")[0]}`); }
  await ctx?.close();
}

(async () => {
  const b = await chromium.launch();
  await Promise.all([rush(b, 667, 375), rush(b, 852, 393), rush(b, 932, 430), rush(b, 390, 844), search(b, 390, 844), search(b, 1280, 800), calendar(b, 390, 844), calendar(b, 1280, 800), gameNotices(b, 390, 844), gameNotices(b, 667, 375)]);
  const mine = Object.keys(SHEETS).filter(n => !/^(Crew|Classes|Marker card)$/.test(n)), jobs = mine.flatMap(n => SIZES.map(z => [n, z])); // those three have suites of their own
  await Promise.all(Array.from({ length: 5 }, async () => { let j; while ((j = jobs.shift())) await fits(b, ...j); }));
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failed\n${errs.join("\n")}`); process.exit(1); }
  console.log("\nALL SHEET CHECKS PASS");
})().catch(e => { console.error(e); process.exit(1); });
