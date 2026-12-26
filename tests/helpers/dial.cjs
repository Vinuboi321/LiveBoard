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
  /** How a folder's name reads: "" in full, "short" when it ends in … on its last line, "cut" when it breaks off inside a word or
   *  a line. Every word's own box, with the folder laid flat, has to be inside the name's box: a clamped name in Safari and
   *  Chrome alike reports no overflow of its own. */
  const name = f => {
    const e = f.querySelector(".ffront b"), t = e?.firstChild; if (!t) return "";
    const was = [f.style.transition, f.style.transform]; f.style.transition = "none"; f.style.transform = "none";
    const b = box(e), r = document.createRange(), st = getComputedStyle(e);
    const words = [...t.data.matchAll(/\S+/g)].map(w => { r.setStart(t, w.index); r.setEnd(t, w.index + w[0].length); return [...r.getClientRects()]; });
    const top = Math.min(...words.flat().map(q => q.top)), out = words.filter(q => q.length && (q.length > 1 || q[0].left < b.l - 1 || q[0].right > b.r + 1)), wide = out.length > 0, low = words.some(q => !q.length || q.some(c => (c.top + c.bottom) / 2 > b.b)), small = parseFloat(st.fontSize) < 11.5;
    [f.style.transition, f.style.transform] = was;
    return small ? "cut" : low && out.every(q => q[0].top > top + 4) ? "short" : wide ? (st.whiteSpace === "nowrap" ? "short" : "cut") : low ? "short" : "";
  };
  return [...document.querySelectorAll("#folders .folder")].map(f => {
    const kind = f.classList.contains("loose") ? "card" : f.classList.contains("others") ? "others" : f.classList.contains("addf") ? "new" : f.classList.contains("mine") ? "mine" : "time";
    // offsets, so a tilt or an open folder's lift doesn't count: the item's own paper, as it lies on the ring
    const m = new DOMMatrix(getComputedStyle(f).transform), w = f.offsetWidth * Math.hypot(m.a, m.b), h = f.offsetHeight * Math.hypot(m.a, m.b);
    const r = box(f), x = (r.l + r.r) / 2, y = (r.t + r.b) / 2;
    const all = f.querySelector(".seeall")?.textContent.match(/([\d.]+)/), front = [...f.querySelectorAll(".ffront b, .ffront span")].map(x => x.textContent).join(" · "), count = all ? +all[1] : +(front.match(/(\d+) note/)?.[1] || front.match(/\+(\d+) more/)?.[1] || (kind === "card" ? 1 : 0));
    const label = f.querySelector(".ffront b")?.textContent || f.querySelector(".ft")?.textContent || "New folder";
    return { kind, label, count, open: f.classList.contains("open"), notes: [...f.querySelectorAll(".file")].map(x => x.dataset.n), deg: Math.round((Math.atan2(x - cx, cy - y) * 180 / Math.PI + 360) % 360), box: { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }, name: kind === "new" || kind === "card" ? "" : name(f), inside: kind === "others" ? f.getAttribute("aria-label").split(": ")[1].split(", ") : [] };
  });
});
/** What lies over something it shouldn't, as the screen shows it: over a card (a tab on the edge), a card's title or a
 *  folder's name (anything), the latest marker's seal or its label (anything). Below the fold isn't covered. */
const covered = p => p.evaluate(() => {
  const tabs = [...document.querySelectorAll("#frBtn, #recallSlip, #rotunda .rtab")].map(e => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width); // as drawn: the area they can be tapped in is larger
  const at = (x, y) => document.elementsFromPoint(x, y).find(e => !e.closest(".devdot, .bezel") && !(e.matches("#frBtn, #rotunda") && !tabs.some(([, q]) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom))), what = e => (e.closest(".folder")?.querySelector(".ffront b, .ft")?.textContent || e.closest("[id]")?.id || e.className), out = new Set();
  const seen = (r, of, mine, inset = 1) => { for (const fx of [0, .25, .5, .75, 1]) for (const fy of [0, .5, 1]) {
    const x = r.left + inset + (r.width - 2 * inset) * fx, y = r.top + inset + (r.height - 2 * inset) * fy; if (y >= innerHeight - 2 || y < 0) continue;
    const e = at(x, y); if (!e || !mine(e)) out.add(`${of} is under ${e ? what(e) : "the edge"}`);
  } };
  for (const f of document.querySelectorAll("#folders .folder:not(.addf)")) {
    const card = f.classList.contains("loose"), t = f.querySelector(card ? ".ft" : ".ffront b"), r = document.createRange(); r.selectNodeContents(t);
    const b = t.getBoundingClientRect();
    for (const q of r.getClientRects()) if (q.width > 4 && (q.top + q.bottom) / 2 < b.bottom) seen({ left: Math.max(q.left, b.left), top: q.top, width: Math.min(q.right, b.right) - Math.max(q.left, b.left), height: q.height }, t.textContent, e => e.closest(".folder") === f, 3);
    const c = f.getBoundingClientRect(), under = card && tabs.find(([, q]) => c.left + 8 < q.right && c.right - 8 > q.left && c.top + 8 < q.bottom && c.bottom - 8 > q.top); // the corners of a leaning card are empty
    if (under) out.add(`the card ${t.textContent} is under ${what(under[0])}`);
  }
  const seal = document.querySelector("#mPin .mphead"), label = document.querySelector("#mPin .mplabel");
  if (seal) { const r = seal.getBoundingClientRect(); seen(r, "the latest marker's seal", e => !e.closest(".folder"), r.width * .2); }
  if (label) seen(label.getBoundingClientRect(), "the latest marker's label", e => !e.closest(".folder, #recallSlip"), 2);
  return [...out];
});
module.exports = { H, DAY, NOW, BASE, open, sample, put, home, aged, away, look, covered };
