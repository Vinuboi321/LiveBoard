import { dealer, type GameQ } from "../deck";
import { reducedMotion } from "../../util";
import { clock, panel, type End, type GameOpts, type Play, type Versus } from "./core";
import { climber } from "../art/summit";

/* Summit: climb a mountain of your notes. Each right answer builds the next step up; a wrong one crumbles the step
   you're on, but never below your last checkpoint (one every 10 steps). 75 seconds; how high you get is the score.
   Thin air (an unlock): checkpoints only every 20 steps and a wrong answer crumbles two, but each step is worth more.
   Against a classmate: their climber is beside yours, and three right in a row drops a rock that knocks a step off
   theirs (never below their checkpoint).

   Markup (the look is in games.css):
     .su[data-mode=full|thin] > .suhud > .suclock#suClock (.ot: the last 10 s) ; .suheight > b#suHeight ; .sucheck#suCheck
         > .sunews#suNews[data-k=good|bad|info] (.on: just shown)
         > .sumtn#suMtn[style=--h: your height, --top: the highest step shown][aria-label]
             > .sustep[data-n][style=--n: 0 at the bottom of what's shown] (.cp: a checkpoint) (.built: just built)
                 (.crumbled: just fell) (.next: the step a right answer builds) (.ahead: built by the classmate above you)
             > .suclimber.me[style=--at] ; .suclimber.them[style=--at] (against a classmate) > art/summit.ts climber()
         > #suQ (the question panel) */

export const SUMMIT = { secs: 75, every: 10, thinEvery: 20, step: 100, thinStep: 150 };
const SHOW = 12; // steps on screen at once

export function summit(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const thin = !vs && o.mode === "thin";
  const every = thin ? SUMMIT.thinEvery : SUMMIT.every, worth = thin ? SUMMIT.thinStep : SUMMIT.step, drop = thin ? 2 : 1;
  let h = 0, top = 0, over = false, t0 = 0, news = 0;
  const timers: number[] = [];
  const cp = () => Math.floor(h / every) * every;
  root.innerHTML = `<div class="su" data-mode="${thin ? "thin" : "full"}">
    <div class="suhud"><span class="suclock" id="suClock">${clock(SUMMIT.secs)}</span><span class="suheight"><b id="suHeight">0</b> steps</span><span class="sucheck" id="suCheck">Checkpoint at ${every}</span></div>
    <div class="sunews" id="suNews" aria-live="polite"></div>
    <div class="sumtn" id="suMtn" role="img"></div>
    <div id="suQ"></div></div>`;
  const mtn = root.querySelector<HTMLElement>("#suMtn")!;
  const say = (t: string, k: "good" | "bad" | "info") => {
    const n = root.querySelector<HTMLElement>("#suNews")!; n.textContent = t; n.dataset.k = k;
    n.classList.remove("on"); if (!reducedMotion()) void n.offsetWidth; n.classList.add("on");
    clearTimeout(news); news = window.setTimeout(() => n.classList.remove("on"), 1800); timers.push(news);
  };
  /** Draws the mountain: the last SHOW steps up to the highest you've reached, your climber, and theirs. */
  const paint = (built = false, crumbled = 0) => {
    top = Math.max(top, h);
    const theirs = vs?.theirScore ? Math.floor(vs.theirScore() / SUMMIT.step) : null;
    const hi = Math.max(h, theirs ?? 0) + 1, lo = Math.max(1, hi - SHOW + 1);
    let steps = "";
    for (let n = lo; n <= hi; n++) {
      const fell = n > h && n <= h + crumbled, ahead = !fell && n > h && theirs !== null && n <= theirs;
      const cls = ["sustep", n % every === 0 ? "cp" : "", built && n === h ? "built" : "", fell ? "crumbled" : "", ahead ? "ahead" : "", n === h + 1 && !fell ? "next" : ""].filter(Boolean).join(" ");
      if (n <= h + 1 || fell || ahead) steps += `<i class="${cls}" data-n="${n}" style="--n:${n - lo}"></i>`;
    }
    mtn.innerHTML = steps + `<span class="suclimber me" style="--at:${Math.max(0, h - lo + 1)}" aria-hidden="true">${climber()}</span>` + (theirs !== null ? `<span class="suclimber them" style="--at:${Math.max(0, theirs - lo + 1)}" aria-hidden="true">${climber()}</span>` : "");
    mtn.style.setProperty("--h", String(h)); mtn.style.setProperty("--top", String(hi - lo + 1));
    mtn.setAttribute("aria-label", `You're ${h} step${h === 1 ? "" : "s"} up${theirs !== null && vs ? `; ${vs.them} is ${theirs} up` : ""}. Your last checkpoint is ${cp()}.`);
    root.querySelector("#suHeight")!.textContent = String(h);
    const nx = cp() + every;
    root.querySelector("#suCheck")!.textContent = cp() ? `Safe at ${cp()} · next ${nx}` : `Checkpoint at ${nx}`;
  };
  const score = () => h * worth;
  const fall = (n: number) => { const was = h; h = Math.max(cp(), h - n); return was - h; };
  const q = panel(dealer(deck, !!vs || o.seed != null), (good, streak) => {
    if (over) return;
    if (good) {
      h++;
      if (h % every === 0) say(`Checkpoint! ${h} steps, and you can't fall below it.`, "good");
      else if (streak % 3 === 0 && vs) say(`Three in a row: a rock rolls down at ${vs.them}.`, "good");
      paint(true);
      if (streak % 3 === 0) vs?.strike();
    } else {
      const lost = fall(drop);
      say(lost ? `Wrong answer: ${lost === 1 ? "a step" : `${lost} steps`} crumbled.` : "Wrong answer, but your checkpoint held.", "bad");
      paint(false, lost);
    }
    const [r, a] = q.tally(); vs?.tick({ score: score(), right: r, asked: a });
  });
  root.querySelector("#suQ")!.appendChild(q.el);
  const finish = () => {
    if (over) return;
    over = true; q.hold(true);
    const [right, asked] = q.tally();
    timers.push(window.setTimeout(() => end({ score: score(), won: null, right, asked, streak: q.best(), line: h ? `You climbed ${h} step${h === 1 ? "" : "s"}${cp() ? `, safe past checkpoint ${cp()}` : ""}.` : "Every right answer is a step. Have another go." }), 900));
  };
  t0 = performance.now();
  timers.push(window.setInterval(() => {
    if (over) return;
    const left = SUMMIT.secs - (performance.now() - t0) / 1000;
    const c = root.querySelector<HTMLElement>("#suClock")!; c.textContent = clock(left); c.classList.toggle("ot", left <= 10);
    if (vs?.theirScore) paint();
    if (left <= 0) finish();
  }, 250));
  const onKey = (e: KeyboardEvent) => { if (q.key(e)) e.preventDefault(); };
  addEventListener("keydown", onKey);
  q.ask(); paint();
  return {
    stop: () => { over = true; removeEventListener("keydown", onKey); timers.forEach(t => { clearTimeout(t); clearInterval(t); }); q.destroy(); },
    hit: () => {
      if (over) return;
      const lost = fall(1);
      say(lost ? `${vs?.them || "Your rival"}'s rock knocked a step off your climb.` : `${vs?.them || "Your rival"}'s rock bounced off your checkpoint.`, "bad");
      paint(false, lost);
      const [r, a] = q.tally(); vs?.tick({ score: score(), right: r, asked: a });
    }
  };
}
