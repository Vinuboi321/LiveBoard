import "./friends.css";
import { CHALLENGE_GAMES, currentUser, myClasses, sessionKnown, syncConfigured, type Challenge, type ChallengeGame, type ChallengeQ, type Classmate, type MapMark, type MapShare } from "../sync";
import { course, liveMarkers, note, putMeta, state } from "../store";
import { renderSky, type SkyData } from "../home/sky";
import { gameDeck } from "../pro/deck";
import { $, agoLong, esc, keyScroll, toast } from "../util";
import { myWeek, points, POINTS, weekStart, watchPages, type Tally } from "./progress";
import { mates, practiceMates, PRACTICE_ME, type CrewInfo, type Link, type Mates } from "./mates";
import { hasIcon, ic } from "../icons";
import { seenFor } from "../notices";
import { hillsideSVG, stemSVG } from "../gardenArt";
import { qrSvg } from "./qr";
import { initial, lobby, playDuel, type DuelEnd } from "./duel";
import { playVsGame, raceChart } from "./vsgame";
import { GAMES, onAnswers } from "../pro/games";
import { dropAnswers, gameStats, noteAnswer, recordGame, type Gain } from "../pro/stats";
import { animateGain, gainView } from "../pro/gain";
import { activateLaunch, isPro, onPro, proOffer } from "../pro/plan";

/* Study crew. Your week (pages finished, markers placed and mastered, points), a leaderboard with your crew and your
   classmates, challenges against them (a Quiz Duel or a Pro game, the same questions, live or one after the other;
   src/friends/duel.ts and src/friends/vsgame.ts), and the crew: friends who joined with your invite link or QR code, or
   whose link you opened. Everyone's week comes from their own notes and markers, so nobody can change anyone else's.
   A crew is a class of kind 'crew' on the server (supabase/migrations/20261219_crews.sql); when signed out, practice
   classmates and a practice crew stand in (src/friends/mates.ts). Your weekly goal and the activity feed live on this device.
   Classmate games are part of LiveBoard Pro (src/pro/plan.ts), like the other review games; the rest of the crew is free. */

interface Event { at: number; text: string; emoji: string } // `emoji` holds an icon name (src/icons.ts); older feeds have emoji
interface Crew { feed: Event[]; goal: number; friends: unknown[] } // `friends`: the old crew typed in by hand, kept until cleared
type Tab = "board" | "duels" | "crew";
type Metric = "points" | "pages" | "markers" | "mastered";

const KEY = import.meta.env?.VITE_SHOWCASE ? "lb-friends-showcase" : "lb-friends", JOIN_KEY = "lb-crew-join", CACHE_KEY = "lb-crew-cache", CODE_KEY = "lb-crew-code";
const COLORS = ["#3A86FF", "#FF7A1A", "#10C49B", "#A24BFF", "#FF4FA3", "#FFB703", "#00B4D8", "#FF5A5F"];
const METRICS: [Metric, string, string][] = [["points", "Points", "star"], ["pages", "Pages", "page"], ["markers", "Markers", "pin"], ["mastered", "Mastered", "check"]];

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage blocked */ } }
};
function load(): Crew {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v && typeof v === "object") return { feed: Array.isArray(v.feed) ? v.feed : [], goal: Number(v.goal) > 0 ? Number(v.goal) : 10, friends: Array.isArray(v.friends) ? v.friends : [] };
  } catch { /* start fresh */ }
  return { feed: [], goal: 10, friends: [] };
}
let crew = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(crew)); } catch { toast("Couldn't save on this device."); } };
const log = (text: string, icon: string) => { crew.feed.unshift({ at: Date.now(), text, emoji: icon }); crew.feed = crew.feed.slice(0, 40); };
/** The weekly goal, in pages (for the page-finished celebration). */
export const crewGoal = () => load().goal;
/** An activity line's icon. Feeds from before the line icons hold emoji, which map to the nearest icon. */
const OLD_ICONS: Record<string, string> = { "🏆": "trophy", "⚔️": "swords", "🤝": "versus", "🎯": "target", "⚡": "bolt", "📄": "page", "📍": "pin", "✅": "check", "🎉": "medal", "👋": "users", "🔥": "flame", "👏": "thumb", "🧠": "bulb", "⭐": "star" };
const feedIcon = (e: string) => (hasIcon(e) ? e : OLD_ICONS[e] || "sparkle");
/** A steady colour for a person, from their id. */
function colorOf(id: string) { let h = 0; for (const c of id) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return COLORS[Math.abs(h) % COLORS.length]; }
/** A challenge carries only a name, so their colour comes from who that is among your people. */
const nameColor = (name: string) => { const m = (list || []).find(x => x.name === name); return m ? colorOf(m.userId) : "var(--cobalt)"; };
let sessionReady = false;
const fmt = (n: number) => n.toLocaleString();

/* What a challenge can be played as: a Quiz Duel, or one of the Pro review games. */
const GAME_INFO: Record<ChallengeGame, { name: string; icon: string; blurb: string }> = {
  quiz: { name: "Quiz Duel", icon: "swords", blurb: "15 seconds a question. Right and fast wins." },
  siege: { name: GAMES.siege.name, icon: GAMES.siege.icon, blurb: "A 2½ minute lane battle. Right answers buy your units." },
  fleet: { name: GAMES.fleet.name, icon: GAMES.fleet.icon, blurb: "Right answers are shots. Sink the hidden fleet." },
  rush: { name: GAMES.rush.name, icon: GAMES.rush.icon, blurb: "Catch the right answer as it falls. Three misses, you're out." },
  summit: { name: GAMES.summit.name, icon: GAMES.summit.icon, blurb: "75 seconds up a mountain. Right answers build steps; your streaks drop rocks on theirs." },
  pairup: { name: GAMES.pairup.name, icon: GAMES.pairup.icon, blurb: "The same board of tiles. Race to match each question to its answer." }
};
const gname = (c: { game: ChallengeGame }) => GAME_INFO[c.game].name;

/* ---------- screen state ---------- */
type View = null
  | { kind: "profile"; key: string }
  | { kind: "invite" }
  | { kind: "join"; code: string; info?: CrewInfo | null; err?: string }
  | { kind: "compose"; mate: Classmate; live: boolean; count: number; game: ChallengeGame }
  | { kind: "lobby" | "duel"; id: string }
  | { kind: "result"; id: string; r: DuelEnd; saved: string; them: string; live: boolean; mate: Classmate | null; title: string; game: ChallengeGame; gain: Gain | null };
type Game = { hear(e: string, p: Record<string, unknown>): void; stop(): void; partial?(): DuelEnd | null };
let open = false, tab: Tab = "board", metric: Metric = "points", view: View = null;
let inv: { code: string } | { err: string } | "loading" | null = null; // your crew's invite code, once asked for
let onClose: (() => void) | null = null, openNoteFn: ((id: string) => void) | null = null;
let src: Mates = mates(), list: Classmate[] | null = null, chs: Challenge[] | null = null, loadErr = "", courseOf = new Map<string, string | null>();
let unsub: (() => void) | null = null, offPro: (() => void) | null = null, game: Game | null = null, link: Link | null = null;
let pickGame: ChallengeGame | null = null, unhookAnswers: (() => void) | null = null; // the game chosen from the Pro screen, before picking who

export function openFriends(o: { onClose?: () => void; openNote?: (id: string) => void; tab?: Tab; play?: string; game?: ChallengeGame; join?: string } = {}) {
  closeFriends();
  crew = load(); open = true; onClose = o.onClose || null; if (o.openNote) openNoteFn = o.openNote;
  pickGame = o.game && o.game !== "quiz" ? o.game : null;
  counted = false;
  view = null; tab = o.tab || tab;
  const join = o.join || takePending();
  if (join) view = { kind: "join", code: join.toUpperCase() };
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
  if (view?.kind === "join") void lookUp(view);
  void refreshMates().then(() => { const c = o.play ? chs?.find(x => x.id === o.play) : null; if (c && open) playChallenge(c); });
}
export function closeFriends() {
  if (!open) return;
  leaveGame();
  open = false; view = null; inv = null; maps = new Map(); shares = null;
  document.querySelector(".frconfirm")?.remove();
  unsub?.(); unsub = null; offPro?.(); offPro = null;
  removeEventListener("keydown", onEsc);
  $("#friends")?.remove();
  const cb = onClose; onClose = null; cb?.();
}
function listen() { unsub?.(); unsub = src.subscribe(async (id, kind) => { await refreshMates(); if (kind === "changed") announceResult(id); }); }
const inGame = () => view?.kind === "lobby" || view?.kind === "duel";
function onEsc(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  const ask = document.querySelector<HTMLElement>(".frconfirm:not(.out)");
  if (ask) { ask.querySelector<HTMLButtonElement>("[data-rmno]")?.click(); return; }
  if (inGame()) { $<HTMLButtonElement>("#friends .frback")?.click(); return; }
  if (view) { view = null; render(); return; }
  closeFriends();
}

