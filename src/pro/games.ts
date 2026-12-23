import "./games.css";
import "./games-mech.css";
import { dealer, type GameQ } from "./deck";
import { drawSiege, fleetMark, FX_LIFE, gameColors, rushCatcher } from "./gameart";
import { clock, panel, seeded, tellAnswer, type End, type Game, type GameId, type GameOpts, type Play, type Versus } from "./games/core";
import { pairup } from "./games/pairup";
import { BOSS, bossSpeed, RUSH_POWER, rushReward, TORPEDO, torpedoPath } from "./games/rules";
import { summit } from "./games/summit";
import { ic } from "../icons";
import { esc, reducedMotion } from "../util";

export { onAnswers, type End, type GameId, type GameOpts, type Play, type Result, type Versus } from "./games/core";

/* The review games. In each one, answering a question from your markers is the move that matters: right answers
   power you up, wrong ones help the other side. Every question shown is one of yours (or the sample deck). */

/* Markup is the API for the look. Logic lives here; drawing in code lives in gameart.ts; everything else is CSS
   (games.css) hooked on the classes and attributes below. State is shown by classes or data-* attributes only, and the
   only inline styles are CSS custom properties (plus the Siege canvas height, which follows its width).

   Question panel, in every game (games/core.ts):
     .gq (.compact) (.held: waiting, choices off) (.flash-good / .flash-bad: just answered, replayed each answer)
       .gqtop > .gqfrom[style=--qc: the note's course colour] > i ; .gqstreak (2+ right in a row)
       .gqq (the question)
       .gqch > button.gqc[data-i] (.right / .wrong once answered; :disabled) > kbd (1-4) + span (the choice)
   Tower Siege:
     .ts[data-mode=full|quick] > .tshud > .tsside.me > b#tsMe ; .tsclock#tsClock (.ot: the last stretch) ; .tsside.foe > b#tsFoe
     .ts[data-boss=none|on|down] (the Deadline: not yet, marching, knocked down)
         > .tsfield > canvas#tsCv (gameart: drawSiege; the Deadline is a rival unit with card.id "boss", size 72)
                    ; .tsbanner#tsBanner[data-k=good|bad|info] (.on: just shown)
                    ; .tsboss#tsBoss (hidden unless it's marching) > .tsbossn ; .tsbossbar > i[style=--f: 0-1 health] ; small
         > .tsdeck > .tsink > .tsinkl ; .tsinkbar > i[style=--f: 0-1 full] ; b#tsInk
                   > .tscards > button.tscard[data-c=knight|archer|golem|swarm|flash|wall] (:disabled: not enough ink)
                       (.spell: played with a right answer) (.armed[aria-pressed=true]: waiting for that answer)
                       > .ico .nm .cost ; kbd (Q W E R)
         > #tsQ (the question panel)
   Fleet Hunt:
     .fh[data-mode=full|quick] > .fhstatus#fhStatus[data-k=good|bad|info]
         > .fhquick (quick only) > .fhclock#fhClock (.ot: the last 10 s) ; .fhscore > b#fhScore
         > .fhboards > .fhside > h4 > small#fhTheirs ; .fhgrid.aim#fhT[role=group] (.armed: pick a square) (.sonar: next pick scans)
                       (.torpedo: next pick fires a torpedo along its row)
                     > .fhside.mine > h4 > small#fhMine ; .fhgrid#fhM
                       each cell: button.fhc (.miss / .hit / .sunk / .ship / .spot: a ship square sonar found)
                         (.trail[style=--k: 0, 1, 2… in the order the torpedo crossed them], until your next shot) > gameart fleetMark()
         > .fhtools > button.fhsonar#fhSonar[aria-pressed] > kbd (hidden unless a sonar scan is on offer)
         > #fhQ (the question panel)
   Marker Rush:
     .mr[data-mode=hearts|practice|blitz]
         > .mrhud > .mrhearts#mrHearts > i (.on: a heart left) (.back: just won back) | .mrclock#mrClock (blitz; .ot: last 10 s) | .mrcalm (practice)
                  ; .mrscore > b#mrScore ; .mrcombo#mrCombo (.hot: ×3 up) ; .mrtier#mrTier[data-tier=1-5]
         > .mrnews#mrNews[data-k=good|bad|gold] (.on: just shown) > .mrq#mrQ
         > .mrfield#mrField[style=--lane: 0-3, --p: 0-1 how far the answers have fallen] (.good / .bad: just landed)
             (.gold: a golden answer, worth double) (.frozen: a freeze is holding the answers still)
             > .mrlane[data-l] > .mrblock#mrB0-3 (.right / .wrong / .gone once landed)
             > .mrcatch#mrCatch > gameart rushCatcher()
         > .mrhelp > kbd ; button.mrfreeze#mrFreeze[data-n: freezes held] (not in practice; :disabled with none) > b#mrFreezeN ; kbd
                   ; button#mrDrop ; button#mrDone (practice only: finish)
   Summit and Pair Up: in their own modules (games/summit.ts, games/pairup.ts), with their markup at the top of each.
   The rules of the newer layers (Summit's routes, rope, storm and peak; the Deadline; the torpedo; freezes; Pair Up's
   chain and lightning round) are in games/rules.ts. Plain first CSS for the markup they added is in games-mech.css.
   Around every game (pro.ts): .gm > .gmhead ; .gmstage ; the end screen .gmend (.won / .lost) > .gmburst > i[style=--a,--d]
     .gmres .gmscore > small ; .gmbest > span (a new best score or answer streak) ; .gmstats. Against a classmate
     (src/friends/vsgame.ts): .vg wraps the game's own markup. */

