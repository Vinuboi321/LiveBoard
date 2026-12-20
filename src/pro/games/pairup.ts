import { dealer, type GameQ } from "../deck";
import { esc, reducedMotion } from "../../util";
import { clock, hashOf, seeded, shuffleWith, tellAnswer, type End, type GameOpts, type Play, type Versus } from "./core";
import { chainOf, PAIR_CHAIN, pairPoints } from "./rules";

/* Pair Up: a board of tiles from your markers, half questions and half answers, all face up. Pick a question and its
   answer to match them. 60 seconds on the clock: a wrong match costs 3 seconds, and every three right in a row gives 3
   back. Clear the board and a new one is dealt. Big board (an unlock): 8 pairs at a time instead of 6.
   Chain (solo): matches in a row are worth more (×1.5, ×2, up to ×3); a wrong pair breaks the chain.
   Lightning round: in the last 15 seconds every match counts double (against a classmate too).
   Keyboard: arrow keys move between tiles, Enter or Space picks one.
   Against a classmate: the same boards in the same order and layout, a race to clear them; three right in a row
   reshuffles the tiles they haven't matched yet.

   Markup (the look is in games.css):
     .pu[data-mode=full|big][data-phase=play|lightning|over]
         > .puhud > .puclock#puClock (.ot: the last 10 s) ; .puscore > b#puScore ; .pustreak#puStreak
                  ; .puchain#puChain[data-x=1|1.5|2|2.5|3] (solo; .up: just grew, replayed)
         > .punews#puNews[data-k=good|bad|info] (.on: just shown)
         > .pugrid#puGrid[role=group][style=--cols]
             > button.putile[data-i][data-kind=q|a][aria-pressed] (.sel: picked) (.done: matched, :disabled)
                 (.wrong: just mismatched, briefly) (.new: just dealt) (.got: just matched, until the next pick) > span */

export const PAIRUP = { secs: 60, wrong: 3, bonus: 3, pairs: 6, bigPairs: 8, match: 100, clear: 200 };

interface Tile { i: number; kind: "q" | "a"; pair: number; text: string; done: boolean }
/** A question as it reads on a tile: a fill-in-the-blank is just its sentence (the tile already asks for the answer). */
export const tileText = (q: string) => q.replace(/^Which word completes this\?\s*/i, "").replace(/^[“"](.*)[”"]$/s, "$1");

