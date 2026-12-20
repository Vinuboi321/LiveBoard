import type { GameId, SiegeFx, SiegeTower, SiegeUnit } from "./games";

/* The look of the review games that lives in code rather than CSS: Tower Siege's canvas (lane, towers, units, effects),
   the marks inside Fleet Hunt's cells, Marker Rush's highlighter and each game card's art on the games tab. Game logic
   (games.ts, pro.ts) calls these and never draws a pixel itself, so the art can be redrawn here without touching the
   rules. Everything else about a game's look is in games.css / pro.css, hooked on the markup documented at the top of
   games.ts. With reduced motion on (`still`), nothing shakes, bobs or sweeps; changes still show, held in place. */

export interface GameColors { me: string; foe: string; good: string; ink: string; line: string; mark: string }

/** The palette for canvas drawing, read from the app's CSS custom properties (so themes and dark mode follow). */
export function gameColors(): GameColors {
  const css = getComputedStyle(document.documentElement);
  const col = (v: string, d: string) => css.getPropertyValue(v).trim() || d;
  return {
    me: col("--g5", "#3A86FF"), foe: col("--g1", "#FF5A5F"),
    good: col("--good", "#12B679"), ink: col("--ink", "#1D1B2E"),
    line: col("--line", "#E7E6EF"), mark: col("--mark", "#FFB800")
  };
}

/* ---------- Tower Siege (canvas, in a W×H world scaled to the canvas width) ---------- */

/** Everything on the field at one moment. `t`: seconds since the match began. `lane`: the lane's centre line (y).
    `still`: the player asked for reduced motion. */
export interface SiegeScene { W: number; H: number; lane: number; t: number; me: SiegeTower; foe: SiegeTower; units: SiegeUnit[]; fx: SiegeFx[]; still?: boolean }

type Pen = CanvasRenderingContext2D;
const edge = "#252644";
const paths = new Map<string, Path2D>();
function shape(ctx: Pen, d: string, fill: string, outline = 0) {
  let path = paths.get(d);
  if (!path) { path = new Path2D(d); paths.set(d, path); }
  ctx.fillStyle = fill; ctx.fill(path);
  if (outline) { ctx.strokeStyle = edge; ctx.lineWidth = outline; ctx.stroke(path); }
}
function box(ctx: Pen, x: number, y: number, w: number, h: number, radius: number, color: string) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fill();
}
function oval(ctx: Pen, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI); ctx.fill();
}

/** Draw in world coordinates. The game's positions and hit timers stay untouched. */
export function drawSiege(ctx: CanvasRenderingContext2D, s: SiegeScene, C: GameColors) {
  const k = ctx.canvas.width / s.W;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, s.W, s.H);
  ctx.save();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  drawLane(ctx, s.W, s.lane, C, s.still ? 0 : s.t);
  for (const tw of [s.me, s.foe]) drawTower(ctx, tw, s.still ? 0 : s.t, s.lane, C);
  for (const u of [...s.units].sort((a, b) => a.y - b.y)) drawUnit(ctx, s.still ? { ...u, bob: 0 } : u, C);
  for (const f of s.fx) drawFx(ctx, f, s.W, C, s.still);
  ctx.restore();
}