export interface Mode { name: string; how: string; unlock?: string }
/** The order games are shown in. */
export const GAME_ORDER: GameId[] = ["siege", "fleet", "rush", "summit", "pairup"];
export const GAMES: Record<GameId, { name: string; tag: string; how: string; icon: string; play: Game; modes?: Record<string, Mode> }> = {
  siege: { name: "Tower Siege", icon: "🏰", tag: "Lane battle", how: "Right answers fill your ink. Spend ink on cards to send units down the lane and knock down the rival tower (Q W E R play the cards). Three right in a row fires a Focus Blast. Wrong answers send the rival a free unit. In the last stretch the rival sends the Deadline, a boss that marches on your tower: every right answer hits it, and knocking it down gives you ink and points.", play: siege,
    modes: { quick: { name: "Quick siege", how: "The same battle in 90 seconds, with smaller towers." } } },
  fleet: { name: "Fleet Hunt", icon: "⚓", tag: "Grid hunt", how: "Answer right to fire a shot at the hidden fleet (arrow keys to aim, Enter to fire); three in a row gets you a double shot, and five in a row a torpedo that runs along a row until it meets a ship. Answer wrong and the rival fires at yours. Sink every ship first.", play: fleet,
    modes: { quick: { name: "Quick hunt", how: "60 seconds. Every hit scores; sink a fleet and a new one sails in." } } },
  rush: { name: "Marker Rush", icon: "🖍️", tag: "Falling answers", how: "Four answers fall down four lanes. Move your highlighter under the right one before they land (← → or tap a lane, Space to drop early). Combos multiply your score, golden answers from your weakest topic count double, and every 10 right speeds it up. Five in a row earns a freeze (Z) that stops the answers falling for a moment; ten in a row wins a heart back. Three misses and it's over.", play: rush,
    modes: {
      practice: { name: "Calm practice", how: "No hearts and no hurry: answers fall slowly, and you finish when you like." },
      blitz: { name: "Blitz", how: "60 seconds, no hearts. Catch as many as you can.", unlock: "blitz" }
    } },
  summit: { name: "Summit", icon: "🏔️", tag: "Climb", how: "Right answers climb, wrong ones crumble steps, but never below your last camp (one every 10 steps). At each camp pick the ridge (a step at a time) or the ice wall (two up for a right answer, two down for a wrong one) with ← →. Three in a row clips on a rope that catches your next fall. A storm rises behind you, so keep answering. Reach the summit at 30 steps for a bonus, and race the ghost of your best climb. 75 seconds.", play: summit,
    modes: { thin: { name: "Thin air", how: "Camps only every 20 steps, the summit at 40, and every fall is a step deeper, but every step is worth half as much again.", unlock: "thin" } } },
  pairup: { name: "Pair Up", icon: "🧩", tag: "Match", how: "Match each question to its answer on a board of tiles (arrow keys to move, Enter to pick). 60 seconds: a wrong match costs 3 seconds, three right in a row gives 3 back, and a cleared board deals a new one. Matches in a row build a chain worth up to ×3, and in the last 15 seconds every match counts double.", play: pairup,
    modes: { big: { name: "Big board", how: "Eight pairs on the board at once instead of six.", unlock: "bigboard" } } }
};

/* ---------- best scores (this device) ---------- */
const BEST = "lb-pro-best";
export function bestScores(): Partial<Record<GameId, number>> { try { return JSON.parse(localStorage.getItem(BEST) || "{}") || {}; } catch { return {}; } }
export function saveBest(id: GameId, score: number) {
  const b = bestScores();
  const isNew = score > (b[id] || 0);
  if (isNew) { b[id] = score; try { localStorage.setItem(BEST, JSON.stringify(b)); } catch { /* fine */ } }
  return isNew;
}

/* ======================================================================================================
   Tower Siege: a lane battle. Your tower on the left, the rival's on the right, units meet in the middle.
   ====================================================================================================== */
interface Card { id: string; name: string; icon: string; foe: string; foeName: string; cost: number; hp: number; dmg: number; rate: number; range: number; speed: number; size: number; count?: number; towerOnly?: boolean; spell?: boolean; unlock?: string }
const CARDS: Card[] = [
  { id: "knight", name: "Pencil Knight", icon: "✏️", foe: "👻", foeName: "Blank", cost: 3, hp: 330, dmg: 44, rate: 0.9, range: 34, speed: 46, size: 42 },
  { id: "archer", name: "Highlighter Archer", icon: "🖍️", foe: "🦇", foeName: "Doubt Bat", cost: 3, hp: 150, dmg: 32, rate: 1, range: 130, speed: 38, size: 40 },
  { id: "golem", name: "Eraser Golem", icon: "🧽", foe: "🗿", foeName: "Cram Golem", cost: 5, hp: 980, dmg: 85, rate: 1.4, range: 34, speed: 23, size: 56, towerOnly: true },
  { id: "swarm", name: "Sticky Swarm", icon: "📒", foe: "🐜", foeName: "Distractions", cost: 2, hp: 72, dmg: 17, rate: 0.6, range: 26, speed: 64, size: 30, count: 3 }
];
/** Cards that join the pool as you level up (src/pro/stats.ts UNLOCKS). The rival only ever plays the first four. */
const EXTRA: Card[] = [
  { id: "flash", name: "Flash Card", icon: "⚡", foe: "⚡", foeName: "Flash", cost: 2, hp: 1, dmg: 0, rate: 1, range: 0, speed: 0, size: 40, spell: true, unlock: "flash" },
  { id: "wall", name: "Margin Wall", icon: "🧱", foe: "🧱", foeName: "Wall", cost: 4, hp: 1300, dmg: 0, rate: 1, range: 24, speed: 0, size: 50, unlock: "wall" }
];
/** What a Flash Card does when a right answer casts it. */
export const FLASH = { units: 220, tower: 150 };
/** The Deadline: the rival's boss, sent when the last stretch starts (rules.ts BOSS). Right answers hit it directly. */
const deadline = (speed: number): Card => ({ id: "boss", name: "Deadline", icon: "⏰", foe: "⏰", foeName: "Deadline", cost: 0, hp: BOSS.hp, dmg: BOSS.dmg, rate: BOSS.rate, range: 40, speed, size: 72, towerOnly: true });
export const SIEGE_HAND = CARDS.map(c => c.id);
/** Every card you could put in your hand, and whether it's unlocked. */
export const siegePool = (unlocked: Set<string>) => [...CARDS, ...EXTRA].map(c => ({ id: c.id, name: c.name, icon: c.icon, cost: c.cost, spell: !!c.spell, open: !c.unlock || unlocked.has(c.unlock), unlock: c.unlock || null }));
interface Unit { side: 1 | -1; card: Card; x: number; y: number; hp: number; cd: number; hit: number; bob: number }
interface Tower { side: 1 | -1; x: number; hp: number; max: number; cd: number; hit: number }
interface Fx { x: number; y: number; t: number; text?: string; color: string; x2?: number; y2?: number; kind: "pop" | "shot" | "text" | "blast" }
export type { Card as SiegeCard, Unit as SiegeUnit, Tower as SiegeTower, Fx as SiegeFx };

