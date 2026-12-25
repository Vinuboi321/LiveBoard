/* The recall questions LiveBoard makes on the device (src/questions.ts, src/study.ts recallText), without a browser:
   over a few hundred real lecture sentences the question never holds its answer, stays the same, and points back at the
   student's own words; stored questions, old stand-ins, cram and the games are checked with the real code too. */
const ts = require("typescript"), fs = require("fs"), path = require("path"), assert = require("node:assert/strict");
const SRC = path.join(__dirname, "..", "src");
/** Loads a source file with some of its imports replaced. */
function load(file, mocks = {}, cache = {}) {
  const full = path.join(SRC, file);
  if (cache[full]) return cache[full];
  const js = ts.transpileModule(fs.readFileSync(full, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = cache[full] = {};
  new Function("require", "exports", js)(id => {
    const name = path.relative(SRC, path.join(path.dirname(full), id));
    return mocks[name] || load(name + ".ts", mocks, cache);
  }, exports);
  return exports;
}
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const Q = load("questions.ts");
const all = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "passages.json"), "utf8"));
const cases = Object.entries(all).flatMap(([group, xs]) => xs.map(x => typeof x === "string" ? { group, text: x, ctx: { title: "Lecture 4", heading: "Key ideas" } } : { group, text: x.text, ctx: x }));

// ---- the hard rule, checked with its own eyes rather than the code's
const words = s => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).join(" ");
const says = (q, a) => { const A = words(a), W = ` ${words(q)} `; return !!A && (/\p{Script=Han}|\p{Script=Katakana}/u.test(a) ? W.replace(/ /g, "").includes(A.replace(/ /g, "")) : W.includes(` ${A} `)); };
/** In a formula the answer's letters can show up apart from it ("P(A|B) = …"), so there it's the exact text that counts. */
const leaks = r => (r.form === "formula" || r.form === "code" ? r.q.replace(/\s/g, "").split("_____").some(x => r.a.length > 2 && x.includes(r.a.replace(/\s/g, ""))) : says(r.q, r.a));
function rule(text, ctx, label) {
  const r = Q.makeQuestion(text, ctx), at = `${label}: ${JSON.stringify(text.slice(0, 160))}\n  Q ${r.q}\n  A ${r.a}`;
  assert.ok(r.q && r.a.trim(), "a question and an answer: " + at);
  if (/[\p{L}\p{N}]/u.test(text)) assert.ok(!leaks(r), "the question says its answer: " + at);
  assert.ok(!(text.length > 25 && r.q.includes(text) && r.form !== "ask"), "the question holds the whole passage: " + at);
  assert.ok(r.q.length <= 300, "short enough to read: " + at);
  assert.ok(!/undefined|null|\bthe the\b|\ba\(n\) an?\b|\s{2}|“”|\bdoes [a-z ]+ (?:is|are)\?/.test(r.q), "reads cleanly: " + at);
  assert.equal((r.q.match(/“/g) || []).length, (r.q.match(/”/g) || []).length, "quotes close: " + at);
  assert.deepEqual(Q.makeQuestion(text, { ...ctx }), r, "the same words make the same question: " + at);
  if (r.mark) { const end = x => x.toLowerCase().replace(/[.\s,;:。]+$/, "").replace(/^because of /, ""); assert.equal(end(r.full.slice(...r.mark)), end(r.a), "the marked part is the answer: " + at); }
  n++;
  return r;
}
for (const c of cases) rule(c.text, c.ctx, c.group);
ok(cases.length > 200, `${cases.length} lecture passages checked`);

