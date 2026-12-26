/* Pro launch, Stripe checkout and referrals.
   1. The server functions (api/pro.ts, api/stripe-webhook.ts) run here with a fake fetch: the webhook's signature check,
      each Stripe event, and checkout / portal sessions. No real Stripe or database.
   2. The app in a browser, on both sides of LAUNCH_ENDS (the test clock, "lb-clock"): signed out against the plain build
      (http://localhost:4173), and signed in against the sync-test build (http://localhost:4174) with Supabase faked.
      Screenshots of the paywall and referral card at desktop and phone sizes, light and dark, go to tests/shots/.
   The database rules (referral limits, the cap, row-level security, grant expiry) are in tests/sql/billing.sql.
   Usage: node tests/billing.cjs   (needs the two builds served, as `npm test` does) */
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { buildSync } = require("esbuild");
const { chromium } = require("./helpers/all.cjs");
const lineTop = require("./helpers/top.cjs");
const { FakeSupabase } = require("./fake-supabase.cjs");

const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const load = file => {
  const out = buildSync({ entryPoints: [path.join(__dirname, "../api", file)], bundle: true, platform: "node", format: "cjs", write: false, target: "node20" });
  const m = { exports: {} }; new Function("module", "exports", "require", "process", out.outputFiles[0].text)(m, m.exports, require, process); return m.exports;
};

