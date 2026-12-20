import { dealer, type GameQ } from "../deck";
import { reducedMotion } from "../../util";
import { clock, panel, type End, type GameOpts, type Play, type Versus } from "./core";
import { campOf, climbAnswer, climbRock, climbScore, climbWeather, ghostAt, newClimb, pickRoute, ROUTES, STORM, stormGap, SUMMIT, type ClimbEvent, type Route } from "./rules";
import { climber } from "../art/summit";

export { SUMMIT } from "./rules";

/* Summit: climb a mountain of your notes to its peak (30 steps; 40 in Thin air). Each right answer climbs; a wrong one
   drops you, but never below your last camp (one every 10 steps). The rules are in rules.ts; this is the screen.
   - Routes: at every camp (and at the start) you pick the next pitch: the ridge (a step up for a right answer, a step
     down for a wrong one) or the ice wall (two up, two down). Once you answer, the route holds until the next camp.
   - Rope: three right in a row clips on a rope that catches your next fall. With a rope already on, three more clear
     the sky.
   - Storm (solo): a front rises from below and pushes you a step down if it reaches you. Keep answering to stay ahead;
     a camp shelters you.
   - Peak: reach it and the climb ends there, with a bonus for the seconds left.
   - Ghost (solo): your best climb in this version, second by second, climbs beside you.
   75 seconds; the score is your height (100 a step, 150 in Thin air), plus the peak bonus.
   Keyboard: 1-4 answer; ← the ridge, → the ice wall (while you're at a camp).
   Against a classmate: their climber is beside yours, there's no storm or ghost and no peak bonus (the score is 100 a
   step for both), and three right in a row drops a rock that knocks a step off theirs (their rope catches it).

   Markup (the look is in games.css; plain rules for the newer parts in ../games-mech.css):
     .su[data-mode=full|thin][data-route=ridge|ice][data-phase=climb|summit|over][data-storm=none|far|near|calm|shelter]
        [data-rope=on|off][data-event=up|camp|peak|down|held|caught|rope|clear|storm|rock] (.ev: replayed on each event,
        not with reduced motion)
       > .suhud > .suclock#suClock (.ot: the last 10 s) ; .suheight > b#suHeight ; .sucheck#suCheck
       > .sutools > .suroutes#suRoutes[role=group][data-open=true|false]
                      > button.suroute[data-r=ridge|ice][aria-pressed] (:disabled: locked until the next camp) > b ; small ; kbd
                  ; .surope#suRope[data-on=true|false] ; .susky#suSky[data-k=far|near|calm|shelter] (solo: where the storm is)
       > .sunews#suNews[data-k=good|bad|info] (.on: just shown)
       > .sumtn#suMtn[style=--h: your height, --top: the highest step shown][aria-label]
           > .sustep[data-n][style=--n: 0 at the bottom of what's shown] (.cp: a camp) (.peak: the summit) (.built: just
               built, with --k: 0 or 1 for the order) (.crumbled: just fell) (.next: the step a right answer builds)
               (.ahead: built by the classmate above you)
           > .sustorm#suStorm[style=--s: the front's height in shown steps, may be below 0][data-near=true|false] (solo)
           > .suflag (on the peak step, once you're there)
           > .suclimber.me[style=--at][data-move=up|down|still] ; .suclimber.them[style=--at] (against a classmate)
             ; .suclimber.ghost[style=--at] (solo, once you've a best climb) > art/summit.ts climber()
       > #suQ (the question panel) */

const SHOW = 12; // steps on screen at once
const GHOST = "lb-summit-ghost";
interface Ghost { score: number; series: number[] }
const ghosts = (): Record<string, Ghost> => { try { return JSON.parse(localStorage.getItem(GHOST) || "{}") || {}; } catch { return {}; } };