async function refreshMates() {
  try {
    const [m, c] = await Promise.all([src.mates(weekStart()), src.challenges()]);
    list = m; chs = c; loadErr = "";
    if (!src.practice) { setWaiting(c); cacheCrew(m); }
    if (!src.practice) { const mine = await myClasses(); courseOf = new Map((mine || []).map(x => [x.id, x.courseId])); }
  } catch (e) { loadErr = (e as Error).message; list = list || []; chs = chs || []; }
  if (open && !inGame() && view?.kind !== "compose" && view?.kind !== "invite") keepScroll(render);
}

function ring(pct: number, color: string, inner: string, size = 54) {
  return `<span class="frring" style="--p:${Math.min(100, pct)};--c:${color};width:${size}px;height:${size}px">${inner}</span>`;
}

/* ---------- the hub ---------- */
function render() {
  const el = $("#friends");
  if (!el || inGame()) return;
  if (view?.kind === "result") { renderResult(el, view); return; }
  const w = myWeek();
  const toPlay = (chs || []).filter(c => !c.mine && c.myScore === null && !c.declined).length, inCrew = crewOf().length;
  const page = view?.kind === "profile" ? profileView(view.key, w) : view?.kind === "invite" ? inviteView() : view?.kind === "join" ? joinView(view) : null;
  el.innerHTML = `<section class="frsheet">
    <header class="frhead"><div><span class="frkick">Study crew</span><h2>Keep each other going</h2></div>
      <button class="iconbtn frclose" aria-label="Close" title="Close (Esc)">${ic("x")}</button></header>
    <div class="frbody">
      <div class="frmain">${page ?? `
        ${meCard(w)}
        <div class="frtabs" role="tablist">
          <button role="tab" data-tab="board" aria-selected="${tab === "board"}">${ic("trophy")} Leaderboard</button>
          <button role="tab" data-tab="duels" aria-selected="${tab === "duels"}">${ic("swords")} Challenges${isPro() ? "" : ` <span class="frpro">PRO</span>`}${toPlay ? `<span class="frbadge" aria-label="${toPlay} to play">${toPlay}</span>` : ""}</button>
          <button role="tab" data-tab="crew" aria-selected="${tab === "crew"}">${ic("users")} Crew${inCrew ? ` <span class="frtabn">${inCrew}</span>` : ""}</button>
        </div>
        <div class="frpanel" role="tabpanel">${tab === "board" ? boardTab(w) : tab === "duels" ? duelsTab() : crewTab()}</div>`}
      </div>
      <aside class="frfeed" aria-label="Activity">${page ? "" : yourPages(w)}<h3>Activity</h3>${crew.feed.length ? `<ol>${crew.feed.slice(0, 16).map(e => `<li><span class="fe" aria-hidden="true">${ic(feedIcon(e.emoji))}</span><span>${esc(e.text)}<small>${agoLong(e.at)}</small></span></li>`).join("")}</ol>` : `<p class="frnone">Finished pages, games and your crew show up here.</p>`}
        <p class="frfine">Your goal and this feed are kept on this device. Your crew, classmates and games go through your account.</p></aside>
    </div></section>`;
  wire(el);
  keyScroll(el.querySelector(".frfeed"));
  if (view?.kind === "profile") drawProfileMap(view.key);
  if (view?.kind === "invite") ensureInvite();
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
  const g = crew.goal, pct = Math.round((100 * w.pages) / g), hit = w.pages >= g;
  const tile = (m: Metric, icon: string, n: number, label: string, pts: number) =>
    `<button class="frtile" data-m="${m}" data-metric-go="${m}" title="Rank the leaderboard by ${label}"><i aria-hidden="true">${ic(icon)}</i><span><b data-count="${n}">${n}</b> ${label}</span><em>+${pts} each</em></button>`;
  return `<div class="frme ${hit ? "hit" : ""}" data-pages="${w.pages}">
    <div class="frmering">${ring(pct, hit ? "var(--good)" : "var(--cobalt)", "", 104)}<span class="frmeval"><span><b data-count="${w.pages}">${w.pages}</b><small>of <span class="frgoaln">${g}</span><br> pages</small></span></span><span class="frmedal" aria-hidden="true">${ic("trophy")}</span></div>
    <div class="frmestats">
      <div class="frmetop">
        <div class="frpts"><b data-count="${w.points}">${fmt(w.points)}</b><span>points this week<span class="frhitnote"> · goal hit!</span></span></div>
        <div class="frgoalset" role="group" aria-label="Weekly goal"><span>Weekly goal</span><button class="frstep" data-goal="-1" aria-label="Lower the weekly goal">${ic("minus")}</button><b class="frgoaln" aria-live="polite">${g}</b><button class="frstep" data-goal="1" aria-label="Raise the weekly goal">${ic("plus")}</button><span>pages</span></div>
      </div>
      ${nudge(w)}
      <div class="frtiles">${tile("pages", "page", w.pages, w.pages === 1 ? "page done" : "pages done", POINTS.page)}${tile("markers", "pin", w.markers, w.markers === 1 ? "marker placed" : "markers placed", POINTS.marker)}${tile("mastered", "check", w.mastered, "mastered", POINTS.mastered)}</div>
    </div></div>`;
}
/** Your own pages: the ones you're partway through, then the ones finished this week. */
function yourPages(w: ReturnType<typeof myWeek>) {
  return `<div class="frgoing"><h3>Your pages</h3>
      ${w.going.length ? w.going.map(goingPage).join("")
        : `<p class="frnone">${w.pages ? "Every page you worked on this week is finished." : "Write a page or place markers, and it shows up here as you go."}</p>`}
      ${finishedPages(w, 4)}
    </div>`;
}
/** A page you're partway through: how far, and what's left to finish it. */
const goingPage = (g: ReturnType<typeof myWeek>["going"][number]) => `<button class="frpage" ${openNoteFn ? `data-open="${g.n.id}"` : "disabled"} title="${openNoteFn ? "Open this page" : ""}">
        <span class="frpt">${esc(g.n.title || "Untitled")}</span><span class="frpgo" aria-hidden="true">+${POINTS.page} ${ic("forward")}</span><i class="frpbar" style="--done:${Math.round(g.p * 100)}%"></i><small>${Math.round(g.p * 100)}% · ${esc(g.need)} to finish</small></button>`;
/** A new weekly goal, shown where it appears (rings, "of N", goal lines) without redrawing the screen. */
function applyGoal() {
  const el = $("#friends");
  if (!el) return;
  const g = crew.goal;
  el.querySelectorAll(".frgoaln").forEach(x => { x.textContent = String(g); });
  el.querySelectorAll<HTMLElement>("[data-pages]").forEach(x => {
    const p = Number(x.dataset.pages) || 0;
    x.classList.toggle(x.classList.contains("frme") ? "hit" : "done", p >= g);
    x.querySelector<HTMLElement>(".frring")?.style.setProperty("--p", String(Math.min(100, Math.round((100 * p) / g))));
  });
  if (metric !== "pages") return;
  const vals = [...el.querySelectorAll<HTMLElement>("[data-v]")].map(x => Number(x.dataset.v) || 0), top = Math.max(1, g, ...vals);
  el.querySelectorAll<HTMLElement>(".frbar[data-v]").forEach(b => {
    b.querySelector<HTMLElement>(".frtrack i")?.style.setProperty("width", `${Math.max(2, (100 * (Number(b.dataset.v) || 0)) / top)}%`);
    const u = b.querySelector<HTMLElement>(".frtrack u");
    if (u) u.style.left = `${(100 * g) / top}%`;
  });
}
/** The pages you finished this week, each with its stamp: they open the page. */
function finishedPages(w: ReturnType<typeof myWeek>, max = 6) {
  if (!w.finished.length) return "";
  return `<div class="frdone"><h4>Finished this week <b>${w.finished.length}</b></h4><div class="frdonel">${w.finished.slice(0, max).map((n, i) => `<button class="frdonep" style="--i:${i}" ${openNoteFn ? `data-open="${n.id}"` : "disabled"} title="${openNoteFn ? "Open this page" : ""}"><span class="frdpg" aria-hidden="true"><i></i><i></i><i></i><em>${ic("tick")}</em></span><span>${esc(n.title || "Untitled")}</span><small>+${POINTS.page}</small></button>`).join("")}${w.finished.length > max ? `<span class="frdonemore">+${w.finished.length - max} more</span>` : ""}</div></div>`;
}
/** For the page-finished card: who those points just moved you past on the board, if anyone. */
function passedOn(before: number, after: number) {
  const names = rows(myWeek()).filter(r => !r.me && points(r.t) >= before && points(r.t) < after).map(r => r.name);
  return names.length ? `You passed ${names.slice(0, 2).join(" and ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""} on the leaderboard` : null;
}
/** Who's just ahead of you on points, and roughly what it takes to pass them. */
function nudge(w: Tally) {
  const rs = rows(w).sort((a, b) => points(b.t) - points(a.t) || Number(!!b.me) - Number(!!a.me));
  const i = rs.findIndex(r => r.me);
  if (rs.length < 2) return "";
  if (i === 0) { const lead = points(w) - points(rs[1].t); return `<div class="frnudge lead"><span aria-hidden="true">${ic("crown")}</span>${lead ? `You lead by <b>${fmt(lead)}</b> pts. Keep it up!` : `Tied for first. One page breaks it!`}</div>`; }
  const ahead = rs[i - 1], gap = points(ahead.t) - points(w) + 1, pages = Math.ceil(gap / POINTS.page);
  return `<div class="frnudge" style="--c:${ahead.color}"><span class="frnav">${ahead.av}</span><span><b>${fmt(gap)}</b> pts to pass ${esc(ahead.name)}: about ${pages} page${pages === 1 ? "" : "s"}</span></div>`;
}