// ---- what a student would be asked, for the ones that matter most
const ask = (t, ctx) => Q.makeQuestion(t, ctx);
const elastic = ask("Price elasticity of demand measures how much quantity demanded changes when price changes.");
assert.equal(elastic.q, "What does price elasticity of demand measure?");
// ones that read oddly when they were read through as a tired student would
for (const [text, q, a] of [
  ["A strong acid dissociates completely in water.", "What goes in the blank? “A strong acid _____ completely in water.”", "dissociates"],
  ["Germany lost 13% of its territory, had to pay reparations, and accepted blame for the war.", "What did Germany lose?", "13% of its territory"],
  ["The green light symbolises Gatsby's hope of winning Daisy back.", "What does the green light symbolise?", "Gatsby's hope of winning Daisy back"],
  ["Paragraph 12: Osmosis is the movement of water across a membrane.", "What is osmosis?", "the movement of water across a membrane"],
  ["The Berlin Wall fell on 9 November 1989.", "Which year? “The Berlin Wall fell on 9 November _____”", "1989"]
]) { const r = Q.makeQuestion(text, { title: "", heading: "" }); assert.deepEqual([r.q, r.a], [q, a]); n++; }
assert.equal(elastic.a, "how much quantity demanded changes when price changes");
assert.equal(elastic.full.slice(...elastic.mark), elastic.a);
for (const [text, q, a, ctx] of [
  ["Opportunity cost is the value of the next best alternative you give up when you make a choice.", /^What is opportunity cost\?$/, /^the value of the next best/],
  ["The movement of water across a semipermeable membrane is called osmosis.", /called\? “The movement of water/, /^osmosis$/],
  ["Red blood cells lack a nucleus because they need room to carry more hemoglobin.", /^Why\? “Red blood cells lack a nucleus\.”$/, /need room/],
  ["When the price of a good rises, the quantity demanded falls, all else equal.", /^What happens when the price of a good rises\?$/, /quantity demanded falls/],
  ["The stages of mitosis are prophase, metaphase, anaphase, and telophase.", /^Which one is missing\?.*prophase, _____, anaphase/, /^metaphase$/],
  ["PV = nRT", /^Finish the formula: PV = _____$/, /^nRT$/],
  ["6CO2 + 6H2O → C6H12O6 + 6O2", /Finish this reaction: 6CO2 \+ 6H2O → _____/, /^C6H12O6 \+ 6O2$/],
  ["The French Revolution began in 1789 with the storming of the Bastille.", /^Which year\?/, /^1789$/],
  ["def square(x): return x * x", /missing from this code\?/, /^x \* x$/],
  ["Osmosis", /term for this\? “The movement of water/, /^Osmosis$/, { near: "Osmosis is the movement of water across a semipermeable membrane." }],
  ["quantity demanded", /blank\?.*how much _____ changes/, /^quantity demanded$/, { near: "Price elasticity of demand measures how much quantity demanded changes when price changes." }],
  ["This is really important for the exam.", /“The Krebs cycle”/, /important for the exam/, { heading: "The Krebs cycle" }],
  ["What causes inflation? Too much money chasing too few goods.", /^What causes inflation\?$/, /^Too much money/]
]) { const r = ask(text, ctx); assert.match(r.q, q, text); assert.match(r.a, a, text); n++; }
// a gap is a word worth knowing, never a filler
for (const c of cases) { const r = ask(c.text, c.ctx); if (r.form === "blank" && r.a.split(" ").length === 1) assert.ok(!/^(?:the|and|that|which|with|important|very|usually|different|because|there|being|about|really|cannot)$/i.test(r.a), `a filler word was left out: ${r.q}`); }
ok(true, "gaps are never filler words");

// ---- passages nobody tidied: every stretch of real prose a student might drag over
let seed = Number(process.env.SEED) || 7; const rnd = k => (seed = (seed * 48271) % 2147483647) % k;
// a fixed copy, so editing the docs never changes what's checked here (SEED=n picks other stretches)
const prose = fs.readFileSync(path.join(__dirname, "fixtures", "prose.txt"), "utf8").trim().split("\n");
let tried = 0;
for (let i = 0; i < 4000; i++) {
  const para = prose[rnd(prose.length)], ws = para.split(/\s+/), from = rnd(ws.length), len = 1 + rnd(i % 3 ? 14 : 60), text = ws.slice(from, from + len).join(" ");
  if (!/[\p{L}\p{N}]/u.test(text)) continue;
  rule(text, { title: "Week 2", heading: i % 2 ? "Main points" : "", near: para.slice(0, 700), after: prose[rnd(prose.length)].slice(0, 300) }, "a random stretch");
  tried++;
}
for (const word of ["did.", "mark", "matter", "here", "what", "this", "memory", "passage"]) rule(word, { title: "", heading: "" }, "a word the fallback uses");
ok(tried > 3500, `${tried} random stretches of prose checked`);

// ---- short answers: key ideas, said and typed the way people do
const hits = (typed, answer) => { const r = Q.matchIdeas(typed, answer); return [r.hit.size, r.ideas.length]; };
for (const [typed, answer] of [["m a", "ma"], ["it's m times a", "ma"], ["mc squared", "mc²"], ["mc^2", "mc²"], ["gold", "Gold"], ["osmosis i think", "osmosis"], ["1789", "1789"], ["x squared over 2 + c", "x²/2 + C"], ["supply", "supply"], ["mx+b", "mx + b"]]) {
  const [h, t] = hits(typed, answer); assert.ok(t >= 1 && h === t, `“${typed}” counts as “${answer}” (${h}/${t})`); n++;
}
for (const [typed, answer] of [["no idea", "ma"], ["maybe a map", "ma"], ["silver", "Gold"], ["1798", "1789"], ["", "osmosis"]]) assert.equal(hits(typed, answer)[0], 0, `“${typed}” is not “${answer}”`);
assert.equal(Q.spoken("What goes in the blank? “It triggers a(n) _____.”"), "What goes in the blank? “It triggers a blank.”");

