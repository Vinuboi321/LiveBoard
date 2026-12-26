/* Parents end to end, in a real browser against the sync-test build (Supabase at http://sb.test), with the parent
   functions faked in tests/fake-parents.cjs (tests/sql/check.sql checks the real ones):
     a student's recall is counted per day; the student gets a code; a parent enters it and waits; the student is told,
     sees who it is and allows it; the parent sees counts and days, never the student's notes or marker text; the
     student stops sharing and the parent loses sight of it; asking by email works and can be turned down.
   Part of `npm test`. */
const { chromium } = require("playwright");
const lineTop = require("./helpers/top.cjs");
const { FakeSupabase } = require("./fake-supabase.cjs");
const { FakeParents } = require("./fake-parents.cjs");
const BASE = process.env.SYNC_URL || "http://localhost:4174";
const KEY = "sb-sb-auth-token";
const STUDENT = "cccccccc-0000-4000-8000-0000000000c1", PARENT = "dddddddd-0000-4000-8000-0000000000d1";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

(async () => {
  const b = await chromium.launch();
  const fake = new FakeSupabase();
  const parents = new FakeParents(fake, { [FakeSupabase.session(STUDENT).user.email]: STUDENT, [FakeSupabase.session(PARENT).user.email]: PARENT });
  fake.more = (name, body, uid) => parents.rpc(name, body, uid);
  const open = async (role, uid, width = 1300) => {
    const ctx = await b.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block", colorScheme: "light" });
    await ctx.addInitScript(([role, key, session]) => { try { localStorage.setItem("lb-roles", "1"); /* parents are one of the sides kept for later (src/role.ts) */ if (role && !localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", role); localStorage.setItem("lb-toured", "1"); if (session && !localStorage.getItem(key)) localStorage.setItem(key, session); } catch {} },
      [role, KEY, uid ? JSON.stringify(FakeSupabase.session(uid)) : null]);
    const p = lineTop(await ctx.newPage());
    p.on("pageerror", e => errs.push(role + " pageerror: " + e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await fake.attach(p);
    return p;
  };

  // ---- the welcome dial offers Parent under Education
  const w = await open(null, null);
  await w.goto(BASE + "/"); await w.waitForSelector(".welcome");
  await w.click('.wopt:has-text("Education")'); await w.click('.wopt:has-text("Education")');
  await w.waitForSelector('.wopt:has-text("Parent")');
  ok((await w.$$eval(".wopt", o => o.map(x => x.textContent.trim()))).join(",") === "Student,Parent,Teacher", "Education offers Student, Parent and Teacher");
  await w.context().close();

  // ---- a student does recall; each day's answers are counted and synced
  const s = await open("student", STUDENT);
  await s.goto(BASE + "/"); await s.waitForSelector("#dial");
  await s.click("#settingsBtn"); await s.waitForSelector("#sName");
  await s.fill("#sName", "Priya"); await s.press("#sName", "Tab");
  ok(await s.isVisible("#parents") && /Never your notes/.test(await s.textContent("#parents")), "a student's Settings has Parents, saying exactly what a parent would see");
  await s.click("#sClose");
  // bring the starter note's markers due, as if a day had passed
  await s.waitForFunction(() => indexedDB.databases().then(d => d.some(x => /^liveboard-u-/.test(x.name))));
  await s.evaluate(async () => { const name = (await indexedDB.databases()).find(x => /^liveboard-u-/.test(x.name)).name;
    await new Promise(res => { const r = indexedDB.open(name); r.onsuccess = () => { const t = r.result.transaction("markers", "readwrite"), st = t.objectStore("markers"); st.getAll().onsuccess = e => { for (const m of e.target.result) st.put({ ...m, due: 0, recallOff: false }); }; t.oncomplete = () => { r.result.close(); res(); }; }; }); });
  await s.reload(); await s.waitForSelector("#dial");
  await s.waitForSelector("#recallSlip:not([disabled])", { timeout: 8000 }).catch(() => {});
  ok(await s.isEnabled("#recallSlip"), "the student has recall waiting");
  if (await s.isEnabled("#recallSlip")) {
    await s.click("#recallSlip"); await s.waitForSelector("#recallSheet #reveal");
    let g = 0;
    while ((await s.$("#reveal")) && g++ < 12) { await s.click("#reveal"); await s.click(g === 1 ? ".racts .miss, .racts .again" : ".racts .got").catch(() => s.click(".racts .got")); await s.waitForTimeout(150); }
    await s.click("#doneBtn").catch(() => {});
  }
  await s.waitForFunction(() => true);
  for (let i = 0; i < 30 && !((fake.profiles.get(STUDENT) || {}).progress || {})[today()]; i++) await s.waitForTimeout(200);
  const day = ((fake.profiles.get(STUDENT) || {}).progress || {})[today()];
  ok(!!day && day.got + day.again >= 1 && (fake.profiles.get(STUDENT) || {}).displayName === "Priya", "recall answers are counted for the day and synced with the profile " + JSON.stringify(day));

  // ---- the student gets a code
  await s.click("#settingsBtn"); await s.waitForSelector("#sPInvite");
  await s.click("#sPInvite"); await s.waitForSelector("#sPCode");
  const code = (await s.textContent("#sPCode")).trim();
  ok(/^[A-Z0-9]{8}$/.test(code), "Get a code gives an 8-character code with how long it lasts");
  await s.click("#sClose");

  // ---- a parent enters it, and waits
  const p = await open("parent", PARENT, 1200);
  await p.goto(BASE + "/"); await p.waitForSelector(".padd");
  ok(!(await p.isVisible("#dial")) && !(await p.isVisible("#searchBtn")), "a parent's LiveBoard has no notes, dial or search");
  await p.fill("#pCode", code.toLowerCase()); await p.fill("#pName", "Mom");
  await p.click("#pForm .btn.primary"); await p.waitForSelector(".pwait");
  ok(/Waiting for your student to say yes/.test(await p.textContent(".padd")), "after entering the code the parent waits for the student to say yes");
  ok(!fake.calls.some(c => c.endsWith("/rpc/parent_progress")), "and nothing about the student is asked for yet");

  // ---- the student is told, sees who, and allows it
  await s.reload(); await s.waitForSelector(".parentask", { timeout: 10000 });
  ok(/Mom/.test(await s.textContent(".parentask")), "the student's home says a parent asked");
  await s.click("#paReview"); await s.waitForSelector("[data-allow]");
  ok((await s.textContent("#sParents")).includes(FakeSupabase.session(PARENT).user.email), "and shows the email of the account that asked, so they know who it is");
  await s.click("[data-allow]"); await s.waitForSelector("[data-stop]");
  ok(/can see your progress/.test(await s.textContent("#sParents")), "allowed: the parent is listed with a way to stop sharing");
  await s.click("#sClose");

  // ---- the parent sees counts and days, nothing else
  await p.reload(); await p.waitForSelector(".ptiles");
  const page = await p.textContent(".parents");
  ok(/How Priya is doing/.test(page) && /of 7 days/.test(page), "the parent sees how the student is doing: name, recall days this week " + page.slice(0, 120));
  ok(/Remembered/.test(page) && await p.isVisible(".pbars") && !!(await p.$("#pMapCard")), "with recall day by day and a place for the learning map");
  ok(!/never their notes|Counts only|grades/i.test(page), "and none of the explaining-the-rules text a parent doesn't need");
  // it's all live: a day says what happened, a subject opens to what's going on, the chart switches, the map opens big
  await p.click(".pday[aria-pressed] >> nth=-1"); ok(/Recall done|No study|No recall/.test(await p.textContent("#pDayNote")), "tapping a day says what happened that day");
  await p.click("[data-subj]"); ok(await p.waitForSelector(".pdetail li", { timeout: 5000 }).then(() => true, () => false), "a subject opens to what's going on there, with something to ask about");
  await p.click('[data-measure="focus"]'); ok(await p.waitForFunction(() => /Focus time/.test(document.querySelector("#pChartCard h2")?.textContent || ""), null, { timeout: 5000 }).then(() => true, () => false), "the chart switches to Focus time");
  await p.click("#pAdd"); ok(await p.isVisible(".pmodal #pCode"), "Add a student opens a dialog"); await p.click("#pCancel");
  const secrets = fake.all("markers", STUDENT).map(m => String(m.data.text || "")).filter(t => t.length > 12).concat(fake.all("notes", STUDENT).map(n => String(n.data.title || "")).filter(t => t.length > 8));
  ok(secrets.length > 0 && secrets.every(t => !page.includes(t.slice(0, 24))), `none of the student's note titles or marker text shows (${secrets.length} checked)`);

  // ---- one personal account (no sides on this device): the parent already connected still shows, with a way to stop,
  //      and nobody new can be connected from there
  const solo = await open("student", STUDENT);
  await solo.addInitScript(() => { try { localStorage.removeItem("lb-roles"); } catch {} });
  await solo.goto(BASE + "/"); await solo.waitForSelector("#dial");
  await solo.click("#settingsBtn"); await solo.waitForSelector("#parents [data-stop]");
  ok(await solo.isVisible("#parents [data-stop]") && !(await solo.$("#sPInvite")) && !(await solo.$("#sRole")), "with one personal account, a parent connected before can still be stopped in Settings");
  await solo.context().close();

  // ---- the student stops sharing; the parent loses sight of it
  await s.click("#settingsBtn"); await s.waitForSelector("[data-stop]");
  await s.click("[data-stop]"); await s.click("[data-stop]");
  await s.waitForSelector("#sPInvite");
  await s.click("#sClose");
  await p.reload(); await p.waitForSelector(".padd");
  ok(!(await p.$(".ptiles")), "once the student stops sharing, the parent is back to connecting");

  // ---- asking by email, which the student can turn down
  await p.click('[data-how="email"]');
  await p.fill("#pEmail", FakeSupabase.session(STUDENT).user.email.toUpperCase()); await p.fill("#pName", "Mom");
  await p.click("#pForm .btn.primary"); await p.waitForSelector(".pwait");
  await p.click('[data-how="email"]'); await p.fill("#pEmail", "nobody@example.com"); await p.fill("#pName", "Mom"); await p.click("#pForm .btn.primary"); await p.waitForTimeout(300);
  ok(parents.links.filter(l => l.parent === PARENT).length === 1, "asking by email reaches the student's account, and an unknown email answers the same with nothing made");
  await s.reload(); await s.waitForSelector(".parentask", { timeout: 10000 });
  await s.click("#paReview"); await s.waitForSelector("[data-deny]");
  await s.click("[data-deny]"); await s.waitForTimeout(400);
  ok(!parents.links.some(l => l.parent === PARENT), "the student can say no, and the request is gone");

  // ---- a signed-out parent can look at an example
  const a = await open("parent", null);
  await a.goto(BASE + "/"); await a.waitForSelector(".pwelcome");
  await a.click("#pExample"); await a.waitForSelector(".ptiles");
  ok(/Example/.test(await a.textContent(".parents")), "signed out, a parent can see an example of what they'd get");

  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\nparents: all passed");
})().catch(e => { console.error(e); process.exit(1); });
