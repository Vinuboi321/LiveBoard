/* How markers look on a note (src/editor/markerInk.ts, markers.css; the idea is in docs/markers-design.md), headless: the
   marked words have one even highlight, the same whatever the state; right after them is one round badge, the same size and
   place for every type, with the type's own icon; the badge alone says how well the point is known; it touches no letter
   or full stop and never moves the text; a badge never starts a line; badges and marked words are readable in every theme,
   light and dark, and on every sheet colour; the margin has one badge a line, with a count, and reaches every marker;
   placing pops one badge and leaves the rest still; nothing loops; reduced motion switches it all off; the open marker
   stays lit; taps (44px) and Apple Pencil open it; print keeps the marks; a note with 320 markers stays quick; the card
   has no WCAG A/AA problems. Part of `npm test`. */
const { chromium } = require("playwright");
const Module = require("node:module");
const fs = require("fs");
const { buildSync } = require("esbuild");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const load = (file, stubs = "") => {
  const m = new Module(file, module); m.paths = module.paths;
  m._compile(stubs + buildSync({ entryPoints: [file], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, file + ".cjs");
  return m.exports;
};
const { PALETTES } = load("src/theme.ts", "globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};globalThis.matchMedia=()=>({matches:false,addEventListener(){}});globalThis.addEventListener=()=>{};\n");
const { SHEET_IDS } = load("src/sheets.ts");
const INK = load("src/editor/markerInk.ts");
const axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TYPES = ["note", "question", "explain", "math", "visual", "link", "reminder"], STATES = ["unsure", "getting", "mastered", "closed"];
const now = Date.now(), DAY = 864e5;
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

/* ----- the model ----- */
ok(new Set(TYPES.map(t => INK.ICON[t].d)).size === 7, "each of the seven types has its own icon");
ok(TYPES.every(t => ["0", "1", "2"].every(s => { const a = INK.sealSVG(t, s); return a.replace(/<path class="bd-i.*?\/>/, "") === INK.sealSVG("note", s).replace(/<path class="bd-i.*?\/>/, ""); })), "in the same badge: only the icon differs");
const mk0 = { id: "a", createdAt: now, mastery: 0, type: "question", text: "why ions need a channel" };
ok(INK.landing(mk0, now) === 0 && INK.landing(mk0, now + 300) === 300 && INK.landing(mk0, now + 5000) === null, "a new marker lands once, and a redraw part-way carries on from where it was");
ok(INK.landing({ ...mk0, id: "b", createdAt: now - DAY }, now) === null, "a marker that was already there doesn't land");
ok(INK.pinName({ ...mk0, mastery: 1 }) === "Question marker, getting it: why ions need a channel" && /closed out/.test(INK.pinName({ ...mk0, closedAt: now })), "a badge's spoken name says what it is, how well it's known and the words it's on");

const marker = (id, type, state, text) => ({ id, noteId: "n1", type, text, thread: [], recallQ: null, recallA: null, mastery: Math.min(2, state), due: now + 3 * DAY, ivl: 1, links: [], closedAt: state === 3 ? now : null, createdAt: now - DAY, updatedAt: now - DAY });
const span = m => `<span data-marker="${m.id}">${m.text}</span><span data-pin="${m.id}"></span>`;
function gridNote() {
  const markers = [], html = STATES.map((s, i) => `<p>` + TYPES.map(t => { const m = marker(`${t}-${i}`, t, i, "the membrane decides what passes"); markers.push(m); return `Here ${span(m)}`; }).join(", and ") + ".</p>").join("");
  return { markers, html };
}
async function open(b, { markers, html }, opts = {}, theme = "light") {
  const ctx = await b.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", ...opts });
  await ctx.addInitScript(([day, theme]) => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); localStorage.setItem("lb-theme", theme); }, [day, theme]);
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(({ markers, html, now }) => new Promise((res, rej) => {
    const r = indexedDB.open("liveboard");
    r.onsuccess = () => {
      const t = r.result.transaction(["courses", "notes", "markers"], "readwrite");
      for (const s of ["courses", "notes", "markers"]) t.objectStore(s).clear();
      t.objectStore("courses").put({ id: "c", name: "Biology", color: "#2EC4B6", updatedAt: now });
      t.objectStore("notes").put({ id: "n1", courseId: "c", title: "Membranes", kind: "blank", doc: null, html, plain: "x", createdAt: now, updatedAt: now, openedAt: now });
      markers.forEach(m => t.objectStore("markers").put(m));
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }), { markers, html, now });
  await p.reload(); await p.waitForSelector("#dial");
  const t0 = Date.now();
  await p.evaluate(() => { location.hash = "#note-n1"; });
  await p.waitForFunction(n => document.querySelectorAll("#editor .pin > .seal").length === n && document.querySelector("#editor .ProseMirror"), markers.length);
  const took = Date.now() - t0;
  await p.waitForTimeout(400);
  return { ctx, p, took };
}
/** How a marker reads: the highlight on its words, and how its badge is filled. */
const look = (p, id) => p.evaluate(id => { const cs = getComputedStyle(document.querySelector(`#editor .mk[data-marker="${id}"]`)), at = c => getComputedStyle(document.querySelector(`#editor .pin[data-pin="${id}"] ${c}`)), c = at(".bd-c"), i = at(".bd-i");
  return { bg: cs.backgroundColor, image: cs.backgroundImage, line: cs.textDecorationLine + cs.borderBottomWidth, solid: c.fill === c.stroke, half: at(".bd-h").visibility === "visible", icon: i.stroke === c.stroke ? "coloured" : "white", d: document.querySelector(`#editor .pin[data-pin="${id}"] .bd-i`).getAttribute("d") }; }, id);
/** Where every word of the note sits. */
const words = p => p.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector("#editor .ProseMirror"), NodeFilter.SHOW_TEXT); let n; const r = document.createRange(), top = document.querySelector("#editor").getBoundingClientRect().top;
  while ((n = w.nextNode())) { r.selectNodeContents(n); for (const q of r.getClientRects()) out.push([q.left, q.top - top, q.width].map(v => Math.round(v * 4) / 4).join()); } return out.join("|"); });

