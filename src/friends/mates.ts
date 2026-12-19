import { classMates, currentUser, declineChallenge, duelChannel, finishChallenge, myChallenges, sendChallenge, subscribeChallenges, syncConfigured,
  type Challenge, type ChallengeGame, type ChallengeQ, type Classmate } from "../sync";
import { gameDeck } from "../pro/deck";

/* Where classmates and challenges come from: the server when you're signed in (src/sync.ts), or else a few practice
   classmates kept in memory, who play their side themselves, so a duel can be tried before anyone has an account. */

export type Link = { send(event: string, payload?: Record<string, unknown>): void; leave(): void };
export type Mates = {
  practice: boolean;
  mates(since: number): Promise<Classmate[]>;
  challenges(): Promise<Challenge[]>;
  send(classId: string, to: string, live: boolean, title: string, qs: ChallengeQ[], game: ChallengeGame): Promise<string>;
  /** Saves your one play. `theirs`: in a practice live duel, how the practice classmate did (the server ignores it). */
  finish(id: string, score: number, right: number, detail: number[], theirs?: Run): Promise<{ my_score: number; their_score: number | null } | null>;
  decline(id: string): Promise<void>;
  /** Pushed news: a challenge sent to you, or one of yours played or turned down. Returns a function that stops it. */
  subscribe(cb: (id: string, kind: "new" | "changed") => void): () => void;
  /** A live duel's channel to the other player; null in practice, where the classmate plays their own side. */
  channel(id: string, onMsg: (event: string, payload: Record<string, unknown>) => void): Link | null;
  /** In practice: how well a practice classmate does (0 to 1). */
  skill(id: string): number;
};

export const Q_TIME = 15; // seconds a question stays open
/** Points for one question: 100 for a right answer and up to 100 more for answering fast. The server allows up to 200. */
export const qPoints = (ok: boolean, secsLeft: number) => (ok ? 100 + Math.round(100 * Math.max(0, Math.min(Q_TIME, secsLeft)) / Q_TIME) : 0);
/** Seconds between the samples of a game run's score: the race chart, and the "ghost" a later player races. */
export const STEP = 5;
/** A whole run: the score, right answers, and the detail (points per question in a Quiz Duel, the score every STEP
    seconds in a game). */
export type Run = { score: number; right: number; detail: number[] };
/** How a practice classmate plays one question: whether they get it, and when they answer. */
export function botAnswer(skill: number) {
  const ok = Math.random() < skill, at = 2.2 + Math.random() * (11 - 5 * skill);
  return { ok, at: Math.min(Q_TIME + 1, at), pts: at > Q_TIME ? 0 : qPoints(ok, Q_TIME - at) };
}

/** How a practice classmate does in one go at a game: about one question every three or four seconds, right as often
    as they're good; Marker Rush ends at the third miss; Summit loses a step on a miss (not below a checkpoint) and Pair
    Up scores a cleared board; Siege and Fleet end with a bonus when they'd win the battle. */
export function botRun(game: Exclude<ChallengeGame, "quiz">, skill: number, secs = game === "siege" ? 150 : game === "summit" ? 75 : game === "pairup" ? 60 : 110): Run {
  let score = 0, right = 0, run = 0, misses = 0, t = 0;
  const series = [0];
  while (t < secs) {
    t += 2.6 + Math.random() * 2.2;
    if (Math.random() < skill) { right++; run++; score += game === "rush" ? 100 * Math.min(8, run) + Math.round(Math.random() * 50) : game === "pairup" && right % 6 === 0 ? 300 : 100; }
    else { run = 0; if (game === "rush" && ++misses >= 3) break; if (game === "summit") score = Math.max(Math.floor(score / 1000) * 1000, score - 100); }
    while (series.length * STEP <= t) series.push(score);
  }
  if (game === "siege" || game === "fleet") score += (Math.random() < skill * 0.85 ? 1000 : 0) + 100 + Math.round(Math.random() * 300);
  series.push(score);
  return { score, right, detail: series };
}

const server: Mates = {
  practice: false,
  mates: since => classMates(since),
  challenges: () => myChallenges(),
  send: (c, to, live, title, qs, game) => sendChallenge(c, to, live, title, qs, game),
  finish: (id, s, r, d) => finishChallenge(id, s, r, d),
  decline: async id => { await declineChallenge(id); },
  subscribe: cb => subscribeChallenges(cb),
  channel: (id, onMsg) => duelChannel(id, onMsg),
  skill: () => 0
};

