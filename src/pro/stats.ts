import { course, courseColor } from "../store";
import type { GameId } from "./games";

/* How you're doing in the games, kept on this device: a level that grows with every right answer, each game's plays,
   wins and recent scores, your record against classmates, and how well you answer each topic (a course: the folder a
   question's note is in). Questions from the sample deck count towards your level but not towards any topic. */

export type GameKey = GameId | "quiz";
interface GameStat { plays: number; wins: number; best: number; right: number; asked: number; recent: number[] }
interface TopicStat { right: number; asked: number; plays: number; last: number }
interface Stats { xp: number; games: Partial<Record<GameKey, GameStat>>; topics: Record<string, TopicStat>; vs: { w: number; l: number; t: number } }

const KEY = "lb-game-stats";
export const XP = { right: 10, game: 25, win: 50, best: 20 };

function load(): Stats {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v && typeof v === "object") return { xp: Number(v.xp) || 0, games: v.games || {}, topics: v.topics || {}, vs: { w: 0, l: 0, t: 0, ...(v.vs || {}) } };
  } catch { /* start fresh */ }
  return { xp: 0, games: {}, topics: {}, vs: { w: 0, l: 0, t: 0 } };
}
const save = (s: Stats) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: progress just isn't kept */ } };

/** Level 1 needs 200 XP to pass, each level after that 100 more. */
export function levelOf(xp: number) {
  let level = 1, need = 200, left = Math.max(0, Math.floor(xp));
  while (left >= need) { left -= need; level++; need = 200 + 100 * (level - 1); }
  return { level, into: left, need, pct: Math.round((100 * left) / need), xp };
}
export type Level = ReturnType<typeof levelOf>;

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

export interface Gain { xp: number; before: Level; after: Level; best: boolean; topics: { id: string; name: string; acc: number; delta: number; asked: number }[] }
/** A finished game: adds it to the game's numbers, the topics answered, and your level. `vs`: how it went against a classmate. */
export function recordGame(key: GameKey, r: { score: number; won: boolean | null; right: number; asked: number; vs?: "won" | "lost" | "tied" | null }, legacyBest = 0): Gain {
  const s = load(), before = levelOf(s.xp);
  const g = (s.games[key] ||= { plays: 0, wins: 0, best: legacyBest, right: 0, asked: 0, recent: [] });
  const best = r.score > g.best && g.plays > 0;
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
  const xp = r.right * XP.right + XP.game + (r.won || r.vs === "won" ? XP.win : 0) + (best ? XP.best : 0);
  s.xp += xp;
  save(s);
  return { xp, before, after: levelOf(s.xp), best, topics: topics.sort((a, b) => b.asked - a.asked) };
}

/** Everything, for the progress panel. */
export function gameStats() {
  const s = load();
  const all = Object.values(s.games) as GameStat[];
  const right = all.reduce((n, g) => n + g.right, 0), asked = all.reduce((n, g) => n + g.asked, 0);
  const topics = Object.entries(s.topics).filter(([id]) => course(id)).map(([id, t]) => ({ id, name: course(id)!.name, color: courseColor(id), ...t, acc: t.asked ? Math.round((100 * t.right) / t.asked) : 0 }))
    .sort((a, b) => b.asked - a.asked || b.last - a.last);
  return { level: levelOf(s.xp), games: s.games, plays: all.reduce((n, g) => n + g.plays, 0), right, asked, acc: asked ? Math.round((100 * right) / asked) : 0, topics, vs: s.vs };
}
