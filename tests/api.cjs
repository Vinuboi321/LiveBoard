// Checks that /api/marker fails closed: no verified sign-in, no working quota check, or a malformed request means no model call.
// Usage: node tests/api.cjs   (no server needed; the handler runs here with a fake fetch)
const path = require("path");
const { buildSync } = require("esbuild");

const out = buildSync({ entryPoints: [path.join(__dirname, "../api/marker.ts")], bundle: true, platform: "node", format: "cjs", write: false, target: "node20" });
const load = () => { const m = { exports: {} }; new Function("module", "exports", "require", "process", out.outputFiles[0].text)(m, m.exports, require, process); return m.exports.default; };
const handler = load();

const BASE_ENV = { ANTHROPIC_API_KEY: "sk-test", SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", VERCEL_ENV: "production" };
const GOOD_BODY = { intent: "explain this", passage: "Glycolysis splits glucose.", before: "", after: "", note: "Glycolysis splits glucose.", title: "Bio", course: "BIO", thread: [] };
const MODEL_OK = { content: [{ type: "tool_use", name: "marker_result", input: { sources:[{field:"passage",quote:"Glycolysis splits glucose."},{field:"passage",quote:"An invented claim"},{field:"url",quote:"https://evil.test"}], kind: "answer", type: "explain", markdown: "It breaks glucose into two pyruvate.", recall: { q: "What does glycolysis make?", a: "Two pyruvate." } } }] };

const QUIZ_BODY = { action: "quiz", intent: "harder ones", note: "Glycolysis splits one glucose into two pyruvate in the cytoplasm, making a net 2 ATP and 2 NADH. It needs no oxygen.", title: "Glycolysis", course: "BIO" };
const QUIZ_OK = { content: [{ type: "tool_use", name: "quiz_result", input: { questions: [
  { kind: "short", q: "Why can glycolysis run without oxygen?", a: "It never uses oxygen as an electron acceptor.", why: "Oxygen only matters later." },
  { kind: "choice", q: "Net ATP from glycolysis?", a: "2", choices: ["2", "4", "36", "0"], why: "4 made, 2 spent." },
  { kind: "choice", q: "Where does it happen?", a: "Nucleus", choices: ["Cytoplasm", "Mitochondria", "Membrane"] },
  { kind: "short", q: "", a: "no question" }, { q: 7 }, null
] } }] };
// better recall questions (action "questions"): one says its own answer, one is for a passage that wasn't sent, one is a repeat
const BETTER_BODY = { action: "questions", items: [{ passage: "Price elasticity of demand measures how much quantity demanded changes when price changes.", topic: "Elasticity" }, { passage: "Osmosis moves water across a membrane.", topic: "Cells" }, { passage: "PV = nRT", topic: "Gases" }] };
const BETTER_OK = { content: [{ type: "tool_use", name: "questions_result", input: { questions: [
  { i: 1, q: "If a small price rise makes sales collapse, what does that say about demand?", a: "It's elastic." },
  { i: 1, q: "A second try at the first one?", a: "Ignored." },
  { i: 2, q: "Which way does water move in osmosis?", a: "Osmosis" },
  { i: 9, q: "A passage nobody sent?", a: "Dropped." }, { i: 3, q: "", a: "PV" }, null
] } }] };
// lecture summary (action "summary", Pro): one quote is copied from a point, one is invented, one is too short
const SUMMARY_BODY = { action: "summary", intent: "5", note: "Glycolysis splits one glucose into two pyruvate in the cytoplasm, making a net 2 ATP and 2 NADH. It needs no oxygen. ".repeat(4), title: "Glycolysis", course: "BIO" };
const SUMMARY_OK = { content: [{ type: "tool_use", name: "summary_result", input: { title: "Glycolysis", overview: "How cells start breaking down glucose.",
  sections: [{ heading: "The steps", points: ["Glycolysis splits one glucose into two pyruvate.", "It needs no oxygen.", 7] }, { heading: "Empty", points: [] }],
  key: [{ quote: "splits one glucose into two pyruvate", why: "It's the first step.", q: "What does glycolysis make?", a: "Two pyruvate." }, { quote: "a claim the summary never made", why: "x", q: "x", a: "x" }, { quote: "It", why: "x", q: "x", a: "x" }] } }] };
// note review (action "review", Pro): one fix quotes the note, one quotes something it never said, one has no fix
const REVIEW_NOTE = "Osmosis moves water across a membrane toward the side with more solute. Plant cells in pure water swell until the wall pushes back. ".repeat(2);
const REVIEW_BODY = { action: "review", intent: "review", note: REVIEW_NOTE, passage: "Osmosis moves water", title: "Osmosis", course: "BIO" };
const REVIEW_OK = { content: [{ type: "tool_use", name: "review_result", input: { verdict: "A clear start; mark the turgor part.", strengths: ["Defines osmosis plainly.", 4],
  fixes: [{ quote: "Plant cells in pure water swell", issue: "Turgor is never named.", fix: "Name turgor pressure and say why it matters." }, { quote: "a sentence the note never had", issue: "x", fix: "y" }, { quote: "", issue: "No fix given", fix: "" }],
  questions: [{ q: "Which way does water move in osmosis?", a: "Toward more solute." }, { q: "", a: "nothing" }] } }] };
let sentTo = [];
async function call({ env = {}, method = "POST", body = GOOD_BODY, headers = { authorization: "Bearer good" }, auth = "ok", quota = { allowed: true, used: 1 }, model = "ok" } = {}) {
  const saved = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "SUPABASE_URL", "SUPABASE_ANON_KEY", "VERCEL_ENV", "AI_DISABLED", "ALLOW_ANONYMOUS_AI", "AI_PROVIDER", "DEEPSEEK_API_KEY", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "ANTHROPIC_MODEL"]) delete process.env[k];
  sentTo = [];
  Object.assign(process.env, BASE_ENV, env);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  let modelCalls = 0;
  const realFetch = global.fetch;
  global.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.endsWith("/auth/v1/user")) {
      if (auth === "down") throw new TypeError("fetch failed");
      if (auth === "bad") return new Response(JSON.stringify({ msg: "invalid" }), { status: 401 });
      if (auth === "500") return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
    }
    if (url.includes("/rpc/begin_ai_request")) {
      if (quota === "down") throw new TypeError("fetch failed");
      if (quota === "500") return new Response(JSON.stringify({ message: "function missing" }), { status: 404 });
      return new Response(typeof quota === "string" ? quota : JSON.stringify(quota), { status: 200 });
    }
    // OpenAI-style hosts (DeepSeek, or any openai-compatible one): the same answers, in that shape
    if (url === "https://api.deepseek.com/chat/completions" || url === "https://us-host.test/v1/chat/completions") {
      modelCalls++;
      const req = JSON.parse(init.body); sentTo.push({ url, auth: init.headers.authorization, model: req.model, tool: req.tools?.[0]?.function?.name, forced: req.tool_choice?.function?.name, system: req.messages?.[0]?.role });
      if (model === "timeout") { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }
      if (model === "500") return new Response("{}", { status: 500 });
      if (model === "busy") return new Response("{}", { status: 429 });
      if (model === "notool") return new Response(JSON.stringify({ choices: [{ message: { content: "hi" } }] }), { status: 200 });
      if (model === "badjson") return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: req.tools[0].function.name, arguments: "{not json" } }] } }] }), { status: 200 });
      const input = req.tools[0].function.name === "quiz_result" ? QUIZ_OK.content[0].input : MODEL_OK.content[0].input;
      if (model === "plainjson") return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input) } }] }), { status: 200 });
      return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ type: "function", function: { name: req.tools[0].function.name, arguments: JSON.stringify(input) } }] } }] }), { status: 200 });
    }
    if (url.startsWith("https://api.anthropic.com/")) {
      modelCalls++;
      if (model === "timeout") { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }
      if (model === "500") return new Response("{}", { status: 500 });
      if (model === "notool") return new Response(JSON.stringify({ content: [{ type: "text", text: "hi" }] }), { status: 200 });
      if (JSON.parse(init.body).tool_choice.name === "review_result") return new Response(JSON.stringify(model === "emptyreview" ? { content: [{ type: "tool_use", name: "review_result", input: { verdict: "", fixes: [], questions: [] } }] } : REVIEW_OK), { status: 200 });
      if (JSON.parse(init.body).tool_choice.name === "summary_result") return new Response(JSON.stringify(model === "emptysummary" ? { content: [{ type: "tool_use", name: "summary_result", input: { sections: [] } }] } : SUMMARY_OK), { status: 200 });
      if (JSON.parse(init.body).tool_choice.name === "questions_result") return new Response(JSON.stringify(model === "emptyquestions" ? { content: [{ type: "tool_use", name: "questions_result", input: { questions: [] } }] } : BETTER_OK), { status: 200 });
      if (JSON.parse(init.body).tool_choice.name === "quiz_result") return new Response(JSON.stringify(model === "emptyquiz" ? { content: [{ type: "tool_use", name: "quiz_result", input: { questions: [] } }] } : QUIZ_OK), { status: 200 });
      return new Response(JSON.stringify(MODEL_OK), { status: 200 });
    }
    throw new Error("unexpected fetch " + url);
  };
  let status = 0, json = null;
  const res = { status(c) { status = c; return res; }, json(b) { json = b; return res; }, setHeader() {} };
  const origLog = console.log, origErr = console.error;
  console.log = () => {}; console.error = () => {};
  try { await handler({ method, headers, body }, res); }
  finally { console.log = origLog; console.error = origErr; global.fetch = realFetch; process.env = saved; }
  return { status, json, modelCalls };
}

