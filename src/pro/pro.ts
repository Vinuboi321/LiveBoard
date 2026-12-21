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
import { SAMPLE_LECTURE, summarizeLecture } from "./summary";
import { aiHealth } from "../ai";
import { course, courseColor, liveCourses, liveNotes } from "../store";
import { $, esc, toast } from "../util";
import { openFriends } from "../friends/friends";

/* LiveBoard Pro: one screen over the app with the paid features. Locked, it shows what Pro adds and how to get it. */

type Tab = "games" | "summary";
interface Opts { tab?: Tab; openNote: (id: string) => void; onClose?: () => void }
let O: Opts | null = null, tab: Tab = "games", plan: PlanId = "yearly", stopGame: (() => void) | null = null, offPro: (() => void) | null = null;
let yours = false; // the "Your Pro" view, over the tab
let topic: string | null = null; // the course the games ask about; null: all of them
let draft = { text: "", title: "", noteId: "", courseId: "", keys: 5, busy: false, step: -1, err: "" };

export const proOpen = () => !!O;

export function openPro(o: Opts) {
  closePro();
  O = o; tab = o.tab || "games";
  const el = document.createElement("div");
  el.id = "pro"; el.className = "proscreen";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "LiveBoard Pro");
  el.innerHTML = `<section class="prosheet"><header class="prohead">
      <span class="probadge">✦ Pro</span>
      <div class="protabs" role="tablist">${(["games", "summary"] as Tab[]).map(t => `<button role="tab" data-tab="${t}">${t === "games" ? "🎮 Review games" : "🎙️ Lecture summary"}</button>`).join("")}</div>
      <span class="progrow"></span>
      <button class="iconbtn proclose" aria-label="Close Pro" title="Close (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </header><div class="probody" id="proBody"></div></section>`;
  document.body.appendChild(el);
  el.querySelector<HTMLButtonElement>(".proclose")!.onclick = closePro;
  el.addEventListener("click", e => { if (e.target === el) closePro(); });
  el.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab as Tab; yours = false; endGame(); render(); });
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
  if (!isPro()) { yours = false; body.innerHTML = paywall(); wirePaywall(body); return; }
  if (yours) { body.innerHTML = yoursView(); wireYours(body, () => { yours = false; render(); }, signInFromPro); return; }
  if (tab === "games") renderGames(body); else renderSummary(body);
}

/* ---------- paywall ---------- */
/* During the launch (until LAUNCH_ENDS in plan.ts): no prices, one "Activate Pro". After it: the plans with checkout on
   Stripe, and "Refer a friend". Markup hooks are listed at the top of referral.ts. */
