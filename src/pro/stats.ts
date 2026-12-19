import { course, courseColor } from "../store";
import type { GameId } from "./games";

/* How you're doing in the games, kept on this device: a level that grows with every right answer, each game's plays,
   wins, best score, best answer streak and recent scores, your record against classmates, how well you answer each
   topic (a course: the folder a question's note is in), and your run of days playing the daily challenge. Questions
   from the sample deck count towards your level but not towards any topic. A game's other versions (Quick siege,
   Blitz, the daily round) keep their own numbers under "<game>:<mode>". */

export type GameKey = GameId | "quiz" | `${GameId}:${string}`;
interface GameStat { plays: number; wins: number; best: number; right: number; asked: number; recent: number[]; streak?: number }
interface TopicStat { right: number; asked: number; plays: number; last: number }
/** The daily challenge: the last day it was played (YYYY-MM-DD), the run of days in a row up to it, the longest run,
    and that day's best score. */
interface Daily { last: string; run: number; best: number; score: number }
interface Stats { xp: number; games: Partial<Record<GameKey, GameStat>>; topics: Record<string, TopicStat>; vs: { w: number; l: number; t: number }; daily: Daily }

const KEY = "lb-game-stats";
const NO_DAILY: Daily = { last: "", run: 0, best: 0, score: 0 };
export const XP = { right: 10, game: 25, win: 50, best: 20 };

function load(): Stats {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v && typeof v === "object") return { xp: Number(v.xp) || 0, games: v.games || {}, topics: v.topics || {}, vs: { w: 0, l: 0, t: 0, ...(v.vs || {}) }, daily: { ...NO_DAILY, ...(v.daily || {}) } };
  } catch { /* start fresh */ }
  return { xp: 0, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 }, daily: { ...NO_DAILY } };
}
const save = (s: Stats) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: progress just isn't kept */ } };

/** Level 1 needs 200 XP to pass, each level after that 100 more. */
export function levelOf(xp: number) {
  let level = 1, need = 200, left = Math.max(0, Math.floor(xp));
  while (left >= need) { left -= need; level++; need = 200 + 100 * (level - 1); }
  return { level, into: left, need, pct: Math.round((100 * left) / need), xp };
}
export type Level = ReturnType<typeof levelOf>;
/** Total XP needed to reach `level`. */
export const xpFor = (level: number) => { let xp = 0; for (let l = 1; l < level; l++) xp += 200 + 100 * (l - 1); return xp; };

/* ---------- unlocks: variety that comes with your level (never a question or a way of studying) ---------- */
export interface Unlock { level: number; id: string; game: GameId; name: string; what: string }
export const UNLOCKS: Unlock[] = [
  { level: 2, id: "flash", game: "siege", name: "Flash Card", what: "a Tower Siege card that a right answer casts down the whole lane" },
  { level: 3, id: "sonar", game: "fleet", name: "Sonar", what: "in Fleet Hunt, trade half a double shot for a scan of a 3×3 patch" },
  { level: 4, id: "blitz", game: "rush", name: "Blitz", what: "a 60 second Marker Rush with no hearts" },
  { level: 5, id: "wall", game: "siege", name: "Margin Wall", what: "a Tower Siege card that holds the lane in front of your tower" },
  { level: 6, id: "thin", game: "summit", name: "Thin air", what: "a harder Summit: fewer checkpoints, steeper falls, more points a step" },
  { level: 7, id: "bigboard", game: "pairup", name: "Big board", what: "Pair Up with eight pairs on the board at once" }
];
/** The unlock ids that come with a level. */
export const unlockedAt = (level: number) => new Set(UNLOCKS.filter(u => u.level <= level).map(u => u.id));
/** What you have now, and the next thing to come (with how much XP it is away). */
export function unlocks() {
  const L = levelOf(load().xp);
  const next = UNLOCKS.filter(u => u.level > L.level).sort((a, b) => a.level - b.level)[0] || null;
  return { have: unlockedAt(L.level), list: UNLOCKS.map(u => ({ ...u, open: u.level <= L.level })), next: next && { ...next, xpToGo: Math.max(0, xpFor(next.level) - L.xp) } };
}

/* ---------- the daily challenge: one round a day; play it on days in a row for a run ---------- */
/** A day as YYYY-MM-DD in local time. */
export const dayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The day before `day` (YYYY-MM-DD). */
export const dayBefore = (day: string) => { const [y, m, d] = day.split("-").map(Number); return dayOf(new Date(y, m - 1, d - 1)); };
/** Where your run of days stands on `day`: a missed day means the run is over (0) until you play again. */
export function dailyState(day = dayOf()) {
  const d = load().daily;
  const alive = d.last === day || d.last === dayBefore(day);
  return { run: alive ? d.run : 0, best: d.best, done: d.last === day, score: d.last === day ? d.score : 0, last: d.last };
}
/** A daily round finished on `day`: keeps the day's best score and grows the run (or starts a new one). */
export function recordDaily(day: string, score: number) {
  const s = load(), d = s.daily;
  const first = d.last !== day;
  if (first) { d.run = d.last === dayBefore(day) ? d.run + 1 : 1; d.last = day; d.score = score; }
  else d.score = Math.max(d.score, score);
  d.best = Math.max(d.best, d.run);
  save(s);
  return { run: d.run, best: d.best, first, newBest: first && d.run === d.best && d.run > 1 };
}