(async () => {
  const b = await chromium.launch();
  const grid = gridNote();

  /* ----- identity and the story ----- */
  {
    const { ctx, p } = await open(b, grid);
    const s = await Promise.all([0, 1, 2, 3].map(i => look(p, `question-${i}`)));
    ok(s.slice(0, 3).every(x => x.bg === s[0].bg && x.image === "none" && x.line === "none0px") && s[0].bg !== "rgba(0, 0, 0, 0)" && s[3].bg !== s[0].bg, "marked words have one even highlight, the same however well the point is known, and a fainter one once it's closed out");
    ok(s.map(x => [x.solid, x.half, x.icon].join(" ")).join("|") === "false false coloured|false true coloured|true false white|false false coloured", "the badge says it: an outline, half filled, then solid with a white icon");
    ok(s[0].d === s[2].d && s[3].d === INK.ICON.done.d, "with the type's icon in all three, and a tick once it's closed out");
    const small = await p.evaluate(() => { const st = i => { const e = document.querySelector(`#rail .rdot[data-mastery="${i}"]:not(.closed) .seal`); return [getComputedStyle(e.querySelector(".bd-h")).visibility, getComputedStyle(e.querySelector(".bd-c")).fill].join(); }; return new Set([0, 1, 2].map(st)).size; });
    ok(small === 3, "and the margin's small badges tell the three apart too");
    const place = await p.evaluate(types => { const out = new Set(); for (const t of types) for (const i of [0, 1, 2, 3]) { const pin = document.querySelector(`#editor .pin[data-pin="${t}-${i}"]`), a = pin.getBoundingClientRect(), b = pin.querySelector(".seal").getBoundingClientRect(), n = v => (Math.round(v * 2) / 2).toFixed(1); out.add([n(b.left - a.left), n(b.top - a.top), n(b.width), n(b.height)].join()); } return [...out]; }, TYPES);
    ok(place.length === 1, `every type and state has a badge of one size, in one place (${place.join(" | ")})`);

    /* nothing moves */
    const before = await words(p);
    await p.click('#editor .pin[data-pin="question-0"]'); await p.waitForSelector(".mws");
    ok(await p.evaluate(() => document.querySelectorAll("#editor .pin.open").length === 1 && document.querySelector("#editor .pin.open").dataset.pin === "question-0" && getComputedStyle(document.querySelector('#editor .mk[data-marker="question-0"]')).backgroundColor !== "rgba(0, 0, 0, 0)"), "the marker whose card is open stays lit on the page");
    await p.click("#mMast"); await p.click('.mastpick [data-mast="2"]'); await p.waitForSelector('#editor .pin[data-pin="question-0"][data-mastery="2"]');
    ok((await look(p, "question-0")).solid, "changing the status in the card fills the badge on the page");
    await p.click("#mFinish"); await p.waitForSelector(".mws", { state: "detached" });
    ok(await words(p) === before, "opening, mastering and closing out a marker doesn't move a single word");
    ok(await p.evaluate(() => !document.querySelector("#editor .pin.open")), "closing the card puts its light out");
    ok(await p.evaluate(() => /Question marker, closed out: the membrane/.test(document.querySelector('#editor .pin[data-pin="question-0"]').getAttribute("aria-label"))), "and the badge's spoken name keeps up");

    /* a badge never starts a line, and what follows it isn't left alone on the next */
    let orphans = 0, lone = 0;
    for (let w = 330; w <= 900; w += 19) {
      await p.setViewportSize({ width: w, height: 900 });
      const r = await p.evaluate(() => { let o = 0, l = 0; document.querySelectorAll("#editor .mk + .pin").forEach(q => {
        const m = [...q.previousElementSibling.getClientRects()].pop(), r = q.getBoundingClientRect(); if (r.left < m.right - 1 || r.top > m.bottom) o++;
        const t = q.nextSibling; if (t?.nodeType === 3 && /^[.,]/.test(t.data)) { const g = document.createRange(); g.setStart(t, 0); g.setEnd(t, 1); const c = g.getBoundingClientRect(); if (c.left < r.right - 1) l++; } }); return [o, l]; });
      orphans += r[0]; lone += r[1];
    }
    ok(orphans === 0 && lone === 0, `at 31 widths, no badge starts a line and no full stop is pushed off by one (${orphans}, ${lone})`);
    await p.setViewportSize({ width: 1280, height: 900 });

    /* print */
    await p.emulateMedia({ media: "print" });
    const pr = await p.evaluate(() => { const g = (id, s) => getComputedStyle(document.querySelector(`#editor [data-${s}="${id}"]`)), m = ["note-0", "note-1", "note-2"]; return { shown: m.every(i => g(i, "pin").display !== "none" && g(i, "pin").printColorAdjust === "exact"), words: m.every(i => g(i, "marker").printColorAdjust === "exact" && g(i, "marker").backgroundColor !== "rgba(0, 0, 0, 0)") }; });
    ok(pr.shown && pr.words, "a printed note keeps its highlights and its badges");
    await ctx.close();
  }

  /* ----- everywhere words can be ----- */
  {
    const mk = (id, type, state, text) => marker(id, type, state, text), M = [mk("h1", "explain", 2, "Gypsy typography"), mk("h2", "math", 1, "quickly jog"), mk("li", "link", 0, "happy pygmy"), mk("qt", "visual", 1, "gripping page"), mk("i", "reminder", 1, "I"),
      mk("out", "question", 1, "pump moves three sodium"), mk("in", "note", 2, "three sodium out"), mk("bold", "math", 1, "flux grows quickly with it"), mk("done", "note", 3, "closed around"), mk("mid", "explain", 0, "open"), mk("n1a", "note", 0, "one"), mk("n2a", "math", 2, "two")];
    const at = Object.fromEntries(M.map(m => [m.id, m])), w = (id, t) => `<span data-marker="${id}">${t}</span>`, pin = id => `<span data-pin="${id}"></span>`;
    const html = `<h1>${span(at.h1)}</h1><h2>So ${span(at.h2)}</h2><ul><li><p>${span(at.li)}</p></li></ul><blockquote><p>${span(at.qt)}</p></blockquote><p>Then ${span(at.i)}, the ${w("out", "pump moves " + w("in", "three sodium"))}${pin("out")}${w("in", " out")}${pin("in")}.</p><p>So ${w("bold", "flux <strong>grows quickly</strong> with it")}${pin("bold")} and ${w("done", "closed " + w("mid", "open") + pin("mid") + " around")}${pin("done")}.</p><p>Side by side: ${span(at.n1a)}${span(at.n2a)}.</p>`;
    for (const engine of ["chromium", ...(process.env.WEBKIT ? ["webkit"] : [])]) {
      const eb = engine === "chromium" ? b : await require("playwright")[engine].launch(), { ctx, p } = await open(eb, { markers: M, html });
      const r = await p.evaluate(() => {
        const out = { touch: [], low: [], tall: [], pieces: 0 }, g = document.createRange(), edge = (n, at) => { g.setStart(n, at); g.setEnd(n, at + 1); return g.getBoundingClientRect(); };
        for (const pin of document.querySelectorAll("#editor .pin")) {
          const id = pin.dataset.pin, s = pin.querySelector(".seal").getBoundingClientRect(), box = [...[...document.querySelectorAll(`#editor .mk[data-marker="${id}"]`)].pop().getClientRects()].pop();
          // the letters either side of it
          const w = document.createTreeWalker(document.querySelector("#editor .ProseMirror"), NodeFilter.SHOW_TEXT); let before, after, n;
          while ((n = w.nextNode())) { if (!n.length) continue; if (pin.compareDocumentPosition(n) & 2) before = n; else if (!after && !pin.contains(n)) after = n; }
          const l = before && edge(before, before.length - 1), a = after && edge(after, 0), beside = q => q && q.top < s.bottom && q.bottom > s.top;
          if (beside(l) && l.right > s.left + .1 || beside(a) && a.left < s.right - .1 && a.right > s.left) out.touch.push(id);
          if (Math.abs((s.top + s.bottom) / 2 - (box.top + box.bottom) / 2) > 1.5) out.low.push([id, (s.top + s.bottom) / 2 - (box.top + box.bottom) / 2]);
          if (s.height > box.height) out.tall.push(id);
        }
        const bold = [...document.querySelectorAll('#editor .mk[data-marker="bold"]')].map(e => getComputedStyle(e).backgroundColor); out.pieces = new Set(bold).size;
        const bg = q => getComputedStyle(document.querySelector(q)).backgroundColor; out.both = bg('#editor .mk[data-marker="out"]') !== bg('#editor .mk[data-marker="in"]') && !!document.querySelector('#editor .mk .mk'); out.mid = bg('#editor .mk[data-marker="mid"]') !== bg('#editor .mk[data-marker="done"]');
        return out;
      });
      ok(!r.touch.length, `a badge touches no letter or full stop beside it, in headings, lists, quotes, one-letter words and next to another marker, ${engine}${r.touch.length ? " " + JSON.stringify(r.touch) : ""}`);
      ok(!r.low.length && !r.tall.length, `and sits on the line, level with the highlight and no taller, ${engine}${r.low.length + r.tall.length ? " " + JSON.stringify([r.low, r.tall]) : ""}`);
      ok(r.both && r.mid, `where two markers overlap, each keeps its own highlight, ${engine}`);
      ok(r.pieces === 1, `a passage split by bold words has one highlight throughout, ${engine}`);
      await ctx.close(); if (eb !== b) await eb.close();
    }
  }

  /* ----- the margin ----- */
  {
    const M = [marker("a", "note", 2, "Water moves"), marker("b", "question", 0, "toward the salt"), marker("c", "math", 1, "at a rate"), marker("d", "link", 1, "The cell swells")];
    const { ctx, p } = await open(b, { markers: M, html: `<p>${span(M[0])} and ${span(M[1])} and ${span(M[2])}.</p><p>${span(M[3])}.</p>` });
    const rail = await p.evaluate(() => [...document.querySelectorAll("#rail .rdot")].map(e => ({ id: e.dataset.id, n: e.querySelector(".rn")?.textContent || "", says: e.getAttribute("aria-label") })));
    ok(rail.length === 2 && rail[0].id === "b" && rail[0].n === "3" && rail[1].n === "" && /Question|question/.test(rail[0].says) && /unsure/.test(rail[0].says) && /3 markers/.test(rail[0].says), `the margin has one badge for each line, the least known, with a count (${JSON.stringify(rail)})`);
    const seen = []; for (let i = 0; i < 3; i++) { await p.click("#rail .rdot"); await p.waitForFunction(was => document.querySelector(".pin.open") && document.querySelector(".pin.open").dataset.pin !== was, seen[i - 1] || ""); seen.push(await p.getAttribute(".pin.open", "data-pin")); }
    ok([...seen].sort().join() === "a,b,c" && seen[0] === "b", `and pressing it again goes through every marker on that line (${seen.join(", ")})`);
    await ctx.close();
  }

  /* ----- readable in every theme, light and dark, and on every sheet ----- */
  {
    const { ctx, p } = await open(b, grid);
    const bad = await p.evaluate(({ pals, sheets, types }) => {
      const cv = document.createElement("canvas"); cv.width = cv.height = 1; const g = cv.getContext("2d", { willReadFrequently: true });
      const px = (...cs) => { g.clearRect(0, 0, 1, 1); for (const c of cs) { g.fillStyle = c; g.fillRect(0, 0, 1, 1); } return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = c => { const f = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
      const out = []; let n = 0, low = 99, root = document.documentElement, paper = document.querySelector("#paper"), wrap = document.querySelector("#editor");
      const st = document.createElement("style"); st.textContent = "#editor *, #rail *{transition:none!important}"; document.head.append(st);
      const probe = document.createElement("i"); wrap.append(probe);
      const v = name => { probe.style.color = `var(--${name})`; return getComputedStyle(probe).color; };
      const need = (what, c, min) => { n++; low = Math.min(low, c / min); if (c < min) out.push(`${what} ${c.toFixed(2)}`); };
      const check = where => {
        const bg = v("paper"), ink = v("ink");
        for (const t of types) {
          const css = (e, k) => getComputedStyle(e)[k], mk = s => document.querySelector(`#editor [data-marker="${t}-${s}"]`), pin = s => document.querySelector(`#editor [data-pin="${t}-${s}"]`);
          for (const s of [0, 3]) need(`${where} ${t} badge ${s}`, cr(px(css(pin(s).querySelector(".bd-c"), "stroke")), px(bg)), 3);
          const full = pin(2), fill = px(css(full.querySelector(".bd-c"), "fill"));
          need(`${where} ${t} solid badge`, cr(fill, px(bg)), 3); need(`${where} ${t} icon on it`, cr(px(css(full.querySelector(".bd-i"), "stroke")), fill), 3);
          need(`${where} ${t} half against empty`, cr(px(css(pin(1).querySelector(".bd-h"), "fill")), px(bg)), 1.35);
          need(`${where} ${t} words`, cr(px(ink), px(bg, css(mk(1), "backgroundColor"))), 4.5);
          mk(1).classList.add("lit"); need(`${where} ${t} words, card open`, cr(px(ink), px(bg, css(mk(1), "backgroundColor"))), 4.5); mk(1).classList.remove("lit");
          const m = document.querySelector(`#rail .rdot .bd-c`); if (m) need(`${where} margin badge`, cr(px(bg, css(m, "stroke")), px(bg)), 3);
        }
      };
      for (const theme of ["light", "dark"]) { root.setAttribute("data-theme", theme); for (const id of pals) { if (id === "violet") root.removeAttribute("data-palette"); else root.setAttribute("data-palette", id); check(`${id} ${theme}`); } }
      root.removeAttribute("data-palette");
      for (const theme of ["light", "dark"]) { root.setAttribute("data-theme", theme); for (const s of sheets) { paper.dataset.sheet = s; check(`${s} sheet ${theme}`); } }
      return { out, n, low };
    }, { pals: PALETTES.filter(x => x.id !== "own").map(x => x.id), sheets: SHEET_IDS, types: TYPES });
    ok(!bad.out.length, `badges and marked words are readable in every theme and on every sheet (${bad.n} pairs, tightest ${(bad.low * 100).toFixed(0)}% of what's needed)${bad.out.length ? "\n      " + bad.out.slice(0, 30).join("\n      ") + `\n      ${bad.out.length} in all` : ""}`);
    await ctx.close();
  }

  /* ----- placing one ----- */
  for (const motion of ["no-preference", "reduce"]) {
    const m = marker("old", "note", 0, "Water moves");
    const { ctx, p } = await open(b, { markers: [m], html: `<p>${span(m)} through the membrane.</p><p>The cell swells until the wall pushes back.</p>` }, { reducedMotion: motion });
    await p.waitForTimeout(1200);
    await p.evaluate(() => { const t = document.querySelectorAll("#editor p")[1].firstChild, r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 15); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await p.waitForSelector(".floatbtn.place:not([hidden])");
    const seen = await p.evaluate(async () => {
      document.querySelector(".floatbtn.place").click();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const a = document.getAnimations().filter(a => a.animationName && a.effect.target.closest("#editor"));
      return { fresh: [...new Set(a.filter(x => !x.effect.target.closest('[data-pin="old"],[data-marker="old"]')).map(x => x.animationName))].sort(), old: a.filter(x => x.effect.target.closest('[data-pin="old"],[data-marker="old"]')).length };
    });
    if (motion === "reduce") ok(!seen.fresh.length && !seen.old, "with reduced motion, a placed marker is simply there");
    else {
      ok(seen.fresh.join() === "badge-in" && !seen.old, `placing a marker pops its badge in, and the others hold still (${seen.fresh.join(", ")})`);
      await p.waitForTimeout(500);
      ok(await p.evaluate(() => !document.querySelector(".pin.landing") && !document.querySelector("#editor").getAnimations({ subtree: true }).length), "and half a second later it's over");
      await p.evaluate(() => { window.kept = [...document.querySelectorAll("#editor .mk, #editor .pin")]; });
      await p.click("#mMast"); await p.click('.mastpick [data-mast="2"]');
      ok(await p.waitForSelector(".pin.spark", { timeout: 2000 }).then(() => true, () => false), "mastering it pops the badge, once");
      ok(await p.evaluate(() => window.kept.every(x => x.isConnected)), "without the note being redrawn");
      await p.waitForTimeout(700);
      ok(await p.evaluate(() => [...document.querySelectorAll("#editor .pin")].every(x => getComputedStyle(x).opacity === "1" && x.getAnimations({ subtree: true }).length === 0)), "and leaves it resting on the page, nothing still moving");
      await p.click("#mClose"); await p.waitForSelector(".mws", { state: "detached" });
    }
    /* pointed at and pressed: only the badge and the depth of the highlight answer, and no word moves */
    const still = await words(p), over = await p.evaluate(() => { const r = document.querySelector('#editor .mk[data-marker="old"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const bg = () => p.evaluate(() => getComputedStyle(document.querySelector('#editor .mk[data-marker="old"]')).backgroundColor), rest = await bg();
    await p.mouse.move(5, 5); await p.mouse.move(...over); await p.waitForTimeout(400);
    ok(await bg() !== rest && await words(p) === still, "pointing at a marker deepens its highlight, and no word moves");
    ok(await p.evaluate(() => !document.querySelector("#editor").getAnimations({ subtree: true }).length), "and nothing loops while the mouse rests there");
    await p.mouse.down(); await p.mouse.up();
    ok(await p.waitForSelector(".mws", { timeout: 3000 }).then(() => true, () => false), "a press on the words opens it");
    await ctx.close();
  }

  /* ----- fingers and Pencil ----- */
  {
    const { ctx, p } = await open(b, { markers: grid.markers.filter(m => m.id === "math-1"), html: `<p>Some words come first, then ${span(grid.markers.find(m => m.id === "math-1"))} and more.</p>` }, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    const at = () => p.evaluate(() => { const e = document.querySelector("#editor .pin"); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, w: r.width, h: r.height, all: [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([i, j]) => document.elementFromPoint(x + i, y + j)?.closest(".pin")) }; });
    let c = await at();
    ok(c.all, "a badge answers taps anywhere in 44 by 44 pixels");
    ok(c.w <= 18.5, `while taking only the 18px it always did on the line (${c.w.toFixed(1)} x ${c.h.toFixed(1)})`);
    await p.touchscreen.tap(c.x + 12, c.y - 12);
    ok(await p.waitForSelector(".mws", { timeout: 3000 }).then(() => true, () => false), "a finger opens it");
    await p.click("#mClose"); await p.waitForSelector(".mws", { state: "detached" });
    const cdp = await ctx.newCDPSession(p); c = await at();
    for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 1, pointerType: "pen" });
    ok(await p.waitForSelector(".mws", { timeout: 3000 }).then(() => true, () => false), "an Apple Pencil (pen pointer) opens it too, without drawing");
    await ctx.close();
  }

  /* ----- the card's ••• button and its resize corner, side by side on a phone; the badge at the head of the card ----- */
  for (const [what, opts] of [["a phone", { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }], ["a computer", {}]]) {
    const { ctx, p } = await open(b, grid, opts), phone = !!opts.hasTouch;
    for (const id of ["question-0", "question-2"]) { // mastered has Close out beside the button too
      await p.evaluate(id => document.querySelector(`#editor .pin[data-pin="${id}"]`).click(), id); await p.waitForSelector(".mws #mMore"); await p.waitForTimeout(400);
      const seal = await p.evaluate(() => { const r = e => document.querySelector(e).getBoundingClientRect(), s = r(".mws .eyebrow svg.seal"), i = r(".mws .eyebrow .wsseal"); return { w: s.width, off: Math.hypot(s.left + s.width / 2 - i.left - i.width / 2, s.top + s.height / 2 - i.top - i.height / 2) }; });
      ok(seal.w >= 27 && seal.off < 1, `on ${what}, the badge at the head of the card is full size and in its place (${id}: ${seal.w.toFixed(1)}px, ${seal.off.toFixed(1)}px off)`);
      const hit = await p.evaluate(phone => { const r = document.querySelector("#mMore").getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, w = phone ? Math.max(44, r.width) : r.width, h = phone ? Math.max(44, r.height) : r.height, miss = [];
        for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const px = x + (w - 2) * (i / 8 - .5), py = y + (h - 2) * (j / 8 - .5), e = document.elementFromPoint(px, py); if (!e?.closest("#mMore")) miss.push(e?.className || "nothing"); }
        return { x, y, miss: miss.length, by: [...new Set(miss)].join() }; }, phone);
      ok(!hit.miss, `on ${what}, nothing covers any of the ••• button${phone ? ", 44 by 44" : ""} (${id}${hit.miss ? `: ${hit.miss} of 81 points under ${hit.by}` : ""})`);
      await (phone ? p.touchscreen.tap(hit.x, hit.y) : p.mouse.click(hit.x, hit.y));
      ok(await p.waitForSelector("#mMenu:not([hidden])", { timeout: 2000 }).then(() => true, () => false), `on ${what}, a tap on its centre opens the menu (${id})`);
      await p.click("#mMore"); // the open menu can reach up over the ×
      await p.click("#mClose"); await p.waitForSelector(".mws", { state: "detached" });
    }
    if (phone) {
      await p.evaluate(() => document.querySelector('#editor .pin[data-pin="question-0"]').click()); await p.waitForSelector(".mws"); await p.waitForTimeout(400);
      const box = () => p.evaluate(() => { const r = document.querySelector(".mws").getBoundingClientRect(); return { r: r.right, b: r.bottom, h: r.height }; });
      const cdp = await ctx.newCDPSession(p);
      for (const [name, dx, dy, up] of [["corner", 18, 18, 1], ["bottom edge", 190, 6, -1]]) {
        const c = await box(), x = c.r - dx, y = c.b - dy, touch = (type, k) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y - k * up }] });
        await touch("touchStart", 0); for (let k = 10; k <= 60; k += 10) await touch("touchMove", k); await touch("touchEnd", 0);
        await p.waitForFunction(() => !document.querySelector(".mws").classList.contains("resizing"), null, { timeout: 4000 });
        const after = await box(); ok(Math.abs(c.h - after.h - 60 * up) <= 3, `a finger still resizes the card from its ${name} (${Math.round(c.h)} to ${Math.round(after.h)})`);
      }
    }
    await ctx.close();
  }

  /* ----- a card pulled short on a phone, by a marker low on the page: it stays short, and every type is still in reach of a finger ----- */
  {
    const { ctx, p } = await open(b, grid, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    await p.evaluate(() => localStorage.setItem("lb-card-size", JSON.stringify({ width: 366, height: 340 }))); await p.reload(); await p.waitForSelector('#editor .pin[data-pin="question-2"]'); await p.waitForTimeout(400);
    const cdp = await ctx.newCDPSession(p);
    await p.evaluate(() => { const e = document.querySelector('#editor .pin[data-pin="question-2"]'); scrollBy(0, e.getBoundingClientRect().top - 440); e.click(); });
    await p.waitForSelector(".mws"); await p.waitForTimeout(400);
    const card = await p.evaluate(() => { const r = document.querySelector(".mws").getBoundingClientRect(); return { top: r.top, h: r.height }; });
    ok(card.top > 300 && card.h < 420, `the card of a marker low on the page is short (${Math.round(card.h)}px, from ${Math.round(card.top)})`);
    /** Where a finger can press this menu item, swiping the menu if it has to. */
    const reach = async sel => {
      for (let i = 0; i < 6; i++) {
        const at = await p.evaluate(sel => { const e = document.querySelector("#mMenu " + sel), r = e.getBoundingClientRect(), m = document.querySelector("#mMenu").getBoundingClientRect(), c = document.querySelector(".mws").getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          return { x, y, hit: [r.top + 3, y, r.bottom - 3].every(v => e.contains(document.elementFromPoint(x, v))), up: y < m.top + m.height / 2, mid: (Math.max(m.top, c.top) + m.bottom) / 2 }; }, sel);
        if (at.hit) return at;
        const d = at.up ? 1 : -1, touch = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at.x, y }] });
        await touch("touchStart", at.mid - d * 60); for (let k = -40; k <= 60; k += 20) { await touch("touchMove", at.mid + d * k); await p.waitForTimeout(16); } await touch("touchEnd"); await p.waitForTimeout(250);
      }
      return null;
    };
    const missed = [];
    for (const t of [...TYPES.filter(t => t !== "question"), "question"]) {
      await p.tap("#mMore"); await p.waitForSelector("#mMenu:not([hidden])");
      const at = await reach(`[data-t="${t}"]`);
      if (at) await p.touchscreen.tap(at.x, at.y);
      if (!at || !await p.waitForSelector(`.mws[data-type="${t}"]`, { timeout: 2000 }).then(() => true, () => false)) { missed.push(t); await p.tap("#mMore"); }
    }
    ok(!missed.length, `and a finger can pick every one of the seven types from its menu${missed.length ? ` (not ${missed.join(", ")})` : ""}`);
    await p.tap("#mMore"); ok(!!await reach("#mDel"), "and reach Remove marker below them");
    await ctx.close();
  }

  /* ----- a crowded note ----- */
  {
    const markers = [], html = Array.from({ length: 64 }, (_, i) => "<p>" + Array.from({ length: 5 }, (_, j) => { const m = marker(`k${i}-${j}`, TYPES[(i + j) % 7], (i + j) % 4, `idea ${j + 1} of part ${i + 1}`); markers.push(m); return `Then ${span(m)}`; }).join(", ") + ".</p>").join("");
    const { ctx, p, took } = await open(b, { markers, html }, { reducedMotion: "no-preference" });
    ok(took < 4000, `a note with ${markers.length} markers opens in ${took} ms`);
    ok(await p.evaluate(() => !document.querySelector("#editor").getAnimations({ subtree: true }).length), "with every one of them already settled");
    await p.waitForTimeout(600);
    await p.evaluate(() => { const last = [...document.querySelectorAll("#editor .ProseMirror > p")].filter(x => x.textContent).pop(), r = document.createRange(); r.selectNodeContents(last); r.collapse(false); document.querySelector("#editor .ProseMirror").focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    const ms = await p.evaluate(async () => { const t = []; for (let i = 0; i < 20; i++) { const s = performance.now(); document.execCommand("insertText", false, "a"); document.body.offsetHeight; t.push(performance.now() - s); await new Promise(r => setTimeout(r, 20)); } return t.sort((a, b) => a - b)[10]; });
    ok(ms < 60 && /a{20}/.test(await p.textContent("#editor .ProseMirror")), `typing in it stays quick (${ms.toFixed(1)} ms a letter)`);
    await ctx.close();
  }

  /* ----- the card ----- */
  for (const theme of ["light", "dark"]) {
    const { ctx, p } = await open(b, grid, {}, theme);
    await p.addScriptTag({ content: axe });
    const bad = [];
    for (const t of TYPES) {
      await p.evaluate(t => document.querySelector(`#editor .pin[data-pin="${t}-1"]`).click(), t); await p.waitForSelector(`.mws[data-type="${t}"]`);
      await p.click("#mMast"); await p.waitForTimeout(50);
      const v = await p.evaluate(async () => (await axe.run(".mws", { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(" ") + " " + (n.any[0]?.message || "")).join(" | ")}`));
      v.forEach(x => bad.push(`${t} ${x}`));
      if (await p.evaluate(() => new Set([...document.querySelectorAll(".mastpick .seal")].map(e => e.getAttribute("class"))).size) !== 3) bad.push(`${t}: the three choices don't show their badges`);
      await p.click("#mClose"); await p.waitForSelector(".mws", { state: "detached" });
    }
    ok(!bad.length, `the card has no WCAG A/AA problems for any type, ${theme}${bad.length ? "\n      " + bad.join("\n      ") : ""}`);
    await ctx.close();
  }

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\nmarkers: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
