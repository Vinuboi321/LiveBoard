/* The learning map (a night sky: a star for each marker, a constellation for each note, a patch of sky for each course) in
   the real app, headless. With 540 markers it opens quickly and draws them all; a note opens up with every marker's words
   and a star opens its marker in its note (mouse, touch and Pencil); pointing at a star or tapping it lists what it's linked to, each a
   way there, and no line ever joins two notes; how
   a star, a constellation and the column show progress; one thing to look at next; the keyboard goes through courses, notes
   and markers in page order from one tab stop. Nothing is clipped, covered or overlapping from 1280px to a phone on its
   side; stars keep their places when markers change; the empty sky, reduced motion, contrast in several themes with
   awkward course colours, and WCAG A/AA. Screenshots go to /tmp. Part of `npm test`. */
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

/** 540 markers: 3 courses, 15 notes each, 12 markers a note. Note "c0n0" (Cell membrane) is the one the taps go into. */
function seedData() {
  const now = Date.now(), DAY = 86400000, types = ["note", "question", "explain", "math", "visual", "link", "reminder"];
  const courses = [["bio", "Biology", "#2EC4B6"], ["chem", "Chemistry", "#8338EC"], ["hist", "History", "#FB5607"]].map(([id, name, color]) => ({ id, name, color, updatedAt: now }));
  const notes = [], markers = [];
  courses.forEach((c, ci) => {
    for (let j = 0; j < 15; j++) {
      const id = `c${ci}n${j}`, ms = [];
      for (let i = 0; i < 12; i++) {
        const k = ci * 1000 + j * 20 + i, mid = `m-${id}-${i}`;
        const mastery = (i + j) % 3, closed = i === 11 && j % 4 === 0;
        ms.push({ id: mid, noteId: id, type: types[(i + j + ci) % 7], text: `Idea ${i + 1} of ${c.name} topic ${j + 1}`, thread: [], recallQ: null, recallA: null,
          mastery, due: (i + j) % 5 === 0 ? now - DAY : now + (1 + (i % 6)) * DAY, ivl: 1, links: i === 0 && j > 0 ? [`m-c${ci}n${j - 1}-0`] : [],
          understanding: i === 3 ? "unresolved" : null, closedAt: closed ? now - DAY : null, createdAt: now - k * 60000, updatedAt: now - k * 60000 });
      }
      const title = ci === 0 && j === 0 ? "Cell membrane" : `${c.name} topic ${j + 1}`;
      notes.push({ id, courseId: c.id, title, kind: "blank", doc: null, html: `<p>Notes on ${title}.</p>` + ms.map(m => `<p>Here is <span data-marker="${m.id}">${m.text}</span><span data-pin="${m.id}"></span> in context.</p>`).join(""),
        plain: title, createdAt: now - 30 * DAY, updatedAt: now - DAY, openedAt: now - j * 3600000 });
      markers.push(...ms);
    }
  });
  return { courses, notes, markers };
}

/** A dozen notes in five courses, three with awkward colours, with long, missing and repeated titles. */
function smallData() {
  const now = Date.now(), DAY = 86400000, types = ["question", "note", "explain", "math", "visual", "link", "reminder"];
  const courses = [["a", "Biology", "#2EC4B6"], ["b", "A course with quite a long name", "#FFFFFF"], ["c", "Latin", "#000000"], ["d", "Law", "#FFD23F"]].map(([id, name, color]) => ({ id, name, color, updatedAt: now }));
  const titles = ["Cell membranes and transport", "Photosynthesis", "", "Notes", "Notes", "Supercalifragilisticexpialidocious antidisestablishmentarianism", "Limits", "Causes of the First World War", "Weimar Germany", "The whole of the exam revision, every chapter from start to finish"];
  const notes = [], markers = [];
  titles.forEach((title, j) => {
    const id = `s${j}`;
    for (let i = 0; i < [14, 9, 1, 3, 6, 5, 2, 12, 7, 4][j]; i++) markers.push({ id: `${id}-${i}`, noteId: id, type: types[(i + j) % 7], text: `Point ${i + 1}, which is about something worth knowing before the exam`, thread: [], recallQ: null, recallA: null,
      mastery: i === 0 ? 0 : (i + j) % 3, due: j === 1 && i === 0 ? now - 3 * DAY : now + DAY, ivl: 1, links: [], understanding: null, closedAt: i && i % 6 === 0 ? now : null, createdAt: now - 40 * DAY + j * DAY + i * 60000, updatedAt: now });
    notes.push({ id, courseId: ["a", "a", "a", "b", "b", "c", "c", "d", "d", null][j], title, kind: "blank", doc: null, html: "<p>Notes.</p>" + markers.filter(m => m.noteId === id).map(m => `<p>Here is <span data-marker="${m.id}">${m.text}</span><span data-pin="${m.id}"></span>.</p>`).join(""), plain: title, createdAt: now - 50 * DAY, updatedAt: now - DAY, openedAt: now - DAY });
  });
  return { courses, notes, markers };
}

