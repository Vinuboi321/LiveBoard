import "./friends.css";
import { CHALLENGE_GAMES, currentUser, myClasses, sessionKnown, syncConfigured, type Challenge, type ChallengeGame, type ChallengeQ, type Classmate } from "../sync";
import { course, state } from "../store";
import { gameDeck } from "../pro/deck";
import { $, agoLong, DAY, esc, toast, uid } from "../util";
import { myWeek, points, POINTS, weekStart, watchPages, type Tally } from "./progress";
import { mates, practiceMates, type Link, type Mates } from "./mates";
import { initial, lobby, playDuel, type DuelEnd } from "./duel";
import { playVsGame, raceChart } from "./vsgame";
import { GAMES, onAnswers } from "../pro/games";
import { dropAnswers, gameStats, noteAnswer, recordGame, type Gain } from "../pro/stats";
import { animateGain, gainView } from "../pro/gain";
import { CHECKOUT_URL, isPro, onPro, PLANS, setPro, TRIAL_DAYS, trialLeft, trialUsed } from "../pro/plan";

/* Study crew. Your week (pages finished, markers placed and mastered, points), a leaderboard with your crew and your
   classmates, challenges against classmates (a Quiz Duel or a Pro game, the same questions, live or one after the
   other; src/friends/duel.ts and src/friends/vsgame.ts), and the crew:
   friends whose pages and markers you log and cheer on with kudos. The crew and the feed live on this device;
   classmates and challenges come from the server (src/friends/mates.ts), or practice classmates when signed out.
   Classmate games are part of LiveBoard Pro (src/pro/plan.ts), like the other review games; the rest of the crew is free. */

interface Log { at: number; n: number; m?: number; k?: number } // pages, markers placed, markers mastered
interface Friend { id: string; name: string; emoji: string; color: string; logs: Log[]; kudos: Record<string, number>; addedAt: number }
interface Event { at: number; text: string; emoji: string }
interface Crew { friends: Friend[]; feed: Event[]; goal: number }
type Tab = "board" | "duels" | "crew";
type Metric = "points" | "pages" | "markers" | "mastered";

const KEY = import.meta.env?.VITE_SHOWCASE ? "lb-friends-showcase" : "lb-friends";
const KUDOS = [["🔥", "On fire"], ["👏", "Nice work"], ["🧠", "Big brain"], ["⭐", "Star"]] as const;
const AVATARS = ["🦊", "🐼", "🐸", "🦁", "🐙", "🦄", "🐧", "🐨", "🐯", "🦉"];
const COLORS = ["#3A86FF", "#FF7A1A", "#10C49B", "#A24BFF", "#FF4FA3", "#FFB703", "#00B4D8", "#FF5A5F"];
const METRICS: [Metric, string, string][] = [["points", "Points", "⭐"], ["pages", "Pages", "📄"], ["markers", "Markers", "📍"], ["mastered", "Mastered", "✅"]];

function load(): Crew {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v && Array.isArray(v.friends)) return { friends: v.friends, feed: Array.isArray(v.feed) ? v.feed : [], goal: Number(v.goal) > 0 ? Number(v.goal) : 10 };
  } catch { /* start fresh */ }
  return { friends: [], feed: [], goal: 10 };
}
let crew = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(crew)); } catch { toast("Couldn't save on this device."); } };
const log = (text: string, emoji: string) => { crew.feed.unshift({ at: Date.now(), text, emoji }); crew.feed = crew.feed.slice(0, 40); };
/** The weekly goal, in pages (for the page-finished celebration). */
export const crewGoal = () => load().goal;

const weekOf = (f: Friend): Tally => f.logs.filter(l => l.at >= weekStart()).reduce((t, l) => ({ pages: t.pages + (l.n || 0), markers: t.markers + (l.m || 0), mastered: t.mastered + (l.k || 0) }), { pages: 0, markers: 0, mastered: 0 });
const totalPages = (f: Friend) => f.logs.reduce((s, l) => s + (l.n || 0), 0);
/** Days in a row (up to today or yesterday) with something logged. */
function streak(f: Friend) {
  const days = new Set(f.logs.filter(l => (l.n || 0) + (l.m || 0) + (l.k || 0) > 0).map(l => new Date(l.at).toDateString()));
  let d = Date.now(), n = 0;
  if (!days.has(new Date(d).toDateString())) d -= DAY;
  while (days.has(new Date(d).toDateString())) { n++; d -= DAY; }
  return n;
}
const fmt = (n: number) => n.toLocaleString();

/* What a challenge can be played as: a Quiz Duel, or one of the Pro review games. */
const GAME_INFO: Record<ChallengeGame, { name: string; icon: string; blurb: string }> = {
  quiz: { name: "Quiz Duel", icon: "⚔️", blurb: "15 seconds a question. Right and fast wins." },
  siege: { name: GAMES.siege.name, icon: GAMES.siege.icon, blurb: "A 2½ minute lane battle. Right answers buy your units." },
  fleet: { name: GAMES.fleet.name, icon: GAMES.fleet.icon, blurb: "Right answers are shots. Sink the hidden fleet." },
  rush: { name: GAMES.rush.name, icon: GAMES.rush.icon, blurb: "Catch the right answer as it falls. Three misses, you're out." },
  summit: { name: GAMES.summit.name, icon: GAMES.summit.icon, blurb: "75 seconds up a mountain. Right answers build steps; your streaks drop rocks on theirs." },
  pairup: { name: GAMES.pairup.name, icon: GAMES.pairup.icon, blurb: "The same board of tiles. Race to match each question to its answer." }
};
const gname = (c: { game: ChallengeGame }) => GAME_INFO[c.game].name;

/* ---------- screen state ---------- */
type View = null
  | { kind: "compose"; mate: Classmate; live: boolean; count: number; game: ChallengeGame }
  | { kind: "lobby" | "duel"; id: string }
  | { kind: "result"; id: string; r: DuelEnd; saved: string; them: string; live: boolean; mate: Classmate | null; title: string; game: ChallengeGame; gain: Gain | null };
type Game = { hear(e: string, p: Record<string, unknown>): void; stop(): void; partial?(): DuelEnd | null };
let open = false, tab: Tab = "board", metric: Metric = "points", view: View = null;
let adding = false, logFor: string | null = null, logV = { n: 1, m: 0, k: 0 }, newEmoji = AVATARS[0];
let onClose: (() => void) | null = null, openNoteFn: ((id: string) => void) | null = null;
let src: Mates = mates(), list: Classmate[] | null = null, chs: Challenge[] | null = null, loadErr = "", courseOf = new Map<string, string | null>();
let unsub: (() => void) | null = null, offPro: (() => void) | null = null, game: Game | null = null, link: Link | null = null;
let pickGame: ChallengeGame | null = null, unhookAnswers: (() => void) | null = null; // the game chosen from the Pro screen, before picking who