function paywall() {
  const what = tab === "games" ? "Review games" : "Lecture summaries", launch = launchOpen();
  return `<div class="pw">
    <div class="pwhero">
      <div class="pwart" aria-hidden="true"><span>🏰</span><span>⚓</span><span>🖍️</span><span>⚔️</span><span>🎙️</span></div>
      <h2>${esc(what)} are part of <b>LiveBoard Pro</b></h2>
      <p>Turn what you marked into games worth playing, and let a lecture become marked-up notes in seconds.</p>
    </div>
    <div class="pwgrid">
      <ul class="pwfeat">
        <li><i>🏰</i><div><b>Tower Siege</b><span>A lane battle where right answers are your ammo.</span></div></li>
        <li><i>⚓</i><div><b>Fleet Hunt</b><span>Sink the hidden fleet, one right answer per shot.</span></div></li>
        <li><i>🖍️</i><div><b>Marker Rush</b><span>Catch the right answer as it falls. Combos stack.</span></div></li>
        <li><i>🏔️</i><div><b>Summit</b><span>Climb a step for every right answer. Camps keep you safe.</span></div></li>
        <li><i>🧩</i><div><b>Pair Up</b><span>Match each question to its answer against the clock.</span></div></li>
        <li><i>⚔️</i><div><b>Quiz Duel</b><span>Take on a classmate with the same questions: live 1v1, or beat their score.</span></div></li>
        <li><i>🎙️</i><div><b>Lecture summary</b><span>Paste a lecture or pick a note: get a summary with markers already on what matters.</span></div></li>
      </ul>
      ${launch ? `<div class="pwplans pwlaunch">
        <span class="pwfree">Free while LiveBoard launches</span>
        <button class="btn primary pwgo" id="pwGo">Activate Pro</button>
        <p class="pwfine">No card needed. Pro stays on for this device through ${esc(launchLastDay())}. Everything free in LiveBoard stays free.</p>
      </div>` : buyBox()}
    </div>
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
         ; .pgprog (your level: .pglvl .pgnext[data-unlock] ; totals ; by topic) ; .pgtopics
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
  body.innerHTML = `<div class="pg">
    <div class="pgintro"><h2>Play your markers</h2><p>${topic ? `Every question comes from <b>${esc(tname)}</b>: ${own} ready to play.` : own >= 8 ? `Every question comes from your notes: <b>${own}</b> ready to play.` : own ? `<b>${own}</b> question${own === 1 ? "" : "s"} from your notes, topped up with a sample deck. Mark more passages to make every question yours.` : "You haven't marked enough yet, so these rounds use a sample deck. Place markers in your notes to play with your own material."}</p></div>
    ${dailyTile()}
    ${progressPanel(g, un)}
    ${topics.length ? `<div class="pgtopics" role="radiogroup" aria-label="Topic"><span>Topic</span><button role="radio" aria-checked="${!topic}" data-topic="">All topics</button>${topics.map(t => `<button role="radio" aria-checked="${topic === t.id}" data-topic="${t.id}" style="--tc:${t.color}"><i></i>${esc(t.name)}<small>${t.n}</small></button>`).join("")}</div>` : ""}
    <div class="pgcards">${GAME_ORDER.map(id => { const gm = GAMES[id], s = g.games[id], b = Math.max(best[id] || 0, s?.best || 0); return `<article class="pgcard" data-g="${id}">
      <div class="pgart" aria-hidden="true">${id === "summit" ? summitCard() : id === "pairup" ? pairupCard() : cardArt(id)}</div>
      <div class="pgtxt"><span class="pgtag">${esc(gm.tag)}</span><h3>${esc(gm.name)}</h3><p>${esc(gm.how)}</p></div>
      <div class="pgstats">${s?.plays ? `<span><b>${fmt(b)}</b>best</span>${s.streak ? `<span><b>${s.streak}</b>best streak</span>` : ""}<span><b>${s.plays}</b>played</span><span><b>${s.wins}</b>won</span>${spark(s.recent)}` : b ? `<span><b>${fmt(b)}</b>best</span><span class="pgnew">Your progress shows here</span>` : `<span class="pgnew">Play once to start tracking</span>`}</div>
      ${gm.modes ? `<div class="pgmodes" aria-label="Other ways to play ${esc(gm.name)}">${Object.entries(gm.modes).map(([k, m]) => { const lock = m.unlock && !un.have.has(m.unlock) ? UNLOCKS.find(u => u.id === m.unlock) : null; return `<button class="btn small" data-mode="${k}" data-g="${id}" title="${esc(m.how)}" ${lock ? "disabled" : ""}>${esc(m.name)}${lock ? ` <small>level ${lock.level}</small>` : ""}</button>`; }).join("")}</div>` : ""}
      ${id === "siege" && extra ? `<details class="pghand"><summary>Your hand: ${hand.map(h => pool.find(c => c.id === h)?.icon || "").join(" ")}</summary><p>Tap a card to put it in your hand; it takes the place of the one that's been there longest.</p><div role="group" aria-label="Cards in your hand">${pool.filter(c => c.open).map(c => `<button class="btn small" data-card="${c.id}" aria-pressed="${hand.includes(c.id)}">${c.icon} ${esc(c.name)} <small>${c.cost}</small></button>`).join("")}</div></details>` : ""}
      <div class="pgfoot"><button class="btn small" data-vs="${id}" title="Play ${esc(gm.name)} against someone in your class">⚔️ vs classmate</button><button class="btn primary" data-play="${id}">Play</button></div></article>`; }).join("")}
      <article class="pgcard duel"><div class="pgart" aria-hidden="true"><span class="vs"><i>🫵</i><b>VS</b><i>🧑‍🎓</i></span></div>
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
    <span class="pgdicon" aria-hidden="true">${gm.icon}</span>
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
    <div class="pgbytopic"><h4>By topic</h4>${g.topics.length ? `<ul>${g.topics.slice(0, 5).map(t => `<li><button data-topic="${t.id}" title="Play ${esc(t.name)}"><span class="pgtn"><i style="background:${t.color}"></i>${esc(t.name)}</span><span class="pgtbar"><u style="width:${t.acc}%;background:${t.color}"></u></span><b>${t.acc}%</b><small>${t.asked} answered</small></button></li>`).join("")}</ul>` : `<p>Play with your own markers and you'll see how you do in each course here.</p>`}</div>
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
  body.innerHTML = `<div class="gm"><div class="gmhead"><button class="linkbtn" id="gmBack">← Games</button><h2>${g.icon} ${esc(g.name)}${subtitle ? ` <small class="gmtopic">${esc(subtitle)}</small>` : ""}${onTopic ? ` <small class="gmtopic">${esc(course(topic!)?.name || "")}</small>` : ""}</h2><details class="gmhow"><summary>How to play</summary><p>${esc(g.how)}${m ? ` ${esc(m.name)}: ${esc(m.how)}` : ""}</p></details></div><div class="gmstage" id="gmStage"></div></div>`;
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
function renderSummary(body: HTMLElement) {
  const notes = liveNotes().filter(n => (n.plain || "").trim().length >= 200).sort((a, b) => b.openedAt - a.openedAt).slice(0, 30);
  const courses = liveCourses();
  if (!draft.courseId || !courses.some(c => c.id === draft.courseId)) draft.courseId = courses[0]?.id || "";
  body.innerHTML = `<div class="ps">
    <div class="psmain">
      <div class="pgintro"><h2>Lecture → marked-up notes</h2><p>Paste a lecture transcript, slide text or rough notes. You get a clean summary as a new note, with markers already on the passages that matter, each with a recall question.</p></div>
      ${notes.length ? `<label class="psfield"><span>Start from one of your notes</span><select id="psNote"><option value="">Paste a lecture instead</option>${notes.map(n => `<option value="${n.id}" ${n.id === draft.noteId ? "selected" : ""}>${esc(n.title)}</option>`).join("")}</select></label>` : ""}
      <label class="psfield grow" ${draft.noteId ? "hidden" : ""}><span>The lecture <button class="linkbtn" id="psSample" type="button">Use a sample lecture</button></span><textarea id="psText" placeholder="Paste the lecture here…" spellcheck="true">${esc(draft.text)}</textarea><small id="psCount"></small></label>
    </div>
    <aside class="psside">
      <label class="psfield"><span>Title (optional)</span><input id="psTitle" value="${esc(draft.title)}" placeholder="e.g. Lecture 7: Cellular respiration" maxlength="140"></label>
      ${courses.length ? `<label class="psfield"><span>Save in</span><select id="psCourse">${courses.map(c => `<option value="${c.id}" ${c.id === draft.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>` : ""}
      <div class="psfield"><span>Markers</span><div class="psseg" role="radiogroup">${[[3, "Fewer"], [5, "Balanced"], [8, "More"]].map(([k, l]) => `<button role="radio" aria-checked="${draft.keys === k}" data-keys="${k}">${l}<small>${k}</small></button>`).join("")}</div></div>
      <button class="btn primary psgo" id="psGo" ${draft.busy ? "disabled" : ""}>✦ Summarize &amp; mark</button>
      <p class="psai" id="psAi">Checking the AI…</p>
      ${draft.err ? `<p class="pserr">${esc(draft.err)}</p>` : ""}
      ${draft.busy ? `<ol class="pssteps">${STEPS.map((s, i) => `<li class="${i < draft.step ? "done" : i === draft.step ? "on" : ""}">${s}</li>`).join("")}</ol>` : ""}
    </aside></div>`;
  const text = body.querySelector<HTMLTextAreaElement>("#psText")!;
  const count = () => { const w = (text.value.match(/\S+/g) || []).length; body.querySelector("#psCount")!.textContent = w ? `${w.toLocaleString()} words` : ""; };
  count();
  text.oninput = () => { draft.text = text.value; count(); };
  body.querySelector<HTMLButtonElement>("#psSample")!.onclick = () => { draft.text = text.value = SAMPLE_LECTURE; if (!draft.title) draft.title = "Biology 101, Lecture 7: Cellular respiration"; renderSummary(body); };
  body.querySelector<HTMLSelectElement>("#psNote")?.addEventListener("change", e => { draft.noteId = (e.target as HTMLSelectElement).value; const n = liveNotes().find(n => n.id === draft.noteId); if (n && !draft.title) draft.title = `Summary: ${n.title}`; if (n) draft.courseId = n.courseId; renderSummary(body); });
  body.querySelector<HTMLInputElement>("#psTitle")!.oninput = e => { draft.title = (e.target as HTMLInputElement).value; };
  body.querySelector<HTMLSelectElement>("#psCourse")?.addEventListener("change", e => { draft.courseId = (e.target as HTMLSelectElement).value; });
  body.querySelectorAll<HTMLButtonElement>("[data-keys]").forEach(b => b.onclick = () => { draft.keys = +b.dataset.keys!; renderSummary(body); });
  void aiHealth().then(h => { const p = body.querySelector("#psAi"); if (p) p.textContent = h.ai ? "Written by AI from your lecture. Counts as one AI request." : "AI isn't connected here, so the summary is made on this device by picking the lecture's key sentences."; });
  body.querySelector<HTMLButtonElement>("#psGo")!.onclick = async () => {
    const src = draft.noteId ? liveNotes().find(n => n.id === draft.noteId)?.plain || "" : draft.text;
    draft.err = ""; draft.busy = true; draft.step = 0; renderSummary(body);
    try {
      const r = await summarizeLecture({ text: src, title: draft.title, courseId: draft.courseId, keys: draft.keys, onStep: i => { draft.step = i; if (O && tab === "summary") renderSummary($("#proBody")!); } });
      draft = { text: "", title: "", noteId: "", courseId: draft.courseId, keys: draft.keys, busy: false, step: -1, err: "" };
      if (!O) return;
      showDone(r.noteId, r.summary.title, r.markers, r.byAI);
    } catch (e) {
      draft.busy = false; draft.step = -1; draft.err = (e as Error).message || "Couldn't summarize that. Try again.";
      if (O && tab === "summary") renderSummary($("#proBody")!);
    }
  };
}
function showDone(noteId: string, title: string, markers: number, byAI: boolean) {
  const body = $("#proBody")!;
  const n = liveNotes().find(n => n.id === noteId);
  body.innerHTML = `<div class="psdone" style="--cc:${courseColor(n?.courseId)}"><span class="psok">✓</span><h2>${esc(n?.title || title)}</h2>
    <p>Your summary is saved as a new note with <b>${markers} marker${markers === 1 ? "" : "s"}</b> on the key passages${byAI ? "" : " (made on this device)"}. They'll come up in Recall, and in the review games.</p>
    <div class="row"><button class="btn primary" id="psOpen">Open the note</button><button class="btn" id="psMore">Summarize another</button><button class="btn" id="psPlay">🎮 Play them</button></div></div>`;
  body.querySelector<HTMLButtonElement>("#psOpen")!.onclick = () => { const go = O?.openNote; closePro(); go?.(noteId); };
  body.querySelector<HTMLButtonElement>("#psMore")!.onclick = () => render();
  body.querySelector<HTMLButtonElement>("#psPlay")!.onclick = () => { tab = "games"; render(); };
}
