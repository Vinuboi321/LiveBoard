/* Writing with an Apple Pencil while a hand rests on the screen, on an iPad-sized screen: the sequences a real hand makes
   (before, during and after the pencil, two contacts, on a marker card, a touch that is cancelled or spreads into a palm)
   never close, unlock, press, scroll or lose anything, and a deliberate finger still does what it did. Also quick dots and
   dashes, the page's edges and end, long notes, turning the iPad, leaving the app, the pen bar, Ink or Text, and the
   recorder. The events are simulated: Scribble, pressure and how it feels need a real iPad. Part of `npm test`.
   ENGINE=webkit runs it in Safari's engine; SHOTS=/some/dir saves pictures; ONLY=name runs one part. */
const pw = require("playwright"), path = require("path"), fs = require("fs"), os = require("os");
const BASE = process.env.BASE_URL || "http://localhost:4173/", ENGINE = process.env.ENGINE || "chromium", SHOTS = process.env.SHOTS;
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

/** In the page: a pencil and fingers that send what an iPad sends (pointer, then touch events, then the click of a tap). */
function hands() {
  const under = (x, y) => document.elementFromPoint(x, y) || document.body, held = new Map(), CAN = typeof Touch === "function" && typeof TouchEvent === "function";
  const touchEv = (kind, target, id, x, y, r, type) => {
    if (!CAN) return true;
    let t; try { t = new Touch({ identifier: id, target, clientX: x, clientY: y, radiusX: r, radiusY: r }); } catch { return true; }
    if (type === "stylus") Object.defineProperty(t, "touchType", { value: "stylus" });
    const all = /end|cancel/.test(kind) ? [] : [t];
    return target.dispatchEvent(new TouchEvent(kind, { bubbles: true, cancelable: true, composed: true, touches: all, targetTouches: all, changedTouches: [t] }));
  };
  const pt = (kind, target, o) => target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: kind !== "pointercancel", composed: true, button: 0, buttons: 1, ...o }));
  try { new Touch({ identifier: 1, target: document }); window.canTouch = CAN; } catch { window.canTouch = false; } // desktop WebKit can't make them
  window.pen = {
    down(x, y, pressure = 0.5) { const target = under(x, y); held.set(1, { target, x, y }); pt("pointerdown", target, { pointerId: 1, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure, width: 1, height: 1 }); return touchEv("touchstart", target, 1, x, y, 0.5, "stylus"); },
    move(x, y, pressure = 0.5) { const h = held.get(1); pt("pointermove", h.target, { pointerId: 1, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure }); },
    up(x, y) { const h = held.get(1); held.delete(1); pt("pointerup", h.target, { pointerId: 1, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: 0, buttons: 0 }); touchEv("touchend", h.target, 1, x, y, 0.5, "stylus"); },
    cancel() { const h = held.get(1); held.delete(1); pt("pointercancel", h.target, { pointerId: 1, pointerType: "pen", isPrimary: true, clientX: 0, clientY: 0, buttons: 0 }); },
    hover(x, y) { pt("pointermove", under(x, y), { pointerId: 1, pointerType: "pen", clientX: x, clientY: y, buttons: 0, pressure: 0 }); },
    line(x0, y0, x1, y1, n = 12) { this.down(x0, y0); for (let i = 1; i < n; i++) this.move(x0 + (x1 - x0) * i / (n - 1), y0 + (y1 - y0) * i / (n - 1)); this.up(x1, y1); }
  };
  window.hand = {
    /** Returns whether the browser is still free to scroll, zoom or select with it. */
    down(id, x, y, size = 30, primary = id === 20) { const target = under(x, y), h = { target, x, y, size, moved: false, stopped: false }; held.set(id, h); pt("pointerdown", target, { pointerId: id, pointerType: "touch", isPrimary: primary, clientX: x, clientY: y, width: size, height: size }); h.stopped = !touchEv("touchstart", target, id, x, y, size / 2); return !h.stopped; },
    move(id, x, y, size) { const h = held.get(id); h.size = size || h.size; h.moved = h.moved || Math.hypot(x - h.x, y - h.y) > 10; pt("pointermove", h.target, { pointerId: id, pointerType: "touch", isPrimary: id === 20, clientX: x, clientY: y, width: h.size, height: h.size }); return touchEv("touchmove", h.target, id, x, y, h.size / 2); },
    up(id) { const h = held.get(id); held.delete(id); pt("pointerup", h.target, { pointerId: id, pointerType: "touch", isPrimary: id === 20, clientX: h.x, clientY: h.y, width: h.size, height: h.size, buttons: 0 }); if (!touchEv("touchend", h.target, id, h.x, h.y, h.size / 2)) h.stopped = true;
      if (!h.moved && !h.stopped && h.target.isConnected) h.target.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1, pointerType: "touch", clientX: h.x, clientY: h.y })); },
    cancel(id) { const h = held.get(id); held.delete(id); pt("pointercancel", h.target, { pointerId: id, pointerType: "touch", isPrimary: id === 20, clientX: 0, clientY: 0 }); touchEv("touchcancel", h.target, id, h.x, h.y, 1); },
    tap(x, y, size = 28) { this.down(20, x, y, size); this.up(20); }
  };
}

