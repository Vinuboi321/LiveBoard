// Sync and account checks against a fake Supabase: offline edits survive restarts and sign-out, accounts stay separate,
// two devices editing one note keep both versions, and signed-out notes are only moved into an account when asked.
// Usage: npm run build:synctest && npx vite preview --outDir dist-synctest --port 4174 & node tests/sync.cjs
const { chromium } = require("playwright");
const { FakeSupabase } = require("./fake-supabase.cjs");
const BASE = process.env.SYNC_BASE || "http://localhost:4174";
const KEY = "sb-sb-auth-token"; // supabase-js storage key for http://sb.test
const U1 = "11111111-1111-4111-8111-111111111111", U2 = "22222222-2222-4222-8222-222222222222", U3 = "33333333-3333-4333-8333-333333333333";

(async () => {
  const b = await chromium.launch();
  const fake = new FakeSupabase();
  const errs = [];
  const ok = (c, msg) => { if (c) console.log("ok  ", msg); else { console.error("FAIL ", msg); errs.push(msg); } };

  async function device() {
    const ctx = await b.newContext({ viewport: { width: 1300, height: 860 }, serviceWorkers: "block" });
    await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); } catch {} }); // the role picker is covered on its own
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await fake.attach(p);
    await p.goto(BASE);
    await p.waitForSelector("#dial");
    return p;
  }
  const signInAs = async (p, uid) => {
    await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(FakeSupabase.session(uid))]);
    await p.reload();
    await p.waitForSelector("#dial");
    await p.waitForTimeout(1200);
  };
  const signOut = async (p, remove = false) => {
    await p.click("#settingsBtn");
    await p.waitForSelector(remove ? "#sOutRemove" : "#sOut");
    if (remove) { await p.click("#sOutRemove"); await p.click("#sOutRemove"); }
    else await p.click("#sOut");
    let msg = "";
    for (let i = 0; i < 30 && !/Signed out|can't be removed|Couldn't/.test(msg); i++) { await p.waitForTimeout(100); msg = (await p.textContent("#toast").catch(() => "")) || ""; }
    if (!remove) { await p.waitForLoadState("load"); await p.waitForTimeout(1500); await p.waitForSelector("#dial"); }
    return msg || "";
  };
  const local = (p, dbName) => p.evaluate(name => new Promise(res => {
    const r = indexedDB.open(name);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("outbox")) { db.close(); return res({ outbox: 0, notes: [] }); }
      const tx = db.transaction(["outbox", "notes"]);
      const o = tx.objectStore("outbox").count(), n = tx.objectStore("notes").getAll();
      tx.oncomplete = () => { res({ outbox: o.result, notes: n.result.filter(x => !x.deleted).map(x => ({ title: x.title, plain: x.plain })) }); db.close(); };
    };
    r.onerror = () => res(null);
  }), dbName);
  const newNote = async (p, title, text) => {
    await p.click(".hbtn[data-act='blank']"); await p.click("[data-newpaper='blank']");
    await p.waitForSelector("#editor .ProseMirror");
    await p.fill("#ptitle", title);
    await p.click("#editor .ProseMirror");
    await p.keyboard.type(text);
    await p.waitForTimeout(900);
  };
  const openByTitle = async (p, title) => {
    await p.keyboard.press("Control+k");
    await p.fill("#qIn", title);
    await p.waitForTimeout(200);
    await p.click(".qrow2[data-note]");
    await p.waitForSelector("#editor .ProseMirror");
  };
  const appendText = async (p, text) => {
    await p.evaluate(() => {
      const ps = document.querySelectorAll("#editor p"), last = ps[ps.length - 1];
      const r = document.createRange(); r.selectNodeContents(last); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.querySelector("#editor .ProseMirror").focus();
    });
    await p.keyboard.type(text);
    await p.waitForTimeout(900);
  };
  /** wait until this device has nothing left to upload (instead of guessing with a fixed delay) */
  const settled = async (p, uid, ms = 12000) => { for (let i = 0; i < ms / 250; i++) { if ((await local(p, `liveboard-u-${uid}`)).outbox === 0) return; await p.waitForTimeout(250); } };
  const serverNote = (uid, title) => fake.all("notes", uid).find(r => r.data.title === title && !r.deleted);
  const home = async p => { await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(300); };

  /* 1. Offline edits survive a restart and a sign-out */
  const A = await device();
  await signInAs(A, U1);
  await newNote(A, "Offline lecture", "Mitosis has four phases.");
  await settled(A, U1);
  ok(/four phases/.test(serverNote(U1, "Offline lecture")?.data.plain || ""), "a signed-in note uploads");
  fake.down = true;
  await appendText(A, " Prophase comes first.");
  await A.reload();
  await A.waitForSelector("#editor .ProseMirror");
  ok(/Prophase comes first/.test(await A.textContent("#editor")), "an edit made offline is still there after a restart");
  const before = await local(A, `liveboard-u-${U1}`);
  ok(before.outbox > 0, `the upload queue survives the restart (${before.outbox} waiting)`);
  await home(A);
  const refused = await signOut(A, true);
  ok(/can't be removed/.test(refused), "removing the device copy is refused while changes are waiting");
  await A.keyboard.press("Escape");
  const kept = await signOut(A);
  ok(/kept on this device/.test(kept), `signing out with waiting changes keeps them (and says so: “${kept.slice(0, 90)}”)`);
  ok(!(await A.textContent("#stage")).includes("Offline lecture"), "after signing out, that account's notes aren't shown");
  const after = await local(A, `liveboard-u-${U1}`);
  ok(after.outbox > 0 && after.notes.some(n => /Prophase/.test(n.plain)), "the waiting edit is still on the device after sign-out");
  fake.down = false;
  await signInAs(A, U1);
  await A.waitForTimeout(2500);
  ok(/Prophase comes first/.test(serverNote(U1, "Offline lecture")?.data.plain || ""), "signing back in uploads the offline edit");
  ok((await local(A, `liveboard-u-${U1}`)).outbox === 0, "the queue empties only after the server confirms");

  /* 2. Another account on the same device sees none of it */
  await signOut(A);
  await signInAs(A, U2);
  ok(!(await A.textContent("#stage")).includes("Offline lecture"), "a second account doesn't see the first account's notes");
  await A.keyboard.press("Control+k");
  await A.fill("#qIn", "Mitosis");
  await A.waitForTimeout(200);
  ok(!(await A.$(".qrow2[data-note]")), "search in the second account doesn't find them either");
  await A.keyboard.press("Escape");
  ok(fake.all("notes", U2).every(r => !/Mitosis/.test(r.data.plain || "")), "nothing from the first account is uploaded to the second");
  await signOut(A);
  await signInAs(A, U1);
  ok((await local(A, `liveboard-u-${U1}`)).notes.some(n => n.title === "Offline lecture"), "the first account's notes are back when it signs in again");

  /* 3. Two devices edit the same note: neither version is lost */
  const B = await device();
  await signInAs(B, U1);
  for (let i = 0; i < 48 && !(await local(B, `liveboard-u-${U1}`)).notes.some(n => n.title === "Offline lecture"); i++) await B.waitForTimeout(250);
  await openByTitle(B, "Offline lecture");
  // device B loses its connection and keeps editing
  await B.route("http://sb.test/**", r => r.abort("internetdisconnected"));
  await appendText(B, " Edited on B.");
  await openByTitle(A, "Offline lecture");
  await appendText(A, " Edited on A.");
  await settled(A, U1);
  ok(/Edited on A/.test(serverNote(U1, "Offline lecture")?.data.plain || ""), "device A's edit uploads");
  await B.unroute("http://sb.test/**");
  await fake.attach(B);
  await B.evaluate(() => dispatchEvent(new Event("online")));
  await B.waitForTimeout(3500);
  const main = serverNote(U1, "Offline lecture"), copy = fake.all("notes", U1).find(r => /Offline lecture \(from another device\)/.test(r.data.title) && !r.deleted);
  ok(/Edited on B/.test(main?.data.plain || ""), "the device that was offline keeps its version in place");
  ok(!!copy && /Edited on A/.test(JSON.stringify(copy.data.doc)), "the other device's version is saved as a copy, not overwritten");
  await A.evaluate(() => dispatchEvent(new Event("online")));
  await A.waitForTimeout(1500);
  ok(/Edited on B/.test(await A.textContent("#editor")), "the open editor on device A shows the merged result without a reload");

  // An unfinished Journey is a synced marker record, not an in-memory editor buffer.
  await A.click('#moreBtn'); await A.click('#captureLost');
  await A.click('#editor .pin');
  await A.click('[data-tab="journey"]');
  await A.fill('#thoughtBefore','I used to confuse the two stages.');
  await A.fill('#thoughtAfter','They have different roles in cell division.');
  await A.waitForFunction(()=>document.querySelector('.mws .saved')?.textContent.includes('Journey draft saved'));
  await A.click('[data-understanding="working"]');
  await A.waitForFunction(()=>document.querySelector('[data-understanding="working"]')?.getAttribute('aria-pressed')==='true');
  const journeyId=await A.getAttribute('#editor .pin','data-pin');
  for(let i=0;i<60 && !JSON.stringify(serverNote(U1,'Offline lecture')?.data.doc).includes(journeyId);i++)await A.waitForTimeout(250);
  ok(JSON.stringify(serverNote(U1,'Offline lecture')?.data.doc).includes(journeyId),'the Journey anchor reaches the server before the second device opens it');
  await settled(A,U1);
  await B.reload(); await B.waitForSelector('#editor .pin');
  await B.click('#editor .pin'); await B.click('[data-tab="journey"]');
  ok((await B.inputValue('#thoughtBefore')).includes('confuse the two stages'), 'unfinished Journey drafts reach a second device');
  ok(await B.getAttribute('[data-understanding="working"]','aria-pressed')==='true', 'understanding state reaches a second device');
  await B.click('#journeyForm button'); await B.waitForSelector('.thoughtshift'); await settled(B,U1);
  await A.reload(); await A.waitForSelector('#editor .pin');
  await A.click('#editor .pin'); await A.click('[data-tab="journey"]');
  ok((await A.inputValue('#thoughtBefore'))==='' && (await A.textContent('.thoughtshift')).includes('different roles'), 'saved breakthrough syncs back without resurrecting its draft');
  const learned=fake.all('markers',U1).find(r=>r.data.thread.some(t=>t.journey));
  ok(learned?.data.understanding==='understood' && learned?.data.mastery===0, 'understanding is independent of recall mastery');
  await A.keyboard.press('Escape'); await B.keyboard.press('Escape');

  /* 4. Notes made while signed out move into an account only when asked */
  const C = await device();
  await newNote(C, "Before sign in", "Written while signed out.");
  await home(C);
  // a PDF note made while signed out: the note syncs once added to the account, the PDF itself moves with it on this device
  await C.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const t = r.result.transaction(["notes", "files", "outbox"], "readwrite"); const now = Date.now();
    t.objectStore("files").put({ id: "pdf_00112233445566778899aabbccddeeff", name: "Slides.pdf", bytes: new Blob(["%PDF-1.4 fake"], { type: "application/pdf" }), size: 13, at: now });
    t.objectStore("notes").put({ id: "pdfnote1", courseId: "x", title: "PDF before sign in", kind: "lecture", doc: null, html: null, plain: "[Page 1]\nEnzymes", createdAt: now, updatedAt: now, openedAt: now, pdf: { fileId: "pdf_00112233445566778899aabbccddeeff", name: "Slides.pdf", pages: 1, text: ["Enzymes"], size: [[612, 792]] } });
    t.objectStore("outbox").put({ key: "notes:pdfnote1", kind: "notes", id: "pdfnote1", ver: now, at: now });
    t.oncomplete = () => { r.result.close(); res(); }; }; }));
  await signInAs(C, U3);
  await C.waitForSelector(".claimbar", { timeout: 5000 }).catch(() => null);
  ok(!!(await C.$(".claimbar")), "signing in asks before adding signed-out notes to the account");
  ok(!fake.all("notes", U3).some(r => r.data.title === "Before sign in"), "nothing is uploaded before the student answers");
  await C.click("#clYes");
  await C.waitForTimeout(2500);
  ok(fake.all("notes", U3).some(r => r.data.title === "Before sign in"), "choosing Add uploads them to the account");
  ok((await C.textContent("#stage")).includes("Before sign in"), "and they show on the dial");
  const moved = await C.evaluate(id => Promise.all(["liveboard", `liveboard-u-${id}`].map(n => new Promise(res => { const r = indexedDB.open(n); r.onsuccess = () => { const q = r.result.transaction("files").objectStore("files").getAllKeys(); q.onsuccess = () => { res(q.result.length); r.result.close(); }; }; }))), U3);
  const pdfRow = fake.all("notes", U3).find(r => r.data.title === "PDF before sign in");
  ok(moved[0] === 0 && moved[1] === 1, `the PDF moves into the account's own database on this device (signed-out ${moved[0]}, account ${moved[1]})`);
  ok(pdfRow && pdfRow.data.pdf?.text?.[0] === "Enzymes" && !JSON.stringify(pdfRow.data).includes("%PDF") && !fake.rows.files, "the PDF note syncs with its page text, but the PDF file is never uploaded");

  /* 5. Signing in with the emailed code (what iPad home-screen apps need), then deleting server data */
  const D = await device();
  fake.codeUser = "44444444-4444-4444-8444-444444444444";
  await D.click("#settingsBtn");
  await D.fill("#sEmail", "student@test.edu");
  await D.click("#sIn button");
  await D.waitForTimeout(400);
  ok(await D.isHidden("#sCode") && !fake.otp, "no sign-in email until they tick 13 or older and agree to the Terms and Privacy Policy");
  ok(await D.$eval('#sIn a[href$="terms.html"]', a => a.target === "_blank") && await D.isVisible('#sIn a[href$="privacy.html"]'), "the Terms and Privacy Policy are linked right there");
  await D.check("#sAgree");
  await D.click("#sIn button");
  await D.waitForSelector("#sCode:not([hidden])");
  ok(fake.otp?.data?.age_13_plus === true && /^\d{4}-\d{2}-\d{2}$/.test(fake.otp?.data?.terms_version || "") && !!fake.otp?.data?.terms_agreed_at, `a new account keeps when they agreed, and to which version (${JSON.stringify(fake.otp?.data)})`);
  await D.fill("#sCodeIn", "000000");
  await D.click("#sCode button");
  await D.waitForTimeout(600);
  ok(/wrong or has expired/.test((await D.textContent("#toast")) || ""), "a wrong code is refused clearly");
  await D.fill("#sCodeIn", "123 456");
  await D.click("#sCode button");
  await D.waitForLoadState("load");
  await D.waitForTimeout(2000);
  await D.waitForSelector("#dial");
  ok(await D.evaluate(k => !!localStorage.getItem(k), KEY), "the emailed code signs the student in, inside the app");
  await newNote(D, "Delete me", "Private thoughts.");
  await settled(D, fake.codeUser);
  ok(!!serverNote(fake.codeUser, "Delete me"), "their note uploads");
  await home(D);
  await D.click("#settingsBtn");
  await D.click("#sDelServer"); await D.click("#sDelServer");
  await D.waitForTimeout(2500);
  ok(fake.all("notes", fake.codeUser).length === 0, "deleting server data removes the account's notes from the server");
  ok(fake.all("notes", U1).length > 0, "and leaves other accounts alone");


  /* 6. A refused upload is never counted as saved (Codex release check #1) */
  const U5 = "55555555-5555-4555-8555-555555555555";
  const E = await device();
  await signInAs(E, U5);
  await E.route("http://sb.test/**", r => r.abort("internetdisconnected"));
  await newNote(E, "Refused note", "Only copy of this thought.");
  const refusedId = (await E.evaluate(() => location.hash)).replace("#note-", "");
  fake.refuse.add(refusedId); // e.g. the id already belongs to another account
  await E.unroute("http://sb.test/**"); await fake.attach(E);
  await E.evaluate(() => dispatchEvent(new Event("online")));
  await E.waitForTimeout(2500);
  ok(!serverNote(U5, "Refused note"), "the server refused the note");
  const eLocal = await local(E, `liveboard-u-${U5}`);
  ok(eLocal.outbox > 0, "a refused note stays in the upload queue instead of being marked saved");
  ok(/couldn't upload/.test((await E.textContent("#syncState")) || ""), "the sync line says something couldn't upload");
  await home(E);
  const refusedMsg = await signOut(E, true);
  ok(/can't be removed/.test(refusedMsg), "removing this device's copy is refused while a note is refused by the server");
  await E.keyboard.press("Escape").catch(() => {});
  await E.click("#settingsBtn");
  await E.waitForSelector("#sRekey");
  ok(/couldn't upload/.test(await E.textContent(".sheet")), "Settings explains the refused item and offers a backup");
  await E.click("#sRekey");
  await E.waitForTimeout(3000);
  const rekeyed = serverNote(U5, "Refused note");
  ok(!!rekeyed && rekeyed.id !== refusedId && /Only copy/.test(rekeyed.data.plain), "Upload as new copies saves it under a new id");
  ok((await local(E, `liveboard-u-${U5}`)).outbox === 0, "and the queue is then empty");
  await E.keyboard.press("Escape").catch(() => {});

  // a note too large for the server is blocked before sending, and also never counted as saved
  await home(E);
  await E.click(".hbtn[data-act='blank']"); await E.click("[data-newpaper='blank']"); await E.waitForSelector("#editor .ProseMirror");
  await E.fill("#ptitle", "Huge note");
  await E.click("#editor .ProseMirror");
  await E.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/html", Array.from({ length: 2600 }, (_, i) => `<p>${i} ${"x".repeat(900)}</p>`).join("")); document.querySelector("#editor .ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
  await E.waitForTimeout(3500);
  // the title alone may sync in the moment before the paste lands (that version is small and fine); what must never arrive is the oversized body
  const hugeOnServer = serverNote(U5, "Huge note");
  ok(!hugeOnServer || JSON.stringify(hugeOnServer.data).length < 200000, "a note over the server's size limit isn't sent");
  ok((await local(E, `liveboard-u-${U5}`)).outbox > 0 && /couldn't upload/.test((await E.textContent("#syncState")) || ""), "it stays queued and flagged as not uploaded");

  /* 7. Typing during an upload that comes back as a conflict keeps the latest words (Codex release check #2) */
  const U6 = "66666666-6666-4666-8666-666666666666";
  const F = await device();
  await signInAs(F, U6);
  await newNote(F, "Race note", "sent version");
  for (let i = 0; i < 100 && !serverNote(U6, "Race note"); i++) await F.waitForTimeout(250); // uploads can lag when the whole suite is running
  const raceId = (await F.evaluate(() => location.hash)).replace("#note-", "");
  ok(!!serverNote(U6, "Race note"), "race note uploaded");
  fake.beforePush = async (kind, rows) => {
    if (kind !== "notes" || !rows.some(r => r.id === raceId)) return;
    // another device saves first...
    const row = fake.rows.notes.get(raceId);
    Object.assign(row, { data: { ...row.data, plain: "server version", doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "server version" }] }] } }, rev: row.rev + 1, seq: ++fake.seq });
    // ...and the student keeps typing while this upload is still waiting for its answer
    await appendText(F, " LATEST UNSENT EDIT");
  };
  await appendText(F, " plus edit");
  for (let i = 0; i < 160 && !/LATEST UNSENT EDIT/.test(serverNote(U6, "Race note")?.data.plain || ""); i++) await F.waitForTimeout(250);
  await F.waitForTimeout(500);
  const raceLocal = await F.evaluate(([name, id]) => new Promise(res => { const q = indexedDB.open(name); q.onsuccess = () => { const g = q.result.transaction("notes").objectStore("notes").get(id); g.onsuccess = () => res(g.result.plain); }; }), [`liveboard-u-${U6}`, raceId]);
  ok(/LATEST UNSENT EDIT/.test(raceLocal), `the edit typed during the upload is kept in place (“…${raceLocal.slice(-40)}”)`);
  ok(/LATEST UNSENT EDIT/.test(serverNote(U6, "Race note")?.data.plain || ""), "and it reaches the server");
  ok(fake.all("notes", U6).some(r => /from another device/.test(r.data.title) && /server version/.test(JSON.stringify(r.data.doc))), "the other device's version is kept as a copy");

  /* 8. Deleting account data with unsynced edits, and another device offline (Codex release check #3) */
  const U7 = "77777777-7777-4777-8777-777777777777";
  const G1 = await device(), G2 = await device();
  await signInAs(G1, U7);
  await newNote(G1, "Shared note", "on both devices");
  await settled(G1, U7);
  await signInAs(G2, U7);
  for (let i = 0; i < 48 && !(await local(G2, `liveboard-u-${U7}`)).notes.some(n => n.title === "Shared note"); i++) await G2.waitForTimeout(250);
  await openByTitle(G2, "Shared note");
  await G2.route("http://sb.test/**", r => r.abort("internetdisconnected")); // G2 goes offline and keeps editing
  await appendText(G2, " OFFLINE EDIT ON G2");
  await appendText(G1, " UNSYNCED EDIT ON G1");
  await G1.click("#settingsBtn");                 // delete right away, while G1's edit hasn't uploaded
  await G1.click("#sDelServer"); await G1.click("#sDelServer");
  await G1.waitForTimeout(4000);
  ok(fake.all("notes", U7).length === 0, "deleting removes the account's notes from the server");
  ok(!fake.all("notes", U7).some(r => /UNSYNCED EDIT/.test(r.data.plain || "")), "G1's unsynced edit is not uploaded during or after deletion");
  ok(!(await G1.evaluate(k => localStorage.getItem(k), KEY)), "G1 is signed out");
  const g1db = await G1.evaluate(name => indexedDB.databases().then(l => l.some(d => d.name === name)), `liveboard-u-${U7}`);
  ok(!g1db, "G1's copy of the account is removed from the device");
  await G2.unroute("http://sb.test/**"); await fake.attach(G2);
  await G2.evaluate(() => dispatchEvent(new Event("online")));
  await G2.waitForTimeout(3000);
  ok(fake.all("notes", U7).length === 0, "the offline device can't put the deleted notes back");
  ok(/online copy was deleted/.test((await G2.textContent("#syncState")) || ""), "the offline device says the account's online copy was deleted");
  ok((await local(G2, `liveboard-u-${U7}`)).notes.some(n => /OFFLINE EDIT/.test(n.plain)), "its own copy is kept on that device");
  await home(G2);
  await G2.click("#settingsBtn");
  await G2.click("#sReupload");
  await G2.waitForTimeout(3000);
  ok(fake.all("notes", U7).some(r => /OFFLINE EDIT/.test(r.data.plain || "")), "re-uploading only happens when the student chooses it");

  // deadlines: two devices on one account each add one before seeing the other's. Both must end up with both:
  // they are merged one by one (here and on the server), never replaced as a list.
  {
    const U8 = "88888888-8888-4888-8888-888888888888";
    const D1 = await device(), D2 = await device();
    await signInAs(D1, U8); await signInAs(D2, U8);
    const addDeadline = async (p, title) => { await p.click("#calBtn"); await p.waitForSelector(".calsheet"); await p.fill("#calTitle", title); await p.click("#calAdd .btn.primary"); await p.waitForSelector(`.crow:has-text("${title}")`); await p.keyboard.press("Escape"); await p.waitForSelector(".calsheet", { state: "detached" }); };
    await addDeadline(D1, "From the laptop");
    await addDeadline(D2, "From the iPad");
    await D1.waitForTimeout(3500); await D2.waitForTimeout(500);
    const onServer = () => ((fake.profiles.get(U8) || {}).deadlines || []).map(d => d.title).sort().join(" | ");
    ok(onServer() === "From the iPad | From the laptop", "two devices each add a deadline without the other's: the account keeps both (" + onServer() + ")");
    for (const p of [D1, D2]) { await p.reload(); await p.waitForSelector("#dial"); await p.waitForTimeout(1500); await p.click("#calBtn"); await p.waitForSelector(".calsheet"); }
    const shows = (p, title) => p.waitForSelector(`.crow:has-text("${title}")`, { timeout: 8000 }).then(() => true, () => false);
    ok(await shows(D1, "From the iPad") && await shows(D2, "From the laptop"), "and each device then shows the other's deadline");
    await D2.click('.crow:has-text("From the laptop") .cdel'); await D2.waitForTimeout(3500);
    await D1.reload(); await D1.waitForSelector("#dial"); await D1.waitForTimeout(1500); await D1.click("#calBtn"); await D1.waitForSelector(".calsheet");
    ok(!(await D1.$('.crow:has-text("From the laptop")')) && await D1.isVisible('.crow:has-text("From the iPad")'), "deleting a deadline on one device removes it on the other, and nothing else");
  }

  // day counts (recall answers, Focus minutes) that a parent may see: each device counts its own, and the larger count
  // of each wins, so nothing one device counted is lost and nothing is counted twice
  {
    const U8 = "88888888-8888-4888-8888-888888888888";
    const D1 = await device(), D2 = await device();
    await signInAs(D1, U8); await signInAs(D2, U8);
    const meta = p => p.evaluate(async () => { const name = (await indexedDB.databases()).find(x => /^liveboard-u-/.test(x.name)).name;
      return new Promise(res => { const r = indexedDB.open(name); r.onsuccess = () => { r.result.transaction("meta").objectStore("meta").get("meta").onsuccess = e => { res(e.target.result.progress || {}); r.result.close(); }; }; }); });
    const prof = fake.profiles.get(U8) || {};
    fake.profiles.set(U8, { ...prof, progress: { "2026-01-05": { got: 3, again: 1, mins: 10 }, "2026-01-06": { got: 1, again: 0, mins: 0 }, "bad-day": { got: 99 } } });
    await D1.reload(); await D1.waitForSelector("#dial"); await D1.waitForTimeout(2500);
    const m1 = await meta(D1);
    ok(m1["2026-01-05"]?.got === 3 && m1["2026-01-05"]?.mins === 10 && !m1["bad-day"], "a device picks up the day counts other devices made, and drops anything malformed");
    await D2.evaluate(async () => { const name = (await indexedDB.databases()).find(x => /^liveboard-u-/.test(x.name)).name;
      await new Promise(res => { const r = indexedDB.open(name); r.onsuccess = () => { const t = r.result.transaction("meta", "readwrite"), st = t.objectStore("meta"); st.get("meta").onsuccess = e => st.put({ ...e.target.result, progress: { "2026-01-06": { got: 4, again: 2, mins: 25 } } }); t.oncomplete = () => { r.result.close(); res(); }; }; }); });
    await D2.reload(); await D2.waitForSelector("#dial"); await D2.waitForTimeout(3500);
    const server = (fake.profiles.get(U8) || {}).progress || {};
    ok(server["2026-01-05"]?.got === 3 && server["2026-01-06"]?.got === 4 && server["2026-01-06"]?.mins === 25 && server["2026-01-06"]?.again === 2, "when a device counted more, its counts go up, and the other days are kept " + JSON.stringify(server));
  }

  await b.close();
  console.log(errs.length ? "\nFAILURES:\n" + errs.join("\n") : "\nALL SYNC CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
