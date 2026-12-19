import type { GameQ } from "../deck";
import { hashOf, seeded, shuffleWith, type GameId } from "./core";

/* The daily challenge: one short round a day, the same game, version and seed all day, played with your own deck
   (dealt in the same order every time you play it that day). Games take turns, a different one each day. */

export interface DailyPlan { day: string; game: GameId; mode?: string; seed: number }
/** The games in the daily rotation and the short version each plays (all 60 to 90 seconds). */
export const DAILY: { game: GameId; mode?: string; secs: number }[] = [
  { game: "fleet", mode: "quick", secs: 60 },
  { game: "siege", mode: "quick", secs: 90 },
  { game: "rush", mode: "blitz", secs: 60 },
  { game: "summit", secs: 75 },
  { game: "pairup", secs: 60 }
];

/** Days since 1 Jan 2025, from a YYYY-MM-DD day (local). */
const dayNumber = (day: string) => { const [y, m, d] = day.split("-").map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(2025, 0, 1)) / 864e5); };

export function dailyPlan(day: string): DailyPlan & { secs: number } {
  const n = dayNumber(day), pick = DAILY[((n % DAILY.length) + DAILY.length) % DAILY.length];
  return { day, game: pick.game, mode: pick.mode, secs: pick.secs, seed: hashOf("liveboard-daily-" + day) };
}

/** The day's deck: your questions (pass all of them) in the day's order, each with its options in the day's order. */
export function dailyDeck(deck: GameQ[], seed: number, max = 40): GameQ[] {
  const rnd = seeded(seed ^ 0x5bd1e995);
  const byText = [...deck].sort((a, b) => (a.q < b.q ? -1 : a.q > b.q ? 1 : 0)); // the same start, however the deck came
  return shuffleWith(byText, rnd).slice(0, max).map(q => ({ ...q, choices: shuffleWith([...q.choices].sort(), rnd) }));
}
