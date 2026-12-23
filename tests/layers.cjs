/* What sits over what, and the parts every surface shares (docs/design-system-plan.md), headless:
   notices wait under dialogs, dialogs cover the marker card, a toast is over everything and clear of the drift chip,
   the card's resize corners never take a tap meant for a button, every close button is the same button with a 44px
   target, and app-level z-indexes come from the scale in src/tokens.css. Part of `npm test`. */
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

/* ----- the scale ----- */
{
  const tokens = fs.existsSync("src/tokens.css") ? fs.readFileSync("src/tokens.css", "utf8") : "";
  const z = Object.fromEntries([...tokens.matchAll(/(--z-[\w-]+):\s*(\d+)/g)].map(m => [m[1], +m[2]]));
  const order = ["--z-peek", "--z-float", "--z-tab", "--z-view", "--z-card", "--z-notice", "--z-pop", "--z-dialog", "--z-toast", "--z-tour", "--z-cover", "--z-spark"];
  ok(order.every((n, i) => z[n] && (!i || z[n] > z[order[i - 1]])), "the layers are all there, in order");
  const files = fs.readdirSync("src", { recursive: true }).map(String).filter(f => f.endsWith(".css") && !f.startsWith("teacher")).map(f => path.join("src", f));
  const raw = [], unknown = [];
  for (const f of files) {
    const css = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, " "));
    for (const m of css.matchAll(/z-index:\s*([^;}]+)/g)) {
      const at = `${f}:${css.slice(0, m.index).split("\n").length} ${m[1].trim()}`;
      if (/^\d+$/.test(m[1].trim()) && +m[1] >= 750) raw.push(at);
      const v = m[1].match(/var\((--z-[\w-]+)/); if (v && !z[v[1]]) unknown.push(at);
    }
  }
  ok(!raw.length, "no app-level z-index is a bare number" + (raw.length ? ": " + raw.slice(0, 6).join(", ") + (raw.length > 6 ? ` and ${raw.length - 6} more` : "") : ""));
  ok(!unknown.length, "every layer used is in the scale" + (unknown.length ? ": " + unknown.join(", ") : ""));
}