/** A river divides the two camps. The plank bridge marks the halfway line. */
export function drawLane(ctx: CanvasRenderingContext2D, W: number, lane: number, C: GameColors, t = 0) {
  ctx.save();
  ctx.scale(W / 1000, lane / 150);
  // Translucent washes let the theme's paper show through.
  ctx.globalAlpha = .17;
  box(ctx, 0, 0, 1000, 300, 0, C.me);
  const sky = ctx.createLinearGradient(0, 0, 0, 108);
  sky.addColorStop(0, C.me); sky.addColorStop(1, "#ffe0ad");
  ctx.globalAlpha = .52; ctx.fillStyle = sky; ctx.fillRect(0, 0, 1000, 110);
  ctx.globalAlpha = .24;
  for (const r of [47, 37]) oval(ctx, 704, 50, r, r, "#fff2ac");
  ctx.globalAlpha = .92;
  oval(ctx, 704, 50, 29, 29, C.mark);
  ctx.globalAlpha = .5;
  for (const base of [193, 624, 815]) {
    const x = base + 32 * Math.sin(t * .26 + base);
    oval(ctx, x, 39, 24, 13, "#fff"); oval(ctx, x + 24, 45, 22, 7, "#fff");
    oval(ctx, x - 19, 44, 23, 8, "#fff");
  }
  ctx.globalAlpha = .29;
  shape(ctx, "M114 99L230 36 268 52 325 9 407 70 478 39 551 82 643 31 764 90Z", edge);
  shape(ctx, "M268 52L325 9 381 51 333 32 343 46 317 27Z M609 50L643 31 699 58 649 44 632 53 638 39Z", "#fff");
  ctx.globalAlpha = .38;
  shape(ctx, "M0 85 Q145 5 288 64 T560 57 T840 78 L1000 44 V300 H0Z", C.good);
  shape(ctx, "M0 100 Q110 120 285 79 T600 90 T915 70 L1000 76 V300 H0Z", C.good);
  ctx.globalAlpha = .65;
  shape(ctx, "M405 56 Q550 71 450 175 T490 310 H638 Q532 250 539 181 T405 56", C.me);
  for (let i = 0; i < 8; i++) {
    const y = (t * 24 + i * 10) % 80;
    box(ctx, 482 + y * .62 + Math.sin(i * 9) * 34, 222 + y, 12 + i, 3, 2, "#ffffffbd");
  }
  ctx.globalAlpha = .78;
  for (const [x, y, scale] of [[148,93,.8],[175,98,.56],[359,91,.45],[806,96,.65],[837,95,1],[218,269,.9],[249,262,.62],[738,260,.73],[765,270,1]]) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    shape(ctx, "M0 -62 L-17 -29 H-10 L-24 -6 H-4 V3 H4 V-6 H24 L10 -29 H17Z", C.good);
    shape(ctx, "M0 -62 L17 -29 H10 L24 -6 H0Z", "#16265260");
    ctx.restore();
  }
  ctx.globalAlpha = .76;
  box(ctx, 12, 98, 976, 130, 65, "#29203f66");
  box(ctx, 12, 91, 976, 130, 65, C.line);
  ctx.globalAlpha = .14;
  box(ctx, 12, 91, 488, 130, 65, C.me);
  box(ctx, 500, 91, 488, 130, 65, C.foe);
  ctx.globalAlpha = .32;
  for (let x = 168; x < 860; x += 44) box(ctx, x, 153, 17, 4, 2, C.ink);
  ctx.globalAlpha = .85;
  box(ctx, 427, 87, 146, 138, 8, "#735144");
  for (let x = 430; x < 573; x += 18) {
    box(ctx, x, 85, 15, 135, 3, x % 4 ? "#e5b781" : "#f3cc96");
    for (const y of [93,212]) oval(ctx, x + 7, y, 2, 2, edge);
  }
  ctx.globalAlpha = .4;
  for (const x of [33,112,305,345,653,856,955]) {
    const y = 257 + x % 30;
    oval(ctx, x, y, 9, 3, C.good); oval(ctx, x + 15, y - 6, 5, 2, C.good);
  }
  ctx.restore();
}

