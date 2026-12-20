import type { ChallengeQ } from "../sync";
import { esc, reducedMotion } from "../util";
import { ic } from "../icons";
import { botAnswer, Q_TIME, qPoints, type Link } from "./mates";

/* Quiz Duel: two classmates, the same questions in the same order, 15 seconds each. A right answer is worth 100,
   plus up to 100 more for speed. The other player is either
     live   - playing right now, over the duel's Realtime channel (you see when they answer, and how they did once you have),
     ghost  - their earlier run of the same questions, question by question ("beat my score"), or nobody yet,
     bot    - a practice classmate, playing their side on this device. */

export type Opp = { kind: "live"; link: Link } | { kind: "ghost"; detail: number[] | null } | { kind: "bot"; skill: number };
/** How a duel ended. In a Quiz Duel `detail` and `theirs` are points per question; in a game (src/friends/vsgame.ts)
    they're each player's score every few seconds, `asked` how many questions you answered, and `theirRight` theirs. */
export interface DuelEnd { score: number; right: number; detail: number[]; theirs: (number | null)[]; theirScore: number | null; left: boolean; asked?: number; theirRight?: number | null; stillPlaying?: boolean }
type Opts = { title: string; questions: ChallengeQ[]; me: string; them: string; opp: Opp; onEnd: (r: DuelEnd) => void; onAnswer?: (k: number, ok: boolean) => void };

export const initial = (name: string) => esc((name.trim()[0] || "?").toUpperCase());
const sum = (a: (number | null)[]) => a.reduce<number>((s, x) => s + (x || 0), 0);

