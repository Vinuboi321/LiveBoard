/* The learning map (an ink garden: a plant for each note, a hill for each course) in the real app, headless. With 540
   markers it opens quickly and shows them all; tapping a plant walks up to it and tapping a marker opens it in its note
   (mouse, touch and Pencil); the bubble goes straight to what to look at next; drag, pinch, scroll and the zoom buttons
   work and there's a way back; the keyboard goes through courses, notes and markers in order from one tab stop. Nothing is
   clipped, covered or overlapping from 1280px to a phone on its side; plants keep their places when markers change; the
   empty garden, reduced motion, contrast in several themes with awkward course colours, and WCAG A/AA.
   Screenshots go to /tmp. Part of `npm test`. */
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

/** The camera, read back from the page. */
const cam = p => p.evaluate(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector("#mapWorld")).transform); return { k: m.a, x: m.e, y: m.f }; });
const plant = id => `#mapView .mapnote[data-note="${id}"] .mapnote-hit`;
/** What's wrong with how things sit on screen: names, seals and labels that run into each other or off the sides, a title row
    that spills, or anything from the page behind showing through. */
const layoutFaults = p => p.evaluate(() => {
  const out = [], W = innerWidth, H = innerHeight, box = e => e.getBoundingClientRect();
  const words = e => { const r = document.createRange(); r.selectNodeContents(e); const c = r.getBoundingClientRect(), b = box(e); return { left: c.left, right: c.right, top: c.top, bottom: Math.min(c.bottom, b.bottom) }; };
  const hit = (a, b, g = 0.5) => a.left < b.right - g && b.left < a.right - g && a.top < b.bottom - g && b.top < a.bottom - g;
  const names = [...document.querySelectorAll("#mapWorld .mapnote-name")].map(e => [e.textContent, words(e)]), labels = [...document.querySelectorAll("#mapWorld .maphill-label")].map(e => [e.textContent, words(e)]);
  const seals = [...document.querySelectorAll("#mapWorld .mapmark")].map(e => [e.dataset.m, box(e), e.closest(".mapnote").dataset.note]);
  const all = [...names, ...labels];
  all.forEach(([n, r], i) => { if (r.left < -0.5 || r.right > W + 0.5) out.push(`"${n}" runs off the side`); for (let j = 0; j < i; j++) if (hit(r, all[j][1])) out.push(`"${n}" runs into "${all[j][0]}"`); for (const [m, s] of seals) if (hit(r, s, 2)) out.push(`"${n}" runs into ${m}`); });
  for (const [m, s] of seals) if (s.left < 0 || s.right > W) out.push(`${m} is off the side`);
  const head = document.querySelector(".maphead"), parts = [...head.querySelectorAll("h2, .mapsum, .mapbubble, .mapback, .mapzoom, .mapclose")].filter(e => box(e).width > 1 && getComputedStyle(e).visibility !== "hidden").map(e => [e.className || "title", box(e)]);
  parts.forEach(([n, r], i) => { if (r.left < 0 || r.right > W || r.bottom > box(head).bottom + 1) out.push(`${n} spills out of the title row`); for (let j = 0; j < i; j++) if (hit(r, parts[j][1], 1)) out.push(`${n} runs into ${parts[j][0]}`); });
  const top = box(document.querySelector("#mapView")).top;
  for (let y = top + 6; y < H - 40; y += 24) for (const x of [2, 20, W / 2, W - 20, W - 3]) { const e = document.elementFromPoint(x, y); if (!e?.closest("#mapView")) out.push(`${e?.className || e?.id || e?.tagName} covers the map at ${x},${y | 0}`); }
  // nothing lies over a name that's on screen (the old map's key once covered a course's)
  const stage = box(document.querySelector("#mapCanvas"));
  for (const [n, r] of all) if (r.top >= stage.top && r.bottom <= stage.bottom) for (const x of [r.left + 2, (r.left + r.right) / 2, r.right - 2]) if (!document.elementFromPoint(x, (r.top + r.bottom) / 2)?.closest("#mapCanvas, .devdot" /* only on a developer's machine */)) out.push(`something covers "${n}"`);
  if (document.documentElement.scrollWidth > W) out.push("the page scrolls sideways");
  return [...new Set(out)];
});
const clean = async (p, label) => { const f = await layoutFaults(p); ok(!f.length, `${label}: nothing overlaps, clips or hides${f.length ? "\n      " + f.slice(0, 6).join("\n      ") : ""}`); };

