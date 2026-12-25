import "./pro.css";
import { legalUrl } from "../legal";
import { activateLaunch, hadLaunch, isPro, launchOpen, onPro, PLANS, proState, type PlanId } from "./plan";
import { checkoutKnown, checkoutOpen, onBilling, signedIn, startCheckout } from "./billing";
import { launchLastDay, referralCard, signInLine, wireReferral, wireYours, yoursView } from "./referral";
import { gameDeck, topicCounts } from "./deck";
import { cardArt } from "./gameart";
import { pairupCard } from "./art/pairup";
import { summitCard } from "./art/summit";
import { bestScores, GAME_ORDER, GAMES, onAnswers, saveBest, SIEGE_HAND, siegePool, type GameId, type GameOpts, type Play } from "./games";
import { dailyDeck, dailyPlan, type DailyPlan } from "./games/daily";
import { dailyState, dayOf, dropAnswers, gameStats, noteAnswer, recordDaily, recordGame, UNLOCKS, unlocks, weakTopics, type GameKey } from "./stats";
import { animateGain, gainView } from "./gain";
import { SAMPLE_LECTURE, summarizeLecture, type SummaryResult } from "./summary";
import { isBlind, keepReview, reviewNote, savedReviews } from "./review";
import { aiHealth } from "../ai";
import { course, courseColor, courseForNew, liveCourses, liveMarkers as liveMarkersOf, liveNotes } from "../store";
import { $, esc, toast } from "../util";
import { ic, sealRow } from "../icons";
import { openFriends } from "../friends/friends";

/* LiveBoard Pro: one screen over the app with the paid features. Each tab is its own page; locked, a tab shows what
   that feature does, a preview of it, and how to get Pro. */

type Tab = "games" | "review" | "summary";
const TABS: [Tab, string, string][] = [["games", "Review games", "gamepad"], ["review", "Note review", "review"], ["summary", "Lecture summary", "mic"]];
const SHORT: Record<Tab, string> = { games: "Games", review: "Review", summary: "Summary" }; // the tab names on a phone
interface Opts { tab?: Tab; openNote: (id: string) => void; onClose?: () => void }
let O: Opts | null = null, tab: Tab = "games", plan: PlanId = "yearly", stopGame: (() => void) | null = null, offPro: (() => void) | null = null;
let yours = false; // the "Your Pro" view, over the tab
let topic: string | null = null; // the course the games ask about; null: all of them
type Source = "paste" | "file" | "note";
let draft = { text: "", title: "", noteId: "", courseId: "", keys: 5, busy: false, step: -1, err: "", src: "paste" as Source, file: "" };
let done: SummaryResult | null = null, shown: Record<number, boolean> = {};
let rv: { id: string | null; busy: boolean; err: string; all: boolean; got: Record<number, boolean> } = { id: null, busy: false, err: "", all: false, got: {} };

export const proOpen = () => !!O;

export function openPro(o: Opts) {
  closePro();
  O = o; tab = o.tab || "games";
  const el = document.createElement("div");
  el.id = "pro"; el.className = "proscreen";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "LiveBoard Pro");
  el.innerHTML = `<section class="prosheet"><header class="prohead">
      <span class="probadge">${ic("sparkle")}Pro</span>
      <div class="protabs" role="tablist">${TABS.map(([t, l, i]) => `<button role="tab" data-tab="${t}">${ic(i)}<span class="tlong">${l}</span><span class="tshort">${SHORT[t]}</span></button>`).join("")}</div>
      <span class="progrow"></span>
      <button class="iconbtn proclose" aria-label="Close Pro" title="Close (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </header><div class="probody" id="proBody"></div></section>`;
  document.body.appendChild(el);
  el.querySelector<HTMLButtonElement>(".proclose")!.onclick = closePro;
  el.addEventListener("click", e => { if (e.target === el) closePro(); });
  el.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(b => b.onclick = () => { go(b.dataset.tab as Tab); });
  addEventListener("keydown", onEsc);
  offPro = onPro(render);
  render();
}
export function closePro() {
  if (!O) return;
  endGame();
  offPro?.(); offPro = null;
  removeEventListener("keydown", onEsc);
  $("#pro")?.remove();
  const cb = O.onClose; O = null; cb?.();
}
function onEsc(e: KeyboardEvent) { if (e.key === "Escape" && !(e.target as HTMLElement)?.closest?.("textarea, input")) { if (stopGame) { endGame(); render(); } else closePro(); } }
const endGame = () => { if (stopGame) dropAnswers(); stopGame?.(); stopGame = null; };