async function seeded(b, opts, data = seedData()) {
  const ctx = await b.newContext({ serviceWorkers: "block", reducedMotion: "reduce", ...opts });
  await ctx.addInitScript(day => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); }, day);
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(data => new Promise((res, rej) => {
    const r = indexedDB.open("liveboard");
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction(["courses", "notes", "markers"], "readwrite");
      for (const store of ["courses", "notes", "markers"]) t.objectStore(store).clear(); // just the seeded notes, not the welcome note
      for (const [store, rows] of [["courses", data.courses], ["notes", data.notes], ["markers", data.markers]]) for (const row of rows) t.objectStore(store).put(row);
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }), data);
  await p.reload(); await p.waitForSelector("#mapOpen");
  return { ctx, p };
}

const openMap = async p => {
  const t = await p.evaluate(() => { const t0 = performance.now(); document.querySelector("#mapOpen").click(); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now() - t0)))); });
  await p.waitForSelector("#mapView .mapmark");
  return t;
};
/** Back to the home page from a note with its marker card open. */
const home = async p => { await p.keyboard.press("Escape"); await p.waitForSelector(".mws", { state: "detached" }).catch(() => {}); await p.click("#backBtn"); await p.waitForSelector("#mapOpen"); };
/** Whether the open note holds this marker (the card can show a moment before the note's text has swapped in). */
const holds = (p, id) => p.waitForFunction(id => !!document.querySelector(`#editor [data-marker="${id}"]`), id, { timeout: 4000 }).then(() => true, () => false);
/** The screen centre of a marker or plant, in page coordinates. */
const centre = (p, sel) => p.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const axeRun = async (p, label) => {
  if (!await p.evaluate(() => !!window.axe)) await p.addScriptTag({ content: axe });
  const v = await p.evaluate(async () => (await axe.run("#mapView", { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(v => `${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 2).map(n => n.target.join(" ")).join(" | ")}`));
  ok(!v.length, `${label}: no WCAG A/AA problems on the map${v.length ? "\n      " + v.join("\n      ") : ""}`);
};

/** What's wrong with the lines: the only ones are each note's own strand, straight, from star to star in page order, and
    no two of them cross. */
const lineFaults = p => p.evaluate(() => {
  const out = [], segs = [], strands = new Set(document.querySelectorAll("#mapWorld .mapcon[data-note] .mapline"));
  for (const e of document.querySelectorAll("#mapWorld :is(path, line, polyline)")) if (!strands.has(e) && !e.closest(".mapmark, .mapnote")) out.push(`a stray line: ${e.outerHTML.slice(0, 90)}`);
  for (const con of document.querySelectorAll("#mapWorld .mapcon[data-note]")) {
    const id = con.dataset.note, stars = [...document.querySelectorAll(`#mapWorld .mapnote[data-note="${id}"] .mapmark`)].map(m => [parseFloat(m.style.left), parseFloat(m.style.top)]);
    for (const l of con.querySelectorAll(".mapline")) {
      const d = l.getAttribute("d"); if (/[^ML\d.,\s-]/.test(d)) { out.push(`${id} has a curve`); continue; }
      for (const run of d.split("M").slice(1)) {
        const at = run.split("L").map(q => { const [x, y] = q.trim().split(/[\s,]+/).map(Number); return stars.findIndex(s => Math.hypot(s[0] - x, s[1] - y) < 0.2); });
        if (at.some((k, i) => k < 0 || (i && k !== at[i - 1] + 1))) out.push(`${id}'s line leaves its own stars`);
      }
    }
    stars.slice(1).forEach((b, i) => segs.push([id, stars[i], b]));
  }
  const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  segs.forEach(([m, a, b], i) => { for (let j = 0; j < i; j++) { const [n, c, d] = segs[j]; if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) out.push(`${m} crosses ${n}`); } });
  return [...new Set(out)];
});
const strands = async (p, label) => { const f = await lineFaults(p); ok(!f.length, `${label}: the only lines are each note's own strand, and none cross${f.length ? "\n      " + f.slice(0, 6).join("\n      ") : ""}`); };

const plant = id => `#mapView .mapnote[data-note="${id}"] .mapnote-hit`;
const star = id => `#mapView .mapmark[data-m="${id}"]`;
/** Opens a note by clicking its name. */
const intoNote = async (p, id, tap) => { const sel = `#mapView .mapnote[data-note="${id}"] .mapnote-name`; await p.locator(sel).scrollIntoViewIfNeeded(); const c = await centre(p, sel); if (tap) await p.touchscreen.tap(c.x, c.y); else await p.mouse.click(c.x, c.y); await p.waitForSelector(`#mapView .mapnote.on[data-note="${id}"]`, { state: "attached" }); };
const into = (p, sel) => p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: "center" }), sel);
/** What's wrong with how things sit on screen: names, stars and labels that run into each other or off the sides, a title
    row that spills, words cut off, or anything from the page behind showing through. */
