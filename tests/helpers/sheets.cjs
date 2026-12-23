/* A browser page with a small notebook in it, for the suites that open the study sheets (sheets.cjs, a11y.cjs). */
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const D = 864e5, now = Date.now();
const key = o => { const d = new Date(now + o * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const LONG = "Why does water move toward the side with more dissolved particles, and what would change if the membrane let the salt through as well?";

/** A page at this size with two courses, six notes, a dozen markers and a week of deadlines. */
async function open(b, w, h, { touch = true, pro = false, errs = [] } = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript(([day, pro]) => {
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day);
    if (pro) localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "monthly", since: Date.now(), trial: true }));
  }, [key(0), pro]);
  const p = await ctx.newPage(); p.setDefaultTimeout(30000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial", { state: "attached" });
  const types = ["question", "note", "explain", "math", "visual", "link"];
  const plain = "The mitochondrion supplies energy through cellular respiration. The chloroplast converts sunlight into sugars through photosynthesis.";
  const put = {
    courses: [{ id: "c0", name: "Biology", color: "#2EC4B6", examDate: key(5), updatedAt: now }, { id: "c1", name: "Calculus and analytic geometry", color: "#F2A6B3", examDate: null, updatedAt: now }],
    notes: Array.from({ length: 6 }, (_, i) => ({ id: "n" + i, courseId: "c" + (i % 2), title: "Lecture " + (i + 1), kind: "blank", doc: null, html: `<p><span data-marker="m${i}">The mitochondrion supplies energy</span><span data-pin="m${i}"></span> through cellular respiration.</p>`, plain, createdAt: now - 9 * D, updatedAt: now - D, openedAt: now - i * D })),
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
  p.setDefaultTimeout(15000);
  return { ctx, p };
}
const tap = (p, s) => p.evaluate(s => { const e = document.querySelector(s); if (!e) throw new Error("missing " + s); e.click(); }, s);
/** Every sheet by name: what it is on the page, and how a student opens it. */
const pro = async (p, t) => { await tap(p, "#rvBtn"); await tap(p, `.rvtile[data-rv="${t}"]`); await p.waitForSelector("#proBody > *"); };
const SHEETS = {
  Focus: ["#focusSheet", async p => { await tap(p, "#focusBtn"); await p.waitForSelector("#fStart"); }],
  "Focus running": ["#focusSheet", async p => { await tap(p, "#focusBtn"); await tap(p, '[data-mode="cycles"]'); await tap(p, "#fStart"); await p.waitForTimeout(200); await tap(p, "#focusBtn"); await p.waitForSelector("#fPause"); }],
  Recall: ["#recallSheet", async p => { await tap(p, ".rslip"); await p.waitForSelector("#reveal"); }],
  "Recall answer": ["#recallSheet", async p => { await tap(p, ".rslip"); await p.fill("#rAns", "water goes toward the dissolved particles"); await tap(p, "#reveal"); await p.waitForSelector(".racts"); }],
  Calendar: ["#calSheet", async p => { await tap(p, "#calBtn"); await p.waitForSelector(".cday"); }],
  Courses: ["#folderSheet", async p => { await tap(p, ".rotunda"); await p.waitForSelector(".fscard"); }],
  "A course": ["#folderSheet", async p => { await tap(p, ".rotunda"); await p.waitForSelector(".fscard"); await tap(p, ".fscard"); await p.waitForSelector(".fsinto"); }],
  Search: [".searchwrap", async p => { await tap(p, "#searchBtn"); await p.fill("#qIn", "water"); await p.waitForSelector("mark"); }],
  "Review menu": [".rvpop", async p => { await tap(p, "#rvBtn"); await p.waitForSelector(".rvnext"); }],
  Cram: ["#cram", async p => { await tap(p, "#rvBtn"); await tap(p, ".rvstart"); await p.waitForSelector("#crQuick"); }],
  "Cram question": ["#cram", async p => { await tap(p, "#rvBtn"); await tap(p, ".rvstart"); await tap(p, "#crQuick"); await p.waitForSelector(".crcard"); }],
  "Pro games": ["#pro", p => pro(p, "games")], "Pro review": ["#pro", p => pro(p, "review")], "Pro summary": ["#pro", p => pro(p, "summary")],
  "Pro offer": ["#pro", p => pro(p, "review"), { pro: false }],
  Crew: ["#friends", async p => { await tap(p, ".crewtab"); await p.waitForSelector("#friends .frtabs"); }],
  Classes: [".binder", async p => { await p.evaluate(() => { location.hash = "#classes"; }); await p.waitForSelector(".binder"); }],
  "Marker card": [".mws", async p => { await p.evaluate(() => { location.hash = "#note-n0"; }); await p.waitForSelector("#editor .pin[data-pin]"); await p.waitForTimeout(400); await p.locator("#editor .pin[data-pin]").first().click(); await p.waitForSelector(".mws"); }]
};
module.exports = { open, tap, LONG, SHEETS };
