/* The study sheets on small and turned screens, headless: Marker Rush's question and its answers are on screen
   together with a phone held sideways, a long search with no match stays inside the sheet, and the calendar's arrows
   are 44px to a finger. Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const D = 864e5, now = Date.now();
const key = o => { const d = new Date(now + o * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const LONG = "Why does water move toward the side with more dissolved particles, and what would change if the membrane let the salt through as well?";

/** A page at this size with two courses, six notes, a dozen markers and a week of deadlines. */
async function open(b, w, h, { touch = true, pro = false } = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript(([day, pro]) => {
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day);
    if (pro) localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true }));
  }, [key(0), pro]);
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial", { state: "attached" });
  const types = ["question", "note", "explain", "math", "visual", "link"];
  const plain = "The mitochondrion supplies energy through cellular respiration. The chloroplast converts sunlight into sugars through photosynthesis.";
  const put = {
    courses: [{ id: "c0", name: "Biology", color: "#2EC4B6", examDate: key(5), updatedAt: now }, { id: "c1", name: "Calculus and analytic geometry", color: "#F2A6B3", examDate: null, updatedAt: now }],
    notes: Array.from({ length: 6 }, (_, i) => ({ id: "n" + i, courseId: "c" + (i % 2), title: "Lecture " + (i + 1), kind: "blank", doc: null, html: `<p>${plain}</p>`, plain, createdAt: now - 9 * D, updatedAt: now - D, openedAt: now - i * D })),
    markers: Array.from({ length: 12 }, (_, i) => ({ id: "m" + i, noteId: "n" + (i % 6), type: types[i % 6], text: LONG, thread: [], recallQ: LONG, recallA: `Water follows the dissolved particles by osmosis, through channels in the membrane (${i}).`, mastery: i % 3, due: now - D, ivl: 1, links: [], closedAt: null, createdAt: now - 9 * D, updatedAt: now - i * 36e5 }))
  };
  const dl = (id, title, o, kind, x = {}) => ({ id, title, date: key(o), courseId: null, done: false, deleted: false, updatedAt: now, kind, time: null, repeat: null, noteId: null, ...x });
  const meta = { deadlines: [dl("d1", "Bio lab report", 0, "deadline", { courseId: "c0", time: "17:00" }), dl("d2", "Study group", 0, "event", { time: "19:00", repeat: "weekly" }), dl("d3", "Reading", 0, "study", { done: true }), dl("d4", "Essay outline", 2, "deadline")], focusLog: [0, 1, 3].map(o => ({ at: now - o * D, mins: 25 + o, markers: 3, rounds: 1 })) };
  await p.evaluate(([put, meta]) => new Promise((res, rej) => {
    const r = indexedDB.open("liveboard");
    r.onsuccess = () => {
      const t = r.result.transaction(["courses", "notes", "markers", "meta"], "readwrite");
      for (const s of Object.keys(put)) { t.objectStore(s).clear(); for (const v of put[s]) t.objectStore(s).put(v); }
      const g = t.objectStore("meta").get("meta"); g.onsuccess = () => t.objectStore("meta").put({ ...(g.result || { key: "meta" }), ...meta });
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }), [put, meta]);
  await p.reload();
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function" && document.querySelector("#dial"));
  await p.waitForTimeout(300);
  return { ctx, p };
}
const tap = (p, s) => p.evaluate(s => { const e = document.querySelector(s); if (!e) throw new Error("missing " + s); e.click(); }, s);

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

(async () => {
  const b = await chromium.launch();
  await Promise.all([rush(b, 667, 375), rush(b, 852, 393), rush(b, 932, 430), rush(b, 390, 844), search(b, 390, 844), search(b, 1280, 800), calendar(b, 390, 844), calendar(b, 1280, 800)]);
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failed\n${errs.join("\n")}`); process.exit(1); }
  console.log("\nALL SHEET CHECKS PASS");
})().catch(e => { console.error(e); process.exit(1); });
