import "./games.css";
import { dealer, type GameQ } from "./deck";
import { esc, reducedMotion } from "../util";

/* Three review games. In each one, answering a question from your markers is the move that matters: right answers
   power you up, wrong ones help the other side. Every question shown is one of yours (or the sample deck). */

export type GameId = "siege" | "fleet" | "rush";
export type End = (r: { score: number; won: boolean | null; right: number; asked: number; line: string }) => void;
/** Playing against a classmate (src/friends/vsgame.ts): the same questions in the same order, your running score as it
    changes, and every third right answer in a row sends trouble into their game (and theirs into yours, by `hit`). */
export interface Versus { them: string; tick(s: { score: number; right: number; asked: number }): void; strike(): void }
export interface Play { stop(): void; hit(): void }
type Game = (root: HTMLElement, deck: GameQ[], end: End, vs?: Versus) => Play;

/* Every answer given in any game, for the progress by topic (src/pro/stats.ts). */
let answerHook: ((q: GameQ, good: boolean) => void) | null = null;
export function onAnswers(fn: (q: GameQ, good: boolean) => void) { answerHook = fn; return () => { if (answerHook === fn) answerHook = null; }; }

export const GAMES: Record<GameId, { name: string; tag: string; how: string; icon: string; play: Game }> = {
  siege: { name: "Tower Siege", icon: "🏰", tag: "Lane battle", how: "Right answers fill your ink. Spend ink on cards to send units down the lane and knock down the rival tower. Three right in a row fires a Focus Blast. Wrong answers send the rival a free unit.", play: siege },
  fleet: { name: "Fleet Hunt", icon: "⚓", tag: "Grid hunt", how: "Answer right to fire a shot at the hidden fleet; three in a row gets you a double shot. Answer wrong and the rival fires at yours. Sink every ship first.", play: fleet },
  rush: { name: "Marker Rush", icon: "🖍️", tag: "Falling answers", how: "Four answers fall down four lanes. Move your highlighter under the right one before they land (← → or tap a lane, Space to drop early). Combos multiply your score; three misses and it's over.", play: rush }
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

/* ---------- the question panel every game uses ---------- */
interface Panel { el: HTMLElement; ask: () => void; hold: (on: boolean) => void; key: (e: KeyboardEvent) => boolean; streak: () => number; tally: () => [number, number]; destroy: () => void }
function panel(next: () => GameQ, onAnswer: (good: boolean, streak: number) => void, o: { auto?: boolean; compact?: boolean } = {}): Panel {
  const el = document.createElement("div");
  el.className = "gq" + (o.compact ? " compact" : "");
  let cur: GameQ | null = null, locked = false, held = false, streak = 0, right = 0, asked = 0;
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
    if (good) { streak++; right++; } else streak = 0;
    answerHook?.(cur, good);
    el.querySelectorAll<HTMLButtonElement>(".gqc").forEach((b, j) => {
      b.disabled = true;
      if (cur!.choices[j] === cur!.a) b.classList.add("right");
      else if (j === i) b.classList.add("wrong");
    });
    el.classList.remove("flash-good", "flash-bad"); void el.offsetWidth;
    el.classList.add(good ? "flash-good" : "flash-bad");
    onAnswer(good, streak);
    if (o.auto !== false) timers.push(window.setTimeout(ask, good ? 650 : 1500));
  };
  const ask = () => { cur = next(); locked = false; draw(); };
  return {
    el, ask, streak: () => streak, tally: () => [right, asked],
    hold: on => { held = on; el.classList.toggle("held", on); el.querySelectorAll<HTMLButtonElement>(".gqc").forEach(b => { if (!b.classList.contains("right") && !b.classList.contains("wrong")) b.disabled = on || locked; }); },
    key: e => { const n = Number(e.key); if (n >= 1 && n <= 4 && cur && n <= cur.choices.length && !locked && !held) { pick(n - 1); return true; } return false; },
    destroy: () => timers.forEach(clearTimeout)
  };
}

/* ======================================================================================================
   Tower Siege: a lane battle. Your tower on the left, the rival's on the right, units meet in the middle.
   ====================================================================================================== */