/* ---------- 1. server ---------- */
const ENV = { STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service-key" };
const USER = "11111111-2222-4333-8444-555555555555";
const sign = (body, secret = ENV.STRIPE_WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
const SUB = (o = {}) => ({ id: "sub_1", object: "subscription", customer: "cus_1", status: "active", cancel_at_period_end: false, metadata: { user_id: USER, plan: "yearly" },
  items: { data: [{ current_period_end: 1830000000, price: { recurring: { interval: "year" } } }] }, ...o });

async function withFetch(opts, fn) {
  const { env = {}, db = {}, stripeSub = SUB(), auth = "ok", grants = [] } = opts;
  const saved = { ...process.env }, realFetch = global.fetch, calls = [];
  for (const k of Object.keys(ENV).concat("SITE_URL")) delete process.env[k];
  Object.assign(process.env, ENV, env);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  global.fetch = async (url, init = {}) => {
    url = String(url);
    const h = init.headers || {}, call = { url, method: init.method || "GET", auth: h.authorization || h.Authorization, apikey: h.apikey, body: init.body };
    calls.push(call);
    if (url === "https://db.test/auth/v1/user") {
      if (auth === "bad") return new Response("{}", { status: 401 });
      return new Response(JSON.stringify({ id: USER, email: "pat@school.edu" }), { status: 200 });
    }
    if (url.startsWith("https://db.test/rest/v1/rpc/")) {
      const name = url.split("/").pop(), r = db[name];
      if (r === 500) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify(r ?? "ok"), { status: 200 });
    }
    if (url.startsWith("https://db.test/rest/v1/pro_grants")) return new Response(JSON.stringify(grants), { status: 200 });
    if (url.startsWith("https://api.stripe.com/v1/subscriptions/")) return new Response(JSON.stringify(stripeSub), { status: 200 });
    if (url === "https://api.stripe.com/v1/checkout/sessions") return new Response(JSON.stringify({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }), { status: 200 });
    if (url === "https://api.stripe.com/v1/billing_portal/sessions") return new Response(JSON.stringify({ url: "https://billing.stripe.com/p/session/1" }), { status: 200 });
    throw new Error("unexpected fetch " + url);
  };
  const log = console.log, err = console.error; console.log = () => {}; console.error = () => {};
  try { return await fn(calls); } finally { console.log = log; console.error = err; global.fetch = realFetch; process.env = saved; }
}
const rpcBody = (calls, name) => { const c = calls.find(c => c.url.endsWith("/rpc/" + name)); return c ? JSON.parse(c.body) : null; };

async function serverChecks() {
  const hook = load("stripe-webhook.ts"), pro = load("pro.ts");
  const post = async (event, header, opts = {}) => withFetch(opts, async calls => {
    const body = typeof event === "string" ? event : JSON.stringify(event);
    const req = new Request("https://app.test/api/stripe-webhook", { method: "POST", headers: header === null ? {} : { "stripe-signature": header ?? sign(body) }, body });
    const r = await hook.POST(req);
    return { status: r.status, json: await r.json(), calls };
  });
  const ev = (type, object, created = Math.floor(Date.now() / 1000)) => ({ id: "evt_" + type, type, created, data: { object } });

  // the signature check
  const done = ev("checkout.session.completed", { id: "cs_1", mode: "subscription", subscription: "sub_1", customer: "cus_1", client_reference_id: USER });
  let r = await post(done, undefined, { env: { STRIPE_WEBHOOK_SECRET: undefined } });
  ok(r.status === 503 && !r.calls.length, "webhook: without a signing secret it refuses everything and touches nothing");
  r = await post(done, null);
  ok(r.status === 400 && !r.calls.length, "webhook: no Stripe-Signature header is refused");
  r = await post(done, sign(JSON.stringify(done), "whsec_wrong"));
  ok(r.status === 400 && !r.calls.length, "webhook: a signature made with another secret is refused");
  r = await post(done, sign(JSON.stringify(done), undefined, Math.floor(Date.now() / 1000) - 1000));
  ok(r.status === 400 && !r.calls.length, "webhook: a signature older than five minutes (a replay) is refused");
  const tampered = JSON.stringify(done), forged = tampered.replace(USER, "99999999-2222-4333-8444-555555555555");
  r = await post(forged, sign(tampered));
  ok(r.status === 400 && !r.calls.length, "webhook: a body changed after signing is refused");
  r = await post(done, `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)},${sign(JSON.stringify(done)).split(",")[1]}`);
  ok(r.status === 200, "webhook: one good v1 among several (secret rotation) is accepted");

  // each event
  r = await post(done);
  let b = rpcBody(r.calls, "pro_stripe_sync");
  const subFetch = r.calls.find(c => c.url.startsWith("https://api.stripe.com/v1/subscriptions/sub_1"));
  ok(r.status === 200 && subFetch?.auth === "Bearer sk_test_123" && b?.p_user === USER && b.p_subscription === "sub_1" && b.p_customer === "cus_1" && b.p_plan === "yearly" && b.p_status === "active"
    && b.p_period_end === new Date(1830000000 * 1000).toISOString() && b.p_cancel_at_period_end === false && typeof b.p_event_at === "string",
    `checkout.session.completed fetches the subscription and saves Pro for the account that paid (${JSON.stringify(b)})`);
  const toDb = r.calls.filter(c => c.url.startsWith("https://db.test/rest/")), toStripe = r.calls.filter(c => c.url.startsWith("https://api.stripe.com"));
  ok(toDb.every(c => c.apikey === "service-key" && c.auth === "Bearer service-key") && toStripe.every(c => !String(c.auth).includes("service-key")) && toDb.every(c => !String(c.auth).includes("sk_test")),
    "webhook: the service role key goes only to the database, the Stripe key only to Stripe");
  r = await post(ev("checkout.session.completed", { id: "cs_2", mode: "payment", client_reference_id: USER }));
  ok(r.status === 200 && r.json.result === "ignored" && !r.calls.length, "checkout.session.completed for something other than a subscription is ignored");
  r = await post(ev("customer.subscription.updated", SUB({ cancel_at_period_end: true, current_period_end: 1800000000, items: { data: [{ plan: { interval: "month" } }] }, metadata: { user_id: USER } })));
  b = rpcBody(r.calls, "pro_stripe_sync");
  ok(r.status === 200 && b?.p_cancel_at_period_end === true && b.p_plan === "monthly" && b.p_period_end === new Date(1800000000 * 1000).toISOString() && b.p_user === USER && !r.calls.some(c => c.url.includes("api.stripe.com")),
    `customer.subscription.updated saves the new period, plan and "cancels at period end" without asking Stripe again (${JSON.stringify(b)})`);
  r = await post(ev("customer.subscription.updated", SUB({ status: "past_due" })));
  ok(rpcBody(r.calls, "pro_stripe_sync")?.p_status === "past_due", "customer.subscription.updated passes past_due through");
  r = await post(ev("customer.subscription.deleted", SUB({ status: "active" })));
  ok(r.status === 200 && rpcBody(r.calls, "pro_stripe_sync")?.p_status === "canceled", "customer.subscription.deleted ends Pro (saved as canceled)");
  r = await post(ev("invoice.payment_failed", { id: "in_1", subscription: "sub_1" }), undefined, { db: { pro_stripe_payment_failed: "past_due" } });
  ok(r.status === 200 && rpcBody(r.calls, "pro_stripe_payment_failed")?.p_subscription === "sub_1" && r.json.result === "past_due", "invoice.payment_failed marks the subscription past due");
  r = await post(ev("invoice.payment_failed", { id: "in_2", parent: { subscription_details: { subscription: "sub_9" } } }));
  ok(rpcBody(r.calls, "pro_stripe_payment_failed")?.p_subscription === "sub_9", "invoice.payment_failed in the newer invoice shape finds the subscription too");
  r = await post(ev("customer.created", { id: "cus_2" }));
  ok(r.status === 200 && r.json.result === "ignored" && !r.calls.length, "events we don't handle get a 200 and do nothing");
  r = await post(done, undefined, { db: { pro_stripe_sync: 500 } });
  ok(r.status === 500, "a database failure answers 500, so Stripe retries");
  r = await post(ev("customer.subscription.updated", SUB({ metadata: { user_id: "not-a-uuid" } })));
  ok(rpcBody(r.calls, "pro_stripe_sync")?.p_user === null, "a user id that isn't a uuid isn't passed on");

  // /api/pro
  const call = (body, opts = {}, headers = { authorization: "Bearer tok" }, url = "https://app.test/api/pro") => withFetch(opts, async calls => {
    const res = body === undefined ? await pro.GET() : await pro.POST(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    return { status: res.status, json: await res.json(), calls };
  });
  r = await call(undefined, { env: { STRIPE_SECRET_KEY: undefined } });
  ok(r.json.checkout === false, "GET /api/pro: without a Stripe key, buying isn't open");
  r = await call(undefined, { env: { SUPABASE_SERVICE_ROLE_KEY: undefined } });
  ok(r.json.checkout === false, "GET /api/pro: without the service role key, buying isn't open either");
  r = await call(undefined);
  ok(r.json.checkout === true, "GET /api/pro: with both, it is");
  r = await call({ action: "checkout", plan: "yearly" }, { env: { STRIPE_SECRET_KEY: undefined } });
  ok(r.status === 503 && /isn't open yet/.test(r.json.error) && !r.calls.length, "checkout without a Stripe key says plainly buying isn't open yet");
  r = await call({ action: "checkout", plan: "yearly" }, {}, {});
  ok(r.status === 401 && !r.calls.some(c => c.url.includes("stripe")), "checkout needs a sign-in, and nothing reaches Stripe without one");
  r = await call({ action: "checkout", plan: "yearly" }, { auth: "bad" });
  ok(r.status === 401, "an expired sign-in is refused");
  r = await call({ action: "checkout", plan: "yearly" });
  let f = new URLSearchParams(r.calls.find(c => c.url.endsWith("/checkout/sessions"))?.body || "");
  ok(r.status === 200 && r.json.url === "https://checkout.stripe.com/c/pay/cs_1" && f.get("mode") === "subscription" && f.get("client_reference_id") === USER && f.get("customer_email") === "pat@school.edu"
    && f.get("line_items[0][price_data][unit_amount]") === "3999" && f.get("line_items[0][price_data][currency]") === "usd" && f.get("line_items[0][price_data][recurring][interval]") === "year"
    && f.get("subscription_data[metadata][user_id]") === USER && f.get("success_url") === "https://app.test/?pro=welcome" && f.get("cancel_url") === "https://app.test/?pro=cancel",
    `checkout (yearly) makes a subscription session with the price inline, $39.99 a year (${[...f].length} fields)`);
  r = await call({ action: "checkout", plan: "monthly" }, { env: { SITE_URL: "https://liveboard.example" }, grants: [{ stripe_customer_id: "cus_old", ends_at: "2020-01-01T00:00:00Z", status: "canceled" }] });
  f = new URLSearchParams(r.calls.find(c => c.url.endsWith("/checkout/sessions"))?.body || "");
  ok(f.get("line_items[0][price_data][unit_amount]") === "499" && f.get("line_items[0][price_data][recurring][interval]") === "month" && f.get("customer") === "cus_old" && !f.get("customer_email") && f.get("success_url") === "https://liveboard.example/?pro=welcome",
    "checkout (monthly) is $4.99 a month, reuses an earlier Stripe customer, and returns to SITE_URL");
  r = await call({ action: "checkout", plan: "monthly" }, { grants: [{ stripe_customer_id: "cus_1", ends_at: new Date(Date.now() + 864e5).toISOString(), status: "active" }] });
  ok(r.status === 409 && !r.calls.some(c => c.url.includes("checkout/sessions")), "someone already paying can't start a second subscription");
  r = await call({ action: "checkout", plan: "lifetime" });
  ok(r.status === 400, "an unknown plan is refused");
  r = await call({ action: "portal" });
  ok(r.status === 404 && !r.calls.some(c => c.url.includes("billing_portal")), "the billing portal needs a paid Pro on the account");
  r = await call({ action: "portal" }, { grants: [{ stripe_customer_id: "cus_1", ends_at: new Date(Date.now() + 864e5).toISOString(), status: "active" }] });
  f = new URLSearchParams(r.calls.find(c => c.url.endsWith("/billing_portal/sessions"))?.body || "");
  ok(r.status === 200 && r.json.url === "https://billing.stripe.com/p/session/1" && f.get("customer") === "cus_1" && f.get("return_url") === "https://app.test/", "the billing portal opens for the account's own Stripe customer");
  const grantRead = r.calls.find(c => c.url.startsWith("https://db.test/rest/v1/pro_grants"));
  ok(grantRead && grantRead.url.includes(`user_id=eq.${USER}`) && grantRead.apikey === "service-key", "the customer is looked up by the signed-in account only");
  r = await call({ action: "checkout", plan: "yearly" }, {}, { authorization: "Bearer tok" }, "http://evil.test/api/pro");
  ok(r.status === 400 && !r.calls.length, "a request from a plain-http address isn't sent back there");
}

/* ---------- 2. the app ---------- */
const BASE = process.env.BASE_URL || "http://localhost:4173", SYNC = process.env.SYNC_URL || "http://localhost:4174";
const SHOTS = path.join(__dirname, "shots");
const BEFORE = "2027-01-15T23:59", AFTER = "2027-01-16";
// dates for the signed-in checks: a few days after the launch ends, or after today, whichever is later
const T0 = Math.max(Date.now(), new Date(2027, 0, 16).getTime()) + 4 * 864e5;
const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const iso = t => new Date(t).toISOString();
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

async function appChecks(b) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const ctxFor = async (opts = {}) => {
    const ctx = await b.newContext({ viewport: opts.phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, colorScheme: opts.dark ? "dark" : "light", serviceWorkers: "block", ...(opts.phone ? { isMobile: true, hasTouch: true } : {}) });
    await ctx.addInitScript(([clock, d, session]) => {
      try {
        if (!sessionStorage.getItem("lb-set")) { sessionStorage.setItem("lb-set", "1"); localStorage.setItem("lb-clock", clock); }
        localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", d);
        if (session && !localStorage.getItem("sb-sb-auth-token")) localStorage.setItem("sb-sb-auth-token", session);
      } catch {}
    }, [opts.clock, day(), opts.session || null]);
    const p = lineTop(await ctx.newPage());
    p.on("pageerror", e => errs.push("pageerror: " + e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await p.route("**/api/marker", r => r.fulfill({ json: { ai: false } }));
    return { ctx, p };
  };
  const openPro = async p => {
    if (await p.isVisible("#proBtn")) await p.click("#proBtn");
    else { await p.click("#rvBtn"); await p.click('.rvtile[data-rv="games"]'); } // phones: the header's ✦ Pro is folded away
    await p.waitForSelector("#pro #proBody > *");
  };
  const text = (p, sel) => p.$eval(sel, e => e.innerText);
  const money = s => /\$\s?\d|\d+\.\d\d\s*\/|per (month|year)|\/ ?(month|year)/i.test(s);

  // ---- before LAUNCH_ENDS, signed out (plain build): no prices anywhere, one button that works. The test clock only
  // moves time forward, so once the launch has really ended this side can't be shown any more, and isn't checked.
  const launchOn = Date.now() < new Date(2027, 0, 16).getTime();
  if (!launchOn) console.log("(the launch has ended: skipping the before-the-date checks)");
  if (launchOn) {
    const { ctx, p } = await ctxFor({ clock: BEFORE });
    await p.goto(BASE + "/"); await p.waitForSelector("#dial");
    await openPro(p);
    const t = await text(p, "#pro");
    ok(!money(t) && !/trial/i.test(t), "before the launch ends: the paywall shows no price and no trial wording");
    const btns = await p.$$eval("#pro .pwplans button", bs => bs.map(x => x.textContent.trim()));
    ok(btns.length === 1 && btns[0] === "Activate Pro", `before: one button, "Activate Pro" (${btns})`);
    ok(!(await p.$("#pro .pwpick")) && !(await p.$("#pro .rfcard")), "before: no plan picker and no referral card");
    ok(/Camps keep you safe/.test(t) && !/checkpoint/i.test(t), "the paywall says Summit's camps keep you safe, as the game calls them");
    ok(/no card/i.test(await text(p, "#pro .pwfine")) && /January 15/.test(await text(p, "#pro .pwfine")), "before: it says it's free with no card, through January 15");
    await p.click("#pro .proclose");
    // classmate games lock screen: the same offer, no prices
    await p.click("#frBtn"); await p.waitForSelector("#friends");
    await p.click('#friends [data-tab="duels"]'); await p.waitForSelector("#frLock");
    const lock = await text(p, "#frLock");
    ok(!money(lock) && !/trial/i.test(lock) && (await text(p, "#frLock [data-gopro]")).trim() === "Activate Pro", "before: the classmate games lock has no price either, and says Activate Pro");
    await p.click("#frLock [data-gopro]");
    ok(await p.waitForFunction(() => !document.querySelector("#frLock")).then(() => true, () => false), "Activate Pro from classmate games turns Pro on");
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem("lb-pro")));
    ok(st.plan === "launch" && st.until === new Date(2027, 0, 16).getTime(), "launch Pro is kept on the device until local midnight starting January 16, 2027");
    await p.evaluate(() => localStorage.removeItem("lb-pro")); await p.reload(); await p.waitForSelector("#dial");
    await openPro(p);
    await p.click("#pro #pwGo");
    ok(await p.waitForSelector("#pro .pgcards").then(() => true, () => false), "Activate Pro on the Pro screen opens the games");
    await p.click("#pro #proYours");
    await p.waitForSelector("#pro .pyours");
    ok(await p.$eval("#pro .pyours", e => e.dataset.source) === "launch" && /free while LiveBoard launches, through January 15/.test(await text(p, "#pro .pystat")) && !(await p.$("#pro .pyours .rfcard")), "Your Pro says launch Pro runs through January 15, with no referral card yet");
    await p.click("#pro #pyBack"); await p.waitForSelector("#pro .pgcards");
    // midnight: the same device the moment the launch ends
    await p.evaluate(() => localStorage.setItem("lb-clock", "2027-01-16T00:00"));
    await p.reload(); await p.waitForSelector("#dial");
    ok(await p.evaluate(() => !document.querySelector("#proBtn").hidden), "at local midnight on January 16 launch Pro ends (✦ Pro is back in the header)");
    await openPro(p);
    const after = await text(p, "#pro");
    ok(/\$4\.99/.test(after) && /\$39\.99/.test(after), "after: the paywall shows $4.99 a month and $39.99 a year");
    ok(await p.isVisible("#pro .pwthanks"), "after: someone who had launch Pro is thanked, and told how to keep it");
    ok(await p.isVisible("#pro .pwsignin #pwSignIn") && !(await p.$("#pro #pwGo")), "after, signed out: one line with a Sign in button, and no checkout button");
    ok(await p.$eval("#pro .rfcard", e => e.dataset.state) === "out" && /Refer a friend/i.test(await text(p, "#pro .rfcard")) && /Up to 3 free months/.test(await text(p, "#pro .rfcard")), "after: the referral card explains the offer (up to 3 months)");
    await p.click("#pro #pwSignIn");
    ok(await p.waitForSelector(".sheetwrap #account").then(() => true, () => false) && !(await p.$("#pro")), "Sign in opens Settings at Account");
    await ctx.close();
  }

  // ---- screenshots: before and after, desktop and phone, light and dark (signed out)
  for (const clock of launchOn ? [BEFORE, AFTER] : [AFTER]) for (const phone of [false, true]) for (const dark of [false, true]) {
    const { ctx, p } = await ctxFor({ clock, phone, dark });
    await p.goto(BASE + "/"); await p.waitForSelector("#dial");
    await openPro(p); await p.waitForTimeout(300);
    const name = `billing-${clock === BEFORE ? "before" : "after"}-${phone ? "phone" : "desktop"}-${dark ? "dark" : "light"}`;
    const plans = await p.$("#pro .pwplans");
    // the offer is on the first screen, without scrolling: on a phone it comes before the list of games
    const vh = phone ? 844 : 860, first = await (await p.$("#pro #pwGo") || plans).boundingBox();
    ok(first.y >= 0 && first.y + first.height <= vh, `${name}: ${clock === BEFORE ? "Activate Pro" : "the plans"} on the first screen (${Math.round(first.y)}..${Math.round(first.y + first.height)} of ${vh})`);
    await plans.scrollIntoViewIfNeeded();
    await p.screenshot({ path: path.join(SHOTS, name + ".png") });
    const box = await plans.boundingBox(), vw = phone ? 390 : 1280;
    ok(box.x >= 0 && box.x + box.width <= vw + 1, `${name}: the plans box fits the screen (${Math.round(box.x)}..${Math.round(box.x + box.width)})`);
    if (clock === AFTER) {
      const card = await p.$("#pro .rfcard"); const cb = await card.boundingBox();
      ok(cb.x >= 0 && cb.x + cb.width <= vw + 1, `${name}: the referral card fits the screen`);
    }
    await ctx.close();
  }

  // ---- the test clock can't be set back: launch Pro that has ended stays ended with a clock set years earlier
  {
    const { ctx, p } = await ctxFor({ clock: "2020-01-01" });
    await p.addInitScript(() => { try { localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "launch", since: Date.now() - 864e5, trial: false, until: Date.now() - 1000 })); } catch {} });
    await p.goto(BASE + "/"); await p.waitForSelector("#dial");
    ok(!(await p.evaluate(() => document.querySelector("#proBtn").hidden)), "a test clock set earlier than the real one doesn't bring back launch Pro that has ended");
    await ctx.close();
  }
  // ---- a production build (VERCEL_ENV=production) ignores ?clock and lb-clock
  {
    const out = path.join(require("os").tmpdir(), `lb-prodclock-${process.pid}`);
    require("child_process").execFileSync("npx", ["vite", "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { cwd: path.join(__dirname, ".."), env: { ...process.env, VERCEL_ENV: "production" }, stdio: "pipe" });
    const port = 4581 + (process.pid % 300), srv = require("child_process").spawn("npx", ["vite", "preview", "--outDir", out, "--port", String(port), "--strictPort"], { cwd: path.join(__dirname, ".."), stdio: "ignore" });
    try {
      const url = `http://localhost:${port}`;
      for (let i = 0; i < 60; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise(r => setTimeout(r, 500)); }
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
      await ctx.addInitScript(d => { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", d); }, day());
      const p = lineTop(await ctx.newPage());
      await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
      await p.route("**/api/**", r => r.fulfill({ json: { ai: false, checkout: false } }));
      // a date the real clock hasn't reached, and one long past: both must be ignored
      await p.goto(url + "/?clock=2031-06-01"); await p.waitForSelector("#dial");
      ok(await p.evaluate(() => localStorage.getItem("lb-clock")) === null, "production: ?clock isn't kept");
      await openPro(p);
      ok(!!(await p.$("#pro .pwlaunch")) === launchOn, `production: ?clock=2031-06-01 is ignored (the paywall follows the real date: ${launchOn ? "launch" : "prices"})`);
      await p.evaluate(() => localStorage.setItem("lb-clock", "2031-06-01")); await p.reload(); await p.waitForSelector("#dial");
      await openPro(p);
      ok(!!(await p.$("#pro .pwlaunch")) === launchOn, "production: a clock put in storage by hand is ignored too");
      await ctx.close();
    } finally { srv.kill(); fs.rmSync(out, { recursive: true, force: true }); }
  }

  // ---- signed in (sync-test build, Supabase faked)
  const UID = "cccccccc-0000-4000-8000-0000000000c7";
  const fake = new FakeSupabase();
  const srv = { my_pro: { grants: [], code: "QX7K2M9P", joined: 2, credited: 1, months: 1, cap: 3, referred: false }, claims: [], codes: 0, checkout: true, posts: [] };
  fake.more = (name, body) => {
    if (name === "my_pro") return srv.my_pro;
    if (name === "my_referral_code") { srv.codes++; srv.device = body.p_device; return srv.my_pro.code || "QX7K2M9P"; }
    if (name === "claim_referral") { srv.claims.push(body); return "ok"; }
    return undefined;
  };
  const signedIn = async (opts = {}) => {
    const { ctx, p } = await ctxFor({ ...opts, session: JSON.stringify(FakeSupabase.session(UID)) });
    await fake.attach(p);
    await p.route("**/api/pro", async r => {
      const req = r.request();
      if (req.method() === "GET") return r.fulfill({ json: { checkout: srv.checkout } });
      const body = JSON.parse(req.postData() || "{}"); srv.posts.push({ ...body, auth: req.headers()["authorization"] });
      return r.fulfill({ json: { url: body.action === "portal" ? "https://billing.stripe.test/p/1" : "https://checkout.stripe.test/c/pay_1" } });
    });
    await p.route(/stripe\.test/, r => r.fulfill({ contentType: "text/html", body: "<title>Stripe</title><p>Stripe page</p>" }));
    return { ctx, p };
  };
  {
    const { ctx, p } = await signedIn({ clock: AFTER });
    await p.goto(SYNC + "/?ref=ab12cd34"); await p.waitForSelector("#dial");
    await p.waitForFunction(() => !localStorage.getItem("lb-ref")).catch(() => {});
    const dev = await p.evaluate(() => localStorage.getItem("lb-device"));
    ok(srv.claims.length === 1 && srv.claims[0].p_code === "AB12CD34" && srv.claims[0].p_device === dev && !/ref=/.test(p.url()), `arriving by a friend's link and signed in claims the code once, with this device (${JSON.stringify(srv.claims)})`);
    await openPro(p);
    await p.waitForSelector('#pro .rfcard[data-state="ready"]');
    ok((await p.$eval("#rfLink", e => e.value)).endsWith("/?ref=QX7K2M9P"), "the referral card shows your link");
    const stats = await p.$$eval("#pro .rfstats div", ds => Object.fromEntries(ds.map(d => [d.dataset.k, d.querySelector("dd").textContent.trim()])));
    ok(stats.joined === "2" && /^1\s+of 3$/.test(stats.months) && stats.until === "–", `it shows friends joined, months earned of 3, and when free Pro ends (${JSON.stringify(stats)})`);
    ok(!(await p.$("#pro .pwsignin")), "signed in: no sign-in line");
    await p.waitForFunction(() => document.querySelector("#pwGo") && !document.querySelector("#pwGo").disabled);
    ok(/Continue · \$39\.99/.test(await text(p, "#pwGo")), "signed in with buying open: Continue · $39.99 / year");
    await p.click('#pro [data-plan="monthly"]');
    ok(/\$4\.99/.test(await text(p, "#pwGo")) && /renewing each month/.test(await text(p, "#pro .pwfine")), "picking monthly changes the button and the renewal line");
    await p.click("#pwGo");
    await p.waitForURL(/checkout\.stripe\.test/);
    ok(srv.posts[0]?.action === "checkout" && srv.posts[0].plan === "monthly" && srv.posts[0].auth === `Bearer tok-${UID}`, "Continue asks the server for a checkout session (signed in) and goes to Stripe");
    await ctx.close();
  }
  {
    srv.checkout = false;
    const { ctx, p } = await signedIn({ clock: AFTER, phone: true, dark: true });
    await p.goto(SYNC + "/"); await p.waitForSelector("#dial");
    await openPro(p);
    await p.waitForFunction(() => /isn't open yet/.test(document.querySelector("#pwGo")?.textContent || ""));
    ok(await p.$eval("#pwGo", e => e.disabled), "with no Stripe key on the server, the button says buying isn't open yet, and is off");
    await p.waitForSelector('#pro .rfcard[data-state="ready"]');
    await (await p.$("#pro .rfcard")).scrollIntoViewIfNeeded();
    await p.screenshot({ path: path.join(SHOTS, "billing-after-signedin-phone-dark.png") });
    await ctx.close();
    srv.checkout = true;
  }
  {
    // a referral month is running; then the test clock passes its end (grant expiry)
    srv.my_pro = { ...srv.my_pro, months: 3, grants: [{ source: "referral", reason: "referred", starts_at: iso(T0 - 10 * 864e5), ends_at: iso(T0 + 21 * 864e5), status: "active", plan: null, cancels: false }] };
    const { ctx, p } = await signedIn({ clock: ymd(T0) });
    await p.goto(SYNC + "/"); await p.waitForSelector("#dial");
    ok(await p.waitForFunction(() => document.querySelector("#proBtn").hidden).then(() => true, () => false), "a referral month from the server turns Pro on");
    await p.click("#rvBtn"); await p.click('.rvtile[data-rv="games"]');
    await p.waitForSelector("#pro .pgcards");
    ok(/Refer a friend/.test(await text(p, "#proYours")), "the games tab links to Your Pro and referring");
    await p.click("#proYours");
    await p.waitForSelector('#pro .pyours .rfcard[data-state="ready"]');
    ok(await p.$eval("#pro .pyours", e => e.dataset.source) === "referral" && /Free Pro from referrals until \w+ \d+, \d{4}/.test(await text(p, "#pro .pystat")), "Your Pro says free Pro from referrals and until when");
    ok(await p.isVisible("#pro .rfdone") && /until/i.test(await text(p, '#pro .rfstats [data-k="until"]')) && /\d{4}/.test(await text(p, '#pro .rfstats [data-k="until"] dd')), "at the cap, the card says all free months are earned, and shows when free Pro ends");
    await p.screenshot({ path: path.join(SHOTS, "billing-yours-referral-desktop-light.png") });
    await p.evaluate(c => localStorage.setItem("lb-clock", c), ymd(T0 + 23 * 864e5));
    await p.reload(); await p.waitForSelector("#dial");
    ok(await p.waitForFunction(() => !document.querySelector("#proBtn").hidden).then(() => true, () => false), "once the month has run out, Pro is off again");
    await ctx.close();
  }
  {
    // paid Pro whose renewal failed: Your Pro asks for a new card and opens the billing portal
    srv.my_pro = { ...srv.my_pro, grants: [{ source: "stripe", reason: null, starts_at: iso(T0 - 5 * 864e5), ends_at: iso(T0 + 20 * 864e5), status: "past_due", plan: "monthly", cancels: false }] };
    srv.posts = [];
    const { ctx, p } = await signedIn({ clock: ymd(T0), dark: true });
    await p.goto(SYNC + "/"); await p.waitForSelector("#dial");
    await p.waitForFunction(() => document.querySelector("#proBtn").hidden);
    await p.click("#rvBtn"); await p.click('.rvtile[data-rv="games"]');
    await p.waitForSelector("#pro .pgcards");
    ok((await text(p, "#proYours")).trim() === "Manage your Pro", "paid Pro: the games tab offers Manage your Pro");
    await p.click("#proYours");
    await p.waitForSelector("#pro .pyours");
    ok(await p.$eval("#pro .pystat", e => e.dataset.status) === "past_due" && /didn't go through/.test(await text(p, "#pro .pystat")) && (await text(p, "#pyManage")).trim() === "Update your card", "a failed renewal asks for a new card");
    await p.screenshot({ path: path.join(SHOTS, "billing-yours-pastdue-desktop-dark.png") });
    await p.click("#pyManage");
    await p.waitForURL(/billing\.stripe\.test/);
    ok(srv.posts[0]?.action === "portal", "Update your card opens Stripe's billing portal");
    await ctx.close();
  }
}

(async () => {
  await serverChecks();
  const b = await chromium.launch();
  try { await appChecks(b); } catch (e) { errs.push("crashed: " + (e && e.stack || e)); console.log("FAIL crashed:", e); }
  await b.close();
  console.log(errs.length ? `\n${errs.length} BILLING CHECK(S) FAILED:\n${errs.join("\n")}` : "\nALL BILLING CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})();
