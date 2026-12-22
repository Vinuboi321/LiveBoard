import { putMeta, state, streak } from "../store";
import { dayKey } from "../util";
import { isPro } from "./plan";

/* Restoring a streak (Pro). Miss a day or two and the streak drops to nothing; with Pro you can fill the gap in and keep
   it going, up to twice a month. A restored day is kept apart from the days you studied (restoredDays): it counts for the
   streak only, so a parent's dashboard and the week dots still show the days you really did recall. */
export const RESTORES_A_MONTH = 2;
const DAY = 864e5;
const month = (t = Date.now()) => dayKey(t).slice(0, 7);

/** A streak that broke lately and can still be mended: the missed days (one or two, just behind today's run) and how
    long the run before them was. Null when the streak is fine, the gap is too long, or there was hardly a run to save. */
export function brokenStreak(now = Date.now()): { missed: string[]; was: number } | null {
  const on = new Set([...state.meta.studyDays, ...(state.meta.restoredDays || [])]);
  let t = now;
  if (on.has(dayKey(t))) while (on.has(dayKey(t))) t -= DAY; // studied today: look behind today's run
  else t -= DAY; // today is still open: it can't be missed yet
  const missed: string[] = [];
  while (!on.has(dayKey(t)) && missed.length <= 2) { missed.push(dayKey(t)); t -= DAY; }
  if (!missed.length || missed.length > 2) return null;
  let was = 0;
  while (on.has(dayKey(t))) { was++; t -= DAY; }
  return was >= 2 ? { missed: missed.reverse(), was } : null;
}

/** Restores left this month: two missed days a month can be filled in. */
export const restoresLeft = (now = Date.now()) => Math.max(0, RESTORES_A_MONTH - (state.meta.restoredDays || []).filter(d => d.startsWith(month(now))).length);

/** When this month's restores come back: the first of next month. */
export function restoresBack(now = Date.now()) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1);
}

/** Fills the missed days in. Pro only, and only while there are restores left for all of them. Returns the new streak. */
export async function restoreStreak(): Promise<number> {
  const b = brokenStreak();
  if (!isPro()) throw new Error("Restoring a streak is part of Pro.");
  if (!b) throw new Error("There's no broken streak to restore.");
  if (b.missed.length > restoresLeft()) throw new Error("You've used this month's restores.");
  await putMeta({ restoredDays: [...new Set([...(state.meta.restoredDays || []), ...b.missed])].sort().slice(-400) });
  return streak();
}
