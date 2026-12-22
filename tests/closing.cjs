/* Closing or reloading right after an edit keeps it. A database write that starts while the page closes is cut off, so the
   open note's last moments are kept in localStorage and put back on the next open (src/store.ts, keepUnsaved).
   Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const KEY = "lb-unsaved:liveboard";

(async () => {
  const b = await chromium.launch();
  const fresh = async () => {
    const ctx = await b.newContext({ serviceWorkers: "block" }), p = await ctx.newPage();
    await ctx.addInitScript(() => { try { localStorage.setItem("lb-toured", "1"); } catch {} });
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(400);
    await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
    await p.waitForSelector("#editor .ProseMirror"); await p.click("#editor .ProseMirror");
    return p;
  };
  const rows = (p, store) => p.evaluate(s => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { res(q.result); r.result.close(); }; }; }), store);
  const noteId = async p => (await rows(p, "notes")).sort((a, b) => b.createdAt - a.createdAt)[0].id;
  const reload = async p => { await p.reload(); await p.waitForSelector("#editor .ProseMirror"); };

  // words typed the instant before a reload
  let p = await fresh();
  await p.keyboard.type("The last sentence of the lecture.");
  await reload(p);
  ok(/The last sentence of the lecture\./.test(await p.textContent("#editor")), "text typed just before a reload is still there");
  ok(await p.evaluate(k => localStorage.getItem(k) === null, KEY), "and nothing is left waiting once it's put back");
  const id = await noteId(p), out = await rows(p, "outbox");
  ok(out.some(o => o.key === `notes:${id}`), "it's queued to upload like any other edit");

  // a marker captured the instant before a reload
  await p.click("#editor .ProseMirror"); await p.click("#moreBtn"); await p.click("#captureLost"); await p.waitForSelector("#editor .pin");
  await reload(p);
  ok(!!(await p.waitForSelector("#editor .pin", { timeout: 4000 }).catch(() => null)), "a point captured just before a reload keeps its marker");
  ok((await rows(p, "markers")).filter(m => m.noteId === id && !m.deleted && !m.detachedAt).length === 1, "and the marker is still attached to its place");

  // typing without a pause still reaches the database
  await p.click("#editor .ProseMirror"); await p.keyboard.press("End");
  const typing = p.keyboard.type(" and on and on without ever stopping for breath at all, still going, and going", { delay: 60 });
  await p.waitForTimeout(3600);
  ok(/and on and on/.test((await rows(p, "notes")).find(n => n.id === id).plain), "typing without a pause is saved along the way");
  await typing; await p.waitForTimeout(900);

  // the note changed somewhere else in between: both versions are kept
  const plant = u => p.evaluate(([k, u]) => { addEventListener("pagehide", () => localStorage.setItem(k, JSON.stringify(u))); }, [KEY, u]);
  const doc = t => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }, { type: "pin", attrs: { id: "not-mine" } }] }] });
  const before = await rows(p, "notes");
  await plant({ id, base: 5, at: Date.now() + 60000, doc: doc("Written in the closed tab"), plain: "Written in the closed tab" });
  await reload(p); await p.waitForTimeout(400);
  let after = await rows(p, "notes");
  const copy = after.find(n => n.conflictOf === id);
  ok(after.length === before.length + 1 && copy && /unsaved changes/.test(copy.title) && !JSON.stringify(copy.doc).includes('"pin"'), "if the note changed elsewhere meanwhile, the unsaved version becomes a copy, without the original's markers");
  ok(!/closed tab/.test(after.find(n => n.id === id).plain), "and the other version isn't written over");

  // already saved, damaged, or for a note that isn't in this account's database: ignored
  for (const [what, u] of [["older than what's saved", { id, base: 5, at: 6, doc: doc("Old words"), plain: "Old words" }], ["for a note that isn't here", { id: "someone-elses", base: 5, at: Date.now() + 60000, doc: doc("Private words"), plain: "Private words" }], ["damaged", "x"]]) {
    await plant(u); await reload(p); await p.waitForTimeout(300);
    after = await rows(p, "notes");
    ok(!after.some(n => /Old words|Private words/.test(n.plain || "")), `leftovers ${what} are ignored`);
  }
  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failed:\n${errs.join("\n")}`); process.exit(1); }
  console.log("\nclosing: all good");
})().catch(e => { console.error(e); process.exit(1); });
