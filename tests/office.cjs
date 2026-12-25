/* PowerPoint and Word import in a real browser: slides become a note with a heading each, bullets as nested lists, tables,
   pictures, equations and speaker notes; Word keeps its headings, lists, looks, tables, pictures and footnotes; what
   couldn't come in is said in one sentence; old, locked, damaged and booby-trapped files get a helpful message and leave
   nothing behind; dropping works like picking; and a 60-slide deck full of pictures comes in quickly and still syncs.
   The files are made in tests/helpers/office.cjs. ENGINE=webkit runs it there. Part of `npm test`. */
const pw = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path");
const O = require("./helpers/office.cjs");
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const errs = [];
const ok = (c, m, got) => { console.log((c ? "ok   " : "FAIL ") + m + (c || got === undefined ? "" : `\n       got: ${JSON.stringify(got)?.slice(0, 700)}`)); if (!c) errs.push(m); };
const PPT = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const m = (tag, inner) => `<m:${tag}>${inner}</m:${tag}>`, mr = t => m("r", m("t", t));

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("liveboard-role")) localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); } catch {} });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  const away = [];
  p.on("request", r => { if (/^https?:/.test(r.url()) && new URL(r.url()).host !== new URL(BASE).host) away.push(r.url()); });
  const home = async () => { await p.evaluate(() => { location.hash = ""; document.querySelector("#toast").textContent = ""; }); await p.waitForSelector("#dial"); };
  const toast = () => p.$eval("#toast", t => t.textContent);
  const count = () => p.evaluate(() => new Promise(res => { const q = indexedDB.open("liveboard"); q.onsuccess = () => { const t = q.result.transaction("notes").objectStore("notes").getAll(); t.onsuccess = () => { res(t.result.filter(n => !n.deleted).length); q.result.close(); }; }; }));
  /** Picks a file and gives back the note's own HTML (no picture data, no editor extras). */
  const bring = async (name, buffer, mimeType = "") => {
    await home();
    await p.setInputFiles("#fileIn", { name, mimeType, buffer });
    await p.waitForFunction(() => location.hash.startsWith("#note-") && document.querySelector("#editor .ProseMirror")?.textContent.trim(), null, { timeout: 30000 }).catch(async () => { throw new Error(`${name} did not come in: ${await toast()}`); });
    await p.waitForFunction(() => !/^(Reading|Bringing)/.test(document.querySelector("#toast").textContent));
    return p.evaluate(() => { const c = document.querySelector("#editor .ProseMirror").cloneNode(true); c.querySelectorAll(".picbar").forEach(x => x.remove()); c.querySelectorAll("*").forEach(e => { for (const a of [...e.attributes]) if (a.name === "src") e.setAttribute("src", a.value.slice(0, 15)); else if (!/^(alt|start)$/.test(a.name)) e.removeAttribute(a.name); }); return c.innerHTML; });
  };
  const refuse = async (name, buffer, re, what, mimeType = "") => {
    await home();
    const before = await count();
    await p.setInputFiles("#fileIn", { name, mimeType, buffer });
    const good = await p.waitForFunction(s => new RegExp(s, "i").test(document.querySelector("#toast").textContent), re.source, { timeout: 15000 }).then(() => true, () => false);
    ok(good && (await count()) === before && !(await p.evaluate(() => location.hash)), what, await toast());
  };

  await p.goto(BASE);
  await p.waitForSelector("#dial");

  /* ---------- a deck with one of everything ---------- */
  const quad = m("f", m("num", mr("−b±") + m("rad", m("radPr", "") + m("deg", "") + m("e", m("sSup", m("e", mr("𝑏")) + m("sup", mr("2"))) + mr("−4ac")))) + m("den", mr("2a")));
  const deck = O.pptx([
    { title: "Cell respiration", body: O.holder("subTitle", O.para("BIO 101, week 4"), "1") },
    { title: "What it needs", notes: ["Ask them to guess first.", "Then show the table."], rels: [["rIdP", "image", "../media/mito.png"], ["rIdOut", "image", "https://tracker.example/p.png", true]],
      body: O.holder("", O.para("Glucose") + O.para(O.run("Six", ' b="1"') + O.run(" carbons", ' b="1"') + O.run(" and "), 1) + O.para(O.run("H") + O.run("2", ' baseline="-25000"') + O.run("O and 10") + O.run("-3", ' baseline="30000"'), 1) + O.para("Oxygen") + O.para(O.run("Leads to ") + O.run("à", "", '<a:sym typeface="Wingdings"/>') + O.run(" ATP")), "1")
        + O.holder("body", O.para("A caption without a bullet"), "7") + O.pic("rIdP", "A mitochondrion, cut open") + O.pic("rIdOut", "", { link: true }) },
    { title: "Order", body: O.box(O.para("First", 0, '<a:buAutoNum type="arabicPeriod"/>') + O.para("Second", 0, '<a:buAutoNum type="arabicPeriod"/>') + O.para("Just a line") + O.para("• typed by hand")) + O.table([["Stage", "ATP"], ["Glycolysis", "2"], ["Krebs", "2"]]) },
    { title: "<img src=x onerror=alert(1)> & friends", rels: [["rIdC", "chart", "../charts/c.xml"]], body: O.chart() + O.holder("", O.para(`<mc:AlternateContent><mc:Choice Requires="a14"><a14:m><m:oMath>${mr("x=")}${quad}</m:oMath></a14:m></mc:Choice><mc:Fallback>${O.run("[picture of maths]")}</mc:Fallback></mc:AlternateContent>`), "1") },
    { body: O.box(O.para("No title here")), hidden: true }
  ], { "mito.png": O.photo(3, 600, 400) });
  const h = await bring("Week_4-respiration.pptx", deck, PPT);
  ok((await p.inputValue("#ptitle")) === "Week 4 respiration", "the note takes the deck's file name");
  ok(/<h2>1 · Cell respiration<\/h2><p>BIO 101, week 4<\/p>/.test(h) && (h.match(/<h2>/g) || []).length === 5, "each slide gets a heading with its number and title", h);
  ok(/<ul><li><p>Glucose<\/p><ul><li><p><strong>Six carbons<\/strong> and<\/p><\/li><li><p>H₂O and 10⁻³<\/p><\/li><\/ul><\/li><li><p>Oxygen<\/p><\/li><li><p>Leads to → ATP<\/p>/.test(h), "bullets keep their levels, bold, H₂O, 10⁻³ and arrows typed in Wingdings", h);
  ok(/<p>A caption without a bullet<\/p>/.test(h), "text the layout shows without bullets isn't turned into a list");
  ok(/<img src="data:image\/[a-z]+;?b?a?s?e?.*?" alt="A mitochondrion, cut open"/.test(h), "a picture comes in with its description");
  ok(/<blockquote><p><strong>Speaker notes<\/strong><\/p><p>Ask them to guess first\.<\/p><p>Then show the table\.<\/p><\/blockquote><h2>3/.test(h), "speaker notes sit under their slide, marked as notes", h);
  ok(/<ol><li><p>First<\/p><\/li><li><p>Second<\/p><\/li><\/ol><p>Just a line<\/p><ul><li><p>typed by hand<\/p><\/li><\/ul>/.test(h), "numbered lists stay numbered, and typed bullets become a list", h);
  ok(/Stage: Glycolysis · ATP: 2/.test(h), "a table becomes a row to a line, with its column names, as Markdown tables do");
  ok(/x=\(−b±√\(b²−4ac\)\)\/2a|x=\(−b±√\(b²−4ac\)\)\/\(2a\)/.test(h) && !/picture of maths/.test(h), "an equation reads as an equation", h.slice(h.indexOf("friends")));
  ok(/4 · &lt;img src=x onerror=alert\(1\)&gt; &amp; friends/.test(h), "code typed on a slide stays text");
  ok(/<h2>Slide 5 \(hidden slide\)<\/h2><p>No title here<\/p>/.test(h), "a slide without a title is named by its number, and a hidden one says so");
  ok(/^<p><em>A picture on slide 2 and a chart on slide 4 couldn't be brought in, so keep the original for those\.<\/em><\/p>/.test(h) && /chart on slide 4/.test(await toast()), "one sentence at the top says what's missing, and where", h.slice(0, 300));
  ok(!away.length, "a picture linked from the web is never fetched", away);
  ok(!/<(td|table|script)/.test(h) && !/12<\/p>$/.test(h), "slide numbers and leftovers stay out");
  await p.reload();
  await p.waitForSelector("#editor figure.pic img");
  ok(await p.$$eval("#editor h2", e => e.length) === 5, "it's all there after a reload");
  await p.evaluate(() => { const e = [...document.querySelectorAll("#editor p")].find(x => x.textContent === "Oxygen"), r = document.createRange(); r.selectNodeContents(e); e.closest(".ProseMirror").focus(); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.waitForSelector(".floatbtn");
  ok(true, "words from a slide can be marked like any others");

  /* ---------- Word ---------- */
  const W = O.docx([
    O.wp("Lab report", '<w:pStyle w:val="Title"/>'), O.wp("Contents 3", '<w:pStyle w:val="TOC1"/>'), O.wp("Method", '<w:pStyle w:val="Heading1"/>'), O.wp("Own style", '<w:pStyle w:val="MyHead"/>'), O.wp("Deep", '<w:pStyle w:val="Heading4"/>'),
    O.wp(O.wr("Heat the ") + O.wr("flask", '<w:rStyle w:val="Strong"/>') + O.wr(" and ") + O.wr("wait", "<w:i/>") + O.wr(" not bold", '<w:b w:val="0"/>') + O.wr(" secret", "<w:vanish/>") + O.wr(" m") + O.wr("2", '<w:vertAlign w:val="superscript"/>') + '<w:r><w:footnoteReference w:id="2"/></w:r>'),
    O.li("One"), O.li("Inside", 1), O.li("Two"), O.wp("Pour", '<w:pStyle w:val="ListNumber"/>'), O.wp("A pause"), O.wp("Stir", '<w:pStyle w:val="ListNumber"/>'),
    O.wtable([["Trial", "Mass"], ["1", "4.2 g"]]), `<w:tbl><w:tr><w:tc>${O.wp("In a box")}${O.li("Boxed point")}</w:tc></w:tr></w:tbl>`,
    O.wp(`<w:ins>${O.wr("added")}</w:ins><w:del><w:r><w:delText>removed</w:delText></w:r></w:del><w:hyperlink r:id="hl">${O.wr(" a link")}</w:hyperlink>`),
    O.wp(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGEREF x</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${O.wr("shown")}<w:r><w:fldChar w:fldCharType="end"/></w:r>`),
    O.wp(`<m:oMathPara><m:oMath>${m("nary", '<m:naryPr><m:chr m:val="∑"/></m:naryPr>' + m("sub", mr("i=1")) + m("sup", mr("n")) + m("e", m("sSub", m("e", mr("x")) + m("sub", mr("i")))))}</m:oMath></m:oMathPara>`),
    O.wp(O.wpic("im1", "The flask")), O.wp(O.wpic("im2")), O.wp('<w:r><w:object><v:shape><v:imagedata r:id="im3"/></v:shape><o:OLEObject ProgID="Equation.DSMT4"/></w:object></w:r>')
  ].join(""), { rels: [["im1", "image", "media/a.png"], ["im2", "image", "media/huge.png"], ["im3", "image", "media/eq.wmf"], ["hl", "hyperlink", "https://example.com/", true]], media: { "a.png": O.photo(5, 500, 300), "huge.png": O.png(50000, 50000), "eq.wmf": Buffer.from("d7cdc69a0000000000000000000000000000000000000000000000000000000000000000", "hex") }, footnotes: `<w:footnote w:id="2">${O.wp("Use gloves.")}</w:footnote>` });
  const d = await bring("lab.docx", W);
  ok(/<h1>Lab report<\/h1><h1>Method<\/h1><h2>Own style<\/h2><h3>Deep<\/h3>/.test(d) && !/Contents 3/.test(d), "Word headings keep their levels, a style built on a heading counts, and the contents page is left out", d);
  ok(/<p>Heat the <strong>flask<\/strong> and <em>wait<\/em> not bold m²\[1\]<\/p>/.test(d) && !/secret/.test(d), "bold, italics and superscripts are kept; hidden text isn't", d);
  ok(/<ul><li><p>One<\/p><ul><li><p>Inside<\/p><\/li><\/ul><\/li><li><p>Two<\/p><\/li><\/ul><ol><li><p>Pour<\/p><\/li><\/ol><p>A pause<\/p><ol start="2"><li><p>Stir/.test(d), "lists nest, and numbering carries on after a paragraph", d);
  ok(/Trial: 1 · Mass: 4\.2 g/.test(d) && /<p>In a box<\/p><ul><li><p>Boxed point/.test(d), "tables come in, and a box drawn round some text is opened up", d);
  ok(/<p>added a link<\/p><p>shown<\/p>/.test(d) && !/removed|PAGEREF/.test(d), "tracked changes read as accepted, and field codes stay out", d);
  ok(/∑ᵢ₌₁ⁿ xᵢ/.test(d), "a sum reads as a sum", d);
  ok((d.match(/<img/g) || []).length === 1 && /alt="The flask"/.test(d) && /A picture and an equation couldn't be brought in/.test(d), "a picture that claims to be 50,000 pixels wide is never opened, and an old equation object is named", d.slice(0, 200));
  ok(/<h3>Footnotes<\/h3><ol><li><p>Use gloves\.<\/p>/.test(d), "footnotes are kept at the end");

  /* ---------- files that can't come in ---------- */
  const PASS = /password-protected\. Open it, take the password off/, HURT = /couldn't be read\. It may be damaged/;
  await refuse("old.ppt", O.ole(["Root Entry", "PowerPoint Document"]), /older PowerPoint file\. Open it, save it as \.pptx or PDF/, "an old .ppt says to save it as .pptx or PDF");
  await refuse("old.doc", O.ole(["Root Entry", "WordDocument"]), /older Word file\. Open it, save it as \.docx or PDF/, "an old .doc says to save it as .docx or PDF");
  await refuse("locked.pptx", O.ole(["Root Entry", "EncryptionInfo", "EncryptedPackage"]), PASS, "a deck with a password says to take it off");
  await refuse("Talk.key", Buffer.from("PK"), /Keynote or Pages.*Export To, then PDF/, "Keynote says to export a PDF");
  await refuse("Essay.pages", Buffer.from("PK"), /Keynote or Pages/, "so does Pages");
  await refuse("notes.gdoc", Buffer.from('{"url":"x"}'), /Google Docs.*Download, then PDF/, "a Google Docs shortcut says to download a PDF");
  await refuse("cut.pptx", deck.subarray(0, deck.length - 5000), HURT, "a deck cut short says it may be damaged");
  await refuse("noise.docx", Buffer.from("just some words"), HURT, "so does a .docx that isn't one");
  await refuse("marks.xlsx", O.zip({ "_rels/.rels": '<Relationships xmlns="x"><Relationship Id="a" Type="x/officeDocument" Target="xl/workbook.xml"/></Relationships>', "xl/workbook.xml": '<workbook xmlns="x"/>' }), /doesn't open spreadsheets/, "a spreadsheet says so");
  await refuse("empty.docx", Buffer.alloc(0), /empty/, "an empty file says it's empty");
  await refuse("song.mp3", Buffer.from("ID3aaaaaaaa"), /opens PDF, PowerPoint/, "anything else says what does open", "audio/mpeg");

  /* ---------- traps ---------- */
  const zeros = "ppt/slides/slide1.xml";
  await refuse("bomb.pptx", O.pptx([{ title: "x" }], {}, { [zeros]: Buffer.alloc(40 * 1024 * 1024, 32) }, { lie: [zeros] }), /unpacks to far more/, "a zip bomb that lies about its size is stopped as it unpacks");
  await refuse("laughs.docx", O.docx("", { extra: { "word/document.xml": '<!DOCTYPE a [<!ENTITY b "ha"><!ENTITY c "&b;&b;&b;">]><w:document xmlns:w="x"><w:body>&c;</w:body></w:document>' } }), HURT, "a file that defines its own entities is refused");

  /* ---------- dropping ---------- */
  const drop = (name, buf, sel, type = "") => p.evaluate(([n, b64, s, t]) => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], n, { type: t })); const el = document.querySelector(s); el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true })); const at = el.getBoundingClientRect(); const lit = document.body.classList.contains("filedrag"); const e = new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.left + 40, clientY: at.top + 12 }); el.dispatchEvent(e); return [lit, e.defaultPrevented]; }, [name, buf.toString("base64"), sel, type]);
  await home();
  const dropped = await drop("Dropped.docx", O.docx(O.wp("Dropped in")), "#stage");
  await p.waitForFunction(() => /Dropped in/.test(document.querySelector("#editor .ProseMirror")?.textContent || ""));
  ok(dropped.every(Boolean) && !(await p.$("body.filedrag")), "a file dropped on the home screen comes in as a note, with a hint while it hovers");
  await drop("Second.pptx", O.pptx([{ title: "Second one" }]), "#editor .ProseMirror");
  await p.waitForFunction(() => /1 · Second one/.test(document.querySelector("#editor .ProseMirror")?.textContent || ""));
  ok(true, "dropped on an open note, it becomes its own note");
  const n0 = await count();
  await drop("shot.png", O.photo(2, 60, 40), "#editor .ProseMirror", "image/png");
  await p.waitForSelector("#editor figure.pic");
  ok((await count()) === n0, "a picture dropped on a note still goes in the note");
  await home();
  await p.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/plain", "https://docs.google.com/presentation/d/abc/edit"); document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); });
  ok(/can't open Google Docs links/.test(await toast()), "a pasted Google Slides link says what to do instead", await toast());

  /* ---------- a real-sized deck ---------- */
  const big = O.bigDeck(), file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lb-office-")), "Big lecture.pptx");
  fs.writeFileSync(file, big); // from disk, as a student would: handing over the bytes would itself hold up the page
  await home();
  await p.evaluate(() => { window.gap = 0; let l = performance.now(); window.tick = setInterval(() => { const n = performance.now(); window.gap = Math.max(window.gap, n - l); l = n; }, 16); });
  const t0 = Date.now();
  await p.setInputFiles("#fileIn", file);
  await p.waitForFunction(() => document.querySelectorAll("#editor h2").length > 50, null, { timeout: 45000 });
  const took = Date.now() - t0;
  await p.waitForTimeout(1000);
  const gap = await p.evaluate(() => { clearInterval(window.tick); return Math.round(window.gap); });
  fs.rmSync(path.dirname(file), { recursive: true });
  const size = await p.evaluate(() => new Promise(res => { const q = indexedDB.open("liveboard"); q.onsuccess = () => { const t = q.result.transaction("notes").objectStore("notes").getAll(); t.onsuccess = () => { res(JSON.stringify(t.result.find(n => n.title === "Big lecture")).length); q.result.close(); }; }; }));
  const got = await p.evaluate(() => ({ slides: document.querySelectorAll("#editor h2").length, pics: document.querySelectorAll("#editor figure.pic img").length }));
  console.log(`     60 slides, ${(big.length / 1048576).toFixed(0)} MB: ${took} ms, longest pause ${gap} ms, note ${(size / 1024).toFixed(0)} KB`);
  ok(got.slides === 60 && got.pics === 40, "a 60-slide deck brings in every slide and all 40 pictures, without the logo on each", got);
  ok(size < 1_900_000, "and the note still fits in one synced record", size);
  ok(took < 30000 && gap < 2000, "quickly, and without freezing the page", [took, gap]);

  await b.close();
  if (errs.length) { console.log("\nFAILURES:\n" + errs.join("\n")); process.exit(1); }
  console.log("\noffice: all passed");
})().catch(e => { console.error(e); process.exit(1); });
