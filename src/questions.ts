/* Recall questions made on the device from a marked passage: no AI, no network, nothing stored. The same words always
   make the same question, and the question never holds its own answer. If nothing good can be made, the student is asked
   to explain the topic by its heading and the passage is only the answer.

   Shared by Recall, cram and the games (src/study.ts `recallText`, src/home/cram.ts `localQuestions`). Pure: no DOM, no
   store, so tests/questions.cjs can run it over a few hundred lecture sentences. */

export type QForm = "define" | "term" | "fact" | "why" | "then" | "formula" | "code" | "list" | "year" | "blank" | "ask" | "explain";
export interface MadeQ {
  q: string; a: string; form: QForm;
  /** The student's own words the answer comes from, and which part of them was asked for. */
  full: string; mark: [number, number] | null;
}
/** What's known about where the passage sits. Only used when the passage is too short to ask about on its own. */
export interface QContext { title?: string; heading?: string; near?: string; after?: string }

export const WORD = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’.+\-/%^=]*[\p{L}\p{M}\p{N}%]|[\p{L}\p{N}]/gu;
const wordsOf = (s: string): string[] => s.match(WORD) || [];
const clean = (s: string) => s.replace(/[\u200B\uFEFF]/g, "").replace(/\s+/g, " ").trim();
const setOf = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

/* ---------- key ideas: what an answer has to have in it ---------- */
const STOP = setOf("about above after again against along already always among another around because become becomes before being below between called comes could doing during either every example first found given gives going having inside instead itself known later least makes means might never often other others rather really result results second should since something still their there these thing things think those though three through together under until using usually where whether which while whose within without would yours");
/** Little words that carry no meaning on their own, even in a one-line answer. */
const GLUE = setOf("a an the of to in is it its and or by for on as at be are was were with from that this than then so if not no do does did has have had can will may but into onto over per via they them he she his her you your we our i who what when how why which there their because also very more most less just only such each all any some both between");
const stem = (w: string) => w.replace(/(ing|ed|es|s|ly)$/, "").slice(0, 7);
const ideaKey = (w: string) => (/\d/.test(w) ? w.toLowerCase() : stem(w.toLowerCase()));

/** The words in an answer that carry its meaning (longer words, numbers, symbols), in order, without repeats. A short
 *  answer ("ma", "gold", "supply") has none of the long words, so there its short words count. */
export function keyIdeas(answer: string) {
  const all = wordsOf(answer);
  const pick = (short: boolean) => {
    const seen = new Set<string>(), out: string[] = [];
    for (const raw of all) {
      const w = raw.toLowerCase(), num = /\d/.test(w), acronym = /^[A-Z]{2,6}$/.test(raw);
      if (!num && !acronym && (short ? GLUE.has(w) : w.length < 5 || STOP.has(w))) continue;
      const k = ideaKey(raw);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(raw);
    }
    return out.slice(0, 10);
  };
  const long = pick(false);
  if (all.length > 4 && long.length) return long;
  const short = pick(true);
  return short.length ? short : long.length ? long : all.slice(0, 1);
}

const MATHY = /[=+*/^√∑∫≤≥≈≠±×÷·→⇌²³⁰¹⁴-⁹₀-₉πθλΔσμ∞∂]/;
/** A formula or a single symbol, written the many ways people type or say it: "m a", "m*a" and "m times a" are all "ma". */
const spelled = (s: string) => s.toLowerCase()
  .replace(/\bsquared\b/g, "²").replace(/\bcubed\b/g, "³").replace(/\b(times|multiplied by)\b/g, " ").replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-")
  .replace(/\b(over|divided by)\b/g, "/").replace(/\bequals\b/g, "=").replace(/\^2/g, "²").replace(/\^3/g, "³").replace(/−|–/g, "-").replace(/[*×·]/g, " ");