function siege(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const quick = !vs && o.mode === "quick";
  const W = 1000, H = 300, LANE = 150, MATCH = quick ? 90 : 150, OT = quick ? 30 : 45, HP = quick ? 1200 : 1800;
  const rnd = o.seed != null ? seeded(o.seed) : Math.random;
  // your hand: the default four, or the four you picked from what you've unlocked (not against a classmate: same cards)
  const all = [...CARDS, ...EXTRA];
  const picked = (o.hand || []).map(id => all.find(c => c.id === id)).filter((c): c is Card => !!c && (!c.unlock || !!o.unlocked?.has(c.unlock)));
  const hand = !vs && picked.length === 4 && new Set(picked).size === 4 ? picked : CARDS;
  root.innerHTML = `<div class="ts" data-mode="${quick ? "quick" : "full"}">
    <div class="tshud"><span class="tsside me">🏰 You <b id="tsMe">100%</b></span><span class="tsclock" id="tsClock">${clock(MATCH)}</span><span class="tsside foe"><b id="tsFoe">100%</b> ${vs ? esc(`${vs.them}'s side`) : "Rival"} 🏯</span></div>
    <div class="tsfield"><canvas id="tsCv" aria-label="The battle lane"></canvas><div class="tsbanner" id="tsBanner" hidden></div>
      <div class="tsboss" id="tsBoss" hidden><span class="tsbossn">⏰ Deadline</span><span class="tsbossbar"><i></i></span><small>Right answers hit it</small></div></div>
    <div class="tsdeck"><div class="tsink" aria-label="Ink"><span class="tsinkl">Ink</span><div class="tsinkbar">${[...Array(10)].map(() => "<i></i>").join("")}</div><b id="tsInk">4</b></div>
      <div class="tscards">${hand.map((c, k) => `<button class="tscard${c.spell ? " spell" : ""}" data-c="${c.id}" ${c.spell ? `aria-pressed="false"` : ""} title="${esc(c.name)}: costs ${c.cost} ink${c.spell ? ", then a right answer casts it" : ""} (${"QWER"[k]})"><span class="ico">${c.icon}</span><span class="nm">${esc(c.name)}</span><span class="cost">${c.cost}</span><kbd>${"QWER"[k]}</kbd></button>`).join("")}</div></div>
    <div id="tsQ"></div></div>`;
  const cv = root.querySelector<HTMLCanvasElement>("#tsCv")!, ctx = cv.getContext("2d")!;
  const me: Tower = { side: 1, x: 70, hp: HP, max: HP, cd: 0, hit: 0 }, foe: Tower = { side: -1, x: W - 70, hp: HP, max: HP, cd: 0, hit: 0 };
  const pickFoe = () => CARDS[Math.floor(rnd() * CARDS.length)];
  let units: Unit[] = [], fx: Fx[] = [], ink = 4, foeInk = 3, t = 0, last = performance.now(), raf = 0, over = false, foeNext = pickFoe(), armed: Card | null = null;
  // the Deadline: none yet, marching, knocked down, or it got through (reached your tower and was still standing at the end)
  let boss: Unit | null = null, bossState: "none" | "on" | "down" = "none";
  const ts = root.querySelector<HTMLElement>(".ts")!;
  ts.dataset.boss = "none";
  const timers: number[] = [];
  const next = dealer(deck, !!vs || o.seed != null);
  const C = gameColors();

  const banner = (text: string, kind: "good" | "bad" | "info" = "info") => {
    const b = root.querySelector<HTMLElement>("#tsBanner")!;
    b.textContent = text; b.dataset.k = kind; b.hidden = false;
    b.classList.remove("on"); void b.offsetWidth; b.classList.add("on");
    timers.push(window.setTimeout(() => { b.hidden = true; }, 1600));
  };
  const spawn = (side: 1 | -1, card: Card) => {
    if (card.speed === 0) { units.push({ side, card, x: side === 1 ? me.x + 130 : foe.x - 130, y: LANE, hp: card.hp, cd: 0, hit: 0, bob: 0 }); return; }
    for (let k = 0; k < (card.count || 1); k++) units.push({ side, card, x: side === 1 ? me.x + 40 + k * 14 : foe.x - 40 - k * 14, y: LANE + (rnd() * 2 - 1) * 46, hp: card.hp, cd: 0, hit: 0, bob: rnd() * 6 });
  };
  const q = panel(next, (good, streak) => {
    if (over) return;
    const spell = armed; armed = null;
    if (good) {
      ink = Math.min(10, ink + 2.2);
      fx.push({ kind: "text", x: me.x, y: 60, t: 0, text: "+2 ink", color: C.good });
      if (boss && boss.hp > 0) {
        boss.hp -= BOSS.hit; boss.hit = 1;
        fx.push({ kind: "text", x: boss.x, y: boss.y - 60, t: 0, text: `−${BOSS.hit}`, color: C.good });
        fx.push({ kind: "shot", x: me.x, y: LANE - 60, x2: boss.x, y2: boss.y - 10, t: 0, color: C.mark });
        if (streak % 3 !== 0 && !spell) banner("Your answer hits the Deadline!", "good");
      }
      if (spell) {
        for (const u of units) if (u.side === -1) { u.hp -= FLASH.units; u.hit = 1; }
        foe.hp -= FLASH.tower; foe.hit = 1;
        fx.push({ kind: "blast", x: W / 2, y: LANE, t: 0, color: C.good });
      }
      if (streak % 3 === 0) {
        banner(vs ? `Focus Blast! And a Golem marches on ${vs.them}.` : spell ? "Flash Card and a Focus Blast! Three in a row." : "Focus Blast! Three in a row.", "good");
        for (const u of units) if (u.side === -1) { u.hp -= 140; u.hit = 1; }
        fx.push({ kind: "blast", x: W / 2, y: LANE, t: 0, color: C.mark });
        vs?.strike();
      } else if (spell) banner("Flash Card! Your right answer hit the whole lane.", "good");
    } else {
      const c = pickFoe();
      spawn(-1, c);
      banner(spell ? `Wrong answer: the Flash Card fizzles, and the rival sends a free ${c.foeName}.` : `Wrong answer: the rival sends a free ${c.foeName}.`, "bad");
    }
    paintDeck();
    const [r, a] = q.tally(); vs?.tick({ score: r * 100, right: r, asked: a });
  });
  root.querySelector("#tsQ")!.appendChild(q.el);
  q.ask();

  const paintDeck = () => {
    root.querySelectorAll<HTMLElement>(".tsinkbar i").forEach((i, k) => i.style.setProperty("--f", String(Math.max(0, Math.min(1, ink - k)))));
    root.querySelector("#tsInk")!.textContent = String(Math.floor(ink));
    root.querySelectorAll<HTMLButtonElement>(".tscard").forEach(b => {
      const c = hand.find(c => c.id === b.dataset.c)!;
      const on = armed === c;
      b.disabled = over || (!on && (ink < c.cost || (!!c.spell && !!armed)));
      if (c.spell) { b.classList.toggle("armed", on); b.setAttribute("aria-pressed", String(on)); }
    });
  };
  const playCard = (c: Card) => {
    if (over || armed === c || ink < c.cost) return;
    if (c.spell) { if (armed) return; ink -= c.cost; armed = c; banner(`${c.name} ready: answer right to cast it.`, "info"); paintDeck(); return; }
    ink -= c.cost; spawn(1, c); paintDeck();
  };
  root.querySelectorAll<HTMLButtonElement>(".tscard").forEach(b => b.onclick = () => playCard(hand.find(c => c.id === b.dataset.c)!));

  const size = () => { const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.width * (H / W) * dpr); cv.style.height = `${r.width * (H / W)}px`; };
  size();
  const ro = new ResizeObserver(size); ro.observe(cv);

  const attack = (u: Unit, target: Unit | Tower, ranged: boolean) => {
    if (!u.card.dmg) return;
    target.hp -= u.card.dmg; target.hit = 1;
    if (ranged) fx.push({ kind: "shot", x: u.x, y: u.y - 8, x2: target.x, y2: "y" in target ? target.y - 8 : LANE - 40, t: 0, color: u.side === 1 ? C.me : C.foe });
  };
  const step = (dt: number) => {
    t += dt;
    const overtime = t > MATCH - OT;
    ink = Math.min(10, ink + dt / 3.2);
    foeInk = Math.min(10, foeInk + dt / (overtime ? 2.2 : 3.4));
    if (foeInk >= foeNext.cost) { foeInk -= foeNext.cost; spawn(-1, foeNext); foeNext = pickFoe(); }
    for (const u of units) {
      u.hit = Math.max(0, u.hit - dt * 4); u.cd -= dt;
      const enemyTower = u.side === 1 ? foe : me;
      const foes = u.card.towerOnly ? [] : units.filter(v => v.side !== u.side && v.hp > 0 && (v.x - u.x) * u.side > -12 && Math.abs(v.x - u.x) <= u.card.range + v.card.size * 0.4);
      const target = foes.sort((a, b) => Math.abs(a.x - u.x) - Math.abs(b.x - u.x))[0];
      const towerIn = Math.abs(enemyTower.x - u.x) <= u.card.range + 34;
      if (target || towerIn) { if (u.cd <= 0) { attack(u, target || enemyTower, u.card.range > 60); u.cd = u.card.rate; } }
      else if (u.card.speed) { u.x += u.side * u.card.speed * dt; u.bob += dt * 10; }
    }
    for (const tw of [me, foe]) {
      tw.hit = Math.max(0, tw.hit - dt * 4); tw.cd -= dt;
      const near = units.filter(v => v.side !== tw.side && v.hp > 0 && Math.abs(v.x - tw.x) < 190).sort((a, b) => Math.abs(a.x - tw.x) - Math.abs(b.x - tw.x))[0];
      if (near && tw.cd <= 0) { near.hp -= 30; near.hit = 1; tw.cd = 0.9; fx.push({ kind: "shot", x: tw.x, y: LANE - 60, x2: near.x, y2: near.y - 8, t: 0, color: tw.side === 1 ? C.me : C.foe }); }
    }
    if (!boss && bossState === "none" && overtime) {
      boss = { side: -1, card: deadline(bossSpeed(foe.x - 40 - (me.x + 74), OT)), x: foe.x - 40, y: LANE, hp: BOSS.hp, cd: 0, hit: 0, bob: 0 };
      units.push(boss); bossState = "on"; ts.dataset.boss = "on";
      root.querySelector<HTMLElement>("#tsBoss")!.hidden = false;
      banner("The last stretch: the Deadline marches on your tower. Right answers hit it.", "bad");
    }
    if (boss && boss.hp <= 0) {
      boss = null; bossState = "down"; ts.dataset.boss = "down";
      ink = Math.min(10, ink + BOSS.ink);
      banner(`You knocked down the Deadline! +${BOSS.ink} ink.`, "good");
      fx.push({ kind: "blast", x: W / 2, y: LANE, t: 0, color: C.good });
    }
    if (boss) root.querySelector<HTMLElement>(".tsbossbar i")!.style.setProperty("--f", String(Math.max(0, boss.hp / BOSS.hp)));
    else root.querySelector<HTMLElement>("#tsBoss")!.hidden = true;
    units = units.filter(u => { if (u.hp > 0) return true; fx.push({ kind: "pop", x: u.x, y: u.y, t: 0, color: u.side === 1 ? C.me : C.foe }); return false; });
    fx = fx.filter(f => (f.t += dt) < FX_LIFE[f.kind]);
    const left = Math.max(0, MATCH - t);
    root.querySelector("#tsClock")!.textContent = clock(left);
    root.querySelector("#tsClock")!.classList.toggle("ot", overtime);
    root.querySelector("#tsMe")!.textContent = `${Math.max(0, Math.round(100 * me.hp / me.max))}%`;
    root.querySelector("#tsFoe")!.textContent = `${Math.max(0, Math.round(100 * foe.hp / foe.max))}%`;
    paintDeck();
    if (me.hp <= 0 || foe.hp <= 0 || left <= 0) finish();
  };
  const still = reducedMotion();
  const draw = () => drawSiege(ctx, { W, H, lane: LANE, t, me, foe, units, fx, still }, C);
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!over) step(dt);
    draw();
    if (!over) raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  function finish() {
    if (over) return;
    over = true; q.hold(true); paintDeck(); draw();
    const won = foe.hp <= 0 ? true : me.hp <= 0 ? false : me.hp / me.max > foe.hp / foe.max ? true : me.hp / me.max < foe.hp / foe.max ? false : null;
    const [right, asked] = q.tally();
    const score = right * 100 + (won ? 1000 : 0) + Math.max(0, Math.round(me.hp / 4)) + (bossState === "down" ? BOSS.bonus : 0);
    timers.push(window.setTimeout(() => end({ score, won, right, asked, streak: q.best(), line: (bossState === "down" ? "You beat the Deadline. " : "") + (won ? (foe.hp <= 0 ? "You knocked down the rival tower." : "Time's up, and your tower stood taller.") : won === false ? (me.hp <= 0 ? "Your tower fell. More right answers means more ink." : "Time's up: the rival's tower stood taller.") : "Dead even. Rematch?") }), 900));
  }
  const onKey = (e: KeyboardEvent) => {
    if (q.key(e)) { e.preventDefault(); return; }
    const k = "qwer".indexOf(e.key.toLowerCase());
    if (k >= 0 && hand[k]) playCard(hand[k]);
  };
  addEventListener("keydown", onKey);
  paintDeck();
  return {
    stop: () => { over = true; cancelAnimationFrame(raf); ro.disconnect(); removeEventListener("keydown", onKey); timers.forEach(clearTimeout); q.destroy(); },
    hit: () => { if (over) return; const golem = CARDS[2]; spawn(-1, golem); banner(`${vs?.them || "Your rival"}'s streak sent a ${golem.foeName} your way!`, "bad"); }
  };
}

