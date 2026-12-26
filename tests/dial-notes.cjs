/* What surrounds the home dial, with the clock held still: the three newest notes are out as cards however old they are,
   folders hold only the rest, and everything around the ring is evenly set, on the screen and readable. Uses the full
   sample notes with only their dates, number or folders changed. Part of `npm test`. */
const { chromium, webkit } = require("playwright");
const { DAY, NOW, BASE, open, sample, put, home, aged, away, look, covered } = require("./helpers/dial.cjs");
const { FakeSupabase } = require("./fake-supabase.cjs");
const SYNC = process.env.SYNC_URL || "http://localhost:4174/";
const errs = [];
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) errs.push(m); };
const SIZES = { desktop: [1440, 900], iPad: [820, 1180], "iPad on its side": [1180, 820], phone: [390, 844], "small phone": [375, 667] };
const apart = (a, b) => Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b);
/** The rule itself: which notes are cards, and that the folders hold every other note once. Null when it holds. */
function wrong(rows, dial) {
  const mine = new Set(rows.courses.filter(c => c.folder && !c.deleted).map(c => c.id));
  const live = rows.notes.filter(n => !n.deleted).sort((a, b) => b.openedAt - a.openedAt), ids = live.map(n => n.id);
  const cards = dial.filter(i => i.kind === "card").flatMap(i => i.notes), time = dial.filter(i => i.kind === "time");
  const cut = live[Math.min(3, live.length) - 1]?.openedAt; // notes opened at the same moment may come in either order
  if (cards.length !== Math.min(3, ids.length)) return `${cards.length} cards out for ${ids.length} notes`;
  if (new Set(cards).size !== cards.length || cards.some(c => rows.notes.find(n => n.id === c).openedAt < cut)) return `the cards aren't the newest notes: ${cards}`;
  if (time.some(t => !t.count || !t.notes.length)) return "an empty time folder";
  if (time.some(t => t.notes.some(n => cards.includes(n)))) return "a card is also in a time folder";
  const rest = live.filter(n => !cards.includes(n.id) && !mine.has(n.courseId)).length, held = time.reduce((t, f) => t + f.count, 0);
  if (rest !== held) return `the time folders say ${held}, and ${rest} notes are left for them`;
  for (const c of mine) { const name = rows.courses.find(x => x.id === c).name.toLowerCase(), f = dial.find(i => i.kind === "mine" && i.label.toLowerCase() === name), n = live.filter(x => x.courseId === c).length; if (!f && dial.some(i => i.kind === "others" && i.inside.some(x => x.toLowerCase() === name))) continue; if (!f || f.count !== n) return `your folder ${c} says ${f?.count}, not ${n}`; }
  const more = dial.find(i => i.kind === "others"); if (more && (more.inside.length !== more.count || more.count < 2)) return `the folder of folders says ${more.label} for ${more.inside.length}`;
  return null;
}
/** How it sits: nothing on top of anything else, nothing off the sides, no name cut. Null when it's tidy. */
function untidy(dial, w) {
  const out = dial.filter(i => i.kind !== "new"); // New folder tucks in behind the last one on purpose
  for (const i of out) { if (i.box.l < 0 || i.box.r > w) return `${i.label} runs off the side`; if (i.name === "cut" || (i.name && i.kind !== "mine")) return `the name ${i.label} is cut`; }
  for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) if (apart(out[a].box, out[b].box) < -5) return `${out[a].label} is on top of ${out[b].label} (${apart(out[a].box, out[b].box).toFixed(0)}px)`;
  return null;
}
const folder = (ids, at = 1) => r => { r.courses = r.courses.map(c => ids.includes(c.id) ? { ...c, folder: { bg: "plain", icon: "★", at } } : c); };
const SIX = ["demo-bio", "demo-econ", "demo-cs", "demo-chem", "demo-math", "demo-psych"];
const own = (ids, rows, names = {}) => { const r = { ...rows }; folder(ids)(r); r.courses = r.courses.map(c => names[c.id] ? { ...c, name: names[c.id] } : c); return r; };
const many = n => [...Array(n)].map((_, i) => 20 + i * 4);

