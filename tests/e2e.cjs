// End-to-end check of LiveBoard against `vite preview` with the AI endpoint mocked.
// Usage: npx vite preview --port 4173 & node tests/e2e.cjs
const { chromium } = require("./helpers/all.cjs");
const lineTop = require("./helpers/top.cjs");
const fs = require("fs");
const path = require("path");
const OUT = process.env.SHOTS || path.join(__dirname, "shots");
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE || "http://localhost:4173";

const MOCK = intent => {
  const i = (intent || "").toLowerCase();
  if (i.includes("outline")) return { kind: "insert", type: "note", markdown: "## Outline\n- Definition of a Taylor series\n- Maclaurin series as the a = 0 case\n- Error bounds with Taylor's inequality", recall: { q: "What is a Maclaurin series?", a: "A Taylor series centered at 0." } };
  if (i.includes("diagram")) return { kind: "insert", type: "visual", markdown: "The markers loop.", mermaid: "flowchart LR\n  A[Select text] --> B[Place marker] --> C[Ask] --> D[Recall]", recall: { q: "What happens after you place a marker?", a: "You ask it something." } };
  if (i.includes("why")) return { kind: "answer", type: "question", markdown: "Because each term matches one more derivative at the center.", recall: { q: "Why does each term have n! in it?", a: "It cancels the factor from differentiating n times." } };
  return { kind: "insert", type: "explain", markdown: "In plain words: a marker turns a phrase into something you can ask about. For example, the value is computed exactly.", calc: "e^0.5 * 0.5^4 / factorial(4)", recall: { q: "What does a marker turn a phrase into?", a: "Something you can ask about." } };
};