const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const now = Date.now();
async function open(b, width, touch) {
  const ctx = await b.newContext({ viewport: { width, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript(day => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", day); }, day);
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
  await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
  await p.goto(BASE); await p.waitForSelector("#dial");
  await p.evaluate(now => new Promise((res, rej) => {
    const r = indexedDB.open("liveboard");
    r.onsuccess = () => {
      const t = r.result.transaction(["courses", "notes", "markers"], "readwrite");
      for (const s of ["courses", "notes", "markers"]) t.objectStore(s).clear();
      t.objectStore("courses").put({ id: "c", name: "Biology", color: "#2EC4B6", updatedAt: now });
      t.objectStore("notes").put({ id: "n1", courseId: "c", title: "Membranes", kind: "blank", doc: null, html: `<p><span data-marker="m1">The membrane decides what passes</span><span data-pin="m1"></span> in and out of the cell.</p>`, plain: "The membrane decides what passes in and out of the cell.", createdAt: now, updatedAt: now, openedAt: now });
      t.objectStore("markers").put({ id: "m1", noteId: "n1", type: "question", text: "The membrane decides what passes", thread: [], recallQ: "What decides what passes?", recallA: "The membrane", mastery: 0, due: now - 1000, ivl: 1, links: [], closedAt: null, createdAt: now - 1e6, updatedAt: now - 1e6 });
      t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error);
    };
  }), now);
  await p.reload(); await p.waitForSelector("#dial");
  await p.waitForFunction(() => typeof document.querySelector("#rvBtn")?.onclick === "function");
  await p.waitForTimeout(500);
  return { ctx, p };
}
const tap = (p, s) => p.evaluate(s => { const e = document.querySelector(s); if (!e) throw new Error("missing " + s); e.click(); }, s);
/** Stand-ins for the notices, drawn by the app's own styles (the real ones need a class, a crew or a new version). */
const notices = p => p.evaluate(() => {
  for (const c of ["livenotice", "duelnotice", "updatebar", "claimbar", "parentask", "sessiondone"]) {
    const n = document.createElement("div"); n.className = c + " fakenotice"; n.textContent = "Notice"; n.style.minHeight = "60px"; n.style.minWidth = "240px"; document.body.appendChild(n);
  }
});
/** Which of these are showing through at their middle, with the given surface open. */
const over = (p, sel) => p.evaluate(sel => {
  const s = document.querySelector(sel);
  return [...document.querySelectorAll(".fakenotice")].filter(n => { const r = n.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !s.contains(e); }).map(n => n.className.split(" ")[0]);
}, sel);
const toastOnTop = p => p.evaluate(() => {
  const t = document.querySelector("#toast"); t.textContent = "Saved to this device"; t.classList.add("on"); t.style.cssText = "pointer-events:auto;transition:none";
  const r = t.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  t.classList.remove("on"); t.style.cssText = ""; return e === t;
});
const HOME = "home", NOTE = "note";
const DIALOGS = [
  ["Settings", HOME, "#settingsBtn", ".sheetwrap", "#sClose"], ["Search", HOME, "#searchBtn", ".searchwrap"], ["Pro", HOME, "#proBtn", "#pro", ".proclose"],
  ["Focus", HOME, "#focusBtn", "#focusSheet", "#fcClose"], ["Recall", HOME, ".rslip", "#recallSheet", "#rsClose"], ["Crew", HOME, ".crewtab", "#friends", ".frclose"],
  ["Courses", HOME, ".rotunda", "#folderSheet", "#fsClose"], ["Calendar", HOME, "#calBtn, .calchip", "#calSheet", "#calClose"], ["New note", HOME, ".hbtn[data-act='blank']", ".newpaper", ".npx"]
];
/** Size of a button as seen, and as tapped (its ::before / ::after count when they take the tap). */
const closeLook = (p, sel) => p.evaluate(sel => {
  const e = document.querySelector(sel), r = e.getBoundingClientRect(), cs = getComputedStyle(e);
  const hit = (dx, dy) => { const x = document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2 + dx), Math.max(0, r.top + r.height / 2 + dy)); return x === e || e.contains(x); };
  return { look: `${Math.round(r.width)}x${Math.round(r.height)} ${cs.borderTopLeftRadius} ${cs.borderTopWidth}`, taps: hit(-21, 0) && hit(21, 0) && hit(0, -21) && hit(0, 21) };
}, sel);

(async () => {
  const b = await chromium.launch();
  const looks = {};
  const run = async (width, touch) => {
    const at = `at ${width}`;
    const { ctx, p } = await open(b, width, touch);
    await notices(p);
    for (const [name, , opener, sel, close] of DIALOGS) {
      await tap(p, opener); await p.waitForSelector(sel); await p.waitForTimeout(150);
      const through = await over(p, sel);
      ok(!through.length, `${name} covers the notices ${at}` + (through.length ? `: ${through.join(", ")} on top` : ""));
      ok(await toastOnTop(p), `a toast shows over ${name} ${at}`);
      if (close) {
        const c = await closeLook(p, close); (looks[c.look] ??= []).push(`${name} ${width}`);
        if (touch) ok(c.taps, `${name}'s close button has a 44px target ${at}`);
        await tap(p, close);
      } else await p.keyboard.press("Escape");
      await p.waitForSelector(sel, { state: "detached" }).catch(() => {});
    }
    await p.evaluate(() => document.querySelectorAll(".fakenotice").forEach(n => n.remove()));

    // the drift chip and a toast share the bottom of the screen
    ok(await p.evaluate(() => {
      const c = document.createElement("div"); c.className = "driftchip"; c.innerHTML = `<span>Marked where you drifted</span><button class="driftundo">Undo</button>`; document.body.appendChild(c);
      const t = document.querySelector("#toast"); t.textContent = "Saved to this device"; t.style.transition = "none"; t.classList.add("on");
      const a = c.getBoundingClientRect(), z = t.getBoundingClientRect(); c.remove(); t.classList.remove("on"); t.style.transition = "";
      return z.bottom <= a.top || z.top >= a.bottom;
    }), `a toast is clear of the drift chip's Undo ${at}`);

    // the marker card
    await p.evaluate(() => { location.hash = "#note-n1"; });
    await p.waitForSelector('#editor .pin[data-pin="m1"]'); await p.waitForTimeout(400);
    await p.evaluate(() => document.activeElement?.blur());
    await p.locator('#editor .pin[data-pin="m1"]').click(); await p.waitForSelector(".mws"); await p.waitForTimeout(400);
    const stolen = await p.evaluate(() => [...document.querySelectorAll(".mws button:not(.wsresize):not(.wsgrab)")].filter(e => {
      const r = e.getBoundingClientRect(), c = document.querySelector(".mws").getBoundingClientRect(); if (!r.width || !r.height) return false;
      if (e.closest(".wstabs") && (r.left < c.left + 16 || r.right > c.right - 16)) return false; // a tool part-way round the arc, at the very edge
      return [[.5, .5], [.08, .5], [.92, .5], [.5, .12], [.5, .88]].some(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.closest(".wsresize"));
    }).map(e => e.id || e.textContent.trim().slice(0, 20)));
    ok(!stolen.length, `the card's resize edges never take a button's tap ${at}` + (stolen.length ? ": " + stolen.join(", ") : ""));
    ok(await p.evaluate(() => { const r = document.querySelector(".mws").getBoundingClientRect(); return !!document.elementFromPoint(r.right - 11, r.bottom - 11)?.closest(".wsresize-se"); }), `the resize corner still takes a pull ${at}`);
    if (touch) ok((await closeLook(p, "#mClose")).taps, `the marker card's close button has a 44px target ${at}`);
    // the ••• menu can reach up over the head on a short card; nothing of the head shows through it
    ok(await p.evaluate(() => {
      const c = document.querySelector(".mws"), m = document.querySelector("#mMenu"), was = c.style.cssText; document.querySelector("#mMore").click();
      c.style.height = "240px"; m.style.maxHeight = "none";
      const r = m.getBoundingClientRect(), x = document.querySelector("#mClose").getBoundingClientRect(), px = Math.min(x.left + 4, r.right - 4), py = x.top + x.height / 2;
      const reach = px > x.left && px < x.right && py > r.top && py < r.bottom, on = !!document.elementFromPoint(px, py)?.closest("#mMenu");
      document.querySelector("#mMore").click(); c.style.cssText = was; m.style.maxHeight = ""; return reach && on;
    }), `the ••• menu covers the card's × where they meet ${at}`);
    for (const [name, opener, sel] of [["Settings", "#settingsBtn", ".sheetwrap"], ["Pro", "#proBtn", "#pro"], ["Focus", "#focusBtn", "#focusSheet"]]) {
      await tap(p, opener); await p.waitForSelector(sel); await p.waitForTimeout(100);
      ok(await p.evaluate(sel => { const c = document.querySelector(".mws"); if (!c) return true; const r = c.getBoundingClientRect(); return document.querySelector(sel).contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }, sel), `${name} covers an open marker card ${at}`);
      await p.keyboard.press("Escape"); await p.waitForSelector(sel, { state: "detached" }).catch(() => {});
    }
    await ctx.close();
  };
  await Promise.all([run(1280, false), run(390, true)]);
  ok(Object.keys(looks).length === 1, "every close button is the same button" + (Object.keys(looks).length > 1 ? ": " + Object.entries(looks).map(([k, v]) => `${k} (${v.join(", ")})`).join("; ") : ""));
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n${errs.join("\n")}` : "\nlayers: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