/** Keep the flags and shields facing the opposing side. */
export function drawTower(ctx: CanvasRenderingContext2D, tw: SiegeTower, t: number, lane: number, C: GameColors) {
  const team = tw.side === 1 ? C.me : C.foe;
  ctx.save();
  ctx.translate(tw.x + tw.hit * 3 * Math.sin(t * 40), lane); ctx.scale(tw.side, 1);
  if (tw.hp <= 0) ctx.globalAlpha = .35;
  oval(ctx, 0, 36, 62, 12, "#15183242");
  box(ctx, -5, -111, 5, 47, 2, edge);
  ctx.save();
  ctx.translate(0, -110); ctx.transform(1, .13 * Math.sin(t * 4), 0, 1, 0, 0); ctx.translate(0, 110);
  shape(ctx, "M0 -110 L45 -100 L32 -93 L42 -82 L0 -89Z", team, 3);
  shape(ctx, "M2 -107L32 -100 2 -101Z", "#ffffff99");
  ctx.restore();
  shape(ctx, "M-48 35 L-39 -36 H39 L48 35Z", "#fff1d4", 5);
  shape(ctx, "M19 -33 H39 L48 35 H22Z", "#cebfae");
  for (const y of [-19, -3, 13]) box(ctx, -35, y, 14, 6, 2, "#d5bda4");
  shape(ctx, "M-51 -65 H-30 V-51 H-11 V-65 H11 V-51 H30 V-65 H51 V-30 H-51Z", team, 5);
  box(ctx, -54, -35, 108, 9, 4, edge);
  box(ctx, -15, 1, 30, 38, 15, edge);
  box(ctx, -15, 20, 30, 17, 0, edge);
  shape(ctx, "M-14 -27 H14 V-15 Q14 -6 0 -2 Q-14 -6 -14 -15Z", team, 3);
  shape(ctx, "M0 -23 L5 -16 L0 -9 L-5 -16Z", "#fff");
  for (const x of [-9, -2, 5]) box(ctx, x, 10, 4, 23, 2, "#89614b");
  for (const x of [-40, 0, 40]) box(ctx, x - 7, -61, 14, 4, 2, "#ffffff8c");
  if (tw.hp < tw.max * .55) shape(ctx, "M31 -28L19 -9 29 -12 21 7 36 -18 26 -16Z", edge);
  box(ctx, -53, 32, 106, 8, 4, edge);
  ctx.restore();
  drawBar(ctx, tw.x - 50, lane - 135, 100, 10, tw.hp / tw.max, team);
}

/** A brass twin-bell alarm clock. The same walk cycle drives the boots, bell hammer and minute hand. */
function drawDeadline(ctx: Pen, u: SiegeUnit) {
  const stride = Math.sin(u.bob);
  const brass = "#ffbf47", enamel = "#ea4158";
  ctx.save();
  ctx.translate(u.x, u.y);
  oval(ctx, 0, 50, 56, 10, "#21183455");
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.translate(22 + side * stride * 8, 40 - Math.max(0, side * stride * 9));
    box(ctx, -9, -15, 17, 24, 5, edge);
    box(ctx, -13, 0, 30, 12, 6, edge);
    box(ctx, -10, 2, 24, 4, 2, brass);
    ctx.restore();
  }
  ctx.translate(0, -Math.abs(stride) * 4);
  ctx.save(); ctx.rotate(.34 * stride);
  box(ctx, -3, -60, 6, 22, 2, edge);
  box(ctx, -11, -63, 22, 10, 4, edge);
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    shape(ctx, "M13 -54Q34 -78 54 -29L47 -22Z", brass, 5);
    shape(ctx, "M24 -54Q37 -60 43 -44Z", "#fff4ad");
    shape(ctx, "M40 -6L58 5 51 26 32 14Z", enamel, 5);
    ctx.restore();
  }
  for (const [radius, fill] of [[46, edge], [41, enamel], [35, edge], [31, "#fff1c9"]] as const) {
    oval(ctx, 0, 0, radius, radius, fill);
  }
  ctx.save();
  for (let i = 0; i < 12; i++) {
    box(ctx, -1.6, -29, 3.2, i % 3 ? 4 : 7, 1, edge);
    ctx.rotate(Math.PI / 6);
  }
  ctx.restore();
  ctx.save(); ctx.rotate(u.bob / 9);
  box(ctx, -2, -25, 4, 29, 2, enamel); ctx.restore();
  shape(ctx, "M-24 -11L-3 -3Q-14 15 -24 -11M24 -11L3 -3Q14 15 24 -11", edge);
  shape(ctx, "M-13 16Q0 2 13 16L0 13Z", edge);
  oval(ctx, 0, 0, 4, 4, brass);
  if (u.hit) {
    ctx.globalAlpha = u.hit;
    shape(ctx, "M-44 -23L-67 -46 -45 -40 -43 -60 -28 -38Z", "#fff7bb", 3);
  }
  ctx.restore();
}

