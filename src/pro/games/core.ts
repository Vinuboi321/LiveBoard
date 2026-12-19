import type { GameQ } from "../deck";
import { esc } from "../../util";

/* What every review game shares: its contract with the screens that host it (pro.ts solo, friends/vsgame.ts against a
   classmate), the question panel, and a seeded random source so a daily challenge plays the same all day. */

export type GameId = "siege" | "fleet" | "rush" | "summit" | "pairup";
/** How a round went. `streak`: the longest run of right answers in it. `practice`: a calm round that sets no best. */
export interface Result { score: number; won: boolean | null; right: number; asked: number; line: string; streak: number; practice?: boolean }
export type End = (r: Result) => void;
/** Playing against a classmate (src/friends/vsgame.ts): the same questions in the same order, your running score as it
    changes, and every third right answer in a row sends trouble into their game (and theirs into yours, by `hit`).
    `theirScore`: their score right now, for a game that shows them on your board (Summit's second climber). */
export interface Versus { them: string; tick(s: { score: number; right: number; asked: number }): void; strike(): void; theirScore?(): number }
export interface Play { stop(): void; hit(): void }
/** How a solo round is set up. None of it is needed: with nothing set, each game plays its full, default version.
    `mode`: a game's other version (e.g. "quick"). `seed`: deal the deck as given and use this for every random choice
    in the game (the daily challenge). `unlocked`: unlock ids the player has (src/pro/stats.ts). `weak`: courses the
    player answers worst (Marker Rush's golden answers). `hand`: Tower Siege's four cards. */
export interface GameOpts { mode?: string; seed?: number; unlocked?: Set<string>; weak?: Set<string>; hand?: string[] }
export type Game = (root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o?: GameOpts) => Play;

/* Every answer given in any game, for the progress by topic (src/pro/stats.ts). */
let answerHook: ((q: GameQ, good: boolean) => void) | null = null;
export function onAnswers(fn: (q: GameQ, good: boolean) => void) { answerHook = fn; return () => { if (answerHook === fn) answerHook = null; }; }
export const tellAnswer = (q: GameQ, good: boolean) => answerHook?.(q, good);

/** A small, fast seeded random source (mulberry32): the same seed gives the same game. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** A number from a string, for seeds. */
export function hashOf(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const shuffleWith = <T,>(a: T[], rnd: () => number) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
/** m:ss */
export const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

/* ---------- the question panel every game uses ---------- */
export interface Panel { el: HTMLElement; ask: () => void; hold: (on: boolean) => void; key: (e: KeyboardEvent) => boolean; streak: () => number; best: () => number; tally: () => [number, number]; destroy: () => void }
export function panel(next: () => GameQ, onAnswer: (good: boolean, streak: number, q: GameQ) => void, o: { auto?: boolean; compact?: boolean } = {}): Panel {
  const el = document.createElement("div");
  el.className = "gq" + (o.compact ? " compact" : "");
  let cur: GameQ | null = null, locked = false, held = false, streak = 0, best = 0, right = 0, asked = 0;
  const timers: number[] = [];
  const draw = () => {
    if (!cur) return;
    el.innerHTML = `<div class="gqtop"><span class="gqfrom" style="--qc:${cur.color}"><i></i>${esc(cur.from)}</span>${streak >= 2 ? `<span class="gqstreak">🔥 ${streak} in a row</span>` : ""}</div>
      <p class="gqq">${esc(cur.q)}</p>
      <div class="gqch">${cur.choices.map((c, i) => `<button class="gqc" data-i="${i}" ${locked || held ? "disabled" : ""}><kbd>${i + 1}</kbd><span>${esc(c)}</span></button>`).join("")}</div>`;
    el.querySelectorAll<HTMLButtonElement>(".gqc").forEach(b => b.onclick = () => pick(+b.dataset.i!));
  };
  const pick = (i: number) => {
    if (!cur || locked || held) return;
    locked = true; asked++;
    const good = cur.choices[i] === cur.a;
    if (good) { streak++; right++; best = Math.max(best, streak); } else streak = 0;
    tellAnswer(cur, good);
    el.querySelectorAll<HTMLButtonElement>(".gqc").forEach((b, j) => {
      b.disabled = true;
      if (cur!.choices[j] === cur!.a) b.classList.add("right");
      else if (j === i) b.classList.add("wrong");
    });
    el.classList.remove("flash-good", "flash-bad"); void el.offsetWidth;
    el.classList.add(good ? "flash-good" : "flash-bad");
    onAnswer(good, streak, cur);
    if (o.auto !== false) timers.push(window.setTimeout(ask, good ? 650 : 1500));
  };
  const ask = () => { cur = next(); locked = false; draw(); };
  return {
    el, ask, streak: () => streak, best: () => best, tally: () => [right, asked],
    hold: on => { held = on; el.classList.toggle("held", on); el.querySelectorAll<HTMLButtonElement>(".gqc").forEach(b => { if (!b.classList.contains("right") && !b.classList.contains("wrong")) b.disabled = on || locked; }); },
    key: e => { const n = Number(e.key); if (n >= 1 && n <= 4 && cur && n <= cur.choices.length && !locked && !held) { pick(n - 1); return true; } return false; },
    destroy: () => timers.forEach(clearTimeout)
  };
}