const checks = {
  async "desktop, mouse, 540 markers"(b) {
    const data = seedData(), openCount = data.markers.filter(m => !m.closedAt && (m.understanding === "unresolved" || m.mastery < 2)).length;
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    ok((await p.$$(".mapmini .mapnote")).length >= 8 && (await p.$$(".mapmini .mapsun")).length === 1 && !(await p.$(".mapmini button")), "the home page shows a small garden");
    const ms = await openMap(p);
    ok(ms < 1500, `the map opens with 540 markers in ${ms.toFixed(0)} ms`);
    ok((await p.$$("#mapView .mapmark")).length === 540 && (await p.$$("#mapView .mapnote")).length === 45 && (await p.$$("#mapView .mapcourse")).length === 3, "every marker, note and course is on the map");
    ok((await p.$$('#mapView .mapmark[data-state="open"]')).length === openCount, `open markers are told apart from settled ones (${openCount} open)`);
    ok(new RegExp(`540 markers in 45 notes, ${openCount} still open`).test(await p.textContent("#mapSum")), "the summary counts them");
    ok(await p.evaluate(() => { const n = [...document.querySelectorAll("#mapView .mapmark[data-next]")]; return n.map(x => x.dataset.next).sort().join("") === "12345" && new Set(n.map(x => x.closest(".mapnote").dataset.note)).size === 5 && document.querySelector("#mapView .mapbubble").dataset.m === n.find(x => x.dataset.next === "1").dataset.m; }), "five to look at next, each on its own plant, the first in the bubble");
    ok(await p.evaluate(() => [...document.querySelectorAll("#mapView .mapnote")].every(n => { const c = document.querySelector("#mapCanvas").getBoundingClientRect(), r = n.querySelector(".mapnote-hit").getBoundingClientRect(); return r.top >= c.top - 1 && r.bottom <= c.bottom + 1; })), "45 notes all fit a laptop screen");
    await clean(p, "1280px, 45 notes");
    await p.screenshot({ path: "/tmp/map-1280-light.png" });
    await axeRun(p, "1280px light");

    // pointing says what's there; a click walks up to the plant, then a click on a marker opens it
    const n0 = await centre(p, plant("c0n0")), was = await cam(p);
    await p.mouse.move(n0.x, n0.y);
    ok(await p.isVisible("#mapTip"), "pointing at a plant says what it is");
    await p.mouse.click(n0.x, n0.y);
    await p.waitForSelector('.mapnote.on[data-note="c0n0"]', { state: "attached" });
    ok((await cam(p)).k > was.k * 2, "tapping a plant zooms in to it");
    ok(await p.textContent("#mapTitle") === "Cell membrane" && (await p.$$(".mapnote.on .mapwords")).length === 12, "every marker in it can be read");
    ok(await p.evaluate(() => document.querySelectorAll("#mapView .mapnote-marks:not([inert])").length === 1), "only the open note's markers can be reached");
    await axeRun(p, "1280px light, inside a note");
    await p.click("#mapBack");
    ok(!(await p.$(".mapnote.on")) && JSON.stringify(await cam(p)) === JSON.stringify(was), "Whole map goes back to where it was");

    // scroll, buttons and drag
    await p.mouse.move(640, 500); await p.mouse.wheel(0, -300); await p.waitForTimeout(50);
    ok((await cam(p)).k > was.k * 1.3, "scrolling zooms in");
    const a = await cam(p);
    await p.mouse.down(); await p.mouse.move(560, 450, { steps: 4 }); await p.mouse.up();
    const d = await cam(p);
    ok(Math.abs(d.x - a.x + 80) < 2 && Math.abs(d.y - a.y + 50) < 2 && !(await p.$(".mapnote.on")), "dragging moves the map and isn't taken for a tap");
    await p.click('[data-zoom="in"]'); ok((await cam(p)).k > d.k, "the + button zooms in");
    await p.click('[data-zoom="out"]'); await p.click('[data-zoom="out"]'); ok((await cam(p)).k < d.k, "the − button zooms out");
    await p.click('[data-zoom="fit"]'); ok(JSON.stringify(await cam(p)) === JSON.stringify(was), "the last button shows the whole map again");

    await p.click(plant("c0n0"), { force: true }); await p.waitForSelector(".mapnote.on", { state: "attached" });
    const target = "m-c0n0-4", t = await centre(p, `#mapView .mapmark[data-m="${target}"]`);
    await p.mouse.click(t.x + 5, t.y + 4);
    await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, target), "tapping a marker opens it in its note");
    await home(p); await openMap(p);
    const next = await p.getAttribute("#mapView .mapbubble", "data-m");
    await p.click("#mapView .mapbubble"); await p.waitForSelector(".mws");
    ok(await holds(p, next), "the bubble goes straight to the marker to look at next");
    await home(p); await openMap(p);
    ok(/540 markers in 45 notes/.test(await p.textContent("#mapSum")), "opening markers from the map leaves every one of them on it");
    await ctx.close();
  },

  async "keyboard and screen reader"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
    await openMap(p);
    const at = () => p.evaluate(() => { const e = document.activeElement; return e.dataset.m || e.closest(".mapnote")?.dataset.note || e.id; }), stops = () => p.evaluate(() => document.querySelectorAll("#mapCanvas [tabindex='0']").length);
    ok(await at() === "mapClose", "the map opens with focus on Close");
    ok(await stops() === 1, "the garden is one tab stop, not 585");
    ok(await p.evaluate(() => [...document.querySelectorAll("#mapView .mapnote-hit")].every(b => /markers?: \d+ open/.test(b.getAttribute("aria-label"))) && [...document.querySelectorAll("#mapView .mapmark")].every(m => /^(Question|Writing|Explanation|Math|Visual|Link|Reminder): .+(unsure|getting it|mastered|closed out).* In .+\.$/.test(m.getAttribute("aria-label"))) && [...document.querySelectorAll("#mapView .mapcourse")].every(c => c.getAttribute("role") === "group" && /, 15 notes$/.test(c.getAttribute("aria-label")))), "courses, plants and markers have names a screen reader can say");
    const order = await p.evaluate(() => [...document.querySelectorAll("#mapView .mapcourse")].map(c => [...c.querySelectorAll(".mapnote")].map(n => n.dataset.note)));
    const key = async k => { await p.keyboard.press(k); return at(); };
    await p.focus("#mapCanvas [tabindex='0']");
    ok(await at() === order[0][0], "it starts at the first note of the first course");
    ok(await key("ArrowRight") === order[0][1] && await key("ArrowRight") === order[0][2] && await key("ArrowLeft") === order[0][1], "left and right go note by note, in order");
    ok(await key("ArrowDown") === order[1][0] && await key("ArrowDown") === order[2][0] && await key("ArrowUp") === order[1][0], "up and down go course by course");
    ok(await key("End") === order[2][14] && await key("Home") === order[0][0] && await stops() === 1, "Home and End go to the ends, still one tab stop");
    await key("ArrowRight");
    const seals = await p.evaluate(id => [...document.querySelectorAll(`#mapView .mapnote[data-note="${id}"] .mapmark`)].map(m => m.dataset.m), order[0][1]);
    ok(await key("Enter") === seals[0], "Enter opens the note on the marker to look at first");
    ok(/12 markers/.test(await p.textContent("#mapLive")), "and says so");
    ok(await key("ArrowDown") === seals[1] && await key("ArrowRight") === seals[2] && await key("ArrowUp") === seals[1] && await key("End") === seals[11], "arrows go through its markers in order");
    await axeRun(p, "1280px dark, inside a note");
    ok(await key("Escape") === order[0][1] && !(await p.$(".mapnote.on")), "Escape goes back to the plant");
    await key("Enter");
    await p.keyboard.press("Enter"); await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, seals[0]) && !/Source removed/.test(await p.textContent(".mws")), "Enter on a marker opens it in its note, still in place");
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
    await clean(p, "390px, 45 notes");
    const little = await p.evaluate(() => [...document.querySelectorAll("#mapView :is(.mapzoom button, .mapclose, .mapbubble)")].filter(b => { const r = b.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).map(b => b.className || b.dataset.zoom));
    ok(!little.length, `390px: the controls are at least 44px${little.length ? " (" + little + ")" : ""}`);
    await p.screenshot({ path: "/tmp/map-390-light.png" });
    // fingers, sent as the browser would
    const fingers = (kind, steps) => p.evaluate(([kind, steps]) => {
      const c = document.querySelector("#mapCanvas"), r = c.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: cx + x, clientY: cy + y, bubbles: true, isPrimary: id === 1 }));
      const ids = kind === "pinch" ? [1, 2] : [1], pos = (id, i) => kind === "pinch" ? [(id === 1 ? -1 : 1) * (20 + i * 12), 0] : [0, -i * 20];
      for (const id of ids) ev("pointerdown", id, ...pos(id, 0));
      for (let i = 1; i <= steps; i++) for (const id of ids) ev("pointermove", id, ...pos(id, i));
      for (const id of ids) ev("pointerup", id, ...pos(id, steps));
    }, [kind, steps]);
    const c0 = await cam(p); await fingers("drag", 6); const c1 = await cam(p);
    ok(c1.y < c0.y - 60 && c1.k === c0.k, "a finger drags a long garden along");
    await fingers("pinch", 6);
    ok((await cam(p)).k > c1.k * 2 && !(await p.$(".mapnote.on")), "a pinch zooms in, and isn't taken for a tap");
    await p.click("[data-zoom='fit']");
    ok(await p.evaluate(() => { const c = document.querySelector("#mapCanvas").getBoundingClientRect(); return [...document.querySelectorAll("#mapView .mapnote-hit")].every(n => { const r = n.getBoundingClientRect(); return r.top >= c.top - 1 && r.bottom <= c.bottom + 1; }); }), "the last zoom button shows all 45 plants at once");
    // at that size every seal is tiny: a tap right on one opens its plant, not the marker
    const s = await centre(p, '#mapView .mapmark[data-m="m-c0n0-2"]');
    await p.touchscreen.tap(s.x, s.y);
    await p.waitForSelector(".mapnote.on", { state: "attached" });
    ok(await p.isVisible("#mapBack"), "a tap on a small seal opens its plant first, with a way back");
    await p.click("#mapBack"); await p.click(plant("c0n0"), { force: true }); await p.waitForSelector('.mapnote.on[data-note="c0n0"]', { state: "attached" });
    ok(await p.evaluate(() => [...document.querySelectorAll(".mapnote.on .mapmark")].every(m => { const r = m.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth; }) && [...document.querySelectorAll(".mapnote.on .mapwords")].every(m => { const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), "every marker in it is at least 44px and its words are on screen");
    await axeRun(p, "390px, inside a note");
    await p.screenshot({ path: "/tmp/map-390-light-note.png" });
    const t = await centre(p, '.mapnote.on .mapmark[data-next], .mapnote.on .mapmark'), id = await p.getAttribute(".mapnote.on .mapmark", "data-m");
    await p.evaluate(({ x, y }) => { for (const type of ["pointerdown", "pointerup"]) document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "pen", clientX: x, clientY: y, bubbles: true, isPrimary: true })); }, t);
    await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, id), "an Apple Pencil tap on a marker opens it in its note");
    await ctx.close();
  },

  async "every size, awkward notes"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" }, smallData());
    for (const [w, h] of [[1280, 800], [1032, 1376], [834, 1194], [761, 1000], [390, 844], [320, 568], [667, 375], [932, 430], [507, 1194]]) {
      await p.setViewportSize({ width: w, height: h }); await openMap(p);
      await clean(p, `${w}×${h}`);
      if (w === 1280) {
        ok(await p.evaluate(() => { const b = document.querySelector("#mapWorld > .mapbubble")?.getBoundingClientRect(); return !!b && b.left >= 0 && b.top >= 70 && [...document.querySelectorAll("#mapWorld .mapmark")].every(m => { const r = m.getBoundingClientRect(); return r.right < b.left || r.left > b.right || r.top > b.bottom - 2 || r.bottom < b.top; }); }), "with a few notes the bubble hangs in the sky, over its plant and nothing else");
        ok(await p.evaluate(() => { const names = [...document.querySelectorAll("#mapWorld .mapnote-name")].map(n => n.textContent); return names.includes("Untitled note") && names.filter(n => n === "Notes").length === 2 && !!document.querySelector('#mapWorld .mapcourse[data-course=""]'); }), "missing and repeated titles, and notes with no course, all have a plant");
      }
      for (const id of ["s0", "s9"]) {
        await p.evaluate(sel => document.querySelector(sel).click(), plant(id)); await p.waitForSelector(".mapnote.on", { state: "attached" });
        const seen = await p.evaluate(() => { const c = document.querySelector("#mapCanvas").getBoundingClientRect(), m = document.querySelector(".mapnote.on .mapmark").getBoundingClientRect(); return m.top >= c.top && m.bottom <= c.bottom && m.width >= 44; });
        const f = await p.evaluate(() => { const w = [...document.querySelectorAll(".mapnote.on .mapwords")].map(e => e.getBoundingClientRect()); return w.some((a, i) => a.left < 0 || a.right > innerWidth || w.some((b, j) => j < i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); });
        const head = await p.evaluate(() => {
          const out = [], parts = [...document.querySelectorAll(".maphead h2, #mapBack, .mapzoom button, #mapClose")].map(e => [e.dataset.zoom || e.id || "title", e.getBoundingClientRect(), e]), H = document.querySelector(".maphead").getBoundingClientRect();
          parts.forEach(([n, r, e], i) => {
            if (r.width < 40 || r.left < 0 || r.right > innerWidth || r.bottom > H.bottom + 1) out.push(`${n} doesn't fit`);
            if (e.id !== "mapTitle" && !e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push(`${n} is covered`);
            if (e.id === "mapBack" && (e.scrollWidth > e.clientWidth + 1 || r.height > 46)) out.push("Whole map wraps");
            for (let j = 0; j < i; j++) { const q = parts[j][1]; if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) out.push(`${n} is on ${parts[j][0]}`); }
          });
          return out;
        });
        ok(!head.length, `${w}×${h}: with ${id} open, its title, Whole map, the zoom buttons and Close each have their place${head.length ? ": " + head.join(", ") : ""}`);
        ok(seen && !f, `${w}×${h}: ${id} opens on its first marker, with room for every marker's words`);
        await p.keyboard.press("Escape");
      }
      await p.keyboard.press("Escape"); await p.waitForSelector("#mapView", { state: "detached" });
    }
    // turning the screen with the map open lays it out again
    await openMap(p); await p.setViewportSize({ width: 834, height: 1194 }); await p.waitForTimeout(200);
    await clean(p, "turned to 834×1194 while open");
    // a plant keeps its place when its markers are learned, closed out or removed
    const places = () => p.evaluate(() => [...document.querySelectorAll("#mapWorld .mapnote")].map(n => `${n.dataset.note} ${n.style.left} ${n.style.top}`).join("|"));
    const before = await places();
    await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const t = r.result.transaction("markers", "readwrite"), s = t.objectStore("markers"); s.openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; const m = c.value; m.mastery = 2; m.due = Date.now() + 9e8; if (/-3$/.test(m.id)) m.closedAt = Date.now(); c.update(m); c.continue(); }; t.oncomplete = () => { r.result.close(); res(); }; }; }));
    await p.reload(); await p.waitForSelector("#mapOpen"); await openMap(p);
    ok(await places() === before, "every plant keeps its place when its markers are learned or closed out");
    ok(/all settled/.test(await p.textContent("#mapSum")) && !(await p.$("#mapView .mapbubble, #mapView .mapno")) && !!(await p.$("#mapView .mapsun")), "with nothing left to look at, the sun is out and nothing nags");
    await ctx.close();
  },

  async "upright screens: seals big enough to make out, the sun in view, more below"(b) {
    for (const [w, h] of [[390, 844], [375, 667], [430, 932], [834, 1194]]) {
      const { ctx, p } = await seeded(b, { viewport: { width: w, height: h }, hasTouch: true, colorScheme: "light" });
      await openMap(p);
      await clean(p, `${w}×${h}, 45 notes`);
      const s = await p.evaluate(() => {
        const c = document.querySelector("#mapCanvas").getBoundingClientRect(), r = e => e.getBoundingClientRect(), all = [...document.querySelectorAll("#mapWorld .mapmark .wsseal")].filter(e => !e.closest("[data-closed]")).map(e => r(e).width);
        const sun = document.querySelector("#mapWorld .mapnote.next"), box = [...sun.querySelectorAll(".mapmark")].map(r), name = r(sun.querySelector(".mapnote-name"));
        const small = document.querySelector("#mapView .mapslot small"), rows = [...document.querySelectorAll("#mapWorld .mapnote")].map(n => r(n.querySelector(".mapmark")).top);
        return { least: Math.min(...all), sun: Math.min(...box.map(b => b.top)) >= c.top && name.bottom <= c.bottom, cut: small.scrollHeight > small.clientHeight + 1 || small.scrollWidth > small.clientWidth + 1, says: small.textContent, more: rows.some(t => t > name.bottom && t < c.bottom - 10) };
      });
      ok(s.least >= 17, `${w}×${h}: every seal is at least as big as in the approved picture (${s.least.toFixed(1)}px)`);
      ok(s.sun, `${w}×${h}: the plant with the sun is on screen, name and all`);
      ok(!s.cut, `${w}×${h}: the bubble says the whole note name (${s.says})`);
      ok(s.more, `${w}×${h}: the next row peeks in`);
      await p.screenshot({ path: `/tmp/map-upright-${w}.png` });
      await ctx.close();
    }
  },

  async "one course of nine notes, a phone on its side"(b) {
    const d = seedData(), keep = n => /^c0n[0-8]$/.test(n);
    const { ctx, p } = await seeded(b, { viewport: { width: 667, height: 375 }, hasTouch: true, colorScheme: "light" }, { courses: d.courses, notes: d.notes.filter(n => keep(n.id)), markers: d.markers.filter(m => keep(m.noteId)) });
    await openMap(p);
    await clean(p, "nine notes in one course at 667×375");
    await ctx.close();
  },

  async "nothing marked yet"(b) {
    const data = smallData(), gone = Date.now();
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" }, { ...data, markers: data.markers.map(m => ({ ...m, detachedAt: gone })) });
    for (const [w, h] of [[1280, 800], [834, 1194], [390, 844], [667, 375]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(() => document.querySelector("#mapOpen").click()); await p.waitForSelector(".mapempty");
      ok(await p.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), t = r(".mapempty h3"), b = r("#mapPlant"), s = r(".mapseed"), head = r(".maphead"); return b.bottom <= innerHeight && b.height >= 44 && t.top > head.bottom && s.top > head.bottom && !document.querySelector(".mapzoom"); }), `${w}×${h}: the empty garden shows a sprout and what to do`);
      if (w === 390) await axeRun(p, "the empty garden");
      await p.click("#mapPlant"); await p.waitForSelector("#mapView", { state: "detached" });
    }
    await ctx.close();
  },

  async "motion"(b) {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light", reducedMotion: "no-preference" });
    const moving = () => p.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.closest?.("#mapView")).length);
    await openMap(p);
    ok(await moving() > 0 && !!(await p.$(".growing")), "the plants grow in");
    await p.waitForTimeout(1900);
    const left = await moving();
    ok(!(await p.$(".growing")) && left <= 1, `then only the plant with the sun still sways (${left})`);
    // walk up to a plant and count frames on the way
    const slow = await p.evaluate(sel => new Promise(res => { let last = performance.now(), t0 = last, gaps = []; document.querySelector(sel).click(); const f = now => { gaps.push(now - last); last = now; if (now - t0 < 600) requestAnimationFrame(f); else res({ frames: gaps.length, worst: Math.max(...gaps) }); }; requestAnimationFrame(f); }), plant("c1n3"));
    ok(slow.frames >= 12 && slow.worst < 300, `zooming in with 540 markers stays smooth (${slow.frames} frames in 0.6s, longest ${slow.worst.toFixed(0)} ms)`);
    await ctx.close();
    const calm = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    await openMap(calm.p);
    const still = () => calm.p.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.closest?.("#mapView, .mapmini")).length);
    const n = await still(); await calm.p.evaluate(sel => document.querySelector(sel).click(), plant("c1n3"));
    ok(n === 0 && await still() === 0 && !(await calm.p.$(".glide")), "with reduced motion nothing moves at all");
    await calm.ctx.close();
  },

  async "contrast in light and dark, several themes"(b) {
    for (const scheme of ["light", "dark"]) {
      const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: scheme }, smallData());
      await openMap(p);
      const low = await p.evaluate(themes => {
        const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), probe = document.createElement("i"), bad = [];
        const rgb = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const lum = a => { const f = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(a[0]) + 0.7152 * f(a[1]) + 0.0722 * f(a[2]); };
        const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const val = (el, v) => { el.append(probe); probe.style.color = v; const r = rgb(getComputedStyle(probe).color); probe.remove(); return r; }, css = (e, k) => rgb(getComputedStyle(e)[k]);
        const view = document.querySelector("#mapView"), all = s => [...view.querySelectorAll(s)];
        for (const t of themes) {
          document.documentElement.setAttribute("data-palette", t);
          const hills = all(".maphill").map(h => css(h, "fill")), behind = [...hills, css(all(".mapsun")[0], "fill"), val(view, "var(--sky-top)"), val(view, "var(--sky-low)")];
          const need = (what, a, bs, min) => { const r = Math.min(...bs.map(b => ratio(a, b))); if (r < min) bad.push(`${t}: ${what} ${r.toFixed(2)}`); };
          need("names", css(all(".mapnote-name")[0], "color"), hills, 4.5);
          all(".mapcourse").forEach(c => { need("a course's name", css(c.querySelector(".maphill-label"), "color"), [val(c, "color-mix(in oklab, var(--soil) var(--hill), var(--paper))")], 4.5); need("a stem", css(c.querySelector(".mapstem"), "stroke"), behind, 3); });
          const say = all(".mapbubble")[0]; need("the bubble", css(say.querySelector("b"), "color"), [css(say, "backgroundColor")], 4.5); need("the bubble's small line", css(say.querySelector("small"), "color"), [css(say, "backgroundColor")], 4.5);
          all(".mapmark").forEach(m => need(`${m.dataset.type} seal, ${m.dataset.state}`, val(m, "var(--rim)"), behind, 3));
        }
        return [...new Set(bad)];
      }, ["", "paper", "slate", "library", "lake", "honey", "halloween", "spring", "lunar", "winter"]);
      ok(!low.length, `${scheme}: names, bubble, stems and seals stand out on every hill, white and black courses too${low.length ? "\n      " + low.slice(0, 6).join("\n      ") : ""}`);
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
