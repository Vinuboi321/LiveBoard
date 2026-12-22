import type { ChallengeQ } from "../sync";
import { GAMES, type GameId, type Play } from "../pro/games";
import type { GameQ } from "../pro/deck";
import { esc, reducedMotion } from "../util";
import { ic } from "../icons";
import { initial, type DuelEnd } from "./duel";
import { STEP, type Link } from "./mates";

/* A Pro game (Tower Siege, Fleet Hunt, Marker Rush, Summit, Pair Up) against a classmate. Both get the same questions in the same order
   and play their own board; the higher score wins. Above the board, the race: your score and theirs as they change.
     live   - they're playing right now, over the duel's Realtime channel: their score comes in as it changes, and every
              third right answer in a row either of you gets hits the other's game (a Golem in your lane, a shot at your
              fleet, a faster drop, a rock off your climb, your tiles shuffled),
     ghost  - their earlier run: their score at this point in it, and what they finished on,
     bot    - a practice classmate, playing their side on this device (their streaks hit you too). */

export type VsOpp = { kind: "live"; link: Link } | { kind: "ghost"; series: number[] | null; final: number | null; right: number | null } | { kind: "bot"; skill: number };
type Opts = { game: GameId; questions: ChallengeQ[]; topics?: Map<string, string | null>; me: string; them: string; opp: VsOpp; onEnd: (r: DuelEnd) => void };

const fmt = (n: number) => n.toLocaleString();
const LIVE_WAIT = 90; // seconds to wait for a live opponent who's still playing when you finish

