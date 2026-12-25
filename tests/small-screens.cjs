/* Home and the note on small screens, headless: the marker card keeps its editor and foot in every shape of window, the
   format bar is one row and a note starts in the top third of a phone, link tags never cover the words, a new student's
   dial leads with the first note, the latest marker's flag stays on the screen, and fingers get 44px.
   Part of `npm test`. ENGINE=webkit runs it in Safari's engine. */
const pw = require("playwright");
const lineTop = require("./helpers/top.cjs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const LONG = "The membrane decides what passes in and out of the cell, and it does so without spending energy whenever it can. ".repeat(13).trim(); // about 1,500 characters

async function open(b, width, height, { empty = false, ai = false, thread = false, title = "Membranes", course = "Biology", pilot = false } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: true, isMobile: true });
  await ctx.addInitScript(day => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); }, day);
  const p = lineTop(await ctx.newPage()); p.setDefaultTimeout(9000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route("**/api/marker", r => r.fulfill({ json: { ai } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(({ empty, thread, LONG, title, course }) => new Promise((res, rej) => {
    const now = Date.now(), r = indexedDB.open("liveboard");
    r.onsuccess = () => {
      const t = r.result.transaction(["courses", "notes", "markers"], "readwrite"), put = (s, o) => t.objectStore(s).put(o);
      for (const s of ["courses", "notes", "markers"]) t.objectStore(s).clear();
      put("courses", { id: "c", name: course, color: "#2EC4B6", updatedAt: now });
      if (!empty) {
        const mk = id => `<span data-marker="${id}">`, pin = id => `<span data-pin="${id}"></span>`;
        const n = (id, title, html, k) => put("notes", { id, courseId: "c", title, kind: "blank", doc: null, html, plain: title, createdAt: now - k * 1000, updatedAt: now, openedAt: now - k * 1000 });
        n("n1", title, `<p>${mk("m1")}The membrane decides what passes</span>${pin("m1")} in and out of the cell. Channels, pumps and carriers each move something different across it, and most of them only open when they are told to.</p><p>${mk("m2")}Osmosis is the movement of water</span>${pin("m2")} toward the side with more dissolved in it, which is why a cell in salt water shrinks and a cell in pure water swells.</p><p>${mk("m4")}Closed out words</span>${pin("m4")} stay readable.</p>`, 1);
        n("n2", "Transport", `<p>${mk("m3")}${LONG}</span>${pin("m3")}</p>`, 2);
        const m = (id, noteId, text, o = {}) => put("markers", { id, noteId, type: "question", text, thread: [], recallQ: "Why?", recallA: "Because", mastery: 0, due: now - 1000, ivl: 1, links: [], linkNoteId: null, closedAt: null, detachedAt: null, draft: null, createdAt: now - 9000, updatedAt: now, ...o });
        m("m1", "n1", "The membrane decides what passes", { linkNoteId: "n2", links: ["m3"], createdAt: now - 10, ...(thread ? { thread: [{ role: "user", text: "Explain this simpler", at: now }, { role: "marker", text: LONG.slice(0, 460), at: now }] } : {}) }); m("m2", "n1", "Osmosis is the movement of water", { linkNoteId: "n2" });
        m("m3", "n2", LONG); m("m4", "n1", "Closed out words", { closedAt: now - 5000, mastery: 2 });
      }
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }), { empty, thread, LONG, title, course });
  await p.reload(); await p.waitForSelector("#dial");
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function"); await p.waitForTimeout(600);
  if (pilot) await p.evaluate(() => { document.documentElement.dataset.pilot = ""; const f = document.createElement("button"); f.id = "feedbackBtn"; f.className = "btn feedbackbtn"; f.innerHTML = "<span>Feedback</span>"; document.querySelector(".top .searchbtn").before(f); }); // as src/pilot.ts adds it
  return { ctx, p };
}
const toNote = async (p, id, pin) => { await p.evaluate(id => { location.hash = "#note-" + id; }, id); await p.waitForSelector(`#editor .pin[data-pin="${pin}"]`); await p.waitForTimeout(500); };
/** Buttons whose full 44px square (as a finger would hit it) isn't theirs. Clipped by the window's edge is fine, and on a
    crowded top line so is stopping half way to the next button (tests/top-line.cjs). */
const small = (p, sel) => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.offsetWidth && !e.disabled).map(e => {
  const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const mine = (dx, dy) => { const X = x + dx, Y = y + dy; if (X < 1 || Y < 1 || X > innerWidth - 1 || Y > innerHeight - 1) return true; const t = document.elementFromPoint(X, Y); return t === e || e.contains(t); };
  const reach = (ux, uy) => { let n = 0; while (n < 30 && mine(ux * (n + 1), uy * (n + 1))) n++; return n; };
  const w = reach(1, 0) + reach(-1, 0) + 1, h = reach(0, 1) + reach(0, -1) + 1;
  const top = e.closest("header.top"), least = top ? Math.min(43, r.width + parseFloat(getComputedStyle(top).columnGap) - 1) : 43;
  return w < least || h < 43 ? `${e.id || e.dataset.cmd || e.dataset.color || String(e.className).split(" ")[0]} ${w}x${h}` : "";
}).filter(Boolean), sel);

async function card(b, width, height, note, pin, what) {
  const at = `${what} at ${width}x${height}`, { ctx, p } = await open(b, width, height);
  await toNote(p, note, pin);
  await p.evaluate(pin => document.querySelector(`#editor .pin[data-pin="${pin}"]`).click(), pin);
  await p.waitForSelector(".mws"); await p.waitForTimeout(700);
  const look = () => p.evaluate(() => {
    const c = document.querySelector(".mws").getBoundingClientRect(), body = document.querySelector(".mws .wsbody"), B = body.getBoundingClientRect(), more = document.querySelector("#mMore").getBoundingClientRect();
    const hit = r => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { on: c.top >= 0 && c.bottom <= innerHeight + 1 && c.left >= 0 && c.right <= innerWidth + 1, body: Math.round(Math.min(B.bottom, innerHeight) - Math.max(B.top, 0)), foot: !!hit(more)?.closest("#mMore"), tabs: [...document.querySelectorAll(".mws .wstabs button")].some(t => { const r = t.getBoundingClientRect(); return r.width && t.contains(hit(r)); }) };
  });
  const l = await look();
  ok(l.on, `the card is all on the screen, ${at}`);
  ok(l.body >= 90, `its editor has room, ${at} (${l.body}px)`);
  ok(l.foot, `its foot can be tapped, ${at}`);
  ok(l.tabs, `its tools can be tapped, ${at}`);
  // the writing box itself can be brought into view and used
  await p.evaluate(() => { [...document.querySelectorAll(".mws .wstabs button")].find(t => /Write/.test(t.textContent))?.click(); }); await p.waitForTimeout(400);
  const w = await p.evaluate(() => { const t = document.querySelector("#wDraft"); if (!t) return null; t.scrollIntoView({ block: "nearest" }); const r = t.getBoundingClientRect(), y = Math.max(r.top, document.querySelector(".mws .wsbody").getBoundingClientRect().top) + 16; return document.elementFromPoint(r.left + r.width / 2, y) === t; });
  ok(w === true, `the Write box can be reached, ${at}`);
  if (width < 600) { const s = await small(p, "#mClose"); ok(!s.length, `the card's close button takes a 44px tap, ${at}` + (s.length ? ": " + s : "")); }
  await ctx.close();
}

/** The low, wide card with an answer already in it: whole labels on the arc wherever it's spun, room under it, and the Ask box in sight. */
async function wide(b, width, height, ai) {
  const at = `at ${width}x${height}${ai ? " with AI" : ""}`, { ctx, p } = await open(b, width, height, { ai, thread: true });
  await toNote(p, "n1", "m1");
  await p.evaluate(() => document.querySelector('#editor .pin[data-pin="m1"]').click());
  await p.waitForSelector(".mws.beside"); await p.waitForSelector(ai ? "#aGo .arr" : "#aSelf", { state: "attached" }); await p.waitForTimeout(700);
  const cut = await p.evaluate(async () => {
    const nav = document.querySelector(".mws .toolarc"), bad = new Set(), was = nav.scrollLeft; nav.style.scrollSnapType = "none"; nav.style.scrollBehavior = "auto";
    for (let x = 0; x <= nav.scrollWidth - nav.clientWidth; x += 17) {
      nav.scrollLeft = x; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const n = nav.getBoundingClientRect(), body = document.querySelector(".mws .wsbody").getBoundingClientRect();
      for (const t of nav.querySelectorAll("button")) { t.style.transition = "none"; const r = document.createRange(); r.selectNodeContents(t); for (const q of [r.getBoundingClientRect(), t.querySelector(".tic").getBoundingClientRect()]) if (q.right > n.left && q.left < n.right && (q.bottom > Math.min(n.bottom, body.top) + .5 || q.top < n.top - .5)) bad.add(`${t.textContent.trim()} ${Math.round(Math.max(q.bottom - n.bottom, n.top - q.top))}px`); }
    }
    const down = nav.scrollHeight - nav.clientHeight; nav.style.scrollSnapType = ""; nav.scrollLeft = was; await new Promise(r => setTimeout(r, 200)); return { bad: [...bad], down };
  });
  ok(!cut.bad.length && cut.down <= 0, `no tool's label is cut off, wherever the arc is spun ${at}` + (cut.bad.length ? ": " + cut.bad.slice(0, 5).join(", ") : ""));
  const l = await p.evaluate(() => {
    const body = document.querySelector(".mws .wsbody"), B = body.getBoundingClientRect(), form = document.querySelector("#aForm"), box = document.querySelector("#mIn");
    const on = e => { const r = e.getBoundingClientRect(); return r.top >= B.top && r.bottom <= B.bottom + 1 && [[.1, .2], [.5, .5], [.9, .8]].every(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.closest("#mIn, #aGo") === e); };
    body.scrollTop = 0; const room = form.getBoundingClientRect().top - B.top, gap = document.querySelector(".wsthread > *").getBoundingClientRect().top - Math.max(...[...document.querySelectorAll(".mws .toolarc")].map(e => e.getBoundingClientRect().bottom)), go = document.querySelector("#aGo");
    const spots = [0, .5, 1].map(k => { body.scrollTop = k * (body.scrollHeight - body.clientHeight); return on(box) && (!go.offsetWidth || on(go)); });
    const name = document.createRange(); name.selectNodeContents(document.querySelector(".mws .eyebrow"));
    const apart = Math.round(document.querySelector("#mCompare").getBoundingClientRect().left - name.getBoundingClientRect().right);
    return { apart, gap: Math.round(gap), room: Math.round(room), scrolls: body.scrollHeight > body.clientHeight, spots };
  });
  ok(l.apart >= 0, `the marker's kind and Compare sit side by side ${at} (${l.apart}px)`);
  ok(l.gap >= 14, `the first message has room under the arc ${at} (${l.gap}px)`);
  ok(l.scrolls && l.spots.slice(0, 2).every(Boolean), `the Ask box stays in sight while the thread scrolls ${at} ${JSON.stringify(l.spots)}`);
  ok(l.room >= 100, `with room left to read the thread ${at} (${l.room}px)`);
  if (!ai) {
    await p.fill("#mIn", "Why does it matter?"); await p.waitForTimeout(100);
    ok(await p.isVisible("#aSelf") && await p.isVisible("#aGo"), `writing a question brings up your own answer and Save ${at}`);
    await p.fill("#aSelf", "It keeps the gradient"); await p.click("#aGo"); await p.waitForTimeout(400);
    ok(/It keeps the gradient/.test(await p.textContent(".mws .wsthread")), `and Save keeps them ${at}`);
  }
  await ctx.close();
}

const LONG_TITLE = "Membranes and the regulation of transport across cells during cellular respiration and photosynthesis";
/** The marker card's type menu, open: nothing in it is cut by the card, and its last row can be reached. */
async function menu(b, width, height, ai) {
  const at = `at ${width}x${height}${ai ? " with AI" : ""}`, { ctx, p } = await open(b, width, height, { ai });
  await toNote(p, "n1", "m1");
  await p.evaluate(() => document.querySelector('#editor .pin[data-pin="m1"]').click()); await p.waitForSelector(".mws"); await p.waitForTimeout(700);
  await p.evaluate(() => document.querySelector("#mMore").click()); await p.waitForTimeout(150);
  const r = await p.evaluate(() => {
    const m = document.querySelector("#mMenu"), M = m.getBoundingClientRect(), C = document.querySelector(".mws").getBoundingClientRect();
    const hit = e => { const q = e.getBoundingClientRect(); return [.03, .5, .97].every(x => e.contains(document.elementFromPoint(q.left + q.width * x, q.top + q.height / 2))); };
    m.scrollTop = 0; const first = hit(m.querySelector("button")); m.scrollTop = m.scrollHeight; const last = hit(document.querySelector("#mDel"));
    return { left: Math.round(M.left - C.left), right: Math.round(C.right - M.right), top: Math.round(M.top - C.top), first, last, cut: [...m.querySelectorAll("button")].filter(e => e.scrollWidth > e.clientWidth + 1).length };
  });
  ok(r.left >= 0 && r.right >= 0 && r.top >= 0 && r.first && r.last && !r.cut, `the marker type menu is whole inside the card ${at} ${JSON.stringify(r)}`);
  await ctx.close();
}

/** A note with a long title: the badges in its margin keep off the words, and what's at its top takes a 44px tap. */
async function noteTop(b, width, height, retitle) {
  const at = `at ${width}x${height}${retitle ? ", long title and course" : ""}`, { ctx, p } = await open(b, width, height, retitle ? { title: LONG_TITLE, course: "Advanced Placement Biology" } : { title: LONG_TITLE });
  await toNote(p, "n1", "m1"); await p.waitForFunction(() => document.querySelector("#rail .rdot")).catch(() => {});
  const r = await p.evaluate(() => {
    const q = s => { const e = document.querySelector(s), r = e?.getBoundingClientRect(); return r?.width && r.height ? r : null; }, over = (a, b) => a && b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const seals = [...document.querySelectorAll("#rail .rdot > .seal, #rail .rn")].map(e => e.getBoundingClientRect()).filter(r => r.width), bad = [];
    for (const s of ["#ptitle", "#backBtn", "#moreBtn", "#courseWrap", ".marker1", "#toolbar"]) if (seals.some(r => over(r, q(s)))) bad.push(s);
    return { bad, off: seals.some(r => r.right > innerWidth || r.left < 0), n: seals.length };
  });
  ok(!r.bad.length && !r.off, `the badges in a note's margin keep off its title and buttons, and on the screen ${at} (${r.n})` + (r.bad.length ? ": on " + r.bad.join(", ") : ""));
  const s = await small(p, ".ptop :is(#backBtn, #moreBtn, #courseBtn, #dropBtn, #markTools)");
  ok(!s.length, `what's at the top of a note takes a 44px tap ${at}` + (s.length ? ": " + s.join(", ") : ""));
  await ctx.close();
}

/** The top line on home in each state the Focus timer has: nothing off the screen or on something else, and 44px taps. */
async function header(b, width, height, pilot) {
  const at = `at ${width}x${height}${pilot ? " with the Feedback button" : ""}`, { ctx, p } = await open(b, width, height, { pilot });
  const look = async what => {
    const r = await p.evaluate(() => {
      const out = [], all = [...document.querySelectorAll("header.top :is(button, a)")].filter(e => e.offsetWidth).map(e => [e.id || e.className, e.getBoundingClientRect(), e]);
      all.forEach(([n, r, e], i) => {
        if (r.left < 0 || r.right > innerWidth) out.push(`${n} is off the side by ${Math.round(Math.max(-r.left, r.right - innerWidth))}px`);
        else if (!e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push(`${n} can't be tapped`);
        for (let j = 0; j < i; j++) if (r.left < all[j][1].right - 1 && all[j][1].left < r.right - 1) out.push(`${n} is on ${all[j][0]}`);
      });
      const t = document.querySelector("#focusBtn .fbt"), box = document.querySelector("#focusBtn").getBoundingClientRect(), x = t.getBoundingClientRect();
      if (x.width && (x.right > box.right || x.left < box.left || x.height > 24)) out.push("the time doesn't fit its button");
      if (document.documentElement.scrollWidth > innerWidth) out.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      return out;
    });
    ok(!r.length, `the top line fits ${what} ${at}` + (r.length ? ": " + r.join(", ") : ""));
  };
  const sheet = async () => { await p.evaluate(() => document.querySelector("#focusBtn").click()); await p.waitForSelector("#focusSheet"); };
  const shut = async () => { await p.keyboard.press("Escape"); await p.waitForSelector("#focusSheet", { state: "detached" }); await p.waitForTimeout(100); };
  await look("with no timer");
  if (!pilot) { const s = await small(p, "header.top :is(#discussionJoin, #settingsBtn, #focusBtn, #rvBtn)"); ok(!s.length, `Focus, Review, Classes and Settings take a 44px tap ${at}` + (s.length ? ": " + s.join(", ") : "")); }
  for (const mins of ["25", "150"]) {
    await sheet(); await p.fill("#fMinsIn", mins);
    await p.evaluate(() => document.querySelectorAll("#fQuiet:checked, #fHold:checked").forEach(e => e.click())); // a quiet screen has no top line to check
    await p.evaluate(() => document.querySelector("#fStart").click()); await p.waitForSelector("#focusSheet", { state: "detached" }); await p.waitForTimeout(200);
    await look(`with ${mins} minutes running`);
    await sheet(); await p.evaluate(() => document.querySelector("#fPause").click()); await shut();
    await look(`with ${mins} minutes paused`);
    await sheet(); await p.evaluate(() => document.querySelector("#fEnd").click()); await p.waitForSelector(".sessiondone"); await p.evaluate(() => document.querySelector("#sdNo").click()); await p.waitForTimeout(200);
  }
  // a break, with markers counted: the same button, as the timer writes it
  await p.evaluate(() => { const f = document.querySelector("#focusBtn"); f.classList.add("on", "brk"); f.querySelector(".fbt").innerHTML = '<span class="fbw">Break </span>14:59'; f.querySelector(".fbn").textContent = "12"; });
  await look("on a break");
  // the sync line comes and goes with every save: it can be read, and nothing moves or is covered
  const tall = () => p.evaluate(() => document.querySelector("header.top").offsetHeight), was = await tall();
  await p.evaluate(() => { const y = document.querySelector("#syncState"); y.textContent = "Offline · 3 changes saved on this device"; y.hidden = false; });
  await look("on a break and offline");
  const y = await p.evaluate(() => { const y = document.querySelector("#syncState"), r = y.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), whole: y.scrollWidth <= y.clientWidth + 1, on: r.left >= 0 && r.right <= innerWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === y }; });
  const under = await small(p, "header.top :is(#discussionJoin, #settingsBtn, #focusBtn, #rvBtn)");
  ok(y.whole && y.on && y.h < 30 && await tall() === was && !under.length, `the sync line can be read there without moving or covering anything ${at} ${JSON.stringify(y)} ${under}`);
  await ctx.close();
}

async function note(b, width, height) {
  const at = `at ${width}x${height}`, { ctx, p } = await open(b, width, height);
  await toNote(p, "n1", "m1");
  await p.evaluate(() => document.querySelector("#editor .ProseMirror").focus({ preventScroll: true })); await p.waitForTimeout(300); // the Format bar comes when there is text to work on
  const l = await p.evaluate(() => {
    const bar = document.querySelector(".toolbar"), fb = [...bar.querySelectorAll(".fb")].filter(x => x.offsetWidth), para = document.querySelector("#editor p"), rg = document.createRange(); rg.selectNodeContents(para);
    const words = [...document.querySelectorAll("#editor p")].flatMap(e => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].filter(q => q.width > 4 && q.height > 8); });
    const tags = [...document.querySelectorAll("#stringTags .stringtag")].map(t => t.getBoundingClientRect()).filter(r => r.width);
    const over = tags.filter(t => words.some(w => Math.min(t.right, w.right) - Math.max(t.left, w.left) > 2 && Math.min(t.bottom, w.bottom) - Math.max(t.top, w.top) > 5)).length;
    return { rows: new Set(fb.map(x => Math.round(x.getBoundingClientRect().top))).size, scrolls: bar.scrollWidth > bar.clientWidth, first: Math.round(rg.getClientRects()[0].top), tags: tags.length, over, wide: document.documentElement.scrollWidth - innerWidth };
  });
  ok(l.rows === 1, `the format bar is one row ${at}`);
  if (height > 800 && width < 500) ok(l.first <= height / 3, `the note's first line is in the top third ${at} (${l.first}px)`);
  const shift = await p.evaluate(async () => { const top = () => document.querySelector("#editor p").getBoundingClientRect().top, a = top(); await new Promise(r => setTimeout(r, 900)); document.querySelector("#sugHint").hidden = false; return Math.abs(top() - a); });
  ok(shift < 1, `the page stays still when passages worth marking are found ${at}`);
  ok(l.tags > 0 && !l.over, `link tags leave the words readable ${at} (${l.tags} tags, ${l.over} over words)`);
  ok(l.wide <= 0, `nothing runs off the side of the note ${at}`);
  // the ones fully in view: the row scrolls, so there is always one cut by its edge
  await p.evaluate(() => { const bar = document.querySelector(".toolbar").getBoundingClientRect(); document.querySelectorAll(".toolbar .fb, .toolbar #fbHlMore, .toolbar select").forEach(e => { const r = e.getBoundingClientRect(); if (r.left >= bar.left && r.right <= bar.right - 44) e.dataset.shown = "1"; }); });
  const s = await small(p, ".toolbar [data-shown]");
  ok(!s.length, `format buttons take a 44px tap ${at}` + (s.length ? ": " + s.join(", ") : ""));
  await ctx.close();
}