/* ---------- leaderboard ---------- */
type Row = { key: string; name: string; av: string; color: string; t: Tally; me?: boolean; mate?: Classmate };
function rows(w: Tally): Row[] {
  const me: Row = { key: "me", name: meName(), av: initial(meName()), color: "var(--cobalt)", t: w, me: true };
  return [me, ...people().map((m): Row => ({ key: "m-" + m.userId, name: m.name, av: initial(m.name), color: colorOf(m.userId), t: { pages: m.pages, markers: m.markers, mastered: m.mastered }, mate: m }))];
}
/** Everyone you can see this week, once each: your crew first (their numbers cover all their notes), then classmates. */
function people() {
  const seen = new Set<string>([myId()]);
  return [...(list || [])].sort((a, b) => Number(b.kind === "crew") - Number(a.kind === "crew")).filter(m => (seen.has(m.userId) ? false : (seen.add(m.userId), true)));
}
const crewOf = () => people().filter(m => m.kind === "crew");
const value = (r: Row) => (metric === "points" ? points(r.t) : r.t[metric]);
const UNIT: Record<Metric, string> = { points: "pts", pages: "pages", markers: "markers", mastered: "mastered" };
const av = (r: Row, cls = "fravs") => `<span class="${cls} init">${r.av}</span>`;
const tagOf = (m: Classmate) => (m.kind === "crew" ? "crew" : src.practice ? "practice" : "class");
const duelBtn = (r: Row) => (r.mate ? `<button class="frduel" data-challenge="${r.mate.userId}" title="Challenge ${esc(r.name)} to a game" aria-label="Challenge ${esc(r.name)}">${ic("swords")}</button>` : "");
const counts = (t: Tally) => `<small class="frbreak" aria-label="${t.pages} pages, ${t.markers} markers, ${t.mastered} mastered">${ic("page")} ${t.pages} <span>${ic("pin")} ${t.markers}</span> <span>${ic("check")} ${t.mastered}</span></small>`;
function boardTab(w: Tally) {
  const rs = rows(w).sort((a, b) => value(b) - value(a) || Number(!!b.me) - Number(!!a.me));
  const goalLine = metric === "pages" ? crew.goal : 0;
  const top = Math.max(1, goalLine, ...rs.map(value));
  const podium = rs.length >= 3 ? rs.slice(0, 3) : [];
  const rest = podium.length ? rs.slice(3) : rs;
  // the top three as plants: taller the more they've done, with a leaf for each finished page
  const pod = (r: Row, place: number) => `<div class="frpod p${place} ${r.me ? "me" : ""}" style="--c:${r.color};--i:${3 - place}" data-v="${value(r)}">
      <button class="frpwhob" data-profile="${r.key}" title="See ${r.me ? "your" : `${esc(r.name)}'s`} week and markers"><span class="frpval"><b data-count="${value(r)}">${fmt(value(r))}</b> ${UNIT[metric]}</span>
      <span class="frpbloom">${av(r, "frpav")}<i class="frplaceno">${place}</i></span>${stemSVG(34 + 78 * (value(r) / top), r.t.pages, place === 2 ? -6 : 6)}
      <b class="frpname">${esc(r.name)}${r.me && r.name !== "You" ? " <small>(you)</small>" : ""}</b></button>${duelBtn(r)}</div>`;
  return `<div class="frmetric" role="group" aria-label="Rank by">${METRICS.map(([k, l, e]) => `<button data-metric="${k}" aria-pressed="${metric === k}">${ic(e)} ${l}</button>`).join("")}</div>
    ${podium.length ? `<div class="frpodium" aria-label="Top three this week">${pod(podium[1], 2)}${pod(podium[0], 1)}${pod(podium[2], 3)}</div>` : ""}
    ${rest.length ? `<div class="frboard" aria-label="This week">${rest.map((r, k) => { const i = k + (podium.length ? 3 : 0); return `<div class="frbar ${r.me ? "me" : ""}" style="--c:${r.color};--d:${k * 60}ms" data-row="${r.key}" data-v="${value(r)}">
      <span class="frrank">${i === 0 && value(r) ? ic("crown") : i + 1}</span>${av(r)}
      <span class="frnm"><span><button class="frnmb" data-profile="${r.key}" title="See ${r.me ? "your" : `${esc(r.name)}'s`} week and markers">${esc(r.name)}${r.me && r.name !== "You" ? " <small>(you)</small>" : ""}</button>${r.mate ? ` <span class="frtag ${tagOf(r.mate)}">${tagOf(r.mate)}</span>` : ""}</span>
        ${counts(r.t)}</span>
      <span class="frtrack"><i style="width:${Math.max(2, (100 * value(r)) / top)}%"></i>${goalLine ? `<u style="left:${(100 * goalLine) / top}%" title="Your goal"></u>` : ""}</span>
      <b>${fmt(value(r))}</b>${duelBtn(r) || "<span></span>"}</div>`; }).join("")}</div>` : ""}
    ${rs.length === 1 ? `<div class="frhint">It's just you so far. <button class="linkbtn" data-invite>Add a friend</button> or <button class="linkbtn" data-tab="duels">find classmates</button> to race this week.</div>` : ""}
    ${rs.length > 1 ? `<p class="frtip">${podium.length ? "Each leaf is a finished page. " : ""}Tap anyone to see their week up close${list?.some(m => m.sharesMap) ? ", and the markers they've placed lately" : ""}.</p>` : ""}
    <p class="frfine">Points: ${POINTS.page} a finished page, ${POINTS.marker} a marker placed, ${POINTS.mastered} a marker mastered. Your crew's numbers come from all their notes; classmates' from the course they linked to the class.</p>`;
}

/* ---------- a profile: one person's week up close, and the markers they've placed lately ---------- */
let maps = new Map<string, MapMark[] | "loading" | string>(), shares: MapShare[] | null = null, sharesBusy = false;
const findRow = (key: string, w: Tally) => rows(w).find(r => r.key === key) || null;
const mateFor = (key: string) => { const id = key.slice(2), all = (list || []).filter(m => m.userId === id); return all.find(m => m.sharesMap) || all[0] || null; };
function profileView(key: string, w: ReturnType<typeof myWeek>) {
  const r = findRow(key, w);
  if (!r) { view = null; return `<p class="frnone">They're not on your board any more.</p>`; }
  const ranked = rows(w).sort((a, b) => points(b.t) - points(a.t) || Number(!!b.me) - Number(!!a.me)), place = ranked.findIndex(x => x.key === key) + 1;
  const m = r.mate || null, g = crew.goal, out = m ? crewExit(m) : null;
  const pct = Math.round((100 * r.t.pages) / g), hit = r.t.pages >= g, name = r.me ? "You" : r.name;
  const tag = r.me ? "Your profile" : m ? whoTag(m) : "";
  const sub = r.me ? "This week, from your notes and markers" : m?.kind === "crew" ? "This week, across all their notes" : "This week, in the course they linked to the class";
  // a block for each page of the goal (and past it), so the week reads at a glance
  const blocks = Array.from({ length: Math.max(g, r.t.pages) }, (_, i) => `<i class="${i < r.t.pages ? (i >= g ? "over" : "on") : ""}" style="--i:${i}"></i>`).join("");
  const acts = !m ? "" : `<button class="btn small" data-challenge="${m.userId}" data-mode="async">${ic("target")} Beat my score</button><button class="btn small primary" data-challenge="${m.userId}" data-mode="live">${ic("bolt")} Play live</button>${out ? `<button class="btn small frrm" data-rm="${m.classId}" data-rmwho="${m.userId}">${ic("userMinus")} ${esc(out.label === "Remove" ? "Remove from crew" : out.label)}</button>` : ""}`;
  return `<article class="frprof" style="--c:${r.color}">
    <div class="frphead"><button class="linkbtn back frpback" data-unprofile>${ic("back")} Back</button><span class="frplace">${place === 1 && points(r.t) ? `${ic("crown")} ` : ""}#${place} of ${ranked.length} this week</span></div>
    <div class="frphero">
      <div class="frpring">${ring(pct, hit ? "var(--good)" : r.color, "", 104)}<span class="frpav2 init">${r.av}</span>${hit ? `<span class="frmedal" aria-hidden="true">${ic("trophy")}</span>` : ""}</div>
      <div class="frpid"><span class="frkick">${esc(tag)}</span><h3>${esc(name)}</h3><p>${esc(sub)}</p><div class="frpacts">${acts}</div></div>
    </div>
    <div class="frpweek ${hit ? "hit" : ""}">
      <div class="frpbig"><b data-count="${r.t.pages}">${r.t.pages}</b><span>page${r.t.pages === 1 ? "" : "s"} finished<br>of ${g} this week</span>${hit ? `<em>${ic("medal")} Goal hit</em>` : ""}</div>
      <div class="frpblocks" aria-hidden="true">${blocks}</div>
      <div class="frpnums"><span><b>${fmt(points(r.t))}</b>points</span><span><b>${r.t.markers}</b>markers placed</span><span><b>${r.t.mastered}</b>mastered</span></div>
    </div>
    ${r.me ? finishedPages(w, 12) : ""}
    ${r.me && w.going.length ? `<section class="frpsec"><h4>Pages in progress</h4>${w.going.map(goingPage).join("")}</section>` : ""}
    <section class="frpsec frpmap"><h4>${r.me ? "Your latest markers" : `${esc(r.name)}'s latest markers`}${r.me ? "<small>point at a star to see it; click to open it</small>" : m?.sharesMap ? "<small>point at a star to see the marker</small>" : ""}</h4>${mapBody(r, m)}</section>
    ${r.me ? shareBox() : ""}
  </article>`;
}
function mapBody(r: Row, m: Classmate | null) {
  if (r.me) {
    const mine = liveMarkers().filter(x => !x.detachedAt);
    return mine.length >= 2 ? `<div class="sky frsky" id="frSky"></div>${recentList(mine.sort((a, b) => b.createdAt - a.createdAt).slice(0, 4).map(x => ({ text: x.text, title: note(x.noteId)?.title || "", at: x.createdAt, type: x.type })))}`
      : `<p class="frnone">Place a couple of markers and your map shows up here.</p>`;
  }
  if (!m) return "";
  if (!m.sharesMap) return `<div class="frpnomap"><span aria-hidden="true">${ic("telescope")}</span><p><b>${esc(r.name)} hasn't shared their map with ${m.kind === "crew" ? "the crew" : esc(m.className)}.</b> Their counts still show. Maps are off until each person turns theirs on, from their own profile.</p></div>`;
  const k = m.classId + ":" + m.userId, got = maps.get(k);
  if (got === undefined || got === "loading") return `<div class="frloading"><span class="frspin" aria-hidden="true"></span> Loading ${esc(r.name)}'s map…</div>`;
  if (typeof got === "string") return `<div class="frerr">${esc(got)}</div>`;
  if (!got.length) return `<p class="frnone">${esc(r.name)} hasn't placed any markers ${m.kind === "crew" ? "" : `in ${esc(m.className)} `}yet.</p>`;
  return `${got.length >= 2 ? `<div class="sky frsky" id="frSky"></div>` : ""}${recentList(got.slice(0, 4).map(x => ({ text: x.text, title: x.noteTitle, at: x.at, type: x.type })))}`;
}
const TYPE_ICON: Record<string, string> = { note: "pencil", question: "question", explain: "bulb", math: "sum", visual: "image", link: "link", reminder: "clock" };
const recentList = (xs: { text: string; title: string; at: number; type: string }[]) => `<ol class="frprecent">${xs.map(x => `<li><i aria-hidden="true">${ic(TYPE_ICON[x.type] || "pin")}</i><span><b>${esc(x.text ? (x.text.length > 110 ? x.text.slice(0, 109) + "…" : x.text) : "A blank point")}</b><small>${esc(x.title || "Untitled")} · ${agoLong(x.at)}</small></span></li>`).join("")}</ol>`;
function shareBox() {
  if (src.practice) return `<section class="frpsec frshare"><h4>Share your map</h4><p class="frnone">Sign in to let your crew and classmates see your latest markers. It's off until you turn it on.</p></section>`;
  if (!shares) { if (!sharesBusy) { sharesBusy = true; void src.sharing().then(x => { shares = x; }, () => { shares = []; }).finally(() => { sharesBusy = false; if (open && view?.kind === "profile") keepScroll(render); }); } return ""; }
  if (!shares.length) return `<section class="frpsec frshare"><h4>Share your map</h4><p class="frnone">Add a friend to your crew, or join a class, to share your map.</p></section>`;
  return `<section class="frpsec frshare"><h4>Share your map <small>off until you turn it on, one crew or class at a time</small></h4>
    <p class="frpfine">Whoever you share with sees your 60 latest markers (for a class, from the course you linked to it): the passage, its kind, the note's title and when. Never how well you know them, your answers, or the notes themselves.</p>
    ${shares.map(x => `<div class="frsw"><span><b>${esc(x.className)}</b>${x.linked ? "" : "<small>Link a course to this class first (in Classes)</small>"}</span><button role="switch" aria-checked="${x.on}" data-share="${x.classId}" data-cls="${esc(x.className)}" ${x.linked ? "" : "disabled"} aria-label="Share my map with ${esc(x.className)}"><i></i></button></div>`).join("")}</section>`;
}
/** Draws the map once the profile is on screen: yours, or a classmate's when they share it (fetched once a visit). */
function drawProfileMap(key: string) {
  const sky = $<HTMLElement>("#friends #frSky");
  if (key === "me") {
    if (sky) renderSky(sky, id => { const n = state.markers.get(id)?.noteId, go = openNoteFn; if (!n || !go) return; closeFriends(); go(n); });
    return;
  }
  const m = mateFor(key);
  if (!m?.sharesMap) return;
  const k = m.classId + ":" + m.userId, got = maps.get(k);
  if (got === undefined) {
    maps.set(k, "loading");
    void src.map(m.classId, m.userId).then(x => { maps.set(k, x); }, e => { maps.set(k, (e as Error).message || "Couldn't load their map."); })
      .finally(() => { if (open && view?.kind === "profile" && view.key === key) keepScroll(render); });
    return;
  }
  if (!sky || !Array.isArray(got)) return;
  const ids = new Set(got.map(x => x.id)), byId = new Map(got.map(x => [x.id, x])), notes = [...new Set(got.map(x => x.noteId))];
  const data: SkyData = {
    stars: got.map(x => ({ id: x.id, group: x.noteId, course: x.noteId, mastery: 0, type: x.type, due: false, closed: false, at: x.at, size: Math.min(2, x.links.length * 0.7), links: x.links.filter(id => ids.has(id)) })),
    courseName: c => byId.get(got.find(x => x.noteId === c)?.id || "")?.noteTitle || "Notes", courseColor: c => COLORS[notes.indexOf(c) % COLORS.length], groupTitle: () => "",
    tip: st => { const x = byId.get(st.id)!; return `<b>${esc(x.text ? (x.text.length > 120 ? x.text.slice(0, 119) + "…" : x.text) : "A blank point")}</b><small>${esc(x.noteTitle || "Untitled")} · ${agoLong(x.at)}</small>`; },
    label: `${m.name}'s ${got.length} latest markers, grouped by note. Point at a star to see the marker; the list below has the newest.`, plain: true
  };
  renderSky(sky, () => {}, { data });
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
  const why = !src.practice ? "" : syncConfigured() ? "Sign in to challenge your real crew and classmates." : "With an account, you can challenge real friends.";
  return `${src.practice ? `<div class="frpractice"><span aria-hidden="true">${ic("target")}</span><div><b>Practice mode.</b> These classmates and crew are samples who play their own side, so you can try a game. ${why}</div></div>` : ""}
    ${loadErr ? `<div class="frerr">${esc(loadErr)}</div>` : ""}
    <div class="frduelhero"><div><h3>Classmate games</h3><p>Challenge someone in your crew or class to a <b>Quiz Duel</b> or any Pro game: ${CHALLENGE_GAMES.slice(1).map(k => `<span class="frgname">${ic(GAME_INFO[k].icon)} ${GAME_INFO[k].name}</span>`).join(", ")}. You both get the <b>same questions</b>, made from your markers. Play <b>live 1v1</b>, or set a score for them to beat.</p></div>
      <div class="frrecord" title="Your record"><span><b>${r.w}</b>won</span><span><b>${r.l}</b>lost</span><span><b>${r.t}</b>tied</span><span class="lv"><b>${gameStats().level.level}</b>level</span></div></div>
    ${pickGame ? `<div class="frpick"><span aria-hidden="true">${ic(GAME_INFO[pickGame].icon)}</span><div><b>Who do you want to play ${esc(GAME_INFO[pickGame].name)} with?</b><small>Pick someone below, live or beat-my-score.</small></div><button class="linkbtn" data-unpick>Any game</button></div>` : ""}
    ${yourTurn.length ? `<h4 class="frh">Your turn</h4><div class="frchs">${yourTurn.map(c => chCard(c, "turn")).join("")}</div>` : ""}
    <h4 class="frh">Your crew and classmates</h4>
    ${list.length ? [...byClass].map(([cls, ms]) => `<div class="frclass"><span class="frclassname">${esc(cls)}</span><div class="frmates">${ms.map(m => `<div class="frmate">
        <span class="frmav" style="--c:${colorOf(m.userId)}">${initial(m.name)}</span><div class="frmwho"><button class="frnmb" data-profile="m-${m.userId}" title="See ${esc(m.name)}'s week and markers"><b>${esc(m.name)}</b></button>${counts(m)}</div>
        <div class="frmbtns"><button class="btn small" data-challenge="${m.userId}" data-mode="async" title="Same questions, one after the other">${ic("target")} Beat my score</button><button class="btn small primary" data-challenge="${m.userId}" data-mode="live" title="Play at the same time">${ic("bolt")} Live 1v1</button></div></div>`).join("")}</div></div>`).join("")
      : `<div class="frempty small"><h3>No one to play yet</h3><p>Games are for your crew and the people in your classes. Add a friend with your link, or join a class from <b>Classes</b>.</p><div class="row"><button class="btn primary" data-invite>${ic("userPlus")} Add a friend</button><button class="btn" data-practice>Practice against a sample classmate</button></div></div>`}
    ${waiting.length ? `<h4 class="frh">Waiting on them</h4><div class="frchs">${waiting.map(c => chCard(c, "wait")).join("")}</div>` : ""}
    ${done.length ? `<h4 class="frh">Results</h4><div class="frchs">${done.map(c => chCard(c, "done")).join("")}</div>` : ""}`;
}
/** Classmate games without Pro: what they are, and the way in (the same free trial or checkout as the Pro screen). */
function lockedDuels() {
  const waiting = (chs || []).filter(c => !c.mine && c.myScore === null && !c.declined);
  const names = [...new Set(waiting.map(c => c.them))];
  const offer = proOffer();
  return `<div class="frlock" id="frLock">
    <div class="frlockart" aria-hidden="true"><span>${ic("bolt")}</span><span>${ic("swords")}</span><span>${ic("target")}</span></div>
    <span class="frpro big">LiveBoard Pro</span>
    <h3>Classmate games are part of Pro</h3>
    <p>Take on someone in your crew or class with the same questions, made from your markers, in a Quiz Duel, Tower Siege, Fleet Hunt or Marker Rush: <b>live 1v1</b> at the same moment, or set a score for them to <b>beat</b>.</p>
    ${names.length ? `<div class="frlockwait"><span class="frmav sm">${initial(names[0])}</span><b>${esc(names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} other${names.length === 2 ? "" : "s"}`)} challenged you.</b> Go Pro to play ${waiting.length === 1 ? "it" : "them"}.</div>` : ""}
    <div class="row"><button class="btn primary big" data-gopro>${offer.cta}</button><button class="btn" data-seepro>See everything in Pro</button></div>
    <p class="frfine">${offer.fine} Your week, the leaderboard and your crew stay free.</p>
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
  const n = c.questions.length, head = `<span class="frmav sm" style="--c:${nameColor(c.them)}">${initial(c.them)}<i class="frgi" title="${esc(gname(c))}">${ic(GAME_INFO[c.game].icon)}</i></span>`;
  const what = `${esc(gname(c))}${c.title ? ` · ${esc(c.title)}` : ""}${c.game === "quiz" ? ` · ${n} questions` : ""}`;
  if (as === "turn") {
    const live = c.live && !c.mine && c.theirScore === null && fresh(c);
    const msg = c.mine ? `You still need to play your side` : live ? `${esc(c.them)} wants to play live` : c.theirScore !== null ? `${esc(c.them)} scored ${fmt(c.theirScore)}. Beat it!` : `${esc(c.them)} challenged you`;
    return `<div class="frch turn ${live ? "live" : ""}">${head}<div class="frchtxt"><b>${msg}</b><small>${what} · ${agoLong(c.createdAt)}</small></div>
      <div class="frmbtns"><button class="btn small primary" data-play="${c.id}">${live ? `${ic("bolt")} Join live` : "Play"}</button>${!c.mine ? `<button class="linkbtn" data-decline="${c.id}">Not now</button>` : ""}</div></div>`;
  }
  if (as === "wait") return `<div class="frch">${head}<div class="frchtxt"><b>Waiting for ${esc(c.them)}</b><small>You scored ${fmt(c.myScore!)} · ${what} · ${agoLong(c.createdAt)}</small></div><span class="frchst" aria-hidden="true">${ic("clock")}</span></div>`;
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
    <button class="linkbtn back frcback" data-cancel-compose>${ic("back")} Back</button>
    <div class="frcwho"><span class="frmav big" style="--c:${colorOf(v.mate.userId)}">${initial(v.mate.name)}</span><div><span class="frkick">${esc(info.name)}</span><h3>Challenge ${esc(v.mate.name)}</h3><small>${esc(v.mate.className)}</small></div></div>
    <div class="frgames" role="radiogroup" aria-label="Game">${CHALLENGE_GAMES.map(k => `<button role="radio" aria-checked="${v.game === k}" data-game="${k}" class="g-${k}"><span aria-hidden="true">${ic(GAME_INFO[k].icon)}</span><b>${esc(GAME_INFO[k].name)}</b><small>${esc(GAME_INFO[k].blurb)}</small></button>`).join("")}</div>
    <div class="frmodes" role="radiogroup" aria-label="How you'll play">
      <button role="radio" aria-checked="${v.live}" data-live="1"><span aria-hidden="true">${ic("bolt")}</span><b>Live 1v1</b><small>${quiz ? "Play at the same moment. You see when they answer, and the lead swings question by question." : "Play at the same moment and watch their score climb. Three right in a row hits their game; theirs hit yours."}</small></button>
      <button role="radio" aria-checked="${!v.live}" data-live="0"><span aria-hidden="true">${ic("target")}</span><b>Beat my score</b><small>${quiz ? "You play now; they get the same questions later and race your run, question by question." : "You play now; they get the same questions later and race your score as it was at each moment."}</small></button>
    </div>
    ${quiz ? `<div class="frcount"><span>Questions</span>${[5, 8, 12].map(c => `<button data-count="${c}" aria-pressed="${v.count === c}">${c}</button>`).join("")}<small>up to ${Math.ceil((v.count * 15) / 60)} min</small></div>` : ""}
    <p class="frnote">${where} Same questions, same order for both of you. ${quiz ? "15 seconds each: 100 for a right answer, up to 100 more for speed." : `${esc(info.blurb)} The higher score wins.`}</p>
    <div class="row"><button class="btn primary big" data-send>${v.live ? `${ic("bolt")} Send & wait for ${esc(v.mate.name)}` : `${ic("target")} Send & play now`}</button></div></div>`;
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
/** Your id as the crew knows it: the account's, or the practice crew's owner. */
const myId = () => (src.practice ? PRACTICE_ME : String(currentUser()?.id || ""));
const whoTag = (m: Classmate) => (m.kind === "crew" ? (src.practice ? "Practice crew" : m.ownerId === myId() ? "In your crew" : `In ${m.className}`) : `${src.practice ? "Practice classmate" : "Classmate"} · ${m.className}`);
const loading = (text: string) => `<div class="frloading"><span class="frspin" aria-hidden="true"></span> ${esc(text)}</div>`;
type Exit = { user: string; label: string; title: string; body: string; yes: string; done: string };
/** How someone leaves a crew from here: you take a friend out of yours, or you leave the crew of the friend who made it. */
function crewExit(m: Classmate): Exit | null {
  if (m.kind !== "crew") return null;
  const me = myId();
  if (m.ownerId === me) return { user: m.userId, label: "Remove", title: `Remove ${m.name} from your crew?`, body: `You'll stop seeing each other's week and markers through your crew. ${m.name} can join again if you send them your link.`, yes: `Remove ${m.name}`, done: `${m.name} is no longer in your crew` };
  if (m.ownerId && m.ownerId === m.userId) return { user: me, label: "Leave their crew", title: `Leave ${m.name}'s crew?`, body: `You'll stop seeing the crew's week and markers, and they'll stop seeing yours. You can join again from ${m.name}'s link.`, yes: "Leave the crew", done: `You left ${m.name}'s crew` };
  return null;
}
function crewTab() {
  if (!list) return loading("Finding your crew…");
  const cm = crewOf().sort((a, b) => points(b) - points(a)), n = crew.friends.length;
  const practice = src.practice ? `<div class="frpractice"><span aria-hidden="true">${ic("users")}</span><div><b>Practice crew.</b> These friends are samples, so you can see how a crew works. ${syncConfigured() ? "Sign in to add your real friends." : "With an account, you could add real friends."}</div></div>` : "";
  const old = n ? `<div class="frlegacy"><span aria-hidden="true">${ic("restore")}</span><div><b>${n} friend${n === 1 ? "" : "s"} from the old crew</b> ${n === 1 ? "is" : "are"} still saved on this device, with numbers typed in by hand. Crews now show each friend's own notes, so nobody can change anyone else's numbers.</div><button class="btn small" data-clearold>Clear</button></div>` : "";
  const err = loadErr ? `<div class="frerr">${esc(loadErr)}</div>` : "";
  if (!cm.length) return `${practice}${err}<div class="frempty"><h3>Study's better with a crew</h3><p>Send a friend your link, or let them scan your code. Once they join, you'll see each other's finished pages and markers every week, race to your goals and challenge each other to games.</p><div class="row"><button class="btn primary big" data-invite>${ic("userPlus")} Add a friend</button></div><div class="frempty-art" aria-hidden="true">${hillsideSVG()}</div></div>${old}`;
  return `${practice}${err}<div class="frcrewhead"><div><h3>Your crew <b>${cm.length}</b></h3><p>Friends who joined with your link, and crews you joined. Everyone's week comes from their own notes and markers.</p></div><button class="btn primary" data-invite>${ic("userPlus")} Add a friend</button></div>
    <div class="frcards">${cm.map(crewCard).join("")}<button class="fradd" data-invite><span aria-hidden="true">${ic("userPlus")}</span><b>Add a friend</b><small>Share a link or QR code</small></button></div>${old}`;
}
function crewCard(m: Classmate) {
  const g = crew.goal, c = colorOf(m.userId), pct = Math.round((100 * m.pages) / g), out = crewExit(m);
  const runs = m.ownerId === m.userId && m.ownerId !== myId();
  return `<article class="frcard ${m.pages >= g ? "done" : ""}" style="--c:${c}" data-pages="${m.pages}">
    <div class="frtop">${ring(pct, c, `<span class="frav">${initial(m.name)}</span>`)}
      <div class="frwho"><h4><button class="frnmb" data-profile="m-${m.userId}" title="See ${esc(m.name)}'s week up close">${esc(m.name)}</button></h4><span>${fmt(points(m))} pts this week${runs ? " · made this crew" : ""}</span></div>
      ${out ? `<button class="frx" data-rm="${m.classId}" data-rmwho="${m.userId}" aria-label="${esc(out.label === "Remove" ? `Remove ${m.name} from your crew` : `Leave ${m.name}'s crew`)}" title="${esc(out.label === "Remove" ? "Remove from your crew" : out.label)}">${ic("x")}</button>` : ""}</div>
    <div class="frweek"><b>${m.pages}</b><span>/ <span class="frgoaln">${g}</span> pages this week</span><em class="frhitnote">${ic("medal")} Goal hit</em></div>
    <div class="frmini"><span>${ic("pin")} ${m.markers} markers</span><span>${ic("check")} ${m.mastered} mastered</span></div>
    <div class="frcardacts"><button class="btn small" data-profile="m-${m.userId}">${ic("chart")} Profile</button><button class="btn small" data-challenge="${m.userId}" data-mode="async">${ic("swords")} Challenge</button></div>
  </article>`;
}

