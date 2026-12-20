/* The rules of the games' newer layers, apart from the screen: plain functions over plain state, with no page, clock
   or randomness of their own. The same answers at the same moments always give the same game, so a daily challenge
   replays the same, two classmates on the same questions play by the same rules, and tests/games.cjs checks the rules
   directly. The game modules (summit.ts, pairup.ts, ../games.ts) call these and draw what they say. */

/* ======================================================================================================
   Summit: a climb to a peak, a camp every 10 steps, two routes, a rope, and a storm front.
   ====================================================================================================== */
export const SUMMIT = { secs: 75, every: 10, thinEvery: 20, step: 100, thinStep: 150, peak: 30, thinPeak: 40, peakBonus: 500, perSec: 20 };
export type Route = "ridge" | "ice";
/** How far a right answer climbs and a wrong one drops on each route (Thin air drops one more). The ice wall is the
    gamble: twice as fast when you know it, twice as far down when you don't. */
export const ROUTES: Record<Route, { up: number; down: number }> = { ridge: { up: 1, down: 1 }, ice: { up: 2, down: 2 } };
/** The storm front (solo rounds): it rises from below after `delay` seconds, a step every `slow` seconds (every
    `fast` from `fastAt`), never trails more than `gap` steps behind you, and waits just under a camp you're standing on.
    If it reaches you it pushes you a step down (or takes your rope instead) and drops back `back` steps. A climber who
    keeps answering right outruns it; one who stalls gets pushed back. With a rope already clipped on, three more right in a
    row clear the sky instead: the front drops as far back as it goes and holds still for `calm` seconds. */
export const STORM = { delay: 6, slow: 6, fast: 4.5, fastAt: 45, gap: 4, back: 2, calm: 8 };

export interface Climb {
  h: number; top: number; every: number; peak: number; thin: boolean;
  /** The route for this pitch; `open`: it can still be changed (you're at a camp and haven't answered since). */
  route: Route; open: boolean;
  /** A rope from three right in a row: the next fall is caught. */
  rope: boolean;
  /** Where the storm front is, in steps (null: no storm, as against a classmate). */
  storm: number | null;
  /** Seconds of clear sky left (the storm holds still). */
  calm: number;
  summited: boolean;
}
export type Why = "wrong" | "storm" | "rock";
export type ClimbEvent =
  | { k: "up"; n: number } | { k: "camp"; at: number } | { k: "peak" }
  | { k: "down"; n: number; why: Why } | { k: "held"; why: Why } | { k: "caught"; why: Why }
  | { k: "rope" } | { k: "clear" };

export const newClimb = (thin = false, storm = true): Climb => ({
  h: 0, top: 0, every: thin ? SUMMIT.thinEvery : SUMMIT.every, peak: thin ? SUMMIT.thinPeak : SUMMIT.peak, thin,
  route: "ridge", open: true, rope: false, storm: storm ? -STORM.gap : null, calm: 0, summited: false
});
/** The last camp at or below you: you can't fall below it. */
export const campOf = (c: Climb) => Math.floor(c.h / c.every) * c.every;
/** Picks the route for the next pitch; only at a camp, before answering. */
export function pickRoute(c: Climb, r: Route) { if (!c.open || c.summited) return false; c.route = r; return true; }
function fall(c: Climb, n: number, why: Why): ClimbEvent {
  if (c.h <= campOf(c)) return { k: "held", why };
  if (c.rope) { c.rope = false; return { k: "caught", why }; }
  const was = c.h;
  c.h = Math.max(campOf(c), c.h - n);
  if (c.h === campOf(c)) c.open = true; // back at a camp: you can pick the route again
  return { k: "down", n: was - c.h, why };
}
/** One answer. `streak`: right answers in a row, counting this one. */
export function climbAnswer(c: Climb, good: boolean, streak: number): ClimbEvent[] {
  if (c.summited) return [];
  const r = ROUTES[c.route], ev: ClimbEvent[] = [], from = campOf(c);
  c.open = false;
  if (!good) {
    ev.push(fall(c, r.down + (c.thin ? 1 : 0), "wrong"));
    if (c.h === campOf(c)) c.open = true;
    return ev;
  }
  const was = c.h;
  c.h = Math.min(c.peak, c.h + r.up); c.top = Math.max(c.top, c.h);
  ev.push({ k: "up", n: c.h - was });
  if (c.h >= c.peak) { c.summited = true; ev.push({ k: "peak" }); return ev; }
  if (campOf(c) > from) { c.open = true; ev.push({ k: "camp", at: campOf(c) }); }
  if (streak > 0 && streak % 3 === 0) {
    if (!c.rope) { c.rope = true; ev.push({ k: "rope" }); }
    else if (c.storm !== null) { c.storm = Math.min(c.storm, c.h - STORM.gap); c.calm = STORM.calm; ev.push({ k: "clear" }); }
  }
  return ev;
}
/** The storm front moves on by `dt` seconds; `t`: seconds since the start. */
export function climbWeather(c: Climb, t: number, dt: number): ClimbEvent[] {
  if (c.storm === null || c.summited || t < STORM.delay) return [];
  if (c.calm > 0) { c.calm = Math.max(0, c.calm - dt); return []; }
  c.storm = Math.max(c.storm + dt / (t >= STORM.fastAt ? STORM.fast : STORM.slow), c.h - STORM.gap);
  if (c.h === campOf(c)) { c.storm = Math.min(c.storm, c.h - 0.5); return []; } // sheltered at a camp
  if (c.storm < c.h) return [];
  const e = fall(c, 1, "storm");
  c.storm = c.h - STORM.back;
  return [e];
}
/** A classmate's rock: a step off your climb (never below your camp; a rope catches it). */
export const climbRock = (c: Climb) => fall(c, 1, "rock");
/** How far below you the storm is, in steps (Infinity with no storm). */
export const stormGap = (c: Climb) => (c.storm === null ? Infinity : c.h - c.storm);
/** The score: the height, plus (solo) a bonus for reaching the peak with time to spare. */
export const climbScore = (c: Climb, worth: number, secsLeft: number, solo: boolean) =>
  c.h * worth + (c.summited && solo ? SUMMIT.peakBonus + Math.max(0, Math.floor(secsLeft)) * SUMMIT.perSec : 0);