async function home(b, width, height) {
  const at = `at ${width}x${height}`, { ctx, p } = await open(b, width, height);
  const f = await p.evaluate(() => {
    const e = document.querySelector("#mPin .mplabel"), r = e.getBoundingClientRect(), s = document.querySelector("#recallSlip").getBoundingClientRect(), c = document.querySelector(".folder.open").getBoundingClientRect(), h = document.querySelector("#mPin .mphead").getBoundingClientRect();
    const cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return { on: r.left >= 0 && r.right <= innerWidth && r.width > 60, slip: cross(r, s), card: cross(r, c), strip: [...document.querySelectorAll(".morning :is(button, .chip)")].some(x => x.offsetWidth && cross(r, x.getBoundingClientRect())), seal: h.left >= 0 && !!document.querySelector("#mPin .seal") };
  });
  ok(f.on && f.seal, `the latest marker's flag and seal are on the screen ${at} ${JSON.stringify(f)}`);
  ok(!f.slip && !f.card && !f.strip, `the flag is clear of the Recall tab, the newest note and the top line ${at}`);
  if (width >= 375 && width < 500) { const s = await small(p, "header.top button, header.top .brand"); ok(!s.length, `the header's buttons take a 44px tap ${at}` + (s.length ? ": " + s.join(", ") : "")); }
  const t = await small(p, ".rslip, .crewtab, .hbtn"); ok(!t.length, `the edge tabs and the hub's buttons take a 44px tap ${at}` + (t.length ? ": " + t.join(", ") : ""));
  ok(await p.evaluate(() => { const r = document.querySelector("#settingsBtn").getBoundingClientRect(); return r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), `the whole header fits ${at}`);
  // an open panel on the top line is over the dial and over the tabs
  if (width < 500) {
    await p.evaluate(() => document.querySelector(".scopebtn").click()); await p.waitForTimeout(300);
    ok(await p.evaluate(() => { const e = [...document.querySelectorAll(".morning .lbpop")].find(x => x.offsetHeight), r = e.getBoundingClientRect(); return [[.02, .5], [.5, .5], [.98, .5], [.5, .95]].every(([x, y]) => e.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))); }), `an open panel covers the dial and the tabs ${at}`);
    await p.keyboard.press("Escape"); await p.evaluate(() => document.querySelector(".folder.addf .addbtn").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }))).catch(() => {});
  }
  await ctx.close();
}