const layoutFaults = p => p.evaluate(() => {
  const out = [], W = innerWidth, H = innerHeight, box = e => e.getBoundingClientRect(), sky = box(document.querySelector("#mapCanvas"));
  const words = e => { const r = document.createRange(); r.selectNodeContents(e); const c = r.getBoundingClientRect(), b = box(e); return { left: Math.max(c.left, b.left), right: Math.min(c.right, b.right), top: c.top, bottom: Math.min(c.bottom, b.bottom) }; };
  const hit = (a, b, g = 0.5) => a.left < b.right - g && b.left < a.right - g && a.top < b.bottom - g && b.top < a.bottom - g;
  const all = [...document.querySelectorAll("#mapWorld :is(.mapnote-name, .maplabel, .mapwords)")].map(e => [e.textContent.trim(), words(e)]), stars = [...document.querySelectorAll("#mapWorld .mapmark")].map(e => [e.dataset.m, box(e.querySelector(".wsseal") || e)]);
  all.forEach(([n, r], i) => { if (r.left < sky.left - 0.5 || r.right > sky.right + 0.5) out.push(`"${n}" runs off the sky`); for (let j = 0; j < i; j++) if (hit(r, all[j][1], 1.5)) out.push(`"${n}" runs into "${all[j][0]}"`); for (const [m, s] of stars) if (hit(r, s, 2)) out.push(`"${n}" runs into ${m}`); });
  stars.forEach(([m, s], i) => { if (s.left < sky.left || s.right > sky.right) out.push(`${m} is off the side`); for (let j = 0; j < i; j++) if (hit(s, stars[j][1], 1)) out.push(`${m} is on ${stars[j][0]}`); });
  const head = document.querySelector(".maphead"), parts = [...head.querySelectorAll(".mapname, .mapback, .mapclose")].filter(e => box(e).width > 1).map(e => [e.className, box(e)]);
  parts.forEach(([n, r], i) => { if (r.left < 0 || r.right > W || r.bottom > box(head).bottom + 1) out.push(`${n} spills out of the title row`); for (let j = 0; j < i; j++) if (hit(r, parts[j][1], 1)) out.push(`${n} runs into ${parts[j][0]}`); });
  const view = document.querySelector("#mapView"), top = Math.max(0, box(view).top);
  for (let y = top + 6; y < H - 40; y += 24) for (const x of [2, 20, W / 2, W - 20, W - 3]) { const e = document.elementFromPoint(x, y); if (!e?.closest("#mapView, .devdot")) out.push(`${e?.className || e?.id || e?.tagName} covers the map at ${x},${y | 0}`); }
  for (const e of view.querySelectorAll(".mapside, .mapsky, .mapdock")) if (e.scrollWidth > e.clientWidth + 1 && e.className !== "mapdock") out.push(`${e.className} scrolls sideways`);
  if (document.documentElement.scrollWidth > W || view.scrollWidth > W) out.push("the page scrolls sideways");
  return [...new Set(out)];
});
const clean = async (p, label) => { const f = await layoutFaults(p); ok(!f.length, `${label}: nothing overlaps, clips or hides${f.length ? "\n      " + f.slice(0, 6).join("\n      ") : ""}`); };