/** A tiny stationery party against the rival's ghost, bat, stone golem and bugs. */
export function drawUnit(ctx: CanvasRenderingContext2D, u: SiegeUnit, C: GameColors) {
  if (u.card.id === "boss") return drawDeadline(ctx, u);
  const r = u.card.size, team = u.side === 1 ? C.me : C.foe;
  oval(ctx, u.x, u.y + r * .49, r * .53, r * .12, "#161b3944");
  ctx.save(); ctx.translate(u.x, u.y - Math.abs(Math.sin(u.bob)) * 3);
  ctx.scale(u.side * r / 44, r / 44);
  const id = u.card.id;
  if (u.side === 1) {
    if (id === "knight") {
      shape(ctx, "M-13 17 V-12 L0 -29 L13 -12 V17Z", C.mark, 4);
      shape(ctx, "M-11 -12 L0 -26 L11 -12Z", "#ffe9be");
      shape(ctx, "M-5 -20 L0 -27 L5 -20Z", edge);
      box(ctx, -18, 6, 35, 12, 5, team);
    } else if (id === "archer") {
      shape(ctx, "M-15 19 V-10 L-9 -15 V-21 L8 -27 V-15 L15 -10 V19Z", "#f9f398", 4);
      box(ctx, -15, 9, 30, 9, 3, team);
    } else if (id === "golem") {
      shape(ctx, "M-22 17 L-16 -18 H21 L15 17Z", "#ffa5a5", 4);
      shape(ctx, "M-20 4 H17 L15 16 H-22Z", team);
    } else {
      shape(ctx, "M-19 -18 H19 V6 L6 19 H-19Z", "#ffea80", 4);
      shape(ctx, "M5 19 V5 H19Z", team);
    }
  } else if (id === "knight") {
    shape(ctx, "M-18 18 V-3 A18 18 0 0 1 18 -3 V18 L9 11 L0 18 L-9 11Z", "#fff", 4);
  } else if (id === "archer") {
    shape(ctx, "M0 3 Q-19 -23 -30 -9 L-22 6 L-11 5 L0 15 L11 5 L22 6 L30 -9 Q19 -23 0 3", edge);
    shape(ctx, "M-14 9 V-21 L0 -11 L14 -21 V9 L0 18Z", team, 3);
  } else if (id === "golem") {
    shape(ctx, "M-22 17 L-18 -15 L-9 -21 H13 L21 -11 V17Z", "#a498ac", 4);
    box(ctx, -12, 8, 24, 5, 2, edge);
  } else {
    for (const x of [-18, -5, 9]) oval(ctx, x, 0, 10, 13, edge);
    shape(ctx, "M-14 -6 L-22 -23 L-5 -9 L-12 22 L-18 22Z M9 -6 L19 -22 L15 0 L21 20 H14Z", edge);
  }
  box(ctx, -9, -8, 25, 12, 6, edge);
  for (const x of [-2, 9]) oval(ctx, x, -2, 2, 3, "#fff");
  if (u.hit) { ctx.globalAlpha = u.hit; box(ctx, -15, -14, 34, 3, 1, "#fff"); }
  ctx.restore();
  drawBar(ctx, u.x - r * .45, u.y - r * .85, r * .9, 4, u.hp / u.card.hp, team);
}

/** How long each effect lasts, in seconds (the game drops an effect once its `t` passes this). */
export const FX_LIFE: Record<SiegeFx["kind"], number> = { text: 1.1, blast: 0.7, shot: 0.35, pop: 0.35 };