async function fresh(b, width, height) {
  const at = `at ${width}x${height}`, { ctx, p } = await open(b, width, height, { empty: true });
  const l = await p.evaluate(() => {
    const r = q => document.querySelector(q).getBoundingClientRect(), cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const word = r(".folder.addf .addbtn span"), hub = r("#hub"), d = Math.hypot(word.left + word.width / 2 - hub.left - hub.width / 2, word.top + word.height / 2 - hub.top - hub.height / 2);
    return { word: d > hub.width / 2, wordOn: word.left >= 0 && word.right <= innerWidth, first: !!document.querySelector("#firstNote"), covers: [...document.querySelectorAll(".hbtn")].some(h => cross(h.getBoundingClientRect(), r("#firstNote"))), says: document.querySelector("#info").textContent };
  });
  ok(l.word && l.wordOn, `on an empty dial “New folder” is beside the hub, not over it ${at}`);
  ok(l.first && !l.covers && /Start with a note/.test(l.says), `an empty dial leads with the first note ${at}`);
  await p.evaluate(() => document.querySelector("#dial").dispatchEvent(new WheelEvent("wheel", { deltaY: 200, bubbles: true, cancelable: true }))); await p.waitForTimeout(300);
  ok(/Start with a note/.test(await p.textContent("#info")), `turning an empty dial goes nowhere ${at}`);
  await p.locator(".folder.addf .addbtn").click(); await p.waitForSelector(".fedit"); await p.waitForTimeout(200);
  const s = await small(p, ".fe-sw"); ok(!s.length, `folder colours take a 44px tap ${at}` + (s.length ? ": " + s.join(", ") : ""));
  await p.keyboard.press("Escape"); await p.waitForSelector(".fedit", { state: "detached" });
  await p.locator("#firstNote").click(); await p.waitForSelector(".ProseMirror"); await p.waitForTimeout(400);
  const n = await p.evaluate(() => { const s = document.querySelector("#editor p").getBoundingClientRect(), h = document.querySelector("#hint").getBoundingClientRect(); return { top: Math.round(s.top), under: h.top >= document.querySelector("#editor p:last-child").getBoundingClientRect().bottom + 40, h: innerHeight }; });
  ok(n.under && (n.h < 800 || n.top <= n.h / 3), `the first note opens ready to write, with the tip under the page ${at} (${n.top}px)`);
  await ctx.close();
}

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  const jobs = [
    () => card(b, 667, 375, "n1", "m1", "on its side"), () => card(b, 852, 393, "n1", "m1", "on its side"), () => card(b, 932, 430, "n1", "m1", "on its side"),
    () => card(b, 375, 667, "n1", "m4", "closed out"), () => card(b, 393, 852, "n2", "m3", "with a long passage"), () => card(b, 852, 393, "n2", "m3", "with a long passage"),
    () => wide(b, 852, 393), () => wide(b, 667, 375), () => wide(b, 852, 393, true), () => wide(b, 667, 375, true),
    () => menu(b, 667, 375), () => menu(b, 667, 375, true), () => menu(b, 852, 393), () => menu(b, 375, 667), () => menu(b, 568, 320),
    () => noteTop(b, 667, 375), () => noteTop(b, 667, 375, true), () => noteTop(b, 568, 320, true), () => noteTop(b, 852, 393, true), () => noteTop(b, 375, 667, true), () => noteTop(b, 320, 568), () => noteTop(b, 600, 900), () => noteTop(b, 834, 1194, true),
    () => header(b, 320, 568), () => header(b, 375, 667), () => header(b, 390, 844), () => header(b, 430, 932), () => header(b, 507, 1194), () => header(b, 667, 375), () => header(b, 834, 1194), () => header(b, 375, 667, true), () => header(b, 430, 932, true),
    () => note(b, 390, 844), () => note(b, 375, 667), () => note(b, 820, 1180),
    () => home(b, 390, 844), () => home(b, 375, 667), () => home(b, 820, 1180), () => home(b, 852, 393), () => home(b, 320, 568),
    () => fresh(b, 390, 844), () => fresh(b, 375, 667), () => fresh(b, 852, 393)
  ];
  const next = async () => { for (let j; (j = jobs.shift());) await j().catch(e => ok(false, e.message.split("\n")[0])); };
  await Promise.all([next(), next(), next(), next()]);
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\nsmall screens: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