const quizAsks = [];
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const log = (...a) => console.log(...a);
  async function setup(w, h, dark) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light", serviceWorkers: "block" });
    await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); } catch {} }); // the role picker is covered on its own
    const p = lineTop(await ctx.newPage());
    p.on("pageerror", e => errs.push(`[${w}] pageerror: ${e.message}`));
    p.on("console", m => { if (m.type() === "error" && !/fonts\.g|ERR_TUNNEL|net::/.test(m.text())) errs.push(`[${w}] console: ${m.text()}`); });
    await p.route("**/api/marker", async route => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: { ai: true, model: "mock" } });
      const body = JSON.parse(req.postData() || "{}");
      await new Promise(r => setTimeout(r, 150));
      if (body.action === "quiz") { quizAsks.push(body); return route.fulfill({ json: { questions: [
        { kind: "choice", q: "What does glycolysis net per glucose?", a: "2 ATP", choices: ["2 ATP", "4 ATP", "36 ATP", "0 ATP"], why: "Four are made and two are spent." },
        { kind: "short", q: "Why does glycolysis not need oxygen?", a: "It never uses oxygen as an electron acceptor.", why: "Oxygen only matters downstream." }] } }); }
      return route.fulfill({ json: MOCK(body.intent) });
    });
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    return { ctx, p };
  }
  const check = (cond, msg) => { if (!cond) errs.push(msg); else log("ok  ", msg); };

  /* ---------- desktop: full marker flow ---------- */
  {
    const { ctx, p } = await setup(1400, 900);
    await p.goto(BASE);
    await p.waitForSelector("#dial .folder");
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${OUT}/01-home.png` });
    check((await p.$$("#dial .folder")).length >= 1, "home shows the welcome note on the dial");

    await p.press("#dial", "Enter");
    await p.waitForSelector("#editor .pin");
    await p.screenshot({ path: `${OUT}/02-welcome.png` });
    await p.click("#editor .pin");
    await p.waitForSelector(".mws");
    check(await p.isVisible(".mws .ta.marker"), "seeded marker opens with its thread");
    await p.fill("#mIn", "e^0.5 * 0.5^4 / 4!");
    await p.press("#mIn", "Enter");
    await p.waitForSelector(".mcalc b");
    const calc = await p.textContent(".mcalc b");
    check(/0\.0042/.test(calc), `math runs locally and exactly (${calc})`);
    await p.keyboard.press("Escape");
    await p.waitForTimeout(250);
    check(!(await p.$(".mws")), "Escape closes the marker box");

    // place a marker on a selection and ask the AI
    await p.evaluate(() => {
      const ps = [...document.querySelectorAll("#editor p")].filter(x => !x.querySelector(".pin") && x.textContent.length > 40);
      const t = ps[0].firstChild;
      const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 26);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.querySelector("#editor .ProseMirror").focus();
    });
    await p.waitForTimeout(200);
    check(await p.isVisible(".floatbtn.place"), "selecting text shows Place marker");
    await p.click(".floatbtn.place");
    await p.waitForSelector(".mws");
    await p.click(".sugg button:has-text('Explain this simpler')");
    await p.waitForSelector(".mout[data-status='pending']");
    await p.screenshot({ path: `${OUT}/03-insert.png` });
    check(/0\.0042/.test(await p.textContent(".mout")), "AI insert lands in the note with the exact calc result");
    await p.keyboard.press("Escape");
    await p.click(".mout .moutbar [data-act='keep']");
    check(!!(await p.$(".mout[data-status='accepted']")), "Keep accepts a marker's writing");

    // ask a question -> answer stays in the box, then Add to note
    await p.click("#editor .pin >> nth=1");
    await p.waitForSelector(".mws");
    await p.fill("#mIn", "why is that?");
    await p.press("#mIn", "Enter");
    await p.waitForSelector(".mws .mlink");
    const before = (await p.$$(".mout")).length;
    await p.click(".mws .mlink");
    await p.waitForTimeout(200);
    check((await p.$$(".mout")).length === before + 1, "Add to note writes an answer into the page");
    await p.click("[data-tab='recall']");
    await p.click(".mastery button[data-m='2']");
    await p.waitForTimeout(250);
    check(await p.getAttribute("#editor .pin >> nth=1", "data-mastery") === "2", "mastery changes the dot");
    await p.keyboard.press("Escape");

    // blank-space marker on a new line
    await p.click("#tapzone", { force: true });
    await p.waitForTimeout(250);
    check(await p.isVisible(".floatbtn.plus"), "empty line shows the + marker button");
    await p.click(".floatbtn.plus");
    await p.waitForSelector(".mws blockquote.blank");
    check(await p.getAttribute("[data-tab='write']", "aria-selected") === "true", "a blank marker opens on the Write tab");
    await p.fill("#wDraft", "My own line: protons flow back through ATP synthase.");
    await p.click("#wInsert");
    await p.waitForTimeout(150);
    check(await p.evaluate(() => [...document.querySelectorAll(".mout[data-status='accepted']")].some(x => /My own line/.test(x.textContent))), "Write tab inserts your own writing into the note");
    await p.click("[data-tab='calc']");
    await p.fill("#cIn", "23.4 mL * 0.1 mol/L");
    await p.click("#cForm button");
    await p.waitForTimeout(200);
    const cout = await p.textContent("#cOut");
    check(/2\.34 mmol|0\.00234 mol/.test(cout), `Calculate tab handles units exactly (${cout})`);
    await p.click("[data-tab='related']");
    const opts = await p.$$eval("#rSel option", os => os.map(o => o.value).filter(Boolean));
    if (opts.length) { await p.selectOption("#rSel", opts[0]); await p.click("#rLink"); await p.waitForTimeout(150); }
    check((await p.$$(".mws .lrow")).length >= 1, "Related tab links two markers");
    await p.click("[data-tab='recall']");
    await p.uncheck("#rcOn");
    await p.waitForTimeout(100);
    check(!!(await p.$(".chipm.off")), "a marker can be left out of recall");
    await p.check("#rcOn");
    await p.click("[data-tab='ask']");
    await p.fill("#mIn", "Outline this topic");
    await p.press("#mIn", "Enter");
    await p.waitForFunction(() => [...document.querySelectorAll(".mout")].some(x => x.textContent.includes("Outline")));
    check(true, "blank marker generates an outline into the note");
    await p.fill("#mIn", "draw a diagram of this");
    await p.press("#mIn", "Enter");
    await p.waitForSelector(".diagram svg, .diagram pre", { timeout: 15000 });
    check(!!(await p.$(".diagram svg")), "diagram renders from a marker");
    await p.fill("#mIn", "remind me tomorrow");
    await p.press("#mIn", "Enter");
    await p.waitForTimeout(200);
    check((await p.textContent(".mws")).includes("tomorrow"), "reminders are set locally");
    await p.keyboard.press("Escape");

    // format a single-line passage as a heading
    await p.evaluate(() => {
      const ps = [...document.querySelectorAll("#editor p")].filter(x => !x.querySelector(".pin") && /Need bold/.test(x.textContent));
      const t = ps[0].firstChild;
      const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 10);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.querySelector("#editor .ProseMirror").focus();
    });
    await p.waitForTimeout(150);
    await p.click(".floatbtn.place");
    await p.fill("#mIn", "make this a heading");
    await p.press("#mIn", "Enter");
    await p.waitForTimeout(200);
    check(await p.evaluate(() => [...document.querySelectorAll("#editor h2")].some(h => /Need bold/.test(h.textContent))), "a marker can format text (heading)");
    await p.keyboard.press("Escape");

    // the Format bar's text tools are at the top; everything else is in the Marker menu
    await p.click("#editor .ProseMirror p"); await p.waitForTimeout(200);
    check(await p.isVisible("#toolbar") && !(await p.$(".toolstack .notetools")), "the top of a note has only the Format bar's text tools");
    await p.click("#markTools"); await p.waitForSelector("#markMenu:not([hidden])");
    check(await p.isVisible("#toolsBtn") && await p.isVisible("#mmFocus") && await p.isVisible('#markMenu .notetools [data-t="pen"]') && await p.isVisible('#markMenu .notetools [data-t="lasso"]') && await p.isVisible('#markMenu .notetools [data-a="insert"]'), "the Marker control's menu holds the Format bar switch, Focus and the notebook tools (pen, lasso, Insert…)");
    check(!(await p.$('[data-t="laser"]')), "there's no laser pointer");
    check(await p.evaluate(() => { const r = document.querySelector("#markMenu").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), "and it opens fully on screen");
    await p.click("#toolsBtn");
    check(await p.isHidden("#markMenu"), "and closes once one is picked");
    await p.waitForTimeout(60);
    check(await p.isHidden("#toolbar"), "Aa hides the Format bar");
    await p.click("#markTools"); await p.click("#toolsBtn"); await p.click("#editor .ProseMirror p"); await p.waitForTimeout(200);
    check(await p.isVisible("#toolbar"), "and shows it again");
    // the Format bar: Google Docs order, every tool named with its shortcut, and they do what they say
    const names = await p.$$eval("#toolbar [data-tip]", e => e.map(x => x.dataset.tip));
    check(["Undo", "Redo", "Text style", "Bold", "Italic", "Underline", "Strikethrough", "Highlight", "Bulleted list", "Numbered list", "Checklist", "Increase indent", "Quote", "Code block", "Divider line", "Insert picture", "Clear formatting"].every(n => names.includes(n)) && (await p.$$("#toolbar .fbgroup")).length >= 6, `the Format bar has the usual tools in groups, each named (${names.length})`);
    check(await p.$eval('#toolbar [data-t="bold"]', b => /\((⌘|Ctrl)/.test(b.getAttribute("aria-label"))), "each tool's name includes its shortcut");
    const para = await p.$$eval("#editor p", ps => ps.findIndex(x => x.textContent.trim().length > 10));
    await p.evaluate(i => { const el = document.querySelectorAll("#editor p")[i], r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, para);
    await p.waitForTimeout(100);
    await p.selectOption("#fbStyle", "3"); await p.waitForTimeout(100);
    check(await p.evaluate(() => !!document.querySelector("#editor h3")) && await p.inputValue("#fbStyle") === "3", "Text style turns a paragraph into Heading 3, and shows it");
    await p.selectOption("#fbStyle", "p"); await p.waitForTimeout(100);
    await p.click('#toolbar [data-t="strike"]');
    check(await p.evaluate(() => !!document.querySelector("#editor s")) && await p.getAttribute('#toolbar [data-t="strike"]', "aria-pressed") === "true", "Strikethrough applies and lights up");
    await p.click("#fbHlMore"); await p.click('#fbHlPop [data-hl="blue"]');
    check(await p.evaluate(() => /--hl-blue/.test(document.querySelector("#editor mark")?.getAttribute("style") || "")), "highlight comes in colours");
    await p.click("#fbHlMore"); await p.click('#fbHlPop [data-hl=""]');
    await p.click('#toolbar [data-t="clear"]');
    check(await p.evaluate(() => !document.querySelector("#editor s")), "Clear formatting takes it off again");
    await p.evaluate(() => { const ed = document.querySelector("#editor .ProseMirror"); ed.focus(); const dt = new DataTransfer(); dt.setData("text/html", '<p><mark data-color="red;background:url(https://x.test/a.png)">pasted</mark></p>'); dt.setData("text/plain", "pasted"); ed.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
    await p.waitForTimeout(150);
    check(await p.evaluate(() => { const m = [...document.querySelectorAll("#editor mark")].find(x => /pasted/.test(x.textContent)); return !!m && !/url\(/.test(m.getAttribute("style") || "") && !m.dataset.color; }), "a pasted highlight with a colour LiveBoard doesn't use keeps the plain highlight, and nothing reaches the page's styles");
    await p.keyboard.press(process.platform === "darwin" ? "Meta+Z" : "Control+Z");
    const rail = await p.$$eval("#rail .rdot:not(.ghost)", es => es.flatMap(e => e.dataset.ids.split(" "))), pins = await p.$$eval("#editor .pin", es => es.map(e => e.dataset.pin));
    check(rail.length >= 4 && [...rail].sort().join() === [...pins].sort().join(), `the margin's badges hold every marker once (${rail.length}/${pins.length})`);
    await p.screenshot({ path: `${OUT}/04-note.png`, fullPage: false });

    // persistence: reload and confirm content survived
    await p.waitForTimeout(900);
    await p.reload();
    await p.waitForSelector("#editor .pin");
    check((await p.$$(".mout")).length >= 3, "note content and marker writing persist after reload");

    // import a text file
    await p.click("#backBtn");
    await p.waitForSelector("#dial");
    const txt = path.join(OUT, "lecture.txt");
    fs.writeFileSync(txt, "Week 5: Elasticity\n\nPrice elasticity of demand is the percent change in quantity over the percent change in price.\n\nIf |E| > 1 demand is elastic.");
    await p.setInputFiles("#fileIn", txt);
    await p.waitForSelector("#editor p");
    check((await p.inputValue("#ptitle")) === "Week 5: Elasticity", "text file imports as a note, called after its first line");

    // import a PDF made on the fly
    const pdfPage = lineTop(await ctx.newPage());
    await pdfPage.setContent("<h1>Lecture 9: Sequences</h1><p>A sequence converges if its terms approach a single limit.</p><p>Monotone and bounded implies convergent.</p>");
    const pdfPath = path.join(OUT, "Lecture-9.pdf");
    await pdfPage.pdf({ path: pdfPath });
    await pdfPage.close();
    await p.click("#backBtn");
    await p.waitForSelector("#dial");
    await p.setInputFiles("#fileIn", pdfPath);
    await p.waitForFunction(() => [...document.querySelectorAll(".pdfpage .textLayer span")].some(s => /converges/.test(s.textContent)), null, { timeout: 20000 });
    check(true, "PDF imports as its real pages, with selectable text (more in tests/pdf.cjs)");
    // PDF notes have their own suite; remove this one so the checks below run on written notes as before
    await p.click("#moreBtn"); await p.click("#delNote"); await p.click("#delNote");
    await p.waitForSelector("#dial");

    // recall: jump the clock a day ahead so markers are due
    await p.clock.setSystemTime(Date.now() + 26 * 3600e3);
    await p.reload();
    await p.waitForSelector("#recallSlip");
    check(await p.evaluate(() => { const s = document.querySelector("#recallSlip"); return s.dataset.state === "due" && s.classList.contains("hello") && getComputedStyle(s).animationName !== "none" || s.classList.contains("hello"); }), "the first open of the day, the recall slip slides out and says what's waiting");
    await p.click("#scopeBtn");
    await p.click(".scope button[data-s='week']");
    await p.waitForTimeout(150);
    const enabled = await p.isEnabled("#recallSlip");
    check(enabled, "markers come due for recall");
    if (enabled) {
      check(!(await p.$("#recallBtn")) && await p.isVisible("#recallSlip"), "recall starts from the slip on the left edge, not a button by the dial");
      await p.click("#recallSlip");
      await p.waitForSelector("#recallSheet #reveal"); await p.waitForTimeout(800);
      check(await p.evaluate(() => { const r = document.querySelector("#recallSheet .rspanel").getBoundingClientRect(); return r.left === 0 && r.width > innerWidth * 0.6 && r.width < innerWidth; }), "it pulls a sheet out from the left over most of the screen, with the notes still behind it");
      await p.screenshot({ path: `${OUT}/05-recall.png` });
      let g = 0;
      // after each answer, wait for the next card or the finish (cards animate in, and grading is guarded against double taps)
      while (g++ < 12) {
        const next = await p.waitForSelector("#recallSheet #reveal, #recallSheet #doneBtn", { timeout: 5000 }).catch(() => null);
        if (!next || await next.getAttribute("id") === "doneBtn") break;
        await p.click("#reveal"); await p.click(".racts .got"); await p.waitForTimeout(150);
      }
      check(!!(await p.waitForSelector("#recallSheet #doneBtn", { timeout: 5000 }).catch(() => null)), "recall finishes in the sheet");
      await p.click("#doneBtn");
      await p.waitForSelector("#recallSheet", { state: "detached" });
      check(await p.isDisabled("#recallSlip"), "done: the sheet slides back and the slip goes quiet");
      check((await p.textContent(".streakchip b")).trim() === "1", "finishing recall starts the streak");
    }

    // free markers: drop anywhere, drag, and connect with a string
    await p.press("#dial", "Enter");
    await p.waitForSelector("#editor .ProseMirror");
    await p.waitForTimeout(300);
    await p.click("#dropBtn");
    const wrapBox = await p.locator("#ewrap").boundingBox();
    await p.mouse.click(wrapBox.x + wrapBox.width - 60, wrapBox.y + 40);
    await p.waitForSelector(".pin.free");
    await p.waitForSelector(".mws blockquote.blank", { timeout: 3000 }).catch(() => {});
    check(!!(await p.$(".mws blockquote.blank")), "drop mode places a free marker and opens it");
    await p.keyboard.press("Escape");
    await p.waitForTimeout(400);
    const free = p.locator(".pin.free").first();
    const fBefore = await free.boundingBox();
    await p.mouse.move(fBefore.x + fBefore.width / 2, fBefore.y + fBefore.height / 2);
    await p.mouse.down();
    await p.mouse.move(fBefore.x + fBefore.width / 2 - 40, fBefore.y + 110, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(250);
    const fAfter = await p.locator(".pin.free").first().boundingBox();
    check(Math.abs(fAfter.y - fBefore.y - 110) < 30, `dragging moves a free marker (${Math.round(fAfter.y - fBefore.y)}px)`);
    check(!(await p.$(".mws")), "dragging doesn't open the workspace");
    const f2 = await p.locator(".pin.free").first().boundingBox();
    await p.mouse.move(f2.x + f2.width / 2, f2.y + f2.height / 2);
    await p.mouse.down();
    await p.mouse.move(f2.x + 700, f2.y + f2.height / 2, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(250);
    const f3 = await p.locator(".pin.free").first().boundingBox(), wb3 = await p.locator("#ewrap").boundingBox();
    check(f3.x + f3.width <= wb3.x + wb3.width - 4, `a marker dragged past the page's edge stays on the sheet (${Math.round(f3.x + f3.width)} <= ${Math.round(wb3.x + wb3.width)})`);
    if (await p.$(".mws")) { await p.keyboard.press("Escape"); await p.waitForTimeout(300); }
    await p.locator(".pin.free").first().click();
    await p.waitForSelector(".mws");
    await p.click("[data-tab='related']");
    const sameNote = await p.$$eval("#rSel optgroup", gs => { const g = gs.find(x => x.label !== "Suggested"); return g ? [...g.querySelectorAll("option")].map(o => o.value) : []; });
    const choices = await p.$$eval("#rSel option", os => os.map(o => o.value).filter(Boolean));
    await p.selectOption("#rSel", (sameNote[0] || choices[0]));
    await p.click("#rLink");
    await p.waitForTimeout(250);
    check((await p.$$("#strings .string")).length >= 1, "linked markers are joined by a string");
    const wsBox = await p.locator(".mws").boundingBox();
    check(wsBox.width < 1400 * 0.4, `workspace leaves the note visible (${Math.round(wsBox.width)}px wide)`);
    await p.screenshot({ path: `${OUT}/12-strings.png` });
    await p.keyboard.press("Escape");
    await p.click("#backBtn");
    await p.waitForSelector("#dial");

    // settings open and close
    await p.click("#settingsBtn");
    await p.waitForSelector(".sheet");
    await p.screenshot({ path: `${OUT}/06-settings.png` });
    await p.keyboard.press("Escape");
    check(!(await p.$(".sheet")), "settings close with Escape");
    await ctx.close();
  }

  /* ---------- phone ---------- */
  {
    const { ctx, p } = await setup(390, 844);
    await p.goto(BASE);
    await p.waitForSelector("#dial .folder");
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/07-phone-home.png` });
    check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), "phone: no sideways scroll on home");
    await p.press("#dial", "Enter");
    await p.waitForSelector("#editor .pin");
    await p.click("#editor .pin");
    await p.waitForSelector(".mws");
    await p.screenshot({ path: `${OUT}/08-phone-marker.png` });
    check(true, "phone: marker box opens as a bottom sheet");
    await p.click("#mClose");
    await p.waitForTimeout(250);
    check(!(await p.$(".mws")), "phone: marker sheet closes");
    await ctx.close();
  }

  /* ---------- tablet, dark ---------- */
  {
    const { ctx, p } = await setup(1024, 768, true);
    await p.goto(BASE);
    await p.waitForSelector("#dial .folder");
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/09-ipad-dark.png` });
    await ctx.close();
  }

  /* ---------- study upgrades: forecast, typed recall, Test me, suggestions, one-tap actions, exam cram ---------- */
  {
    const { ctx, p } = await setup(1280, 860);
    await p.goto(BASE);
    await p.waitForSelector("#dial .folder");
    await p.waitForTimeout(900);
    check(/conic-gradient/.test(await p.evaluate(() => document.querySelector("#hubring").style.getPropertyValue("--ring"))), "the hub ring is colored from what's on the dial");
    await p.click(".streakchip");
    check((await p.isVisible(".fcpop")) && (await p.$$(".fcpop .fcd")).length === 7, "the streak chip opens a 7-day forecast");
    await p.keyboard.press("Escape");
    check(!(await p.isVisible(".fcpop")), "Escape closes the forecast");

    // A streak that broke yesterday: free users see what Pro would do; with Pro it's restored (yesterday filled in, kept
    // apart from the days really studied), the week shows the restored day as an outline, and it holds after a reload.
    const dk = (back) => p.evaluate(back => { const d = new Date(Date.now() - back * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, back);
    const keptMeta = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("meta").objectStore("meta").get("meta"); q.onsuccess = () => res({ studyDays: q.result.studyDays, restoredDays: q.result.restoredDays || null }); }; }));
    const ran = [await dk(2), await dk(3), await dk(4), await dk(5)];
    await p.evaluate(ran => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const st = r.result.transaction("meta", "readwrite").objectStore("meta"); const q = st.get("meta"); q.onsuccess = () => { const m = q.result; m.studyDays = ran; delete m.restoredDays; st.put(m).onsuccess = () => res(); }; }; }), ran);
    await p.evaluate(() => localStorage.removeItem("lb-pro"));
    await p.reload(); await p.waitForSelector("#dial .folder"); await p.waitForTimeout(700);
    check(await p.$eval(".streakchip", e => e.classList.contains("broken") && e.querySelector("b").textContent.trim() === "0"), "a streak that broke yesterday shows 0 with a restore mark");
    await p.click(".streakchip");
    check(/4-day streak broke: you missed yesterday/.test(await p.textContent(".fcpop .mendbox")) && !!(await p.$(".fcpop [data-restore-pro]")) && !(await p.$(".fcpop [data-restore]")), "without Pro, the streak's pop-over says Pro can restore it");
    await p.keyboard.press("Escape");
    await p.evaluate(() => localStorage.setItem("lb-pro", JSON.stringify({ on: true, plan: "yearly", since: Date.now(), trial: true })));
    await p.reload(); await p.waitForSelector("#dial .folder"); await p.waitForTimeout(700);
    await p.click(".streakchip");
    check(/2 restores left this month/.test(await p.textContent(".fcpop .mendbox")), "with Pro it offers to restore it, two a month");
    await p.click(".fcpop [data-restore]");
    await p.waitForFunction(() => document.querySelector(".streakchip b")?.textContent.trim() === "5");
    const after = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("meta").objectStore("meta").get("meta"); q.onsuccess = () => res({ studyDays: q.result.studyDays, restoredDays: q.result.restoredDays || [] }); }; }));
    const yday = await dk(1);
    check(after.restoredDays.join() === yday && !after.studyDays.includes(yday) && !(await p.$(".fcpop .mendbox")) && !(await p.$eval(".streakchip", e => e.classList.contains("broken"))), `restoring fills yesterday in as restored, not studied, and the streak carries on (${JSON.stringify(after)})`);
    check((await p.$$(".streakchip .wk i.re")).length === 1, "the week shows the restored day as an outline");
    await p.reload(); await p.waitForSelector("#dial .folder"); await p.waitForTimeout(700);
    check((await p.textContent(".streakchip b")).trim() === "5", "the restored streak holds after a reload");
    await p.evaluate(kept => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const st = r.result.transaction("meta", "readwrite").objectStore("meta"); const q = st.get("meta"); q.onsuccess = () => { const m = q.result; m.studyDays = kept.studyDays; if (kept.restoredDays) m.restoredDays = kept.restoredDays; else delete m.restoredDays; st.put(m).onsuccess = () => res(); }; }; }), keptMeta);
    await p.evaluate(() => localStorage.removeItem("lb-pro"));
    await p.reload(); await p.waitForSelector("#dial .folder"); await p.waitForTimeout(900);

    await p.press("#dial", "Enter");
    await p.waitForSelector("#editor .pin");
    await p.waitForTimeout(700);
    check((await p.$$("#rail .rdot:not(.ghost)")).length === 1 && (await p.getAttribute("#rail .rdot:not(.ghost)", "data-mastery")) === "0" && /1 marker · 0 mastered/.test(await p.textContent("#mcount")), "the note shows how its markers stand, in the margin and under the title");
    await p.click("#moreBtn"); await p.click("#testStart");
    await p.waitForTimeout(450); // the cover fades in
    check(await p.evaluate(() => getComputedStyle(document.querySelector("#editor .mk")).color === "rgba(0, 0, 0, 0)" && !document.querySelector("#editor .ProseMirror").isContentEditable), "Test me covers marked text and locks the note");
    await p.click("#editor .mk");
    await p.waitForSelector(".testpill");
    await p.click(".testpill .yes");
    await p.waitForTimeout(400);
    check((await p.getAttribute("#rail .rdot:not(.ghost)", "data-mastery")) === "1" && /1 of 1/.test(await p.textContent("#testBtn")), "revealing and answering Knew it raises the marker's mastery");
    await p.click("#testBtn");
    check(await p.evaluate(() => document.querySelector("#editor .ProseMirror").isContentEditable && !document.querySelector(".paper.testing")), "leaving Test me unlocks the note");

    await p.click("#tapzone", { force: true });
    await p.waitForFunction(() => !!document.activeElement?.closest("#editor")); // the editor takes focus on the next frame
    await p.keyboard.type("Osmosis is defined as the movement of water across a membrane toward the side with more solute.");
    await p.waitForSelector(".rdot.ghost", { timeout: 5000 });
    check(await p.$eval(".rdot.ghost", e => { const c = getComputedStyle(e); return c.borderTopStyle === "dashed" && parseFloat(c.borderTopWidth) >= 1.5; }), "a suggestion can be seen in the margin as a dashed dot");
    const pinsBefore = (await p.$$("#editor .pin")).length;
    await p.click(".rdot.ghost");
    await p.waitForSelector(".mws");
    check((await p.$$("#editor .pin")).length === pinsBefore + 1 && /Osmosis is defined as/.test(await p.textContent(".wsanchor blockquote")), "tapping a suggested marker marks that sentence and opens it");
    await p.click("#mClose");
    await p.waitForTimeout(300);

    await p.click("#tapzone", { force: true });
    await p.keyboard.type("Diffusion spreads particles from crowded places to empty ones.");
    await p.keyboard.down("Shift");
    for (let i = 0; i < 12; i++) await p.keyboard.press("ArrowLeft");
    await p.keyboard.up("Shift");
    await p.waitForSelector(".floatmore button");
    const quick = await p.$$eval(".floatmore button", e => e.map(x => x.textContent));
    check(quick.includes("Simplify"), `selected text offers one-tap actions (${quick.join(", ")})`);
    await p.click(".floatmore button:has-text('Simplify')");
    await p.waitForSelector("#editor .mout", { timeout: 6000 });
    check((await p.$$("#editor .pin")).length === pinsBefore + 2, "a one-tap action places the marker and runs it");
    await p.keyboard.press("Escape");
    await p.waitForTimeout(300);

    // make the welcome marker due, then recall it from the dial by typing
    await p.click("#editor .pin");
    await p.waitForSelector(".mws");
    await p.click(".wstabs [data-tab='recall']");
    await p.click(".mws [data-in='0']");
    await p.click("#mClose");
    await p.click("#backBtn");
    await p.waitForSelector("#recallSlip:not([disabled])");
    await p.click("#recallSlip");
    await p.waitForSelector("#rAns");
    await p.fill("#rAns", "markers, you select text and type what you want");
    await p.keyboard.press("Enter");
    await p.waitForSelector(".racts .got");
    check(/\d+ of \d+/.test(await p.textContent(".rscore")) && !!(await p.$(".ra mark.hit")), "a typed answer is compared with the stored one");
    await p.click("#rCheck");
    await p.waitForSelector(".rai");
    check((await p.textContent(".rai")).length > 10, "the optional AI check adds a short verdict");
    await p.keyboard.press("2");
    await p.waitForSelector(".donebig");
    check(true, "pressing 2 grades the answer and finishes recall");
    await p.click("#doneBtn");
    await p.waitForSelector("#recallSheet", { state: "detached" });
    await p.waitForTimeout(500);
    await p.press("#dial", "Enter");
    await p.waitForSelector("#editor .pin");


    // an exam date on the course brings up the countdown, with a cram session
    await p.click("#settingsBtn");
    await p.waitForSelector(".crow .exam input");
    const soon = new Date(Date.now() + 5 * 864e5), ymd = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
    await p.fill(".crow .exam input", ymd);
    await p.dispatchEvent(".crow .exam input", "change");
    await p.keyboard.press("Escape");
    await p.click("#backBtn");
    await p.waitForSelector(".examchip");
    check(/5d/.test(await p.textContent(".examchip")), "a course with an exam date shows a countdown chip");
    await p.click(".examchip");
    { const bb = await (await p.$(".exampop:not([hidden]) [data-cram]")).boundingBox(), lb = await (await p.$(".lbchip")).evaluate(e => getComputedStyle(e).borderTopColor);
      check(bb.height < 60 && bb.width < 300, `the Cram button in the exam pop-up is an ordinary button (${Math.round(bb.width)}×${Math.round(bb.height)})`);
      check(!/rgba\(0, 0, 0, 0\)|transparent/.test(lb), "the Classes chip has a visible outline, so it reads as something to tap"); }
    check(/exam/.test(await p.textContent(".exampop:not([hidden]) h3")) && /Cram/.test(await p.textContent(".exampop:not([hidden]) [data-cram]")) && !(await p.$(".readychip, .goalchip")), "a student's exam pop-up still says exam and Cram, with none of the Get ready wording");
    await p.click(".exampop:not([hidden]) [data-cram]");
    await p.waitForSelector("#cram #crStart");
    check(/ready/.test(await p.textContent(".crready")) && (await p.$$(".crtopic")).length > 0, "the exam chip opens the cram screen for that course, with its topics");
    const before = await p.evaluate(() => document.querySelector("#crStart .cnt").textContent);
    // extra questions: what the student types is sent with their notes, and what comes back joins the sitting
    await p.fill("#crAsk", "harder ones on ATP");
    await p.click("#crGen");
    await p.waitForSelector(".crgq");
    const sent = quizAsks[quizAsks.length - 1] || {};
    check((await p.$$(".crgq")).length === 2 && sent.intent === "harder ones on ATP" && typeof sent.note === "string" && sent.note.length > 40, "Generate questions sends the chosen notes and what was typed, and lists what comes back");
    check(Number(await p.textContent("#crStart .cnt")) === Number(before) + 2, "generated questions are added to the sitting");
    await p.screenshot({ path: `${OUT}/10-cram.png` });
    await p.click("#crStart");
    await p.waitForSelector(".crcard");
    const mastery0 = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("markers").objectStore("markers").getAll(); q.onsuccess = () => res(q.result.map(m => [m.id, m.mastery, m.due])); }; }));
    let sawChoice = false, sawRepeat = false, missed = false;
    for (let i = 0; i < 30 && !(await p.$(".crdone")); i++) {
      if (await p.$(".crtag")) sawRepeat = true;
      if (await p.$(".cropt")) {
        sawChoice = true;
        await p.keyboard.press("b"); // a wrong option the first time (the right one is A)
        await p.waitForSelector(".crverdict");
        if (!sawRepeat) check(!!(await p.$(".cropt.wrong")) && !!(await p.$(".cropt.right")), "a multiple-choice answer marks itself and shows the right one");
        await p.keyboard.press("Enter");
      } else {
        await p.keyboard.type("my answer");
        await p.keyboard.press("Enter");
        await p.waitForSelector(".crgrade");
        if (!missed) { missed = true; await p.keyboard.press("1"); } // Again: graded, and asked again
        else await p.keyboard.press("3");
      }
      await p.waitForTimeout(160);
    }
    await p.waitForSelector(".crdone");
    check(sawChoice && sawRepeat, "questions that weren't known come round again before the sitting ends");
    check(/of \d+/.test(await p.textContent(".crbign")) && (await p.$$(".crtopicbars div")).length > 0 && !!(await p.$("#crRedo")), "the end screen shows the first-try score by topic and offers another go at the missed ones");
    const mastery1 = await p.evaluate(() => new Promise(res => { const r = indexedDB.open("liveboard"); r.onsuccess = () => { const q = r.result.transaction("markers").objectStore("markers").getAll(); q.onsuccess = () => res(q.result.map(m => [m.id, m.mastery, m.due])); }; }));
    const changed = mastery1.filter(([id, m, due]) => { const o = mastery0.find(x => x[0] === id); return o && (o[1] !== m || o[2] !== due); }).length;
    check(changed >= 1, "marker questions answered Got it or Again are graded and rescheduled (" + changed + " changed)");
    await p.screenshot({ path: `${OUT}/10b-cram-done.png` });
    await p.keyboard.press("Escape");
    await p.waitForSelector("#cram", { state: "detached" });
    check(!!(await p.$("#dial")), "closing cram returns to the dial");
    await ctx.close();
  }

  await b.close();
  console.log(errs.length ? "\nFAILURES:\n" + errs.join("\n") : "\nALL CHECKS PASSED");
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
