/* Live lessons and teacher classes are tucked away (src/teaching.ts, off as shipped), in a real browser against the
   sync-test build with the server faked as in classes.cjs (which turns them on and walks through them):
     nothing on home, a note, Classes, Focus, Settings or Search mentions a lesson or a teacher, even with a lesson running
     and a ping sent, and the app neither listens for pings nor asks; friends make a study group from a course, join it
     with its code, see the leaderboard and leave; a teacher's class code is refused; and someone already in a teacher's
     class still sees it, what it shares, and Leave, and is only out when they say so. Part of `npm test`. */
const { chromium } = require("playwright");
const lineTop = require("./helpers/top.cjs");
const { FakeSupabase } = require("./fake-supabase.cjs");
const { FakeRooms } = require("./fake-rooms.cjs");
const { FakeClasses } = require("./fake-classes.cjs");
const BASE = process.env.SYNC_URL || "http://localhost:4174";
const id = c => `${c.repeat(8)}-0000-4000-8000-00000000000${c}`;
const TEACHER = id("a"), ANA = id("b"), BEN = id("c"), CAL = id("d"), DEE = id("e");
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };

(async () => {
  const b = await chromium.launch();
  const fake = new FakeSupabase(), rooms = new FakeRooms();
  const classes = new FakeClasses(uid => ({ notes: fake.all("notes", uid), markers: fake.all("markers", uid) }), rooms);
  fake.more = (name, body, uid) => classes.rpc(name, body, uid);
  fake.canSee = (uid, table, row) => table === "class_pings" && classes.member(uid, row.class_id);
  const asked = () => fake.calls.filter(c => /rpc\/(my_classes|room_|join_class)/.test(c)).length;

  // a teacher's class with a lesson running. Cal is in it, sharing BIO; Dee shares a course that isn't on this device
  const now = Date.now(), T = classes.rpc("teacher_create_class", { p_name: "AP Biology", p_teacher: "Ms Rivera" }, TEACHER)[0];
  for (const [uid, course] of [[CAL, "cbio"], [DEE, "elsewhere"]]) classes.members.push({ class_id: T.id, user_id: uid, display: "Student", course_id: course, shares: true, joined: now });
  fake.rows.courses.set("cbio", { id: "cbio", user_id: CAL, data: { id: "cbio", name: "BIO", color: "#2EC4B6", classId: T.id, classCode: T.code, updatedAt: now }, updated_at: now, deleted: false, rev: 1, seq: ++fake.seq });
  rooms.rooms.set("AB12CD34", { id: "AB12CD34", title: "Equilibrium", classId: T.id, created: now });

  const open = async (uid, width = 1300) => {
    const ctx = await b.newContext({ viewport: { width, height: 860 }, serviceWorkers: "block", colorScheme: "light", reducedMotion: "reduce" });
    await ctx.addInitScript(session => { try {
      localStorage.setItem("lb-toured", "1"); localStorage.setItem("liveboard-role", "student");
      const d = new Date(); localStorage.setItem("lb-recall-auto", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
      if (session && !localStorage.getItem("sb-sb-auth-token")) localStorage.setItem("sb-sb-auth-token", session);
    } catch {} }, uid ? JSON.stringify(FakeSupabase.session(uid)) : "");
    const p = lineTop(await ctx.newPage());
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    await fake.attach(p);
    await p.goto(BASE + "/"); await p.waitForSelector("#dial");
    return p;
  };
  /** Anything on screen, or in what a screen reader or a tooltip says, about a lesson or a teacher. */
  const said = p => p.evaluate(() => {
    const seen = e => e.checkVisibility?.({ visibilityProperty: true });
    const words = [document.body.innerText, ...[...document.querySelectorAll("[title], [aria-label], [placeholder]")].filter(seen).map(e => ["title", "aria-label", "placeholder"].map(a => e.getAttribute(a) || "").join(" · "))];
    return [...words.flatMap(w => w.match(/.{0,30}(lesson|teacher|live now|live class|rivera|equilibrium).{0,30}/gi) || []), ...[...document.querySelectorAll("#liveNotice, .livenotice, .blive, .btab.live, #bLive")].map(e => "element: " + (e.id || e.className))];
  });
  const none = async (p, where) => { const s = await said(p); ok(!s.length, `${where} says nothing about lessons or teachers` + (s.length ? ": " + JSON.stringify(s) : "")); };
  const hash = (p, h) => p.evaluate(h => { location.hash = h; }, h);
  const joinWith = async (p, code) => { await p.click(".btab.bjoin"); await p.fill("#bCode", code); await p.click("#bGo"); };

  // ---- someone in a teacher's class, with a lesson running: no notice, no listening, no asking
  const c = await open(CAL);
  await c.waitForFunction(() => /BIO/.test(document.querySelector("#dial, .stage, body")?.innerText || ""), null, { timeout: 8000 }).catch(() => {});
  await c.waitForTimeout(1500);
  classes.onPing = (type, row) => fake.push("class_pings", type, row);
  classes.onPing("INSERT", { class_id: T.id, room: "AB12CD34", title: "Equilibrium" });
  await c.waitForTimeout(1000);
  ok(!fake.listening("class_pings"), "the app doesn't listen for lesson pings");
  ok(asked() === 0, `and home asks for no classes or lessons (${asked()} calls)`);
  await none(c, "home, with a lesson running and pinged,");
  await c.click(".hbtn[data-act='blank']"); await c.waitForSelector("#editor .ProseMirror");
  await c.click("#editor .ProseMirror"); await c.keyboard.type("Water moves across a membrane.");
  await none(c, "a note");
  await c.click("#focusBtn"); await c.waitForSelector("#fStart");
  await none(c, "Focus");
  ok(/other notices wait/.test(await c.textContent(".fcopt:has(#fHold)")), "Hold alerts stays: it still holds challenges and updates, and says so");
  await c.keyboard.press("Escape"); await c.waitForSelector(".fcback", { state: "detached" });
  await c.click("#settingsBtn"); await c.waitForSelector("#sWipe"); await c.waitForTimeout(300);
  await none(c, "Settings"); await c.click("#sClose");
  await c.click("#searchBtn"); await c.waitForSelector("#qIn"); await none(c, "Search"); await c.keyboard.press("Escape");

  // ---- what they already share stays in plain sight, with the way out
  await hash(c, "classes"); await c.waitForSelector(".bfoot");
  ok((await c.textContent(".bhead h2")) === "AP Biology" && /Ms Rivera can read your notes and markers in BIO, not the rest/.test(await c.textContent(".bfoot")) && await c.isVisible("#bLeave"), "someone in a teacher's class still sees the class, what it shares and with whom, and Leave");
  ok(!(await c.$(".blive, .btab.live, #bLive")) && !/live|Equilibrium/i.test(await c.textContent(".binder-screen")), "but nothing of the lesson that's running");
  ok(classes.members.some(m => m.user_id === CAL), "and nobody was taken out of the class");
  await joinWith(c, T.code); await c.waitForSelector(".btab[aria-selected='true']:has-text('AP Biology')");
  ok(true, "their own class's code opens the class they're in");
  await c.click("#bLeave"); await c.click("#bLeaveYes"); await c.waitForSelector(".btab.bjoin[aria-selected='true']");
  ok(!classes.members.some(m => m.user_id === CAL), "leaving still works, and stops the sharing");
  await c.context().close();
  const d = await open(DEE); await hash(d, "classes"); await d.waitForSelector(".bfoot");
  ok(/Ms Rivera can read your notes and markers in the course you linked/.test(await d.textContent(".bfoot")) && await d.isVisible("#bLeave"), "the sharing is said even when the shared course isn't on this device");
  await d.context().close();

  // ---- a study group between friends
  const a = await open(ANA);
  await a.click("#settingsBtn"); await a.waitForSelector("[data-share]:not([disabled])");
  await a.fill("#sName", "Ana"); await a.click("[data-share]"); await a.waitForSelector("#classes .code");
  const code = (await a.textContent("#classes .code")).trim();
  ok(/^[A-Z2-9]{6}$/.test(code), `sharing a course from Settings makes a study group with a code (${code})`);
  await a.click("#sClose");
  const f = await open(BEN, 390);
  await hash(f, "classes"); await f.waitForSelector("#bCode"); await f.waitForFunction(() => /not in any classes yet/.test(document.querySelector(".bpage")?.textContent || ""));
  await none(f, "Classes, with no class yet,");
  ok(/friend/.test(await f.textContent(".bpage")) && /Settings/.test(await f.textContent(".bpage")), "it says to ask a friend for a code, or how to start a class");
  // a teacher's class: refused before anything is joined
  const before = classes.members.length;
  await f.fill("#bCode", T.code); await f.click("#bGo"); await f.waitForFunction(() => /available/.test(document.querySelector("#bHint").textContent));
  ok((await f.textContent("#bHint")).trim() === "Teacher classes aren't available right now." && !(await f.$("#bConfirm")) && classes.members.length === before && !fake.calls.some(x => /join_class/.test(x)), "a teacher's class code is refused in one plain sentence, and nothing is joined");
  // a lesson code goes nowhere
  await f.fill("#bCode", "AB12CD34");
  ok(await f.isDisabled("#bGo"), "an eight-letter lesson code can't be sent"); await f.press("#bCode", "Enter"); await f.waitForTimeout(200);
  ok(!/classroom/.test(f.url()), "and goes nowhere"); await none(f, "the code box, with a lesson code in it,");
  await f.fill("#bCode", "ZZZZZZ"); await f.click("#bGo"); await f.waitForFunction(() => /No class has/.test(document.querySelector("#bHint").textContent));
  await none(f, "a code nobody has");
  await f.fill("#bCode", code); await f.click("#bGo"); await f.waitForSelector("#bConfirm");
  await none(f, "joining a friend's class"); ok(!(await f.$("#bShare")), "a study group asks to share no notes");
  if (await f.$("#bName")) await f.fill("#bName", "Ben");
  await f.click("#bConfirm button.primary"); await f.waitForSelector("#bBoard .brow");
  ok(classes.members.some(m => m.user_id === BEN && !m.shares) && (await f.$$("#bBoard .brow")).length === 2 && /Ana/.test(await f.textContent("#bBoard")) && /never notes/.test(await f.textContent(".bfoot")), "a friend joins with the code, without sharing notes, and sees the leaderboard");
  await none(f, "a study group's page");
  await f.click("#bLeave"); await f.click("#bLeaveYes"); await f.waitForSelector('.btab.bjoin[aria-selected="true"]');
  ok(!classes.members.some(m => m.user_id === BEN), "and can leave");
  await f.context().close(); await a.context().close();

  // ---- signed out
  const o = await open(null); await hash(o, "classes"); await o.waitForSelector("#bSignIn");
  await none(o, "Classes signed out"); await o.context().close();

  await b.close();
  if (errs.length) { console.error(`\n${errs.length} failed\n${errs.join("\n")}`); process.exit(1); }
  console.log("\nno-teacher: all good");
})().catch(e => { console.error(e); process.exit(1); });