const compact = (s: string) => spelled(s).replace(/[\s().,“”"]/g, "");
/** True when a run of what was typed is the formula, starting and ending on whole words ("maybe a map" isn't "ma"). */
function saysFormula(typed: string, c: string) {
  const toks = spelled(typed).split(c.includes("=") ? /\s+/ : /[\s=]+/).map(compact).filter(Boolean);
  return toks.some((_, i) => { let run = ""; for (let k = i; k < toks.length && run.length < c.length; k++) run += toks[k]; return run === c; });
}
/** How much of an answer someone's words cover. `at` says which ideas were said. */
export function matchIdeas(typed: string, answer: string) {
  const ideas = keyIdeas(answer);
  if (!ideas.length) return { ideas, hit: new Set<string>() };
  const formula = answer.length <= 60 && (MATHY.test(answer) || answer.trim().length <= 3);
  const c = compact(answer);
  if (formula && c && saysFormula(typed, c)) return { ideas, hit: new Set(ideas) };
  const said = new Set(wordsOf(typed).map(ideaKey));
  return { ideas, hit: new Set(ideas.filter(w => said.has(ideaKey(w)))) };
}

/* ---------- the rule: a question never holds its answer ---------- */
const flat = (s: string) => ` ${(s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}.,;:!?"“”'‘’()…_—–-]/gu) || []).join(" ")} `;
/** Signs that change what a formula or a line of code says. */
const SIGNS = /[=+^√∑∫≤≥≈≠±×÷·→⇌²³⁰¹⁴-⁹₀-₉πθλΔσμ∞∂<>|{}[\]]|\w\*\w|\w\/\w|\w\(|(?<=\s|^)[−-](?=\w)|−/;
const bare = (s: string) => ` ${(s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).join(" ")} `;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** True when the question says the answer word for word. */
export function holds(q: string, a: string) {
  const fa = flat(a).trim(), fq = flat(q);
  if (!fa) return true;
  if (CJK.test(a)) return fq.replace(/ /g, "").includes(fa.replace(/ /g, ""));
  // in a formula the signs count ("P(A)" is not "P(A|B)"); in words, stray ones like ** don't
  const core = a.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  return fq.includes(` ${fa} `) || (!SIGNS.test(core) && !!bare(a).trim() && bare(q).includes(bare(a)));
}
/** True when the question already says its answer: word for word, or by holding every idea in it. */
export function givesAway(q: string, a: string) {
  if (holds(q, a)) return true;
  if (SIGNS.test(a) || /^\d/.test(flat(a).trim())) return false; // for a formula or a number only the thing itself gives it away
  const ideas = keyIdeas(a);
  if (!ideas.length) return true;
  const have = new Set(wordsOf(q).map(ideaKey));
  return ideas.filter(w => have.has(ideaKey(w))).length > ideas.length * (ideas.length > 3 ? 0.67 : 0.99);
}

/* ---------- tidying a passage ---------- */
/** A note's plain text runs its headings into the next sentence ("Slide 3 If f has derivatives…"). A slide, page or
 *  lecture label like that is a heading, not part of what to learn, so it comes out of a question. A label in the
 *  middle of a sentence ("see Slide 3 for the graph") stays: it's followed by a lowercase word. */
const LABEL_WORDS = ["slides?", "page", "pg", "lecture", "lec", "chapter", "ch", "section", "sec", "paragraph", "para", "part", "week", "unit"]
  .map(w => `${w}|${w[0].toUpperCase()}${w.slice(1)}|${w.toUpperCase()}`).join("|");
// not case-insensitive as a whole: what follows a label must really start with a capital, a quote or a number
const LABEL = new RegExp(`(^|\\s)(?:${LABEL_WORDS})\\.?\\s*\\d+[a-z]?(?:\\s*(?:of|\\/)\\s*\\d+)?(?:\\s*[:.)\\-–—·|]+\\s*|\\s+(?=[A-Z“"(\\d])|\\s*$)`, "g");
export const unlabel = (s: string) => {
  let out = s.trim();
  for (let k = 0, was = ""; k < 4 && was !== out; k++) { was = out; out = out.replace(LABEL, (_, pre: string, at: number) => (at === 0 ? "" : pre)).replace(/\s+/g, " ").trim(); }
  return out;
};
const debullet = (s: string) => s.replace(/^(?:(?:it is|it's) (?:important|worth|useful|crucial|essential) (?:to )?(?:note|noting|remember|remembering|know|knowing)(?: that)?|(?:please )?(?:note|remember|recall)(?: that|:)|nb:?|important:|key point:|def(?:inition)?[.:]|(?:the )?(?:main|big|key|core) (?:idea|takeaway|concept|thing)\s*[:–—-]|(?:don['’]t forget|takeaway|summary|tip|fact|recap|reminder)\s*[:–—-]|in other words,|for example,|in fact,|basically,|so,|also,|however,|therefore,|thus,)\s+/i, "").replace(/^(?:[-–—•*▪◦‣·>]+|\(?\d{1,2}[.)]|\(?[a-z]\))\s+(?=\S)/, "").trim();
const ABBR = /(?:\b(?:e\.g|i\.e|etc|vs|v|cf|al|Dr|Mr|Mrs|Ms|Prof|St|Fig|fig|Eq|eq|No|approx|ca|Jr|Sr|Inc|Vol|pp?)|\b[A-Z](?:\.[A-Z])*)\.$/;
/** Splits a passage into sentences without breaking on "e.g.", "U.S." or "Dr.". */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/(?<=[.!?]["”’)]?)\s+(?=[\p{Lu}\p{N}"“(¿¡[-])|(?<=[。！？])|\n+/u)) {
    const last = out[out.length - 1];
    if (last && ABBR.test(last)) out[out.length - 1] = `${last} ${part}`;
    else if (part?.trim()) out.push(part.trim());
  }
  return out;
}
const noStop = (s: string) => s.replace(/[\s.。,;:]+$/, (m, at: number) => (/(?:\betc|\.[A-Z])$/.test(s.slice(0, at)) && m[0] === "." ? "." : ""));

/* ---------- the student's words inside a question ---------- */
const DET = setOf("the a an this that these those some many most all each every our its their both one two three four five six seven eight nine ten several any few no");
const LOWER_NOUN = /(?:tion|sion|sis|ity|ment|ness|ism|ics|logy|ance|ence|ancy|ency|nomy|metry|graphy|ture|gen|ide|ine|ase|osis|ium|ion|phyll|cy|age|ship|hood|ure|ing|ive|al|ic|ary|ous|ed|ory|ly)$/;
const COMMON = setOf("price demand supply energy water heat light force mass work power velocity speed cell cells enzyme enzymes gene genes protein proteins membrane memory data code function functions price prices trade money tax taxes labor capital land wealth value utility cost costs profit interest market markets law laws war peace culture class race gender art music plants animals bacteria viruses atoms ions acids bases metals gases liquids solids blood oxygen carbon opportunity fixed variable marginal total average net gross real nominal short long high low free binary linear static dynamic potential kinetic deep big small negative positive natural stack queue array tree graph loop recursion working active passive sound sleep stress climate weather soil rocks waves stars planets people students firms consumers producers buyers sellers workers voters judges insulin myelin hemoglobin glucose keratin melatonin merge hash radius vectors matrix graphs insects birds mammals neurons muscles bones hormones antibodies antigens lipids sugar sugars starch rising falling red white blue green black irony metaphor simile satire tone current voltage resistance entropy inertia friction gravity momentum torque habeas hubris pathos ethos logos plot theme setting");
const NAMES = setOf("taylor maclaurin fourier euler newton gauss hilbert hooke ohm boyle charles nash pareto laplace lagrange riemann bayes bernoulli poisson turing planck bohr krebs calvin golgi gini phillips laffer doppler hubble maxwell lorentz fermi pascal broca wernicke stern kepler dalton lewis simpson green stokes dijkstra huffman mendel java python china france germany russia rome paris europe africa asia india japan egypt greece spain england britain congress parliament git linux unix");
const verbish = (w: string) => { const l = w.toLowerCase().replace(/[^a-z]/g, ""); return ASK.has(l) || INTRANS.has(l) || CLAUSE.has(l) || /(?:ed)$/.test(l) || /^(?:said|wrote|thought|saw|felt|became|began|went|came|gave|took|ran|fell|rose|won|lost|goes|says|gives|takes|has|had|of)$/.test(l); };
/** Drops a sentence's opening capital when it's only there because the word came first. When it could be a name, it stays. */
function mid(s: string, plural = false) {
  const m = s.match(/^(\p{Lu}[\p{Ll}\p{M}’'-]+|A(?= ))(\s+\S+)?/u);
  if (!m) return s;
  const w = m[1].toLowerCase(), next = (m[2] || "").trim();
  const lower = () => s[0].toLowerCase() + s.slice(1);
  if (DET.has(w) || COMMON.has(w)) return lower();
  if (/^\p{Lu}|\.$/u.test(next)) return s; // Marshall Plan, Napoleon Bonaparte
  // "Covalent bonds", "Consumer surplus": the first of two plain words is a name only if it's somebody's
  if (/^\p{Ll}/u.test(next) && !/['’]s?$|(?:ian|ean|ish|ese|ov|sky|ski)$/.test(w) && !NAMES.has(w) && !verbish(next)) return lower();
  return LOWER_NOUN.test(w) || (plural && /(?:s|ia|ae|i)$/.test(w)) ? lower() : s;
}
const PERSON = /\b(?:president|king|queen|emperor|empress|pharaoh|general|leader|philosopher|physicist|chemist|biologist|economist|mathematician|scientist|writer|author|poet|painter|composer|inventor|explorer|activist|lawyer|judge|minister|chancellor|dictator|reformer|theologian|priest|pope|senator|governor|psychologist|sociologist|historian|astronomer|engineer|doctor|nurse|woman|man|founder|pioneer)\b/i;

/* ---------- verbs ---------- */
// base form, past tense when it isn't regular
const VERBS: Record<string, string> = Object.fromEntries((
  "measure describe represent explain produce convert require contain involve include:- provide regulate control increase decrease reduce raise lower store transport carry:carried allow prevent protect break:broke bind:bound attach release absorb create form generate determine predict state show:showed " +
  "indicate compare combine cause affect trigger activate inhibit block stimulate maintain support connect link separate divide convey encode assemble direct replace remove add transfer transmit catalyze synthesize digest filter pump detect express define specify assume imply:implied ensure guarantee " +
  "minimize maximize equal:- return sort search map track limit restrict expand shift divide multiply:multiplied abolish establish end begin:began ban grant tax unite spread:spread found invade defeat sign lead:led favor oppose promote encourage discourage emphasize argue claim propose introduce reject reveal eat:ate make:made hold:held erode kill lack pair process sell:sold buy:bought cover face follow surround line coat engulf resist attack distribute insulate dissociate:- judge:- organize ignore lack accelerate advocate depict portray illustrate invent discover say:said resemble write:wrote paint compose publish crown converge diverge " +
  "build:built send:sent use win:won lose:lost teach:taught help enable help mark reflect capture summarize influence shape drive:drove power supply:supplied improve weaken strengthen slow speed:sped cool heat warm dissolve oxidize reduce donate accept share attract repel split:split join fuse signal secrete symbolize symbolise signify neutralize neutralise organise minimise maximise catalyse synthesise oxidise summarise emphasise favour evoke foreshadow"
).split(" ").map(v => { const [b, p] = v.split(":"); return [b, p && p !== "-" ? p : b.endsWith("e") ? b + "d" : /[^aeiou]y$/.test(b) ? b.slice(0, -1) + "ied" : /^(stop|transfer|ban|map|control|transmit)$/.test(b) ? b + b.slice(-1) + "ed" : b + "ed"]; }));
const third = (b: string) => (/(?:s|sh|ch|x|z|o)$/.test(b) ? b + "es" : /[^aeiou]y$/.test(b) ? b.slice(0, -1) + "ies" : b + "s");
/** How each spelling of a verb is asked about: "measures" is "does … measure". */
const ASK = new Map<string, { aux: string; base: string }>();
for (const [b, past] of Object.entries(VERBS)) {
  ASK.set(b, { aux: "do", base: b });
  ASK.set(third(b), { aux: "does", base: b });
  if (past !== b) ASK.set(past, { aux: "did", base: b });
}
/** Verbs with nothing after them, asked about with "when". */
const INTRANS = new Map<string, { aux: string; base: string }>();
for (const b of "occur happen rise fall grow shrink melt freeze boil evaporate condense converge diverge contract relax fire die survive collapse shift expand crash fail".split(" ")) { INTRANS.set(b, { aux: "do", base: b }); INTRANS.set(third(b), { aux: "does", base: b }); INTRANS.set(b === "occur" ? "occurred" : b.endsWith("e") ? b + "d" : b + "ed", { aux: "did", base: b }); }
// verbs with a small word after them: "leads to", "refers to", "consists of"
const PHRASAL: [RegExp, string, string][] = [
  [/^(?:leads|refers|contributes|corresponds|relates|belongs|responds|applies|adds up|amounts) to$/, "does", ""], [/^(?:lead|refer|contribute|correspond|relate|belong|respond|apply) to$/, "do", ""], [/^(?:led|referred|contributed|responded) to$/, "did", ""],
  [/^results in$/, "does", ""], [/^result in$/, "do", ""], [/^resulted in$/, "did", ""], [/^(?:consists|depends) (?:of|on)$/, "does", ""], [/^(?:consist|depend) (?:of|on)$/, "do", ""], [/^consisted of$/, "did", ""],
  [/^relies on$/, "does", ""], [/^rely on$/, "do", ""], [/^(?:focuses|acts|operates) (?:on|as)$/, "does", ""], [/^(?:focus|act|operate) (?:on|as)$/, "do", ""], [/^stands for$/, "does", ""], [/^accounts for$/, "does", ""], [/^turns into$/, "does", ""]
];
const PBASE: Record<string, string> = { leads: "lead", led: "lead", refers: "refer", referred: "refer", contributes: "contribute", contributed: "contribute", corresponds: "correspond", relates: "relate", belongs: "belong", responds: "respond", responded: "respond", applies: "apply", amounts: "amount", results: "result", resulted: "result", consists: "consist", consisted: "consist", depends: "depend", relies: "rely", focuses: "focus", acts: "act", operates: "operate", stands: "stand", accounts: "account", turns: "turn" };
const COPULA = /^(?:is|are|was|were)$/;
// words that can't be inside a simple subject: a clause has started, or the sentence opened on something else
const CLAUSE = setOf("that which who whom whose where when while because if although though since unless until and but so or nor as is are was were be been being has have had can could will would should may might must do does did not than then thus hence therefore however during after before in on at by for from with without between among through under over according despite given using let suppose consider note remember see to");
const OPEN = setOf("of in between for from at on under over with within to");
const PRONOUN = /^(?:it|this|that|these|those|they|he|she|we|i|you|there|here|such|its|their|his|her|one|both|each|some|others?|another)\b/i;
const VAGUE = /^(?:it|this|that|they|he|she|these|those)\b/i;

interface Cut { subj: string; verb: string; aux: string; base: string; rest: string; at: number }
/** Splits "Subject verb rest" when it can be sure where the subject ends. Null for anything it can't read. */
function cut(s: string): Cut | null {
  const toks = [...s.matchAll(/\S+/g)];
  if (PRONOUN.test(s) && !/^(?:(?:this|that|these|those|each|such|some) )/i.test(s)) return null;
  for (let i = 1; i < Math.min(toks.length - 1, 11); i++) {
    const w = toks[i][0].toLowerCase(), nx = toks[i + 1][0].toLowerCase().replace(/[^\p{L}]/gu, "");
    const subj = s.slice(0, toks[i].index).trim();
    const from = (k: number) => ({ at: toks[k].index!, rest: s.slice(toks[k].index!) });
    if (COPULA.test(w)) return subject(subj) ? { subj, verb: w, aux: w, base: "", ...from(i + 1) } : null;
    const two = `${w} ${nx}`, ph = PHRASAL.find(([re]) => re.test(two));
    if (ph && toks[i + 2]) return subject(subj) ? { subj, verb: two, aux: ph[1], base: `${PBASE[w] || w} ${nx}`, ...from(i + 2) } : null;
    if (/^\p{Lu}/u.test(toks[i][0])) continue; // "The Mean Value Theorem": part of a name
    if (/^means?$/.test(w)) return subject(subj) ? { subj, verb: w, aux: w === "means" ? "does" : "do", base: "mean", ...from(i + 1) } : null;
    const v = ASK.get(w);
    // "increases", "forms" and "measures" are nouns too: what comes next has to read like an object, not another verb
    const vn = ASK.get(nx);
    if (v && !/^(?!(?:family|supply|assembly|anomaly|monopoly|butterfly|only|early|daily|monthly|yearly|elderly)$)[a-z]{3,}ly$/.test(nx) && !(vn && (v.aux !== "do" || vn.aux !== "do")) && !COPULA.test(nx) && !/^(?:of|has|have|can|will|may|must|to|from|by|and|or|with|in|at|on|for|when|whenever|if|across|as|until|because|over|under|between|during|through|into|onto|around|toward|towards|along|before|after|while|right|left|faster|slower|more|less|rapidly|slowly|quickly|along|up|down|out|away|together|him|himself|herself|itself|themselves|themself)$/.test(nx) && subject(subj)) {
      const plural = /s$/i.test(toks[i - 1][0]) && !/(?:ss|us|is)$/i.test(toks[i - 1][0]);
      if (v.aux === "do" && !plural && !/\band\b/.test(subj)) continue; // "the enzyme control": a noun, not a verb
      if (v.aux === "does" && plural && !/^(?:the|a|an)\s/i.test(subj)) continue;
      if (/(?:ed|de|ound|ut)$/.test(w) && v.aux === "did" && /^(?:the|a|an|\S+)$/i.test(subj) && DET.has(subj.toLowerCase())) continue;
      return { subj, verb: w, aux: v.aux, base: v.base, ...from(i + 1) };
    }
    if (CLAUSE.has(w) && !OPEN.has(w)) return null;
  }
  return null;
}
function subject(s: string) {
  const ws = s.split(/\s+/);
  if (!ws.length || ws.length > 10 || /[,;:=]$|["“”]$/.test(s) && !/^["“].*["”]$/.test(s)) return false;
  if (/[,;]/.test(s) || CLAUSE.has(ws[0].toLowerCase()) || VAGUE.test(s) || /^(?:not|only|even|also|finally|first|second|third|next|then|thus|hence|today|now|when|how|why|what|where|usually|often|generally|here|there)$/i.test(ws[0])) return false;
  return !(ws.length === 1 && DET.has(ws[0].toLowerCase()));
}

/* ---------- picking the word to leave out ---------- */
const FILLER = new Set([...STOP, ...GLUE, ...setOf("important importance different difference various several certain specific particular general generally special common commonly major main minor large larger small smaller great greater high higher low lower long longer short shorter good better best worse many much few fewer new old same similar simple simply complex single whole entire full early late quick quickly slow slowly almost nearly about around across toward towards mostly mainly especially particularly eventually finally actually basically essentially typically normally sometimes however therefore although despite moreover furthermore whereas unless except including include includes included contain contains involve involves involved require requires required cause causes caused lead leads leading allow allows allowing happen happens occur occurs occurred start starts started begin begins began ended turn turns turned take takes taken taking make making made keep keeps kept give given show shows shown seen look looks need needs needed want wants help helps helped move moves moved moving work works worked used uses useful become became form forms formed produce produces produced increase increases increased increasing decrease decreases decreased change changes changed changing remain remains stay stays depend depends based refer refers describe describes described define defined defines measure measures measured explain explains represent represents number numbers amount amounts part parts type types kind kinds piece pieces way ways time times place places people person cannot someone anyone everyone everything anything nothing point points side sides case cases example examples idea ideas fact facts reason reasons step steps process processes phase phases system systems area areas group groups level levels state states thing things student students professor lecture chapter slide notes class total amount able likely possible impossible necessary enough little next last previous following across every itself themselves himself another towards upon among whole today tomorrow yesterday year years day days hour hours minute minutes")]);
const FOREIGN_FILLER = setOf("para como esta este estos estas entre desde hasta sobre donde cuando porque también pero más muy todo todos otra otros puede pueden tiene tienen hacia según durante están dans avec pour sont cette leurs leur elle elles nous vous mais plus très tout tous comme entre depuis pendant être avoir peut peuvent aussi après avant sous vers chez alors donc nicht eine einer eines einem einen wird werden durch wurde wurden haben sind auch oder aber wenn weil über unter zwischen nach beim ihre ihrer seine seiner diese dieser dieses kann können quando quella quello questo questa sono della delle degli dello nella nelle anche molto essere hanno então também pela pelo pelos pelas uma umas mais muito onde seus suas ainda");
/** Endings that mark a word as a term someone would be tested on. */
const TERM_END = /(?:tion|sion|sis|ity|ism|ase|ose|gen|phyll|plasm|some|cyte|chondri(?:a|on)|logy|nomy|metry|lysis|genesis|ium|ide|ate|ine|phil|phobic|troph|derm|ance|ence|eme|ary|oid)s?$/i;
interface Term { text: string; at: number; score: number }
/** Every word, name or figure in a sentence worth asking for, best first. */
export function terms(s: string): Term[] {
  const out: Term[] = [];
  const low = s.toLowerCase(), n = s.length;
  const add = (text: string, at: number, score: number) => {
    const t = text.replace(/[.,;:]+$/, "");
    if (!t || /[_]{3}/.test(t)) return;
    // the later in the sentence, the more there is to go on before the gap
    out.push({ text: t, at, score: score + (at / n) * 1.6 - (at === 0 ? 0.6 : 0) });
  };
  // O(n log n), f(x): kept in one piece
  for (const m of s.matchAll(/\b[A-Za-z]+\([^()]*\)/g)) add(m[0], m.index!, 9);
  // "travels faster in water than in air", "thinnest under the oceans": the comparison is the point
  const than = s.match(/\b((?:more|less|fewer|[a-z]{3,}er)(?<!\b(?:other|rather|whether|never|either|number|water|order|power|over|under|after|ever|matter|layer|former|latter|together|larger number)))\b(?=(?:\s+\S+){0,5}\s+than\b)/) || s.match(/\b([a-z]{4,}est)(?<!\b(?:interest|harvest|forest|request|protest|contest|arrest|digest|conquest|invest|suggest|honest|modest|latest))\b(?=\s+(?:in|under|at|on|of|when|near|for))/);
  if (than && !/\b(?:more|less)$/.test(than[1])) add(than[1], than.index!, 7);
  const named: [number, number][] = [];
  // names of more than one word: Treaty of Versailles, Marshall Plan
  for (const m of s.matchAll(/(?<![\p{L}\p{N}])(?:\d+(?:st|nd|rd|th)|\p{Lu}[\p{L}\p{M}'’-]+)(?:\s+(?:(?:of|de|the|and)\s+(?:the\s+)?)?\p{Lu}[\p{L}\p{M}'’-]+)+/gu)) {
    let t = m[0], at = m.index!;
    const lead = t.match(/^(?:The|A|An|In|On|At|By|After|Before|During|When|While|If|Under|From|With|For|But|And|Because|Since|La|Le|Les|El|Los|Las|Il|Die|Der|Das|O|Os|As)\s+/);
    if (lead) { t = t.slice(lead[0].length); at += lead[0].length; }
    if (t.split(/\s+/).length > 5 || /['’]s$/.test(t)) continue;
    if (/\s/.test(t)) named.push([at, at + t.length]);
    add(t, at, /\s/.test(t) ? 9.5 : 5);
  }
  for (const m of s.matchAll(/(?:(?<=\s)[-−])?\d[\d,.]*(?:\s?[×x]\s?10[⁰¹²³⁴-⁹⁻]+)?(?:\s?(?:%|percent|million|billion|trillion|°C|°F|km\/s|m\/s²?|km|kg|nm|mV|kJ|J|ATP|bits?|bytes?)(?![\p{L}\/]))?/gu)) {
    if (/[\p{L}_^]/u.test(s[m.index! - 1] || " ") || /[\p{L}⁰-⁹²³¹/]/u.test(s[m.index! + m[0].length] || " ")) continue;
    const t = m[0].replace(/[.,]+$/, "");
    add(t, m.index!, /^\d$/.test(t) ? 2.5 : 6);
  }
  const pred = s.match(/\b(?:is|are|was|were)\s+(?:not\s+|\w+ly\s+)?([\p{L}-]{4,})[.!]?$/u), lead = ENGLISH.test(s) ? s.match(/^(?:In|At|On|During|Under|For|By|After|Before|With)\s[^,]{2,60},\s/)?.[0].length || 0 : 0;
  const latin = !CJK.test(s);
  if (latin) for (const m of s.matchAll(/[\p{L}\p{M}][\p{L}\p{M}\p{N}'’-]*/gu)) {
    const w = m[0], lw = w.toLowerCase().replace(/['’]s$/, "");
    if (/n['’]t$/.test(lw) || named.some(([a, b]) => m.index! >= a && m.index! < b)) continue;
    const acronym = /^(?=.*[A-Z].*[A-Z])[A-Z][A-Za-z0-9-]{1,7}$/.test(w);
    if (!acronym && (lw.length < 4 || FILLER.has(lw) || FOREIGN_FILLER.has(lw) || /(?:ly)$/.test(lw))) continue;
    const name = /^\p{Lu}/u.test(w) && m.index! > 0 && !/[.!?]\s*$/.test(s.slice(0, m.index));
    const verb = ASK.has(lw) || /(?:ing|ed|ize|izes)$/.test(lw);
    if (/['’]s$/.test(w)) continue; // "the _____'s crust" reads badly
    add(w, m.index!, Math.min(lw.length, 13) * 0.42 + (TERM_END.test(lw) ? 2.2 : 0) + (acronym ? 3.5 : 0) + (name ? 2.4 : 0) + (w.includes("-") ? 0.8 : 0) - (verb ? 3 : 0) + (pred && m.index === pred.index! + pred[0].lastIndexOf(pred[1]) ? 3 : 0) - (m.index! < lead ? 2.5 : 0));
  } else for (const w of segments(s)) if (w.text.length >= 2 || /\p{Script=Han}/u.test(w.text) && w.text.length > 1) add(w.text, w.at, Math.min(w.text.length, 6) + (/^\p{Script=Hiragana}+$/u.test(w.text) ? -5 : 0));
  // a word said twice, or whose close relation is in the sentence too, would be given away by the rest of it
  const ok = out.filter(t => {
    const rest = low.slice(0, t.at) + " _____ " + low.slice(t.at + t.text.length);
    if (givesAway(rest, t.text)) return false;
    const root = t.text.toLowerCase().slice(0, 6);
    return !/^\p{L}{6}/u.test(root) || CJK.test(root) || !wordsOf(rest).some(w => w.startsWith(root));
  });
  return ok.sort((a, b) => b.score - a.score || a.at - b.at);
}
function segments(s: string): { text: string; at: number }[] {
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => { segment(s: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }> } }).Segmenter;
    if (Seg) return [...new Seg(undefined, { granularity: "word" }).segment(s)].filter(x => x.isWordLike).map(x => ({ text: x.segment, at: x.index }));
  } catch { /* fall through */ }
  return [...s.matchAll(/[\p{Script=Han}\p{Script=Katakana}]{2,6}/gu)].map(m => ({ text: m[0], at: m.index! }));
}

const ENGLISH = /\b(?:the|is|are|was|were|of|and|that|with|has|have|can|for|by|which|it|be|does|not|into|from|to|at)\b/i;
export const GAP = "_____";
/** Leaves `[at, end)` out of a sentence. "an _____" would give away a vowel, so the article covers both. */
export function gapAt(s: string, at: number, end: number) {
  const lead = s.slice(0, at);
  return (ENGLISH.test(s) ? lead.replace(/\b(a|A)n? $/, "$1(n) ") : lead) + GAP + s.slice(end);
}
const MAX_Q = 210;
/** Keeps a long sentence to the part around its gap, cut where a clause starts so it still reads. */
function around(s: string) {
  if (s.length <= MAX_Q - 40) return s;
  const g = s.indexOf(GAP), room = MAX_Q - 50;
  let from = 0, to = s.length;
  const cuts = [...s.matchAll(/[,;:—–]\s+|\s+(?=(?:and|but|which|that|because|while|where|so|when|whereas)\s)/g)].map(m => m.index! + m[0].length);
  const before = cuts.filter(c => c <= g && g - c < room * 0.75 && g - c > 20), after = cuts.filter(c => c > g + GAP.length + 12);
  if (g > room * 0.6) from = before[0] ?? s.lastIndexOf(" ", Math.max(0, g - Math.round(room * 0.6))) + 1;
  if (to - from > room) { const fit = after.filter(c => c - from <= room); to = fit.length ? fit[fit.length - 1] : s.lastIndexOf(" ", from + room); if (to <= g + GAP.length) to = Math.min(s.length, g + GAP.length + 1); }
  return `${from ? "…" : ""}${s.slice(from, to).replace(/[\s,;:—–]+$/, "")}${to < s.length ? "…" : ""}`;
}
const quoted = (s: string) => `“${s.replace(/[“”]/g, "'").replace(/^"([^"]*)"$/, "$1").replace(/"/g, "'")}”`;

/* ---------- the forms, each tried on one sentence ---------- */
type Try = { q: string; a: string; form: QForm; rank: number };
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const isWord = (s: string) => /[\p{L}\p{N}]/u.test(s);

const FORMULA = /^(.*?)([^\s=<>≤≥≈,;:“”"]+(?:\s*[+\-−*/×·^]\s*[^\s=<>≤≥≈,;:“”"]+)*)\s*(=|≈|≤|≥)\s*(.+)$/u;
const symbolic = (s: string) => /[\d+\-−*/×·^√∑Σ∫²³πθλΔσμ∞∂()|]/.test(s) || /^\p{L}{1,3}[₀-₉]?$/u.test(s) || /^(?:sin|cos|tan|log|ln|lim|exp|max|min)\b/.test(s);
const looksCode = (s: string) => (/(?:\w\(|=|\{|\+\+|--).*[{};]\s*$|=>\s*\S+[;)]|\bfunction\s*\w*\s*\(.*\{|\breturn\s+\S+\s*;|\bdef\s+\w+\s*\(|\b(?:const|let|var|int|float|String|double)\s+\w+\s*=|\bprintf?\s*\(|\bconsole\.|^(?:import|from)\s+\w+(?:\s+import\b|;|$)|^#include|\bfor\s*\(.*;|\bwhile\s*\(|\bSELECT\b.*\bFROM\b|==|&&|\|\|/.test(s)) && !/[a-z]{3,} [a-z]{3,} [a-z]{3,} [a-z]{3,} [a-z]{3,}/.test(s);

function code(s: string): Try[] {
  const out: Try[] = [], ask = (at: number, len: number) => out.push({ q: `What's missing from this code? ${quoted(around(gapAt(s, at, at + len)))}`, a: s.slice(at, at + len), form: "code", rank: 9 });
  const spots = [/\breturn\s+([^;}]+)/, /\b(?:while|if|elif)\s*\(?\s*([^;){:]+)/, /\bFROM\s+(\w+)/, /\bWHERE\s+([^;]+)/, /\bfor\s*\([^;]*;\s*([^;]+);/, /\bfor\s+\w+\s+in\s+([^:{]+)/, /[^=!<>]=>?\s*([^=;{]+?)\s*;?$/, /\bdef\s+(\w+)/, /\bfunction\s+(\w+)/];
  for (const re of spots) { const m = s.match(re); if (m && m[1].trim()) { const t = m[1].trim(); ask(s.indexOf(t, m.index! + m[0].indexOf(m[1])), t.length); } }
  const KEY = /^(?:const|let|var|def|function|return|for|while|int|float|void|public|static|class|import|from|print|console|if|else|elif|SELECT|FROM|WHERE|new|this|self|string|bool)$/;
  for (const re of [/(?<=\.)[A-Za-z_]\w{2,}/g, /[A-Za-z_]\w{2,}/g]) for (const m of s.matchAll(re)) if (!KEY.test(m[0]) && !FILLER.has(m[0].toLowerCase())) ask(m.index!, m[0].length);
  return out;
}
function formula(s: string): Try[] {
  // a chain: DNA → RNA → protein
  const steps = noStop(s).split(/\s+(?:→|⟶|->|-->|=>)\s+/);
  if (steps.length >= 3 && steps.every(x => x.trim() && x.length <= 60)) {
    const at = s.indexOf(steps[1], steps[0].length);
    return [{ q: `Which step is missing? ${quoted(gapAt(noStop(s), at, at + steps[1].length))}`, a: steps[1], form: "list", rank: 9 }];
  }
  // a reaction, or notes in arrows: "low blood sugar → glucagon"
  const arrow = s.match(/^(.*?)\s+(→|⟶|⇌|->|-->|=>)\s+(.+)$/) || s.match(/^([A-Z0-9][A-Za-z0-9₀-₉+() ]*)(→|⇌)([A-Z0-9][A-Za-z0-9₀-₉+() ]*)$/);
  if (arrow && !/\blim\b|∑|∫/.test(arrow[1]) && !/→|⟶|⇌|->/.test(arrow[3]) && arrow[1].trim() && arrow[3].trim()) {
    const [, l, op, r] = arrow, chem = /[A-Z][a-z]?\d*(?:[₀-₉]|\b).*\+|[A-Z][a-z]?[₂-₉2-9]/.test(l);
    const end = noStop(chem ? r.replace(/(?:,|\s+(?=[a-z]{2,}\b)).*$/, "") || r : r);
    if (!chem && /[=:]/.test(l)) return [{ q: `Finish this: ${l.trim()} ${op} ${GAP}`, a: end, form: "formula", rank: 8 }];
    return chem
      ? [{ q: `Finish this reaction: ${l.trim()} ${op} ${GAP}`, a: end, form: "formula", rank: 10 }]
      : [{ q: `What does this lead to? ${quoted(l.trim())}`, a: end, form: "then", rank: 8 }, { q: `What leads to this? ${quoted(end)}`, a: l.trim(), form: "then", rank: 7 }];
  }
  const m = s.match(FORMULA);
  if (!m) return [];
  const left = m[2].trim();
  // where the maths stops and the words start again: "F = ma, where m is mass", "y = mx + b is a line"
  const stop = m[4].match(/^(.+?)(?:[,;](?!\d)\s|\s+(?:where|when|if|for|is|are|which|so|and|with|gives|means|because|by|in|as|since|then|provided)\b|\s*\((?=[a-z]+ [a-z]+)|[.](?:\s|$)|$)/u);
  let right = noStop((stop?.[1] || m[4]).trim());
  if (!right || right.length > 70 || !(symbolic(left) || symbolic(right))) return [];
  // a = b = c: ask for the last step
  const eq = right.lastIndexOf(" = "); let lead = "";
  if (eq > 0) { lead = right.slice(0, eq + 3); right = right.slice(eq + 3); }
  const lAt = m[1].length + m[0].slice(m[1].length).indexOf(left), rAt = s.indexOf(lead + right, lAt + left.length) + lead.length;
  const out: Try[] = [];
  const frame = (g: string) => (/[\p{L}]{4}/u.test(m[1]) || /[\p{L}]{4}/u.test(s.slice(rAt + right.length)) ? `Finish the formula: ${quoted(around(noStop(g)))}` : `Finish the formula: ${noStop(g)}`);
  // when what's after the maths explains its symbols, that stays; it's the way in
  out.push({ q: frame(gapAt(s, rAt, rAt + right.length)), a: right, form: "formula", rank: 10 });
  if (!lead) out.push({ q: `${frame(s.slice(0, lAt) + GAP + s.slice(lAt + left.length))}`, a: left, form: "formula", rank: 9 });
  return out;
}

const LISTY = /\b(?:include|includes|are|were|is|consists? of|such as|types?|kinds?|parts?|stages?|steps?|phases?|causes?|factors?|components?|branches|layers?|states?|principles?|functions?|elements?|features?|characteristics?|properties|examples?)\b/i;
function list(s: string): Try[] {
  const out: Try[] = [];
  const hide = (at: number, item: string, rank: number) => {
    const ws = item.split(/\s+/);
    if (ws.length > 7 || item.length < 2 || !isWord(item) || /^(?:which|who|where|when|and|or|but|however|such|although|because|if|so|then|e\.g|i\.e|etc|the capital|especially|including|not|in|on|at|for|by|with|from|to|a|as|while|meaning|called|known)\b/i.test(item)) return;
    out.push({ q: `Which one is missing? ${quoted(around(gapAt(noStop(s), at, at + item.length)))}`, a: item, form: "list", rank });
  };
  // 1) … 2) … 3) … or (a) … (b) …
  const nums = [...s.matchAll(/(?:^|\s)\(?([1-9]|[a-e])[.)]\s+/g)];
  if (nums.length >= 3) {
    const k = 1, at = nums[k].index! + nums[k][0].length, item = noStop(s.slice(at, nums[k + 1].index).trim());
    hide(at, item, 8.6);
    if (out.length) return out;
  }
  for (const sep of [";", ","]) {
    // the middle ones only: they have a comma on both sides, so there's no guessing where they start or stop
    const colon = s.match(/^[^:]{3,90}:\s+(?=\S)/);
    if (sep === ";" && !colon) continue;
    const start = colon ? colon[0].length : 0;
    const body = noStop(s).slice(start), parts: { t: string; at: number }[] = [];
    let at = start;
    for (const p of body.split(sep)) { const lead = p.length - p.trimStart().length; parts.push({ t: p.trim(), at: at + lead }); at += p.length + 1; }
    const lastAnd = parts[parts.length - 1]?.t.match(/^(.*\S)?\s*(?:\b(?:and|or)|&)\s+(\S.*)$/i);
    if (!lastAnd && !(colon && parts.length >= 3)) continue;
    const inner = parts.slice(1, -1).map(p => ({ ...p }));
    if (lastAnd?.[1] && !/\s(?:is|are|has|have|was|were)\s/.test(` ${lastAnd[1]} `)) inner.push({ t: lastAnd[1], at: parts[parts.length - 1].at }); // "igneous, sedimentary and metamorphic"
    if (colon && parts.length >= 2) inner.push({ t: parts[0].t, at: parts[0].at });
    const size = parts.length + (lastAnd?.[1] ? 1 : 0);
    if (size < 3 || !inner.length || inner.some(p => p.t.split(/\s+/).length > 8)) continue;
    const strong = !!colon || LISTY.test(s.slice(0, parts[1]?.at || 0));
    const best = [...inner].sort((a, b) => (terms(b.t)[0]?.score || 0) - (terms(a.t)[0]?.score || 0) || a.at - b.at);
    for (const p of best) hide(p.at, p.t, strong ? 8.5 : inner.every(x => x.t.split(/\s+/).length <= 3) ? 6 : 4.6);
    if (out.length) break;
  }
  return out;
}

const SPLIT_BECAUSE = /^(.{8,}?),?\s+(?:because(?! of\b)|since(?=\s+(?:it|they|the|there|we|its|their|each|most|all|no)\b)|due to the fact that)\s+(.{6,})$/i;
function cause(s0: string): Try[] {
  const s = noStop(s0), out: Try[] = [];
  let m = s.match(/^(?:because|since(?!\s+\d))\s+([^,]{6,}),\s+(.{8,})$/i);
  if (m && !VAGUE.test(m[2])) out.push({ q: `Why? ${quoted(cap(m[2]) + ".")}`, a: /^of /.test(m[1]) ? `because ${m[1]}` : m[1], form: "why", rank: 9 });
  m = s.match(SPLIT_BECAUSE);
  if (m) m[1] = m[1].replace(/,?\s+(?:partly|mainly|largely|mostly|simply|chiefly)$/i, "");
  if (m && !/^(?:this|that|it) (?:is|happens|occurs|works)$/i.test(m[1]) && !/\b(?:not|just|only|perhaps|is|are|was|were)$/i.test(m[1])) out.push({ q: `Why? ${quoted(m[1] + ".")}`, a: m[2], form: "why", rank: 9 });
  m = s.match(/^(.{8,}?)\s+(?:because of|due to|owing to|thanks to)\s+(.{4,})$/i);
  if (m && !/\b(?:is|are|was|were)\b/.test(m[2])) out.push(/\b(?:is|are|was|were)$/.test(m[1]) ? { q: `What's the cause? ${quoted(`${m[1]} due to ${GAP}`)}`, a: m[2], form: "why", rank: 8.8 } : { q: `Why? ${quoted(m[1] + ".")}`, a: `because of ${m[2]}`, form: "why", rank: 8.8 });
  m = s.match(/^(if|when|whenever|as|once)\s+([^,]{4,}),\s+(?:then\s+)?(.{6,})$/i);
  if (m && !/^(?:a result|well|such|expected|mentioned|we|you|noted|shown|discussed)\b/i.test(m[2])) out.push({ q: `What happens ${m[1].toLowerCase()} ${midClause(m[2])}?`, a: m[3], form: "then", rank: 8.9 });
  m = s.match(/^(.{10,}?)(?:,\s+so\s+(?!that\b)|[;,.]?\s+(?:therefore|consequently|thus|hence|as a result),?\s+|,\s+which (?:means|causes|leads to|results in)\s+)(.{8,})$/i);
  if (m && !VAGUE.test(m[1])) out.push({ q: `What follows from this? ${quoted(m[1].replace(/[;,]$/, "") + ".")}`, a: m[2], form: "then", rank: 8.7 });
  m = s.match(/^(.{4,80}?)\s+(is|are|was|were)\s+(?:(?:mainly|mostly|often|usually|largely|partly)\s+)?caused by\s+(.{3,})$/i);
  if (m && subject(m[1])) out.push({ q: `What ${/s$/.test(m[2]) || m[2] === "is" || m[2] === "are" ? "causes" : "caused"} ${mid(m[1], m[2] === "are")}?`, a: m[3], form: "why", rank: 9 });
  // "Demand increases when income rises", "An experiment is valid if…", "DNA is copied during…", "It takes place in…"
  m = s.match(/^(.{3,80}?)\s+(\S+)\s+(?:(right|left|up|down|in|out|faster|slower)\s+)?((?:only\s+)?(?:when|if|whenever|as)\s+.{6,})$/i);
  if (m && subject(m[1]) && !m[1].split(/\s+/).slice(1).some(w => ASK.has(w) && ASK.get(w)!.aux !== "do")) { const v = INTRANS.get(m[2].toLowerCase()) || ASK.get(m[2].toLowerCase()); if (v) out.push({ q: `When ${v.aux} ${mid(m[1], v.aux === "do")} ${v.base}${m[3] ? " " + m[3] : ""}?`, a: m[4], form: "then", rank: 8.8 }); }
  m = s.match(/^(.{3,80}?)\s+(is|are|was|were)\s+((?:\S+\s+){0,3}?[\p{L}-]+)\s+((?:only\s+)?(?:when|if|whenever|during|before|after)\s+.{4,})$/iu);
  if (m && subject(m[1]) && !DEFINING.test(m[3]) && !NOT_KIND.test(`${m[3]} `) && !/\b(?:that|which)\b/.test(m[3])) out.push({ q: `When ${m[2]} ${mid(m[1], m[2] === "are")} ${m[3]}?`, a: m[4], form: "then", rank: 8.6 });
  m = s.match(/^(.{3,80}?)\s+(takes? place|took place|occurs?|occurred|happens?|happened)\s+((?:in|inside|within|on|at|between|near)\s+.{4,})$/i);
  if (m && subject(m[1]) && !/\d|\b(?:century|phase|stages?|steps?|years?|days?|night|spring|summer|autumn|winter|minutes?|seconds?|hours?|time|order|pairs?|response|general)\b/i.test(m[3])) {
    const v = m[2].toLowerCase(), did = /^took|ed$/.test(v), one = /^takes|s$/.test(v);
    out.push({ q: `Where ${did ? "did" : one ? "does" : "do"} ${mid(m[1], !one && !did)} ${/place/.test(v) ? "take place" : /^occ/.test(v) ? "occur" : "happen"}?`, a: m[3], form: "fact", rank: 8 });
  }
  return out;
}
const midClause = (s: string) => mid(s, true);
/** Only the first half of "divides the array, sorts each half, and merges it" or "is the loss of electrons; reduction…". */
function firstPart(rest: string) {
  let s = rest.split(/;\s|,\s+(?:while|whereas|although|though|which|but)\s/)[0];
  const next = s.match(/^(.{4,}?),\s+and\s+(?:[\p{L}-]+\s+){1,3}?([\p{L}]+)\s/u); // "…, and veins carry it back"
  if (next && s.split(",").length === 2 && (ASK.has(next[2].toLowerCase()) || COPULA.test(next[2]))) s = next[1];
  for (const m of s.matchAll(/(?:,\s+(?:and\s+|but\s+|then\s+)?|\s+and\s+(?:then\s+)?)([\p{L}]+)\s/gu)) {
    const v = ASK.get(m[1].toLowerCase()) || INTRANS.get(m[1].toLowerCase());
    if ((v && v.aux !== "do" || /^(?:is|are|was|were|has|had|did|does)$/i.test(m[1])) && m.index! > 5) return s.slice(0, m.index);
  }
  return s;
}

const DEFINING = /^(?:an?|the|any|one|when|how|what|where|whatever|whichever|whoever|every)\b/i;
/** "proteins that speed up reactions", "a measure of": a predicate that says what the thing is, not what it's like. */
const KIND = /^(?!(?:\S+(?:ed|ing|ly|en|able|ible)|made|done|built|held|kept|found|set|put)\b)(?:[\p{L}-]+\s+){1,4}(?:that|which|who|used|made|with|of|in|found|whose|where)\b/u;
const NOT_KIND = /^(?:not|more|less|very|also|often|usually|always|never|so|too|as|equal|due|based|likely|able|about|composed|located|part|because|independent|responsible|similar|different (?:from|in|than|for)|most|just|still|only|now|there|proportional|similar|greater|higher|lower|larger|smaller|essential|important|necessary|critical|crucial|common|rich|full|free|high|low|negative|positive|zero|constant|true|false|available|visible|present|absent|capable|characteristic|typical|known|called|subject|at|in|on|under|by|to|from|for|of)\b/i;
/** Asks "What is X?" or for the name of X, whichever leaves the shorter thing to remember. */
function define(subj: string, aux: string, def: string, rank: number): Try[] {
  const d = noStop(def), n = mid(subj, /^(?:are|were)$/.test(aux)), who = PERSON.test(d.split(/\b(?:who|that|which|of|in|to|for|whose|with|by|on)\b/)[0]);
  const what: Try = { q: `${who ? "Who" : "What"} ${aux} ${n}?`, a: d, form: "define", rank };
  const name = subj.replace(/^(?:the|an?)\s+/i, "");
  const term: Try = { q: who ? `Who ${aux} this? ${quoted(cap(d))}` : `What's the term for this? ${quoted(cap(d))}`, a: /^\p{Lu}/u.test(name) || name === subj ? name : name, form: "term", rank };
  // a long definition is a lot to type back from memory, and its name is the thing to know
  const swap = d.length > 110 && name.split(/\s+/).length <= 5 && !givesAway(term.q, term.a);
  return swap ? [term, { ...what, rank: rank - 0.1 }] : [what, { ...term, rank: rank - 0.1 }];
}
function definition(s0: string): Try[] {
  const s = noStop(s0), out: Try[] = [];
  // "Weber defined power as the ability to…"
  let w = s.match(/^(\p{Lu}[^,;]{1,50}?)\s+(defined|described|viewed|saw|defines|describes|views|sees)\s+(.{2,50}?)\s+as\s+(.{6,})$/u);
  if (w && subject(w[1])) { const past = /(?:ed|saw)$/.test(w[2]), b = { saw: "see", sees: "see" }[w[2]] || w[2].replace(/(?:s|ed)$/, x => (x === "ed" && /[fb]/.test(w![2].slice(-3, -2)) ? "e" : "")).replace(/defin$/, "define"); out.push({ q: `How ${past ? "did" : "does"} ${mid(w[1])} ${b} ${w[3]}?`, a: w[4], form: "define", rank: 9.4 }); }
  // the name comes last: "The movement of water across a membrane is called osmosis"
  let m = s.match(/^(.{6,150}?)\s+(is|are|was|were)\s+(?:(?:often|usually|also|commonly|sometimes)\s+)?(?:called|known as|termed|named|referred to as)\s+(.{2,60})$/i);
  if (m && !VAGUE.test(m[1]) && !/[,;]/.test(m[3])) out.push({ q: `What ${/^(?:are|were)$/.test(m[2]) ? "are these" : "is this"} called? ${quoted(cap(m[1]))}`, a: m[3], form: "term", rank: 9.5 });
  m = s.match(/^(?:we|scientists|economists|biologists|chemists|historians|people|you) (?:call|refer to)\s+(.{6,120}?)\s+(?:as\s+)?(an? .{2,40}|the .{2,40}|[\p{L}-]{4,}(?: [\p{L}-]+)?)$/iu);
  if (m && !PRONOUN.test(m[1])) out.push({ q: `What is this called? ${quoted(cap(m[1]))}`, a: m[2], form: "term", rank: 9.4 });
  m = s.match(/^(.{2,80}?),?\s+(is|are|was|were|can be)\s+(?:\w+ly\s+)?(?:defined|described|thought of) as\s+(.{6,})$/i);
  if (m && subject(m[1])) out.push(...define(m[1], m[2] === "can be" ? "is" : m[2], m[3], 9.4));
  // "Mitosis: cell division that…", "GDP — the total value of…", "Osmosis - movement of water…"
  m = s.match(/^([^:—–=.!?]{2,60}?)\s*(?::|\s[—–=]|\s-)\s+(.{10,})$/);
  if (m && /→|->/.test(m[2])) m = null;
  if (m && s.charAt(m[1].length + 1) === "=" && (symbolic(m[1]) || /[\d+*/×÷·^√%]/.test(m[2]))) m = null; // a formula, not "elastic = sensitive to price"
  if (m) m[2] = m[2].replace(/[,;]\s+[^,;=]{2,40}\s=\s.*$/, "");
  if (m && m[1].split(/\s+/).length <= 6 && !/\b(?:is|are|was|were|has|have|note|example|remember|recall|important|today|key|tip|question|answer|warning|e\.g|step|include|includes|following|this|here|topics?|homework|reading|because|if|when)\b/i.test(m[1]) && !/^(?:e\.g|see|http|\d)/i.test(m[2]) && isWord(m[1]) && !m[1].split(/\s+/).slice(1).some(w => ASK.has(w.toLowerCase()) && ASK.get(w.toLowerCase())!.aux !== "do" || INTRANS.has(w.toLowerCase())) && !(m[2].split(/[,;]\s/).length > 2 && m[2].split(/[,;]\s/).every(x => x.split(/\s+/).length <= 5)))
    out.push({ q: `What does ${quoted(m[1])} mean?`, a: noStop(m[2]), form: "define", rank: 8.7 }, { q: `What's the term for this? ${quoted(cap(noStop(m[2])))}`, a: m[1], form: "term", rank: 8.6 });
  return out;
}
/** One plain sentence with a subject and a verb, asked about its other half. "In aerobic respiration, oxygen is…" keeps
 *  its opening: "In aerobic respiration, what is oxygen?" */
function fact(s0: string): Try[] {
  const lead = s0.match(/^((?:In|At|On|During|Under|For|By|After|Before|With|Unlike|According to)\s[^,]{2,60}),\s+(.{8,})$/);
  if (!lead) return plainFact(s0);
  return plainFact(lead[2]).filter(t => /^Wh/.test(t.q) && !/“/.test(t.q)).map(t => ({ ...t, q: `${lead[1]}, ${t.q[0].toLowerCase()}${t.q.slice(1)}` }));
}
function plainFact(s0: string): Try[] {
  const s = noStop(s0), c = cut(s);
  if (!c || !isWord(c.rest)) return [];
  c.rest = firstPart(c.rest);
  const plural = c.aux === "do" || c.aux === "are" || c.aux === "were", n = mid(c.subj, plural);
  if (COPULA.test(c.verb)) {
    if (/^(?:called|known as|caused by|due to|because)\b/.test(c.rest)) return [];
    // "is made by ribosomes", "was founded by Lenin"
    const by = c.rest.match(/^((?:\w+ly )?[\p{L}-]+(?:ed|en|un|own|it|ught|ound|uilt|ld|ade|ut))\s+by\s+(.{2,})$/u);
    if (by && !/\b(?:which|that|and)\b/.test(by[2])) {
      const person = /^(?:\p{Lu}[\p{L}.'’-]*)(?:\s\p{Lu}[\p{L}.'’-]*){0,3}(?:\s+(?:in|at)\b.*)?$/u.test(by[2]);
      return [{ q: `${person ? "Who or what" : "What"} ${c.aux} ${n} ${by[1]} by?`, a: by[2], form: "fact", rank: 7.6 }];
    }
    const unit = c.rest.match(/^(measured|expressed|written|counted|stored|made|made up|composed|built|derived)\s+(in|as|of|from|out of)\s+(.{2,})$/);
    if (unit) return [{ q: `What ${c.aux} ${n} ${unit[1]} ${unit[2]}?`, a: unit[3], form: "fact", rank: 7.4 }];
    // "is 9.8 m/s²", "is ln|x| + C": a value
    if (c.rest.length <= 50 && (/^(?:(?:about|roughly|approximately|around|exactly|nearly)\s+)?[-−]?[\d$€£]/.test(c.rest) && !/^\d\S*\s+[a-z]{4,}\s+[a-z]{3,}/.test(c.rest) || !/[\p{L}]{4}/u.test(c.rest) && symbolic(c.rest))) return [{ q: `What ${c.aux} ${n}?`, a: c.rest, form: "fact", rank: 8.9 }];
    const loc = c.rest.match(/^(?:located|found|stored|made|produced|kept)\s+((?:in|on|at|inside|between|near|within)\s+.{3,})$/);
    if (loc) return [{ q: `Where ${c.aux} ${n} ${c.rest.split(" ")[0]}?`, a: loc[1], form: "fact", rank: 7.4 }];
    if (DEFINING.test(c.rest) || (/^an?\s/i.test(c.subj) && /^\w+ing\s+(?:an?|the|to|your|one)\b/.test(c.rest)) || (KIND.test(c.rest) && !NOT_KIND.test(c.rest))) return define(c.subj, c.aux, c.rest, /^(?:the|a|an)\s+\S+$/i.test(c.subj) && /^the\b/.test(c.rest) ? 7.2 : 8);
    return [];
  }
  if (c.base === "mean") return [{ q: /^\p{Ll}/u.test(n) || /^\p{Lu}/u.test(n) ? `What ${c.aux} ${n} mean?` : "", a: c.rest, form: "define", rank: 8.5 }];
  if (c.base === "refer to") return define(c.subj, plural ? "are" : "is", c.rest, 8.5);
  if (/^(?:that|whether|if)\b/.test(c.rest)) return [{ q: `What ${c.aux} ${n} ${c.base}?`, a: c.rest, form: "fact", rank: 7.5 }];
  if (/^(?:how|what|when|where|the|a|an)\b/.test(c.rest) || c.rest.split(/\s+/).length <= 16) return [{ q: `What ${c.aux} ${n} ${c.base}?`, a: c.rest, form: "fact", rank: /^(?:measure|describe|represent|lead to|result in|consist of|depend on|state|determine|cause)$/.test(c.base) ? 8 : 7 }];
  return [];
}
function year(s0: string): Try[] {
  const s = noStop(s0), all = [...s.matchAll(/\b(?:1[0-9]|20)\d{2}\b(?!s)(?:\s?(?:BCE?|CE|AD))?/g)];
  if (all.length !== 1 || !/\b(?:in|on|of|by|since|until|from|after|before|around|circa)\s+(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:[A-Z][a-z]+\s+(?:\d{1,2},\s+)?)?$/.test(s.slice(0, all[0].index)) && all[0].index !== 0) return [];
  const y = all[0], g = gapAt(s, y.index!, y.index! + y[0].length);
  return [{ q: `Which year? ${quoted(around(g))}`, a: y[0], form: "year", rank: 6.5 }];
}
function blank(s0: string): Try[] {
  const s = noStop(s0) + (s0.match(/[.。]$/)?.[0] || "");
  if (wordsOf(s).length < 4 && !CJK.test(s)) return [];
  return terms(s).slice(0, 6).map((t, i) => ({ q: `What goes in the blank? ${quoted(around(gapAt(s, t.at, t.at + t.text.length)))}`, a: t.text, form: "blank" as const, rank: (t.score > 2.2 ? 5 : 3) - i * 0.05 }));
}

const readable = (t: Try) => {
  const q = t.q.trim(), a = t.a.trim();
  if (!q || !isWord(a) && !MATHY.test(a) || q.length > MAX_Q + 60 || a.length > 600) return false;
  if ((a.match(/[(\[]/g) || []).length !== (a.match(/[)\]]/g) || []).length && a.length < 80) return false;
  if (/^(?:it|this|that|they|them|these|those|he|she|his|her|its)$/i.test(a)) return false;
  return !(t.form === "list" || t.form === "formula" || t.form === "code" ? holds(q, a) : givesAway(q, a));
};
function best(s: string): Try | null {
  const tries = looksCode(s) ? code(s) : [...formula(s), ...cause(s), ...definition(s), ...list(s), ...fact(s), ...year(s), ...blank(s)];
  // a question about "it" or "this" makes no sense on its own the next morning
  return tries.filter(readable).sort((a, b) => b.rank - a.rank)[0] || null;
}

/** Where the asked-for words sit in the student's own words. */
function find(full: string, a: string, from = 0): [number, number] | null {
  let i = full.indexOf(a, from);
  if (i < 0) i = full.toLowerCase().indexOf(a.toLowerCase());
  if (i < 0) { const b = a.replace(/^because of\s+/, ""); if (b !== a) return find(full, b); }
  return i < 0 ? null : [i, i + a.length];
}
const ends = (s: string) => /[.!?。！？]["”’)]?$/.test(s);
const norm = (s: string) => flat(s).trim();

/** The question a marked passage is asked with when the student hasn't written one. */
export function makeQuestion(text: string, ctx: QContext = {}): MadeQ {
  const full = clean(text), numbered = (full.match(/(?:^|\s)\(?[1-9][.)]\s+(?=\S)/g) || []).length >= 3, body = numbered ? full : debullet(unlabel(full)) || full;
  const made = (t: { q: string; a: string; form: QForm }, src = full): MadeQ => {
    const a = noStop(t.a.trim()), at = find(src, t.a.trim());
    return { q: t.q, a: t.form === "explain" || t.form === "ask" ? t.a : a, form: t.form, full: src, mark: at && at[1] - at[0] < src.length ? at : null };
  };
  const near = clean(ctx.near || ""), after = clean(ctx.after || "");
  // the passage is a question already: ask it, with what the note says next as the answer
  if (/[?？]["”]?$/.test(body) || /^[^.!]{8,160}\?\s+\S/.test(body)) {
    const cutAt = body.search(/[?？]/) + 1, q = body.slice(0, cutAt).trim(), rest = clean(body.slice(cutAt)) || (after && !after.endsWith("?") ? after : "");
    if (wordsOf(q).length >= 3 && q.length <= 260) {
      const a = sentences(rest).slice(0, 2).join(" ");
      if (a && !givesAway(q, a)) return { q, a, form: "ask", full: body.slice(cutAt).trim() ? full : `${full} ${a}`, mark: null };
      return { q, a: "Your note asks this but doesn't answer it yet.", form: "ask", full, mark: null };
    }
  }
  const words = wordsOf(body).length, fragment = !CJK.test(body) && !ends(body) && (words <= 4 || /^\p{Ll}/u.test(body));
  const formulaic = formula(body).some(readable) && words > 1 || looksCode(body);
  // a few words out of a sentence: they are the thing to remember, so the sentence around them asks for them
  if (fragment && !formulaic && near && norm(near) !== norm(body) && near.length <= 700) {
    const s = debullet(sentences(near).find(x => x.includes(body)) || (near.includes(body) ? near : ""));
    if (s.includes(body) && norm(s) !== norm(body)) {
      const forms = [...definition(s), ...fact(s), ...cause(s)].filter(readable);
      const want = norm(body).replace(/^(?:the|an?) /, "");
      const hit = forms.find(t => norm(t.a).replace(/^(?:the|an?) /, "") === want) || (words <= 4 ? forms.find(t => t.form === "define" && norm(t.q).replace(/ mean$/, "").endsWith(` ${want}`)) : undefined);
      if (hit) return made(hit, s);
      const i = s.indexOf(body), gap: Try = { q: `What goes in the blank? ${quoted(around(gapAt(s, i, i + body.length)))}`, a: body, form: "blank", rank: 5 };
      if (words <= 12 && wordsOf(s).length - words >= 3 && readable(gap)) return made(gap, s);
    }
  }
  if (words >= 4 || (words === 3 && !fragment) || formulaic || CJK.test(body)) {
    const ss = sentences(body), list_ = !numbered && ss.length > 1 && ss.length < 12 ? ss : [body];
    const cands = list_.flatMap((s, i) => { const t = best(numbered ? s : debullet(s)); return t ? [{ t, i, r: t.rank - i * 0.15 - (VAGUE.test(s) && i > 0 ? 3 : 0) }] : []; }).sort((a, b) => b.r - a.r);
    for (const { t, i } of cands) {
      if (!VAGUE.test(debullet(list_[i])) || !/“/.test(t.q)) return made(t);
      // "It binds to the active site…" means nothing the next morning without saying what "it" is about
      if (keyIdeas(list_[i]).length < 3) continue;
      for (const topic of topics(ctx)) { const q = `${quoted(topic)}: ${t.q[0].toLowerCase()}${t.q.slice(1)}`; if (!givesAway(q, t.a)) return made({ ...t, q }); }
      if (i > 0) return made(t);
    }
  }
  return explain(full, ctx);
}
/** What the passage is about, nearest first: its heading, then the note's title. */
const topics = (ctx: QContext) => [ctx.heading, ctx.title].map(t => clean(t || "").replace(/[.:]+$/, "")).filter(t => t && t.length <= 120 && !/^(?:untitled(?: page| note)?|new note|blank page|notes?|from a marker)$/i.test(t));
/** Two last resorts with no word in common, so one of them never says the answer. */
const lastResort = (answer: string) => ["What did you mark here, and why does it matter?", "Explain this passage from memory."].find((q, i) => i || !givesAway(q, answer))!;
/** Nothing good to ask: name the topic, and keep the passage for the answer. */
function explain(full: string, ctx: QContext): MadeQ {
  const after = clean(ctx.after || ""), words = wordsOf(full).length;
  // a term on a line of its own with writing under it: the writing is what it means
  if (words > 0 && words <= 6 && norm(ctx.near || "") === norm(full) && after && wordsOf(after).length >= 4 && !givesAway(full, after)) {
    const a = sentences(after).slice(0, 2).join(" ").slice(0, 400);
    if (!givesAway(full, a)) return { q: `What do you remember about ${quoted(noStop(full))}?`, a, form: "explain", full: a, mark: null };
  }
  for (const t of topics(ctx)) {
    const q = words > 6 ? `Explain this in your own words: ${quoted(t)}` : `Which key point did you mark under ${quoted(t)}?`;
    if (!givesAway(q, full)) return { q, a: full, form: "explain", full, mark: null };
  }
  return { q: lastResort(full), a: full, form: "explain", full, mark: null };
}

/** A question for an answer the student gave in their own words, or for a marker with no words at all. */
export function explainTopic(text: string, answer: string, ctx: QContext): string {
  const short = clean(text), names = [...(short && wordsOf(short).length <= 6 ? [noStop(short)] : []), ...topics(ctx)];
  for (const t of names) for (const q of [`Explain this in your own words: ${quoted(t)}`]) if (!givesAway(q, answer)) return q;
  return lastResort(answer);
}

/** For cram and the games: a sentence with its most telling term left out. Null when it has no good term. */
export function fillIn(sentence: string): { blanked: string; term: string } | null {
  const s = clean(sentence), t = terms(s).find(x => !/^\d/.test(x.text) && x.score > 2.2 && x.at > 0);
  return t ? { blanked: gapAt(s, t.at, t.at + t.text.length), term: t.text } : null;
}

/** The question as it should be read out: a gap is "blank", not "underscore underscore". */
export const spoken = (q: string) => q.replace(/\b(a|A)\(n\)/g, "$1").replace(/_{3,}/g, "blank").replace(/→/g, "gives");