export function playDuel(root: HTMLElement, o: Opts) {
  const n = o.questions.length, opp = o.opp;
  const mine: (number | null)[] = Array(n).fill(null), theirs: (number | null)[] = Array(n).fill(null);
  let i = -1, started = 0, phase: "count" | "ask" | "reveal" | "end" = "count", left = false, stopped = false;
  const timers: number[] = [];
  const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(() => { if (!stopped) fn(); }, ms)); };
  root.innerHTML = `<div class="dl">
    <div class="dlhead">
      <div class="dlp me"><span class="dlav meav">${initial(o.me)}</span><div class="dlwho"><b>${esc(o.me)}</b><div class="dlpips" data-p="me"></div></div><strong data-s="me">0</strong></div>
      <div class="dlvs"><span>VS</span><small data-qn>${esc(o.title || "Quiz Duel")}</small></div>
      <div class="dlp them"><strong data-s="them">0</strong><div class="dlwho"><b>${esc(o.them)}</b><div class="dlpips" data-p="them"></div><em data-st></em></div><span class="dlav">${initial(o.them)}</span></div>
    </div>
    <div class="dltug" aria-hidden="true"><i></i><span>${ic("bolt")}</span></div>
    <div class="dltimer" aria-hidden="true"><i></i></div>
    <div class="dlstage" aria-live="polite"></div></div>`;
  const stage = root.querySelector<HTMLElement>(".dlstage")!, bar = root.querySelector<HTMLElement>(".dltimer i")!;
  const status = (t: string) => { root.querySelector<HTMLElement>("[data-st]")!.textContent = t; };

  const pips = () => {
    const pip = (v: number | null, k: number, who: "me" | "them") => {
      const hidden = who === "them" && k === i && mine[i] === null && phase === "ask"; // don't give away how they did before you answer
      const cls = v === null ? (k === i ? "now" : "") : hidden ? "in" : v > 0 ? "ok" : "no";
      return `<i class="${cls}"></i>`;
    };
    root.querySelector("[data-p=me]")!.innerHTML = mine.map((v, k) => pip(v, k, "me")).join("");
    root.querySelector("[data-p=them]")!.innerHTML = theirs.map((v, k) => pip(v, k, "them")).join("");
    const shown = theirs.map((v, k) => (k === i && mine[i] === null && phase === "ask" ? null : v));
    bump(root.querySelector<HTMLElement>("[data-s=me]")!, sum(mine));
    bump(root.querySelector<HTMLElement>("[data-s=them]")!, sum(shown));
    const a = sum(mine), b = sum(shown);
    root.querySelector<HTMLElement>(".dltug")!.style.setProperty("--lead", String(a + b ? (100 * a) / (a + b) : 50));
    root.querySelector(".dlp.me")!.classList.toggle("lead", sum(mine) > sum(shown));
    root.querySelector(".dlp.them")!.classList.toggle("lead", sum(shown) > sum(mine));
  };

  const countdown = (k: number) => {
    if (k === 0) { stage.innerHTML = `<div class="dlcount go">Go!</div>`; later(() => ask(0), 550); return; }
    stage.innerHTML = `<div class="dlcount">${k}</div>`;
    later(() => countdown(k - 1), 750);
  };

  const ask = (k: number) => {
    i = k; phase = "ask"; started = performance.now();
    const q = o.questions[k];
    root.querySelector("[data-qn]")!.textContent = `Question ${k + 1} of ${n}`;
    stage.innerHTML = `<div class="dlq"><span class="dlfrom">${esc(q.from || "")}</span><p>${esc(q.q)}</p>
      <div class="dlch">${q.choices.map((c, j) => `<button class="dlc" data-j="${j}"><kbd>${j + 1}</kbd><span>${esc(c)}</span></button>`).join("")}</div></div>`;
    stage.querySelectorAll<HTMLButtonElement>(".dlc").forEach(b => b.onclick = () => pick(+b.dataset.j!));
    bar.style.transition = "none"; bar.style.width = "100%"; bar.classList.remove("low"); void bar.offsetWidth;
    bar.style.transition = `width ${Q_TIME}s linear`; bar.style.width = "0%";
    later(() => { if (i === k) bar.classList.add("low"); }, (Q_TIME - 4) * 1000);
    later(() => timeUp(k), Q_TIME * 1000);
    if (opp.kind === "bot") { const b = botAnswer(opp.skill); if (b.at <= Q_TIME) later(() => { if (i === k) heard(k, b.pts); }, b.at * 1000); }
    if (opp.kind === "live") status(left ? "left the duel" : theirs[k] !== null ? "answered" : "thinking…");
    else if (opp.kind === "bot") status("thinking…");
    else status(opp.detail ? "" : "hasn't played yet");
    pips();
  };

  const pick = (j: number) => {
    if (phase !== "ask" || mine[i] !== null) return;
    const q = o.questions[i], ok = q.choices[j] === q.a, left_ = Q_TIME - (performance.now() - started) / 1000;
    mine[i] = qPoints(ok, left_);
    o.onAnswer?.(i, ok);
    mark(j, ok);
    float(stage.querySelectorAll(".dlc")[j] as HTMLElement, ok ? `+${mine[i]}${left_ > 10 ? " fast" : ""}` : "+0", ok);
    if (opp.kind === "live") opp.link.send("ans", { i, pts: mine[i], ok });
    if (opp.kind === "ghost" && opp.detail) theirs[i] = Math.max(0, Math.min(200, Number(opp.detail[i]) || 0));
    afterMine();
  };
  const mark = (j: number | null, ok: boolean) => {
    const q = o.questions[i];
    stage.querySelectorAll<HTMLButtonElement>(".dlc").forEach((b, x) => {
      b.disabled = true;
      if (q.choices[x] === q.a) b.classList.add("right");
      else if (x === j) b.classList.add("wrong");
    });
    stage.querySelector(".dlq")?.classList.add(ok ? "good" : "bad");
  };
  const afterMine = () => {
    if (opp.kind !== "ghost" || opp.detail) {
      const t = theirs[i];
      if (t !== null) status(t > 0 ? `got it · +${t}` : "missed it");
      else if (left) status("left the duel");
      else status(opp.kind === "ghost" ? "" : "still thinking…");
    }
    pips(); maybeNext(false);
  };
  const timeUp = (k: number) => {
    if (i !== k || phase !== "ask") return;
    if (mine[i] === null) { mine[i] = 0; o.onAnswer?.(i, false); mark(null, false); float(stage.querySelector(".dlq") as HTMLElement, "Time's up", false); if (opp.kind === "live") opp.link.send("ans", { i, pts: 0, ok: false }); if (opp.kind === "ghost" && opp.detail) theirs[i] = Math.max(0, Math.min(200, Number(opp.detail[i]) || 0)); afterMine(); }
    maybeNext(true);
  };
  /** The other player answered question k. */
  const heard = (k: number, pts: number) => {
    if (k < 0 || k >= n || theirs[k] !== null) return;
    theirs[k] = Math.max(0, Math.min(200, Math.round(pts) || 0));
    if (k === i && phase === "ask") { if (mine[i] === null) status("answered"); else afterMine(); }
    pips();
  };
  const maybeNext = (timedOut: boolean) => {
    if (phase !== "ask" || mine[i] === null) return;
    const waitOn = (opp.kind === "live" && !left) || opp.kind === "bot";
    if (waitOn && theirs[i] === null && !timedOut) return; // they still have time
    phase = "reveal";
    const k = i;
    later(() => (k + 1 < n ? ask(k + 1) : finish()), waitOn && theirs[k] === null && opp.kind === "live" ? 2200 : 1400);
  };
  const finish = () => {
    phase = "end";
    bar.style.transition = "none"; bar.style.width = "0%";
    const done = () => {
      if (stopped) return;
      stopped = true; timers.forEach(clearTimeout); removeEventListener("keydown", key);
      const t = opp.kind === "ghost" && !opp.detail ? null : sum(theirs);
      o.onEnd({ score: sum(mine), right: mine.filter(x => (x || 0) > 0).length, detail: mine.map(x => x || 0), theirs: [...theirs], theirScore: t, left });
    };
    // live: give their last answer a moment to arrive
    if (opp.kind === "live" && !left && theirs[n - 1] === null) { stage.innerHTML = `<div class="dlcount small">Waiting for ${esc(o.them)}…</div>`; later(done, 3500); waitLast = done; }
    else done();
  };
  let waitLast: (() => void) | null = null;
  const key = (e: KeyboardEvent) => {
    const x = Number(e.key);
    if (phase === "ask" && x >= 1 && x <= (o.questions[i]?.choices.length || 0) && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); pick(x - 1); }
  };
  addEventListener("keydown", key);
  countdown(3);
  pips();
  return {
    /** A message from the other player in a live duel. */
    hear(event: string, p: Record<string, unknown>) {
      if (event === "ans") { heard(Number(p.i), Number(p.pts)); if (phase === "ask") maybeNext(false); if (phase === "end" && theirs[n - 1] !== null && waitLast) { const f = waitLast; waitLast = null; f(); } }
      if (event === "bye") { left = true; if (phase === "ask") { status("left the duel"); maybeNext(false); } if (phase === "end" && waitLast) { const f = waitLast; waitLast = null; f(); } }
    },
    stop() {
      if (!stopped && opp.kind === "live" && phase !== "end") opp.link.send("bye");
      stopped = true; timers.forEach(clearTimeout); removeEventListener("keydown", key);
    },
    /** Leaving part way: the score so far (unanswered questions count as 0), or null before the first question. */
    partial(): DuelEnd | null {
      if (i < 0 || phase === "end") return null;
      // against an earlier run, their whole run counts; live, what they had when you left
      const all = opp.kind === "ghost" && opp.detail ? opp.detail.map(x => Math.max(0, Math.min(200, Number(x) || 0))) : [...theirs];
      return { score: sum(mine), right: mine.filter(x => (x || 0) > 0).length, detail: mine.map(x => x || 0), theirs: all, theirScore: opp.kind === "ghost" && !opp.detail ? null : sum(all), left };
    }
  };
}