export function summit(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const thin = !vs && o.mode === "thin", mode = thin ? "thin" : "full";
  const worth = thin ? SUMMIT.thinStep : SUMMIT.step;
  const c = newClimb(thin, !vs);
  const ghost = vs ? null : ghosts()[mode] || null, series: number[] = [];
  const still = reducedMotion();
  let over = false, t = 0, news = 0, move: "up" | "down" | "still" = "still", drawn = "";
  const timers: number[] = [];
  root.innerHTML = `<div class="su" data-mode="${mode}" data-route="ridge" data-phase="climb" data-storm="${vs ? "none" : "far"}" data-rope="off">
    <div class="suhud"><span class="suclock" id="suClock">${clock(SUMMIT.secs)}</span><span class="suheight"><b id="suHeight">0</b> steps</span><span class="sucheck" id="suCheck"></span></div>
    <div class="sutools"><div class="suroutes" id="suRoutes" role="group" aria-label="Route for this pitch">
      ${(["ridge", "ice"] as Route[]).map(r => `<button class="suroute" data-r="${r}" aria-pressed="${r === "ridge"}"><b>${r === "ridge" ? "Ridge" : "Ice wall"}</b><small>${ROUTES[r].up} up · ${ROUTES[r].down + (thin ? 1 : 0)} down</small><kbd>${r === "ridge" ? "←" : "→"}</kbd></button>`).join("")}
    </div><span class="surope" id="suRope" data-on="false">🪢 Rope</span>${vs ? "" : `<span class="susky" id="suSky" data-k="far"></span>`}</div>
    <div class="sunews" id="suNews" aria-live="polite"></div>
    <div class="sumtn" id="suMtn" role="img"></div>
    <div id="suQ"></div></div>`;
  const su = root.querySelector<HTMLElement>(".su")!, mtn = root.querySelector<HTMLElement>("#suMtn")!;
  const say = (text: string, k: "good" | "bad" | "info") => {
    const n = root.querySelector<HTMLElement>("#suNews")!; n.textContent = text; n.dataset.k = k;
    n.classList.remove("on"); if (!still) void n.offsetWidth; n.classList.add("on");
    clearTimeout(news); news = window.setTimeout(() => n.classList.remove("on"), 1800); timers.push(news);
  };
  const event = (k: string) => { su.dataset.event = k; su.classList.remove("ev"); if (!still) { void su.offsetWidth; su.classList.add("ev"); } };
  const stormKind = () => (c.storm === null ? "none" : c.calm > 0 ? "calm" : c.h === campOf(c) ? "shelter" : stormGap(c) <= 1.5 ? "near" : "far");

  /** Draws the mountain: the last SHOW steps up to the highest anyone's reached, the climbers, the storm, the peak. */
  const paint = (built = 0, crumbled = 0) => {
    const theirs = vs?.theirScore ? Math.floor(vs.theirScore() / SUMMIT.step) : null;
    const shade = ghost ? ghostAt(ghost.series, t) : null;
    // the view ends a step above the highest climber (at the peak, a step of sky), so no one is drawn off the top
    const reach = Math.max(c.h, theirs ?? 0, shade ?? 0) + 1, hi = Math.min(c.peak, reach), lo = Math.max(1, reach - SHOW + 1);
    let steps = "";
    for (let n = lo; n <= hi; n++) {
      const fell = n > c.h && n <= c.h + crumbled, ahead = !fell && n > c.h && theirs !== null && n <= theirs;
      const made = n <= c.h && n > c.h - built;
      const cls = ["sustep", n % c.every === 0 ? "cp" : "", n === c.peak ? "peak" : "", made ? "built" : "", fell ? "crumbled" : "", ahead ? "ahead" : "", n === c.h + 1 && !fell ? "next" : ""].filter(Boolean).join(" ");
      if (n <= c.h + 1 || fell || ahead || n === c.peak) steps += `<i class="${cls}" data-n="${n}" style="--n:${n - lo}${made ? `;--k:${built - 1 - (c.h - n)}` : ""}"></i>`;
    }
    const at = (x: number) => Math.max(0, x - lo + 1);
    const stormAt = c.storm === null ? "" : Math.max(-1, c.storm - lo + 1).toFixed(2), near = String(stormKind() === "near");
    // the clock's tick only moves the storm; the rest is redrawn only when something on the mountain changed, so a
    // step's or a climber's animation isn't cut short
    const key = [lo, hi, c.h, theirs, shade === null, c.summited, move].join("|"), el = mtn.querySelector<HTMLElement>("#suStorm");
    if (!built && !crumbled && key === drawn && !!el === !!stormAt) {
      if (el) { el.style.setProperty("--s", stormAt); el.dataset.near = near; }
      if (shade !== null) mtn.querySelector<HTMLElement>(".suclimber.ghost")?.style.setProperty("--at", String(at(shade)));
    } else {
      drawn = key;
      mtn.innerHTML = steps + (stormAt ? `<span class="sustorm" id="suStorm" data-near="${near}" style="--s:${stormAt}" aria-hidden="true"></span>` : "")
        + (c.summited && hi === c.peak ? `<span class="suflag" style="--at:${at(c.peak)}" aria-hidden="true"></span>` : "")
        + (shade !== null ? `<span class="suclimber ghost" style="--at:${at(shade)}" aria-hidden="true">${climber()}</span>` : "")
        + `<span class="suclimber me" data-move="${move}" style="--at:${at(c.h)}" aria-hidden="true">${climber()}</span>`
        + (theirs !== null ? `<span class="suclimber them" style="--at:${at(theirs)}" aria-hidden="true">${climber()}</span>` : "");
    }
    mtn.style.setProperty("--h", String(c.h)); mtn.style.setProperty("--top", String(hi - lo + 1));
    const gap = stormGap(c);
    mtn.setAttribute("aria-label", `You're ${c.h} step${c.h === 1 ? "" : "s"} up of ${c.peak}${theirs !== null && vs ? `; ${vs.them} is ${theirs} up` : ""}. Your last camp is ${campOf(c)}.${shade !== null ? ` Your best climb was ${shade} up by now.` : ""}${c.storm !== null && c.calm <= 0 ? ` The storm is ${Math.max(0, Math.round(gap))} step${Math.round(gap) === 1 ? "" : "s"} below you.` : ""}`);
    hud();
  };
  const hud = () => {
    root.querySelector("#suHeight")!.textContent = String(c.h);
    const cp = campOf(c), nx = cp + c.every;
    root.querySelector("#suCheck")!.textContent = c.summited ? "At the summit" : nx >= c.peak ? (cp ? `Camp ${cp} · summit ${c.peak}` : `Summit at ${c.peak}`) : cp ? `Camp ${cp} · next ${nx}` : `Camp at ${nx}`;
    su.dataset.route = c.route; su.dataset.rope = c.rope ? "on" : "off"; su.dataset.storm = stormKind();
    const routes = root.querySelector<HTMLElement>("#suRoutes")!;
    routes.dataset.open = String(c.open && !over);
    routes.querySelectorAll<HTMLButtonElement>(".suroute").forEach(b => { const on = b.dataset.r === c.route; b.setAttribute("aria-pressed", String(on)); b.disabled = over || (!c.open && !on); });
    const rope = root.querySelector<HTMLElement>("#suRope")!; rope.dataset.on = String(c.rope); rope.hidden = !c.rope;
    const sky = root.querySelector<HTMLElement>("#suSky");
    if (sky) {
      const k = stormKind(), gap = Math.max(0, Math.round(stormGap(c)));
      sky.dataset.k = k;
      sky.textContent = k === "calm" ? "☀️ Clear skies" : t < STORM.delay ? "" : k === "shelter" ? "⛺ Sheltered at camp" : `🌩 Storm ${gap} step${gap === 1 ? "" : "s"} below`;
    }
  };

  /** Says what happened and redraws. */
  const tell = (ev: ClimbEvent[], streak = 0) => {
    let built = 0, crumbled = 0, last = "";
    for (const e of ev) {
      last = e.k;
      if (e.k === "up") built = e.n;
      if (e.k === "down") crumbled = e.n;
    }
    move = built ? "up" : crumbled ? "down" : "still";
    const has = (k: ClimbEvent["k"]) => ev.find(e => e.k === k);
    const down = has("down") as Extract<ClimbEvent, { k: "down" }> | undefined, caught = has("caught") as Extract<ClimbEvent, { k: "caught" }> | undefined, held = has("held") as Extract<ClimbEvent, { k: "held" }> | undefined;
    const them = vs?.them || "Your rival";
    if (has("peak")) say(`Summit! You reached the top${vs ? "" : ` with ${Math.max(0, Math.floor(SUMMIT.secs - t))} seconds to spare`}.`, "good");
    else if (has("camp")) say(`Camp ${campOf(c)}! You can't fall below it. Pick the next route.`, "good");
    else if (has("clear")) say(`${streak} in a row: the storm backs off and the sky clears for a moment.`, "good");
    else if (has("rope")) say(vs ? `Three in a row: a rope for your next fall, and a rock rolls down at ${vs.them}.` : "Three in a row: you clip on a rope. It'll catch your next fall.", "good");
    else if (caught) say(caught.why === "wrong" ? "Wrong answer, but your rope caught you." : caught.why === "storm" ? "The storm hit, but your rope held." : `${them}'s rock hit, but your rope held.`, "info");
    else if (down) say(down.why === "wrong" ? `Wrong answer: ${down.n === 1 ? "a step" : `${down.n} steps`} crumbled.` : down.why === "storm" ? "The storm caught you: a step down. Keep answering to stay ahead of it." : `${them}'s rock knocked a step off your climb.`, "bad");
    else if (held) say(held.why === "rock" ? `${them}'s rock bounced off your camp.` : "Wrong answer, but your camp held.", "bad");
    else if (built && streak % 3 === 0 && vs) say(`Three in a row: a rock rolls down at ${vs.them}.`, "good");
    if (last) event(has("peak") ? "peak" : has("camp") ? "camp" : last === "down" && down ? (down.why === "wrong" ? "down" : down.why) : last);
    paint(built, crumbled);
    if (c.summited) finish();
  };

  const q = panel(dealer(deck, !!vs || o.seed != null), (good, streak) => {
    if (over) return;
    tell(climbAnswer(c, good, streak), streak);
    if (good && streak % 3 === 0) vs?.strike();
    const [r, a] = q.tally(); vs?.tick({ score: score(), right: r, asked: a });
  });
  root.querySelector("#suQ")!.appendChild(q.el);
  const score = () => climbScore(c, vs ? SUMMIT.step : worth, SUMMIT.secs - t, !vs);
  const choose = (r: Route) => { if (!over && pickRoute(c, r)) { hud(); say(r === "ice" ? `Ice wall: ${ROUTES.ice.up} steps for a right answer, ${ROUTES.ice.down + (thin ? 1 : 0)} down for a wrong one.` : "The ridge: a step at a time.", "info"); } };
  root.querySelectorAll<HTMLButtonElement>(".suroute").forEach(b => b.onclick = () => choose(b.dataset.r as Route));

  const finish = () => {
    if (over) return;
    over = true; q.hold(true);
    su.dataset.phase = c.summited ? "summit" : "over";
    hud();
    const [right, asked] = q.tally(), s = score();
    if (!vs) {
      while (series.length <= Math.min(SUMMIT.secs, Math.floor(t))) series.push(c.h);
      const all = ghosts();
      if (s > (all[mode]?.score || 0) && right) { all[mode] = { score: s, series }; try { localStorage.setItem(GHOST, JSON.stringify(all)); } catch { /* fine */ } }
    }
    const beat = ghost && s > ghost.score ? " You beat your best climb." : "";
    timers.push(window.setTimeout(() => end({ score: s, won: null, right, asked, streak: q.best(),
      line: c.summited ? `You reached the summit, ${c.peak} steps up, with ${Math.max(0, Math.floor(SUMMIT.secs - t))} seconds to spare.${beat}`
        : c.h ? `You climbed ${c.h} step${c.h === 1 ? "" : "s"}${campOf(c) ? `, safe past camp ${campOf(c)}` : ""}.${beat}` : "Every right answer is a step. Have another go." }), c.summited ? 1600 : 900));
  };
  const t0 = performance.now();
  let lastTick = t0;
  timers.push(window.setInterval(() => {
    if (over) return;
    const now = performance.now(), dt = Math.min(1, (now - lastTick) / 1000); lastTick = now;
    t = (now - t0) / 1000;
    const left = SUMMIT.secs - t;
    const ck = root.querySelector<HTMLElement>("#suClock")!; ck.textContent = clock(left); ck.classList.toggle("ot", left <= 10);
    if (!vs) while (series.length <= Math.floor(t)) series.push(c.h);
    const ev = climbWeather(c, t, dt);
    if (ev.length) tell(ev);
    else if (vs?.theirScore || ghost || c.storm !== null) paint();
    if (left <= 0) finish();
  }, 250));
  const onKey = (e: KeyboardEvent) => {
    if (q.key(e)) { e.preventDefault(); return; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); choose(e.key === "ArrowLeft" ? "ridge" : "ice"); }
  };
  addEventListener("keydown", onKey);
  q.ask(); paint();
  say(vs ? "Pick a route, then answer to climb." : "Pick a route, then answer to climb. Stay ahead of the storm.", "info");
  return {
    stop: () => { over = true; removeEventListener("keydown", onKey); timers.forEach(x => { clearTimeout(x); clearInterval(x); }); q.destroy(); },
    hit: () => {
      if (over) return;
      tell([climbRock(c)]);
      const [r, a] = q.tally(); vs?.tick({ score: score(), right: r, asked: a });
    }
  };
}