/* ======================================================================================================
   Fleet Hunt: two hidden fleets on 7×7 grids. Right answers are shots.
   ====================================================================================================== */
const N = 7, SHIPS = [4, 3, 3, 2], QUICK_FLEET = 60;
interface Board { ship: number[]; shot: number[]; sunk: Set<number>; spot: Set<number> } // ship: -1 or ship index per cell; shot: 0 none, 1 miss, 2 hit
function placeFleet(rnd: () => number = Math.random): Board {
  for (;;) {
    const ship = Array(N * N).fill(-1);
    let ok = true;
    SHIPS.forEach((len, s) => {
      if (!ok) return;
      for (let tries = 0; tries < 200; tries++) {
        const h = rnd() < 0.5, r = Math.floor(rnd() * (h ? N : N - len + 1)), c = Math.floor(rnd() * (h ? N - len + 1 : N));
        const cells = [...Array(len)].map((_, k) => (h ? r * N + c + k : (r + k) * N + c));
        if (cells.every(i => ship[i] === -1)) { cells.forEach(i => (ship[i] = s)); return; }
      }
      ok = false;
    });
    if (ok) return { ship, shot: Array(N * N).fill(0), sunk: new Set(), spot: new Set() };
  }
}
function fire(b: Board, i: number): "miss" | "hit" | "sunk" {
  if (b.ship[i] < 0) { b.shot[i] = 1; return "miss"; }
  b.shot[i] = 2;
  const s = b.ship[i];
  if (b.ship.every((v, k) => v !== s || b.shot[k] === 2)) { b.sunk.add(s); return "sunk"; }
  return "hit";
}
const allSunk = (b: Board) => b.sunk.size === SHIPS.length;
/** The cells of the 3×3 patch around `i` (fewer at an edge). */
export const patch = (i: number) => { const r = Math.floor(i / N), c = i % N, out: number[] = []; for (let a = r - 1; a <= r + 1; a++) for (let b = c - 1; b <= c + 1; b++) if (a >= 0 && a < N && b >= 0 && b < N) out.push(a * N + b); return out; };