export function pairup(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const big = !vs && o.mode === "big";
  const count = big ? PAIRUP.bigPairs : PAIRUP.pairs, cols = matchMedia("(max-width: 520px)").matches ? 3 : 4;
  const next = dealer(deck, !!vs || o.seed != null);
  let tiles: Tile[] = [], pairs: GameQ[] = [], sel = -1, cur = 0, score = 0, right = 0, asked = 0, run = 0, best = 0, boards = 0, over = false, extra = 0, flash = 0;
  const timers: number[] = [];
  const t0 = performance.now();
  root.innerHTML = `<div class="pu" data-mode="${big ? "big" : "full"}">
    <div class="puhud"><span class="puclock" id="puClock">${clock(PAIRUP.secs)}</span><span class="puscore"><b id="puScore">0</b> pts</span><span class="pustreak" id="puStreak"></span>${vs ? "" : `<span class="puchain" id="puChain" data-x="1">Chain ×1</span>`}</div>
    <div class="punews" id="puNews" aria-live="polite">Pick a question, then its answer.</div>
    <div class="pugrid" id="puGrid" role="group" aria-label="Tiles to match" style="--cols:${cols}"></div></div>`;
  const grid = root.querySelector<HTMLElement>("#puGrid")!, pu = root.querySelector<HTMLElement>(".pu")!;
  pu.dataset.phase = "play";
  let lightning = false;
  const say = (t: string, k: "good" | "bad" | "info") => { const n = root.querySelector<HTMLElement>("#puNews")!; n.textContent = t; n.dataset.k = k; n.classList.remove("on"); if (!reducedMotion()) void n.offsetWidth; n.classList.add("on"); };
  /** A new board: the next questions with different answers (short ones first, so a whole question fits on a tile),
      laid out the same for anyone with the same questions. */
  const deal = () => {
    const short: GameQ[] = [], long: GameQ[] = [], seenQ = new Set<string>(), seenA = new Set<string>();
    for (let k = 0; k < count * 4 && short.length < count; k++) {
      const g = next();
      if (seenQ.has(g.q) || seenA.has(g.a)) continue;
      seenQ.add(g.q); seenA.add(g.a);
      (tileText(g.q).length <= 110 ? short : long).push(g);
    }
    pairs = [...short, ...long].slice(0, count);
    const list: Omit<Tile, "i">[] = pairs.flatMap((g, p) => [{ kind: "q" as const, pair: p, text: tileText(g.q), done: false }, { kind: "a" as const, pair: p, text: g.a, done: false }]);
    const rnd = o.seed != null ? seeded(o.seed + boards) : vs ? seeded(hashOf(pairs.map(g => g.q).join("|"))) : Math.random;
    tiles = shuffleWith(list, rnd).map((t, i) => ({ ...t, i }));
    sel = -1; cur = Math.min(cur, tiles.length - 1); boards++;
    paint(true);
  };
  const label = (t: Tile) => `${t.kind === "q" ? "Question" : "Answer"}: ${t.text}${t.done ? ", matched" : ""}`;
  const paint = (fresh = false) => {
    const had = grid.contains(document.activeElement);
    grid.innerHTML = tiles.map(t => `<button class="putile${t.i === sel ? " sel" : ""}${t.done ? " done" : ""}${fresh ? " new" : ""}" data-i="${t.i}" data-kind="${t.kind}" aria-pressed="${t.i === sel}" aria-label="${esc(label(t))}" ${t.done ? "disabled" : ""} tabindex="${t.i === cur ? 0 : -1}"><span>${esc(t.text)}</span></button>`).join("");
    grid.querySelectorAll<HTMLButtonElement>(".putile").forEach(b => { b.onclick = () => pick(+b.dataset.i!); b.onfocus = () => { cur = +b.dataset.i!; }; });
    root.querySelector("#puScore")!.textContent = score.toLocaleString();
    root.querySelector("#puStreak")!.textContent = run >= 2 ? `🔥 ${run} in a row` : "";
    const ch = root.querySelector<HTMLElement>("#puChain");
    if (ch) { const x = chainOf(run); ch.textContent = `Chain ×${x}`; ch.dataset.x = String(x); }
    if (had) focusCur();
  };
  const focusCur = () => {
    if (tiles[cur]?.done) { const open = tiles.filter(t => !t.done); if (open.length) cur = open.sort((a, b) => Math.abs(a.i - cur) - Math.abs(b.i - cur))[0].i; }
    grid.querySelector<HTMLButtonElement>(`.putile[data-i="${cur}"]`)?.focus({ preventScroll: true });
  };
  const pick = (i: number) => {
    const t = tiles[i];
    if (over || !t || t.done) return;
    cur = i;
    if (sel < 0 || tiles[sel].kind === t.kind || sel === i) { sel = sel === i ? -1 : i; paint(); return; }
    const a = tiles[sel], q = a.kind === "q" ? a : t, ans = a.kind === "a" ? a : t;
    const g = pairs[q.pair], good = q.pair === ans.pair;
    asked++; sel = -1;
    tellAnswer(g, good);
    if (good) {
      q.done = ans.done = true; right++; run++; best = Math.max(best, run);
      const pts = pairPoints(PAIRUP.match, run, lightning, !vs);
      score += pts;
      if (run % 3 === 0) { extra += PAIRUP.bonus; vs?.strike(); say(vs ? `Three in a row: +${PAIRUP.bonus} seconds, and ${vs.them}'s tiles get shuffled.` : `Three in a row: +${PAIRUP.bonus} seconds, and your chain is ×${chainOf(run)}.`, "good"); }
      else say(pts > PAIRUP.match ? `A match! +${pts}` : "A match!", "good");
      if (tiles.every(t => t.done)) { score += PAIRUP.clear; say(`Board cleared: +${PAIRUP.clear}. Here's the next one.`, "good"); vs?.tick({ score, right, asked }); timers.push(window.setTimeout(() => { if (!over) deal(); }, 500)); paint(); return; }
      paint();
      for (const x of [q, ans]) grid.querySelector(`.putile[data-i="${x.i}"]`)?.classList.add("got");
      const ch = root.querySelector<HTMLElement>("#puChain");
      if (ch && run > 1 && !reducedMotion()) { ch.classList.remove("up"); void ch.offsetWidth; ch.classList.add("up"); }
    } else {
      const broke = !vs && run > 1;
      run = 0; extra -= PAIRUP.wrong;
      say(`Not a pair: −${PAIRUP.wrong} seconds${broke ? ", and the chain breaks" : ""}. That answer goes with something else.`, "bad");
      paint();
      for (const x of [q, ans]) grid.querySelector(`.putile[data-i="${x.i}"]`)?.classList.add("wrong");
      clearTimeout(flash); flash = window.setTimeout(() => grid.querySelectorAll(".putile.wrong").forEach(b => b.classList.remove("wrong")), 700); timers.push(flash);
    }
    vs?.tick({ score, right, asked });
  };
  const finish = () => {
    if (over) return;
    over = true; sel = -1; pu.dataset.phase = "over"; paint();
    grid.querySelectorAll<HTMLButtonElement>(".putile").forEach(b => (b.disabled = true));
    timers.push(window.setTimeout(() => end({ score, won: null, right, asked, streak: best, line: right ? `${right} pair${right === 1 ? "" : "s"} matched${boards > 1 ? `, ${boards - 1} board${boards === 2 ? "" : "s"} cleared` : ""}.` : "Pick a question, then its answer. Have another go." }), 900));
  };
  timers.push(window.setInterval(() => {
    if (over) return;
    const left = PAIRUP.secs + extra - (performance.now() - t0) / 1000;
    const c = root.querySelector<HTMLElement>("#puClock")!; c.textContent = clock(left); c.classList.toggle("ot", left <= 10);
    if (!lightning && left <= PAIR_CHAIN.lightning && left > 0) { lightning = true; pu.dataset.phase = "lightning"; say(`Lightning round: every match counts double for the last ${PAIR_CHAIN.lightning} seconds.`, "info"); }
    else if (lightning && left > PAIR_CHAIN.lightning) { lightning = false; pu.dataset.phase = "play"; } // three in a row bought time back
    if (left <= 0) finish();
  }, 200));
  const onKey = (e: KeyboardEvent) => {
    if (over) return;
    const d = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols } as Record<string, number>)[e.key];
    if (!d) return;
    e.preventDefault();
    let i = cur;
    for (;;) { const n = i + d; if (n < 0 || n >= tiles.length || (Math.abs(d) === 1 && Math.floor(n / cols) !== Math.floor(i / cols))) break; i = n; if (!tiles[i].done) break; }
    if (!tiles[i].done) { cur = i; paint(); focusCur(); }
  };
  addEventListener("keydown", onKey);
  deal();
  focusCur();
  return {
    stop: () => { over = true; removeEventListener("keydown", onKey); timers.forEach(t => { clearTimeout(t); clearInterval(t); }); },
    hit: () => {
      if (over) return;
      // their streak: your unmatched tiles change places
      const open = tiles.filter(t => !t.done), spots = shuffleWith(open.map(t => t.i), Math.random);
      const moved = open.map((t, k) => ({ ...t, i: spots[k] }));
      tiles = tiles.map(t => (t.done ? t : moved.find(m => m.i === t.i)!));
      sel = -1; paint(true);
      say(`${vs?.them || "Your rival"}'s streak shuffled your tiles.`, "bad");
    }
  };
}