(async () => {
  const b = await chromium.launch(), base = await sample(b);
  ok(base.notes.length === 18, `the full sample is what's on the dial (${base.notes.length} notes)`);
  const FIVE = [0.1, 0.2, 0.3, 0.4, 0.5, 3, 4, 12, 13, 40, 41], CASES = {
    "just opened": base, "back after a day and a half": away(base, 1.5), "back after a week": away(base, 8), "back after a month": away(base, 30), "back after a year": away(base, 400),
    "everything the same age": aged(base, Array(17).fill(30)), "no notes": aged(base, []), "1 old note": aged(base, [30]), "2 old notes": aged(base, [30, 31]), "3 old notes": aged(base, [30, 31, 32]), "4 old notes": aged(base, [30, 31, 32, 33]),
    "120 old notes": aged(base, many(120)), "600 notes": aged(base, [...Array(600)].map((_, i) => i * 1.5)), "one note today, the rest a year old": aged(base, [0.1, 370, 371, 372, 373, 374]),
    "4 notes, all today": aged(base, [0.1, 0.2, 0.3, 0.4]), "two folders of your own, away a month": away(base, 30), "every note in folders of your own": aged(base, [30, 31]), "a folder of your own and no notes": aged(base, []),
    // the notes behind "Mon… ago": seven old ones and a starter note opened just now
    "a new starter note over months of notes": aged(base, [40, 41, 42, 43, 70, 71, 200], r => { r.notes.push({ ...base.notes.find(n => !n.id.startsWith("demo-")), openedAt: NOW }); }),
    // every name a time folder can have, with all five out
    "five time folders, to months ago": aged(base, [...FIVE, 70, 71, 200]), "five time folders, to a year ago": aged(base, [...FIVE, 400, 420, 500]), "five time folders, to years ago": aged(base, [...FIVE, 800, 900]), "five time folders, to the past": aged(base, [...FIVE, 70, 400, 900]),
    "a year ago alone": aged(base, [40, 41, 42, 43, 400, 420]), "years ago alone": aged(base, [40, 41, 42, 43, 800, 900]),
    "two folders of your own and five of time": own(["demo-bio", "demo-econ"], base),
    "six folders of your own, away a month": own(SIX, away(base, 30)), "six of your own over 120 old notes": own(SIX, aged(base, many(120))), "six of your own and all of time": own(SIX, aged(base, [...Array(120)].map((_, i) => 0.1 + i * 1.7))),
    "long names": own(SIX, away(base, 30), { "demo-bio": "Introduction to Molecular Biology", "demo-econ": "Macroeconomics", "demo-cs": "Antidisestablishmentarianism", "demo-chem": "Organic Chemistry II" })
  };
  folder(["demo-bio", "demo-econ"])(CASES["two folders of your own, away a month"] = { ...CASES["two folders of your own, away a month"] });
  folder(["demo-bio", "demo-psych"])(CASES["every note in folders of your own"]);
  folder(["demo-bio"])(CASES["a folder of your own and no notes"]);
  const jobs = Object.entries(CASES).flatMap(([name, rows]) => Object.entries(SIZES).map(([size, wh]) => ({ name, rows, size, wh })));
  // the phones again in Safari's engine. CI installs Chromium only; WebKit runs wherever it's installed (npx playwright install webkit)
  const safari = require("fs").existsSync(webkit.executablePath()) ? await webkit.launch() : void console.log("(WebKit isn't installed here: Chromium only)");
  if (safari) jobs.push(...jobs.filter(j => /phone/.test(j.size)).map(j => ({ ...j, engine: safari })));
  const seen = {};
  const work = async () => { for (let j; (j = jobs.shift());) {
    const p = await open(j.engine || b, { size: j.wh, touch: j.size !== "desktop" });
    p.on("pageerror", e => errs.push(`pageerror: ${e.message}`));
    await home(p, j.rows);
    const dial = await look(p), at = `${j.name}, ${j.size}${j.engine ? " in Safari" : ""}`, w = wrong(j.rows, dial);
    seen[at] = dial;
    ok(!w, `${at}: the newest notes are out and only the rest is in folders${w ? " (" + w + ")" : ""}`);
    const u = untidy(dial, j.wh[0]); ok(!u, `${at}: it all sits clear${u ? " (" + u + ")" : ""}`);
    const over = await covered(p); ok(!over.length, `${at}: every title and name is in the clear, and so are the cards, the latest marker and its label${over.length ? " (" + over.join("; ") + ")" : ""}`);
    await p.context().close();
  } };
  await Promise.all([1, 2, 3, 4, 5].map(work));
  await safari?.close();
  { const names = new Set(Object.values(seen).flat().filter(i => i.kind === "time").map(i => i.label.replace(/\d+/, "N"))), want = ["+N more", "This week", "This month", "Last month", "Months ago", "A year ago", "Years ago", "In the past", "Earlier"]; ok(want.every(n => names.has(n)) && names.size === want.length, `every name a time folder can have was on the dial (${[...names]})`); }
  const time = k => seen[k + ", desktop"].filter(i => i.kind === "time");
  ok(!time("3 old notes").length && time("4 old notes").length === 1 && time("4 old notes")[0].count === 1, "with three notes there is no time folder, and the fourth starts one");
  ok(seen["a folder of your own and no notes, desktop"][0].kind === "mine" && seen["a folder of your own and no notes, desktop"][0].open, "with a folder of your own and no notes, that folder is in front");
  { const [a, c, d] = seen["3 old notes, desktop"], g1 = apart(a.box, c.box), g2 = apart(c.box, d.box); ok(Math.abs(g1 - g2) < 22, `three cards stand evenly apart (${g1.toFixed(0)}px, ${g2.toFixed(0)}px)`); }

  const cards = d => d.filter(i => i.kind === "card").flatMap(i => i.notes);
  const back = async p => { await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#dial"); await p.waitForTimeout(500); };
  await Promise.all([
    (async () => { // deleting, then a fresh start with nothing but the starter note
      const rows = away(base, 30), p = await open(b); await home(p, rows);
      const was = await look(p), order = rows.notes.sort((x, y) => y.openedAt - x.openedAt).map(n => n.id);
      await p.evaluate(id => { location.hash = "note-" + id; }, order[1]); await p.waitForSelector("#delNote", { state: "attached" });
      await p.evaluate(() => { document.querySelector("#delNote").click(); document.querySelector("#delNote").click(); }); await p.waitForSelector("#dial"); await p.waitForTimeout(500);
      const now = await look(p);
      ok(cards(was).join() === order.slice(0, 3).join() && cards(now).join() === [order[0], order[2], order[3]].join(), "deleting a card's note brings the next one out of its folder");
      ok(!wrong({ ...rows, notes: rows.notes.filter(n => n.id !== order[1]) }, now), "and that folder counts one less");
      await p.context().close();
    })(),
    (async () => { // moving a note into a folder of your own, from the note's own menu
      const rows = away(base, 30); folder(["demo-chem"])(rows); const p = await open(b); await home(p, rows);
      const id = "demo-n-hash"; await p.evaluate(i => { location.hash = "note-" + i; }, id); await p.waitForSelector("#courseSel", { state: "attached" });
      await p.selectOption("#courseSel", "demo-chem", { force: true }); await p.waitForTimeout(300); await back(p);
      const d = await look(p), bad = wrong({ ...rows, notes: rows.notes.map(n => n.id === id ? { ...n, courseId: "demo-chem", openedAt: NOW } : n) }, d);
      ok(!bad && cards(d)[0] === id, `a note moved to a folder of yours is counted there and out as the newest card, not in a time folder${bad ? " (" + bad + ")" : ""}`);
      await p.context().close();
    })(),
    (async () => { // importing a file, after a month away
      const p = await open(b); await home(p, away(base, 30));
      await p.setInputFiles("#fileIn", { name: "Mitosis.txt", mimeType: "text/plain", buffer: Buffer.from("Cells divide by mitosis.") }); await p.waitForSelector("#editor .ProseMirror"); await back(p);
      const d = await look(p); ok(cards(d).length === 3 && d[0].label.startsWith("Cells divide") && d.filter(i => i.kind === "time").reduce((t, f) => t + f.count, 0) === 16, `an imported file is the first card and the third card goes into its folder (${d.map(i => i.label + " " + i.count).join(", ")})`);
      await p.context().close();
    })(),
    (async () => { // restoring a backup onto a device with only the starter note
      const p = await open(b); await p.goto(BASE); await p.waitForSelector("#dial");
      const rows = away(base, 30); rows.notes = rows.notes.filter(n => n.id.startsWith("demo-"));
      await p.click("#settingsBtn"); await p.waitForSelector("#sImport", { state: "attached" });
      await p.setInputFiles("#sImport", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ app: "liveboard", version: 2, exportedAt: new Date(NOW).toISOString(), notes: rows.notes, markers: [], courses: rows.courses, meta: { studyDays: [], points: 0 } })) });
      await p.click("#rGo"); await p.waitForFunction(() => document.querySelectorAll("#folders .loose").length === 3);
      const d = await look(p); ok(d.filter(i => i.kind === "time").reduce((t, f) => t + f.count, 0) === 15, "a restored backup fills the dial: three cards, the rest in folders");
      await p.context().close();
    })(),
    (async () => { // a new day while it's open, then opening and closing a folder's wall of notes
      const rows = aged(base, [0.1, 0.2, 0.3, 0.4, 0.5]), p = await open(b); await home(p, rows);
      ok((await look(p)).some(i => /\+2 more/.test(i.label)), "today's fourth and fifth notes wait in the folder for today");
      await p.clock.setFixedTime(NOW + 2 * DAY); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await p.waitForTimeout(500);
      const d = await look(p); ok(cards(d).join() === cards(await look(p)).join() && cards(d).length === 3 && d.some(i => i.label === "This week" && i.count === 2) && !d.some(i => /more/.test(i.label)), "left open for two days, the three cards stay and the folder is This week");
      await p.context().close();
      const q = await open(b); await home(q, aged(base, many(120)));
      const c0 = cards(await look(q)); for (let i = 0; i < 3; i++) { await q.press("#dial", "ArrowRight"); await q.waitForTimeout(150); }
      await q.waitForSelector("#hubAll"); await q.click("#hubAll"); await q.waitForSelector("#shelf .snote");
      const inside = await q.$$eval("#shelf .snote", e => e.map(x => x.dataset.n)); ok(inside.length === 8 && !inside.some(n => c0.includes(n)), "See all lists the folder's notes and none of the cards");
      await q.keyboard.press("Escape"); await q.waitForFunction(() => !document.querySelector("#shelf")); ok(cards(await look(q)).join() === c0.join(), "closing it leaves the cards where they were");
      // turned to a folder, a new size and a redraw keep it in front
      await q.setViewportSize({ width: 820, height: 1180 }); await q.waitForTimeout(500);
      const f = (await look(q)).find(i => i.open); ok(f?.kind === "time" && Math.min(f.deg, 360 - f.deg) < 3, `turning the iPad keeps the folder in front (${f?.label} at ${f?.deg}°)`);
      await q.context().close();
    })(),
    (async () => { // a phone with more folders of your own than its ring holds: one tap, or Enter, shows them all
      const rows = own(SIX, away(base, 30)), p = await open(b, { size: SIZES.phone, touch: true }); await home(p, rows);
      const more = (await look(p)).find(i => i.kind === "others"); ok(more?.count >= 2, `on a phone the older of six folders wait behind one (${more?.label}: ${more?.inside})`);
      const all = () => p.evaluate(() => document.querySelector("#folderSheet")?.textContent.toLowerCase() || "");
      const names = rows.courses.filter(c => SIX.includes(c.id)).map(c => c.name.toLowerCase());
      await p.tap("#folders .others .ffront b", { force: true }); await p.waitForSelector("#folderSheet"); let t = await all(); ok(names.every(n => t.includes(n)), "one tap on it opens every folder you made");
      await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("#folderSheet"));
      for (let i = 0; i < 12 && !(await look(p)).find(i => i.kind === "others").open; i++) { await p.press("#dial", "ArrowLeft"); await p.waitForTimeout(120); }
      await p.waitForSelector("#hubOthers"); await p.press("#dial", "Enter"); await p.waitForSelector("#folderSheet"); t = await all(); ok(names.every(n => t.includes(n)), "and so does Enter with it in front");
      await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("#folderSheet"));
      // a bigger screen has room for all six, and keeps the one that was in front there
      await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(500);
      const d = await look(p); ok(d.filter(i => i.kind === "mine").length === 6 && !d.some(i => i.kind === "others") && !wrong(rows, d), "with room, all six are out by name");
      await p.context().close();
    })(),
    (async () => { // "Earlier" is a folder like any other: its See all lists every note in it
      const p = await open(b, { size: SIZES.phone, touch: true }); await home(p, base);
      const f = (await look(p)).find(i => i.label === "Earlier");
      for (let i = 0; i < 12 && !(await look(p)).find(i => i.label === "Earlier").open; i++) { await p.press("#dial", "ArrowRight"); await p.waitForTimeout(120); }
      await p.click("#hubAll"); await p.waitForSelector("#shelf .snote"); const n = await p.$$eval("#shelf .snote", e => e.length); ok(n === f.count, `See all on Earlier lists all ${f.count} of its notes (${n})`);
      await p.context().close();
    })(),
    (async () => { // the calm first home, and one left alone for a month
      const p = await open(b); await p.goto(BASE); await p.waitForSelector("#showAll"); await p.clock.setFixedTime(NOW + 30 * DAY); await p.reload(); await p.waitForSelector("#showAll"); await p.waitForTimeout(400);
      const d = await look(p); ok(d.length === 1 && d[0].kind === "card" && d[0].open, "the calm first home still has its one note out a month later");
      await p.context().close();
    })(),
    (async () => { // signing in on a new device: an account's old notes arrive by sync
      const fake = new FakeSupabase(), U = "11111111-1111-4111-8111-111111111111", p = await open(b); await fake.attach(p);
      const other = await open(b); await fake.attach(other);
      const enter = async q => { await q.goto(SYNC); await q.waitForSelector("#dial"); await q.evaluate(([k, v]) => localStorage.setItem(k, v), ["sb-sb-auth-token", JSON.stringify(FakeSupabase.session(U))]); await q.reload(); await q.waitForSelector("#dial"); };
      await enter(other); await other.waitForTimeout(800);
      const rows = away(base, 30);
      await other.click("#settingsBtn"); await other.waitForSelector("#sImport", { state: "attached" });
      await other.setInputFiles("#sImport", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ app: "liveboard", version: 2, exportedAt: new Date(NOW).toISOString(), notes: rows.notes.filter(n => n.id.startsWith("demo-")), markers: [], courses: rows.courses, meta: { studyDays: [], points: 0 } })) });
      await other.click("#rGo"); for (let i = 0; i < 60 && fake.all("notes", U).filter(r => /^demo-/.test(r.id)).length < 17; i++) await other.waitForTimeout(200);
      await enter(p); await p.waitForFunction(() => document.querySelectorAll("#folders .loose").length === 3 && document.querySelector("#folders .folder:not(.loose):not(.addf)"));
      await p.waitForTimeout(700); const d = await look(p), n = fake.all("notes", U).filter(r => !r.deleted).length;
      ok(cards(d).length === 3 && d.filter(i => i.kind === "time").reduce((t, f) => t + f.count, 0) === n - 3, `notes that arrive by signing in are sorted the same way (${n} notes)`);
      await p.context().close(); await other.context().close();
    })()
  ].map(x => x.catch(e => ok(false, "stopped: " + e.message.split("\n").slice(0, 3).join(" ")))));
  await b.close();
  console.log(errs.length ? `\n${errs.length} FAILED\n` + errs.join("\n") : "\nALL DIAL CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
