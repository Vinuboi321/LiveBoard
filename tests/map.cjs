/* The learning map in the real app, headless, with 540 markers in 45 notes across 3 courses: it opens quickly and
   shows every marker; open markers are split from settled ones; tapping a cluster glides into it and tapping a star
   jumps to that marker in its note (mouse, touch and Pencil); the look-at-next list and the note's own list jump too;
   the keyboard reaches everything with one tab stop (arrows, Enter, Escape steps out); a course zooms to its region;
   it fits a 390px phone with 44px controls; no WCAG A/AA problems on the map in light and dark. Screenshots go to /tmp.
   Part of `npm test`. */
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

/** The seed, with two stars of Cell membrane made the most pressing, so they're 1 and 2 on the trail and share a cluster. */
function pairedData() {
  const d = seedData();
  for (const id of ["m-c0n0-1", "m-c0n0-2"]) Object.assign(d.markers.find(m => m.id === id), { mastery: 0, type: "question", understanding: "unresolved", due: Date.now() - 3 * 86400000, closedAt: null });
  return d;
}
/** The look-at-next badges showing on the map, with their screen boxes (a badge is centred on its star and sized in
    screen pixels, so its box comes from its computed size). */
const badges = p => p.evaluate(() => [...document.querySelectorAll(".mapmark[data-next]")].map(m => {
  const cs = getComputedStyle(m, "::before"), r = m.getBoundingClientRect(), on = !!m.closest(".mapnote.on");
  const w = parseFloat(cs.width), h = parseFloat(cs.height), cx = on ? r.right : r.left + r.width / 2, cy = on ? r.top : r.top + r.height / 2;
  return { id: m.dataset.m, note: m.closest(".mapnote").dataset.note, shown: cs.display !== "none" && cs.content !== "none" && cs.content !== '""', text: cs.content.replace(/"/g, ""), on, x: cx - w / 2, y: cy - h / 2, w, h };
}).filter(b => b.shown));
const apart = bs => bs.every((a, i) => bs.slice(i + 1).every(b => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));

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

async function seeded(b, opts, data = seedData()) {
  const ctx = await b.newContext({ serviceWorkers: "block", reducedMotion: "reduce", ...opts });
  await ctx.addInitScript(day => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); }, day);
  const p = await ctx.newPage();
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
/** The screen centre of a marker or cluster, in page coordinates. */
const centre = (p, sel) => p.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const axeRun = async (p, label) => {
  if (!await p.evaluate(() => !!window.axe)) await p.addScriptTag({ content: axe });
  const v = await p.evaluate(async () => (await axe.run("#mapView", { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(v => `${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 2).map(n => n.target.join(" ")).join(" | ")}`));
  ok(!v.length, `${label}: no WCAG A/AA problems on the map${v.length ? "\n      " + v.join("\n      ") : ""}`);
};

(async () => {
  const b = await chromium.launch();
  const data = seedData();
  const openCount = data.markers.filter(m => !m.closedAt && (m.understanding === "unresolved" || m.mastery < 2)).length;

  // ---------- desktop, mouse ----------
  {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    const ms = await openMap(p);
    ok(ms < 1500, `the map opens with 540 markers in ${ms.toFixed(0)} ms`);
    ok((await p.$$("#mapView .mapmark")).length === 540 && (await p.$$("#mapView .mapnote")).length === 45 && (await p.$$("#mapView .mapregion")).length === 3, "every marker, note and course is on the map");
    ok((await p.$$('#mapView .mapmark[data-state="open"]')).length === openCount, `open markers are told apart from settled ones (${openCount} open)`);
    ok(/540 markers in 45 notes/.test(await p.textContent(".mapsum")) && /%/.test(await p.textContent(".mringin b")), "the summary and the overall ring are there");
    ok((await p.$$(".mapnext-item")).length === 5 && (await p.$$(".mapmark[data-next]")).length === 5 && !!(await p.$(".maptrail")), "five markers to look at next, numbered on the map with a trail");
    ok(await p.evaluate(() => { const c = document.querySelector("#mapCanvas").getBoundingClientRect(); return [...document.querySelectorAll(".mapnote")].every(n => { const r = n.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1; }); }), "the whole map fits the stage when it opens");
    await p.screenshot({ path: "/tmp/map-1280-light.png" });

    // a course zooms to its region; Escape steps back out
    await p.click('.mcourse[data-c="chem"]');
    ok(await p.getAttribute('.mcourse[data-c="chem"]', "aria-pressed") === "true" && !!(await p.$('.mapregion.picked[data-course="chem"]')) && (await p.$$(".mapnote.dim")).length === 30, "a course zooms to its region and quiets the rest");
    await p.keyboard.press("Escape");
    ok(!!(await p.$("#mapView")) && !(await p.$(".mapregion.picked")), "Escape steps back to the whole map first");

    // hover says what a cluster is; a click glides in, then a click on a star jumps to it in its note
    const n0 = await centre(p, '.mapnote[data-note="c0n0"] .mapnote-hit');
    await p.mouse.move(n0.x, n0.y);
    ok(/Cell membrane/.test(await p.textContent("#mapTip")) && await p.isVisible("#mapTip"), "pointing at a cluster names its note");
    const k0 = await p.evaluate(() => +getComputedStyle(document.querySelector("#mapWorld")).getPropertyValue("--k"));
    await p.mouse.click(n0.x, n0.y);
    await p.waitForSelector('.mapnote.on[data-note="c0n0"]');
    const k1 = await p.evaluate(() => +getComputedStyle(document.querySelector("#mapWorld")).getPropertyValue("--k"));
    ok(k1 > k0 * 2, `tapping a cluster glides into it (zoom ${k0.toFixed(2)} → ${k1.toFixed(2)})`);
    ok(await p.getAttribute("#mapSide", "data-panel") === "note" && /Cell membrane/.test(await p.textContent("#mapSide")) && (await p.$$("#mapSide .mapitem")).length === 12, "the column lists that note's markers, open then settled");
    ok(await p.evaluate(() => !document.querySelector('.mapnote[data-note="c0n0"] .mapnote-marks').inert && document.querySelector('.mapnote[data-note="c0n1"] .mapnote-marks').inert), "only the open note's stars can be reached");
    const target = "m-c0n0-4", t = await centre(p, `.mapmark[data-m="${target}"]`);
    await p.mouse.move(t.x, t.y);
    ok(/Idea 5 of Biology topic 1/.test(await p.textContent("#mapTip")), "pointing at a star shows its words");
    await p.mouse.click(t.x + 3, t.y + 2); // a little off centre still finds it
    await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")), "tapping a star jumps to that marker in its note");
    ok(await holds(p, target), "and the note it opens holds that marker");
    await ctx.close();
  }

  // ---------- keyboard and screen reader ----------
  {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
    await openMap(p);
    ok(await p.evaluate(() => document.activeElement?.id === "mapClose"), "the map opens with focus on Close");
    ok(await p.evaluate(() => document.querySelectorAll("#mapCanvas [tabindex='0']").length === 1), "the map is one tab stop, not 585");
    ok(await p.evaluate(() => [...document.querySelectorAll(".mapnote-hit")].every(b => /markers?: \d+ open/.test(b.getAttribute("aria-label")))) && await p.evaluate(() => /^Question: |^Note: |^Explain: |^Math: |^Visual: |^Link: |^Reminder: /.test(document.querySelector(".mapmark").getAttribute("aria-label"))), "clusters and stars have names a screen reader can say");
    await p.focus("#mapCanvas [tabindex='0']");
    const first = await p.evaluate(() => document.activeElement.closest(".mapnote").dataset.note);
    await p.keyboard.press("ArrowRight");
    const second = await p.evaluate(() => document.activeElement.closest(".mapnote")?.dataset.note);
    ok(second && second !== first && await p.evaluate(() => document.querySelectorAll("#mapCanvas [tabindex='0']").length === 1), "arrow keys move between clusters, keeping one tab stop");
    await p.keyboard.press("Enter");
    await p.waitForSelector(".mapnote.on");
    ok(await p.evaluate(() => document.activeElement?.classList.contains("mapmark") && document.activeElement.closest(".mapnote").classList.contains("on")), "Enter looks inside and puts focus on its first star");
    ok(/marker/.test(await p.textContent("#mapLive")), "the change is announced");
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowRight");
    ok(await p.evaluate(() => document.activeElement?.classList.contains("mapmark")), "arrow keys move between the stars inside");
    await p.keyboard.press("Escape");
    ok(!(await p.$(".mapnote.on")) && await p.evaluate(n => document.activeElement?.closest(".mapnote")?.dataset.note === n, second) && !!(await p.$("#mapView")), "Escape steps out of the note and back onto its cluster");
    await p.keyboard.press("Enter"); await p.waitForSelector(".mapnote.on");
    const id = await p.evaluate(() => document.activeElement.dataset.m);
    await p.keyboard.press("Enter");
    await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, id), "Enter on a star jumps to that marker in its note");
    ok(!(await p.$(".mws .detached, .mws [class*='source']")) && !/Source removed/.test(await p.textContent(".mws")), "and its card is the marker itself, still in place");
    // the look-at-next list jumps too
    await home(p); await openMap(p);
    const nid = await p.getAttribute(".mapnext-item", "data-m");
    await p.focus(".mapnext-item"); await p.keyboard.press("Enter");
    await p.waitForSelector(".mws");
    ok(await holds(p, nid), "the first marker to look at next opens in its note");
    await home(p); await openMap(p);
    ok(/540 markers in 45 notes/.test(await p.textContent(".mapsum")), "opening markers from the map leaves every one of them on it");
    await axeRun(p, "1280px dark");
    await p.screenshot({ path: "/tmp/map-1280-dark.png" });
    await p.keyboard.press("Escape");
    await p.waitForSelector("#mapView", { state: "detached" });
    ok(true, "Escape at the whole map closes it");
    await ctx.close();
  }

  // ---------- phone, touch (and Pencil, which arrives as the same pointer events) ----------
  for (const scheme of ["light", "dark"]) {
    const { ctx, p } = await seeded(b, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
    await openMap(p);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390 && document.querySelector("#mapView").scrollWidth <= 390), `390px ${scheme}: nothing spills sideways`);
    const small = await p.evaluate(() => [...document.querySelectorAll("#mapView .mapzoom button, #mapView .mapclose, #mapView .mcourse, #mapView .mapnext-item")].filter(b => { const r = b.getBoundingClientRect(); return r.height < 44 && r.width > 0; }).map(b => b.className || b.textContent));
    ok(!small.length, `390px ${scheme}: the map's controls are at least 44px tall${small.length ? " (" + small.join(", ") + ")" : ""}`);
    await p.screenshot({ path: `/tmp/map-390-${scheme}.png` });
    if (scheme === "light") {
      // pinch: two fingers apart zoom in around their midpoint
      const k0 = await p.evaluate(() => +getComputedStyle(document.querySelector("#mapWorld")).getPropertyValue("--k"));
      await p.evaluate(() => {
        const c = document.querySelector("#mapCanvas"), r = c.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const ev = (type, id, x) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: cy, bubbles: true, isPrimary: id === 1 }));
        ev("pointerdown", 1, cx - 20); ev("pointerdown", 2, cx + 20);
        for (let i = 1; i <= 6; i++) { ev("pointermove", 1, cx - 20 - i * 12); ev("pointermove", 2, cx + 20 + i * 12); }
        ev("pointerup", 1, cx - 92); ev("pointerup", 2, cx + 92);
      });
      const k1 = await p.evaluate(() => +getComputedStyle(document.querySelector("#mapWorld")).getPropertyValue("--k"));
      ok(k1 > k0 * 2, `a pinch zooms in (${k0.toFixed(2)} → ${k1.toFixed(2)})`);
      ok(!(await p.$(".mapnote.on")), "and a pinch is not mistaken for a tap");
      await p.click("[data-zoom='fit']");
    }
    // a tap glides into the cluster, a Pencil tap on a star jumps
    const n0 = await centre(p, '.mapnote[data-note="c0n0"] .mapnote-hit');
    await p.touchscreen.tap(n0.x, n0.y);
    await p.waitForSelector('.mapnote.on[data-note="c0n0"]');
    ok(await p.isVisible("#mapBack"), `390px ${scheme}: a tap looks inside a cluster, with a way back`);
    await p.screenshot({ path: `/tmp/map-390-${scheme}-note.png` });
    if (scheme === "dark") await axeRun(p, "390px dark, inside a note");
    const t = await centre(p, '.mapmark[data-m="m-c0n0-2"]');
    await p.evaluate(({ x, y }) => {
      const c = document.querySelector("#mapCanvas");
      for (const type of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "pen", clientX: x, clientY: y, bubbles: true, isPrimary: true, pressure: type === "pointerdown" ? 0.5 : 0 }));
    }, t);
    await p.waitForSelector(".mws");
    ok(!(await p.$("#mapView")) && await holds(p, "m-c0n0-2"), `390px ${scheme}: an Apple Pencil tap on a star jumps to it in its note`);
    await ctx.close();
  }

  // ---------- two look-at-next stars in one cluster ----------
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const { ctx, p } = await seeded(b, { viewport: { width: w, height: h }, hasTouch: w < 500, colorScheme: "light" }, pairedData());
    await openMap(p);
    const order = await p.$$eval(".mapnext-item", xs => xs.map(x => x.dataset.m));
    ok(order[0] === "m-c0n0-1" && order[1] === "m-c0n0-2" || order[0] === "m-c0n0-2" && order[1] === "m-c0n0-1", `${w}px: the two most pressing stars share a cluster and lead the trail`);
    const all = await badges(p), mine = all.filter(x => x.note === "c0n0");
    ok(mine.length === 1 && mine[0].text === "1·2", `${w}px: on the whole map their cluster shows one badge reading 1·2 (${mine.map(x => x.text).join(", ")})`);
    ok(all.length >= 3 && apart(all), `${w}px: no two look-at-next badges overlap on the whole map`);
    await p.screenshot({ path: `/tmp/map-next-pair-${w}.png` });
    const n0 = await centre(p, '.mapnote[data-note="c0n0"] .mapnote-hit');
    if (w < 500) await p.touchscreen.tap(n0.x, n0.y); else await p.mouse.click(n0.x, n0.y);
    await p.waitForSelector('.mapnote.on[data-note="c0n0"]');
    await p.waitForTimeout(700);
    const inside = (await badges(p)).filter(x => x.on).sort((a, b) => a.text.localeCompare(b.text));
    ok(inside.map(x => x.text).join() === "1,2" && apart(inside), `${w}px: inside the note each star carries its own number, apart`);
    await ctx.close();
  }

  // ---------- light, axe ----------
  {
    const { ctx, p } = await seeded(b, { viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    await openMap(p);
    await axeRun(p, "1280px light");
    await p.click('.mapnote[data-note="c1n2"] .mapnote-hit', { force: true });
    await p.waitForSelector(".mapnote.on");
    await axeRun(p, "1280px light, inside a note");
    await p.screenshot({ path: "/tmp/map-1280-light-note.png" });
    await ctx.close();
  }

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nPASS: the learning map");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
