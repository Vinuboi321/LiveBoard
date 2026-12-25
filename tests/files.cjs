/* PDFs on every device, against a fake Supabase: before the owner's migration nothing about PDFs changes and nothing new is
   asked of the server; after it, a PDF goes to the student's own folder once its note has synced, opens by itself on their
   other device, and says what's missing when it can't. Too big or no room: the note works as before, with one sentence.
   Deleting the note or the account deletes the file. Runs on the sync build, like tests/sync.cjs. Part of `npm test`. */
const pw = require("playwright");
const lineTop = require("./helpers/top.cjs");
const fs = require("fs"), os = require("os"), path = require("path");
const { FakeSupabase } = require("./fake-supabase.cjs");
const BASE = process.env.SYNC_BASE || "http://localhost:4174", KEY = "sb-sb-auth-token";
const U1 = "11111111-1111-4111-8111-111111111111", U2 = "22222222-2222-4222-8222-222222222222";
const errs = [];
const ok = (c, m, got) => { console.log((c ? "ok   " : "FAIL ") + m + (c || got === undefined ? "" : `  got: ${JSON.stringify(got)?.slice(0, 400)}`)); if (!c) errs.push(m); };

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  const fake = new FakeSupabase();
  const maker = await pw.chromium.launch(), mp = lineTop(await maker.newPage());
  const make = async t => { await mp.setContent(`<h1>${t}</h1><p>A sequence converges if its terms approach a limit.</p>`); return mp.pdf(); };
  const lecture = await make("Lecture nine"), second = await make("Lecture ten"), third = await make("Lecture eleven"), fourth = await make("Lecture twelve");
  await maker.close();
  const said = [], open_ = [];
  async function device(uid) {
    const look = { viewport: { width: 1300, height: 860 }, serviceWorkers: "block" };
    // WebKit can't keep files in a private window, which is what a plain context is
    const ctx = process.env.ENGINE === "webkit" ? await pw.webkit.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "lb-files-")), look) : await b.newContext(look);
    open_.push(ctx);
    await ctx.addInitScript(([k, v]) => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); if (v && !sessionStorage.getItem("in")) { sessionStorage.setItem("in", "1"); localStorage.setItem(k, v); } } catch {} }, [KEY, uid ? JSON.stringify(FakeSupabase.session(uid)) : null]);
    const p = lineTop(await ctx.newPage());
    p.setDefaultTimeout(12000);
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    p.on("console", m => { if (/error|warning/.test(m.type())) said.push(m.text()); });
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await fake.attach(p);
    await p.goto(BASE);
    await p.waitForSelector("#dial");
    return p;
  }
  const until = async (fn, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const home = async p => { await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); };
  const bring = async (p, name, buffer) => { await home(p); await p.setInputFiles("#fileIn", { name, mimeType: "application/pdf", buffer }); await p.waitForSelector(".pdfpage"); await p.waitForFunction(() => /PDF imported/.test(document.querySelector("#toast").textContent)); return p.$eval("#toast", t => t.textContent); };
  const open = async (p, title) => { const id = fake.all("notes", U1).find(r => r.data.title === title).id; await p.evaluate(h => { location.hash = h; }, `note-${id}`); await p.waitForSelector(".pdfdoc"); };
  const drawn = p => p.waitForFunction(() => [...document.querySelectorAll(".pdfpage .textLayer span")].some(s => /converges/.test(s.textContent)), null, { timeout: 12000 }).then(() => true, () => false);
  const box = p => p.$eval(".pdfmissing", e => e.textContent.replace(/\s+/g, " ")).catch(() => "");
  const wake = p => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // coming back to the tab syncs
  const mine = () => [...(fake.files || new Map()).keys()].filter(k => k.startsWith(U1));
  const storage = () => fake.calls.filter(c => /storage/.test(c)).length;

  /* ---------- before the switch: exactly as it was ---------- */
  const A = await device(U1);
  const t0 = await bring(A, "Nine.pdf", lecture);
  ok(/The PDF stays on this device; your markers sync\.$/.test(t0), "before the switch, importing says the PDF stays on this device", t0);
  await until(() => fake.all("notes", U1).some(r => r.data.title === "Nine"));
  const B = await device(U1);
  await until(() => B.evaluate(() => /Nine/.test(document.querySelector("#stage").textContent)));
  await open(B, "Nine");
  await B.waitForSelector(".pdfmissing");
  ok(/isn't on this device yet\. PDFs stay on the device you import them on; your markers and cards sync\. Add Nine\.pdf here once/.test(await box(B)), "another device asks for it, as before", await box(B));
  await A.waitForTimeout(2400);
  ok(storage() === 0 && !said.some(t => /pdf|storage/i.test(t)), "nothing is asked of storage, and nothing is logged as an error", [storage(), said]);

  /* ---------- after it ---------- */
  fake.switchFilesOn(); fake.slow = 700;
  await A.evaluate(() => Object.defineProperty(navigator, "connection", { configurable: true, value: { type: "cellular" } }));
  await A.evaluate(() => { window.told = []; const t = document.querySelector("#toast"); new MutationObserver(() => window.told.push(t.textContent)).observe(t, { childList: true }); });
  await wake(A);
  await A.waitForTimeout(2400);
  ok(mine().length === 0, "on mobile data an existing PDF waits");
  await A.evaluate(() => Object.defineProperty(navigator, "connection", { configurable: true, value: { type: "wifi" } }));
  await wake(A);
  ok(await until(() => mine().length === 1), "on Wi-Fi it goes up quietly");
  ok(await A.evaluate(() => window.told.filter(t => /private copy in your account/.test(t)).length) === 1, "having said so once, since these PDFs had only ever been on the device");
  ok(new RegExp(`^${U1}/pdf_[0-9a-f]{32}\\.pdf$`).test(mine()[0]) && fake.files.get(mine()[0]).equals(lecture), "into the student's own folder, byte for byte", mine());
  await B.evaluate(() => { window.seen = ""; new MutationObserver(() => { window.seen += document.querySelector(".pdfmissing")?.textContent || ""; }).observe(document.querySelector("#stage"), { childList: true, subtree: true }); });
  await wake(B);
  ok(await drawn(B), "the note open on the other device fetches it and shows the pages");
  ok(/Getting the PDF/.test(await B.evaluate(() => window.seen)) && !(await B.$(".pdfmissing")), "showing that it's on its way");
  await B.reload();
  fake.calls.length = 0;
  ok(await drawn(B) && !fake.calls.some(c => /authenticated/.test(c)), "it's then kept on that device");
  ok(!JSON.stringify(fake.all("notes", U1).map(r => r.data)).includes("%PDF"), "the file is never put in the note");
  await wake(A); await A.waitForTimeout(2400);
  ok(!fake.calls.some(c => c.startsWith("POST /storage/v1/object/pdfs")), "it isn't sent twice");

  /* ---------- another account, and offline ---------- */
  const X = await device(U2);
  const theirs = await X.evaluate(async ([p, t]) => (await fetch(`http://sb.test/storage/v1/object/authenticated/pdfs/${p}`, { headers: { authorization: `Bearer ${t}` } })).status, [mine()[0], `tok-${U2}`]);
  ok(theirs === 400, "another account can't fetch it");
  await X.context().close();
  const t1 = await bring(A, "Ten.pdf", second);
  ok(/Your other devices get it too\.$/.test(t1), "a new PDF says the other devices get it", t1);
  ok(await until(() => mine().length === 2), "and it goes up once its note has synced");
  await home(B); await wake(B);
  await until(() => B.evaluate(() => /Ten/.test(document.querySelector("#stage").textContent)));
  await B.context().setOffline(true);
  await open(B, "Ten");
  await until(async () => /offline/.test(await box(B)));
  ok(/You're offline\. The pages will come by themselves/.test(await box(B)), "offline, it says what's missing and that it will come", await box(B));
  await B.context().setOffline(false);
  ok(await drawn(B), "and it does, when back online");
  const tenPath = mine()[1];
  fake.files.set(tenPath, third); // a file that isn't the one this note was made from
  await B.evaluate(id => new Promise(r => { const q = indexedDB.open(`liveboard-u-${id[0]}`); q.onsuccess = () => { const t = q.result.transaction("files", "readwrite"); t.objectStore("files").delete(id[1]); t.oncomplete = () => { q.result.close(); r(); }; }; }), [U1, tenPath.split("/")[1].replace(".pdf", "")]);
  await B.reload(); await B.waitForSelector(".pdfmissing");
  ok(await until(async () => /couldn't be fetched/.test(await box(B))), "a file that isn't the note's own is refused by its hash", await box(B));
  ok(await until(() => !fake.files.has(tenPath)), "and taken out, so the right one can go up again");
  fake.files.set(tenPath, second);

  /* ---------- the limits ---------- */
  fake.fileLimits.each = 1000;
  await wake(A); await A.waitForTimeout(400);
  const t2 = await bring(A, "Eleven.pdf", third);
  ok(/so the PDF stays on this device; your markers sync\.$/.test(t2) && await drawn(A), "over the size limit the note works as ever, with one sentence", t2);
  await A.waitForTimeout(2400);
  ok(mine().length === 2, "and the file isn't sent");
  fake.fileLimits = { each: 20971520, student: fake.used(U1) + 10 };
  await wake(A); await A.waitForTimeout(400);
  const t4 = await bring(A, "Twelve.pdf", fourth);
  await A.waitForTimeout(2400);
  ok(mine().length === 2 && /no room left for PDFs, so this one stays on this device; your markers sync\.$/.test(t4), "nor when the account's room is full, which it says", t4);
  fake.fileLimits.student = 52428800;

  /* ---------- deleting ---------- */
  await open(A, "Ten");
  await A.click("#moreBtn"); await A.click("#delNote"); await A.click("#delNote");
  await A.waitForSelector("#dial");
  ok(await until(() => !mine().includes(tenPath)), "deleting a note deletes its file online");
  ok(mine().length >= 1 && mine().some(k => k !== tenPath), "and no other");
  await A.click("#settingsBtn");
  await A.click("#sDelServer"); await A.click("#sDelServer");
  ok(await until(() => mine().length === 0 && fake.all("notes", U1).length === 0), "deleting the account's data deletes every file with it", mine());
  await wake(B); await B.waitForTimeout(2400);
  ok(mine().length === 0, "and another device doesn't put them back");

  /* ---------- signed out ---------- */
  fake.calls.length = 0;
  const S = await device(null);
  const t3 = await bring(S, "Nine.pdf", lecture);
  await S.waitForTimeout(2400);
  ok(/stays on this device/.test(t3) && storage() === 0, "signed out, everything stays on the device");

  for (const c of open_) await c.close().catch(() => {});
  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\nfiles: all passed");
})().catch(e => { console.error(e); process.exit(1); });