interface Card { id: string; name: string; icon: string; foe: string; foeName: string; cost: number; hp: number; dmg: number; rate: number; range: number; speed: number; size: number; count?: number; towerOnly?: boolean }
const CARDS: Card[] = [
  { id: "knight", name: "Pencil Knight", icon: "✏️", foe: "👻", foeName: "Blank", cost: 3, hp: 330, dmg: 44, rate: 0.9, range: 34, speed: 46, size: 42 },
  { id: "archer", name: "Highlighter Archer", icon: "🖍️", foe: "🦇", foeName: "Doubt Bat", cost: 3, hp: 150, dmg: 32, rate: 1, range: 130, speed: 38, size: 40 },
  { id: "golem", name: "Eraser Golem", icon: "🧽", foe: "🗿", foeName: "Cram Golem", cost: 5, hp: 980, dmg: 85, rate: 1.4, range: 34, speed: 23, size: 56, towerOnly: true },
  { id: "swarm", name: "Sticky Swarm", icon: "📒", foe: "🐜", foeName: "Distractions", cost: 2, hp: 72, dmg: 17, rate: 0.6, range: 26, speed: 64, size: 30, count: 3 }
];
interface Unit { side: 1 | -1; card: Card; x: number; y: number; hp: number; cd: number; hit: number; bob: number }
interface Tower { side: 1 | -1; x: number; hp: number; max: number; cd: number; hit: number }
interface Fx { x: number; y: number; t: number; text?: string; color: string; x2?: number; y2?: number; kind: "pop" | "shot" | "text" | "blast" }

