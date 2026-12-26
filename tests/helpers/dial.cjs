/* The home dial at a chosen moment: the full sample notes (src/demo.ts) with only their dates, number or folder changed,
   and the clock held still, for tests/dial-notes.cjs. */
const H = 36e5, DAY = 864e5, NOW = new Date("2026-11-18T15:00:00").getTime();
const BASE = process.env.BASE_URL || "http://localhost:4173/";

/** A page with the clock held at `at`, nothing opening by itself over home, and no network. */
async function open(browser, { size = [1440, 900], dark = false, at = NOW, touch = false, init } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, colorScheme: dark ? "dark" : "light", reducedMotion: "reduce", serviceWorkers: "block", hasTouch: touch });
  await ctx.addInitScript(({ at, H }) => { try {
    localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1");
    for (const t of [at - 24 * H, at]) { const d = new Date(t), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; localStorage.setItem("lb-recall-auto", day); }
  } catch {} }, { at, H });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  await p.clock.setFixedTime(at);
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  return p;
}
const STORES = ["notes", "markers", "courses", "meta"];
/** What the sample puts on the device: its notes, markers, courses and profile. */
async function sample(browser) {
  const p = await open(browser, { init: () => { try { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("lb-dev-fresh", "1"); } } catch {} } });
  await p.goto(BASE); await p.waitForSelector("#folders .folder"); await p.waitForTimeout(300);
  const rows = await p.evaluate(stores => new Promise((res, rej) => { const r = indexedDB.open("liveboard"); r.onerror = () => rej(r.error); r.onsuccess = async () => {
    const out = {}; for (const s of stores) out[s] = await new Promise(d => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => d(q.result); });
    r.result.close(); res(out); }; }), STORES);
  await p.context().close();
  return rows;
}
/** Puts exactly these rows on the device and opens home. */
async function put(p, rows) {
  await p.evaluate(([stores, rows]) => new Promise((res, rej) => { const r = indexedDB.open("liveboard"); r.onerror = () => rej(r.error); r.onsuccess = () => {
    const t = r.result.transaction(stores, "readwrite"); t.onerror = () => rej(t.error); t.oncomplete = () => { r.result.close(); res(); };
    for (const s of stores) { t.objectStore(s).clear(); for (const x of rows[s]) t.objectStore(s).put(x); } }; }), [STORES, rows]);
}
async function home(p, rows) {
  await p.goto(BASE); await p.waitForSelector("#dial");
  await put(p, rows);
  await p.reload(); await p.waitForSelector("#dial"); await p.waitForTimeout(500);
}
/** The sample with the notes in `ages` (days since each was opened, newest first), keeping their own words and courses.
 *  More ages than sample notes repeats them under numbered titles. `edit` changes the rows last. */
function aged(base, ages, edit) {
  const mine = base.notes.filter(n => n.id.startsWith("demo-")).sort((a, b) => b.openedAt - a.openedAt);
  const notes = ages.map((d, i) => { const n = mine[i % mine.length], lap = Math.floor(i / mine.length), t = NOW - d * DAY; return { ...n, id: lap ? `${n.id}-${lap}` : n.id, title: lap ? `${n.title} ${lap + 1}` : n.title, createdAt: t, updatedAt: t, openedAt: t }; });
  const ids = new Set(notes.map(n => n.id));
  const rows = { notes, courses: base.courses.map(c => ({ ...c })), markers: base.markers.filter(m => ids.has(m.noteId)), meta: base.meta };
  return edit ? edit(rows) || rows : rows;
}
/** The sample as it stands after not being opened for `days`: every date moves back by the same amount. */
const away = (base, days) => { const back = days * DAY, mv = n => ({ ...n, createdAt: n.createdAt - back, updatedAt: n.updatedAt - back, openedAt: n.openedAt - back }); return { ...base, notes: base.notes.map(mv), markers: base.markers.map(m => ({ ...m, createdAt: m.createdAt - back, updatedAt: m.updatedAt - back })) }; };

/** Everything around the dial, in order: what it is, the notes it holds, and where it sits. */
const look = p => p.evaluate(() => {
  const box = e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const D = document.querySelector("#dial").getBoundingClientRect(), cx = D.left + D.width / 2, cy = D.top + D.height / 2;
  const cut = e => e && getComputedStyle(e).display !== "none" && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3);
  return [...document.querySelectorAll("#folders .folder")].map(f => {
    const kind = f.classList.contains("loose") ? "card" : f.classList.contains("addf") ? "new" : f.classList.contains("mine") ? "mine" : "time";
    // offsets, so a tilt or an open folder's lift doesn't count: the item's own paper, as it lies on the ring
    const m = new DOMMatrix(getComputedStyle(f).transform), w = f.offsetWidth * Math.hypot(m.a, m.b), h = f.offsetHeight * Math.hypot(m.a, m.b);
    const r = box(f), x = (r.l + r.r) / 2, y = (r.t + r.b) / 2;
    const all = f.querySelector(".seeall")?.textContent.match(/([\d.]+)/), front = [...f.querySelectorAll(".ffront b, .ffront span")].map(x => x.textContent).join(" · "), count = all ? +all[1] : +(front.match(/(\d+) note/)?.[1] || front.match(/\+(\d+) more/)?.[1] || (kind === "card" ? 1 : 0));
    const label = f.querySelector(".ffront b")?.textContent || f.querySelector(".ft")?.textContent || "New folder";
    return { kind, label, count, open: f.classList.contains("open"), notes: [...f.querySelectorAll(".file")].map(x => x.dataset.n), deg: Math.round((Math.atan2(x - cx, cy - y) * 180 / Math.PI + 360) % 360), box: { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }, cut: kind !== "new" && kind !== "card" && !!cut(f.querySelector(".ffront b")) };
  });
});
module.exports = { H, DAY, NOW, BASE, open, sample, put, home, aged, away, look };