function fleet(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const quick = !vs && o.mode === "quick", canSonar = !vs && !!o.unlocked?.has("sonar");
  const rnd = o.seed != null ? seeded(o.seed) : Math.random;
  const mine = placeFleet(rnd);
  let theirs = placeFleet(rnd);
  let shots = 0, phase: "ask" | "aim" | "rival" | "over" = "ask", turn = 0, sonar = false, sonarOffer = false, aim = 24, hits = 0, sinks = 0, torpedo = false, trail: number[] = [];
  const t0 = performance.now();
  const hunt: number[] = []; // the rival's follow-up targets after a hit
  const timers: number[] = [];
  root.innerHTML = `<div class="fh" data-mode="${quick ? "quick" : "full"}">
    <div class="fhstatus" id="fhStatus">Answer right to fire.</div>
    ${quick ? `<div class="fhquick"><span class="fhclock" id="fhClock">${clock(QUICK_FLEET)}</span><span class="fhscore"><b id="fhScore">0</b> pts</span></div>` : ""}
    <div class="fhboards">
      <div class="fhside"><h4>${vs ? esc(`${vs.them}'s waters`) : "Rival waters"} <small id="fhTheirs"></small></h4><div class="fhgrid aim" id="fhT" role="group" aria-label="The rival's grid"></div></div>
      <div class="fhside mine"><h4>Your fleet <small id="fhMine"></small></h4><div class="fhgrid" id="fhM" aria-label="Your grid"></div></div>
    </div>
    <div class="fhtools"><button class="btn small fhsonar" id="fhSonar" aria-pressed="false" hidden>📡 Sonar scan instead <kbd>S</kbd></button></div>
    <div id="fhQ"></div></div>`;
  const status = (s: string, k: "good" | "bad" | "info" = "info") => { const el = root.querySelector<HTMLElement>("#fhStatus")!; el.textContent = s; el.dataset.k = k; };
  const score = () => hits * 100 + sinks * 150;
  const cell = (b: Board, i: number, own: boolean) => {
    const st = b.shot[i], s = b.ship[i];
    const sunk = s >= 0 && b.sunk.has(s), spot = !own && !st && b.spot.has(i);
    const tk = own ? -1 : trail.indexOf(i);
    const cls = ["fhc", st === 1 ? "miss" : st === 2 ? (sunk ? "sunk" : "hit") : "", own && s >= 0 ? "ship" : "", spot ? "spot" : "", tk >= 0 ? "trail" : ""].filter(Boolean).join(" ");
    return `<button class="${cls}" data-i="${i}" ${tk >= 0 ? `style="--k:${tk}" ` : ""}${own || st || phase !== "aim" ? "disabled" : ""} aria-label="Row ${Math.floor(i / N) + 1}, column ${i % N + 1}${st === 1 ? ", miss" : st === 2 ? ", hit" : spot ? ", ship spotted" : ""}">${fleetMark(st === 2 ? (sunk ? "sunk" : "hit") : st === 1 ? "miss" : own && s >= 0 ? "ship" : "")}</button>`;
  };
  const paint = (focus = false) => {
    const had = !!root.querySelector("#fhT")?.contains(document.activeElement);
    root.querySelector("#fhT")!.innerHTML = theirs.shot.map((_, i) => cell(theirs, i, false)).join("");
    root.querySelector("#fhM")!.innerHTML = mine.shot.map((_, i) => cell(mine, i, true)).join("");
    root.querySelector("#fhT")!.classList.toggle("armed", phase === "aim");
    root.querySelector("#fhT")!.classList.toggle("sonar", phase === "aim" && sonar);
    root.querySelector("#fhT")!.classList.toggle("torpedo", phase === "aim" && torpedo && !sonar);
    root.querySelector("#fhTheirs")!.textContent = `${SHIPS.length - theirs.sunk.size} ships left`;
    root.querySelector("#fhMine")!.textContent = `${SHIPS.length - mine.sunk.size} ships left`;
    root.querySelectorAll<HTMLButtonElement>("#fhT .fhc").forEach(b => b.onclick = () => shoot(+b.dataset.i!));
    const sb = root.querySelector<HTMLButtonElement>("#fhSonar")!;
    sb.hidden = !(phase === "aim" && sonarOffer); sb.setAttribute("aria-pressed", String(sonar));
    if (quick) root.querySelector("#fhScore")!.textContent = score().toLocaleString();
    if (phase === "aim" && (focus || had)) aimAt(aim);
  };
  const dist = (a: number, b: number) => Math.abs(Math.floor(a / N) - Math.floor(b / N)) + Math.abs((a % N) - (b % N));
  /** Keyboard aim: focus the open square nearest `i`. */
  const aimAt = (i: number) => {
    if (theirs.shot[i]) { const open = theirs.shot.map((v, k) => (v ? -1 : k)).filter(k => k >= 0); i = open.sort((a, b) => dist(a, i) - dist(b, i))[0] ?? i; }
    aim = i;
    root.querySelector<HTMLButtonElement>(`#fhT .fhc[data-i="${i}"]`)?.focus({ preventScroll: true });
  };
  const q = panel(dealer(deck, !!vs || o.seed != null), (good, streak) => {
    if (phase !== "ask") return;
    const [r, a] = q.tally(); vs?.tick({ score: r * 100, right: r, asked: a });
    if (good && streak % 3 === 0) vs?.strike();
    if (good) {
      shots = streak % 3 === 0 ? 2 : 1;
      torpedo = streak % TORPEDO.every === 0;
      sonarOffer = shots === 2 && canSonar; sonar = false;
      phase = "aim"; q.hold(true); trail = [];
      status(torpedo ? `${streak} in a row: a torpedo! Pick a square: it runs right along that row until it meets a ship.${shots === 2 ? " Then a second shot." : ""}`
        : shots === 2 ? (sonarOffer ? "Three in a row: a double shot, or a sonar scan and one shot (S). Pick a square." : "Three in a row: double shot! Pick two squares.") : "Right! Pick a square in rival waters to fire.", "good");
      paint(true);
    } else {
      status("Wrong answer. The rival fires…", "bad");
      phase = "rival"; q.hold(true);
      timers.push(window.setTimeout(() => rivalTurn(), 900));
    }
  }, { auto: false });
  root.querySelector("#fhQ")!.appendChild(q.el);
  root.querySelector<HTMLButtonElement>("#fhSonar")!.onclick = () => { if (phase === "aim" && sonarOffer) { sonar = !sonar; status(sonar ? "Sonar ready: pick the middle of a 3×3 patch to scan." : "Double shot: pick two squares.", "good"); paint(true); } };

  function shoot(i: number) {
    if (phase !== "aim" || theirs.shot[i]) return;
    aim = i;
    if (sonar) {
      sonar = false; sonarOffer = false; shots--;
      const found = patch(i).filter(k => theirs.ship[k] >= 0 && !theirs.shot[k]);
      found.forEach(k => theirs.spot.add(k));
      status(found.length ? `Sonar: ${found.length} ship square${found.length === 1 ? "" : "s"} spotted. Now fire.` : "Sonar: nothing there. Now fire.", "good");
      paint(true); return;
    }
    // a torpedo fires at every square on its way and stops at the first ship
    const path = torpedo ? torpedoPath(theirs.ship, theirs.shot, i, N) : [i];
    const wasTorpedo = torpedo; torpedo = false; trail = wasTorpedo ? path : [];
    let r: ReturnType<typeof fire> = "miss";
    for (const k of path) r = fire(theirs, k);
    aim = path[path.length - 1];
    shots--; sonarOffer = false;
    if (r !== "miss") hits++;
    if (r === "sunk") sinks++;
    status(wasTorpedo ? (r === "sunk" ? "The torpedo sank a ship! 🔥" : r === "hit" ? `The torpedo ran ${path.length} square${path.length === 1 ? "" : "s"} and hit! 💥` : "The torpedo ran the row and found nothing.") : r === "sunk" ? "Sunk one of their ships! 🔥" : r === "hit" ? "Hit! 💥" : "Splash, a miss.", r === "miss" ? "info" : "good");
    if (allSunk(theirs)) {
      if (!quick) return finish(true);
      theirs = placeFleet(rnd); shots = 0;
      status("You sank the whole fleet! A new one sails in.", "good");
    }
    if (shots > 0) { paint(true); return; }
    turn++;
    phase = "rival"; paint();
    // the rival fires every third turn, so a run of right answers is how you pull ahead
    if (turn % 3 === 0) timers.push(window.setTimeout(() => { status("The rival fires its turn shot…", "info"); timers.push(window.setTimeout(rivalTurn, 700)); }, 700));
    else timers.push(window.setTimeout(nextQ, 800));
  }
  /** One shot at your fleet. */
  function rivalShot() {
    let i = -1;
    while (hunt.length && i < 0) { const h = hunt.shift()!; if (!mine.shot[h]) i = h; }
    if (i < 0) { const open = mine.shot.map((v, k) => (v ? -1 : k)).filter(k => k >= 0); i = open[Math.floor(rnd() * open.length)]; }
    const r = fire(mine, i);
    if (r === "hit") { const row = Math.floor(i / N), col = i % N; [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]].forEach(([a, b]) => { if (a >= 0 && a < N && b >= 0 && b < N) hunt.push(a * N + b); }); }
    return r;
  }
  function rivalTurn() {
    if (phase === "over") return;
    const r = rivalShot();
    status(r === "sunk" ? "The rival sank one of your ships." : r === "hit" ? "The rival hit your fleet." : "The rival missed.", r === "miss" ? "info" : "bad");
    paint();
    if (allSunk(mine)) return finish(false);
    timers.push(window.setTimeout(nextQ, 900));
  }
  function nextQ() { if (phase === "over") return; phase = "ask"; q.hold(false); q.ask(); paint(); }
  function finish(won: boolean | null) {
    if (phase === "over") return;
    phase = "over"; q.hold(true); paint();
    const [right, asked] = q.tally();
    if (quick) {
      status(won === false ? "Your fleet went down." : "Time's up!", won === false ? "bad" : "good");
      timers.push(window.setTimeout(() => end({ score: score(), won: null, right, asked, streak: q.best(), line: `${hits} hit${hits === 1 ? "" : "s"} and ${sinks} ship${sinks === 1 ? "" : "s"} sunk${won === false ? " before your fleet went down" : " in a minute"}.` }), 1100));
      return;
    }
    status(won ? "You sank their whole fleet!" : "Your fleet went down.", won ? "good" : "bad");
    const left = mine.ship.filter((s, i) => s >= 0 && mine.shot[i] !== 2).length;
    timers.push(window.setTimeout(() => end({ score: right * 100 + (won ? 1000 : 0) + left * 25, won, right, asked, streak: q.best(), line: won ? "Every rival ship is on the sea floor." : "They found your fleet first. Rematch?" }), 1100));
  }
  if (quick) timers.push(window.setInterval(() => {
    if (phase === "over") return;
    const left = QUICK_FLEET - (performance.now() - t0) / 1000;
    const c = root.querySelector<HTMLElement>("#fhClock")!;
    c.textContent = clock(left); c.classList.toggle("ot", left <= 10);
    if (left <= 0) finish(null);
  }, 250));
  const onKey = (e: KeyboardEvent) => {
    if (q.key(e)) { e.preventDefault(); return; }
    if (phase !== "aim") return;
    const d = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -N, ArrowDown: N } as Record<string, number>)[e.key];
    if (d) {
      e.preventDefault();
      // step that way to the next open square, staying on the grid
      let i = aim;
      for (;;) { const n = i + d; if (n < 0 || n >= N * N || (Math.abs(d) === 1 && Math.floor(n / N) !== Math.floor(i / N))) break; i = n; if (!theirs.shot[i]) break; }
      if (!theirs.shot[i]) aimAt(i);
    } else if (e.key.toLowerCase() === "s" && sonarOffer) { e.preventDefault(); root.querySelector<HTMLButtonElement>("#fhSonar")!.click(); }
  };
  addEventListener("keydown", onKey);
  q.ask(); paint();
  return {
    stop: () => { phase = "over"; removeEventListener("keydown", onKey); timers.forEach(t => { clearTimeout(t); clearInterval(t); }); q.destroy(); },
    hit: () => {
      if (phase === "over") return;
      const r = rivalShot();
      status(`${vs?.them || "Your rival"}'s streak fired at your fleet: ${r === "sunk" ? "a ship went down!" : r === "hit" ? "a hit." : "a miss."}`, r === "miss" ? "info" : "bad");
      paint();
      if (allSunk(mine)) finish(false);
    }
  };
}