// ---- the marker itself: what's stored, what's made, and old markers
const notes = [{ id: "n", title: "Elasticity", courseId: "c", plain: "", updatedAt: 1, doc: { type: "doc", content: [
  { type: "heading", content: [{ type: "text", text: "Demand" }] },
  { type: "paragraph", content: [{ type: "text", marks: [{ type: "marker", attrs: { id: "short" } }], text: "Elasticity" }, { type: "pin", attrs: { id: "short" } }, { type: "text", text: " is how responsive quantity is to a change in price." }] },
  { type: "paragraph", content: [{ type: "pin", attrs: { id: "bare" } }] }, { type: "paragraph", content: [{ type: "text", text: "Luxuries tend to be elastic." }] }] } }];
let markers = [];
const store = { state: { markers: new Map(), meta: { studyDays: [], points: 0 } }, note: id => notes.find(x => x.id === id), liveMarkers: () => markers, liveNotes: () => notes, liveCourses: () => [], course: () => null, courseColor: () => "#000", courseName: () => "Econ", putMarker: async () => {}, putMeta: async () => {}, tallyDay: async () => {} };
const mocks = { store, sync: { logRecall() {} }, ai: {} };
const cache = {}, study = load("study.ts", mocks, cache);
const mk = (id, text, more = {}) => ({ id, noteId: "n", type: "note", text, thread: [], recallQ: null, recallA: null, mastery: 0, due: 0, ivl: 1, createdAt: 0, updatedAt: 0, ...more });
const S = "Price elasticity of demand measures how much quantity demanded changes when price changes.";
const plain = study.recallText(mk("a", S));
ok(plain.q === elastic.q && plain.a === elastic.a, "a marker nobody touched gets a real question");
ok(/<mark class="asked">how much quantity demanded/.test(study.sourceHTML(plain)), "the answer can show the whole sentence with the asked part marked");
const mine = study.recallText(mk("b", S, { recallQ: "When is demand elastic?", recallA: "When |E| > 1" }));
ok(mine.q === "When is demand elastic?" && mine.a === "When |E| > 1", "a question the student wrote is asked as written");
for (const old of ["What does this mean, in your own words?", "What was unclear here, and how would you explain it now?", "You drifted here during Focus. What is this passage saying, in your own words?"]) ok(study.recallText(mk("c" + old.length, S, { recallQ: old, recallA: S })).q === elastic.q, `an old stand-in gives way: ${old.slice(0, 32)}`);
ok(study.recallText(mk("d", S, { recallA: S })).q === elastic.q, "an old copied-over answer is not an answer the student wrote");
const theirs = study.recallText(mk("e", S, { recallA: "How sensitive buyers are when something gets pricier." }));
ok(/^Explain this in your own words/.test(theirs.q) && /sensitive buyers/.test(theirs.a), "an answer of their own with no question keeps the answer");
ok(study.recallText(mk("f", S, { thread: [{ role: "marker", text: "It's about how stretchy demand is.", at: 1 }] })).a === elastic.a, "an AI reply is not used as the answer to a question it doesn't answer");
ok(/responsive quantity is/.test(JSON.stringify(study.recallText(mk("short", "Elasticity")))), "one marked word is asked about from the sentence it sits in");
const bare = study.recallText(mk("bare", "", { recallQ: "What was unclear here, and how would you explain it now?" }));
ok(bare.q === "Explain this in your own words: “Demand”" && /Luxuries/.test(bare.a), "a point with no words is asked about by its heading");
ok(!study.recallable(mk("g", "")) && !study.recallable(mk("h", "—")) && !study.recallable(mk("i", "🙂")), "a marker with no words isn't in Recall");
ok(study.recallable(mk("j", "x = 5")) && study.recallable(mk("k", "∫")) && study.recallable(mk("l", "光合作用")), "a symbol or another script still is");
ok(study.compareAnswer("m times a", "ma").html.includes('class="hit"'), "a short answer is marked as right");

// ---- the games: day one with 1, 3 and 30 markers
const deck = load("pro/deck.ts", mocks, cache);
const pool = [...all.economics, ...all.biology, ...all.chemistry, ...all.history];
for (const k of [0, 1, 3, 30]) {
  markers = pool.slice(0, k).map((t, i) => mk("m" + k + "-" + i, t));
  const { deck: qs, own } = deck.gameDeck(40);
  ok(qs.length >= 8, `${k} markers: a round has ${qs.length} questions, ${own} of them the student's`);
  for (const q of qs) {
    assert.equal(new Set(q.choices.map(c => c.toLowerCase())).size, 4, `four different options: ${JSON.stringify(q)}`);
    assert.ok(q.choices.includes(q.a), "the right one is there: " + q.q);
    if (q.own) assert.ok(!Q.holds(q.q, q.a) || /^Which one is missing/.test(q.q), "the question doesn't show it: " + q.q + " / " + q.a);
  }
  if (k === 30) ok(own >= 20, "with 30 markers nearly the whole round is the student's own");
}
markers = [mk("z1", "🙂"), mk("z2", "")];
ok(deck.gameDeck(40).deck.every(q => q.a !== "🙂"), "markers with no words never reach a game");
console.log(`ok   ${n} question checks`);
