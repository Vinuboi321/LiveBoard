import { classMates, classmateMap, classPreview, crewInvite, crewRemove, currentUser, declineChallenge, joinClass, duelChannel, finishChallenge, myChallenges, myMapSharing, sendChallenge, setMapSharing, subscribeChallenges, syncConfigured,
  type Challenge, type ChallengeGame, type ChallengeQ, type Classmate, type MapMark, type MapShare } from "../sync";
import type { MarkerType } from "../types";
import { state } from "../store";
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
  /** A classmate's marker map, if they share it with that class (empty if not). */
  map(classId: string, userId: string): Promise<MapMark[]>;
  /** Your classes, and whether you share your map with each. Practice classmates have nothing to share with. */
  sharing(): Promise<MapShare[]>;
  share(classId: string, on: boolean): Promise<boolean>;
  /** Your crew's invite code, for your link (the crew is made the first time). */
  invite(): Promise<string>;
  /** Whose crew an invite code is, and how many are in it; null when no crew has that code. */
  preview(code: string): Promise<CrewInfo | null>;
  join(code: string): Promise<void>;
  /** Takes someone out of your crew, or (with your own id) you out of theirs. */
  remove(classId: string, userId: string): Promise<void>;
};
export type CrewInfo = { name: string; owner: string; people: number };
const display = () => state.meta.displayName?.trim() || "Student";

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
  skill: () => 0,
  map: (c, u) => classmateMap(c, u),
  sharing: () => myMapSharing(),
  share: (c, on) => setMapSharing(c, on),
  invite: async () => { const r = await crewInvite(display()); if (!r) throw new Error("Couldn't make your invite link. Try again."); return r.code; },
  preview: async code => { const p = await classPreview(code); return p && p.kind === "crew" ? { name: p.name, owner: p.teacher || p.name.replace(/'s crew$/, ""), people: p.students } : null; },
  join: async code => { try { await joinClass(code, display()); } catch (e) { throw new Error(/no class has/i.test((e as Error).message) ? "No crew has that link." : (e as Error).message); } },
  remove: async (c, u) => { await crewRemove(c, u); }
};

/* ---------- practice ---------- */
const CLASS = "practice-class", CREW = "practice-crew";
/** Who "you" are in practice: the owner of the practice crew. */
export const PRACTICE_ME = "p-me";
const PEOPLE: (Classmate & { skill: number })[] = [
  { classId: CREW, className: "Your crew (practice)", userId: "p-maya", name: "Maya", pages: 9, markers: 24, mastered: 6, sharesMap: true, kind: "crew", ownerId: PRACTICE_ME, skill: 0.78 },
  { classId: CREW, className: "Your crew (practice)", userId: "p-jordan", name: "Jordan", pages: 5, markers: 16, mastered: 7, sharesMap: false, kind: "crew", ownerId: PRACTICE_ME, skill: 0.6 },
  { classId: CREW, className: "Your crew (practice)", userId: "p-sam", name: "Sam", pages: 7, markers: 12, mastered: 4, sharesMap: true, kind: "crew", ownerId: PRACTICE_ME, skill: 0.7 },
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-priya", name: "Priya", pages: 5, markers: 21, mastered: 7, sharesMap: true, skill: 0.82 },
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-marcus", name: "Marcus", pages: 3, markers: 11, mastered: 4, sharesMap: true, skill: 0.66 },
  { classId: CLASS, className: "AP Biology (practice)", userId: "p-jo", name: "Jo", pages: 1, markers: 6, mastered: 1, sharesMap: false, skill: 0.5 }
];
/* what practice classmates have marked lately, for their maps */
const TOPICS: [string, string[]][] = [
  ["Cellular respiration", ["Glycolysis happens in the cytoplasm and needs no oxygen", "Why does the Krebs cycle stop without oxygen if it never uses it?", "ATP synthase spins like a turbine as protons flow back", "NADH carries the electrons to the transport chain", "Net yield: about 32 ATP per glucose", "Fermentation only exists to regenerate NAD+"]],
  ["Photosynthesis", ["The light reactions happen in the thylakoid membrane", "What does the Calvin cycle actually fix, and where?", "Chlorophyll absorbs red and blue light, reflects green", "RuBisCO is the most common enzyme on Earth", "C4 plants split carbon fixation from the Calvin cycle in space"]],
  ["DNA replication", ["Helicase unzips the double helix at the origin", "Why is the lagging strand built in pieces?", "Okazaki fragments are joined by ligase", "DNA polymerase only adds nucleotides to the 3′ end", "Primase lays down a short RNA primer first"]],
  ["Natural selection", ["Variation + inheritance + selection + time", "Fitness means reproductive success, not strength", "Is a vestigial structure evidence of common ancestry?", "Genetic drift matters most in small populations", "Hardy-Weinberg: p² + 2pq + q² = 1"]],
  ["Enzymes", ["The active site fits the substrate, then shifts to grip it", "Competitive vs non-competitive inhibition: which one more substrate beats?", "Enzymes lower activation energy, not ΔG", "Past the optimum temperature the enzyme denatures"]]
];
function rand(key: string) { let h = 2166136261; for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }
function practiceMap(p: Classmate): MapMark[] {
  const r = rand(p.userId), n = Math.max(4, Math.min(18, p.markers)), now = Date.now();
  const topics = [...TOPICS].sort(() => r() - 0.5).slice(0, Math.max(2, Math.min(5, Math.ceil(n / 4))));
  const out: MapMark[] = [];
  for (let i = 0; out.length < n && i < 40; i++) {
    const [title, lines] = topics[i % topics.length], text = lines[Math.floor(i / topics.length)];
    if (!text) continue;
    const type: MarkerType = text.endsWith("?") ? "question" : /[=²+]/.test(text) ? "math" : i % 3 ? "explain" : "note";
    out.push({ id: `${p.userId}-m${i}`, noteId: `${p.userId}-${title}`, noteTitle: title, text, type, at: now - Math.round((0.05 + r() * 9) * 864e5), links: [] });
  }
  // a few links between ideas, as a classmate would make
  for (let i = 0; i + 3 < out.length; i += 4) if (r() < 0.7) out[i].links.push(out[i + 3].id);
  return out.sort((a, b) => b.at - a.at);
}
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
    map: async (_c, u) => { const p = PEOPLE.find(x => x.userId === u); return p?.sharesMap ? practiceMap(p) : []; },
    sharing: async () => [],
    share: async () => { throw new Error("Sign in to share your map with your crew and classmates."); },
    invite: async () => (practiceCode ||= Array.from({ length: 7 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("")),
    preview: async () => { throw new Error(noAccount()); },
    join: async () => { throw new Error(noAccount()); },
    remove: async (_c, u) => { const i = PEOPLE.findIndex(p => p.userId === u && p.kind === "crew"); if (i >= 0) PEOPLE.splice(i, 1); },
    skill: id => PEOPLE.find(p => p.userId === list.find(c => c.id === id)?.who)?.skill ?? 0.7
  };
}

let practiceSrc: Mates | null = null, practiceCode = "";
const noAccount = () => (syncConfigured() ? "Sign in to join a crew." : "Crews need an account, which isn't set up in this version.");
/** The server once you're signed in; practice classmates otherwise. */
export const mates = (): Mates => (syncConfigured() && currentUser() ? server : (practiceSrc ||= practice()));
/** Practice classmates even when signed in (someone with no classmates yet can still try a duel). */
export const practiceMates = (): Mates => (practiceSrc ||= practice());
export const PRACTICE_CLASS = CLASS;