/** Before a live duel: waiting for the other player to arrive on the channel. The one who sent the challenge starts it. */
export function lobby(root: HTMLElement, o: { me: string; them: string; host: boolean; link: Link | null; onStart: () => void; onSolo: () => void; onCancel: () => void }) {
  let done = false, joined = false;
  const timers: number[] = [];
  root.innerHTML = `<div class="dllobby">
    <div class="dlpair"><span class="dlav big meav">${initial(o.me)}</span><span class="dlspark" aria-hidden="true">${ic("versus")}</span><span class="dlav big them waiting">${initial(o.them)}</span></div>
    <h3 data-msg>${o.host ? `Waiting for ${esc(o.them)} to join…` : `Joining ${esc(o.them)}'s duel…`}</h3>
    <p class="dlnote">${o.host ? `${esc(o.them)} got a notice to join. The duel starts the moment they do.` : `Hang on while you connect.`}</p>
    <div class="row"><button class="btn" data-solo>${o.host ? "Play now; they can play later" : "Play it on your own"}</button><button class="linkbtn" data-cancel>Cancel</button></div></div>`;
  root.querySelector<HTMLButtonElement>("[data-solo]")!.onclick = () => { if (!done) { done = true; stop(); o.onSolo(); } };
  root.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => { if (!done) { done = true; stop(); o.onCancel(); } };
  const start = () => {
    if (done) return;
    done = true;
    root.querySelector("[data-msg]")!.textContent = `${o.them} is here!`;
    root.querySelector(".dlav.them")?.classList.remove("waiting");
    root.querySelector(".dlav.them")?.classList.add("arrived");
    timers.push(window.setTimeout(() => { stop(); o.onStart(); }, 900));
  };
  const stop = () => timers.forEach(clearTimeout);
  if (!o.link) timers.push(window.setTimeout(start, 1500 + Math.random() * 1200)); // practice: the classmate "arrives"
  else timers.push(window.setInterval(() => { if (joined && !done) o.link!.send("hi", { host: o.host }); }, 1500));
  return {
    hear(event: string, p: Record<string, unknown>) {
      if (event === "joined") { joined = true; o.link?.send("hi", { host: o.host }); }
      if (event === "hi" && !!p.host !== o.host) { if (o.host) { o.link?.send("go"); start(); } else o.link?.send("hi", { host: false }); }
      if (event === "go" && !o.host) start();
    },
    stop() { done = true; stop(); }
  };
}

function bump(el: HTMLElement, v: number) {
  if (el.textContent === String(v)) return;
  el.textContent = String(v);
  if (reducedMotion()) return;
  el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
}
function float(from: HTMLElement | null, text: string, good: boolean) {
  if (!from) return;
  const s = document.createElement("span");
  s.className = "dlfloat " + (good ? "good" : "bad"); s.textContent = text;
  from.appendChild(s);
  setTimeout(() => s.remove(), 1100);
}