/* ======================================================================================================
   Marker Rush: four answers fall down four lanes; catch the right one with your highlighter.
   ====================================================================================================== */
/** Seconds for answers to fall, by speed tier (a tier every 10 right). */
export const RUSH_TIERS = [8, 6.6, 5.4, 4.4, 3.6];
const BLITZ = 60;

function rush(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus, o: GameOpts = {}): Play {
  const mode = vs ? "hearts" : o.mode === "practice" ? "practice" : o.mode === "blitz" ? "blitz" : "hearts";
  const calm = mode === "practice", slow = reducedMotion() ? 2 : 0;
  const next = dealer(deck, !!vs || o.seed != null);
  // asked: answers given (the one falling counts once it lands)
  let run = 0, best = 0, hearts = 3, score = 0, combo = 1, right = 0, asked = 0, lane = 0, p = 0, tier = 0, cur: GameQ | null = null, gold = false, raf = 0, last = performance.now(), landing = false, over = false;
  // freezes: charges earned by five in a row; frozen: seconds the answers still hang in the air
  let freezes = 0, frozen = 0, healed = false;
  const t0 = performance.now();
  const T = () => (calm ? 12 : RUSH_TIERS[tier]) + slow;
  const timers: number[] = [];
  root.innerHTML = `<div class="mr" data-mode="${mode}">
    <div class="mrhud">${mode === "hearts" ? `<span class="mrhearts" id="mrHearts"></span>` : mode === "blitz" ? `<span class="mrclock" id="mrClock">${clock(BLITZ)}</span>` : `<span class="mrcalm">Calm practice</span>`}<span class="mrscore"><b id="mrScore">0</b> ${calm ? "right" : "pts"}</span>${calm ? "" : `<span class="mrcombo" id="mrCombo">×1</span><span class="mrtier" id="mrTier" data-tier="1">Speed 1</span>`}</div>
    <div class="mrnews" id="mrNews" aria-live="polite"></div>
    <p class="mrq" id="mrQ"></p>
    <div class="mrfield" id="mrField">${[0, 1, 2, 3].map(i => `<div class="mrlane" data-l="${i}"><div class="mrblock" id="mrB${i}"></div></div>`).join("")}<div class="mrcatch" id="mrCatch" aria-hidden="true">${rushCatcher()}</div></div>
    <div class="mrhelp"><span><kbd>←</kbd><kbd>→</kbd> or tap a lane to move</span>${calm ? "" : `<button class="btn mrfreeze" id="mrFreeze" data-n="0" disabled title="Five right in a row earns a freeze: the answers stop falling for ${RUSH_POWER.freezeSecs} seconds">${ic("snow")}Freeze <b id="mrFreezeN">0</b> <kbd>Z</kbd></button>`}<button class="btn" id="mrDrop">Drop now <kbd>Space</kbd></button>${calm ? `<button class="btn" id="mrDone">Finish <kbd>F</kbd></button>` : ""}</div></div>`;
  const field = root.querySelector<HTMLElement>("#mrField")!;
  const news = (t: string, k: "good" | "bad" | "gold") => { const n = root.querySelector<HTMLElement>("#mrNews")!; n.textContent = t; n.dataset.k = k; n.classList.remove("on"); void n.offsetWidth; n.classList.add("on"); };
  const hud = () => {
    const h = root.querySelector("#mrHearts"); if (h) h.innerHTML = [0, 1, 2].map(i => `<i class="${i < hearts ? "on" : ""}${healed && i === hearts - 1 ? " back" : ""}">♥</i>`).join("");
    healed = false;
    const fz = root.querySelector<HTMLButtonElement>("#mrFreeze");
    if (fz) { fz.dataset.n = String(freezes); fz.disabled = !freezes || frozen > 0 || landing || over; root.querySelector("#mrFreezeN")!.textContent = String(freezes); }
    field.classList.toggle("frozen", frozen > 0);
    root.querySelector("#mrScore")!.textContent = String(calm ? right : score);
    const c = root.querySelector<HTMLElement>("#mrCombo"); if (c) { c.textContent = `×${combo}`; c.classList.toggle("hot", combo >= 3); }
    const s = root.querySelector<HTMLElement>("#mrTier"); if (s) { s.textContent = `Speed ${tier + 1}`; s.dataset.tier = String(tier + 1); }
  };
  const setLane = (l: number) => { if (landing || over) return; lane = Math.max(0, Math.min(3, l)); field.style.setProperty("--lane", String(lane)); };
  const round = () => {
    if (over) return;
    cur = next(); p = 0; landing = false; frozen = 0; hud();
    gold = !calm && !vs && !!cur.course && !!o.weak?.has(cur.course);
    field.classList.toggle("gold", gold);
    if (gold) news("Golden answer: from a topic you find hard, worth double.", "gold");
    root.querySelector("#mrQ")!.textContent = cur.q;
    for (let i = 0; i < 4; i++) {
      const b = root.querySelector<HTMLElement>(`#mrB${i}`)!;
      b.className = "mrblock"; b.textContent = cur.choices[i] ?? ""; b.style.visibility = cur.choices[i] ? "visible" : "hidden";
    }
  };
  const finish = (line: string) => {
    if (over) return;
    over = true; landing = true;
    timers.push(window.setTimeout(() => end({ score: calm ? 0 : score, won: null, right, asked, streak: best, practice: calm || undefined, line }), calm ? 300 : 1300));
  };
  const land = () => {
    if (!cur || landing || over) return;
    landing = true; asked++;
    const good = cur.choices[lane] === cur.a;
    const bonus = Math.round((1 - p) * 60);
    root.querySelectorAll<HTMLElement>(".mrblock").forEach((b, i) => b.classList.add(cur!.choices[i] === cur!.a ? "right" : i === lane ? "wrong" : "gone"));
    field.classList.remove("good", "bad"); void field.offsetWidth; field.classList.add(good ? "good" : "bad");
    tellAnswer(cur, good);
    if (good) {
      right++; run++; best = Math.max(best, run);
      score += (100 * combo + bonus) * (gold ? 2 : 1); combo = Math.min(8, combo + 1);
      const t = Math.min(RUSH_TIERS.length - 1, Math.floor(right / 10));
      if (!calm && t > tier) { tier = t; news(`${right} right: speed ${tier + 1}!`, "good"); }
      if (run % 3 === 0) { vs?.strike(); if (vs) news(`Three in a row: ${vs.them}'s answers fall faster!`, "good"); }
      const won = calm ? { freeze: false, heart: false } : rushReward(run, mode === "hearts", hearts);
      if (won.heart) { hearts++; healed = true; news(`${run} in a row: a heart back!`, "good"); }
      else if (won.freeze && freezes < RUSH_POWER.freezeMax) { freezes++; news(`${run} in a row: a freeze. Press Z to stop the answers falling for ${RUSH_POWER.freezeSecs} seconds.`, "good"); }
    } else { if (mode === "hearts") hearts--; combo = 1; run = 0; }
    hud();
    vs?.tick({ score, right, asked });
    if (hearts <= 0) { finish(`You caught ${right} right answer${right === 1 ? "" : "s"} before running out of hearts.`); return; }
    timers.push(window.setTimeout(round, good ? 700 : 1500));
  };
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (mode === "blitz" && !over) {
      const left = BLITZ - (now - t0) / 1000;
      const c = root.querySelector<HTMLElement>("#mrClock")!; c.textContent = clock(left); c.classList.toggle("ot", left <= 10);
      if (left <= 0) finish(`${right} right answer${right === 1 ? "" : "s"} caught in a minute.`);
    }
    if (frozen > 0 && !landing && !over) { frozen = Math.max(0, frozen - dt); if (!frozen) hud(); }
    else if (!landing && !over && cur) { p = Math.min(1, p + dt / T()); field.style.setProperty("--p", String(p)); if (p >= 1) land(); }
    if (!over) raf = requestAnimationFrame(loop);
  };
  field.querySelectorAll<HTMLElement>(".mrlane").forEach(l => l.onclick = () => setLane(+l.dataset.l!));
  root.querySelector<HTMLButtonElement>("#mrDrop")!.onclick = () => { if (!landing && !over) { p = 1; field.style.setProperty("--p", "1"); land(); } };
  const freeze = () => { if (!freezes || frozen > 0 || landing || over || !cur) return; freezes--; frozen = RUSH_POWER.freezeSecs; news(`Frozen for ${RUSH_POWER.freezeSecs} seconds: take your time.`, "good"); hud(); };
  root.querySelector<HTMLButtonElement>("#mrFreeze")?.addEventListener("click", freeze);
  root.querySelector<HTMLButtonElement>("#mrDone")?.addEventListener("click", () => finish(right ? `${right} of ${asked} right, at your own pace.` : "A calm round. Come back any time."));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "a") { e.preventDefault(); setLane(lane - 1); }
    else if (e.key === "ArrowRight" || e.key === "d") { e.preventDefault(); setLane(lane + 1); }
    else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); setLane(+e.key - 1); }
    else if (e.key === " ") { e.preventDefault(); root.querySelector<HTMLButtonElement>("#mrDrop")!.click(); }
    else if (!calm && e.key.toLowerCase() === "z") { e.preventDefault(); freeze(); }
    else if (calm && e.key.toLowerCase() === "f") { e.preventDefault(); root.querySelector<HTMLButtonElement>("#mrDone")!.click(); }
  };
  addEventListener("keydown", onKey);
  hud(); setLane(1); round();
  raf = requestAnimationFrame(loop);
  return {
    stop: () => { over = true; cancelAnimationFrame(raf); removeEventListener("keydown", onKey); timers.forEach(clearTimeout); },
    hit: () => {
      if (over) return;
      // their streak: this answer drops faster and your combo resets
      p = Math.min(0.85, p + 0.3); combo = 1; hud();
      field.classList.remove("good", "bad"); void field.offsetWidth; field.classList.add("bad");
      news(`${vs?.them || "Your rival"}'s streak sped up your drop!`, "bad");
    }
  };
}