export function openFriends(o: { onClose?: () => void; openNote?: (id: string) => void; tab?: Tab; play?: string; game?: ChallengeGame } = {}) {
  closeFriends();
  crew = load();
  if (import.meta.env?.VITE_SHOWCASE && !crew.friends.length && !crew.feed.length) sampleCrew();
  open = true; onClose = o.onClose || null; if (o.openNote) openNoteFn = o.openNote;
  pickGame = o.game && o.game !== "quiz" ? o.game : null;
  counted = false;
  adding = false; logFor = null; view = null; tab = o.tab || tab;
  const el = document.createElement("div");
  el.id = "friends"; el.className = "frscreen";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Study crew");
  document.body.appendChild(el);
  el.addEventListener("click", e => { if (e.target === el && !inGame()) closeFriends(); });
  addEventListener("keydown", onEsc);
  src = mates(); // the server when signed in (it may have changed since last time), else practice classmates
  listen();
  offPro?.(); offPro = onPro(() => { if (open && !inGame()) render(); });
  render();
  void refreshMates().then(() => { const c = o.play ? chs?.find(x => x.id === o.play) : null; if (c && open) playChallenge(c); });
}
export function closeFriends() {
  if (!open) return;
  leaveGame();
  open = false; logFor = null; adding = false; view = null;
  unsub?.(); unsub = null; offPro?.(); offPro = null;
  removeEventListener("keydown", onEsc);
  $("#friends")?.remove();
  const cb = onClose; onClose = null; cb?.();
}
function listen() { unsub?.(); unsub = src.subscribe(async (id, kind) => { await refreshMates(); if (kind === "changed") announceResult(id); }); }
const inGame = () => view?.kind === "lobby" || view?.kind === "duel";
function onEsc(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (inGame()) { $<HTMLButtonElement>("#friends .frback")?.click(); return; }
  if (view) { view = null; render(); return; }
  if (adding) { $("#frCancel")?.click(); return; }
  if (logFor) { logFor = null; adding = false; render(); } else closeFriends();
}

async function refreshMates() {
  try {
    const [m, c] = await Promise.all([src.mates(weekStart()), src.challenges()]);
    list = m; chs = c; loadErr = "";
    if (!src.practice) setWaiting(c);
    if (!src.practice) { const mine = await myClasses(); courseOf = new Map((mine || []).map(x => [x.id, x.courseId])); }
  } catch (e) { loadErr = (e as Error).message; list = list || []; chs = chs || []; }
  if (open && !inGame() && view?.kind !== "compose") keepScroll(render);
}

function ring(pct: number, color: string, inner: string, size = 54) {
  return `<span class="frring" style="--p:${Math.min(100, pct)};--c:${color};width:${size}px;height:${size}px">${inner}</span>`;
}