function render() {
  const body = $("#proBody");
  if (!body || !O) return;
  document.querySelectorAll<HTMLElement>("#pro [data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  body.scrollTop = 0;
  body.classList.toggle("locked", !isPro());
  if (!isPro()) { yours = false; body.innerHTML = paywall(); wirePaywall(body); return; }
  if (yours) { body.innerHTML = yoursView(); wireYours(body, () => { yours = false; render(); }, signInFromPro); return; }
  if (tab === "games") renderGames(body); else if (tab === "review") renderReview(body); else renderSummary(body);
}
/** Opens a tab: its own page, from the top. */
function go(t: Tab) {
  if (t !== tab) done = null;
  tab = t; yours = false; endGame(); render();
}

/* ---------- locked: each tab's own page, with a preview of the feature ---------- */
/* During the launch (until LAUNCH_ENDS in plan.ts): no prices, one "Activate Pro". After it: the plans with checkout on
   Stripe, and "Refer a friend". Markup hooks are listed at the top of referral.ts. */
const PITCH: Record<Tab, { title: string; line: string; points: [string, string, string][] }> = {
  games: { title: "Review games", line: "The markers in your notes become the questions in five quick games, and in duels with your classmates.", points: [
    ["castle", "Tower Siege", "A lane battle where right answers are your ammo."],
    ["ship", "Fleet Hunt", "Sink the hidden fleet, one right answer per shot."],
    ["marker", "Marker Rush", "Catch the right answer as it falls. Combos stack."],
    ["mountain", "Summit", "Climb a step for every right answer. Camps keep you safe."],
    ["puzzle", "Pair Up", "Match each question to its answer against the clock."],
    ["swords", "Quiz Duel", "The same questions as a classmate: live 1v1, or beat their score."]] },
  review: { title: "Note review", line: "A tutor's read of any note: which parts your markers cover, what already works, what to fix, and questions to check yourself.", points: [
    ["chart", "A coverage map", "Every part of the note, and the ones no marker touches yet."],
    ["pencil", "What to fix", "Concrete fixes, quoting the line each one is about."],
    ["bulb", "Check yourself", "Questions from the note, with answers to flip and a tally."]] },
  summary: { title: "Lecture summary", line: "Paste a lecture, upload a transcript, or pick one of your notes. Get a clean note with markers already on what matters.", points: [
    ["upload", "Paste, upload or pick a note", "Transcripts (.txt, .vtt, .srt), slide text or rough notes."],
    ["marker", "Markers placed for you", "On the passages that matter most, each with a recall question."],
    ["bolt", "Straight into Recall", "The new markers come up in Recall and in the review games."]] }
};
const DUEL_ART = `<span class="vs"><i class="me">${ic("userPlus")}</i><b>VS</b><i class="them">${ic("users")}</i></span>`;
const artOf = (id: GameId) => (id === "summit" ? summitCard() : id === "pairup" ? pairupCard() : cardArt(id));
/** What each game is, in a line (the whole of how it plays is under How to play). */
const lineOf = (id: GameId) => PITCH.games.points.find(p => p[1] === GAMES[id].name)?.[2] || GAMES[id].how;
/** The locked page's games: the same cards you get to play from. */
const gamesPreview = () => `<ul class="pwgames">${PITCH.games.points.map(([, name, line], i) => { const id = GAME_ORDER.find(k => GAMES[k].name === name); return `<li class="pgcard${id ? "" : " duel"}" ${id ? `data-g="${id}"` : ""} style="--i:${i}"><div class="pgart" aria-hidden="true">${id ? artOf(id) : DUEL_ART}</div><div class="pgtxt"><h3>${name}</h3><p>${line}</p></div></li>`; }).join("")}</ul>`;
function preview(t: Tab) {
  if (t === "review") return `<div class="pvrev"><span class="pvring" style="--p:72"><b>72</b><small>score</small></span>
    <div class="pvcov">${[["Glycolysis", 92, 2], ["Krebs cycle", 70, 1], ["Electron transport", 58, 0], ["Fermentation", 80, 1]].map(([n, w, m]) => `<div class="${m ? "" : "blind"}"><span>${n}</span><i style="--w:${w}%"></i><em>${m ? "●".repeat(+m) : "blind spot"}</em></div>`).join("")}</div>
    <div class="pvfix"><b>${ic("pencil")} To work on</b><q>The chain pumps hydrogen ions across the membrane…</q><span>No marker yet: mark it and add why it matters.</span></div></div>`;
  return `<div class="pvsum"><div class="pvraw"><small>Lecture</small>${[96, 88, 92, 70, 94, 84, 60].map(w => `<i style="width:${w}%"></i>`).join("")}</div>
    <span class="pvarrow">${ic("forward")}</span>
    <div class="pvnote"><small>New note</small><b>Cellular respiration</b><p><mark>Glycolysis splits glucose</mark> into two pyruvate in the cytoplasm.</p><p>The Krebs cycle runs in the <mark>mitochondrial matrix</mark>.</p><p>Oxygen is the <mark>final electron acceptor</mark>.</p></div></div>`;
}
function paywall() {
  const p = PITCH[tab], launch = launchOpen();
  return `<div class="pw" data-for="${tab}">
    <div class="pwtop"><div class="pwhero">
      <span class="pwlock">${ic("lock")}Part of LiveBoard Pro</span>
      <h2>${p.title}</h2>
      <p>${p.line}</p>
    </div>
      ${launch ? `<div class="pwplans pwlaunch">
        <span class="pwfree">Free while LiveBoard launches</span>
        <button class="btn primary pwgo" id="pwGo">Activate Pro</button>
        <p class="pwfine">No card needed. Pro stays on for this device through ${esc(launchLastDay())}. Everything free in LiveBoard stays free.</p>
      </div>` : buyBox()}
    </div>
    ${tab === "games" ? gamesPreview() : `<div class="pwgrid"><div class="pwprev" aria-hidden="true">${preview(tab)}</div>
      <ul class="pwfeat">${p.points.map(([i, b, s]) => `<li><i>${ic(i)}</i><div><b>${b}</b><span>${s}</span></div></li>`).join("")}</ul></div>`}
    <div class="pwalso"><span>Also in Pro</span>${TABS.filter(x => x[0] !== tab).map(([t, l, i]) => `<button class="pwother" data-go="${t}">${ic(i)}${l}${ic("forward")}</button>`).join("")}</div>
    ${launch ? "" : referralCard()}</div>`;
}
/** The plans and the checkout button (after the launch). */
function buyBox() {
  const open = checkoutKnown(), inAcct = signedIn(), p = PLANS[plan];
  const go = !inAcct ? "" : open === false ? `<button class="btn primary pwgo" id="pwGo" disabled>Buying Pro isn't open yet</button>`
    : `<button class="btn primary pwgo" id="pwGo" ${open === null ? "disabled" : ""}>Continue · ${p.price} ${p.per}</button>`;
  const fine = inAcct && open === false ? "Pro can't be bought here just yet. Referring a friend still gets you free months, and everything free in LiveBoard stays free."
    : `${p.price} ${p.per}, renewing each ${plan === "yearly" ? "year" : "month"} until you cancel. Cancel any time. <a href="${legalUrl("terms")}#pro" target="_blank" rel="noopener">Renewal and refunds</a>. Payment is on Stripe. Everything free in LiveBoard stays free.`;
  return `<div class="pwplans pwbuy" data-open="${open === true}">
    ${hadLaunch() ? `<p class="pwthanks">Thanks for trying Pro while LiveBoard launched. Keep it with a plan, or get free months by referring friends.</p>` : ""}
    <div class="pwpick" role="radiogroup" aria-label="Plan">${(Object.keys(PLANS) as PlanId[]).map(id => `<button role="radio" aria-checked="${id === plan}" data-plan="${id}"><span class="pl">${PLANS[id].label}</span><span class="pp"><b>${PLANS[id].price}</b>${PLANS[id].per}</span><span class="pn ${id === "yearly" ? "save" : ""}">${PLANS[id].note}</span></button>`).join("")}</div>
    ${inAcct ? "" : signInLine()}
    ${go}
    <p class="pwfine">${fine}</p>
  </div>`;
}
/** Sign in lives in Settings → Account. */
function signInFromPro() { closePro(); void import("../settings").then(m => m.openSettings("account")); }
function wirePaywall(body: HTMLElement) {
  body.querySelector<HTMLButtonElement>("#pwSignIn")?.addEventListener("click", signInFromPro);
  body.querySelectorAll<HTMLButtonElement>("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go as Tab));
  if (launchOpen()) {
    body.querySelector<HTMLButtonElement>("#pwGo")!.onclick = () => { if (activateLaunch()) toast("Pro is on. Have fun!", 4000); else render(); };
    return;
  }
  const box = body.querySelector<HTMLElement>(".pwbuy")!;
  const wireBuy = () => {
    box.querySelectorAll<HTMLButtonElement>("[data-plan]").forEach(b => b.onclick = () => { plan = b.dataset.plan as PlanId; redraw(); box.querySelector<HTMLButtonElement>(`[data-plan="${plan}"]`)?.focus(); });
    box.querySelector<HTMLButtonElement>("#pwSignIn")?.addEventListener("click", signInFromPro);
    const go = box.querySelector<HTMLButtonElement>("#pwGo");
    if (go) go.onclick = async () => {
      go.disabled = true; go.textContent = "Opening checkout…";
      try { await startCheckout(plan); } catch (e) { toast((e as Error).message, 5000); redraw(); }
    };
  };
  // redrawn in place (not the whole screen) when the plan changes or the server answers
  const redraw = () => { if (!box.isConnected) return; const t = document.createElement("div"); t.innerHTML = buyBox(); box.replaceChildren(...t.firstElementChild!.childNodes); box.dataset.open = String(checkoutKnown() === true); wireBuy(); };
  wireBuy();
  const off = onBilling(() => { if (!box.isConnected) off(); else redraw(); });
  wireReferral(body, signInFromPro);
  if (signedIn() && checkoutKnown() === null) void checkoutOpen();
}

/* ---------- games ---------- */
/* Markup hooks on the games tab (the look is in pro.css):
     .pg > .pgintro ; .pgdaily[data-done] (today's challenge: .pgdicon .pgdtxt > .pgdtag h3 p ; .pgdrun > b small ; button#pgDaily)
         ; .pgprog (your level: .pglvl .pgnext[data-unlock] ; totals ; by topic, once there is one) ; .pgtopics
         ; .pgcards > article.pgcard[data-g] > .pgart ; .pgtxt ; .pgstats ; .pgmodes > button[data-mode] (:disabled + small: locked)
                    ; .pghand (Siege, once a card is unlocked: details > summary ; button[data-card][aria-pressed] ) ; .pgfoot */
const fmt = (n: number) => n.toLocaleString();
const HAND = "lb-siege-hand";
const savedHand = (): string[] => { try { const h = JSON.parse(localStorage.getItem(HAND) || "null"); return Array.isArray(h) && h.length === 4 && h.every(x => typeof x === "string") ? h : [...SIEGE_HAND]; } catch { return [...SIEGE_HAND]; } };
const keepHand = (h: string[]) => { try { localStorage.setItem(HAND, JSON.stringify(h)); } catch { /* not kept */ } };
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
/** A solo round's setup: what's unlocked, your weakest topics, your Siege hand. */
const setup = (mode?: string, seed?: number): GameOpts => ({ mode, seed, unlocked: unlocks().have, weak: weakTopics(), hand: savedHand() });

function renderGames(body: HTMLElement) {
  const counts = topicCounts();
  if (topic && (counts.get(topic) || 0) < 4) topic = null;
  const { deck, own } = gameDeck(40, topic, true);
  const best = bestScores();
  const st = proState(), g = gameStats(), un = unlocks();
  const topics = [...counts].filter(([, n]) => n >= 4).map(([id, n]) => ({ id, n, name: course(id)?.name || "A course", color: courseColor(id) })).sort((a, b) => b.n - a.n);
  const tname = topic ? course(topic)?.name || "this topic" : "";
  const hand = savedHand(), pool = siegePool(un.have), extra = pool.some(c => c.unlock && c.open);
  body.innerHTML = `<div class="pg pgpage">
    <div class="pgintro"><h2>Play your markers</h2><p>${topic ? `Every question comes from <b>${esc(tname)}</b>: ${own} ready to play.` : own >= 8 ? `Every question comes from your notes: <b>${own}</b> ready to play.` : own ? `<b>${own}</b> question${own === 1 ? "" : "s"} from your notes, topped up with a sample deck. Mark more passages to make every question yours.` : "You haven't marked enough yet, so these rounds use a sample deck. Place markers in your notes to play with your own material."}</p></div>
    ${dailyTile()}
    ${progressPanel(g, un)}
    ${topics.length ? `<div class="pgtopics" role="radiogroup" aria-label="Topic"><span>Topic</span><button role="radio" aria-checked="${!topic}" data-topic="">All topics</button>${topics.map(t => `<button role="radio" aria-checked="${topic === t.id}" data-topic="${t.id}" style="--tc:${t.color}"><i></i>${esc(t.name)}<small>${t.n}</small></button>`).join("")}</div>` : ""}
    <div class="pgcards">${GAME_ORDER.map(id => { const gm = GAMES[id], s = g.games[id], b = Math.max(best[id] || 0, s?.best || 0); return `<article class="pgcard" data-g="${id}">
      <div class="pgart" aria-hidden="true">${artOf(id)}</div>
      <div class="pgtxt"><span class="pgtag">${esc(gm.tag)}</span><h3>${esc(gm.name)}</h3><p>${esc(lineOf(id))}</p></div>
      <div class="pgstats">${s?.plays ? `<span><b>${fmt(b)}</b>best</span>${s.streak ? `<span><b>${s.streak}</b>best streak</span>` : ""}<span><b>${s.plays}</b>played</span><span><b>${s.wins}</b>won</span>${spark(s.recent)}` : b ? `<span><b>${fmt(b)}</b>best</span><span class="pgnew">Your progress shows here</span>` : `<span class="pgnew">Play once to start tracking</span>`}</div>
      ${gm.modes ? `<div class="pgmodes" aria-label="Other ways to play ${esc(gm.name)}">${Object.entries(gm.modes).map(([k, m]) => { const lock = m.unlock && !un.have.has(m.unlock) ? UNLOCKS.find(u => u.id === m.unlock) : null; return `<button class="btn small" data-mode="${k}" data-g="${id}" title="${esc(m.how)}" ${lock ? "disabled" : ""}>${esc(m.name)}${lock ? ` <small>level ${lock.level}</small>` : ""}</button>`; }).join("")}</div>` : ""}
      ${id === "siege" && extra ? `<details class="pghand"><summary>Your hand: ${hand.map(h => { const c = pool.find(c => c.id === h); return c ? ic(c.icon) : ""; }).join(" ")}</summary><p>Tap a card to put it in your hand; it takes the place of the one that's been there longest.</p><div role="group" aria-label="Cards in your hand">${pool.filter(c => c.open).map(c => `<button class="btn small" data-card="${c.id}" aria-pressed="${hand.includes(c.id)}">${ic(c.icon)} ${esc(c.name)} <small>${c.cost}</small></button>`).join("")}</div></details>` : ""}
      <div class="pgfoot"><button class="btn small" data-vs="${id}" title="Play ${esc(gm.name)} against someone in your class">${ic("swords")}vs classmate</button><button class="btn primary" data-play="${id}">Play</button></div></article>`; }).join("")}
      <article class="pgcard duel"><div class="pgart" aria-hidden="true">${DUEL_ART}</div>
      <div class="pgtxt"><span class="pgtag">With classmates</span><h3>Quiz Duel</h3><p>Challenge someone in your class: the same questions from your markers, 15 seconds each. Play live 1v1, or set a score for them to beat. Every game above can be played against a classmate too.</p></div>
      <div class="pgstats">${g.games.quiz?.plays ? `<span><b>${g.vs.w}</b>won</span><span><b>${g.vs.l}</b>lost</span><span><b>${g.vs.t}</b>tied</span>${spark(g.games.quiz.recent)}` : `<span class="pgnew">Your record against classmates shows here</span>`}</div>
      <div class="pgfoot"><span></span><button class="btn primary" id="pgDuel">Challenge</button></div></article></div>
    <p class="pgfine">Games don't change your recall schedule; Recall and Cram do. ${st ? `<button class="linkbtn" id="proYours">${st.source === "stripe" ? "Manage your Pro" : launchOpen() ? "Your Pro" : "Your Pro · Refer a friend"}</button>` : ""}</p></div>`;
  body.querySelectorAll<HTMLButtonElement>("[data-play]").forEach(b => b.onclick = () => play(b.dataset.play as GameId, deck));
  body.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(b => b.onclick = () => play(b.dataset.g as GameId, deck, b.dataset.mode));
  body.querySelector<HTMLButtonElement>("#pgDaily")?.addEventListener("click", playDaily);
  body.querySelectorAll<HTMLButtonElement>("[data-card]").forEach(b => b.onclick = () => {
    const id = b.dataset.card!, h = savedHand();
    if (h.includes(id)) return;
    // a card that isn't in your hand takes the place of the one that's been there longest, so it's always four
    keepHand([...h.slice(-3), id]);
    renderGames(body);
    body.querySelector<HTMLDetailsElement>(".pghand")!.open = true;
    body.querySelector<HTMLButtonElement>(`[data-card="${id}"]`)?.focus();
  });
  body.querySelectorAll<HTMLButtonElement>("[data-topic]").forEach(b => b.onclick = () => { topic = b.dataset.topic || null; renderGames(body); });
  body.querySelectorAll<HTMLButtonElement>("[data-vs]").forEach(b => b.onclick = () => { closePro(); openFriends({ tab: "duels", game: b.dataset.vs as GameId }); });
  body.querySelector<HTMLButtonElement>("#pgDuel")!.onclick = () => { closePro(); openFriends({ tab: "duels", game: "quiz" }); };
  body.querySelector<HTMLButtonElement>("#proYours")?.addEventListener("click", () => { yours = true; render(); });
}
/** Today's challenge, one tap from the top of the tab, with your run of days. */
function dailyTile() {
  const day = dayOf(), p = dailyPlan(day), d = dailyState(day), gm = GAMES[p.game], m = p.mode ? gm.modes?.[p.mode] : null;
  const run = d.run ? `<b>${d.run}</b><small>${d.run === 1 ? "day" : "days running"}</small>` : `<b>0</b><small>days running</small>`;
  return `<section class="pgdaily" data-done="${d.done}" aria-label="Today's challenge">
    <span class="pgdicon" aria-hidden="true">${ic(gm.icon)}</span>
    <div class="pgdtxt"><span class="pgdtag">Today's challenge</span><h3>${esc(m?.name || gm.name)}</h3>
      <p>${d.done ? `Done today with <b>${fmt(d.score)}</b>. A new one tomorrow; play again to beat it.` : `${p.secs} seconds, the same round all day.${d.run ? ` Play it to make it ${days(d.run + (d.last === day ? 0 : 1))} in a row.` : " Play on days in a row to build a run."}`}</p></div>
    <span class="pgdrun" title="${d.best > 1 ? `Your longest run: ${days(d.best)}` : ""}">${run}</span>
    <button class="btn ${d.done ? "" : "primary"}" id="pgDaily">${d.done ? "Play again" : "Play today's"}</button></section>`;
}
/** Your level, the next unlock, totals, record against classmates, and how you do by topic. */
function progressPanel(g: ReturnType<typeof gameStats>, un: ReturnType<typeof unlocks>) {
  const L = g.level;
  return `<section class="pgprog" aria-label="Your progress">
    <div class="pglvl"><span class="pgring" style="--p:${L.pct}"><b>${L.level}</b><small>level</small></span>
      <div class="pglvltxt"><b>Level ${L.level}</b><div class="pgxp"><i style="width:${L.pct}%"></i></div><small>${fmt(L.into)} / ${fmt(L.need)} XP to level ${L.level + 1}</small>
      ${un.next ? `<small class="pgnext" data-unlock="${un.next.id}">Level ${un.next.level} unlocks <b>${esc(un.next.name)}</b>: ${esc(un.next.what)}. ${fmt(un.next.xpToGo)} XP to go.</small>` : `<small class="pgnext">Everything's unlocked.</small>`}</div></div>
    <div class="pgtot"><span><b>${fmt(g.plays)}</b>games</span><span><b>${fmt(g.right)}</b>right answers</span><span><b>${g.asked ? `${g.acc}%` : "–"}</b>accuracy</span><span><b>${g.vs.w}–${g.vs.l}${g.vs.t ? `–${g.vs.t}` : ""}</b>vs classmates</span></div>
    ${g.topics.length ? `<div class="pgbytopic"><h4>By topic</h4><ul>${g.topics.slice(0, 5).map(t => `<li><button data-topic="${t.id}" title="Play ${esc(t.name)}"><span class="pgtn"><i style="background:${t.color}"></i>${esc(t.name)}</span><span class="pgtbar"><u style="width:${t.acc}%;background:${t.color}"></u></span><b>${t.acc}%</b><small>${t.asked} answered</small></button></li>`).join("")}</ul></div>` : ""}
  </section>`;
}
/** A tiny line of recent scores. */
function spark(xs: number[]) {
  if (xs.length < 2) return "";
  const max = Math.max(...xs, 1), w = 70, h = 22, pts = xs.map((x, i) => `${((i / (xs.length - 1)) * w).toFixed(1)},${(h - 2 - (x / max) * (h - 4)).toFixed(1)}`).join(" ");
  return `<svg class="pgspark" viewBox="0 0 ${w} ${h}" aria-label="Recent scores"><polyline points="${pts}"/></svg>`;
}
function playDaily() {
  const p = dailyPlan(dayOf());
  play(p.game, dailyDeck(gameDeck(400).deck, p.seed), p.mode, p);
}
/** One solo round. `mode`: one of the game's other versions. `daily`: today's challenge. */
function play(id: GameId, deck: ReturnType<typeof gameDeck>["deck"], mode?: string, daily?: DailyPlan) {
  const body = $("#proBody")!;
  endGame();
  const g = GAMES[id], m = mode ? g.modes?.[mode] : undefined;
  const subtitle = daily ? "Today's challenge" : m?.name || "";
  const onTopic = !daily && topic;
  body.innerHTML = `<div class="gm"><div class="gmhead"><button class="linkbtn back" id="gmBack">${ic("back")}Games</button><h2>${ic(g.icon)} ${esc(g.name)}${subtitle ? ` <small class="gmtopic">${esc(subtitle)}</small>` : ""}${onTopic ? ` <small class="gmtopic">${esc(course(topic!)?.name || "")}</small>` : ""}</h2><details class="gmhow"><summary>How to play</summary><p>${esc(g.how)}${m ? ` ${esc(m.name)}: ${esc(m.how)}` : ""}</p></details></div><div class="gmstage" id="gmStage"></div></div>`;
  body.querySelector<HTMLButtonElement>("#gmBack")!.onclick = () => { endGame(); render(); };
  dropAnswers();
  const unhook = onAnswers((q, good) => noteAnswer(q.own ? q.course : null, good));
  let game: Play | null = null;
  const stage = body.querySelector<HTMLElement>("#gmStage")!;
  stage.dataset.playing = ""; // while a round runs, notices wait and toasts move up out of the answers (styles.css)
  stopGame = () => { unhook(); game?.stop(); };
  game = g.play(stage, deck, r => {
    unhook(); game?.stop(); stopGame = null; delete stage.dataset.playing;
    if (r.practice && !r.asked) { dropAnswers(); render(); return; } // finished before answering anything
    const key: GameKey = daily ? `${id}:daily` : mode ? `${id}:${mode}` : id;
    const legacy = !daily && !mode ? bestScores()[id] || 0 : 0;
    if (!daily && !mode) saveBest(id, r.score);
    const gain = recordGame(key, r.practice ? { ...r, score: 0 } : r, legacy);
    const day = daily ? recordDaily(daily.day, r.score) : null;
    const bests = [
      gain.best && !r.practice ? `New best score` : "",
      gain.streak.best ? `New best streak: ${gain.streak.n} right in a row` : "",
      day?.first ? (day.run > 1 ? `${day.run} days running${day.newBest ? ", your longest yet" : ""}` : "Day one of a new run") : ""
    ].filter(Boolean);
    body.querySelector("#gmStage")!.innerHTML = `<div class="gmend ${r.won ? "won" : r.won === false ? "lost" : ""}">
      ${r.won ? `<div class="gmburst" aria-hidden="true">${[...Array(18)].map((_, i) => `<i style="--a:${i * 20}deg;--d:${(i % 5) * 50}ms"></i>`).join("")}</div>` : ""}
      <span class="gmres">${daily ? "Today's challenge" : r.practice ? "Practice" : r.won ? "Victory" : r.won === false ? "Defeat" : "Game over"}</span>
      ${r.practice ? `<div class="gmscore">${r.right}<small>right of ${r.asked}</small></div>` : `<div class="gmscore">${r.score.toLocaleString()}<small>points${gain.best ? " · new best!" : ""}</small></div>`}
      ${bests.length ? `<p class="gmbest">${bests.map(b => `<span>${esc(b)}</span>`).join("")}</p>` : ""}
      <p>${esc(r.line)}</p>
      <div class="gmstats"><span><b>${r.right}</b> right</span><span><b>${r.asked}</b> asked</span><span><b>${r.asked ? Math.round(100 * r.right / r.asked) : 0}%</b> accuracy</span>${r.streak >= 2 ? `<span><b>${r.streak}</b> best streak</span>` : ""}</div>
      ${gainView(gain)}
      ${gain.unlocked.length ? `<p class="gmunlock">${gain.unlocked.map(u => `Unlocked: <b>${esc(u.name)}</b>, ${esc(u.what)}.`).join(" ")}</p>` : ""}
      <div class="row"><button class="btn primary" id="gmAgain">Play again</button><button class="btn" id="gmOther">Other games</button></div></div>`;
    animateGain(body, gain);
    body.querySelector<HTMLButtonElement>("#gmAgain")!.onclick = () => daily ? playDaily() : play(id, gameDeck(40, topic, true).deck, mode);
    body.querySelector<HTMLButtonElement>("#gmOther")!.onclick = () => render();
  }, undefined, setup(mode, daily?.seed));
}
/* ---------- lecture summary ---------- */
const STEPS = ["Reading the lecture", "Finding what matters", "Writing your note and placing markers"];
const KEYS: [number, string][] = [[3, "Fewer"], [5, "Balanced"], [8, "More"]];
const wordsIn = (s: string) => (s.match(/\S+/g) || []).length;
/** Captions (.vtt, .srt) as plain text: no cue numbers, timestamps, tags or repeated lines, in paragraphs. */
function captionsText(s: string) {
  const out: string[] = [];
  for (const raw of s.replace(/\r/g, "").split("\n")) {
    const l = raw.replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim();
    if (!l || /^WEBVTT/.test(l) || /^(NOTE|STYLE|REGION)\b/.test(l) || /^\d+$/.test(l) || /-->/.test(l) || /^(Kind|Language):/i.test(l)) continue;
    if (out[out.length - 1] !== l) out.push(l);
  }
  const sents = out.join(" ").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/);
  const paras: string[] = [];
  for (let i = 0; i < sents.length; i += 5) paras.push(sents.slice(i, i + 5).join(" "));
  return paras.join("\n\n");
}
/** The summaries made here, newest first, so the page can list them. */
const RECENT = "lb-summaries";
const recentSummaries = (): { id: string; at: number; markers: number }[] => { try { return JSON.parse(localStorage.getItem(RECENT) || "[]"); } catch { return []; } };
function keepSummary(r: SummaryResult) {
  const list = [{ id: r.noteId, at: Date.now(), markers: r.markers }, ...recentSummaries().filter(x => x.id !== r.noteId)].slice(0, 12);
  try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch { /* storage full: the list is a convenience */ }
}
function sourceText() {
  if (draft.src === "note") return liveNotes().find(n => n.id === draft.noteId)?.plain || "";
  return draft.text;
}
function renderSummary(body: HTMLElement): void {
  if (done) return showDone(body, done);
  const notes = liveNotes().filter(n => (n.plain || "").trim().length >= 200).sort((a, b) => b.openedAt - a.openedAt).slice(0, 30);
  const courses = liveCourses();
  if (!draft.courseId || !courses.some(c => c.id === draft.courseId)) draft.courseId = courseForNew();
  if (draft.src === "note" && !notes.length) draft.src = "paste";
  const live = new Set(liveNotes().map(n => n.id)), recent = recentSummaries().filter(x => live.has(x.id)).slice(0, 4);
  const busy = draft.busy, dis = busy ? "disabled" : "";
  const input = draft.src === "note"
    ? `<div class="psnotes" role="radiogroup" aria-label="Your notes">${notes.map(n => `<button role="radio" aria-checked="${n.id === draft.noteId}" data-pick="${n.id}" style="--c:${courseColor(n.courseId)}" ${dis}>
        <span class="nrcourse">${esc(course(n.courseId)?.name || "")}</span><b>${esc(n.title || "Untitled")}</b><small>${fmt(wordsIn(n.plain || ""))} words · opened ${ago(n.openedAt)}</small></button>`).join("")}</div>`
    : draft.src === "file" && !draft.file
      ? `<label class="psdrop" id="psDrop"><input type="file" id="psFile" accept=".txt,.md,.markdown,.vtt,.srt,text/plain,text/markdown,text/vtt" ${dis}><span class="psdropi">${ic("upload")}</span><b>Drop a transcript here, or choose a file</b><small>.txt, .md, .vtt or .srt · captions are cleaned of timestamps</small></label>`
      : `${draft.src === "file" ? `<div class="psfile">${ic("page")}<b>${esc(draft.file)}</b><span>Loaded below: edit anything before you summarize.</span><button class="linkbtn" id="psUnfile" ${dis}>Choose another</button></div>` : ""}
         <textarea id="psText" placeholder="Paste a lecture transcript, slide text or rough notes…" spellcheck="true" aria-label="The lecture" ${dis}>${esc(draft.text)}</textarea>`;
  const course0 = course(draft.src === "note" ? liveNotes().find(n => n.id === draft.noteId)?.courseId || draft.courseId : draft.courseId);
  body.innerHTML = `<div class="ps">
    <div class="pgintro"><h2>Lecture summary</h2><p>Turn a lecture into a clean note, with markers already on what matters and a recall question for each.</p></div>
    <section class="pscard ${busy ? "busy" : ""}">
      <div class="pssrc" role="tablist" aria-label="Where the lecture comes from">
        ${([["paste", "text", "Paste text"], ["file", "upload", "Upload a transcript", "A file"], ["note", "page", "One of my notes", "My notes"]] as [Source, string, string, string?][])
          .map(([s, i, l, short]) => `<button role="tab" data-src="${s}" aria-selected="${draft.src === s}" ${s === "note" && !notes.length ? `disabled title="Notes need a few paragraphs to summarize"` : dis}>${ic(i)}${short ? `<span class="tlong">${l}</span><span class="tshort">${short}</span>` : l}</button>`).join("")}
      </div>
      <div class="psin">${input}</div>
      <div class="psmeta"><span id="psCount"></span><span class="grow"></span>
        ${draft.src === "paste" ? `<button class="linkbtn" id="psSample" ${dis}>Try a sample lecture</button>` : ""}
        ${draft.src !== "note" && draft.text ? `<button class="linkbtn" id="psClear" ${dis}>Clear</button>` : ""}</div>
    </section>
    <section class="psopts">
      <label class="psfield"><span>Note title</span><input id="psTitle" value="${esc(draft.title)}" placeholder="e.g. Lecture 7: Cellular respiration" maxlength="140" ${dis}></label>
      ${courses.length ? `<label class="psfield"><span>Save in</span><select id="psCourse" ${dis}>${draft.courseId ? "" : `<option value="" selected>No course</option>`}${courses.map(c => `<option value="${c.id}" ${c.id === draft.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>` : ""}
      <div class="psfield"><span>Markers</span><div class="psseg" role="radiogroup" aria-label="How many markers">${KEYS.map(([k, l]) => `<button role="radio" aria-checked="${draft.keys === k}" data-keys="${k}" ${dis}>${l}<small>${k}</small></button>`).join("")}</div></div>
    </section>
    <div class="psbar ${busy ? "busy" : ""}">
      ${busy ? `<ol class="pssteps" aria-live="polite">${STEPS.map((s, i) => `<li class="${i < draft.step ? "done" : i === draft.step ? "on" : ""}"><i>${i < draft.step ? ic("tick") : i + 1}</i>${s}</li>`).join("")}</ol>
        <div class="psprog"><i style="width:${Math.round(((draft.step + 0.5) / STEPS.length) * 100)}%"></i></div>`
      : `<div class="psbartxt"><b id="psWhat"></b><small id="psAi">Checking the AI…</small>${draft.err ? `<small class="pserr">${esc(draft.err)}</small>` : ""}</div>
        <button class="btn primary psgo" id="psGo">${ic("sparkle")}Summarize &amp; mark</button>`}
    </div>
    ${recent.length && !busy ? `<section class="psrecent"><h3>Recent summaries</h3><div>${recent.map(x => { const n = liveNotes().find(n => n.id === x.id)!;
      return `<button data-open="${n.id}" style="--c:${courseColor(n.courseId)}"><span class="nrcourse">${esc(course(n.courseId)?.name || "")}</span><b>${esc(n.title || "Untitled")}</b><small>${x.markers} marker${x.markers === 1 ? "" : "s"} · ${ago(x.at)}</small></button>`; }).join("")}</div></section>` : ""}
  </div>`;
  const text = body.querySelector<HTMLTextAreaElement>("#psText");
  const goBtn = body.querySelector<HTMLButtonElement>("#psGo");
  const sync = () => {
    const src = sourceText(), w = wordsIn(src), mins = Math.max(1, Math.round(w / 130));
    const count = body.querySelector("#psCount");
    if (count) count.textContent = w ? `${fmt(w)} words · about ${mins} min of lecture` : draft.src === "note" ? "Pick a note to summarize" : "";
    const ready = src.trim().length >= 200;
    if (goBtn) goBtn.disabled = !ready;
    const what = body.querySelector("#psWhat");
    if (what) what.textContent = ready ? `A new note${course0 ? ` in ${course0.name}` : ""} with up to ${draft.keys} markers` : draft.src === "note" ? "Pick one of your notes" : "Add a few paragraphs of the lecture";
  };
  sync();
  if (text) text.oninput = () => { draft.text = text.value; sync(); const c = body.querySelector("#psClear"); if (!!c !== !!draft.text) renderKeep(body); };
  body.querySelectorAll<HTMLButtonElement>("[data-src]").forEach(b => b.onclick = () => { draft.src = b.dataset.src as Source; if (draft.src !== "note") draft.noteId = ""; renderSummary(body); body.querySelector<HTMLElement>("#psText, .psnotes button, #psDrop")?.focus(); });
  body.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach(b => b.onclick = () => {
    draft.noteId = b.dataset.pick!; const n = liveNotes().find(n => n.id === draft.noteId);
    if (n) { draft.courseId = n.courseId; if (!draft.title || draft.title.startsWith("Summary: ")) draft.title = `Summary: ${n.title}`; }
    renderKeep(body);
  });
  body.querySelector<HTMLButtonElement>("#psSample")?.addEventListener("click", () => { draft.text = SAMPLE_LECTURE; if (!draft.title) draft.title = "Biology 101, Lecture 7: Cellular respiration"; renderKeep(body); });
  body.querySelector<HTMLButtonElement>("#psClear")?.addEventListener("click", () => { draft.text = ""; draft.file = ""; renderSummary(body); body.querySelector<HTMLElement>("#psText, #psDrop")?.focus(); });
  body.querySelector<HTMLButtonElement>("#psUnfile")?.addEventListener("click", () => { draft.file = ""; draft.text = ""; renderSummary(body); });
  const file = body.querySelector<HTMLInputElement>("#psFile"), drop = body.querySelector<HTMLElement>("#psDrop");
  const load = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) { toast("That file is too big. Try a transcript under 2 MB."); return; }
    const raw = await f.text();
    draft.text = /\.(vtt|srt)$/i.test(f.name) || /^WEBVTT/.test(raw) ? captionsText(raw) : raw.replace(/\r/g, "").trim();
    draft.file = f.name;
    if (!draft.title) draft.title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 140);
    renderSummary(body);
  };
  if (file) file.onchange = () => void load(file.files?.[0]);
  if (drop) {
    drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); void load(e.dataTransfer?.files[0]); };
  }
  body.querySelector<HTMLInputElement>("#psTitle")!.oninput = e => { draft.title = (e.target as HTMLInputElement).value; };
  body.querySelector<HTMLSelectElement>("#psCourse")?.addEventListener("change", e => { draft.courseId = (e.target as HTMLSelectElement).value; sync(); });
  body.querySelectorAll<HTMLButtonElement>("[data-keys]").forEach(b => b.onclick = () => { draft.keys = +b.dataset.keys!; body.querySelectorAll("[data-keys]").forEach(x => x.setAttribute("aria-checked", String(x === b))); sync(); });
  body.querySelectorAll<HTMLButtonElement>("[data-open]").forEach(b => b.onclick = () => { const id = b.dataset.open!, open = O?.openNote; closePro(); open?.(id); });
  void aiHealth().then(h => { const p = body.querySelector("#psAi"); if (p) p.textContent = h.ai ? "Written by AI from your lecture · one AI request" : "Made on this device from the lecture's key sentences (AI isn't connected here)"; });
  if (goBtn) goBtn.onclick = async () => {
    const src = sourceText();
    draft.err = ""; draft.busy = true; draft.step = 0; renderKeep(body);
    try {
      const r = await summarizeLecture({ text: src, title: draft.title, courseId: draft.courseId, keys: draft.keys, onStep: i => { draft.step = i; if (O && tab === "summary") renderKeep($("#proBody")!); } });
      draft = { text: "", title: "", noteId: "", courseId: draft.courseId, keys: draft.keys, busy: false, step: -1, err: "", src: draft.src === "note" ? "note" : "paste", file: "" };
      keepSummary(r);
      done = r; shown = {};
      if (O && tab === "summary") { const b = $("#proBody")!; renderSummary(b); b.scrollTop = 0; }
    } catch (e) {
      draft.busy = false; draft.step = -1; draft.err = (e as Error).message || "Couldn't summarize that. Try again.";
      if (O && tab === "summary") renderKeep($("#proBody")!);
    }
  };
}
/** Re-draws the summary page where it is, keeping the scroll and the caret in the lecture. */
function renderKeep(body: HTMLElement) {
  const at = body.scrollTop, t = body.querySelector<HTMLTextAreaElement>("#psText"), focused = t && document.activeElement === t, sel = t ? [t.selectionStart, t.selectionEnd] : null;
  renderSummary(body);
  body.scrollTop = at;
  const t2 = body.querySelector<HTMLTextAreaElement>("#psText");
  if (focused && t2 && sel) { t2.focus(); t2.setSelectionRange(sel[0], sel[1]); }
}
/** The result: the new note's outline with its markers, and the recall questions they carry. */
function showDone(body: HTMLElement, r: SummaryResult): void {
  const n = liveNotes().find(n => n.id === r.noteId);
  if (!n) { done = null; return renderSummary(body); }
  const s = r.summary, quotes = new Set(s.key.map(k => k.quote));
  const pointHtml = (p: string) => { const q = [...quotes].find(q => p.includes(q)); if (!q) return esc(p); const at = p.indexOf(q); return `${esc(p.slice(0, at))}<mark>${esc(q)}</mark>${esc(p.slice(at + q.length))}`; };
  const points = s.sections.reduce((t, x) => t + x.points.length, 0);
  body.innerHTML = `<div class="psdone" style="--cc:${courseColor(n.courseId)}">
    <header class="psdhead"><span class="psok">${ic("tick")}</span>
      <div><span class="nrcourse" style="--c:${courseColor(n.courseId)}">${esc(course(n.courseId)?.name || "")} · saved as a new note</span><h2>${esc(n.title)}</h2>
      <div class="nrchips"><span>${ic("text")}${s.sections.length} section${s.sections.length === 1 ? "" : "s"}</span><span>${ic("page")}${points} point${points === 1 ? "" : "s"}</span><span>${ic("pin")}${r.markers} marker${r.markers === 1 ? "" : "s"}</span><span>${ic(r.byAI ? "sparkle" : "bolt")}${r.byAI ? "Written by AI" : "Made on this device"}</span></div></div></header>
    <div class="psact"><button class="btn primary" id="psOpen">${ic("page")}Open the note</button><button class="btn" id="psReview">${ic("review")}Review it</button><button class="btn" id="psPlay">${ic("gamepad")}Play its markers</button><span class="grow"></span><button class="linkbtn" id="psMore">${ic("plus")}Summarize another</button></div>
    <div class="pscols">
      <article class="psprev" aria-label="The new note">
        ${s.overview ? `<p class="psov">${esc(s.overview)}</p>` : ""}
        ${s.sections.map(x => `<h3>${esc(x.heading)}</h3><ul>${x.points.map(p => `<li>${pointHtml(p)}</li>`).join("")}</ul>`).join("")}
      </article>
      <aside class="psqs"><h3>Recall questions <small>one per marker</small></h3>
        ${s.key.length ? `<ol>${s.key.map((k, i) => `<li><p>${esc(k.q || `Why does this matter? “${k.quote}”`)}</p>${shown[i] ? `<div class="psa"><b>${esc(k.a || k.quote)}</b><small>${esc(k.why)}</small></div>` : `<button class="btn small" data-show="${i}">Show answer</button>`}</li>`).join("")}</ol>` : `<p class="frnone">No markers this time: the lecture was too short to pick out key passages.</p>`}
      </aside>
    </div></div>`;
  const openIt = () => { const go = O?.openNote; closePro(); go?.(r.noteId); };
  body.querySelector<HTMLButtonElement>("#psOpen")!.onclick = openIt;
  body.querySelector<HTMLButtonElement>("#psMore")!.onclick = () => { done = null; renderSummary(body); body.scrollTop = 0; };
  body.querySelector<HTMLButtonElement>("#psReview")!.onclick = () => { rv = { id: r.noteId, busy: false, err: "", all: rv.all, got: {} }; go("review"); };
  body.querySelector<HTMLButtonElement>("#psPlay")!.onclick = () => { topic = n.courseId; go("games"); };
  body.querySelectorAll<HTMLButtonElement>("[data-show]").forEach(b => b.onclick = () => { shown[+b.dataset.show!] = true; const at = body.scrollTop; showDone(body, r); body.scrollTop = at; });
}