/** Your best climb's height at second `t` (a ghost: one height a second). */
export const ghostAt = (series: number[], t: number) => (series.length ? series[Math.max(0, Math.min(series.length - 1, Math.floor(t)))] : 0);

/* ======================================================================================================
   Tower Siege: the Deadline, a boss that marches on your tower when the last stretch starts.
   ====================================================================================================== */
/** `hp`: its health; `hit`: what each right answer does to it while it lives; `ink` and `bonus`: what knocking it down
    gives you. It walks so that, left alone, it reaches your tower with a few seconds to spare. */
export const BOSS = { hp: 1500, hit: 260, ink: 4, bonus: 300, dmg: 120, rate: 1.6 };
export const bossSpeed = (distance: number, lastStretch: number) => distance / (lastStretch * 0.8);

/* ======================================================================================================
   Fleet Hunt: a torpedo on five in a row.
   ====================================================================================================== */
export const TORPEDO = { every: 5 };
/** The squares a torpedo fired at `i` crosses: from `i` along its row to the right, past squares already shot, until
    it meets a ship (that square is the last) or the edge. `ship[k]`: a ship index or -1; `shot[k]`: 0 not shot yet. */
export function torpedoPath(ship: number[], shot: number[], i: number, n: number) {
  const out: number[] = [], row = Math.floor(i / n);
  for (let k = i; k < (row + 1) * n; k++) {
    if (shot[k]) continue;
    out.push(k);
    if (ship[k] >= 0) break;
  }
  return out;
}

/* ======================================================================================================
   Marker Rush: a freeze earned by five in a row, and a heart back on ten.
   ====================================================================================================== */
export const RUSH_POWER = { freezeAt: 5, freezeMax: 2, freezeSecs: 4, heartAt: 10 };
/** What a right answer at `run` in a row earns. */
export const rushReward = (run: number, hearts: boolean, haveHearts: number) => ({
  freeze: run > 0 && run % RUSH_POWER.freezeAt === 0,
  heart: hearts && haveHearts < 3 && run > 0 && run % RUSH_POWER.heartAt === 0
});

/* ======================================================================================================
   Pair Up: a match chain (solo) and the lightning round (the last 15 seconds, every match double).
   ====================================================================================================== */
export const PAIR_CHAIN = { step: 0.5, max: 3, lightning: 15 };
/** The chain multiplier at `run` matches in a row: ×1, ×1.5, ×2, ×2.5, then ×3. */
export const chainOf = (run: number) => Math.min(PAIR_CHAIN.max, 1 + Math.max(0, run - 1) * PAIR_CHAIN.step);
/** Points for a match. Against a classmate there's no chain (every pair counts the same), but the lightning round is
    the same for both. */
export const pairPoints = (base: number, run: number, lightning: boolean, solo: boolean) => Math.round(base * (solo ? chainOf(run) : 1) * (lightning ? 2 : 1));