const checks = {
  async "desktop, mouse, 540 markers"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    ok(await p.evaluate(() => { const m = document.querySelector(".mapmini"), r = m.getBoundingClientRect(); return m.querySelectorAll(".mapnote").length >= 4 && !m.querySelector(".maplink") && !m.querySelector("button") && [...m.querySelectorAll(".mapmark, .mapnote-name, .maplabel")].every(e => { const q = e.getBoundingClientRect(); return q.left >= r.left && q.right <= r.right && q.top >= r.top && q.bottom <= r.bottom; }); }), "the home page shows a small sky, all of it inside");
    const ms = await openMap(p);
    ok(ms < 1500, `the map opens with 540 markers in ${ms.toFixed(0)} ms`);
    ok((await p.$$("#mapView .mapmark")).length === 540 && (await p.$$("#mapView .mapnote")).length === 45 && (await p.$$("#mapView .mapcourse")).length === 3, "every marker is a star, every note a constellation, every course a patch of sky");
    ok(/540 markers in 45 notes · \d+ due for recall/.test(await p.textContent("#mapSum")), "the summary counts them");
    ok(await p.evaluate(() => { const n = [...document.querySelectorAll("#mapView .mapmark[data-next]")], c = document.querySelector("#mapCanvas").getBoundingClientRect(), r = n[0].getBoundingClientRect(); return n.length === 1 && n[0].dataset.m === document.querySelector(".mapside .mapnext [data-open]").dataset.open && !!document.querySelector(".maptag") && r.top >= c.top && r.bottom <= c.bottom; }), "one star to look at next, marked, on screen, and in the column");
    await clean(p, "1280px, 45 notes"); await strands(p, "1280px, 45 notes");
    await p.screenshot({ path: "/tmp/map-1280-light.png" });
    await axeRun(p, "1280px light");

    // pointing says what's there and what it's linked to
    await into(p, star("m-c0n1-0")); const s0 = await centre(p, star("m-c0n1-0"));
    const drawn = () => p.evaluate(() => document.querySelectorAll("#mapWorld path").length), calm = await drawn();
    await p.mouse.move(s0.x, s0.y);
    ok(await p.evaluate(() => { const t = document.querySelector("#mapTip"); return !t.hidden && /Idea 1 of Biology topic 2/.test(t.textContent) && /Idea 1 of Biology topic 1/.test(t.textContent) && t.querySelectorAll("button[data-go]").length === 2 && document.querySelectorAll(".mapmark.on").length === 3; }), "pointing at a star says its words and what it's linked to, and brightens just those");
    ok(await drawn() === calm, "without drawing a line"); await strands(p, "pointing at a star");
    ok(await p.evaluate(() => { const op = e => +getComputedStyle(e).opacity; return op(document.querySelector(".mapmark.on")) === 1 && op(document.querySelector("#mapWorld .mapmark:not(.on)")) < 0.4; }), "and the rest dims");
    const link = await centre(p, '#mapTip [data-go="m-c0n0-0"]');
    await p.mouse.move((s0.x + link.x) / 2, (s0.y + link.y) / 2, { steps: 4 }); await p.mouse.move(link.x, link.y, { steps: 4 }); await p.waitForTimeout(400);
    ok(await p.isVisible('#mapTip [data-go="m-c0n0-0"]'), "the card stays while the pointer crosses to it");
    await p.mouse.click(link.x, link.y);
    ok(await p.evaluate(() => document.querySelector(".mapmark.hot")?.dataset.m === "m-c0n0-0" && /Idea 1 of Biology topic 1|Cell membrane/.test(document.querySelector("#mapTip").textContent)), "and a click on a link goes to that star");
    await p.keyboard.press("Escape");
    await p.mouse.move(1200, 120); await p.mouse.move(1210, 125);

    // a click on a note opens it up, then a click on a marker opens it in its note
    await intoNote(p, "c0n0");
    ok(await p.textContent("#mapTitle") === "Cell membrane" && (await p.$$(".mapnote.on .mapwords")).length === 12 && /12 markers, \d+ learned/.test(await p.textContent("#mapSum")), "a click on a note opens it up, and every marker in it can be read");
    ok(await p.evaluate(() => [...document.querySelectorAll(".mapnote.on .mapmark")].map(m => m.dataset.m).join()) === [...Array(12)].map((_, i) => `m-c0n0-${i}`).join(), "in the order they stand on the page");
    await p.waitForTimeout(100);
    await clean(p, "1280px, inside a note"); await strands(p, "1280px, inside a note");
    await axeRun(p, "1280px light, inside a note");
    await p.click("#mapBack");
    ok(!(await p.$(".mapnote.on")) && (await p.$$("#mapView .mapnote")).length === 45, "Whole map goes back");
    await into(p, "#mapView .mapmark[data-next]"); await p.keyboard.down("Control"); const c0 = await centre(p, "#mapView .mapmark[data-next]"); await p.mouse.move(c0.x, c0.y); await p.mouse.wheel(0, -120); await p.keyboard.up("Control");
    ok(!!(await p.waitForSelector(".mapnote.on", { state: "attached" })), "a pinch on the trackpad goes into a note too");
    await p.click("#mapBack");

    await intoNote(p, "c0n0");
    const target = "m-c0n0-4", t = await centre(p, star(target));
    await p.mouse.click(t.x + 5, t.y + 4); await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, target), "a click on a marker opens it in its note");
    await home(p); await openMap(p);
    await into(p, star("m-c1n2-3")); const far = await centre(p, star("m-c1n2-3"));
    await p.mouse.click(far.x + 7, far.y - 5); await p.waitForSelector(".mws");
    ok(await holds(p, "m-c1n2-3"), "and so does a click near a star in the whole sky");
    await home(p); await openMap(p);
    const next = await p.getAttribute(".mapside .mapnext [data-open]", "data-open");
    await p.click(".mapside .mapnext [data-open]"); await p.waitForSelector(".mws");
    ok(await holds(p, next), "Open in note goes straight to the marker to look at next");
    await home(p); await openMap(p);
    await p.click('.mcourse[data-c="hist"]');
    ok(await p.evaluate(() => document.querySelector('.mcourse[data-c="hist"]').getAttribute("aria-pressed") === "true" && +getComputedStyle(document.querySelector('#mapWorld .mapcourse[data-course="bio"]')).opacity < 0.3 && +getComputedStyle(document.querySelector('#mapWorld .mapcourse[data-course="hist"]')).opacity === 1), "a course in the column picks out its patch of sky");
    await p.click('.mcourse[data-c="hist"]');
    ok(!(await p.$("[data-pick]")), "and lets it go again");
    await ctx.close();
  },

  async "progress, order and links"(b) {
    const now = Date.now(), DAY = 864e5, notes = [], markers = [], mark = (id, noteId, o = {}) => markers.push({ id, noteId, type: "note", text: `Words of ${id}`, thread: [], recallQ: null, recallA: null, mastery: 0, due: now + 3 * DAY, ivl: 1, links: [], closedAt: null, createdAt: now - 20 * DAY, updatedAt: now, ...o });
    const page = (id, title, ids, o = {}) => notes.push({ id, courseId: "x", title, kind: "blank", doc: null, html: ids.map(i => `<p><span data-marker="${i}">Words of ${i}</span><span data-pin="${i}"></span></p>`).join(""), plain: title, createdAt: now - 20 * DAY, updatedAt: now, openedAt: now, ...o });
    page("done", "All learned", ["d1", "d2", "d3"]); mark("d1", "done", { mastery: 2 }); mark("d2", "done", { mastery: 1, closedAt: now }); mark("d3", "done", { mastery: 2 });
    // marked last to first, so the page's order and the dates disagree
    page("part", "Half way", ["p1", "p2", "p3", "p4"]); mark("p4", "part", { mastery: 1, createdAt: now - 19 * DAY }); mark("p3", "part", { mastery: 2, createdAt: now - 18 * DAY }); mark("p2", "part", { mastery: 2, createdAt: now - 17 * DAY, links: ["d1"], linkNoteId: "grown" }); mark("p1", "part", { createdAt: now - 16 * DAY, pages: ["grown"], due: now - DAY });
    markers.find(m => m.id === "d1").links = ["p2"];
    page("grown", "A page", ["g1"], { from: { marker: "p1", note: "part" } }); mark("g1", "grown", { createdAt: now - 2 * DAY });
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" }, { courses: [{ id: "x", name: "Biology", color: "#2EC4B6", updatedAt: now }], notes, markers });
    await openMap(p);
    const see = await p.evaluate(() => ({ order: [...document.querySelectorAll('#mapWorld .mapnote[data-note="part"] .mapmark')].map(m => m.dataset.m).join(), state: [...document.querySelectorAll("#mapWorld .mapmark")].map(m => m.dataset.m + m.dataset.mastery).sort().join(), full: [...document.querySelectorAll("#mapWorld .mapnote.full")].map(n => n.dataset.note).join(),
      lit: ["done", "part", "grown"].map(n => (document.querySelector(`#mapWorld .mapcon[data-note="${n}"] .lit`)?.getAttribute("d").match(/L/g) || []).length).join(), 
      looks: ["p1", "p4", "p3", "d2"].map(id => { const e = document.querySelector(`#mapWorld .mapmark[data-m="${id}"]`), c = getComputedStyle(e); return c.backgroundImage.slice(0, 6) + c.backgroundColor + !!e.querySelector("svg"); }), pct: document.querySelector(".mringin b").textContent, legend: [...document.querySelectorAll(".mlegend b")].map(x => x.textContent).join(), bar: document.querySelector(".mbar").getAttribute("aria-label"), stats: [...document.querySelectorAll(".mstats b")].map(x => x.textContent).join() }));
    ok(see.order === "p1,p2,p3,p4", `a constellation runs in the order its markers stand on the page, whenever they were made (${see.order})`);
    ok(see.state === "d12,d2done,d32,g10,p10,p22,p32,p41" && new Set(see.looks).size === 4, `unsure, getting it, mastered and closed out each look different, without going by colour (${see.state})`);
    ok(see.full === "done" && see.lit === "2,1,0", `a constellation lights up stretch by stretch, and is ticked once it's all learned (${see.full}; ${see.lit})`);
    await strands(p, "links across notes");
    const card = async id => { const c = await centre(p, star(id)); await p.mouse.move(c.x, c.y); await p.waitForTimeout(350); return p.evaluate(() => [...document.querySelectorAll("#mapTip li button")].map(b => `${b.dataset.go || "note " + b.dataset.noteGo}: ${b.querySelector("small").textContent}`).join("; ")); };
    const p1 = await card("p1"), p2 = await card("p2");
    ok(/^note grown: A page from this/.test(p1) && /d1: In All learned/.test(p2) && /note grown: /.test(p2) && p2.split("; ").length === 2, `a star's card lists its links: a marker, a whole note, a page grown from it (${p1} | ${p2})`);
    ok(await p.evaluate(() => { const op = s => +getComputedStyle(document.querySelector(s)).opacity; return op('#mapWorld .mapmark[data-m="d1"]') === 1 && op('#mapWorld .mapmark[data-m="g1"]') === 1 && op('#mapWorld .mapmark[data-m="d2"]') < 0.4; }), "the linked star and the linked note stay bright, the rest dims");
    await p.click('#mapTip [data-note-go="grown"]');
    ok(await p.textContent("#mapTitle") === "A page", "and a linked note is one click away");
    ok(see.pct === "63%" && see.legend === "2,2,4" && see.bar === "2 unsure, 2 getting it, 4 mastered" && see.stats.split(",")[1] === "1", `the column counts what's really there (${see.pct}, ${see.legend}, ${see.stats})`);
    await ctx.close();
  },

  async "keyboard and screen reader"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
    await openMap(p);
    const at = () => p.evaluate(() => { const e = document.activeElement; return e.dataset.m || e.closest(".mapnote")?.dataset.note || e.id; }), stops = () => p.evaluate(() => document.querySelectorAll("#mapCanvas [tabindex='0']").length);
    ok(await at() === "mapClose", "the map opens with focus on Close");
    ok(await stops() === 1, "the sky is one tab stop, not 585");
    ok(await p.evaluate(() => [...document.querySelectorAll("#mapView .mapnote-hit")].every(b => /\. \d+ markers?, \d+ learned/.test(b.getAttribute("aria-label"))) && [...document.querySelectorAll("#mapView .mapcourse")].every(c => c.getAttribute("role") === "group" && /, 15 notes$/.test(c.getAttribute("aria-label")))), "courses and notes have names a screen reader can say");
    const order = await p.evaluate(() => [...document.querySelectorAll("#mapView .mapcourse")].map(c => [...c.querySelectorAll(".mapnote")].map(n => n.dataset.note)));
    const key = async k => { await p.keyboard.press(k); return at(); };
    const seen = () => p.evaluate(() => { const e = document.activeElement.getBoundingClientRect(), c = document.querySelector("#mapCanvas").getBoundingClientRect(); return e.top < c.bottom - 20 && e.bottom > c.top + 20; });
    await p.focus("#mapCanvas [tabindex='0']");
    ok(await at() === order[0][0], "it starts at the first note of the first course");
    ok(await key("ArrowRight") === order[0][1] && await key("ArrowRight") === order[0][2] && await key("ArrowLeft") === order[0][1], "left and right go note by note, in order");
    ok(await key("ArrowDown") === order[1][0] && await key("ArrowDown") === order[2][0] && await key("ArrowUp") === order[1][0], "up and down go course by course");
    ok(await key("End") === order[2][14] && await seen() && await key("Home") === order[0][0] && await seen() && await stops() === 1, "Home and End go to the ends, in view, still one tab stop");
    const nid = order[0][1];
    await key("ArrowRight");
    ok(await key("Enter") === `m-${nid}-0`, "Enter opens the note on its first marker");
    ok(/12 markers/.test(await p.textContent("#mapLive")), "and says so");
    ok(await p.evaluate(() => [...document.querySelectorAll("#mapView .mapmark")].every(m => /^(Writing|Question|Explanation|Math|Visual|Link|Reminder): .+(unsure|getting it|mastered|closed out)/.test(m.getAttribute("aria-label"))) && /Linked to Idea 1 of \w+ topic \d+; Idea 1 of \w+ topic \d+\./.test(document.activeElement.getAttribute("aria-label"))), `every marker says what it is, how it's going and what it's linked to (${await p.evaluate(() => document.activeElement.getAttribute("aria-label"))})`);
    ok(await key("ArrowDown") === `m-${nid}-1` && await key("ArrowRight") === `m-${nid}-2` && await key("ArrowUp") === `m-${nid}-1` && await key("End") === `m-${nid}-11`, "arrows go through its markers in order");
    await key("Home"); await p.keyboard.press("Tab");
    const via = await p.evaluate(() => document.activeElement.dataset.go);
    ok(!!via && await key("Enter") === via && !!(await p.$(`.mapnote.on ${star(via).replace("#mapView ", "")}`)), `Tab goes on to a marker's links, and Enter follows one (${via})`);
    await key("Escape"); await p.evaluate(sel => document.querySelector(sel).focus(), plant(nid)); await key("Enter");
    await axeRun(p, "1280px dark, inside a note");
    ok(await key("Escape") === order[0][1] && !(await p.$(".mapnote.on")), "Escape goes back to the note in the sky");
    await key("Enter"); await p.keyboard.press("Enter"); await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, `m-${nid}-0`) && !/Source removed/.test(await p.textContent(".mws")), "Enter on a marker opens it in its note, still in place");
    await home(p); await openMap(p);
    await axeRun(p, "1280px dark");
    await p.screenshot({ path: "/tmp/map-1280-dark.png" });
    await p.keyboard.press("Escape"); await p.waitForSelector("#mapView", { state: "detached" });
    ok(await at() === "mapOpen", "Escape at the whole map closes it, back where it was opened");
    await ctx.close();
  },

  async "phone, touch and Pencil"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" });
    await openMap(p);
    await clean(p, "390px, 45 notes"); await strands(p, "390px");
    ok((await p.$$("#mapView .mapnote")).length === 15 && (await p.$$(".mapchips [aria-pressed='true']")).length === 1, "a phone shows one course at a time");
    const small = () => p.evaluate(() => [...document.querySelectorAll("#mapView button")].filter(b => { const r = b.getBoundingClientRect(); return r.width && (r.height < 43.5 || r.width < 43.5); }).map(b => b.className || b.textContent));
    let little = await small(); ok(!little.length, `390px: everything to tap is at least 44px${little.length ? " (" + little + ")" : ""}`);
    ok(await p.evaluate(() => { const s = [...document.querySelectorAll("#mapWorld .mapmark")].map(e => [parseFloat(e.style.left), parseFloat(e.style.top)]); let d = 1e9; s.forEach((a, i) => { for (let j = 0; j < i; j++) d = Math.min(d, Math.hypot(a[0] - s[j][0], a[1] - s[j][1])); }); return d; }) >= 40, "stars are a fingertip apart");
    await p.screenshot({ path: "/tmp/map-390-light.png" });
    // tap once to see, again to open
    const id = "m-c0n1-0"; if (!await p.$(star(id))) await p.tap('.mapchips [data-c="bio"]');
    await into(p, star(id)); let c = await centre(p, star(id));
    await p.touchscreen.tap(c.x + 6, c.y + 6);
    ok(await p.evaluate(() => /Idea 1 of Biology topic 2/.test(document.querySelector("#mapDock").textContent) && document.querySelectorAll("#mapDock [data-go]").length === 2 && document.querySelectorAll(".mapmark.on").length >= 1), "a tap by a star shows its words and links under the thumb"); await strands(p, "390px, a star tapped");
    little = await small(); ok(!little.length, `and those are big enough to tap${little.length ? " (" + little + ")" : ""}`);
    await axeRun(p, "390px, a star tapped");
    await p.tap('#mapDock [data-go="m-c0n0-0"]');
    ok(await p.evaluate(() => document.querySelector(".mapmark.hot")?.dataset.m === "m-c0n0-0"), "a tap on a link goes to that star");
    await p.keyboard.press("Escape");
    ok(!(await p.$("[data-lit]")) && /Look at this next/.test(await p.textContent("#mapDock")), "letting go brings back what to look at next");
    await p.tap('.mapchips [data-c="chem"]');
    ok(!!(await p.$(plant("c1n0"))) && !(await p.$(plant("c0n0"))), "the course buttons change which one is up");
    await p.tap('.mapchips [data-c="bio"]');
    await intoNote(p, "c0n0", true);
    ok(await p.isVisible("#mapBack") && await p.evaluate(() => [...document.querySelectorAll(".mapnote.on .mapmark")].every(m => { const r = m.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth; })), "a tap on a note opens it, every marker at least 44px");
    await clean(p, "390px, inside a note");
    await axeRun(p, "390px, inside a note");
    await p.screenshot({ path: "/tmp/map-390-light-note.png" });
    c = await centre(p, star("m-c0n0-1"));
    const pen = ({ x, y }) => p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y), o = { pointerId: 7, pointerType: "pen", clientX: x, clientY: y, bubbles: true, isPrimary: true, detail: 1 }; for (const t of ["pointerdown", "pointerup", "click"]) e.dispatchEvent(new PointerEvent(t, o)); }, { x, y });
    await pen(c); ok(/Idea 2 of Biology/.test(await p.textContent("#mapDock")) && !!(await p.$("#mapView")), "an Apple Pencil tap shows a marker");
    await pen(c); await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, "m-c0n0-1"), "and a second one opens it in its note");
    await ctx.close();
  },

  async "every size, awkward notes"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" }, smallData());
    for (const [w, h] of [[1280, 800], [1032, 1376], [901, 700], [834, 1194], [640, 900], [390, 844], [320, 568], [667, 375], [932, 430]]) {
      await p.setViewportSize({ width: w, height: h }); await openMap(p);
      await clean(p, `${w}×${h}`); await strands(p, `${w}×${h}`);
      if (w === 1280) ok(await p.evaluate(() => { const names = [...document.querySelectorAll("#mapWorld .mapnote-name")].map(n => n.textContent); return names.includes("Untitled note") && names.filter(n => n === "Notes").length === 2 && !!document.querySelector('#mapWorld .mapcourse[data-course=""]') && document.querySelectorAll("#mapWorld .mapcourse").length === 5; }), "missing and repeated titles, five courses, and notes with no course all have their place");
      for (const id of ["s0", "s9"]) {
        if (!await p.$(plant(id))) await p.evaluate(id => document.querySelector(`.mapchips [data-c="${id === "s0" ? "a" : ""}"]`).click(), id);
        await p.evaluate(sel => document.querySelector(sel).click(), plant(id)); await p.waitForSelector(".mapnote.on", { state: "attached" });
        await clean(p, `${w}×${h}, ${id} open`);
        await p.keyboard.press("Escape");
      }
      await p.keyboard.press("Escape"); await p.waitForSelector("#mapView", { state: "detached" });
    }
    await openMap(p); await p.setViewportSize({ width: 834, height: 1194 }); await p.waitForTimeout(200);
    await clean(p, "turned to 834×1194 while open");
    // stars keep their places when markers are learned or closed out
    const places = () => p.evaluate(() => [...document.querySelectorAll("#mapWorld .mapmark")].map(n => `${n.dataset.m} ${n.style.left} ${n.style.top}`).join("|"));
    const before = await places();
    await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const t = r.result.transaction("markers", "readwrite"), s = t.objectStore("markers"); s.openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; const m = c.value; m.mastery = 2; m.due = Date.now() + 9e8; if (/-3$/.test(m.id)) m.closedAt = Date.now(); c.update(m); c.continue(); }; t.oncomplete = () => { r.result.close(); res(); }; }; }));
    await p.reload(); await p.waitForSelector("#mapOpen"); await openMap(p);
    ok(await places() === before, "every star keeps its place when its marker is learned or closed out");
    ok(await p.evaluate(() => !document.querySelector("#mapView [data-next], #mapView .maptag") && /Nothing left to look at/.test(document.querySelector(".mapnext").textContent) && document.querySelector(".mringin b").textContent === "100%" && document.querySelectorAll("#mapWorld .mapnote.full").length === 10), "with everything learned nothing nags, and every constellation is complete");
    await ctx.close();
  },

  async "nothing marked yet"(b) {
    const data = smallData(), gone = Date.now();
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" }, { ...data, markers: data.markers.map(m => ({ ...m, detachedAt: gone })) });
    for (const [w, h] of [[1280, 800], [390, 844], [667, 375]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(() => document.querySelector("#mapOpen").click()); await p.waitForSelector(".mapempty");
      ok(await p.evaluate(() => { const b = document.querySelector("#mapStart").getBoundingClientRect(); return b.bottom <= innerHeight && b.height >= 44 && /No stars yet/.test(document.querySelector(".mapempty").textContent); }), `${w}×${h}: the empty sky says what to do`);
      if (w === 390) await axeRun(p, "the empty sky");
      await p.click("#mapStart"); await p.waitForSelector("#mapView", { state: "detached" });
    }
    await ctx.close();
  },

  async "motion"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light", reducedMotion: "no-preference" });
    const moving = () => p.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.closest?.("#mapView")).length);
    await openMap(p);
    ok(await moving() > 0 && !!(await p.$(".growing")), "the sky opens out of the small chart");
    await p.waitForTimeout(1900);
    ok(!(await p.$(".growing")) && await moving() === 0, "then everything is still");
    const slow = await p.evaluate(sel => new Promise(res => { let last = performance.now(), t0 = last, gaps = []; document.querySelector(sel).click(); const f = now => { gaps.push(now - last); last = now; if (now - t0 < 600) requestAnimationFrame(f); else res({ frames: gaps.length, worst: Math.max(...gaps) }); }; requestAnimationFrame(f); }), plant("c1n3"));
    ok(slow.frames >= 12 && slow.worst < 300, `opening a note with 540 markers stays smooth (${slow.frames} frames in 0.6s, longest ${slow.worst.toFixed(0)} ms)`);
    await ctx.close();
    const calm = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    await openMap(calm.p);
    const still = () => calm.p.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.closest?.("#mapView, .mapmini")).length);
    const n = await still(); await calm.p.evaluate(sel => document.querySelector(sel).click(), plant("c1n3"));
    ok(n === 0 && await still() === 0, "with reduced motion nothing moves at all");
    await calm.ctx.close();
  },

  async "contrast in light and dark, several themes"(b) {
    for (const scheme of ["light", "dark"]) {
      const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: scheme }, smallData());
      await openMap(p);
      const low = await p.evaluate(themes => {
        const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), bad = [];
        const rgb = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const lum = a => { const f = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(a[0]) + 0.7152 * f(a[1]) + 0.0722 * f(a[2]); };
        const over = (a, b, t) => a.slice(0, 3).map((v, i) => v * t + b[i] * (1 - t)), ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const css = (e, k) => rgb(getComputedStyle(e)[k]), view = document.querySelector("#mapView"), all = s => [...view.querySelectorAll(s)];
        // the brightest the sky gets, in its corners
        const night = [16, 12, 40], sky = [night, over([131, 56, 236], night, 0.26), over([46, 196, 182], night, 0.18)];
        for (const t of themes) {
          document.documentElement.setAttribute("data-palette", t);
          const need = (what, a, bs, min) => { const r = Math.min(...bs.map(b => ratio(a, b))); if (r < min) bad.push(`${t}: ${what} ${r.toFixed(2)}`); };
          const words = (e, k) => sky.map(b => over(css(e, k), b, css(e, k)[3] / 255));
          sky.forEach((b, i) => { need("a note's name", words(all(".mapnote-name")[0], "color")[i], [b], 4.5); need("a course's name", words(all(".maplabel")[0], "color")[i], [b], 4.5); });
          all(".mapmark").forEach(m => need(`${m.dataset.type} star, ${m.dataset.mastery}`, css(m, "borderTopColor"), sky, 3));
          all(".mapcon").forEach(g => { const l = g.querySelector(".lit"); if (l) need("a learned stretch", css(l, "stroke"), sky, 3); });
          const card = [css(all(".mapside")[0], "backgroundColor")];
          for (const s of [".mapnext p", ".mapnext small", ".mapnext > span", ".mcc", ".mcc em", ".mlegend", ".mstats small", ".mdone small"]) { const e = all(s)[0]; if (e) need(s, css(e, "color"), card, 4.5); }
        }
        return [...new Set(bad)];
      }, ["", "paper", "slate", "library", "lake", "honey", "halloween", "spring", "lunar", "winter"]);
      ok(!low.length, `${scheme}: stars, names and the column stand out in every theme, white and black courses too${low.length ? "\n      " + low.slice(0, 8).join("\n      ") : ""}`);
      ok(await p.evaluate(() => getComputedStyle(document.querySelector("#mapCanvas")).backgroundColor === "rgb(16, 12, 40)"), `${scheme}: the sky is night`);
      await ctx.close();
    }
  }
};

(async () => {
  const b = await chromium.launch();
  // the one that counts frames has the machine to itself; the rest share it
  await checks.motion(b);
  const rest = Object.entries(checks).filter(([name]) => name !== "motion");
  await Promise.all(rest.map(([name, run]) => run(b).catch(e => ok(false, `${name}: ${e.message}\n${e.stack.split("\n").filter(l => /map\.cjs/.test(l)).join("\n")}`))));
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nPASS: the learning map");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