export function playVsGame(root: HTMLElement, o: Opts) {
  const g = GAMES[o.game], opp = o.opp;
  const me = { score: 0, right: 0, asked: 0 }, them = { score: 0, right: null as number | null, done: false, left: false };
  const mine: number[] = [0], theirs: number[] = [0];
  let t0 = 0, play: Play | null = null, stopped = false, finished: { score: number; right: number; asked: number } | null = null, lastSent = 0, trailing = 0;
  const timers: number[] = [];
  const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(() => { if (!stopped) fn(); }, ms)); };
  const secs = () => (t0 ? (performance.now() - t0) / 1000 : 0);

  root.innerHTML = `<div class="vg">
    <div class="vgbar">
      <div class="vgp me"><span class="dlav meav">${initial(o.me)}</span><div class="vgwho"><b>${esc(o.me)}</b><small data-mi>0 right</small></div><strong data-s="me">0</strong></div>
      <div class="vgmid"><span class="vgicon" aria-hidden="true">${g.icon}</span><small>${esc(g.name)}</small></div>
      <div class="vgp them"><strong data-s="them">${opp.kind === "ghost" && !opp.series ? "?" : "0"}</strong><div class="vgwho"><b>${esc(o.them)}</b><small data-st>${opp.kind === "ghost" ? (opp.series ? "their earlier run" : "plays it later") : "playing"}</small></div><span class="dlav">${initial(o.them)}</span></div>
    </div>
    <div class="dltug" aria-hidden="true"><i></i><span>${ic("bolt")}</span></div>
    <p class="vgrule">${opp.kind === "ghost" ? `Same questions as ${esc(o.them)}${opp.final !== null ? `, who scored <b>${fmt(opp.final)}</b>. Beat it` : ". They play it after you, against your score"}.` : `Same questions, at the same time. Three right in a row hits ${esc(o.them)}'s game; theirs hit yours.`}</p>
    <div class="vgstage"></div></div>`;
  const stage = root.querySelector<HTMLElement>(".vgstage")!;
  const status = (t: string) => { root.querySelector("[data-st]")!.textContent = t; };
  const paint = () => {
    bump(root.querySelector<HTMLElement>("[data-s=me]")!, me.score);
    root.querySelector("[data-mi]")!.textContent = `${me.right} right`;
    if (!(opp.kind === "ghost" && !opp.series)) bump(root.querySelector<HTMLElement>("[data-s=them]")!, them.score);
    const a = me.score, b = opp.kind === "ghost" && !opp.series ? a : them.score;
    root.querySelector<HTMLElement>(".dltug")!.style.setProperty("--lead", String(a + b ? (100 * a) / (a + b) : 50));
    root.querySelector(".vgp.me")!.classList.toggle("lead", a > b);
    root.querySelector(".vgp.them")!.classList.toggle("lead", b > a);
  };
  const flash = (side: "me" | "them", text: string) => {
    const el = root.querySelector<HTMLElement>(`.vgp.${side}`);
    if (!el || reducedMotion()) return;
    const s = document.createElement("span");
    s.className = "vgzap"; s.textContent = text;
    el.appendChild(s); later(() => s.remove(), 1600);
  };

  /* ---------- the other player ---------- */
  let botTimer = 0, botRun = 0, botMiss = 0, botSlow = 0;
  const botStep = () => {
    if (stopped || them.done || opp.kind !== "bot") return;
    const ok = Math.random() < opp.skill;
    if (ok) {
      botRun++; them.right = (them.right || 0) + 1;
      them.score += o.game === "rush" ? 100 * Math.min(8, botRun) + Math.round(Math.random() * 50) : o.game === "pairup" && them.right % 6 === 0 ? 300 : 100;
      if (botRun % 3 === 0) { play?.hit(); flash("them", "Streak!"); }
    } else {
      botRun = 0;
      if (o.game === "rush" && ++botMiss >= 3) { them.done = true; status(`out of hearts · ${fmt(them.score)}`); paint(); maybeEnd(); return; }
      if (o.game === "summit") them.score = Math.max(Math.floor(them.score / 1000) * 1000, them.score - 100); // a step crumbles, not below a camp
    }
    status(ok ? "got one right" : "missed one");
    paint();
    const wait = 2600 + Math.random() * 2200 + botSlow; botSlow = 0;
    botTimer = window.setTimeout(botStep, wait); timers.push(botTimer);
  };
  const ghostAt = () => {
    if (opp.kind !== "ghost" || !opp.series) return;
    const k = Math.min(opp.series.length - 1, Math.floor(secs() / STEP));
    them.score = opp.series[k] ?? 0;
    if (k >= opp.series.length - 1) status(`finished on ${fmt(opp.final ?? them.score)}`);
    else status(`at this point: ${fmt(them.score)}`);
    paint();
  };

  /* ---------- your game ---------- */
  // your score to a live opponent: at most every 350 ms, and always the latest one
  const sendScore = () => {
    if (opp.kind !== "live" || trailing) return;
    const wait = Math.max(0, 350 - (performance.now() - lastSent));
    const go = () => { trailing = 0; lastSent = performance.now(); if (!finished) opp.link.send("st", { score: me.score, right: me.right }); };
    if (!wait) go(); else { trailing = window.setTimeout(() => { if (!stopped) go(); }, wait); timers.push(trailing); }
  };
  const deck: GameQ[] = o.questions.map(q => ({ q: q.q, a: q.a, choices: q.choices, from: q.from || "", color: "#8338EC", own: !!o.topics?.get(q.q), course: o.topics?.get(q.q) || null }));
  const begin = () => {
    t0 = performance.now();
    stage.dataset.playing = ""; // notices wait while you play (styles.css)
    play = g.play(stage, deck, r => { delete stage.dataset.playing; finished = { score: r.score, right: r.right, asked: r.asked }; me.score = r.score; me.right = r.right; me.asked = r.asked; paint(); youFinished(); }, {
      them: o.them,
      tick: s => {
        me.score = s.score; me.right = s.right; me.asked = s.asked; paint();
        if (opp.kind === "live") sendScore();
      },
      theirScore: () => them.score,
      strike: () => {
        flash("me", "Hit sent!");
        if (opp.kind === "live") opp.link.send("atk", {});
        if (opp.kind === "bot") botSlow = 2500; // your streak slows them down a little
      }
    });
    timers.push(window.setInterval(() => {
      if (stopped || finished) return;
      while (mine.length * STEP <= secs()) mine.push(me.score);
      if (opp.kind === "ghost") ghostAt();
      else if (!them.done) while (theirs.length * STEP <= secs()) theirs.push(them.score);
    }, 500));
    if (opp.kind === "bot") { botTimer = window.setTimeout(botStep, 2500 + Math.random() * 1500); timers.push(botTimer); }
    if (opp.kind === "ghost") ghostAt();
  };
  const countdown = (k: number) => {
    if (k === 0) { stage.innerHTML = `<div class="dlcount go">Go!</div>`; later(begin, 550); return; }
    stage.innerHTML = `<div class="dlcount">${k}</div>`;
    later(() => countdown(k - 1), 750);
  };

  /* ---------- the end ---------- */
  let waiting: HTMLElement | null = null;
  const youFinished = () => {
    mine.push(me.score);
    if (opp.kind === "live") opp.link.send("done", { score: me.score, right: me.right });
    if (opp.kind === "bot" && !them.done) later(() => { them.done = true; them.score += o.game !== "siege" && o.game !== "fleet" ? 0 : (Math.random() < opp.skill * 0.85 ? 1000 : 0) + 100 + Math.round(Math.random() * 300); status(`finished on ${fmt(them.score)}`); paint(); maybeEnd(); }, 1500 + Math.random() * 2000);
    if (opp.kind === "live" && !them.done && !them.left) {
      waiting = document.createElement("div");
      waiting.className = "vgwait";
      waiting.innerHTML = `<div><b>You finished on ${fmt(me.score)}.</b> Waiting for ${esc(o.them)} to finish… <span data-w>${fmt(them.score)}</span> so far.</div><button class="btn small" data-now>See where it stands</button>`;
      root.querySelector(".vg")!.insertBefore(waiting, stage);
      waiting.querySelector<HTMLButtonElement>("[data-now]")!.onclick = () => end(true);
      later(() => end(true), LIVE_WAIT * 1000);
    }
    maybeEnd();
  };
  const maybeEnd = () => {
    if (!finished) return;
    if (opp.kind === "ghost") return end(false);
    if (them.done || them.left) return end(false);
  };
  let ended = false;
  const end = (early: boolean) => {
    if (ended || stopped) return;
    ended = true;
    if (theirs[theirs.length - 1] !== them.score) theirs.push(them.score); // where they finished (or are, when you stop waiting)
    const theirScore = opp.kind === "ghost" ? opp.final : them.score;
    const theirSeries = opp.kind === "ghost" ? opp.series || [] : theirs;
    const r: DuelEnd = { score: me.score, right: me.right, asked: me.asked, detail: mine.slice(0, 120), theirs: theirSeries.slice(0, 120), theirScore, theirRight: opp.kind === "ghost" ? opp.right : them.right, left: them.left, stillPlaying: early && !them.done && !them.left };
    stop(false);
    o.onEnd(r);
  };
  const stop = (sayBye: boolean) => {
    if (sayBye && !stopped && opp.kind === "live" && !finished) opp.link.send("bye");
    stopped = true; timers.forEach(t => { clearTimeout(t); clearInterval(t); }); play?.stop();
  };

  countdown(3);
  paint();
  return {
    /** A message from the other player in a live game. */
    hear(event: string, p: Record<string, unknown>) {
      if (opp.kind !== "live" || stopped) return;
      if (event === "st") { them.score = Math.max(0, Math.round(Number(p.score)) || 0); them.right = Number(p.right) || 0; if (!them.done) status("playing"); }
      if (event === "atk" && !finished) { play?.hit(); flash("them", "Streak!"); }
      if (event === "done") { them.done = true; them.score = Math.max(0, Math.round(Number(p.score)) || 0); them.right = Number(p.right) || 0; theirs.push(them.score); status(`finished on ${fmt(them.score)}`); }
      if (event === "bye") { them.left = true; status("left the game"); }
      const w = waiting?.querySelector("[data-w]"); if (w) w.textContent = fmt(them.score);
      paint(); maybeEnd();
    },
    stop() { stop(true); },
    /** Leaving part way: your score so far against theirs. */
    partial(): DuelEnd | null {
      if (!t0 || finished) return null;
      mine.push(me.score);
      const theirScore = opp.kind === "ghost" ? opp.final : them.score;
      return { score: me.score, right: me.right, asked: me.asked, detail: mine.slice(0, 120), theirs: (opp.kind === "ghost" ? opp.series || [] : [...theirs, them.score]).slice(0, 120), theirScore, theirRight: opp.kind === "ghost" ? opp.right : them.right, left: them.left, stillPlaying: opp.kind !== "ghost" && !them.done };
    }
  };
}

function bump(el: HTMLElement, v: number) {
  const t = fmt(v);
  if (el.textContent === t) return;
  el.textContent = t;
  if (reducedMotion()) return;
  el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
}

/** Both runs' scores over time, for a game's result. */
export function raceChart(mine: number[], theirs: (number | null)[], me: string, them: string) {
  const a = mine.map(x => x || 0), b = theirs.map(x => x || 0);
  const n = Math.max(a.length, b.length, 2), max = Math.max(1, ...a, ...b), W = 320, H = 110;
  const line = (xs: number[]) => xs.map((v, i) => `${((i / (n - 1)) * W).toFixed(1)},${(H - 4 - (v / max) * (H - 12)).toFixed(1)}`).join(" ");
  return `<figure class="vgrace"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Score over time: ${esc(me)} and ${esc(them)}">
      <polyline class="them" points="${line(b)}"/><polyline class="me" points="${line(a)}"/></svg>
    <figcaption><span><i class="me"></i>${esc(me)}</span><span><i class="them"></i>${esc(them)}</span><span>score over the game, every ${STEP} s</span></figcaption></figure>`;
}