function siege(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus): Play {
  const W = 1000, H = 300, LANE = 150, MATCH = 150;
  root.innerHTML = `<div class="ts">
    <div class="tshud"><span class="tsside me">🏰 You <b id="tsMe">100%</b></span><span class="tsclock" id="tsClock">2:30</span><span class="tsside foe"><b id="tsFoe">100%</b> ${vs ? esc(`${vs.them}'s side`) : "Rival"} 🏯</span></div>
    <div class="tsfield"><canvas id="tsCv" aria-label="The battle lane"></canvas><div class="tsbanner" id="tsBanner" hidden></div></div>
    <div class="tsdeck"><div class="tsink" aria-label="Ink"><span class="tsinkl">Ink</span><div class="tsinkbar">${[...Array(10)].map(() => "<i></i>").join("")}</div><b id="tsInk">4</b></div>
      <div class="tscards">${CARDS.map(c => `<button class="tscard" data-c="${c.id}" title="${esc(c.name)}: costs ${c.cost} ink"><span class="ico">${c.icon}</span><span class="nm">${esc(c.name)}</span><span class="cost">${c.cost}</span></button>`).join("")}</div></div>
    <div id="tsQ"></div></div>`;
  const cv = root.querySelector<HTMLCanvasElement>("#tsCv")!, ctx = cv.getContext("2d")!;
  const me: Tower = { side: 1, x: 70, hp: 1800, max: 1800, cd: 0, hit: 0 }, foe: Tower = { side: -1, x: W - 70, hp: 1800, max: 1800, cd: 0, hit: 0 };
  let units: Unit[] = [], fx: Fx[] = [], ink = 4, foeInk = 3, t = 0, last = performance.now(), raf = 0, over = false, foeNext = CARDS[Math.floor(Math.random() * 4)];
  const timers: number[] = [];
  const next = dealer(deck, !!vs);
  const css = getComputedStyle(document.documentElement);
  const col = (v: string, d: string) => css.getPropertyValue(v).trim() || d;
  const C = { me: col("--g5", "#3A86FF"), foe: col("--g1", "#FF5A5F"), good: col("--good", "#12B679"), ink: col("--ink", "#1D1B2E"), line: col("--line", "#E7E6EF"), mark: col("--mark", "#FFB800") };

  const banner = (text: string, kind: "good" | "bad" | "info" = "info") => {
    const b = root.querySelector<HTMLElement>("#tsBanner")!;
    b.textContent = text; b.dataset.k = kind; b.hidden = false;
    b.classList.remove("on"); void b.offsetWidth; b.classList.add("on");
    timers.push(window.setTimeout(() => { b.hidden = true; }, 1600));
  };
  const spawn = (side: 1 | -1, card: Card) => {
    for (let k = 0; k < (card.count || 1); k++) units.push({ side, card, x: side === 1 ? me.x + 40 + k * 14 : foe.x - 40 - k * 14, y: LANE + (Math.random() * 2 - 1) * 46, hp: card.hp, cd: 0, hit: 0, bob: Math.random() * 6 });
  };
  const q = panel(next, (good, streak) => {
    if (over) return;
    if (good) {
      ink = Math.min(10, ink + 2.2);
      fx.push({ kind: "text", x: me.x, y: 60, t: 0, text: "+2 ink", color: C.good });
      if (streak % 3 === 0) {
        banner(vs ? `Focus Blast! And a Golem marches on ${vs.them}.` : "Focus Blast! Three in a row.", "good");
        for (const u of units) if (u.side === -1) { u.hp -= 140; u.hit = 1; }
        fx.push({ kind: "blast", x: W / 2, y: LANE, t: 0, color: C.mark });
        vs?.strike();
      }
    } else {
      const c = CARDS[Math.floor(Math.random() * CARDS.length)];
      spawn(-1, c);
      banner(`Wrong answer: the rival sends a free ${c.foeName}.`, "bad");
    }
    paintDeck();
    const [r, a] = q.tally(); vs?.tick({ score: r * 100, right: r, asked: a });
  });
  root.querySelector("#tsQ")!.appendChild(q.el);
  q.ask();

  const paintDeck = () => {
    root.querySelectorAll<HTMLElement>(".tsinkbar i").forEach((i, k) => i.style.setProperty("--f", String(Math.max(0, Math.min(1, ink - k)))));
    root.querySelector("#tsInk")!.textContent = String(Math.floor(ink));
    root.querySelectorAll<HTMLButtonElement>(".tscard").forEach(b => { const c = CARDS.find(c => c.id === b.dataset.c)!; b.disabled = over || ink < c.cost; });
  };
  root.querySelectorAll<HTMLButtonElement>(".tscard").forEach(b => b.onclick = () => {
    const c = CARDS.find(c => c.id === b.dataset.c)!;
    if (over || ink < c.cost) return;
    ink -= c.cost; spawn(1, c); paintDeck();
  });

  const size = () => { const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.width * (H / W) * dpr); cv.style.height = `${r.width * (H / W)}px`; };
  size();
  const ro = new ResizeObserver(size); ro.observe(cv);

  const attack = (u: Unit, target: Unit | Tower, ranged: boolean) => {
    target.hp -= u.card.dmg; target.hit = 1;
    if (ranged) fx.push({ kind: "shot", x: u.x, y: u.y - 8, x2: target.x, y2: "y" in target ? target.y - 8 : LANE - 40, t: 0, color: u.side === 1 ? C.me : C.foe });
  };
  const step = (dt: number) => {
    t += dt;
    const overtime = t > MATCH - 45;
    ink = Math.min(10, ink + dt / 3.2);
    foeInk = Math.min(10, foeInk + dt / (overtime ? 2.2 : 3.4));
    if (foeInk >= foeNext.cost) { foeInk -= foeNext.cost; spawn(-1, foeNext); foeNext = CARDS[Math.floor(Math.random() * 4)]; }
    for (const u of units) {
      u.hit = Math.max(0, u.hit - dt * 4); u.cd -= dt;
      const enemyTower = u.side === 1 ? foe : me;
      const foes = u.card.towerOnly ? [] : units.filter(v => v.side !== u.side && v.hp > 0 && (v.x - u.x) * u.side > -12 && Math.abs(v.x - u.x) <= u.card.range + v.card.size * 0.4);
      const target = foes.sort((a, b) => Math.abs(a.x - u.x) - Math.abs(b.x - u.x))[0];
      const towerIn = Math.abs(enemyTower.x - u.x) <= u.card.range + 34;
      if (target || towerIn) { if (u.cd <= 0) { attack(u, target || enemyTower, u.card.range > 60); u.cd = u.card.rate; } }
      else { u.x += u.side * u.card.speed * dt; u.bob += dt * 10; }
    }
    for (const tw of [me, foe]) {
      tw.hit = Math.max(0, tw.hit - dt * 4); tw.cd -= dt;
      const near = units.filter(v => v.side !== tw.side && v.hp > 0 && Math.abs(v.x - tw.x) < 190).sort((a, b) => Math.abs(a.x - tw.x) - Math.abs(b.x - tw.x))[0];
      if (near && tw.cd <= 0) { near.hp -= 30; near.hit = 1; tw.cd = 0.9; fx.push({ kind: "shot", x: tw.x, y: LANE - 60, x2: near.x, y2: near.y - 8, t: 0, color: tw.side === 1 ? C.me : C.foe }); }
    }
    units = units.filter(u => { if (u.hp > 0) return true; fx.push({ kind: "pop", x: u.x, y: u.y, t: 0, color: u.side === 1 ? C.me : C.foe }); return false; });
    fx = fx.filter(f => (f.t += dt) < (f.kind === "text" ? 1.1 : f.kind === "blast" ? 0.7 : 0.35));
    const left = Math.max(0, MATCH - t);
    root.querySelector("#tsClock")!.textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`;
    root.querySelector("#tsClock")!.classList.toggle("ot", overtime);
    root.querySelector("#tsMe")!.textContent = `${Math.max(0, Math.round(100 * me.hp / me.max))}%`;
    root.querySelector("#tsFoe")!.textContent = `${Math.max(0, Math.round(100 * foe.hp / foe.max))}%`;
    paintDeck();
    if (me.hp <= 0 || foe.hp <= 0 || left <= 0) finish();
  };
  const draw = () => {
    const s = cv.width / W;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // the lane
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, C.me + "33"); g.addColorStop(0.5, C.line + "55"); g.addColorStop(1, C.foe + "33");
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(20, LANE - 70, W - 40, 140, 70); ctx.fill();
    ctx.setLineDash([10, 14]); ctx.strokeStyle = C.line; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(W / 2, LANE - 80); ctx.lineTo(W / 2, LANE + 80); ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    // towers
    for (const tw of [me, foe]) {
      const shake = tw.hit * 4 * Math.sin(t * 60);
      ctx.font = `92px system-ui, "Apple Color Emoji", "Segoe UI Emoji"`; ctx.fillStyle = "#000";
      ctx.globalAlpha = tw.hp > 0 ? 1 : 0.3;
      ctx.fillText(tw.side === 1 ? "🏰" : "🏯", tw.x + shake, LANE - 22);
      ctx.globalAlpha = 1;
      bar(tw.x - 50, LANE - 92, 100, 10, tw.hp / tw.max, tw.side === 1 ? C.me : C.foe);
    }
    // units, back to front
    for (const u of [...units].sort((a, b) => a.y - b.y)) {
      const r = u.card.size;
      ctx.fillStyle = (u.side === 1 ? C.me : C.foe) + "40";
      ctx.beginPath(); ctx.ellipse(u.x, u.y + r * 0.45, r * 0.55, r * 0.18, 0, 0, Math.PI * 2); ctx.fill();
      ctx.font = `${r}px system-ui, "Apple Color Emoji", "Segoe UI Emoji"`;
      ctx.fillStyle = "#000"; // emoji take their transparency from the fill, so draw them with a solid one
      ctx.save(); ctx.translate(u.x, u.y - Math.abs(Math.sin(u.bob)) * 3); if (u.side === -1) ctx.scale(-1, 1);
      if (u.hit) { ctx.shadowColor = "#fff"; ctx.shadowBlur = 14 * u.hit; }
      ctx.fillText(u.side === 1 ? u.card.icon : u.card.foe, 0, 0); ctx.restore();
      bar(u.x - r * 0.45, u.y - r * 0.85, r * 0.9, 4, u.hp / u.card.hp, u.side === 1 ? C.me : C.foe);
    }
    for (const f of fx) {
      if (f.kind === "shot") { ctx.strokeStyle = f.color; ctx.lineWidth = 3; ctx.globalAlpha = 1 - f.t / 0.35; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + (f.x2! - f.x) * Math.min(1, f.t / 0.15), f.y + (f.y2! - f.y) * Math.min(1, f.t / 0.15)); ctx.stroke(); }
      if (f.kind === "pop") { ctx.globalAlpha = 1 - f.t / 0.35; ctx.fillStyle = f.color; for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.beginPath(); ctx.arc(f.x + Math.cos(a) * f.t * 90, f.y + Math.sin(a) * f.t * 90, 4, 0, Math.PI * 2); ctx.fill(); } }
      if (f.kind === "text") { ctx.globalAlpha = 1 - f.t / 1.1; ctx.fillStyle = f.color; ctx.font = "700 22px system-ui"; ctx.fillText(f.text!, f.x, f.y - f.t * 30); }
      if (f.kind === "blast") { ctx.globalAlpha = 0.5 * (1 - f.t / 0.7); ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(W * 0.75, f.y, 40 + f.t * 700, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
  };
  function bar(x: number, y: number, w: number, h: number, p: number, c: string) {
    ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
    ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w * Math.max(0, Math.min(1, p))), h, h / 2); ctx.fill();
  }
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
    const score = right * 100 + (won ? 1000 : 0) + Math.max(0, Math.round(me.hp / 4));
    timers.push(window.setTimeout(() => end({ score, won, right, asked, line: won ? (foe.hp <= 0 ? "You knocked down the rival tower." : "Time's up, and your tower stood taller.") : won === false ? (me.hp <= 0 ? "Your tower fell. More right answers means more ink." : "Time's up: the rival's tower stood taller.") : "Dead even. Rematch?" }), 900));
  }
  const onKey = (e: KeyboardEvent) => {
    if (q.key(e)) { e.preventDefault(); return; }
    const k = "qwer".indexOf(e.key.toLowerCase());
    if (k >= 0) root.querySelectorAll<HTMLButtonElement>(".tscard")[k]?.click();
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
const N = 7, SHIPS = [4, 3, 3, 2];
interface Board { ship: number[]; shot: number[]; sunk: Set<number> } // ship: -1 or ship index per cell; shot: 0 none, 1 miss, 2 hit
function placeFleet(): Board {
  for (;;) {
    const ship = Array(N * N).fill(-1);
    let ok = true;
    SHIPS.forEach((len, s) => {
      if (!ok) return;
      for (let tries = 0; tries < 200; tries++) {
        const h = Math.random() < 0.5, r = Math.floor(Math.random() * (h ? N : N - len + 1)), c = Math.floor(Math.random() * (h ? N - len + 1 : N));
        const cells = [...Array(len)].map((_, k) => (h ? r * N + c + k : (r + k) * N + c));
        if (cells.every(i => ship[i] === -1)) { cells.forEach(i => (ship[i] = s)); return; }
      }
      ok = false;
    });
    if (ok) return { ship, shot: Array(N * N).fill(0), sunk: new Set() };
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

function fleet(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus): Play {
  const mine = placeFleet(), theirs = placeFleet();
  let shots = 0, phase: "ask" | "aim" | "rival" | "over" = "ask", turn = 0;
  const hunt: number[] = []; // the rival's follow-up targets after a hit
  const timers: number[] = [];
  root.innerHTML = `<div class="fh">
    <div class="fhstatus" id="fhStatus">Answer right to fire.</div>
    <div class="fhboards">
      <div class="fhside"><h4>${vs ? esc(`${vs.them}'s waters`) : "Rival waters"} <small id="fhTheirs"></small></h4><div class="fhgrid aim" id="fhT" role="grid" aria-label="The rival's grid"></div></div>
      <div class="fhside mine"><h4>Your fleet <small id="fhMine"></small></h4><div class="fhgrid" id="fhM" aria-label="Your grid"></div></div>
    </div>
    <div id="fhQ"></div></div>`;
  const status = (s: string, k: "good" | "bad" | "info" = "info") => { const el = root.querySelector<HTMLElement>("#fhStatus")!; el.textContent = s; el.dataset.k = k; };
  const cell = (b: Board, i: number, own: boolean) => {
    const st = b.shot[i], s = b.ship[i];
    const sunk = s >= 0 && b.sunk.has(s);
    const cls = ["fhc", st === 1 ? "miss" : st === 2 ? (sunk ? "sunk" : "hit") : "", own && s >= 0 ? "ship" : ""].join(" ");
    return `<button class="${cls}" data-i="${i}" ${own || st || phase !== "aim" ? "disabled" : ""} aria-label="Row ${Math.floor(i / N) + 1}, column ${i % N + 1}${st === 1 ? ", miss" : st === 2 ? ", hit" : ""}">${st === 2 ? (sunk ? "🔥" : "💥") : st === 1 ? "<i></i>" : own && s >= 0 ? "<u></u>" : ""}</button>`;
  };
  const paint = () => {
    root.querySelector("#fhT")!.innerHTML = theirs.shot.map((_, i) => cell(theirs, i, false)).join("");
    root.querySelector("#fhM")!.innerHTML = mine.shot.map((_, i) => cell(mine, i, true)).join("");
    root.querySelector("#fhT")!.classList.toggle("armed", phase === "aim");
    root.querySelector("#fhTheirs")!.textContent = `${SHIPS.length - theirs.sunk.size} ships left`;
    root.querySelector("#fhMine")!.textContent = `${SHIPS.length - mine.sunk.size} ships left`;
    root.querySelectorAll<HTMLButtonElement>("#fhT .fhc").forEach(b => b.onclick = () => shoot(+b.dataset.i!));
  };
  const q = panel(dealer(deck, !!vs), (good, streak) => {
    if (phase !== "ask") return;
    const [r, a] = q.tally(); vs?.tick({ score: r * 100, right: r, asked: a });
    if (good && streak % 3 === 0) vs?.strike();
    if (good) {
      shots = streak % 3 === 0 ? 2 : 1;
      phase = "aim"; q.hold(true);
      status(shots === 2 ? "Three in a row: double shot! Pick two squares." : "Right! Pick a square in rival waters to fire.", "good");
      paint();
    } else {
      status("Wrong answer. The rival fires…", "bad");
      phase = "rival"; q.hold(true);
      timers.push(window.setTimeout(() => rivalTurn(), 900));
    }
  }, { auto: false });
  root.querySelector("#fhQ")!.appendChild(q.el);

  function shoot(i: number) {
    if (phase !== "aim" || theirs.shot[i]) return;
    const r = fire(theirs, i);
    shots--;
    status(r === "sunk" ? "Sunk one of their ships! 🔥" : r === "hit" ? "Hit! 💥" : "Splash, a miss.", r === "miss" ? "info" : "good");
    if (allSunk(theirs)) return finish(true);
    if (shots > 0) { paint(); return; }
    turn++;
    phase = "rival"; paint();
    // the rival fires every third turn, so a run of right answers is how you pull ahead
    if (turn % 3 === 0) timers.push(window.setTimeout(() => { status("The rival fires its turn shot…", "info"); timers.push(window.setTimeout(rivalTurn, 700)); }, 700));
    else timers.push(window.setTimeout(nextQ, 800));
  }
  /** One shot at your fleet. Returns false once it's all sunk. */
  function rivalShot() {
    let i = -1;
    while (hunt.length && i < 0) { const h = hunt.shift()!; if (!mine.shot[h]) i = h; }
    if (i < 0) { const open = mine.shot.map((v, k) => (v ? -1 : k)).filter(k => k >= 0); i = open[Math.floor(Math.random() * open.length)]; }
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
  function finish(won: boolean) {
    phase = "over"; q.hold(true); paint();
    status(won ? "You sank their whole fleet!" : "Your fleet went down.", won ? "good" : "bad");
    const [right, asked] = q.tally();
    const left = mine.ship.filter((s, i) => s >= 0 && mine.shot[i] !== 2).length;
    timers.push(window.setTimeout(() => end({ score: right * 100 + (won ? 1000 : 0) + left * 25, won, right, asked, line: won ? "Every rival ship is on the sea floor." : "They found your fleet first. Rematch?" }), 1100));
  }
  const onKey = (e: KeyboardEvent) => { if (q.key(e)) e.preventDefault(); };
  addEventListener("keydown", onKey);
  q.ask(); paint();
  return {
    stop: () => { phase = "over"; removeEventListener("keydown", onKey); timers.forEach(clearTimeout); q.destroy(); },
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
function rush(root: HTMLElement, deck: GameQ[], end: End, vs?: Versus): Play {
  const next = dealer(deck, !!vs);
  let run = 0, hearts = 3, score = 0, combo = 1, right = 0, asked = 0, lane = 0, p = 0, T = 8, cur: GameQ | null = null, raf = 0, last = performance.now(), landing = false, over = false;
  const timers: number[] = [];
  root.innerHTML = `<div class="mr">
    <div class="mrhud"><span class="mrhearts" id="mrHearts"></span><span class="mrscore"><b id="mrScore">0</b> pts</span><span class="mrcombo" id="mrCombo">×1</span></div>
    <div class="mrnews" id="mrNews" aria-live="polite"></div>
    <p class="mrq" id="mrQ"></p>
    <div class="mrfield" id="mrField">${[0, 1, 2, 3].map(i => `<div class="mrlane" data-l="${i}"><div class="mrblock" id="mrB${i}"></div></div>`).join("")}<div class="mrcatch" id="mrCatch" aria-hidden="true"><span>🖍️</span></div></div>
    <div class="mrhelp"><span><kbd>←</kbd><kbd>→</kbd> or tap a lane to move</span><button class="btn" id="mrDrop">Drop now <kbd>Space</kbd></button></div></div>`;
  const field = root.querySelector<HTMLElement>("#mrField")!;
  const news = (t: string, good: boolean) => { const n = root.querySelector<HTMLElement>("#mrNews")!; n.textContent = t; n.dataset.k = good ? "good" : "bad"; n.classList.remove("on"); void n.offsetWidth; n.classList.add("on"); };
  const hud = () => {
    root.querySelector("#mrHearts")!.innerHTML = [0, 1, 2].map(i => `<i class="${i < hearts ? "on" : ""}">♥</i>`).join("");
    root.querySelector("#mrScore")!.textContent = String(score);
    const c = root.querySelector<HTMLElement>("#mrCombo")!; c.textContent = `×${combo}`; c.classList.toggle("hot", combo >= 3);
  };
  const setLane = (l: number) => { if (landing || over) return; lane = Math.max(0, Math.min(3, l)); field.style.setProperty("--lane", String(lane)); };
  const round = () => {
    cur = next(); asked++; p = 0; landing = false;
    root.querySelector("#mrQ")!.textContent = cur.q;
    for (let i = 0; i < 4; i++) {
      const b = root.querySelector<HTMLElement>(`#mrB${i}`)!;
      b.className = "mrblock"; b.textContent = cur.choices[i] ?? ""; b.style.visibility = cur.choices[i] ? "visible" : "hidden";
    }
  };
  const land = () => {
    if (!cur || landing) return;
    landing = true;
    const good = cur.choices[lane] === cur.a;
    const bonus = Math.round((1 - p) * 60);
    root.querySelectorAll<HTMLElement>(".mrblock").forEach((b, i) => b.classList.add(cur!.choices[i] === cur!.a ? "right" : i === lane ? "wrong" : "gone"));
    field.classList.remove("good", "bad"); void field.offsetWidth; field.classList.add(good ? "good" : "bad");
    answerHook?.(cur, good);
    if (good) { right++; run++; score += 100 * combo + bonus; combo = Math.min(8, combo + 1); T = Math.max(3.4, T - 0.4); if (run % 3 === 0) { vs?.strike(); if (vs) news(`Three in a row: ${vs.them}'s answers fall faster!`, true); } }
    else { hearts--; combo = 1; run = 0; }
    hud();
    vs?.tick({ score, right, asked });
    if (hearts <= 0) { over = true; timers.push(window.setTimeout(() => end({ score, won: null, right, asked, line: `You caught ${right} right answer${right === 1 ? "" : "s"} before running out of hearts.` }), 1300)); return; }
    timers.push(window.setTimeout(round, good ? 700 : 1500));
  };
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!landing && !over && cur) { p = Math.min(1, p + dt / T); field.style.setProperty("--p", String(p)); if (p >= 1) land(); }
    if (!over) raf = requestAnimationFrame(loop);
  };
  field.querySelectorAll<HTMLElement>(".mrlane").forEach(l => l.onclick = () => setLane(+l.dataset.l!));
  root.querySelector<HTMLButtonElement>("#mrDrop")!.onclick = () => { if (!landing) { p = 1; field.style.setProperty("--p", "1"); land(); } };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "a") { e.preventDefault(); setLane(lane - 1); }
    else if (e.key === "ArrowRight" || e.key === "d") { e.preventDefault(); setLane(lane + 1); }
    else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); setLane(+e.key - 1); }
    else if (e.key === " ") { e.preventDefault(); root.querySelector<HTMLButtonElement>("#mrDrop")!.click(); }
  };
  addEventListener("keydown", onKey);
  if (reducedMotion()) T = 10;
  hud(); setLane(1); round();
  raf = requestAnimationFrame(loop);
  return {
    stop: () => { over = true; cancelAnimationFrame(raf); removeEventListener("keydown", onKey); timers.forEach(clearTimeout); },
    hit: () => {
      if (over) return;
      // their streak: this answer drops faster and your combo resets
      p = Math.min(0.85, p + 0.3); combo = 1; T = Math.max(3.4, T - 0.6); hud();
      field.classList.remove("good", "bad"); void field.offsetWidth; field.classList.add("bad");
      news(`${vs?.them || "Your rival"}'s streak sped up your drop!`, false);
    }
  };
}