/* ---------- the hub ---------- */
function render() {
  const el = $("#friends");
  if (!el || inGame() || (adding && el.querySelector("#frName"))) return;
  if (view?.kind === "result") { renderResult(el, view); return; }
  const w = myWeek();
  const toPlay = (chs || []).filter(c => !c.mine && c.myScore === null && !c.declined).length;
  el.innerHTML = `<section class="frsheet">
    <header class="frhead"><div><span class="frkick">Study crew</span><h2>Keep each other going</h2></div>
      <div class="frgoal"><span>Weekly goal</span><button class="frstep" data-goal="-1" aria-label="Lower the goal">−</button><b>${crew.goal}</b><button class="frstep" data-goal="1" aria-label="Raise the goal">+</button><span>pages</span></div>
      <button class="iconbtn frclose" aria-label="Close" title="Close (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
    <div class="frbody">
      <div class="frmain">
        ${meCard(w)}
        <div class="frtabs" role="tablist">
          <button role="tab" data-tab="board" aria-selected="${tab === "board"}">🏆 Leaderboard</button>
          <button role="tab" data-tab="duels" aria-selected="${tab === "duels"}">⚔️ Challenges${isPro() ? "" : ` <span class="frpro">PRO</span>`}${toPlay ? `<span class="frbadge" aria-label="${toPlay} to play">${toPlay}</span>` : ""}</button>
          <button role="tab" data-tab="crew" aria-selected="${tab === "crew"}">👥 Crew</button>
        </div>
        <div class="frpanel" role="tabpanel">${tab === "board" ? boardTab(w) : tab === "duels" ? duelsTab() : crewTab()}</div>
      </div>
      <aside class="frfeed"><h3>Activity</h3>${crew.feed.length ? `<ol>${crew.feed.slice(0, 16).map(e => `<li><span class="fe">${e.emoji}</span><span>${esc(e.text)}<small>${agoLong(e.at)}</small></span></li>`).join("")}</ol>` : `<p class="frnone">Pages, kudos and duels show up here.</p>`}
        <p class="frfine">Your crew and this feed are kept on this device. Classmates and duels go through your account.</p></aside>
    </div>${adding ? addForm() : ""}</section>`;
  if (adding) el.querySelectorAll<HTMLElement>(".frhead, .frbody").forEach(node => node.inert = true);
  wire(el);
  if (!counted) { counted = true; countUp(el); }
}
let counted = false;
/** Numbers roll up from zero the first time the hub draws. */
function countUp(root: HTMLElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const els = [...root.querySelectorAll<HTMLElement>("[data-count]")], t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3);
    for (const el of els) if (el.isConnected) el.textContent = fmt(Math.round(Number(el.dataset.count) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function meCard(w: ReturnType<typeof myWeek>) {
  const pct = Math.round((100 * w.pages) / crew.goal), hit = w.pages >= crew.goal;
  const tile = (m: Metric, icon: string, n: number, label: string, pts: number) =>
    `<button class="frtile" data-m="${m}" data-metric-go="${m}" title="Rank the leaderboard by ${label}"><i aria-hidden="true">${icon}</i><b data-count="${n}">${n}</b><span>${label}</span><em>+${pts} each</em></button>`;
  return `<div class="frme ${hit ? "hit" : ""}">
    <div class="frmering">${ring(pct, hit ? "var(--good)" : "var(--cobalt)", "", 112)}<span class="frmeval"><span><b data-count="${w.pages}">${w.pages}</b><small>of ${crew.goal}<br>pages</small></span></span>${hit ? `<span class="frmedal" aria-hidden="true">🏆</span>` : ""}</div>
    <div class="frmestats">
      <div class="frpts"><b data-count="${w.points}">${fmt(w.points)}</b><span>points this week${hit ? " · goal hit! 🏆" : ""}</span></div>
      ${nudge(w)}
      <div class="frtiles">${tile("pages", "📄", w.pages, w.pages === 1 ? "page done" : "pages done", POINTS.page)}${tile("markers", "📍", w.markers, w.markers === 1 ? "marker placed" : "markers placed", POINTS.marker)}${tile("mastered", "✅", w.mastered, "mastered", POINTS.mastered)}</div>
    </div>
    <div class="frgoing"><h4>Pages in progress</h4>
      ${w.going.length ? w.going.map(g => `<button class="frpage" ${openNoteFn ? `data-open="${g.n.id}"` : "disabled"} title="${openNoteFn ? "Open this page" : ""}">
        <span class="frpt">${esc(g.n.title || "Untitled")}</span><span class="frpgo" aria-hidden="true">+${POINTS.page} →</span><i class="frpbar" style="--p:${Math.round(g.p * 100)}%"></i><small>${Math.round(g.p * 100)}% · ${esc(g.need)} to finish</small></button>`).join("")
        : `<p class="frnone">${w.pages ? "Every page you worked on this week is finished. 🎉" : "Write a page or place markers, and it shows up here as you go."}</p>`}
    </div></div>`;
}
/** Who's just ahead of you on points, and roughly what it takes to pass them. */
function nudge(w: Tally) {
  const rs = rows(w).sort((a, b) => points(b.t) - points(a.t) || Number(!!b.me) - Number(!!a.me));
  const i = rs.findIndex(r => r.me);
  if (rs.length < 2) return "";
  if (i === 0) { const lead = points(w) - points(rs[1].t); return `<div class="frnudge lead"><span aria-hidden="true">👑</span>${lead ? `You lead by <b>${fmt(lead)}</b> pts. Keep it up!` : `Tied for first. One page breaks it!`}</div>`; }
  const ahead = rs[i - 1], gap = points(ahead.t) - points(w) + 1, pages = Math.ceil(gap / POINTS.page);
  return `<div class="frnudge" style="--c:${ahead.color}"><span class="frnav">${ahead.av}</span><span><b>${fmt(gap)}</b> pts to pass ${esc(ahead.name)}: about ${pages} page${pages === 1 ? "" : "s"}</span></div>`;
}

/* ---------- leaderboard ---------- */
type Row = { key: string; name: string; av: string; color: string; t: Tally; me?: boolean; mate?: Classmate; emoji?: boolean };
function rows(w: Tally): Row[] {
  const me: Row = { key: "me", name: meName(), av: initial(meName()), color: "var(--cobalt)", t: w, me: true };
  const seen = new Set<string>();
  const ms = (list || []).filter(m => (seen.has(m.userId) ? false : (seen.add(m.userId), true)))
    .map((m, i): Row => ({ key: "m-" + m.userId, name: m.name, av: initial(m.name), color: COLORS[(i + 3) % COLORS.length], t: { pages: m.pages, markers: m.markers, mastered: m.mastered }, mate: m }));
  const fs = crew.friends.map((f): Row => ({ key: f.id, name: f.name, av: f.emoji, color: f.color, t: weekOf(f), emoji: true }));
  return [me, ...ms, ...fs];
}
const value = (r: Row) => (metric === "points" ? points(r.t) : r.t[metric]);
const UNIT: Record<Metric, string> = { points: "pts", pages: "pages", markers: "markers", mastered: "mastered" };
const av = (r: Row, cls = "fravs") => `<span class="${cls} ${r.emoji ? "emo" : "init"}">${r.av}</span>`;
const duelBtn = (r: Row) => (r.mate ? `<button class="frduel" data-challenge="${r.mate.userId}" title="Challenge ${esc(r.name)} to a game" aria-label="Challenge ${esc(r.name)}">⚔️</button>` : "");
function boardTab(w: Tally) {
  const rs = rows(w).sort((a, b) => value(b) - value(a) || Number(!!b.me) - Number(!!a.me));
  const goalLine = metric === "pages" ? crew.goal : 0;
  const top = Math.max(1, goalLine, ...rs.map(value));
  const podium = rs.length >= 3 ? rs.slice(0, 3) : [];
  const rest = podium.length ? rs.slice(3) : rs;
  const pod = (r: Row, place: number) => `<div class="frpod p${place} ${r.me ? "me" : ""}" style="--c:${r.color};--i:${3 - place}">
      ${place === 1 && value(r) ? `<span class="frcrown" aria-hidden="true">👑</span>` : ""}${av(r, "frpav")}
      <b class="frpname">${esc(r.name)}${r.me && r.name !== "You" ? " <small>(you)</small>" : ""}</b>
      <span class="frpval"><b data-count="${value(r)}">${fmt(value(r))}</b> ${UNIT[metric]}</span>${duelBtn(r)}
      <div class="frped"><span>${place}</span></div></div>`;
  return `<div class="frmetric" role="group" aria-label="Rank by">${METRICS.map(([k, l, e]) => `<button data-metric="${k}" aria-pressed="${metric === k}">${e} ${l}</button>`).join("")}</div>
    ${podium.length ? `<div class="frpodium" aria-label="Top three this week">${pod(podium[1], 2)}${pod(podium[0], 1)}${pod(podium[2], 3)}</div>` : ""}
    ${rest.length ? `<div class="frboard" aria-label="This week">${rest.map((r, k) => { const i = k + (podium.length ? 3 : 0); return `<div class="frbar ${r.me ? "me" : ""}" style="--c:${r.color};--d:${k * 60}ms">
      <span class="frrank">${i === 0 && value(r) ? "👑" : i + 1}</span>${av(r)}
      <span class="frnm"><span>${esc(r.name)}${r.me && r.name !== "You" ? " <small>(you)</small>" : ""}${r.mate ? ` <span class="frtag">${src.practice ? "practice" : "class"}</span>` : ""}</span>
        <small class="frbreak">📄 ${r.t.pages} · 📍 ${r.t.markers} · ✅ ${r.t.mastered}</small></span>
      <span class="frtrack"><i style="width:${Math.max(2, (100 * value(r)) / top)}%"></i>${goalLine ? `<u style="left:${(100 * goalLine) / top}%" title="Goal"></u>` : ""}</span>
      <b>${fmt(value(r))}</b>${duelBtn(r) || "<span></span>"}</div>`; }).join("")}</div>` : ""}
    ${rs.length === 1 ? `<div class="frhint">It's just you so far. <button class="linkbtn" data-tab="crew">Add your crew</button> or <button class="linkbtn" data-tab="duels">find classmates</button> to race this week.</div>` : ""}
    <p class="frfine">Points: ${POINTS.page} a finished page, ${POINTS.marker} a marker placed, ${POINTS.mastered} a marker mastered. Classmates' numbers come from the course they linked to the class; your crew's are what you log.</p>`;
}

/* ---------- challenges ---------- */
function record() {
  let w = 0, l = 0, t = 0;
  for (const c of chs || []) if (c.myScore !== null && c.theirScore !== null) { if (c.myScore > c.theirScore) w++; else if (c.myScore < c.theirScore) l++; else t++; }
  return { w, l, t };
}
const fresh = (c: Challenge) => Date.now() - c.createdAt < 20 * 60_000;
function duelsTab() {
  if (!isPro()) return lockedDuels();
  if (view?.kind === "compose") return composeView(view);
  if (!list || !chs) return `<div class="frloading"><span class="frspin" aria-hidden="true"></span> Finding your classmates…</div>`;
  const mine = chs.filter(c => !c.declined);
  const yourTurn = mine.filter(c => c.myScore === null);
  const waiting = mine.filter(c => c.myScore !== null && c.theirScore === null);
  const done = mine.filter(c => c.myScore !== null && c.theirScore !== null).slice(0, 8);
  const r = record();
  const byClass = new Map<string, Classmate[]>();
  for (const m of list) byClass.set(m.className, [...(byClass.get(m.className) || []), m]);
  const why = !src.practice ? "" : syncConfigured() ? "Sign in and join a class with a friend to challenge them for real." : "With an account, you can challenge real classmates.";
  return `${src.practice ? `<div class="frpractice"><span aria-hidden="true">🎯</span><div><b>Practice mode.</b> These classmates are samples who play their own side, so you can try a duel. ${why}</div></div>` : ""}
    ${loadErr ? `<div class="frerr">${esc(loadErr)}</div>` : ""}
    <div class="frduelhero"><div><h3>Classmate games</h3><p>Challenge someone in your class to a <b>Quiz Duel</b> or any Pro game: ${CHALLENGE_GAMES.slice(1).map(k => `${GAME_INFO[k].icon} ${GAME_INFO[k].name}`).join(", ")}. You both get the <b>same questions</b>, made from your markers. Play <b>live 1v1</b>, or set a score for them to beat.</p></div>
      <div class="frrecord" title="Your record"><span><b>${r.w}</b>won</span><span><b>${r.l}</b>lost</span><span><b>${r.t}</b>tied</span><span class="lv"><b>${gameStats().level.level}</b>level</span></div></div>
    ${pickGame ? `<div class="frpick"><span aria-hidden="true">${GAME_INFO[pickGame].icon}</span><div><b>Who do you want to play ${esc(GAME_INFO[pickGame].name)} with?</b><small>Pick a classmate below, live or beat-my-score.</small></div><button class="linkbtn" data-unpick>Any game</button></div>` : ""}
    ${yourTurn.length ? `<h4 class="frh">Your turn</h4><div class="frchs">${yourTurn.map(c => chCard(c, "turn")).join("")}</div>` : ""}
    <h4 class="frh">Classmates</h4>
    ${list.length ? [...byClass].map(([cls, ms]) => `<div class="frclass"><span class="frclassname">${esc(cls)}</span><div class="frmates">${ms.map(m => `<div class="frmate">
        <span class="frmav">${initial(m.name)}</span><div class="frmwho"><b>${esc(m.name)}</b><small>📄 ${m.pages} · 📍 ${m.markers} · ✅ ${m.mastered} this week</small></div>
        <div class="frmbtns"><button class="btn small" data-challenge="${m.userId}" data-mode="async" title="Same questions, one after the other">🎯 Beat my score</button><button class="btn small primary" data-challenge="${m.userId}" data-mode="live" title="Play at the same time">⚡ Live 1v1</button></div></div>`).join("")}</div></div>`).join("")
      : `<div class="frempty small"><h3>No classmates yet</h3><p>Duels are for people in a class with you. Make a study class from <b>Classes</b> and share its code with a friend, or join theirs.</p><button class="btn" data-practice>Practice against a sample classmate</button></div>`}
    ${waiting.length ? `<h4 class="frh">Waiting on them</h4><div class="frchs">${waiting.map(c => chCard(c, "wait")).join("")}</div>` : ""}
    ${done.length ? `<h4 class="frh">Results</h4><div class="frchs">${done.map(c => chCard(c, "done")).join("")}</div>` : ""}`;
}
/** Classmate games without Pro: what they are, and the way in (the same free trial or checkout as the Pro screen). */
function lockedDuels() {
  const waiting = (chs || []).filter(c => !c.mine && c.myScore === null && !c.declined);
  const names = [...new Set(waiting.map(c => c.them))];
  const cta = CHECKOUT_URL ? `Upgrade · ${PLANS.monthly.price}${PLANS.monthly.per}` : trialUsed() ? "Your free trial has ended" : `Start ${TRIAL_DAYS}-day free trial`;
  return `<div class="frlock" id="frLock">
    <div class="frlockart" aria-hidden="true"><span>⚡</span><span>⚔️</span><span>🎯</span></div>
    <span class="frpro big">LiveBoard Pro</span>
    <h3>Classmate games are part of Pro</h3>
    <p>Take on someone in your class with the same questions, made from your markers, in a Quiz Duel, Tower Siege, Fleet Hunt or Marker Rush: <b>live 1v1</b> at the same moment, or set a score for them to <b>beat</b>.</p>
    ${names.length ? `<div class="frlockwait"><span class="frmav sm">${initial(names[0])}</span><b>${esc(names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} other${names.length === 2 ? "" : "s"}`)} challenged you.</b> Go Pro to play ${waiting.length === 1 ? "it" : "them"}.</div>` : ""}
    <div class="row"><button class="btn primary big" data-gopro ${!CHECKOUT_URL && trialUsed() ? "disabled" : ""}>${cta}</button><button class="btn" data-seepro>See everything in Pro</button></div>
    <p class="frfine">${CHECKOUT_URL ? "Checkout opens in a new tab." : trialUsed() ? "Payments aren't connected yet, so Pro can't be bought here." : `Payments aren't connected yet, so this turns Pro on for this device for ${TRIAL_DAYS} days.`} Your week, the leaderboard and your crew stay free.</p>
  </div>`;
}
/** Sends someone without Pro to the classmate games paywall. Returns true when they have Pro. */
function needPro() {
  if (isPro()) return true;
  tab = "duels"; view = null; render();
  const l = $("#friends #frLock");
  l?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  l?.classList.remove("nudge"); void l?.offsetWidth; l?.classList.add("nudge");
  return false;
}
function chCard(c: Challenge, as: "turn" | "wait" | "done") {
  const n = c.questions.length, head = `<span class="frmav sm">${initial(c.them)}<i class="frgi" title="${esc(gname(c))}">${GAME_INFO[c.game].icon}</i></span>`;
  const what = `${esc(gname(c))}${c.title ? ` · ${esc(c.title)}` : ""}${c.game === "quiz" ? ` · ${n} questions` : ""}`;
  if (as === "turn") {
    const live = c.live && !c.mine && c.theirScore === null && fresh(c);
    const msg = c.mine ? `You still need to play your side` : live ? `${esc(c.them)} wants to play live` : c.theirScore !== null ? `${esc(c.them)} scored ${fmt(c.theirScore)}. Beat it!` : `${esc(c.them)} challenged you`;
    return `<div class="frch turn ${live ? "live" : ""}">${head}<div class="frchtxt"><b>${msg}</b><small>${what} · ${agoLong(c.createdAt)}</small></div>
      <div class="frmbtns"><button class="btn small primary" data-play="${c.id}">${live ? "⚡ Join live" : "Play"}</button>${!c.mine ? `<button class="linkbtn" data-decline="${c.id}">Not now</button>` : ""}</div></div>`;
  }
  if (as === "wait") return `<div class="frch">${head}<div class="frchtxt"><b>Waiting for ${esc(c.them)}</b><small>You scored ${fmt(c.myScore!)} · ${what} · ${agoLong(c.createdAt)}</small></div><span class="frchst" aria-hidden="true">⏳</span></div>`;
  const res = c.myScore! > c.theirScore! ? "won" : c.myScore! < c.theirScore! ? "lost" : "tied";
  return `<div class="frch ${res}">${head}<div class="frchtxt"><b>${res === "won" ? "You won" : res === "lost" ? "You lost" : "Tie"} · ${fmt(c.myScore!)} – ${fmt(c.theirScore!)}</b><small>vs ${esc(c.them)} · ${what} · ${agoLong(c.finishedAt || c.createdAt)}</small></div>
    <button class="btn small" data-rematch="${c.id}">Rematch</button></div>`;
}
function composeView(v: Extract<View, { kind: "compose" }>) {
  const courseId = courseOf.get(v.mate.classId) || null, cname = courseId ? course(courseId)?.name : null;
  const n = v.game === "quiz" ? v.count : GAME_QS;
  const { deck, own } = gameDeck(n, courseId);
  const fromCourse = courseId ? deck.filter(q => q.course === courseId).length : 0;
  const where = own === 0 ? `You have no markers with questions yet, so this round uses the sample deck. Place markers to play on your own material.`
    : courseId && fromCourse ? `${Math.min(fromCourse, n)} of the ${Math.min(deck.length, n)} questions come from your <b>${esc(cname || "class")}</b> markers and notes.`
    : `Questions come from your markers and notes.`;
  const info = GAME_INFO[v.game], quiz = v.game === "quiz";
  return `<div class="frcompose">
    <button class="linkbtn frcback" data-cancel-compose>← Classmates</button>
    <div class="frcwho"><span class="frmav big">${initial(v.mate.name)}</span><div><span class="frkick">${esc(info.name)}</span><h3>Challenge ${esc(v.mate.name)}</h3><small>${esc(v.mate.className)}</small></div></div>
    <div class="frgames" role="radiogroup" aria-label="Game">${CHALLENGE_GAMES.map(k => `<button role="radio" aria-checked="${v.game === k}" data-game="${k}" class="g-${k}"><span aria-hidden="true">${GAME_INFO[k].icon}</span><b>${esc(GAME_INFO[k].name)}</b><small>${esc(GAME_INFO[k].blurb)}</small></button>`).join("")}</div>
    <div class="frmodes" role="radiogroup" aria-label="How you'll play">
      <button role="radio" aria-checked="${v.live}" data-live="1"><span aria-hidden="true">⚡</span><b>Live 1v1</b><small>${quiz ? "Play at the same moment. You see when they answer, and the lead swings question by question." : "Play at the same moment and watch their score climb. Three right in a row hits their game; theirs hit yours."}</small></button>
      <button role="radio" aria-checked="${!v.live}" data-live="0"><span aria-hidden="true">🎯</span><b>Beat my score</b><small>${quiz ? "You play now; they get the same questions later and race your run, question by question." : "You play now; they get the same questions later and race your score as it was at each moment."}</small></button>
    </div>
    ${quiz ? `<div class="frcount"><span>Questions</span>${[5, 8, 12].map(c => `<button data-count="${c}" aria-pressed="${v.count === c}">${c}</button>`).join("")}<small>up to ${Math.ceil((v.count * 15) / 60)} min</small></div>` : ""}
    <p class="frnote">${where} Same questions, same order for both of you. ${quiz ? "15 seconds each: 100 for a right answer, up to 100 more for speed." : `${esc(info.blurb)} The higher score wins.`}</p>
    <div class="row"><button class="btn primary big" data-send>${v.live ? `⚡ Send & wait for ${esc(v.mate.name)}` : "🎯 Send & play now"}</button></div></div>`;
}
const GAME_QS = 24; // questions sent with a game challenge; the game deals them round and round

/** Opens the challenge form for a classmate, scrolled into view. */
function compose(mate: Classmate, live: boolean, count: number, game: ChallengeGame = pickGame || "quiz") {
  if (!needPro()) return;
  tab = "duels"; view = { kind: "compose", mate, live, count, game };
  render();
  $("#friends .frcompose")?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/* ---------- crew ---------- */
function crewTab() {
  const ranked = [...crew.friends].sort((a, b) => points(weekOf(b)) - points(weekOf(a)) || totalPages(b) - totalPages(a));
  return crew.friends.length ? `<div class="frcards">${ranked.map(card).join("")}<button class="fradd" id="frAdd"><span>＋</span>Add a friend</button></div>`
    : `<div class="frempty"><div class="frempty-art" aria-hidden="true">${AVATARS.slice(0, 5).map((a, i) => `<span style="--i:${i}">${a}</span>`).join("")}</div><h3>Study's better with a crew</h3><p>Add the friends you study with. Log the pages they finish and the markers they place, send kudos when they crush it, and race to the weekly goal together.</p><div class="row"><button class="btn primary" id="frAdd">Add your first friend</button><button class="btn" id="frSample">Try a sample crew</button></div></div>`;
}
function card(f: Friend) {
  const t = weekOf(f), pct = Math.round((100 * t.pages) / crew.goal), s = streak(f), done = t.pages >= crew.goal;
  const step = (k: "n" | "m" | "k", label: string, icon: string) => `<div class="frlogrow"><span>${icon} ${label}</span><button class="frstep" data-v="${k}" data-d="-1" aria-label="One fewer: ${label}">−</button><b>${logV[k]}</b><button class="frstep" data-v="${k}" data-d="1" aria-label="One more: ${label}">+</button></div>`;
  return `<article class="frcard ${done ? "done" : ""}" style="--c:${f.color}" data-f="${f.id}">
    <div class="frtop">${ring(pct, f.color, `<span class="frav">${f.emoji}</span>`)}
      <div class="frwho"><h4>${esc(f.name)}</h4><span>${s ? `🔥 ${s}-day streak` : "No streak yet"} · ${fmt(points(t))} pts</span></div>
      <button class="frx" data-del="${f.id}" aria-label="Remove ${esc(f.name)}" title="Remove">⋯</button></div>
    <div class="frweek"><b>${t.pages}</b><span>/ ${crew.goal} pages this week</span>${done ? `<em>Goal hit! 🎉</em>` : ""}</div>
    <div class="frmini"><span>📍 ${t.markers} markers</span><span>✅ ${t.mastered} mastered</span></div>
    ${logFor === f.id ? `<div class="frlog"><span>What did ${esc(f.name)} finish?</span>${step("n", "Pages", "📄")}${step("m", "Markers", "📍")}${step("k", "Mastered", "✅")}
        <div class="frlogrow end"><button class="linkbtn" data-cancel>Cancel</button><button class="btn primary small" data-submit="${f.id}">Log it</button></div></div>`
      : `<button class="btn frlogbtn" data-log="${f.id}">📝 Log pages & markers</button>`}
    <div class="frkudos" role="group" aria-label="Send kudos to ${esc(f.name)}">${KUDOS.map(([e, l]) => `<button class="frk" data-k="${e}" data-to="${f.id}" title="${l}">${e}<b>${f.kudos[e] || ""}</b></button>`).join("")}</div>
  </article>`;
}
function addForm() {
  return `<div class="frform" role="dialog" aria-modal="true" aria-label="Add a friend"><div class="frinvite"><span class="frkick">Study crew</span><h3>Add a friend</h3>
    <label><span>Name</span><input id="frName" maxlength="24" placeholder="e.g. Maya" autocomplete="off"></label>
    <div><span class="frlbl">Avatar</span><div class="fremojis">${AVATARS.map(a => `<button data-av="${a}" aria-pressed="${a === newEmoji}">${a}</button>`).join("")}</div></div>
    <div class="row"><button class="btn primary" id="frSave">Add to crew</button><button class="btn" id="frCancel">Cancel</button></div></div></div>`;
}

/** Redraws without losing the place: the main column scrolls on wide screens, the whole body on narrow ones. */
function keepScroll(fn: () => void) {
  const at = ["#friends .frmain", "#friends .frbody"].map(sel => $(sel)?.scrollTop || 0);
  fn();
  ["#friends .frmain", "#friends .frbody"].forEach((sel, i) => { const el = $(sel); if (el) el.scrollTop = at[i]; });
}

function wire(el: HTMLElement) {
  const on = (sel: string, fn: (b: HTMLButtonElement) => void) => el.querySelectorAll<HTMLButtonElement>(sel).forEach(b => b.addEventListener("click", () => fn(b)));
  el.querySelector<HTMLButtonElement>(".frclose")!.onclick = closeFriends;
  on("[data-goal]", b => { crew.goal = Math.max(1, Math.min(99, crew.goal + +b.dataset.goal!)); save(); keepScroll(render); });
  on("[data-tab]", b => { tab = b.dataset.tab as Tab; view = null; keepScroll(render); });
  on("[data-metric]", b => { metric = b.dataset.metric as Metric; keepScroll(render); });
  on("[data-metric-go]", b => { metric = b.dataset.metricGo as Metric; tab = "board"; view = null; keepScroll(render); $("#friends .frmetric")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
  on("[data-open]", b => { const id = b.dataset.open!, go = openNoteFn; closeFriends(); go?.(id); });
  // challenges
  on("[data-challenge]", b => { const m = list?.find(x => x.userId === b.dataset.challenge); if (m) compose(m, b.dataset.mode !== "async", 8); });
  on("[data-cancel-compose]", () => { view = null; keepScroll(render); });
  on("[data-gopro]", () => {
    if (CHECKOUT_URL) { const u = new URL(CHECKOUT_URL); u.searchParams.set("plan", "monthly"); window.open(u.toString(), "_blank", "noopener"); return; }
    setPro(true, "monthly", true);
    toast(`Pro is on for this device for ${trialLeft() ?? TRIAL_DAYS} days. Go duel!`, 4000);
    log("You unlocked classmate games with LiveBoard Pro", "⚡"); save();
  });
  on("[data-seepro]", () => { const go = openNoteFn || (() => {}); closeFriends(); void import("../pro/pro").then(m => m.openPro({ openNote: go, onClose: () => openFriends({ tab: "duels" }) })); });
  on("[data-live]", b => { if (view?.kind === "compose") { view.live = b.dataset.live === "1"; keepScroll(render); } });
  on("[data-game]", b => { if (view?.kind === "compose") { view.game = b.dataset.game as ChallengeGame; keepScroll(render); } });
  on("[data-unpick]", () => { pickGame = null; keepScroll(render); });
  on("[data-count]", b => { if (view?.kind === "compose") { view.count = +b.dataset.count!; keepScroll(render); } });
  on("[data-send]", b => { if (view?.kind === "compose") void send(view, b); });
  on("[data-play]", b => { const c = chs?.find(x => x.id === b.dataset.play); if (c) playChallenge(c); });
  on("[data-decline]", async b => { b.disabled = true; try { await src.decline(b.dataset.decline!); } catch (e) { toast((e as Error).message); } await refreshMates(); });
  on("[data-rematch]", b => {
    const c = chs?.find(x => x.id === b.dataset.rematch), m = c && list?.find(x => x.classId === c.classId && x.name === c.them);
    if (!c || !m) { toast("They're not in a class with you any more."); return; }
    compose(m, c.live, c.questions.length >= 12 ? 12 : c.questions.length >= 8 ? 8 : 5, c.game);
  });
  on("[data-practice]", () => { src = practiceMates(); list = null; chs = null; listen(); render(); void refreshMates(); });
  // crew
  el.querySelector<HTMLButtonElement>("#frAdd")?.addEventListener("click", () => { adding = true; render(); el.querySelector<HTMLInputElement>("#frName")?.focus(); });
  el.querySelector<HTMLButtonElement>("#frSample")?.addEventListener("click", sampleCrew);
  on("[data-av]", b => { newEmoji = b.dataset.av!; el.querySelectorAll("[data-av]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); });
  el.querySelector<HTMLButtonElement>("#frCancel")?.addEventListener("click", () => { adding = false; keepScroll(render); el.querySelector<HTMLElement>("#frAdd")?.focus(); });
  const name = el.querySelector<HTMLInputElement>("#frName");
  const add = () => {
    const n = name?.value.trim().replace(/\s+/g, " ").slice(0, 24);
    if (!n) { name?.focus(); return; }
    if (crew.friends.some(f => f.name.toLowerCase() === n.toLowerCase())) { toast(`${n} is already in your crew.`); return; }
    crew.friends.push({ id: uid(), name: n, emoji: newEmoji, color: COLORS[crew.friends.length % COLORS.length], logs: [], kudos: {}, addedAt: Date.now() });
    log(`${n} joined your crew`, newEmoji);
    adding = false; tab = "crew"; newEmoji = AVATARS[crew.friends.length % AVATARS.length]; save(); render();
  };
  el.querySelector<HTMLButtonElement>("#frSave")?.addEventListener("click", add);
  name?.addEventListener("keydown", e => { if (e.key === "Enter") add(); });
  on("[data-log]", b => { logFor = b.dataset.log!; logV = { n: 1, m: 0, k: 0 }; keepScroll(render); });
  on("[data-v]", b => { const k = b.dataset.v as "n" | "m" | "k"; logV[k] = Math.max(0, Math.min(99, logV[k] + +b.dataset.d!)); keepScroll(render); });
  on("[data-cancel]", () => { logFor = null; keepScroll(render); });
  on("[data-submit]", b => {
    const f = crew.friends.find(f => f.id === b.dataset.submit);
    if (!f) return;
    const v = { ...logV };
    if (!v.n && !v.m && !v.k) { toast("Add at least one page or marker."); return; }
    const before = weekOf(f).pages;
    f.logs.push({ at: Date.now(), n: v.n, m: v.m, k: v.k });
    const parts = [v.n && `${v.n} page${v.n === 1 ? "" : "s"}`, v.m && `${v.m} marker${v.m === 1 ? "" : "s"}`, v.k && `${v.k} mastered`].filter(Boolean);
    log(`${f.name} finished ${parts.join(", ")} (+${points({ pages: v.n, markers: v.m, mastered: v.k })} pts)`, v.n ? "📄" : "📍");
    const hit = before < crew.goal && weekOf(f).pages >= crew.goal;
    if (hit) log(`${f.name} hit the weekly goal!`, "🎉");
    logFor = null; save(); keepScroll(render);
    const c = $(`#friends [data-f="${CSS.escape(f.id)}"]`);
    if (c) { c.classList.add("bump"); burst(c, hit ? "🎉" : v.n ? "📄" : "📍"); }
  });
  on("[data-k]", b => {
    const f = crew.friends.find(f => f.id === b.dataset.to);
    if (!f) return;
    const k = b.dataset.k!;
    f.kudos[k] = (f.kudos[k] || 0) + 1;
    log(`You gave ${f.name} ${k} ${KUDOS.find(x => x[0] === k)?.[1].toLowerCase() || "kudos"}`, k);
    save();
    burst(b, k); // from where the button is now, before the redraw replaces it
    keepScroll(render);
    $(`#friends [data-k="${k}"][data-to="${CSS.escape(f.id)}"]`)?.classList.add("pop");
  });
  el.querySelectorAll<HTMLButtonElement>("[data-del]").forEach(b => {
    let armed = 0;
    b.onclick = () => {
      const f = crew.friends.find(f => f.id === b.dataset.del);
      if (!f) return;
      if (Date.now() - armed > 3000) { armed = Date.now(); b.textContent = "Remove?"; b.classList.add("armed"); setTimeout(() => { if (b.isConnected) { b.textContent = "⋯"; b.classList.remove("armed"); } }, 3000); return; }
      crew.friends = crew.friends.filter(x => x.id !== f.id);
      log(`${f.name} left your crew`, "👋");
      save(); render();
    };
  });
}

/* ---------- playing a duel ---------- */
const meName = () => state.meta.displayName?.split(" ")[0] || "You";
async function send(v: Extract<View, { kind: "compose" }>, btn: HTMLButtonElement) {
  if (!needPro()) return;
  const courseId = courseOf.get(v.mate.classId) || null;
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const deck = gameDeck(40, courseId).deck; // your own questions first, the sample deck only to fill the round
  const qs: ChallengeQ[] = [...deck.filter(q => q.own), ...deck.filter(q => !q.own)].slice(0, v.game === "quiz" ? v.count : GAME_QS)
    .map(q => ({ q: clip(q.q, 400), a: clip(q.a, 200), choices: q.choices.slice(0, 4).map(c => clip(c, 200)), from: clip(q.from, 80) }))
    .filter(q => q.choices.includes(q.a));
  if (qs.length < 3) { toast("Place a few markers first: a challenge needs at least 3 questions."); return; }
  const title = (courseId && course(courseId)?.name) || (src.practice ? "Quick review" : v.mate.className);
  btn.disabled = true; btn.textContent = "Sending…";
  let id: string;
  try { id = await src.send(v.mate.classId, v.mate.userId, v.live, title, qs, v.game); }
  catch (e) { toast((e as Error).message, 5000); btn.disabled = false; render(); return; }
  log(`You challenged ${v.mate.name} to ${v.live ? "a live " : ""}${GAME_INFO[v.game].name}`, GAME_INFO[v.game].icon); save();
  pickGame = null;
  const c: Challenge = { id, classId: v.mate.classId, game: v.game, live: v.live, title, mine: true, them: v.mate.name, questions: qs, myScore: null, myRight: null, myDetail: null, theirScore: null, theirRight: null, theirDetail: null, declined: false, createdAt: Date.now(), finishedAt: null };
  chs = [c, ...(chs || [])];
  start(c, v.live ? "lobby" : "ghost", v.mate);
}
function playChallenge(c: Challenge) {
  if (!needPro()) return;
  if (c.myScore !== null) { toast("You've already played this one."); return; }
  tab = "duels";
  const mate = list?.find(x => x.classId === c.classId && x.name === c.them) || null;
  start(c, c.live && !c.mine && c.theirScore === null && fresh(c) ? "lobby" : "ghost", mate);
}

/** Runs a challenge: a lobby first for a live one, then the duel, then the result. */
function start(c: Challenge, how: "lobby" | "ghost", mate: Classmate | null) {
  const el = $("#friends");
  if (!el) return;
  leaveGame();
  view = { kind: how === "lobby" ? "lobby" : "duel", id: c.id };
  el.innerHTML = `<section class="frsheet frplay ${c.game === "quiz" ? "" : "frgame"}"><header class="frhead"><button class="linkbtn frback">← Leave</button><div><span class="frkick">${esc(gname(c))}${c.live ? " · live" : ""}</span><h2>${esc(meName())} vs ${esc(c.them)}</h2></div></header><div class="frstage"></div></section>`;
  const stage = el.querySelector<HTMLElement>(".frstage")!;
  const back = el.querySelector<HTMLButtonElement>(".frback")!;
  let armed = 0;
  back.onclick = () => {
    const p = view?.kind === "duel" ? game?.partial?.() : null;
    if (p) {
      if (Date.now() - armed > 3000) { armed = Date.now(); back.textContent = "Leave? Your score so far counts"; back.classList.add("armed"); setTimeout(() => { if (back.isConnected) { back.textContent = "← Leave"; back.classList.remove("armed"); } }, 3000); return; }
      leaveGame(); void ended(c, p, mate); return;
    }
    leaveGame(); view = null; render();
  };
  // your own questions count towards your topics (src/pro/stats.ts); a classmate's don't
  const topics = new Map(gameDeck(400).deck.filter(q => q.own).map(q => [q.q.length > 400 ? q.q.slice(0, 399) + "…" : q.q, q.course || null]));
  const duel = (opp: "live" | "ghost" | "bot") => {
    view = { kind: "duel", id: c.id };
    game?.stop();
    dropAnswers();
    const onEnd = (r: DuelEnd) => { game = null; unhookAnswers?.(); unhookAnswers = null; link?.leave(); link = null; void ended(c, r, mate, opp === "bot"); };
    if (c.game !== "quiz") {
      unhookAnswers = onAnswers((q, good) => noteAnswer(q.course, good));
      game = playVsGame(stage, {
        game: c.game, questions: c.questions, topics, me: meName(), them: c.them,
        opp: opp === "live" && link ? { kind: "live", link } : opp === "bot" ? { kind: "bot", skill: src.skill(c.id) } : { kind: "ghost", series: c.theirDetail, final: c.theirScore, right: c.theirRight },
        onEnd
      });
      return;
    }
    game = playDuel(stage, {
      title: c.title, questions: c.questions, me: meName(), them: c.them,
      opp: opp === "live" && link ? { kind: "live", link } : opp === "bot" ? { kind: "bot", skill: src.skill(c.id) } : { kind: "ghost", detail: c.theirDetail },
      onAnswer: (k, ok) => noteAnswer(topics.get(c.questions[k]?.q), ok),
      onEnd
    });
  };
  if (how === "ghost") { duel("ghost"); return; }
  // live: meet on the duel's channel; whoever sent the challenge starts it (in practice, the classmate just turns up)
  const host = c.mine;
  let started = false;
  if (!src.practice) {
    link = src.channel(c.id, (ev, p) => {
      if (ev === "hi" && host && started && !p.host) link?.send("go"); // they missed the start: tell them again
      game?.hear(ev, p);
    });
    if (!link) { toast("Live duels need you to be signed in."); duel("ghost"); return; }
  }
  const lb = lobby(stage, {
    me: meName(), them: c.them, host, link,
    onStart: () => { started = true; duel(src.practice ? "bot" : "live"); },
    onSolo: () => { link?.leave(); link = null; duel("ghost"); },
    onCancel: () => { leaveGame(); view = null; render(); void refreshMates(); }
  });
  game = lb;
}
function leaveGame() { game?.stop(); game = null; link?.leave(); link = null; unhookAnswers?.(); unhookAnswers = null; }

async function ended(c: Challenge, r: DuelEnd, mate: Classmate | null, bot = false) {
  view = { kind: "result", id: c.id, r, saved: "Saving…", them: c.them, live: c.live, mate, title: c.title, game: c.game, gain: null };
  render();
  let saved = "Saved to your challenges.";
  try {
    const theirs = !bot ? undefined : c.game === "quiz" ? { score: r.theirs.reduce<number>((a, x) => a + (x || 0), 0), right: r.theirs.filter(x => (x || 0) > 0).length, detail: r.theirs.map(x => x || 0) }
      : { score: r.theirScore || 0, right: r.theirRight || 0, detail: r.theirs.map(x => x || 0) };
    const s = await src.finish(c.id, r.score, r.right, r.detail, theirs);
    if (s && s.their_score !== null && s.their_score !== undefined && r.theirScore === null) r.theirScore = s.their_score;
  } catch (e) { saved = "Couldn't save your score: " + (e as Error).message; }
  const t = r.theirScore, final = t !== null && !r.stillPlaying, g = gname(c);
  const gain = recordGame(c.game, { score: r.score, won: null, right: r.right, asked: r.asked ?? r.detail.length, vs: !final ? null : r.score > t! ? "won" : r.score < t! ? "lost" : "tied" });
  if (final) log(r.score > t! ? `You beat ${c.them} ${fmt(r.score)}–${fmt(t!)} in ${g}` : r.score < t! ? `${c.them} won ${g} ${fmt(t!)}–${fmt(r.score)}` : `You and ${c.them} tied ${g} at ${fmt(t!)}`, r.score > t! ? "🏆" : r.score < t! ? "⚔️" : "🤝");
  else if (t === null) log(`You set ${fmt(r.score)} in ${g} for ${c.them} to beat`, "🎯");
  else log(`You finished ${g} on ${fmt(r.score)}; ${c.them} was still playing`, GAME_INFO[c.game].icon);
  save();
  if (view?.kind === "result" && view.id === c.id) { view.saved = saved; view.gain = gain; render(); }
  void refreshMates();
}

let cheered = "";
function renderResult(el: HTMLElement, v: Extract<View, { kind: "result" }>) {
  const r = v.r, t = r.theirScore, quiz = v.game === "quiz";
  const out = t === null ? "set" : r.stillPlaying ? "wait" : r.score > t ? "win" : r.score < t ? "lose" : "tie";
  const head = {
    set: ["🎯", "Score set!", `${v.them} gets the same questions and tries to beat ${fmt(r.score)}.`],
    wait: ["⏳", r.score >= (t || 0) ? "You're ahead!" : "They're ahead", `${v.them} is still playing, on ${fmt(t || 0)} so far. Their final score shows in your challenges when they finish.`],
    win: ["🏆", "You win!", `You beat ${v.them} by ${fmt(r.score - (t || 0))}.`],
    lose: ["⚔️", "So close!", `${v.them} won by ${fmt((t || 0) - r.score)}. Rematch?`],
    tie: ["🤝", "Dead even!", "A perfect tie. Rematch to settle it."]
  }[out];
  const n = r.detail.length, theirRight = quiz ? r.theirs.filter(x => (x || 0) > 0).length : r.theirRight;
  const mineRight = quiz ? `${r.right}/${n} right` : `${r.right} right${r.asked ? ` of ${r.asked}` : ""}`;
  const themRight = t === null ? "not played yet" : quiz ? `${theirRight}/${n} right` : theirRight === null || theirRight === undefined ? (r.stillPlaying ? "still playing" : "") : `${theirRight} right`;
  el.innerHTML = `<section class="frsheet frplay"><header class="frhead"><button class="linkbtn frback">← Challenges</button><div><span class="frkick">${esc(GAME_INFO[v.game].name)}${v.live ? " · live" : ""}</span><h2>${esc(v.title || GAME_INFO[v.game].name)}</h2></div></header>
    <div class="frstage"><div class="dlresult ${out}">
      <div class="dlbig"><span class="dlemoji" aria-hidden="true">${head[0]}</span><h3>${head[1]}</h3><p>${esc(head[2])}${r.left ? ` ${esc(v.them)} left before the end.` : ""}</p></div>
      <div class="dlscores"><div class="${out === "win" ? "lead" : ""}"><span>${esc(meName())}</span><b>${fmt(r.score)}</b><small>${mineRight}</small></div><i>vs</i>
        <div class="${out === "lose" ? "lead" : ""}"><span>${esc(v.them)}</span><b>${t === null ? "?" : fmt(t)}</b><small>${themRight}</small></div></div>
      ${quiz ? `<div class="dlqs" aria-label="Points per question: you, then ${esc(v.them)}">${r.detail.map((p, k) => { const o = r.theirs[k]; return `<div><span>Q${k + 1}</span><span class="dlcols"><i class="me" style="--h:${p / 2}%" title="You: ${p}"></i><i class="them" style="--h:${(o || 0) / 2}%" title="${esc(v.them)}: ${o ?? "–"}"></i></span></div>`; }).join("")}</div>
      <div class="dllegend"><span><i class="me"></i>${esc(meName())}</span><span><i class="them"></i>${esc(v.them)}</span><span>points per question</span></div>`
        : r.detail.length > 1 ? raceChart(r.detail, t === null ? [] : r.theirs, meName(), v.them) : ""}
      ${v.gain ? gainView(v.gain) : ""}
      <p class="frfine">${esc(v.saved)}</p>
      <div class="row">${v.mate ? `<button class="btn primary" data-again>${GAME_INFO[v.game].icon} Rematch</button>` : ""}<button class="btn" data-back>Back to challenges</button></div>
    </div></div></section>`;
  if (v.gain && animated !== v.id) { animated = v.id; animateGain(el, v.gain); }
  const back = () => { view = null; tab = "duels"; render(); };
  el.querySelector<HTMLButtonElement>(".frback")!.onclick = back;
  el.querySelector<HTMLButtonElement>("[data-back]")!.onclick = back;
  el.querySelector<HTMLButtonElement>("[data-again]")?.addEventListener("click", () => { if (v.mate) compose(v.mate, v.live, n >= 12 ? 12 : n >= 8 ? 8 : 5, v.game); });
  if ((out === "win" || out === "tie") && cheered !== v.id) { cheered = v.id; burst(el.querySelector(".dlemoji")!, out === "win" ? "🏆" : "🤝"); }
}
let animated = "";

/** A challenge of yours was just played (or turned down): say how it went. */
function announceResult(id: string) {
  const c = chs?.find(x => x.id === id);
  if (!c || !c.mine || inGame()) return;
  if (c.declined) { toast(`${c.them} passed on your challenge.`); return; }
  if (c.myScore === null || c.theirScore === null) return;
  const w = c.game === "quiz" ? "" : ` in ${gname(c)}`;
  const msg = c.theirScore > c.myScore ? `${c.them} beat your score${w}: ${fmt(c.theirScore)} vs ${fmt(c.myScore)}. Rematch?` : c.theirScore < c.myScore ? `${c.them} played your challenge${w}. You won, ${fmt(c.myScore)} to ${fmt(c.theirScore)}!` : `${c.them} tied you${w} at ${fmt(c.myScore)}.`;
  toast(msg, 6000);
  log(msg, c.theirScore > c.myScore ? "⚔️" : "🏆"); save();
  if (open && !view) render();
}

/** Emoji confetti from an element. */
function burst(from: Element, emoji: string) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = from.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    const s = document.createElement("span");
    s.className = "frburst"; s.textContent = emoji;
    const a = (Math.PI * 2 * i) / 10 + Math.random() * 0.4, d = 50 + Math.random() * 50;
    s.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d - 30}px;--r:${(Math.random() * 2 - 1) * 60}deg`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 900);
  }
}

function sampleCrew() {
  const now = Date.now();
  const mk = (name: string, emoji: string, color: string, days: [number, number, number][], kudos: Record<string, number>): Friend =>
    ({ id: uid(), name, emoji, color, logs: days.map(([n, m, k], i) => ({ at: now - (days.length - 1 - i) * DAY - 3600e3, n, m, k })).filter(l => l.n + l.m + l.k > 0), kudos, addedAt: now - 9 * DAY });
  crew.friends.push(
    mk("Maya", "🦊", COLORS[0], [[2, 5, 1], [1, 3, 2], [3, 6, 1], [2, 4, 0], [1, 2, 1]], { "🔥": 3, "👏": 1 }),
    mk("Jordan", "🐼", COLORS[3], [[0, 2, 0], [2, 7, 3], [0, 0, 1], [1, 4, 0], [2, 3, 2]], { "🧠": 2 }),
    mk("Sam", "🐸", COLORS[2], [[1, 2, 0], [1, 1, 1], [1, 3, 0], [1, 2, 1], [1, 2, 0], [1, 1, 1], [1, 2, 1]], { "⭐": 4, "🔥": 1 }));
  log("A sample crew joined: Maya, Jordan and Sam", "👋");
  save(); render();
}

/** For the crew tab on home: how many friends, the avatars of the first few, and your pages this week. */
export function crewPreview() { const c = load(); return { n: c.friends.length, avatars: c.friends.slice(0, 3).map(f => f.emoji), pages: myWeek().pages, goal: c.goal }; }

/* ---------- anywhere in LiveBoard ---------- */
let waitingN = 0;
/** Classmates' challenges waiting for you to play (as of the last look), for the badge on the crew tab. */
export const waitingChallenges = () => waitingN;
function setWaiting(cs: Challenge[]) {
  const n = cs.filter(c => !c.mine && c.myScore === null && !c.declined).length;
  if (n !== waitingN) { waitingN = n; dispatchEvent(new Event("lb-crew")); }
}
/** Starts the page-finished celebration and, when signed in, a notice whenever a classmate challenges you. */
export function startCrewNotices(openNote: (id: string) => void) {
  openNoteFn = openNoteFn || openNote;
  watchPages(crewGoal);
  void (async () => {
    await Promise.race([sessionKnown, new Promise(r => setTimeout(r, 5000))]);
    if (!syncConfigured() || !currentUser()) return;
    const s = mates();
    void s.challenges().then(setWaiting, () => {});
    s.subscribe(async (id, kind) => {
      const all = await s.challenges().catch(() => null);
      if (all) setWaiting(all);
      if (open || kind !== "new") return;
      const c = all?.find(x => x.id === id);
      if (c && !c.mine && c.myScore === null) notice(c);
    });
  })();
}
function notice(c: Challenge) {
  $("#duelnotice")?.remove();
  const el = document.createElement("div");
  el.id = "duelnotice"; el.className = "duelnotice" + (c.live ? " live" : "");
  el.setAttribute("role", "status");
  el.innerHTML = `<span class="frmav">${initial(c.them)}</span><div><b>${esc(c.them)} ${c.live ? `wants to play ${esc(gname(c))} live` : `challenged you to ${esc(gname(c))}`}</b><small>${esc(c.title || gname(c))} · ${c.game === "quiz" ? `${c.questions.length} questions` : esc(GAME_INFO[c.game].blurb)}</small></div>
    <button class="btn small primary" data-go>${c.live ? "⚡ Join" : "Play"}</button><button class="iconbtn" data-x aria-label="Dismiss">✕</button>`;
  document.body.appendChild(el);
  el.querySelector<HTMLButtonElement>("[data-go]")!.onclick = () => { el.remove(); openFriends({ tab: "duels", play: c.id }); };
  el.querySelector<HTMLButtonElement>("[data-x]")!.onclick = () => el.remove();
  const life = c.live ? 60_000 : 15_000;
  setTimeout(() => el.isConnected && el.classList.add("out"), life);
  setTimeout(() => el.remove(), life + 600);
}
