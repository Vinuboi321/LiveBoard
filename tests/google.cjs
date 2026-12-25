// Sign in with Google, next to the emailed code: the button follows the project's own setting, the trip to Google brings
// the student back to their note, signed-out notes are asked about as before, and a question asked in a marker while
// signed out is answered once they're back. Google's own page is faked (tests/fake-supabase.cjs).
// Usage: npm run build:synctest && npx vite preview --outDir dist-synctest --port 4174 & node tests/google.cjs
const { chromium, webkit } = require("playwright");
const lineTop = require("./helpers/top.cjs");
const { FakeSupabase } = require("./fake-supabase.cjs");
const BASE = process.env.SYNC_BASE || "http://localhost:4174";
const errs = [], only = process.env.ONLY;
const id = n => `${String(n).repeat(8)}-1111-4111-8111-${String(n).repeat(12)}`;

async function open(b, { google = true, user, code, at = "/", view = { width: 1300, height: 860 }, dark, touch } = {}) {
  const fake = new FakeSupabase(); fake.google = google; fake.googleUser = user; fake.codeUser = code;
  const ctx = await b.newContext({ viewport: view, serviceWorkers: "block", colorScheme: dark ? "dark" : "light", hasTouch: !!touch });
  await ctx.addInitScript(d => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); if (d) localStorage.setItem("liveboard-theme", "dark"); } catch {} }, dark);
  const p = lineTop(await ctx.newPage()), asked = [];
  p.setDefaultTimeout(12000);
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  await p.route("**/api/marker", r => {
    if (r.request().method() === "GET") return r.fulfill({ json: { ai: true, model: "mock" } });
    asked.push(r.request().postDataJSON());
    return r.fulfill({ json: { kind: "answer", type: "explain", markdown: "Because prices carry information.", recall: { q: "Why?", a: "Because." } } });
  });
  await fake.attach(p);
  await p.goto(BASE + at);
  await p.waitForSelector("#dial");
  return { p, fake, asked, ctx };
}
/** A new note with a marker on a passage of it. */
async function note(p, title = "Markets") {
  await p.waitForSelector(".hbtn[data-act='blank']");
  await p.evaluate(() => document.querySelector(".hbtn[data-act='blank']").click()); // the dial may still be opening, and moving the button
  await p.waitForSelector("#editor .ProseMirror");
  await p.fill("#ptitle", title);
  await p.click("#editor .ProseMirror");
  await p.keyboard.type("Prices rise when supply falls.");
  await p.waitForTimeout(700);
}
async function marker(p) {
  await p.evaluate(() => { const t = document.querySelector("#editor p").firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 11); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await p.waitForSelector(".floatbtn.place:not([hidden])");
  await p.click(".floatbtn.place");
  await p.waitForSelector(".mws");
}
const ask = async (p, q) => { await p.click("[data-tab='ask']"); await p.fill("#mIn", q); await p.click("#aGo"); };
const text = async (p, sel) => (await p.textContent(sel).catch(() => "")) || "";
const said = (p, re) => p.waitForFunction(s => new RegExp(s).test(document.querySelector("#toast")?.textContent || ""), re.source, { timeout: 8000 }).then(() => true, () => false);
const title = p => p.inputValue("#ptitle").catch(() => "");

const checks = {
  /* Google off in the project: nothing to see, and the form is as it was */
  async off(b, ok) {
    const { p } = await open(b, { google: false });
    await p.click("#settingsBtn"); await p.waitForSelector("#sEmail"); await p.waitForTimeout(500);
    ok(!(await p.$("#sGoogle")) && await p.evaluate(() => document.querySelector("#sIn").firstElementChild.contains(document.querySelector("#sEmail"))), "with Google off in the project there's no Google button, and the form is as it was");
  },
  /* from Settings, over a note */
  async settings(b, ok) {
    const { p, fake } = await open(b, { user: id(1) });
    await note(p);
    const at = await p.evaluate(() => location.hash);
    await p.click("#settingsBtn"); await p.waitForSelector("#sGoogle");
    ok((await text(p, "#sGoogle")).trim() === "Sign in with Google", "with Google on, Settings has Sign in with Google");
    await p.click("#sGoogle"); await p.waitForTimeout(300);
    ok(!fake.authorize, "it goes nowhere until they tick 13 or older and agree to the Terms");
    await p.check("#sAgree"); await p.click("#sGoogle");
    await p.waitForSelector(".claimbar");
    const a = fake.authorize;
    ok(a.provider === "google" && a.redirect_to === new URL(BASE).origin && !a.scopes && !a.access_type, `Google is asked for nothing beyond the basics, and sends them back to LiveBoard (${JSON.stringify(a)})`);
    ok(/1 note was made on this device while signed out/.test(await text(p, ".claimbar")), "back signed in, the signed-out note is asked about, as with the emailed code");
    ok(!/access_token|provider_token/.test(p.url()), "no token stays in the address");
    await p.click("#clYes");
    await p.waitForSelector("#ptitle");
    ok(await title(p) === "Markets" && await p.evaluate(() => location.hash) === at && /supply falls/.test(await text(p, "#editor")), "once added to the account, the same note is open again");
    for (let i = 0; i < 40 && !fake.all("notes", id(1)).some(r => r.data.title === "Markets"); i++) await p.waitForTimeout(150);
    ok(fake.all("notes", id(1)).some(r => r.data.title === "Markets"), "and it's in the account");
    const m = fake.metadata.get(id(1)) || {};
    ok(m.age_13_plus === true && /^\d{4}-\d\d-\d\d$/.test(m.terms_version || "") && !!m.terms_agreed_at, `the account keeps when they agreed, and to which version (${JSON.stringify(m)})`);
  },
  /* a question in a marker, signed out */
  async marker(b, ok) {
    const { p, asked } = await open(b, { user: id(2) });
    await note(p); await marker(p); await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #sGoogle");
    ok(!asked.length && /Why does that happen/.test(await text(p, ".mws .wsthread")) && !/⚠/.test(await text(p, ".mws")), "asked while signed out, the question is kept and the card offers sign-in right there");
    await p.fill(".mws #sEmail", "half@typed"); await p.click(".mws [data-tab='write']"); await p.click(".mws [data-tab='ask']");
    ok(await p.isVisible(".mws #sGoogle"), "looking at another tab doesn't lose it");
    await p.fill(".mws #sEmail", ""); await p.check(".mws #sAgree"); await p.click(".mws #sGoogle");
    await p.waitForSelector(".claimbar"); await p.click("#clYes");
    await p.waitForSelector(".mws .wsthread .ta");
    await p.waitForFunction(() => /carry information/.test(document.querySelector(".mws .wsthread")?.textContent || ""));
    ok(asked.length === 1 && asked[0].intent === "Why does that happen?" && asked[0].thread.length === 0, "back signed in, the marker opens and the question is answered without typing it again");
    ok(await p.$$eval(".mws .tq", q => q.length) === 1 && !(await p.$(".mws #sIn")) && await title(p) === "Markets", "the question is there once, in the same note, and the form is gone");

  },
  /* the emailed code, from the same card, in a project without Google */
  async code(b, ok) {
    const { p, asked } = await open(b, { google: false, code: id(3) });
    await note(p); await marker(p); await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #sEmail");
    await p.fill(".mws #sEmail", "student@test.edu"); await p.check(".mws #sAgree"); await p.click(".mws #sIn .btn");
    await p.waitForSelector(".mws #sCode:not([hidden])");
    await p.fill(".mws #sCodeIn", "123456"); await p.click(".mws #sCode .btn");
    await p.waitForSelector(".claimbar"); await p.click("#clYes");
    await p.waitForFunction(() => /carry information/.test(document.querySelector(".mws .wsthread")?.textContent || ""));
    ok(asked.length === 1, "the emailed code from a marker's card carries on with the question too");
  },
  /* a question in the starter note takes that note along, and doesn't leave two starter notes */
  async starter(b, ok) {
    const { p, asked, fake } = await open(b, { user: id(4) });
    await p.click(".folder.open .file.solo"); await p.waitForSelector("#editor .pin"); await p.click("#editor .pin"); await p.waitForSelector(".mws");
    await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #sGoogle"); await p.check(".mws #sAgree"); await p.click(".mws #sGoogle");
    await p.waitForSelector(".claimbar"); await p.click("#clYes");
    await p.waitForFunction(() => /carry information/.test(document.querySelector(".mws .wsthread")?.textContent || ""));
    await p.waitForTimeout(1500);
    ok(asked.length === 1 && fake.all("notes", id(4)).filter(r => !r.deleted && /^Start here/.test(r.data.title)).length === 1, "a question in the starter note carries on in the account, with one starter note there");
  },
  /* a page and "not now" */
  async page(b, ok) {
    const { p, asked } = await open(b, { user: id(5) });
    await note(p); await marker(p); await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #msNo"); await p.click(".mws #msNo");
    ok(!(await p.$(".mws #sIn")) && /Why does that happen/.test(await text(p, ".mws .wsthread")), "Not now puts the form away and keeps the question");
    await p.click("[data-tab='expand']"); await p.click(".paperpick[data-paper='ruled']");
    await p.waitForSelector(".mws #sGoogle"); await p.check(".mws #sAgree"); await p.click(".mws #sGoogle");
    await p.waitForSelector(".claimbar"); await p.click("#clYes");
    await p.waitForFunction(() => document.querySelector("#paper")?.dataset.paper === "ruled");
    ok(asked.length === 1 && /study page/.test(asked[0].intent), "a page asked for while signed out is written once they're back");
  },
  /* they change their mind at Google; and an old email link */
  async back(b, ok) {
    const { p, fake } = await open(b, { user: null });
    await note(p); await marker(p); await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #sGoogle"); await p.check(".mws #sAgree"); await p.click(".mws #sGoogle");
    ok(await said(p, /didn't sign in/) && await title(p) === "Markets", "cancelling at Google brings them back to the note, and says so");
    await p.waitForSelector(".mws #sGoogle");
    ok(/Why does that happen/.test(await text(p, ".mws .wsthread")) && !/error/.test(p.url()), "with the question still in the marker, and a clean address");
    fake.googleUser = undefined;
    await p.goto(BASE + "/?x=1#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
    ok(await said(p, /expired or was already used/), "a sign-in link that has expired says so");
  },
  /* notes kept apart */
  async apart(b, ok) {
    const { p, asked, fake } = await open(b, { user: id(6) });
    await note(p); await marker(p); await ask(p, "Why does that happen?");
    await p.waitForSelector(".mws #sGoogle"); await p.check(".mws #sAgree"); await p.click(".mws #sGoogle");
    await p.waitForSelector(".claimbar"); await p.click("#clNo"); await p.waitForTimeout(1200);
    ok(!asked.length && !fake.all("notes", id(6)).some(r => r.data.title === "Markets"), "Keep separate leaves the note and its question out of the account");
    const left = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("notes").objectStore("notes").getAll(); q.onsuccess = () => res(q.result.filter(n => n.title === "Markets").length); }; }));
    ok(left === 1, "and they're still on this device");
  },
  /* switched off since this device last heard */
  async gone(b, ok) {
    const { p, fake } = await open(b, { user: id(7) });
    await p.click("#settingsBtn"); await p.waitForSelector("#sGoogle"); fake.google = false;
    await p.check("#sAgree"); await p.click("#sGoogle");
    ok(await said(p, /isn't available right now/) && !fake.authorize && !(await p.$("#sGoogle")), "turned off in the meantime, the button says so and goes, instead of leaving for an error page");
  }
};

(async () => {
  const names = Object.keys(checks).filter(n => !only || only.split(",").includes(n));
  const run = async (kind, label, list) => {
    const b = await kind.launch();
    // a few at a time, so a slow machine doesn't stretch them past their waits
    const queue = [...list];
    await Promise.all([0, 1, 2].map(async () => {
      for (let n; (n = queue.shift());) {
        const ok = (c, m) => { console.log(`${c ? "ok   " : "FAIL "}${label} ${m}`); if (!c) errs.push(m); };
        await checks[n](b, ok).catch(e => { console.log(`FAIL ${label} ${n}: ${e.message.split("\n").slice(0, 3).join(" ")}`); errs.push(n); });
      }
    }));
    await b.close();
  };
  await run(chromium, "chromium", names);
  // Safari's engine too, where it's installed (CI has only Chromium)
  if (!require("fs").existsSync(webkit.executablePath())) console.log("(WebKit isn't installed here: Chromium only)");
  else await run(webkit, "webkit", names.filter(n => ["settings", "marker", "back"].includes(n)));
  if (errs.length) { console.error("\ngoogle: " + errs.length + " failed\n" + errs.join("\n")); process.exit(1); }
  console.log("\ngoogle: all good");
})();
