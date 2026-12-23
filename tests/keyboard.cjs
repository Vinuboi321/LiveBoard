/* Keyboard only: the main screens can be reached and used with Tab, Enter and Esc, and wherever focus lands it can be
   seen (a ring on the control or on the part of it that's drawn). So can text that scrolls in its own box. Part of `npm test`. */
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const errs = [];
const ok = (c, msg) => { console.log((c ? "ok   " : "FAIL ") + msg); if (!c) errs.push(msg); };

/** Where focus is, and whether a focus indicator shows on it or on a drawn child. */
const focusInfo = p => p.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const shows = el => { const cs = getComputedStyle(el); return (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== "none" && !/^rgba?\(0, 0, 0, 0\)/.test(cs.boxShadow)); };
  const ring = shows(e) || [...e.querySelectorAll("*")].some(shows);
  return { label: (e.getAttribute("aria-label") || e.textContent || e.id || e.tagName).trim().replace(/\s+/g, " ").slice(0, 60), ring };
});

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
  await ctx.addInitScript(d => { try { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); localStorage.setItem("lb-recall-auto", d); } catch {} }, day);
  const p = await ctx.newPage();
  await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(3300);

  // Tab through the home screen once
  const stops = [], unseen = [];
  for (let i = 0; i < 40; i++) {
    await p.keyboard.press("Tab");
    const f = await focusInfo(p);
    if (!f) break;
    if (stops.includes(f.label)) break;
    stops.push(f.label);
    if (!f.ring) unseen.push(f.label);
  }
  const has = re => stops.some(s => re.test(s));
  ok([/Search/, /Themes/, /Settings/, /Import lecture/, /Blank page/, /Spin toward/, /Your notes/].every(has), `Tab reaches search, themes, settings, the dial, Import, Blank page and spinning (${stops.length} stops)`);
  ok(unseen.length === 0, `focus is visible at every stop on home${unseen.length ? ": missing on " + unseen.join(", ") : ""}`);

  // the dial spins with the arrow keys once it has focus
  await p.focus("#dial");
  const before = await p.evaluate(() => document.querySelector("#dial")?.getAttribute("aria-activedescendant") || document.querySelector(".hubtitle, .hub h2")?.textContent || "");
  await p.keyboard.press("ArrowRight"); await p.waitForTimeout(500);
  ok(await p.evaluate(() => document.activeElement?.id === "dial"), "the dial keeps focus while spun with the arrow keys");

  // a new note from the keyboard: Enter on Blank page, pick a paper with Enter, type
  await p.focus(".hbtn[data-act='blank']"); await p.keyboard.press("Enter");
  await p.waitForSelector("[data-newpaper]");
  const pf = await focusInfo(p);
  ok(!!pf, `the paper picker takes focus when it opens (${pf?.label})`);
  await p.keyboard.press("Enter");
  await p.waitForSelector(".ProseMirror");
  await p.waitForTimeout(500);
  await p.keyboard.type("Typed without a mouse");
  ok(/Typed without a mouse/.test(await p.inputValue("#ptitle")), "the new note puts you in its title, ready to type");
  await p.keyboard.press("Enter"); await p.waitForFunction(() => !!document.activeElement?.closest(".ProseMirror")); await p.keyboard.type("and the page.");
  ok(/and the page/.test(await p.textContent(".ProseMirror")), "Enter from the title goes on to the page");

  // the Marker menu opens and closes from the keyboard
  await p.focus("#markTools"); await p.keyboard.press("Enter");
  await p.waitForSelector("#markMenu:not([hidden])");
  ok(await p.evaluate(() => !!document.activeElement?.closest("#markMenu")), "Enter on the Marker control opens its menu with focus inside it");
  await p.keyboard.press("Escape");
  ok(await p.isHidden("#markMenu") && await p.evaluate(() => document.activeElement?.id === "markTools"), "Esc closes it and puts focus back on the Marker control");

  // Settings: opens, holds focus, closes with Esc
  await p.goto(BASE); await p.waitForSelector("#dial"); await p.waitForTimeout(3300);
  await p.focus("#settingsBtn"); await p.keyboard.press("Enter");
  await p.waitForTimeout(600);
  const inSettings = async () => p.evaluate(() => !!document.activeElement?.closest("[role=dialog], .sheet, .settings, #settings"));
  ok(await inSettings(), "Settings opens with focus inside it");
  for (let i = 0; i < 25; i++) await p.keyboard.press("Tab");
  ok(await inSettings(), "Tab stays inside Settings while it's open");
  await p.keyboard.press("Escape"); await p.waitForTimeout(500);
  ok(!(await inSettings()) && await p.evaluate(() => document.activeElement?.id === "settingsBtn"), "Esc closes Settings and puts focus back on its button");

  // text that scrolls in its own box: Tab stops on it, the arrow keys scroll it, and it's no stop once everything fits
  const { open, SHEETS } = require("./helpers/sheets.cjs");
  const scrolls = async (name, box, [w, h], from) => {
    const { ctx, p } = await open(b, w, h, { touch: false, errs });
    await SHEETS[name][1](p); await p.waitForTimeout(400);
    ok(await p.$eval(box, e => e.scrollHeight > e.clientHeight + 1 && e.tabIndex === 0 && e.hasAttribute("tabindex")), `${name}: ${box} scrolls and is a Tab stop (${w}×${h})`);
    await p.focus(from);
    let on = false;
    for (let i = 0; i < 40 && !on; i++) { await p.keyboard.press("Tab"); on = await p.evaluate(box => document.activeElement === document.querySelector(box), box); }
    const f = on && await focusInfo(p);
    for (let i = 0; on && i < 3; i++) await p.keyboard.press("ArrowDown");
    await p.waitForTimeout(300);
    ok(f?.ring && await p.$eval(box, e => e.scrollTop > 0), `${name}: Tab reaches it, focus shows, and the down arrow scrolls it`);
    await p.setViewportSize({ width: 1280, height: 2400 }); await p.waitForTimeout(300);
    ok(await p.$eval(box, e => (e.scrollHeight > e.clientHeight + 1) === e.hasAttribute("tabindex")), `${name}: in a tall window it's a stop only if there's still more to scroll`);
    await ctx.close();
  };
  await scrolls("Marker card", ".wsanchor blockquote", [390, 844], "#mClose");
  await scrolls("Crew", ".frfeed", [1280, 420], ".frclose");

  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED` : "\nkeyboard: all good");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