/* ---------- note review ---------- */
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
function renderReview(body: HTMLElement) {
  const n = rv.id ? liveNotes().find(x => x.id === rv.id) : null;
  if (!n) { rv.id = null; return reviewPicker(body); }
  const r = savedReviews()[n.id];
  if (rv.busy || !r) {
    body.innerHTML = `<div class="nr"><div class="nrhead"><button class="linkbtn back" id="nrBack">${ic("back")}Notes</button><div><span class="nrcourse" style="--c:${courseColor(n.courseId)}">${esc(course(n.courseId)?.name || "")}</span><h2>${esc(n.title || "Untitled")}</h2></div></div>
      ${rv.err ? `<p class="pserr">${esc(rv.err)}</p><div class="row"><button class="btn primary" id="nrAgain">Try again</button></div>` : `<div class="nrbusy" aria-live="polite"><span class="nrspin" aria-hidden="true"></span><b>Reading your note…</b><small>Checking what's marked, what isn't, and what to ask you.</small></div>`}</div>`;
    body.querySelector<HTMLButtonElement>("#nrBack")!.onclick = () => { rv = { ...rv, id: null, err: "" }; renderReview(body); };
    body.querySelector<HTMLButtonElement>("#nrAgain")?.addEventListener("click", () => void runReview(n.id));
    if (!rv.busy && !rv.err) void runReview(n.id);
    return;
  }
  const max = Math.max(1, ...r.sections.map(s => s.chars)), changed = n.updatedAt > r.updatedAt;
  const right = Object.values(rv.got).filter(Boolean).length, done = Object.keys(rv.got).length;
  body.innerHTML = `<div class="nr">
    <div class="nrhead"><button class="linkbtn back" id="nrBack">${ic("back")}Notes</button>
      <div><span class="nrcourse" style="--c:${courseColor(n.courseId)}">${esc(course(n.courseId)?.name || "")}</span><h2>${esc(n.title || "Untitled")}</h2></div>
      <div class="nrbtns"><button class="btn small" id="nrAgain">${ic("restore")}Review again</button><button class="btn small primary" id="nrOpen">Open note</button></div></div>
    ${changed ? `<p class="nrstale">This note changed since this review. <button class="linkbtn" id="nrStale">Review it again</button></p>` : ""}
    <div class="nrtop">
      <div class="nrscore ${r.score >= 80 ? "hi" : r.score >= 55 ? "mid" : "lo"}" style="--p:${r.score}" role="img" aria-label="Review score ${r.score} out of 100"><b>${r.score}</b><small>review<br>score</small></div>
      <div class="nrverdict"><p>${esc(r.verdict)}</p>
        <div class="nrchips"><span>${ic("text")}${fmt(r.words)} words</span><span>${ic("pin")}${r.markers} marker${r.markers === 1 ? "" : "s"}</span><span>${ic("page")}${r.sections.length} part${r.sections.length === 1 ? "" : "s"}</span>${r.blind ? `<span class="warn">${ic("eyeOff")}${r.blind} blind spot${r.blind === 1 ? "" : "s"}</span>` : `<span class="ok">${ic("check")}no blind spots</span>`}</div>
        <small>${r.byAI ? "Reviewed by AI" : "Reviewed on this device"} · ${ago(r.at)}</small></div>
    </div>
    <section class="nrcov"><h3>Coverage <small>each row is a part of the note; ● is a marker on it</small></h3>
      <ol>${r.sections.map((s, i) => `<li class="${isBlind(s) ? "blind" : s.markers.length ? "lit" : ""}" style="--d:${i * 40}ms"><span class="nrt" title="${esc(s.start)}">${esc(s.title)}</span><span class="nrbar"><i style="width:${Math.max(4, (100 * s.chars) / max)}%"></i></span><span class="nrdots" aria-label="${s.markers.length} markers">${"●".repeat(Math.min(6, s.markers.length))}${s.markers.length > 6 ? "+" : ""}</span>${isBlind(s) ? `<button class="nrmark" data-mark>Blind spot · mark it${ic("forward")}</button>` : "<span></span>"}</li>`).join("")}</ol></section>
    <div class="nrcols">
      <section class="nrgood"><h3>${ic("check")}Working well</h3>${r.strengths.length ? `<ul>${r.strengths.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="frnone">Nothing stands out yet. Start with the fixes.</p>`}</section>
      <section class="nrfix"><h3>${ic("pencil")}To work on</h3>${r.fixes.length ? `<ol>${r.fixes.map(f => `<li><b>${esc(f.issue)}</b>${f.quote ? `<q>${esc(f.quote)}</q>` : ""}<span>${esc(f.fix)}</span></li>`).join("")}</ol>` : `<p class="frnone">Nothing to fix. Nice work.</p>`}</section>
    </div>
    ${r.questions.length ? `<section class="nrcheck"><h3>Check yourself <small>answer in your head, then flip the card</small></h3>
      <div class="nrcards">${r.questions.map((q, i) => `<div class="nrcard ${i in rv.got ? (rv.got[i] ? "got" : "miss") : ""}" data-q="${i}"><span class="nrqn">${i + 1}</span><p>${esc(q.q)}</p>
        ${i in rv.got ? `<div class="nra"><p>${esc(q.a)}</p><small>${rv.got[i] ? `${ic("tick")}Got it` : "Not yet: worth another look"}</small></div>` : `<button class="btn small" data-reveal="${i}">Show answer</button><div class="nra" hidden><p>${esc(q.a)}</p><div class="row"><button class="btn small good" data-got="${i}" data-v="1">${ic("tick")}Got it</button><button class="btn small" data-got="${i}" data-v="0">Not yet</button></div></div>`}</div>`).join("")}</div>
      ${done ? `<p class="nrtally">${right} of ${done} right${done === r.questions.length ? (right === done ? " · you know this note" : " · open the note and look again at the ones you missed") : ""}</p>` : ""}</section>` : ""}
  </div>`;
  const openIt = () => { const go = O?.openNote; closePro(); go?.(n.id); };
  body.querySelector<HTMLButtonElement>("#nrBack")!.onclick = () => { rv = { ...rv, id: null, got: {} }; renderReview(body); };
  body.querySelector<HTMLButtonElement>("#nrOpen")!.onclick = openIt;
  body.querySelectorAll<HTMLButtonElement>("[data-mark]").forEach(b => b.onclick = openIt);
  for (const sel of ["#nrAgain", "#nrStale"]) body.querySelector<HTMLButtonElement>(sel)?.addEventListener("click", () => { rv.got = {}; void runReview(n.id); });
  body.querySelectorAll<HTMLButtonElement>("[data-reveal]").forEach(b => b.onclick = () => { const c = b.closest(".nrcard")!; b.remove(); c.querySelector<HTMLElement>(".nra")!.hidden = false; c.classList.add("flip"); });
  body.querySelectorAll<HTMLButtonElement>("[data-got]").forEach(b => b.onclick = () => {
    const at = body.scrollTop;
    rv.got[+b.dataset.got!] = b.dataset.v === "1"; renderReview(body); body.scrollTop = at;
  });
}
async function runReview(id: string) {
  rv = { ...rv, id, busy: true, err: "", got: {} };
  const body = $("#proBody");
  if (body && tab === "review") renderReview(body);
  try { keepReview(await reviewNote(id)); rv.busy = false; }
  catch (e) { rv.busy = false; rv.err = (e as Error).message || "Couldn't review that note. Try again."; }
  const b = $("#proBody");
  if (O && tab === "review" && b && rv.id === id) { renderReview(b); b.scrollTop = 0; }
}
function reviewPicker(body: HTMLElement) {
  const saved = savedReviews();
  const all = liveNotes().filter(n => (n.plain || "").trim().length >= 40 || n.pdf).sort((a, b) => b.openedAt - a.openedAt);
  const notes = rv.all ? all : all.slice(0, 9);
  body.innerHTML = `<div class="nrpick">
    <div class="pgintro"><h2>Review a note</h2><p>Pick one of your notes and get a tutor's read of it: where it's covered by markers and where it isn't, what already works, what to fix, and questions to check yourself.</p></div>
    ${notes.length ? `<div class="nrlist">${notes.map(n => { const r = saved[n.id], words = ((n.plain || "").match(/\S+/g) || []).length;
      return `<button class="nrnote" data-note="${n.id}" style="--c:${courseColor(n.courseId)}"><span class="nrcourse">${esc(course(n.courseId)?.name || "")}</span><b>${esc(n.title || "Untitled")}</b>
        <small>${fmt(words)} words · opened ${ago(n.openedAt)}</small>${sealRow(liveMarkersOf().filter(m => m.noteId === n.id))}
        ${r ? `<span class="nrlast ${r.score >= 80 ? "hi" : r.score >= 55 ? "mid" : "lo"}">${r.score}<i>${n.updatedAt > r.updatedAt ? "changed since" : "last review"}</i></span>` : `<span class="nrgo">Review${ic("forward")}</span>`}</button>`; }).join("")}</div>
      ${!rv.all && all.length > notes.length ? `<button class="linkbtn" id="nrAll">Show all ${all.length} notes</button>` : ""}`
      : `<p class="frnone">Write or import a note first, then come back to review it.</p>`}
  </div>`;
  body.querySelectorAll<HTMLButtonElement>("[data-note]").forEach(b => b.onclick = () => { rv = { id: b.dataset.note!, busy: false, err: "", all: rv.all, got: {} }; renderReview(body); });
  body.querySelector<HTMLButtonElement>("#nrAll")?.addEventListener("click", () => { rv.all = true; renderReview(body); });
}