(async () => {
  const b = await pw[ENGINE].launch();
  const IPAD = pw.devices["iPad Pro 11"].userAgent;
  const open = async (o = {}) => {
    const { w = 1180, h = 820, ua = IPAD, blank = false, query = "", seen = true, scheme = "light" } = o;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: ENGINE === "chromium", userAgent: ua, serviceWorkers: "block", colorScheme: scheme });
    await ctx.addInitScript(seen => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); if (seen) localStorage.setItem("lb-pencil", "1"); } catch {} }, seen);
    await ctx.addInitScript(hands);
    const p = await ctx.newPage(); p.setDefaultTimeout(12000);
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await p.goto(BASE + query); await p.waitForSelector("#dial");
    if (blank) await p.evaluate(() => document.querySelector(".hbtn[data-act='blank']").click()); else await p.press("#dial", "Enter"); // the note in front
    await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(1000);
    return p;
  };
  const kept = p => p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").get(location.hash.replace("#note-", "")); q.onsuccess = () => { res(q.result?.ink || []); r.result.close(); }; }; }));
  /** The saved ink, once it has stopped changing (a busy machine saves late). */
  const ink = async p => { await p.waitForTimeout(300); for (let was = "", same = 0; ;) { const k = await kept(p), now = JSON.stringify(k.map(s => s.id)); same = now === was ? same + 1 : 0; was = now; if (same > 1) return k; await p.waitForTimeout(100); } };
  const sheet = p => p.$eval("#ewrap", e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
  const locked = p => p.$eval("#editor .ProseMirror", e => e.getAttribute("contenteditable") === "false");
  const card = p => p.evaluate(() => !!document.querySelector(".mws:not(.closing)"));
  const openCard = async p => { await p.evaluate(() => document.querySelector("#editor .pin").click()); await p.waitForSelector(".mws:not(.closing)"); await p.waitForTimeout(350); };
  /** A spot on the sheet the card isn't over. */
  const beside = p => p.evaluate(() => { const c = document.querySelector(".mws")?.getBoundingClientRect(), r = document.querySelector("#ewrap").getBoundingClientRect(); for (let y = Math.max(r.top, 90) + 60; y < Math.min(r.bottom, innerHeight - 120); y += 30) for (const x of [r.left + 60, r.right - 230]) if (!c || x + 170 < c.left - 10 || x > c.right + 10) { const t = document.elementFromPoint(x, y); if (t.closest("#ewrap") && !t.closest(".pin, .mk, .mout, button")) return { x, y }; } return null; });
  const quiet = p => p.waitForTimeout(700);
  const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}.png`) }); } };

  const parts = {
    /* ----- a marker card open beside the writing ----- */
    async card() {
      const p = await open(); await openCard(p);
      let at = await beside(p);
      ok(!!at, "there's room to write beside an open card");
      await p.evaluate(({ x, y }) => { hand.down(20, x + 40, y + 60, 34); }, at); await p.waitForTimeout(150);
      ok(await card(p), "a hand landing beside an open card, before the pencil, doesn't close it");
      await p.evaluate(({ x, y }) => { pen.line(x, y, x + 120, y + 6); hand.up(20); }, at); await p.waitForTimeout(200);
      ok(await card(p) && (await ink(p)).length === 1, "writing beside it, and lifting the hand after, leaves it open, and the line is kept");
      const c = await p.$eval(".mws", e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20, l: r.left, t: r.top }; });
      await p.evaluate(({ at, c }) => { hand.down(20, c.x, c.y, 70); pen.down(at.x, at.y + 30); hand.move(20, c.x + 25, c.y + 30); pen.move(at.x + 60, at.y + 34); hand.move(20, c.x + 40, c.y + 50); pen.up(at.x + 90, at.y + 34); hand.up(20); }, { at, c });
      const c2 = await p.$eval(".mws", e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top }; });
      ok(await card(p) && Math.abs(c.l - c2.l) < 1 && Math.abs(c.t - c2.t) < 1 && (await ink(p)).length === 2, "a hand resting on the card itself doesn't drag it, press it or close it while the pencil writes");
      await p.evaluate(({ x, y }) => { pen.down(x + 130, y + 10); pen.up(x + 130, y + 10); }, at);
      ok(await card(p) && (await ink(p)).length === 3, "a dot right after a word is a dot, not a tap that closes the card");
      await quiet(p);
      // the card's menu redraws itself as a type is picked, so what was tapped is gone by the time the tap is settled
      const was = await p.getAttribute(".mws", "data-type"), pick = was === "explain" ? "note" : "explain";
      await p.evaluate(() => document.querySelector("#mMore").click()); await p.waitForSelector("#mMenu:not([hidden])");
      await p.evaluate(t => { const e = document.querySelector(`#mMenu [data-t="${t}"]`); e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); hand.tap(r.left + r.width / 2, r.top + r.height / 2); }, pick); await p.waitForTimeout(400);
      ok(await card(p) && await p.getAttribute(".mws", "data-type") === pick, "a finger can pick another type in the card, and it stays open");
      await quiet(p);
      await p.evaluate(({ x, y }) => { hand.down(20, x, y, 30); hand.move(20, x, y + 40); hand.cancel(20); }, at); await p.waitForTimeout(150);
      ok(await card(p), "scrolling with a finger beside the card doesn't close it");
      await p.evaluate(({ x, y }) => hand.tap(x, y + 120), at); await p.waitForTimeout(250);
      ok(!(await card(p)), "a clean finger tap outside still closes it");
      await p.waitForTimeout(1500); await openCard(p);
      const far = await p.evaluate(() => { const c = document.querySelector(".mws").getBoundingClientRect(), r = document.querySelector("#ewrap").getBoundingClientRect(); return { x: c.left > innerWidth - c.right ? r.left + 40 : r.right - 60, y: innerHeight - 60 }; });
      const n = (await ink(p)).length;
      await p.evaluate(({ x, y }) => { pen.down(x, y); pen.up(x, y); }, far); await p.waitForTimeout(250);
      ok(!(await card(p)) && (await ink(p)).length === n, "a pencil tap well away from any writing closes it too, and leaves no dot");
      await p.context().close();
    },
    /* ----- the text stays locked under a hand ----- */
    async lock() {
      const p = await open(), s = await sheet(p), para = await p.$eval("#editor p", e => { const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 8 }; });
      ok(await locked(p), "on an iPad the text starts locked, so Scribble has nothing to take");
      await p.evaluate(({ x, y }) => { hand.down(20, x, y, 40); }, para);
      ok(await locked(p), "a hand landing on the text, before the pencil, leaves it locked");
      await p.evaluate(({ x, y }) => { pen.line(x, y + 90, x + 90, y + 94); }, para);
      await p.evaluate(({ x, y }) => { hand.up(20); hand.down(20, x + 20, y, 40); hand.up(20); }, para);
      ok(await locked(p) && (await ink(p)).length === 1, "so does one that lifts and lands again straight after the stroke");
      await quiet(p);
      await p.evaluate(({ x, y }) => { hand.down(20, x, y, 38); hand.down(21, x + 90, y + 40, 44); pen.line(x + 100, y + 100, x + 180, y + 100); hand.up(21); hand.up(20); }, para);
      ok(await locked(p) && (await ink(p)).length === 2, "two contacts of the same hand change nothing");
      await quiet(p);
      await p.evaluate(({ x, y }) => { hand.down(20, x, y, 36); hand.move(20, x + 2, y + 2, 70); hand.up(20); }, para);
      ok(await locked(p), "a touch that spreads out into a palm is a palm");
      await p.evaluate(({ x, y }) => hand.tap(x, y, 96), para);
      ok(await locked(p), "and a big contact is one even with no pencil about");
      await quiet(p);
      const free = await p.evaluate(({ x, y }) => { const a = hand.down(20, x, y, 30), c = hand.move(20, x, y - 60); hand.cancel(20); return a && c; }, para);
      ok(free && await locked(p), "one finger still scrolls, and scrolling doesn't unlock the text");
      const two = await p.evaluate(({ x, y }) => { const a = hand.down(20, x, y, 30), c = hand.down(21, x + 200, y, 30), d = hand.move(21, x + 240, y); hand.cancel(20); hand.cancel(21); return a && c && d; }, para);
      ok(two, "two fingers are left to the browser (zoom)");
      const stop = await p.evaluate(({ x, y }) => { pen.down(x, y + 130); const a = hand.down(20, x + 60, y + 200, 30); const z = document.body.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true })), m = document.body.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })), q = document.body.dispatchEvent(new Event("selectstart", { bubbles: true, cancelable: true })); pen.move(x + 50, y + 130); pen.up(x + 50, y + 130); hand.up(20); return (!a || !window.canTouch) && !z && !m && !q; }, para);
      ok(stop, "while the pencil is down a touch can't scroll, zoom, select or open a menu");
      ok(await p.$eval("#ptitle", e => e.readOnly), "the title is locked with the text, so Scribble doesn't reach for it");
      await quiet(p);
      const plain = await p.evaluate(() => { for (const e of document.querySelectorAll("#editor p")) { if (e.querySelector(".pin, .mk")) continue; const r = e.getBoundingClientRect(); for (let x = r.left + 20; x < r.right; x += 40) { const t = document.elementFromPoint(x, r.top + 10); if (r.top > 100 && r.bottom < innerHeight - 90 && t === e && e.textContent.length > 20) return { x, y: r.top + 10 }; } } });
      await p.touchscreen.tap(plain.x, plain.y); await p.waitForTimeout(200);
      ok(!(await locked(p)) && await p.evaluate(() => !!document.activeElement.closest(".ProseMirror")), "a tap on the text opens it for typing, with the cursor in it");
      await p.keyboard.type("Zq");
      ok(/Zq/.test(await p.textContent("#editor")), "and typing works");
      await p.evaluate(({ x, y }) => pen.hover(x, y), { x: s.x + 80, y: s.y + 200 });
      ok(await locked(p), "the pencil coming near locks it again");
      await quiet(p);
      const t = await p.$eval("#ptitle", e => { const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; });
      await p.touchscreen.tap(t.x, t.y); await p.waitForTimeout(150);
      ok(await p.$eval("#ptitle", e => !e.readOnly && document.activeElement === e), "a tap on the title opens it");
      await p.context().close();
    },
    /* ----- no stroke is ever lost ----- */
    async strokes() {
      const p = await open({ blank: true }), s = await sheet(p), X = s.x + 80, Y = s.y + 60;
      await p.evaluate(([x, y]) => { pen.down(x, y); pen.move(x + 40, y); pen.move(x + 80, y); pen.cancel(); }, [X, Y]);
      let k = await ink(p);
      ok(k.length === 1 && k[0].pts.length >= 9 && Math.max(...k[0].pts.filter((_, i) => i % 3 === 0)) * s.w < 170, "a stroke the system cuts short keeps what was drawn");
      await p.evaluate(([x, y]) => { pen.down(x, y); pen.move(x + 30, y); pen.down(x, y + 30); pen.move(x + 30, y + 30); pen.up(x + 30, y + 30); }, [X, Y + 30]);
      ok((await ink(p)).length === 3, "a stroke whose end never arrived is kept when the next one starts");
      // an i, a colon, an equals sign: quick, short, some with no move event at all
      await p.evaluate(([x, y]) => { pen.down(x, y); pen.up(x, y + 9); pen.down(x, y - 6); pen.up(x, y - 6); pen.down(x + 20, y); pen.up(x + 20, y); pen.down(x + 20, y + 8); pen.up(x + 20, y + 8); pen.down(x + 40, y); pen.up(x + 54, y); pen.down(x + 40, y + 6); pen.up(x + 54, y + 6); }, [X, Y + 120]);
      k = await ink(p);
      ok(k.length === 9 && k[3].pts.length === 6 && k[4].pts.length === 3 && k[7].pts.length === 6, `quick dots and dashes are all caught (${k.length} strokes)`);
      await p.evaluate(([x, y]) => { hand.down(20, x + 80, y + 60, 60); for (let i = 0; i < 30; i++) pen.line(x + (i % 10) * 22, y + Math.floor(i / 10) * 24, x + (i % 10) * 22 + 12, y + Math.floor(i / 10) * 24 + 10, 5); hand.up(20); }, [X, Y + 160]);
      ok((await ink(p)).length === 39, "thirty strokes with no gap between them are thirty strokes");
      await p.evaluate(([x, y]) => pen.down(x, y, 0), [X + 300, Y]);
      await p.evaluate(([x, y]) => { pen.move(x + 20, y, 0.2); pen.move(x + 40, y, 0.2); pen.up(x + 40, y); }, [X + 300, Y]);
      k = await ink(p);
      ok(k[39].pts[2] === 0.2, "a stroke doesn't start with a blob when the first touch comes without its pressure");
      const tool = await p.evaluate(() => { const r = document.querySelector('.penbar [data-t="erase"]').getBoundingClientRect(), u = document.querySelector('.penbar [data-a="undo"]').getBoundingClientRect(); return { e: [r.left + 22, r.top + 22], u: [u.left + 22, u.top + 22] }; });
      await p.evaluate(({ e, u, X, Y }) => { pen.down(X, Y); hand.down(20, ...e, 40); pen.move(X + 40, Y); hand.up(20); hand.down(20, ...u, 40); pen.up(X + 60, Y); hand.up(20); }, { ...tool, X, Y: Y + 300 });
      ok((await ink(p)).length === 41 && await p.getAttribute('.penbar [data-t="pen"]', "aria-pressed") === "true", "a hand resting on the pen bar doesn't press it");
      await p.waitForTimeout(160);
      await p.evaluate(u => hand.tap(...u, 26), tool.u);
      ok((await ink(p)).length === 40, "the other hand can tap Undo right after a stroke");
      await p.context().close();
    },
    /* ----- everywhere on the page ----- */
    async page() {
      const p = await open({ blank: true }); let s = await sheet(p); const all = await p.$eval("#paper", e => { const r = e.getBoundingClientRect(); return { x: r.left, r: r.right }; }); // the whole sheet, the writing's column being part of it
      await p.evaluate(({ s, a }) => { pen.line(a.x + 3, s.y + 40, a.x + 60, s.y + 40); pen.line(a.r - 60, s.y + 60, a.r + 30, s.y + 60); pen.line(a.x + 1, s.y + 90, a.x + 40, s.y + 90); }, { s, a: all });
      let k = await ink(p);
      ok(k.length === 3 && k.every(st => st.pts.every((v, i) => i % 3 !== 0 || (s.x + v * s.w > all.x && s.x + v * s.w < all.r))) && k[0].pts[0] < 0 && k[1].pts.at(-3) > 1, "writing works from edge to edge of the sheet, and stays on it");
      const y0 = Math.min(s.b + 30, 800), h0 = s.h;
      await p.evaluate(({ s, y }) => pen.line(s.x + 100, y, s.x + 200, y), { s, y: y0 });
      k = await ink(p); s = await sheet(p);
      ok(k.length === 4 && Math.abs(k[3].pts[1] * s.w - (y0 - s.y)) < 3, "writing below the end of the sheet lands where it was written");
      ok(s.h > h0 && s.b - y0 > 300, `and the sheet grows, with room left to go on (${Math.round(h0)} to ${Math.round(s.h)})`);
      ok(await p.$eval("#ewrap .inkcanvas", (c, at) => { const r = c.getBoundingClientRect(), d = c.width / r.width, q = c.getContext("2d").getImageData((at[0] - r.left) * d, (at[1] - r.top - 4) * d, 20, 8 * d).data; return q.some((v, i) => i % 4 === 3 && v); }, [s.x + 150, y0]), "and it's drawn there");
      await p.context().close();
      // over what's already on a note: its markers, and what markers wrote
      const q = await open();
      const pin = await q.$eval("#editor .pin", e => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await q.evaluate(({ x, y }) => pen.line(x, y, x - 60, y + 30), pin);
      ok((await ink(q)).length === 1 && !(await card(q)), "a stroke that starts on a marker's badge is ink");
      await q.evaluate(({ x, y }) => { pen.down(x, y); pen.up(x, y); }, pin); await q.waitForTimeout(200);
      ok(await card(q) && (await ink(q)).length === 1, "and a tap on it opens the marker");
      await q.context().close();
    },
    /* ----- long notes, turning the iPad, coming back ----- */
    async keep() {
      const p = await open();
      await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const db = r.result, st = db.transaction("notes", "readwrite").objectStore("notes"), q = st.get(location.hash.replace("#note-", ""));
        q.onsuccess = () => { const ink = []; for (let i = 0; i < 90; i++) ink.push({ id: "old" + i, tool: i % 9 ? "pen" : "hl", color: i % 9 ? "#1f2430" : "#ffd43b", w: i % 9 ? 2.4 : 16, pts: Array.from({ length: 30 }, (_, k) => [0.1 + k * 0.02, 0.1 + i * 0.12, 0.5]).flat() }); st.put({ ...q.result, ink }).onsuccess = () => { db.close(); res(); }; }; }; }));
      await p.reload(); await p.waitForSelector("#editor .ProseMirror"); await p.waitForTimeout(900);
      const before = JSON.stringify(await kept(p));
      const seen = () => p.evaluate(() => { const c = document.querySelector("#ewrap .inkcanvas"), r = c.getBoundingClientRect(), W = document.querySelector("#ewrap").getBoundingClientRect(); // every old line in view: is there ink where it should be?
        const g = c.getContext("2d"), d = c.width / r.width; let want = 0, got = 0; for (let i = 0; i < 90; i++) { const y = W.top + (0.1 + i * 0.12) * W.width; if (y < 90 || y > innerHeight - 10) continue; want++; const x = W.left + 0.3 * W.width; const q = g.getImageData(Math.round((x - r.left) * d), Math.round((y - r.top - 4) * d), 4, Math.round(9 * d)).data; if (q.some((v, k) => k % 4 === 3 && v)) got++; } return { want, got, area: c.width * c.height }; });
      const shown = async m => { const v = await seen(); ok(v.want > 2 && v.want === v.got && v.area < 16777216, `${m} (${JSON.stringify(v)})`); };
      await shown("a very long note's ink is drawn, on a canvas an iPad can hold");
      for (const f of [0.5, 1]) { await p.$eval("#stage", (e, f) => { e.scrollTop = (e.scrollHeight - e.clientHeight) * f * 0.94; }, f); await p.waitForTimeout(250); await shown(`and still there scrolled ${f * 100}% down`); }
      const at = await beside(p);
      await p.evaluate(({ x, y }) => pen.line(x, y, x + 100, y + 4), at);
      let k = await ink(p), s = await sheet(p);
      ok(k.length === 91 && Math.abs(k[90].pts[1] * s.w + s.y - at.y) < 3, "a line written far down lands under the pencil");
      await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(400);
      await shown("turned upright, the ink is where it was on the page");
      await p.setViewportSize({ width: 580, height: 820 }); await p.waitForTimeout(400);
      await shown("so it is in Split View");
      await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(400);
      await shown("and turned back");
      // the iPad is turned, or the app is left, in the middle of a stroke
      await p.evaluate(({ x, y }) => { pen.down(x, y); pen.move(x + 30, y); }, at);
      await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(200);
      await p.evaluate(({ x, y }) => { pen.move(x + 50, y); pen.up(x + 50, y); }, at);
      ok((await ink(p)).length === 92, "a stroke under way while the screen turns is kept");
      await p.evaluate(({ x, y }) => { pen.down(x, y + 60); pen.move(x + 30, y + 60); pen.move(x + 60, y + 60); Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }); document.dispatchEvent(new Event("visibilitychange")); }, at);
      await p.waitForTimeout(150);
      ok((await kept(p)).length === 93, "leaving the app in the middle of a stroke keeps it, and saves it at once");
      await p.evaluate(() => { const c = document.querySelector("#ewrap .inkcanvas"); c.getContext("2d").setTransform(1, 0, 0, 1, 0, 0); c.getContext("2d").clearRect(0, 0, c.width, c.height); Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
      await shown("coming back draws everything again");
      for (let i = 0; i < 3; i++) await p.evaluate(() => document.querySelector('.penbar [data-a="undo"]').click());
      ok(JSON.stringify(await ink(p)) === before, "undoing it all leaves the old ink exactly as it was");
      await p.evaluate(({ x, y }) => { pen.line(x, y, x + 80, y); location.hash = ""; }, at);
      await p.waitForSelector("#dial"); await p.waitForTimeout(300);
      ok(await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => res(Math.max(...q.result.map(n => n.ink?.length || 0)) === 91); }; })), "a stroke written just before leaving the note is saved");
      await p.context().close();
    },
    /* ----- the line follows the pencil: no more work per move on a full note than on an empty one ----- */
    async quick() {
      const p = await open(), at = await beside(p);
      const n = await p.evaluate(({ x, y }) => { let page = 0, wet = 0, layout = 0; const P = CanvasRenderingContext2D.prototype, st = P.stroke, cl = P.clearRect, gb = Element.prototype.getBoundingClientRect;
        pen.down(x, y); P.stroke = function () { this.canvas.closest?.("#ewrap") ? page++ : wet++; return st.apply(this, arguments); }; P.clearRect = function () { if (this.canvas.closest?.("#ewrap")) page++; return cl.apply(this, arguments); }; Element.prototype.getBoundingClientRect = function () { layout++; return gb.apply(this, arguments); };
        for (let i = 1; i <= 50; i++) pen.move(x + i * 2, y + Math.sin(i) * 4); const r = { page, wet, layout }; P.stroke = st; P.clearRect = cl; Element.prototype.getBoundingClientRect = gb; pen.up(x + 100, y); return r; }, at);
      ok(n.page === 0 && n.wet <= 110 && n.layout === 0, `a move draws only the newest piece of the line: the page's ink isn't touched and nothing is measured (${JSON.stringify(n)} for 50 moves)`);
      await p.context().close();
    },
    /* ----- the pen bar, and Ink or Text ----- */
    async bar() {
      const first = await open({ seen: false });
      ok(await first.isHidden(".penbar"), "no pen bar on an iPad until a pencil is used");
      const f = await beside(first); await first.evaluate(({ x, y }) => pen.line(x, y, x + 60, y), f);
      ok(await first.isVisible(".penbar") && await first.getAttribute('.penbar [data-mode="ink"]', "aria-pressed") === "true", "the first stroke brings it, on Ink");
      await first.context().close();
      const p = await open();
      ok(await p.isVisible(".penbar"), "where a pencil has been used, it's there from the start");
      const small = await p.$$eval(".penbar button", bs => bs.filter(b => b.offsetWidth).map(b => { const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = (dx, dy) => b.contains(document.elementFromPoint(x + dx, y + dy)); return [b.getAttribute("aria-label") || b.textContent, hit(-21, 0) && hit(21, 0), hit(0, -21) && hit(0, 21)]; }).filter(v => !v[1] || !v[2]));
      ok(!small.length, "everything on it takes a finger (44px)" + (small.length ? ": not " + JSON.stringify(small) : ""));
      const names = await p.$$eval(".penbar button", bs => bs.filter(b => b.offsetWidth).map(b => b.getAttribute("aria-label") || b.textContent));
      ok(names.length === 8, `and it's short: ${names.join(", ")}`);
      await shot(p, "bar-ink");
      await p.click('.penbar [data-a="opts"]');
      ok(await p.isVisible(".penbar .inkpop [data-c='#e5484d']") && await p.isVisible(".penbar .inkpop [data-t='lasso']"), "colors, sizes and the other tools are behind ⋯");
      await shot(p, "bar-open");
      await p.click(".penbar .inkpop [data-c='#e5484d']");
      const at = await beside(p); await p.evaluate(({ x, y }) => pen.line(x, y, x + 60, y), at);
      ok((await ink(p))[0].color === "#e5484d" && await p.isHidden(".penbar .inkpop"), "a color picked there is what the pen writes with, and writing closes it");
      for (const [d, x, y] of [["left", 20, 400], ["top", 600, 90], ["right", 1165, 420]]) {
        const g = await p.$eval(".pbgrip", e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
        await p.mouse.move(...g); await p.mouse.down(); await p.mouse.move(x, y, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(80);
        const r = await p.$eval(".penbar", e => { const r = e.getBoundingClientRect(), t = document.querySelector("#stage").getBoundingClientRect().top; return { d: e.dataset.dock, in: r.left >= 0 && r.right <= innerWidth && r.top >= t && r.bottom <= innerHeight, v: r.height > r.width }; });
        ok(r.d === d && r.in && r.v === (d !== "top"), `dragged to the ${d}, it stays there (${JSON.stringify(r)})`);
        await p.click('.penbar [data-a="opts"]'); const o = await p.$eval(".penbar .inkpop", e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
        ok(o, `and what opens from it fits the screen`); await shot(p, "bar-" + d); await p.click('.penbar [data-a="opts"]');
      }
      await p.reload(); await p.waitForSelector(".penbar:not([hidden])"); await p.waitForTimeout(500);
      ok(await p.getAttribute(".penbar", "data-dock") === "right", "it's where it was put the next time");
      await p.focus(".pbgrip"); await p.keyboard.press("ArrowDown");
      ok(await p.getAttribute(".penbar", "data-dock") === "bottom", "the arrow keys move it too");

      /* Text: Scribble has the pencil */
      ok(!(await p.$(".notetools [data-a='transcribe']")), "Transcribe isn't in the Marker menu any more: there's one switch");
      const y0 = await p.evaluate(() => document.querySelector("#editor p").getBoundingClientRect().top);
      await p.click('.penbar [data-mode="text"]'); await p.waitForTimeout(200);
      const n0 = (await ink(p)).length;
      const st = await p.evaluate(() => { const pm = document.querySelector("#editor .ProseMirror"), last = pm.lastElementChild; return { edit: pm.getAttribute("contenteditable"), empty: !last.textContent, hint: getComputedStyle(last, "::before").content, below: pm.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom, p0: document.querySelector("#editor p").getBoundingClientRect().top }; });
      ok(st.edit === "true" && st.empty && /Write here/.test(st.hint) && st.below > 200, `on Text the page is open to Scribble, says where to write, and empty space below takes it (${JSON.stringify(st)})`);
      ok(Math.abs(st.p0 - y0) < 1, "and nothing already on the page moves");
      ok(await p.isHidden('.penbar [data-t="pen"]') && await p.isVisible('.penbar [data-mode="ink"]'), "the bar keeps only what Text needs");
      await p.$eval("#editor .ProseMirror > :last-child", e => e.scrollIntoView({ block: "center" })); await p.waitForTimeout(100); await shot(p, "bar-text");
      const w = await p.$eval("#editor .ProseMirror > :last-child", e => { const r = e.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; });
      const line = () => p.evaluate(({ x, y }) => pen.line(x, y, x + 120, y), w);
      await line(); await p.waitForTimeout(2700);
      ok(!/Scribble/.test(await p.textContent("#toast")), "one try with no words says nothing");
      await line(); await p.waitForTimeout(2700);
      ok(/Turn on Scribble/.test(await p.textContent("#toast")) && (await ink(p)).length === n0, "if the pencil's writing isn't turned into words, it says how to switch Scribble on, and draws nothing");
      await p.evaluate(() => { document.querySelector("#toast").textContent = ""; }); await line(); await line(); await p.waitForTimeout(2700);
      ok(!/Scribble/.test(await p.textContent("#toast")), "once");
      await p.reload(); await p.waitForSelector(".penbar:not([hidden])"); await p.waitForTimeout(500);
      ok(await p.getAttribute('.penbar [data-mode="text"]', "aria-pressed") === "true" && !(await locked(p)), "the side is remembered on this device");
      await p.evaluate(() => { const pm = document.querySelector("#editor .ProseMirror"); pm.focus(); getSelection().selectAllChildren(pm.lastElementChild); }); await p.keyboard.type("osmosis"); await p.waitForTimeout(100);
      await p.evaluate(({ x, y }) => { hand.down(20, x, y, 60); hand.up(20); }, w);
      ok(/osmosis/.test(await p.$eval("#editor .ProseMirror", e => e.textContent)), "words go in, and a palm changes nothing");
      await p.waitForTimeout(1400);
      ok(await p.$eval("#editor .ProseMirror", e => !e.lastElementChild.textContent), "with a fresh line under them");
      await p.click('.penbar [data-a="undo"]');
      ok(!/osmosis/.test(await p.$eval("#editor .ProseMirror", e => e.textContent)), "undo on the bar takes the words back");
      await p.click('.penbar [data-mode="ink"]'); const a2 = await beside(p); await p.evaluate(({ x, y }) => pen.line(x, y, x + 60, y), a2);
      ok((await ink(p)).length === n0 + 1 && await locked(p), "one tap on Ink and it's handwriting again");
      await p.click('.penbar [data-a="opts"]'); await p.click('.penbar .inkpop [data-a="small"]');
      ok((await p.$$eval(".penbar button", bs => bs.filter(b => b.offsetWidth).map(b => b.textContent.trim()))).join() === "Ink", "tucked away, one button still says which side it's on");
      await shot(p, "bar-small"); await p.click(".pbgrow"); ok(await p.isVisible('.penbar [data-t="pen"]'), "and opens it again");
      await p.context().close();
    },
    /* ----- PDF pages ----- */
    async pdf() {
      if (ENGINE === "webkit") return console.log("skip PDF pages: Playwright's WebKit can't keep a file in IndexedDB, so none opens");
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-pencil-")), pdf = path.join(dir, "Notes.pdf");
      const maker = await pw.chromium.launch(), mp = await maker.newPage(); // only Chromium can print a PDF
      await mp.setContent("<h1>Cell membranes</h1><p>Phospholipids form a bilayer.</p><h1 style='break-before:page'>Page two</h1>"); await mp.pdf({ path: pdf }); await maker.close();
      const p = await open();
      /** Scrolls the pane the note is in until the first page's edge is at y. */
      const roll = async (edge, y) => { await p.$eval(".pdfpage", (e, { edge, y }) => { let q = e.parentElement; while (q && !(q.scrollHeight > q.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(q).overflowY))) q = q.parentElement; (q || window).scrollBy({ top: e.getBoundingClientRect()[edge] - y, behavior: "instant" }); }, { edge, y }); await p.waitForTimeout(450); };
      const pageTop = () => p.$eval(".pdfpage", e => Math.round(e.getBoundingClientRect().top));
      await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial");
      await p.setInputFiles("#fileIn", pdf);
      await p.waitForFunction(() => document.querySelector(".pdfpage canvas")?.width > 100 && document.querySelectorAll(".pdfpage").length === 2, null, { timeout: 20000 });
      await roll("top", 100);
      const pg = await p.$eval(".pdfpage", e => { const r = e.getBoundingClientRect(); return { x: r.left, y: Math.max(r.top, 100), w: r.width }; }), y = pg.y + 200;
      const top = await pageTop();
      await p.evaluate(({ pg, y }) => { hand.down(20, pg.x + pg.w * 0.6, y + 120, 60); hand.down(21, pg.x + pg.w * 0.7, y + 180, 34); pen.line(pg.x + pg.w * 0.2, y, pg.x + pg.w * 0.5, y + 6); hand.up(21); hand.up(20); }, { pg, y });
      let k = await ink(p);
      ok(k.length === 1 && k[0].page === 0 && Math.abs(k[0].pts[0] - 0.2) < 0.02 && !(await card(p)) && Math.abs(top - 100) < 2 && await pageTop() === top, "on a PDF page a line lands where it was written, with a hand resting on the page");
      await roll("bottom", 410);
      const gap = await p.$$eval(".pdfpage", e => { const a = e[0].getBoundingClientRect(), b = e[1].getBoundingClientRect(); return { x: a.left + a.width * 0.3, y: (a.bottom + b.top) / 2 }; });
      await p.evaluate(({ x, y }) => pen.line(x, y - 40, x + 60, y + 2), gap);
      k = await ink(p);
      ok(k.length === 2 && k[1].page === 0 && k[1].pts.length > 3, "a line that runs off the end of a page stays on that page");
      await p.click('.penbar [data-mode="text"]'); await p.waitForTimeout(300);
      await roll("top", 100);
      await p.evaluate(({ x, y }) => { hand.down(20, x + 200, y + 150, 60); pen.down(x, y); pen.up(x, y); hand.up(20); }, { x: pg.x + pg.w * 0.3, y: y + 60 }); await p.waitForTimeout(500);
      ok(await p.evaluate(() => { const a = document.activeElement; return a.isContentEditable || a.tagName === "TEXTAREA"; }) && (await ink(p)).length === 2, "on Text, the pencil on a PDF page opens a box to write in, and leaves no ink");
      await p.keyboard.type("Lipids"); await p.click('.penbar [data-mode="ink"]'); await p.waitForTimeout(300);
      ok((await ink(p)).some(s => s.tool === "text" && /Lipids/.test(JSON.stringify(s))), "and the words stay on the page");
      await p.context().close(); fs.rmSync(dir, { recursive: true, force: true });
    },
    /* ----- a page opened from a marker ----- */
    async places() {
      const q = await open(), from = await q.evaluate(() => location.hash); await openCard(q);
      await q.click("[data-tab='expand']"); await q.click(".paperpick[data-paper='ruled']");
      await q.waitForFunction(h => location.hash !== h && document.querySelector("#paper")?.dataset.paper === "ruled", from); await q.waitForSelector("#editor .ProseMirror"); await q.waitForTimeout(1200);
      const s = await sheet(q), at = { x: s.x + 80, y: Math.min(Math.max(s.y, 90) + 160, 600) };
      await q.evaluate(({ x, y }) => { hand.down(20, x + 120, y + 90, 60); pen.line(x, y, x + 200, y + 4); hand.up(20); hand.down(20, 6, y, 40); hand.up(20); }, at);
      ok((await ink(q)).length === 1 && await locked(q) && await q.$eval("#paper", e => e.dataset.paper === "ruled"), "on a page opened from a marker, writing is kept, and a hand on its edge doesn't close the page");
      await shot(q, "marker-page");
      const clear = await q.evaluate(() => { const t = document.querySelector("#toast"); t.classList.add("on"); const a = t.getBoundingClientRect(), b = document.querySelector(".penbar").getBoundingClientRect(); return b.height > 0 && a.bottom <= b.top; });
      ok(clear, "a message shows above the pen bar, not over it");
      await q.context().close();
    },
    /* ----- the recorder ----- */
    async log() {
      const off = await open(); ok(!(await off.$(".pencillog")), "no recorder unless the address asks for it"); await off.context().close();
      const p = await open({ query: "?pencillog=1" }); await p.waitForSelector(".pencillog");
      const at = await beside(p);
      await p.evaluate(({ x, y }) => { hand.down(20, x + 50, y + 60, 64); pen.line(x, y, x + 90, y); hand.up(20); }, at);
      await p.evaluate(() => { navigator.clipboard.writeText = async t => { window.copied = t; }; }); await p.click(".pencillog [data-copy]");
      const t = await p.evaluate(() => window.copied), words = await p.$$eval("#editor p", ps => ps.map(e => e.textContent.trim().slice(0, 20)).filter(s => s.length > 12));
      ok(/pointerdown\S*\ttouch\t\d+\t64x64\t0\tsheet|pointerdown\S*\ttouch\t\d+\t64x64/.test(t) && /\tpen\t/.test(t) && /hand/.test(t) && /ink kept/.test(t), "it lists what came, how big the contact was, and what the app did with it");
      ok(!words.some(w => t.includes(w)) && t.split("\n").slice(5).every((l, i) => l.split("\t").length === 11 && (!i || !/\d{3,}[.,]\d/.test(l))) && t.split("\n")[5] === "ms\tevent\tfrom\t#\tsize\tmoved\ton\tapp did\tcount\tlongest gap\tslowest", "and holds no words and no positions");
      await p.context().close();
    }
  };
  const names = Object.keys(parts).filter(n => !process.env.ONLY || process.env.ONLY.split(",").includes(n));
  // three at a time: each part has its own browser window and storage
  await Promise.all([0, 1, 2].map(async () => { while (names.length) { const n = names.shift(); await parts[n]().catch(e => { errs.push(`${n}: ${e.message}`); console.log("FAIL " + n + ": " + e.message.slice(0, 600)); }); } }));
  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\npencil: all passed");
})().catch(e => { console.error(e); process.exit(1); });