/* adding a friend: your crew's link and its QR code, and opening a friend's link */
const linkFor = (code: string) => `${location.origin}${location.pathname}#crew=${code}`;
/** Accounts are on but nobody's signed in (or the session is still being looked up). */
const signedOut = () => syncConfigured() && !currentUser();
/** Signed in without a name yet: a crew is named after you, so it asks for yours first (as joining a class does). */
const needsName = () => syncConfigured() && !!currentUser() && !state.meta.displayName?.trim();
const nameField = (label: string) => `<label class="frnamefield"><span class="frlbl">${esc(label)}</span><input id="frMyName" required maxlength="40" autocomplete="given-name" placeholder="First name"></label>`;
const ownCode = () => { try { const v = JSON.parse(ls.get(CODE_KEY) || "null"); return v && v.u === myId() ? String(v.code) : ""; } catch { return ""; } };
function ensureInvite() {
  if (inv || signedOut() || needsName()) return;
  inv = "loading";
  void mates().invite().then(code => { inv = { code }; if (syncConfigured()) ls.set(CODE_KEY, JSON.stringify({ u: myId(), code })); }, e => { inv = { err: (e as Error).message || "Couldn't make your link." }; })
    .finally(() => { if (open && view?.kind === "invite") keepScroll(render); });
}
const signIn = (title: string, text: string) => `<div class="frsignin"><span aria-hidden="true">${ic("lock")}</span><div><b>${esc(title)}</b><p>${esc(text)}</p></div><button class="btn primary" data-signin>Sign in</button></div>`;
const plainCard = (icon: string, title: string, text: string, extra = "") => `<div class="frjoincard plain"><span class="frinvic" aria-hidden="true">${ic(icon)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${extra ? `<div class="row">${extra}</div>` : ""}</div>`;
function inviteView() {
  let body: string;
  if (signedOut()) body = sessionReady ? signIn("Sign in to get your crew link", "Your link belongs to your account, so your crew follows you to any device.") : loading("One moment…");
  else if (needsName()) body = `<form class="frnameform" data-nameform>${nameField("Your name, as your crew sees it")}<button class="btn primary">${ic("link")} Make my link</button></form>`;
  else if (!inv || inv === "loading") body = loading("Making your link…");
  else if ("err" in inv) body = `<div class="frerr">${esc(inv.err)} <button class="linkbtn" data-retry-invite>Try again</button></div>`;
  else {
    const url = linkFor(inv.code), sample = !syncConfigured();
    body = `<div class="frinvgrid">
      <figure class="frqr ${sample ? "sample" : ""}">${qrSvg(url, "QR code for your crew link")}<figcaption>${sample ? "A sample code" : `${ic("qr")} Scan with a phone camera`}</figcaption></figure>
      <div class="frinvlink">
        <label class="frlbl" for="frLink">Your crew link</label>
        <div class="frlinkrow"><input id="frLink" readonly value="${esc(url)}" spellcheck="false"><button class="btn primary" data-copy>${ic("copy")} Copy</button></div>
        ${"share" in navigator ? `<button class="btn frsharebtn" data-share-link>${ic("share")} Share…</button>` : ""}
        <p class="frinvcode">Or give them your code <b>${esc(inv.code)}</b>${sample ? "" : " to type in under <i>Got a friend's link?</i>"}</p>
        ${sample ? `<p class="frinvnote">${ic("lock")}<span>This version of LiveBoard has no accounts, so this is a sample of the link your friend would get. With accounts on, opening it adds them to your crew.</span></p>` : ""}
      </div></div>`;
  }
  const join = syncConfigured() && currentUser() ? `<section class="frpsec"><h4>Got a friend's link?</h4><form class="frjoinform" data-joinform><input id="frJoin" placeholder="Paste their link or type their code" autocomplete="off" spellcheck="false" maxlength="300" aria-label="A friend's crew link or code"><button class="btn">Open</button></form></section>` : "";
  return `<article class="frinv">
    <div class="frphead"><button class="linkbtn back" data-unview>${ic("back")} Back</button></div>
    <header class="frinvhead"><span class="frinvic" aria-hidden="true">${ic("userPlus")}</span><div><h3>Add a friend to your crew</h3><p>Send your link, or let them scan the code with their phone. Once they join, you'll both see each other's week.</p></div></header>
    ${body}${join}
    <section class="frpsec frinvwhat"><h4>What your crew sees</h4><ul>
      <li>${ic("page")}<span>The pages you finish each week, and the markers you place and master</span></li>
      <li>${ic("star")}<span>Your marker map, only if you turn sharing on in your profile</span></li>
      <li>${ic("lock")}<span>Never your notes, your answers, or how well you know them</span></li></ul>
      <p class="frfine">You can remove anyone from your crew whenever you like, and anyone can leave.</p></section>
  </article>`;
}
function joinView(v: Extract<View, { kind: "join" }>) {
  let body: string;
  if (v.code === ownCode()) body = plainCard("users", "That's your own crew link", "Send it to a friend: when they open it, they can join your crew.", `<button class="btn primary" data-invite>${ic("share")} Show my link</button>`);
  else if (!syncConfigured()) body = plainCard("lock", "Crews need an account", "This version of LiveBoard has no accounts, so crew links can't be joined here.");
  else if (!currentUser()) body = sessionReady ? signIn("Sign in to join your friend's crew", "Then this link opens again, ready to join.") : loading("One moment…");
  else if (v.err) body = `<div class="frerr">${esc(v.err)}</div>`;
  else if (v.info === undefined) body = loading("Looking up the crew…");
  else if (!v.info) body = plainCard("x", "No crew has that link", `Check the link or the code (${v.code}) with your friend.`);
  else {
    const i = v.info;
    body = `<div class="frjoincard"><span class="frmav big">${initial(i.owner)}</span><span class="frkick">Crew invite</span><h3>Join ${esc(i.owner)}'s crew?</h3>
      <p>${i.people} ${i.people === 1 ? "person is" : "people are"} in it. You'll see each other's pages and markers each week, and can challenge each other to games.</p>
      <ul class="frjoinwhat"><li>${ic("page")}<span>They see the pages you finish and the markers you place and master</span></li><li>${ic("lock")}<span>Never your notes or answers. Your map only if you share it</span></li></ul>
      ${needsName() ? nameField("Your name, as the crew sees it") : ""}
      <div class="row"><button class="btn primary big" data-dojoin>${ic("userPlus")} Join the crew</button><button class="btn" data-unview>Not now</button></div></div>`;
  }
  return `<article class="frinv frjoin"><div class="frphead"><button class="linkbtn back" data-unview>${ic("back")} Back</button></div>${body}</article>`;
}
/** Looks up whose crew a link is for, once the session is known. */
async function lookUp(v: Extract<View, { kind: "join" }>) {
  await Promise.race([sessionKnown, new Promise(r => setTimeout(r, 5000))]);
  if (v.code === ownCode() || !syncConfigured() || !currentUser()) { if (open && view === v) keepScroll(render); return; }
  try { v.info = await mates().preview(v.code); } catch (e) { v.err = (e as Error).message; }
  if (open && view === v) keepScroll(render);
}
async function joinCrew(b: HTMLButtonElement) {
  if (view?.kind !== "join" || !view.info) return;
  const v = view, info = view.info, nameIn = $<HTMLInputElement>("#friends #frMyName");
  if (nameIn && !nameIn.value.trim()) { nameIn.focus(); toast("Add your name first, so the crew knows who joined."); return; }
  b.disabled = true; b.textContent = "Joining…";
  if (nameIn) await putMeta({ displayName: nameIn.value.trim().slice(0, 40) });
  try { await mates().join(v.code); }
  catch (e) { toast((e as Error).message, 5000); if (b.isConnected) { b.disabled = false; b.innerHTML = `${ic("userPlus")} Join the crew`; } return; }
  log(`You joined ${info.owner}'s crew`, "users"); save();
  toast(`You're in ${info.owner}'s crew. You'll see each other's week from now on.`, 4500);
  view = null; tab = "crew"; shares = null;
  if (src.practice) { src = mates(); listen(); }
  render();
  await refreshMates();
}
/** A link that was opened while signed out: it opens again once signed in. */
const takePending = () => { if (!currentUser()) return null; const c = ls.get(JOIN_KEY); if (c) ls.set(JOIN_KEY, null); return c; };
/** Asks first, for what can't be undone from here: a small dialog over the crew screen, with Cancel focused. */
function confirmBox(o: { title: string; body: string; yes: string; icon: string; from?: HTMLElement; run: () => Promise<void> | void }) {
  document.querySelector(".frconfirm")?.remove();
  const box = document.createElement("div");
  box.className = "frconfirm";
  box.innerHTML = `<div class="frcbox" role="alertdialog" aria-modal="true" aria-labelledby="frcT" aria-describedby="frcB"><span class="frcic" aria-hidden="true">${ic(o.icon)}</span><h3 id="frcT">${esc(o.title)}</h3><p id="frcB">${esc(o.body)}</p><div class="frcrow"><button class="btn" data-rmno>Cancel</button><button class="btn frcyes" data-rmyes>${esc(o.yes)}</button></div></div>`;
  document.body.appendChild(box);
  const no = box.querySelector<HTMLButtonElement>("[data-rmno]")!, yes = box.querySelector<HTMLButtonElement>("[data-rmyes]")!;
  const close = () => { box.classList.add("out"); setTimeout(() => box.remove(), 160); if (o.from?.isConnected) o.from.focus(); };
  no.onclick = close;
  box.addEventListener("click", e => { if (e.target === box && !no.disabled) close(); });
  box.addEventListener("keydown", e => { if (e.key === "Tab") { e.preventDefault(); (document.activeElement === no ? yes : no).focus(); } });
  yes.onclick = async () => {
    no.disabled = yes.disabled = true; yes.textContent = "One moment…";
    try { await o.run(); box.remove(); }
    catch (e) { toast((e as Error).message || "That didn't work. Try again.", 5000); no.disabled = yes.disabled = false; yes.textContent = o.yes; }
  };
  no.focus();
}

