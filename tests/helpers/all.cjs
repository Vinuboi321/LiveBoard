/* Playwright, with "Show everything" already pressed. Someone with no notes of their own gets a calm home (src/home/fresh.ts,
   checked in tests/start.cjs); suites about Calendar, Crew, Review and the rest start from an empty app and need them all. */
const pw = require("playwright");
const wrap = type => new Proxy(type, { get: (t, k) => k !== "launch" ? (typeof t[k] === "function" ? t[k].bind(t) : t[k]) : async o => {
  const b = await t.launch(o), raw = b.newContext.bind(b);
  b.newContext = async c => { const ctx = await raw(c); await ctx.addInitScript(() => { try { sessionStorage.setItem("lb-all", "1"); } catch {} }); return ctx; };
  return b;
} });
module.exports = { ...pw, chromium: wrap(pw.chromium), webkit: wrap(pw.webkit) };