(async () => {
  const errs = [];
  const expect = async (name, opts, status, calls) => {
    const r = await call(opts);
    if (r.status === status && r.modelCalls === calls) console.log("ok  ", name, `(${status})`);
    else errs.push(`${name}: got ${r.status} with ${r.modelCalls} model call(s), wanted ${status} with ${calls}. ${JSON.stringify(r.json)}`);
  };
  await expect("signed-in request with quota left reaches the model once", {}, 200, 1);
  await expect("missing sign-in configuration refuses", { env: { SUPABASE_URL: undefined } }, 503, 0);
  await expect("missing anon key refuses", { env: { SUPABASE_ANON_KEY: undefined } }, 503, 0);
  await expect("no token refuses", { headers: {} }, 401, 0);
  await expect("invalid token refuses", { auth: "bad" }, 401, 0);
  await expect("sign-in service down refuses", { auth: "down" }, 503, 0);
  await expect("sign-in service error refuses", { auth: "500" }, 503, 0);
  await expect("quota check down refuses", { quota: "down" }, 503, 0);
  await expect("quota function missing refuses", { quota: "500" }, 503, 0);
  await expect("malformed quota answer refuses", { quota: "{}" }, 503, 0);
  await expect("non-JSON quota answer refuses", { quota: "<html>" }, 503, 0);
  await expect("daily limit refuses", { quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("per-minute limit refuses", { quota: { allowed: false, reason: "minute" } }, 429, 0);
  await expect("app-wide daily cap refuses", { quota: { allowed: false, reason: "global" } }, 429, 0);
  await expect("kill switch refuses", { env: { AI_DISABLED: "true" } }, 503, 0);
  await expect("no API key refuses", { env: { ANTHROPIC_API_KEY: undefined } }, 501, 0);
  await expect("anonymous dev flag is ignored in production", { env: { ALLOW_ANONYMOUS_AI: "true" }, headers: {} }, 401, 0);
  await expect("anonymous dev flag is ignored on preview deploys", { env: { ALLOW_ANONYMOUS_AI: "true", VERCEL_ENV: "preview" }, headers: {} }, 401, 0);
  await expect("anonymous dev flag is ignored off Vercel", { env: { ALLOW_ANONYMOUS_AI: "true", VERCEL_ENV: undefined }, headers: {} }, 401, 0);
  await expect("anonymous dev flag works outside production", { env: { ALLOW_ANONYMOUS_AI: "true", VERCEL_ENV: "development" }, headers: {} }, 200, 1);
  await expect("a raw JSON buffer is accepted", { body: Buffer.from(JSON.stringify(GOOD_BODY)) }, 200, 1);
  await expect("malformed JSON is a 400", { body: "{not json" }, 400, 0);
  await expect("non-object body is a 400", { body: "[1,2]" }, 400, 0);
  await expect("oversized body is a 413", { body: JSON.stringify({ ...GOOD_BODY, note: "x".repeat(70000) }) }, 413, 0);
  await expect("bad thread item is a 400", { body: { ...GOOD_BODY, thread: [null] } }, 400, 0);
  await expect("empty intent is a 400", { body: { ...GOOD_BODY, intent: "  " } }, 400, 0);
  await expect("wrong field type is a 400", { body: { ...GOOD_BODY, passage: { x: 1 } } }, 400, 0);
  await expect("model timeout is a 504", { model: "timeout" }, 504, 1);
  await expect("model error is a 502", { model: "500" }, 502, 1);
  await expect("unusable model reply is a 502", { model: "notool" }, 502, 1);
  await expect("other methods are refused", { method: "DELETE" }, 405, 0);
  // practice questions (action "quiz") go through the same gates
  await expect("a signed-in quiz request reaches the model once", { body: QUIZ_BODY }, 200, 1);
  await expect("quiz without a token refuses", { body: QUIZ_BODY, headers: {} }, 401, 0);
  await expect("quiz with the quota check down refuses", { body: QUIZ_BODY, quota: "down" }, 503, 0);
  await expect("quiz over the daily limit refuses", { body: QUIZ_BODY, quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("quiz with the kill switch on refuses", { body: QUIZ_BODY, env: { AI_DISABLED: "true" } }, 503, 0);
  await expect("quiz with almost no notes is a 400", { body: { ...QUIZ_BODY, note: "too short" } }, 400, 0);
  await expect("quiz with no usable questions back is a 502", { body: QUIZ_BODY, model: "emptyquiz" }, 502, 1);
  // better recall questions (action "questions"): a whole batch is one model call and one request, behind the same gates
  await expect("a batch of recall questions reaches the model once", { body: BETTER_BODY }, 200, 1);
  await expect("recall questions without a token refuse", { body: BETTER_BODY, headers: {} }, 401, 0);
  await expect("recall questions with the quota check down refuse", { body: BETTER_BODY, quota: "down" }, 503, 0);
  await expect("recall questions over the daily limit refuse", { body: BETTER_BODY, quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("recall questions with the kill switch on refuse", { body: BETTER_BODY, env: { AI_DISABLED: "true" } }, 503, 0);
  await expect("recall questions with no passages are a 400", { body: { ...BETTER_BODY, items: [] } }, 400, 0);
  await expect("recall questions with a blank passage are a 400", { body: { ...BETTER_BODY, items: [{ passage: " ", topic: "x" }] } }, 400, 0);
  await expect("recall questions with over 20 passages are a 400", { body: { ...BETTER_BODY, items: Array(21).fill(BETTER_BODY.items[0]) } }, 400, 0);
  await expect("recall questions that come back empty are a 502", { body: BETTER_BODY, model: "emptyquestions" }, 502, 1);
  await expect("recall questions that time out are a 504", { body: BETTER_BODY, model: "timeout" }, 504, 1);
  const better = (await call({ body: BETTER_BODY })).json?.questions || [];
  if (better.length === 1 && better[0].i === 0 && better[0].a === "It's elastic.") console.log("ok   recall questions keep one per passage sent, and never one that says its own answer");
  else errs.push("recall questions shape: " + JSON.stringify(better));
  // lecture summaries (action "summary") go through the same gates, and only quotes copied from the summary are kept
  await expect("a signed-in summary request reaches the model once", { body: SUMMARY_BODY }, 200, 1);
  await expect("summary without a token refuses", { body: SUMMARY_BODY, headers: {} }, 401, 0);
  await expect("summary over the daily limit refuses", { body: SUMMARY_BODY, quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("summary with the kill switch on refuses", { body: SUMMARY_BODY, env: { AI_DISABLED: "true" } }, 503, 0);
  await expect("summary of almost nothing is a 400", { body: { ...SUMMARY_BODY, note: "too short" } }, 400, 0);
  await expect("summary with no usable sections back is a 502", { body: SUMMARY_BODY, model: "emptysummary" }, 502, 1);
  const sum = (await call({ body: SUMMARY_BODY })).json || {};
  if (sum.sections?.length === 1 && sum.sections[0].points.length === 2 && sum.key?.length === 1 && sum.key[0].quote === "splits one glucose into two pyruvate") console.log("ok   summary replies keep only real points, and only key quotes copied from them");
  else errs.push("summary shape: " + JSON.stringify(sum));
  // note reviews (action "review") go through the same gates; a fix's quote is kept only if it's copied from the note
  await expect("a signed-in review request reaches the model once", { body: REVIEW_BODY }, 200, 1);
  await expect("review without a token refuses", { body: REVIEW_BODY, headers: {} }, 401, 0);
  await expect("review over the daily limit refuses", { body: REVIEW_BODY, quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("review with the kill switch on refuses", { body: REVIEW_BODY, env: { AI_DISABLED: "true" } }, 503, 0);
  await expect("review of almost nothing is a 400", { body: { ...REVIEW_BODY, note: "too short" } }, 400, 0);
  await expect("review with nothing usable back is a 502", { body: REVIEW_BODY, model: "emptyreview" }, 502, 1);
  const rev = (await call({ body: REVIEW_BODY })).json || {};
  if (rev.strengths?.length === 1 && rev.fixes?.length === 2 && rev.fixes[0].quote === "Plant cells in pure water swell" && rev.fixes[1].quote === "" && rev.questions?.length === 1) console.log("ok   review replies keep only real points, and only quotes copied from the note");
  else errs.push("review shape: " + JSON.stringify(rev));
  const quiz = (await call({ body: QUIZ_BODY })).json.questions || [];
  if (quiz.length === 3 && quiz[1].kind === "choice" && quiz[1].choices.includes(quiz[1].a) && quiz[2].kind === "short" && !quiz[2].choices) console.log("ok   quiz replies keep only well-formed questions, and a choice question whose answer isn't an option becomes a short one");
  else errs.push("quiz shape: " + JSON.stringify(quiz));
  const health = await call({ method: "GET", env: { SUPABASE_URL: undefined } });
  if (health.status === 200 && health.json.ai === false) console.log("ok   health check reports AI off when sign-in checks are missing");
  else errs.push("health check should report ai:false without Supabase config: " + JSON.stringify(health.json));
  const good = await call({});
  if(good.json.sources?.length===1 && good.json.sources[0].quote===GOOD_BODY.passage)console.log('ok   only exact quotes from supplied source fields are returned');else errs.push('invalid source quotes were accepted');
  const shape = good.json && typeof good.json.markdown === "string" && ["insert", "answer"].includes(good.json.kind) && good.json.recall?.q;
  if (shape) console.log("ok   successful replies are validated and shaped"); else errs.push("reply shape: " + JSON.stringify(good.json));
  // ---- other providers: DeepSeek and any OpenAI-compatible host, behind exactly the same gates ----
  const DS = { AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "ds-test", ANTHROPIC_API_KEY: undefined };
  const US = { AI_PROVIDER: "openai-compatible", AI_API_KEY: "us-test", AI_BASE_URL: "https://us-host.test/v1/", AI_MODEL: "deepseek-ai/DeepSeek-V4-Flash", ANTHROPIC_API_KEY: undefined };
  await expect("deepseek: a signed-in request reaches DeepSeek once", { env: DS }, 200, 1);
  await expect("deepseek: no token refuses before any call", { env: DS, headers: {} }, 401, 0);
  await expect("deepseek: quota check down refuses", { env: DS, quota: "down" }, 503, 0);
  await expect("deepseek: over the daily limit refuses", { env: DS, quota: { allowed: false, reason: "daily" } }, 429, 0);
  await expect("deepseek: kill switch refuses", { env: { ...DS, AI_DISABLED: "true" } }, 503, 0);
  await expect("deepseek: no DeepSeek key refuses (an Anthropic key doesn't count)", { env: { ...DS, DEEPSEEK_API_KEY: undefined, ANTHROPIC_API_KEY: "sk-test" } }, 501, 0);
  await expect("deepseek: timeout is a 504", { env: DS, model: "timeout" }, 504, 1);
  await expect("deepseek: busy is a 502", { env: DS, model: "busy" }, 502, 1);
  await expect("deepseek: no tool call is a 502", { env: DS, model: "notool" }, 502, 1);
  await expect("deepseek: unreadable tool arguments are a 502", { env: DS, model: "badjson" }, 502, 1);
  await expect("deepseek: a reply in plain JSON is accepted", { env: DS, model: "plainjson" }, 200, 1);
  await expect("deepseek: practice questions work", { env: DS, body: QUIZ_BODY }, 200, 1);
  await expect("an unknown provider refuses", { env: { AI_PROVIDER: "mystery" } }, 501, 0);
  await expect("openai-compatible: a US host is called once", { env: US }, 200, 1);
  await expect("openai-compatible: without a model refuses", { env: { ...US, AI_MODEL: undefined } }, 501, 0);
  await expect("openai-compatible: an http:// address refuses", { env: { ...US, AI_BASE_URL: "http://us-host.test/v1" } }, 501, 0);
  const ds = await call({ env: DS }), dsSent = sentTo[0] || {};
  if (dsSent.url === "https://api.deepseek.com/chat/completions" && dsSent.auth === "Bearer ds-test" && dsSent.model === "deepseek-flash" && dsSent.tool === "marker_result" && dsSent.forced === "marker_result" && dsSent.system === "system") console.log("ok   deepseek gets the key as a bearer token, the default model, and the marker tool, forced");
  else errs.push("deepseek request: " + JSON.stringify(dsSent));
  const same = JSON.stringify(ds.json) === JSON.stringify((await call({})).json);
  if (same) console.log("ok   deepseek's reply is shaped exactly like Claude's"); else errs.push("deepseek reply differs: " + JSON.stringify(ds.json));
  const dsQuiz = (await call({ env: DS, body: QUIZ_BODY })).json.questions || [];
  if (dsQuiz.length === 3) console.log("ok   deepseek practice questions are cleaned the same way"); else errs.push("deepseek quiz: " + JSON.stringify(dsQuiz));
  await call({ env: { ...DS, AI_MODEL: "deepseek-v4-pro" } });
  if (sentTo[0]?.model === "deepseek-v4-pro") console.log("ok   AI_MODEL picks the DeepSeek model"); else errs.push("AI_MODEL ignored: " + JSON.stringify(sentTo[0]));
  const dsHealth = await call({ method: "GET", env: DS });
  if (dsHealth.json.ai === true && dsHealth.json.model === "deepseek-flash") console.log("ok   health check reports DeepSeek as connected"); else errs.push("deepseek health: " + JSON.stringify(dsHealth.json));
  const offHealth = await call({ method: "GET", env: { ...DS, DEEPSEEK_API_KEY: undefined } });
  if (offHealth.json.ai === false) console.log("ok   health check reports AI off when the chosen provider has no key"); else errs.push("health without key: " + JSON.stringify(offHealth.json));
  console.log(errs.length ? "\nFAILURES:\n" + errs.join("\n") : "\nALL API CHECKS PASS");
  process.exit(errs.length ? 1 : 0);
})();