/* ---------- practice ---------- */
const CLASS = "practice-class";
const PEOPLE: (Classmate & { skill: number })[] = [
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-priya", name: "Priya", pages: 5, markers: 21, mastered: 7, skill: 0.82 },
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-marcus", name: "Marcus", pages: 3, markers: 11, mastered: 4, skill: 0.66 },
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-jo", name: "Jo", pages: 1, markers: 6, mastered: 1, skill: 0.5 }
];
function practice(): Mates {
  const list: (Challenge & { who: string })[] = [];
  const listeners = new Set<(id: string, kind: "new" | "changed") => void>();
  const tell = (id: string, kind: "new" | "changed") => listeners.forEach(fn => fn(id, kind));
  const run = (n: number, skill: number) => Array.from({ length: n }, () => botAnswer(skill).pts);
  const qs = (n: number): ChallengeQ[] => gameDeck(n).deck.slice(0, n).map(q => ({ q: q.q, a: q.a, choices: q.choices, from: q.from }));
  let seeded = false;
  const seed = () => {
    if (seeded) return; seeded = true;
    // Marcus already played a challenge for you to answer
    const q = qs(6), d = run(q.length, 0.66);
    list.push({ who: "p-marcus", id: "practice-ch-1", classId: CLASS, game: "quiz", live: false, title: "Quick review", mine: false, them: "Marcus", questions: q, myScore: null, myRight: null, myDetail: null,
      theirScore: d.reduce((a, b) => a + b, 0), theirRight: d.filter(x => x > 0).length, theirDetail: d, declined: false, createdAt: Date.now() - 50 * 60_000, finishedAt: null });
  };
  return {
    practice: true,
    mates: async () => { seed(); return PEOPLE.map(({ skill: _s, ...p }) => ({ ...p })); },
    challenges: async () => { seed(); return list.map(({ who: _w, ...c }) => ({ ...c, questions: [...c.questions] })).sort((a, b) => b.createdAt - a.createdAt); },
    send: async (_c, to, live, title, q, game) => {
      const p = PEOPLE.find(x => x.userId === to);
      if (!p) throw new Error("Pick a classmate.");
      const id = "practice-ch-" + Math.random().toString(36).slice(2, 9);
      list.push({ who: to, id, classId: CLASS, game, live, title, mine: true, them: p.name, questions: q, myScore: null, myRight: null, myDetail: null, theirScore: null, theirRight: null, theirDetail: null, declined: false, createdAt: Date.now(), finishedAt: null });
      return id;
    },
    finish: async (id, score, right, detail, theirs) => {
      const c = list.find(x => x.id === id);
      if (!c) throw new Error("Challenge not found.");
      if (c.myScore !== null) throw new Error("You already played this challenge.");
      Object.assign(c, { myScore: score, myRight: right, myDetail: detail });
      if (theirs && c.theirScore === null) Object.assign(c, { theirScore: theirs.score, theirRight: theirs.right, theirDetail: theirs.detail });
      if (c.theirScore !== null) c.finishedAt = Date.now();
      else if (!c.live) {
        // they play it a little later, as a classmate would
        const p = PEOPLE.find(x => x.userId === c.who)!;
        setTimeout(() => {
          const r = c.game === "quiz" ? (d => ({ score: d.reduce((a, b) => a + b, 0), right: d.filter(x => x > 0).length, detail: d }))(run(c.questions.length, p.skill)) : botRun(c.game, p.skill);
          Object.assign(c, { theirScore: r.score, theirRight: r.right, theirDetail: r.detail, finishedAt: Date.now() }); tell(c.id, "changed");
        }, 7000);
      }
      return { my_score: score, their_score: c.theirScore };
    },
    decline: async id => { const c = list.find(x => x.id === id); if (c) c.declined = true; },
    subscribe: cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    channel: () => null,
    skill: id => PEOPLE.find(p => p.userId === list.find(c => c.id === id)?.who)?.skill ?? 0.7
  };
}

let practiceSrc: Mates | null = null;
/** The server once you're signed in; practice classmates otherwise. */
export const mates = (): Mates => (syncConfigured() && currentUser() ? server : (practiceSrc ||= practice()));
/** Practice classmates even when signed in (someone with no classmates yet can still try a duel). */
export const practiceMates = (): Mates => (practiceSrc ||= practice());
export const PRACTICE_CLASS = CLASS;