/** Reduced motion fixes each effect at its final position and fades it out. */
export function drawFx(ctx: CanvasRenderingContext2D, f: SiegeFx, W: number, C: GameColors, still = false) {
  const age = Math.min(1, f.t / FX_LIFE[f.kind]);
  ctx.save(); ctx.globalAlpha = 1 - age;
  if (f.kind === "shot") {
    const p = still ? 1 : Math.min(1, age * 2.4);
    const x = f.x + (f.x2! - f.x) * p, y = f.y + (f.y2! - f.y) * p - 36 * p * (1 - p);
    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.quadraticCurveTo((f.x + x) / 2, (f.y + y) / 2 - 18 * p * p, x, y);
    ctx.strokeStyle = f.color; ctx.lineWidth = 4; ctx.stroke();
    oval(ctx, x, y, 6, 6, edge); oval(ctx, x, y, 4, 4, f.color);
  } else if (f.kind === "pop" || f.kind === "blast") {
    const blast = f.kind === "blast";
    const radius = (blast ? W * .26 : 20) * (still ? 1 : .35 + age * .85);
    ctx.beginPath(); ctx.arc(blast ? W * .75 : f.x, f.y, radius, 0, 2 * Math.PI);
    ctx.strokeStyle = f.color; ctx.lineWidth = blast ? 11 : 4; ctx.stroke();
    ctx.fillStyle = f.color; ctx.save(); ctx.globalAlpha *= .14; ctx.fill(); ctx.restore();
    ctx.translate(blast ? W * .75 : f.x, f.y);
    for (let i = 0; i < 10; i++) {
      ctx.rotate(Math.PI / 5);
      box(ctx, radius + 3, -2, i % 2 ? 7 : 14, 4, 2, i % 2 ? f.color : C.mark);
    }
  } else {
    const y = f.y - (still ? 0 : age * 25);
    box(ctx, f.x - 49, y - 16, 98, 32, 16, edge);
    ctx.font = '700 21px "Bricolage Grotesque", system-ui';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff"; ctx.fillText(f.text!, f.x, y);
    oval(ctx, f.x - 38, y, 4, 4, C.good);
  }
  ctx.restore();
}

/** A continuous dark rim keeps the remaining health readable over either camp. */
export function drawBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, p: number, c: string) {
  const rim = h > 5 ? 2 : 1;
  box(ctx, x - rim, y - rim, w + 2 * rim, h + 2 * rim, h, edge);
  if (p > 0) box(ctx, x, y, w * Math.min(1, p), h, h / 2, c);
}

// Decorative art only. The surrounding buttons carry the labels and interaction.
const icon = (d: string) => `<svg aria-hidden="true" viewBox="0 0 32 32" fill="currentColor"><path d="${d}"/></svg>`;
export function fleetMark(kind: "hit" | "sunk" | "miss" | "ship" | "") {
  if (kind === "miss") return "<i></i>";
  if (kind === "ship") return icon("M2 16H30L23 23H9ZM7 14V10H12V6H15V2L22 5H17V10H24V14ZM2 26Q6 23 10 26T18 26T26 26L30 25V28Q26 30 22 28T14 28T6 28L2 29Z");
  if (kind === "hit") return icon("M16 1L19 10L27 5L23 13L31 16L22 19L27 27L19 23L16 31L13 23L5 27L9 19L1 16L9 13L5 5L13 10ZM16 11L11 16L16 21L21 16Z");
  if (kind === "sunk") return icon("M4 8L8 4L16 12L24 4L28 8L20 16L28 24L24 28L16 20L8 28L4 24L12 16Z");
  return "";
}

const marker = `<svg aria-hidden="true" viewBox="0 0 48 38" stroke="#252644" stroke-width="2.6" stroke-linejoin="round"><title>Highlighter</title>
  <path fill="var(--mark)" d="M5 34L8 25L31 3Q34 0 37 3L44 10Q46 13 43 16L20 34Z"/>
  <path fill="#fff" d="M8 25L15 18L27 29L20 34H13Z"/>
  <path stroke="none" fill="#ffffffa6" d="M20 16L32 5L35 8L23 19Z"/>
  <path d="M25 10L37 21M5 34L12 31" fill="none"/>
</svg>`;
export const rushCatcher = () => `<span>${marker}</span>`;

export function cardArt(id: GameId) {
  if (id === "siege") return `<span class="a1"></span><span class="a2">${marker}</span><span class="a3">${icon("M3 29V15A13 13 0 0 1 29 15V29L22 24L16 29L10 24ZM9 11V17H13V11ZM19 11V17H23V11Z")}</span><span class="a4"></span>`;
  if (id === "fleet") return `<span class="grid">${Array.from({ length: 25 }, (_, i) => {
    const hit = i === 12 || i === 3;
    return `<i class="${hit ? "h" : [6, 7, 8, 17, 22].includes(i) ? "s" : ""}">${hit ? fleetMark("hit") : ""}</i>`;
  }).join("")}</span>`;
  return `<span class="lanes"><i>A</i><i>B</i><i>C</i><i>D</i></span><span class="hl">${marker}</span>`;
}