/* Answers during the game being played, by topic; they're counted when the game is recorded. */
let pending = new Map<string, [number, number]>();
/** One answer in a game. `topic`: the course the question came from (none for the sample deck or a classmate's). */
export function noteAnswer(topic: string | null | undefined, good: boolean) {
  if (!topic) return;
  const t = pending.get(topic) || [0, 0];
  pending.set(topic, [t[0] + (good ? 1 : 0), t[1] + 1]);
}
/** Forgets the answers of a game that was left without a result. */
export const dropAnswers = () => { pending = new Map(); };

export interface Gain { xp: number; before: Level; after: Level; best: boolean; streak: { n: number; best: boolean }; unlocked: Unlock[]; topics: { id: string; name: string; acc: number; delta: number; asked: number }[] }
/** A finished game: adds it to the game's numbers, the topics answered, and your level. `vs`: how it went against a classmate. */
export function recordGame(key: GameKey, r: { score: number; won: boolean | null; right: number; asked: number; streak?: number; vs?: "won" | "lost" | "tied" | null }, legacyBest = 0): Gain {
  const s = load(), before = levelOf(s.xp);
  const g = (s.games[key] ||= { plays: 0, wins: 0, best: legacyBest, right: 0, asked: 0, recent: [] });
  const best = r.score > g.best && g.plays > 0;
  const n = Math.max(0, Math.floor(r.streak || 0));
  const bestStreak = g.plays > 0 && n > (g.streak || 0) && n >= 3;
  g.streak = Math.max(g.streak || 0, n);
  g.plays++; g.right += r.right; g.asked += r.asked;
  if (r.won || r.vs === "won") g.wins++;
  g.best = Math.max(g.best, r.score);
  g.recent = [...g.recent, r.score].slice(-12);
  if (r.vs) s.vs[r.vs === "won" ? "w" : r.vs === "lost" ? "l" : "t"]++;
  const topics: Gain["topics"] = [];
  for (const [id, [right, asked]] of pending) {
    const t = (s.topics[id] ||= { right: 0, asked: 0, plays: 0, last: 0 });
    const was = t.asked ? t.right / t.asked : null;
    t.right += right; t.asked += asked; t.plays++; t.last = Date.now();
    const acc = t.right / t.asked;
    topics.push({ id, name: course(id)?.name || "A course", acc: Math.round(100 * acc), delta: was === null ? 0 : Math.round(100 * (acc - was)), asked });
  }
  pending = new Map();
  const xp = r.right * XP.right + (r.asked >= 3 ? XP.game : 0) + (r.won || r.vs === "won" ? XP.win : 0) + (best ? XP.best : 0);
  s.xp += xp;
  save(s);
  const after = levelOf(s.xp);
  return { xp, before, after, best, streak: { n, best: bestStreak }, unlocked: UNLOCKS.filter(u => u.level > before.level && u.level <= after.level), topics: topics.sort((a, b) => b.asked - a.asked) };
}

/** Everything, for the progress panel. */
export function gameStats() {
  const s = load();
  const all = Object.values(s.games) as GameStat[]; // every version of every game
  const right = all.reduce((n, g) => n + g.right, 0), asked = all.reduce((n, g) => n + g.asked, 0);
  const topics = Object.entries(s.topics).filter(([id]) => course(id)).map(([id, t]) => ({ id, name: course(id)!.name, color: courseColor(id), ...t, acc: t.asked ? Math.round((100 * t.right) / t.asked) : 0 }))
    .sort((a, b) => b.asked - a.asked || b.last - a.last);
  return { level: levelOf(s.xp), games: s.games, plays: all.reduce((n, g) => n + g.plays, 0), right, asked, acc: asked ? Math.round((100 * right) / asked) : 0, topics, vs: s.vs };
}

/** The courses you answer worst (at least 5 answers in each, below 70% right): Marker Rush's golden answers. */
export function weakTopics(max = 2) {
  const s = load();
  return new Set(Object.entries(s.topics).filter(([id, t]) => course(id) && t.asked >= 5 && t.right / t.asked < 0.7)
    .sort(([, a], [, b]) => a.right / a.asked - b.right / b.asked).slice(0, max).map(([id]) => id));
}