/** Redraws without losing the place: the main column scrolls on wide screens, the whole body on narrow ones. */
function keepScroll(fn: () => void) {
  const at = ["#friends .frmain", "#friends .frbody"].map(sel => $(sel)?.scrollTop || 0);
  fn();
  ["#friends .frmain", "#friends .frbody"].forEach((sel, i) => { const el = $(sel); if (el) el.scrollTop = at[i]; });
}

function wire(el: HTMLElement) {
  const on = (sel: string, fn: (b: HTMLButtonElement) => void) => el.querySelectorAll<HTMLButtonElement>(sel).forEach(b => b.addEventListener("click", () => fn(b)));
  const toTop = () => ["#friends .frmain", "#friends .frbody"].forEach(sel => { const x = $(sel); if (x) x.scrollTop = 0; });
  el.querySelector<HTMLButtonElement>(".frclose")!.onclick = closeFriends;
  // the goal changes where it shows, without redrawing the screen
  on("[data-goal]", b => { crew.goal = Math.max(1, Math.min(99, crew.goal + +b.dataset.goal!)); save(); applyGoal(); });
  on("[data-tab]", b => { tab = b.dataset.tab as Tab; view = null; keepScroll(render); });
  on("[data-metric]", b => { metric = b.dataset.metric as Metric; keepScroll(render); });
  on("[data-metric-go]", b => { metric = b.dataset.metricGo as Metric; tab = "board"; view = null; keepScroll(render); $("#friends .frmetric")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
  on("[data-open]", b => { const id = b.dataset.open!, go = openNoteFn; closeFriends(); go?.(id); });
  // profiles: a name opens it; so does the rest of a leaderboard row, with a mouse
  const toProfile = (key: string) => { view = { kind: "profile", key }; render(); toTop(); };
  on("[data-profile]", b => toProfile(b.dataset.profile!));
  el.querySelectorAll<HTMLElement>(".frbar[data-row]").forEach(r => r.addEventListener("click", e => { if (!(e.target as Element).closest("button")) toProfile(r.dataset.row!); }));
  on("[data-unprofile]", () => { view = null; render(); });
  on("[data-share]", async b => {
    const on = b.getAttribute("aria-checked") !== "true";
    b.disabled = true;
    try { const v = await src.share(b.dataset.share!, on); shares = (shares || []).map(x => (x.classId === b.dataset.share ? { ...x, on: v } : x)); toast(v ? `Everyone in ${b.dataset.cls} can see your marker map.` : `Your map is hidden from ${b.dataset.cls}.`); }
    catch (e) { toast((e as Error).message); }
    keepScroll(render);
  });
  // challenges
  on("[data-challenge]", b => { const m = people().find(x => x.userId === b.dataset.challenge); if (m) compose(m, b.dataset.mode !== "async", 8); });
  on("[data-cancel-compose]", () => { view = null; keepScroll(render); });
  on("[data-gopro]", () => {
    if (!activateLaunch()) { el.querySelector<HTMLButtonElement>("[data-seepro]")?.click(); return; } // after the launch: the plans, on the Pro screen
    toast("Pro is on. Go duel!", 4000);
    log("You unlocked classmate games with LiveBoard Pro", "bolt"); save();
  });
  on("[data-seepro]", () => { const go = openNoteFn || (() => {}); closeFriends(); void import("../pro/pro").then(m => m.openPro({ openNote: go, onClose: () => openFriends({ tab: "duels" }) })); });
  on("[data-live]", b => { if (view?.kind === "compose") { view.live = b.dataset.live === "1"; keepScroll(render); } });
  on("[data-game]", b => { if (view?.kind === "compose") { view.game = b.dataset.game as ChallengeGame; keepScroll(render); } });
  on("[data-unpick]", () => { pickGame = null; keepScroll(render); });
  on("button[data-count]", b => { if (view?.kind === "compose") { view.count = +b.dataset.count!; keepScroll(render); } });
  on("[data-send]", b => { if (view?.kind === "compose") void send(view, b); });
  on("[data-play]", b => { const c = chs?.find(x => x.id === b.dataset.play); if (c) playChallenge(c); });
  on("[data-decline]", async b => { b.disabled = true; try { await src.decline(b.dataset.decline!); } catch (e) { toast((e as Error).message); } await refreshMates(); });
  on("[data-rematch]", b => {
    const c = chs?.find(x => x.id === b.dataset.rematch), m = c && list?.find(x => x.classId === c.classId && x.name === c.them);
    if (!c || !m) { toast("They're not in a class or crew with you any more."); return; }
    compose(m, c.live, c.questions.length >= 12 ? 12 : c.questions.length >= 8 ? 8 : 5, c.game);
  });
  on("[data-practice]", () => { src = practiceMates(); list = null; chs = null; listen(); render(); void refreshMates(); });
  // the crew: adding a friend, opening a friend's link, and leaving
  on("[data-invite]", () => { view = { kind: "invite" }; render(); toTop(); });
  on("[data-unview]", () => { view = null; render(); });
  on("[data-retry-invite]", () => { inv = null; keepScroll(render); });
  on("[data-signin]", () => { if (view?.kind === "join") ls.set(JOIN_KEY, view.code); closeFriends(); location.hash = "#account"; });
  const linkIn = el.querySelector<HTMLInputElement>("#frLink");
  linkIn?.addEventListener("focus", () => linkIn.select());
  on("[data-copy]", async b => {
    if (!linkIn) return;
    try { await navigator.clipboard.writeText(linkIn.value); } catch { linkIn.select(); document.execCommand("copy"); }
    b.innerHTML = `${ic("check")} Copied`;
    setTimeout(() => { if (b.isConnected) b.innerHTML = `${ic("copy")} Copy`; }, 2000);
  });
  on("[data-share-link]", async () => { if (linkIn) try { await navigator.share({ title: "Join my study crew", text: "Join my study crew on LiveBoard:", url: linkIn.value }); } catch { /* closed without sharing */ } });
  el.querySelector<HTMLFormElement>("[data-joinform]")?.addEventListener("submit", e => {
    e.preventDefault();
    const raw = el.querySelector<HTMLInputElement>("#frJoin")?.value.trim() || "";
    const code = (raw.match(/crew=([A-Za-z0-9]{7})\b/)?.[1] || (/^[A-Za-z0-9]{7}$/.test(raw) ? raw : "")).toUpperCase();
    if (!code) { toast("That isn't a crew link or code. Links end in #crew= and seven letters and numbers.", 5000); return; }
    const v: Extract<View, { kind: "join" }> = { kind: "join", code };
    view = v; render(); void lookUp(v);
  });
  on("[data-dojoin]", b => void joinCrew(b));
  el.querySelector<HTMLFormElement>("[data-nameform]")?.addEventListener("submit", async e => {
    e.preventDefault();
    const name = el.querySelector<HTMLInputElement>("#frMyName")?.value.trim().slice(0, 40);
    if (!name) return;
    await putMeta({ displayName: name });
    inv = null; keepScroll(render);
  });
  on("[data-rm]", b => {
    const m = list?.find(x => x.classId === b.dataset.rm && x.userId === b.dataset.rmwho), out = m ? crewExit(m) : null;
    if (!m || !out) return;
    confirmBox({ title: out.title, body: out.body, yes: out.yes, icon: "userMinus", from: b, run: async () => {
      await src.remove(m.classId, out.user);
      if (out.user !== myId()) { ls.set(CODE_KEY, ""); inv = null; } // the crew gets a new link, so the old one can't let them back in
      log(out.done, "userMinus"); save();
      toast(`${out.done}.`);
      if (view?.kind === "profile") view = null;
      shares = null; maps = new Map();
      await refreshMates();
    } });
  });
  on("[data-clearold]", b => confirmBox({ title: "Clear the old crew?", body: `This deletes the ${crew.friends.length} friend${crew.friends.length === 1 ? "" : "s"} added by hand on this device, and the numbers typed in for them. It can't be undone. Friends who joined with your link stay in your crew.`, yes: "Clear them", icon: "x", from: b, run: () => { crew.friends = []; save(); keepScroll(render); } }));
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
  el.innerHTML = `<section class="frsheet frplay ${c.game === "quiz" ? "" : "frgame"}"><header class="frhead"><button class="linkbtn back frback">${ic("back")} Leave</button><div><span class="frkick">${esc(gname(c))}${c.live ? " · live" : ""}</span><h2>${esc(meName())} vs ${esc(c.them)}</h2></div></header><div class="frstage"></div></section>`;
  const stage = el.querySelector<HTMLElement>(".frstage")!;
  const back = el.querySelector<HTMLButtonElement>(".frback")!;
  let armed = 0;
  back.onclick = () => {
    const p = view?.kind === "duel" ? game?.partial?.() : null;
    if (p) {
      if (Date.now() - armed > 3000) { armed = Date.now(); back.textContent = "Leave? Your score so far counts"; back.classList.add("armed"); setTimeout(() => { if (back.isConnected) { back.innerHTML = `${ic("back")} Leave`; back.classList.remove("armed"); } }, 3000); return; }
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
  if (final) log(r.score > t! ? `You beat ${c.them} ${fmt(r.score)}–${fmt(t!)} in ${g}` : r.score < t! ? `${c.them} won ${g} ${fmt(t!)}–${fmt(r.score)}` : `You and ${c.them} tied ${g} at ${fmt(t!)}`, r.score > t! ? "trophy" : r.score < t! ? "swords" : "versus");
  else if (t === null) log(`You set ${fmt(r.score)} in ${g} for ${c.them} to beat`, "target");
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
    set: ["target", "Score set!", `${v.them} gets the same questions and tries to beat ${fmt(r.score)}.`],
    wait: ["clock", r.score >= (t || 0) ? "You're ahead!" : "They're ahead", `${v.them} is still playing, on ${fmt(t || 0)} so far. Their final score shows in your challenges when they finish.`],
    win: ["trophy", "You win!", `You beat ${v.them} by ${fmt(r.score - (t || 0))}.`],
    lose: ["swords", "So close!", `${v.them} won by ${fmt((t || 0) - r.score)}. Rematch?`],
    tie: ["versus", "Dead even!", "A perfect tie. Rematch to settle it."]
  }[out];
  const n = r.detail.length, theirRight = quiz ? r.theirs.filter(x => (x || 0) > 0).length : r.theirRight;
  const mineRight = quiz ? `${r.right}/${n} right` : `${r.right} right${r.asked ? ` of ${r.asked}` : ""}`;
  const themRight = t === null ? "not played yet" : quiz ? `${theirRight}/${n} right` : theirRight === null || theirRight === undefined ? (r.stillPlaying ? "still playing" : "") : `${theirRight} right`;
  el.innerHTML = `<section class="frsheet frplay"><header class="frhead"><button class="linkbtn back frback">${ic("back")} Challenges</button><div><span class="frkick">${esc(GAME_INFO[v.game].name)}${v.live ? " · live" : ""}</span><h2>${esc(v.title || GAME_INFO[v.game].name)}</h2></div></header>
    <div class="frstage"><div class="dlresult ${out}">
      <div class="dlbig"><span class="dlemoji" aria-hidden="true">${ic(head[0])}</span><h3>${head[1]}</h3><p>${esc(head[2])}${r.left ? ` ${esc(v.them)} left before the end.` : ""}</p></div>
      <div class="dlscores"><div class="${out === "win" ? "lead" : ""}"><span>${esc(meName())}</span><b>${fmt(r.score)}</b><small>${mineRight}</small></div><i>vs</i>
        <div class="${out === "lose" ? "lead" : ""}"><span>${esc(v.them)}</span><b>${t === null ? "?" : fmt(t)}</b><small>${themRight}</small></div></div>
      ${quiz ? `<div class="dlqs" aria-label="Points per question: you, then ${esc(v.them)}">${r.detail.map((p, k) => { const o = r.theirs[k]; return `<div><span>Q${k + 1}</span><span class="dlcols"><i class="me" style="--h:${p / 2}%" title="You: ${p}"></i><i class="them" style="--h:${(o || 0) / 2}%" title="${esc(v.them)}: ${o ?? "–"}"></i></span></div>`; }).join("")}</div>
      <div class="dllegend"><span><i class="me"></i>${esc(meName())}</span><span><i class="them"></i>${esc(v.them)}</span><span>points per question</span></div>`
        : r.detail.length > 1 ? raceChart(r.detail, t === null ? [] : r.theirs, meName(), v.them) : ""}
      ${v.gain ? gainView(v.gain) : ""}
      <p class="frfine">${esc(v.saved)}</p>
      <div class="row">${v.mate ? `<button class="btn primary" data-again>${ic(GAME_INFO[v.game].icon)} Rematch</button>` : ""}<button class="btn" data-back>Back to challenges</button></div>
    </div></div></section>`;
  if (v.gain && animated !== v.id) { animated = v.id; animateGain(el, v.gain); }
  const back = () => { view = null; tab = "duels"; render(); };
  el.querySelector<HTMLButtonElement>(".frback")!.onclick = back;
  el.querySelector<HTMLButtonElement>("[data-back]")!.onclick = back;
  el.querySelector<HTMLButtonElement>("[data-again]")?.addEventListener("click", () => { if (v.mate) compose(v.mate, v.live, n >= 12 ? 12 : n >= 8 ? 8 : 5, v.game); });
  if ((out === "win" || out === "tie") && cheered !== v.id) { cheered = v.id; burst(el.querySelector(".dlemoji")!, out === "win" ? "trophy" : "versus"); }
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
  log(msg, c.theirScore > c.myScore ? "swords" : "trophy"); save();
  if (open && !view) render();
}

/** A burst of little icons from an element. */
function burst(from: Element, icon: string) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = from.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    const s = document.createElement("span");
    s.className = "frburst"; s.innerHTML = ic(icon); s.style.color = COLORS[i % COLORS.length];
    const a = (Math.PI * 2 * i) / 10 + Math.random() * 0.4, d = 50 + Math.random() * 50;
    s.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d - 30}px;--r:${(Math.random() * 2 - 1) * 60}deg`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 900);
  }
}

/** For the crew tab on home: how many are in your crew and their initials (as of the last look), and your pages this week. */
export function crewPreview() {
  let names: string[] = [];
  try { const v = JSON.parse(ls.get(CACHE_KEY) || "[]"); if (Array.isArray(v)) names = v.filter((x): x is string => typeof x === "string"); } catch { /* none yet */ }
  return { n: names.length, avatars: names.slice(0, 3).map(x => (x.trim()[0] || "?").toUpperCase()), pages: myWeek().pages, goal: load().goal };
}
function cacheCrew(ms: Classmate[]) { ls.set(CACHE_KEY, JSON.stringify([...new Map(ms.filter(m => m.kind === "crew" && m.userId !== myId()).map(m => [m.userId, m.name])).values()].slice(0, 12))); }
void sessionKnown.then(() => { sessionReady = true; if (open && (view?.kind === "invite" || view?.kind === "join")) keepScroll(render); });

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
  watchPages(crewGoal, passedOn);
  void (async () => {
    await Promise.race([sessionKnown, new Promise(r => setTimeout(r, 5000))]);
    if (!syncConfigured() || !currentUser()) return;
    const join = takePending();
    if (join && !open) openFriends({ join });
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
    <button class="btn small primary" data-go>${c.live ? `${ic("bolt")} Join` : "Play"}</button><button class="lnx" data-x aria-label="Dismiss">×</button>`;
  document.body.appendChild(el);
  el.querySelector<HTMLButtonElement>("[data-go]")!.onclick = () => { el.remove(); openFriends({ tab: "duels", play: c.id }); };
  el.querySelector<HTMLButtonElement>("[data-x]")!.onclick = () => el.remove();
  seenFor(el, c.live ? 60_000 : 15_000, () => { el.classList.add("out"); setTimeout(() => el.remove(), 600); });
}
