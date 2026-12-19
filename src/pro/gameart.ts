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
  return { me: col("--g5", "#3A86FF"), foe: col("--g1", "#FF5A5F"), good: col("--good", "#12B679"), ink: col("--ink", "#1D1B2E"), line: col("--line", "#E7E6EF"), mark: col("--mark", "#FFB800") };
}

/* ---------- Tower Siege (canvas, in a W×H world scaled to the canvas width) ---------- */

/** Everything on the field at one moment. `t`: seconds since the match began. `lane`: the lane's centre line (y).
    `still`: the player asked for reduced motion. */
export interface SiegeScene { W: number; H: number; lane: number; t: number; me: SiegeTower; foe: SiegeTower; units: SiegeUnit[]; fx: SiegeFx[]; still?: boolean }

const EMOJI = `system-ui, "Apple Color Emoji", "Segoe UI Emoji"`;

/** One frame: clears the canvas and draws the lane, both towers, the units back to front, then the effects. */
export function drawSiege(ctx: CanvasRenderingContext2D, s: SiegeScene, C: GameColors) {
  const k = ctx.canvas.width / s.W;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, s.W, s.H);
  drawLane(ctx, s.W, s.lane, C);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const tw of [s.me, s.foe]) drawTower(ctx, tw, s.still ? 0 : s.t, s.lane, C);
  for (const u of [...s.units].sort((a, b) => a.y - b.y)) drawUnit(ctx, s.still ? { ...u, bob: 0 } : u, C);
  for (const f of s.fx) drawFx(ctx, f, s.W, C, s.still);
}

/** The lane: a rounded band shading from your colour to the rival's, with a dashed halfway line. */
export function drawLane(ctx: CanvasRenderingContext2D, W: number, lane: number, C: GameColors) {
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, C.me + "33"); g.addColorStop(0.5, C.line + "55"); g.addColorStop(1, C.foe + "33");
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(20, lane - 70, W - 40, 140, 70); ctx.fill();
  ctx.setLineDash([10, 14]); ctx.strokeStyle = C.line; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(W / 2, lane - 80); ctx.lineTo(W / 2, lane + 80); ctx.stroke(); ctx.setLineDash([]);
}

/** A tower (yours: side 1, on the left) with its health bar; it shakes for a moment when hit, and fades when it falls. */
export function drawTower(ctx: CanvasRenderingContext2D, tw: SiegeTower, t: number, lane: number, C: GameColors) {
  const shake = tw.hit * 4 * Math.sin(t * 60);
  ctx.font = `92px ${EMOJI}`; ctx.fillStyle = "#000";
  ctx.globalAlpha = tw.hp > 0 ? 1 : 0.3;
  ctx.fillText(tw.side === 1 ? "🏰" : "🏯", tw.x + shake, lane - 22);
  ctx.globalAlpha = 1;
  drawBar(ctx, tw.x - 50, lane - 92, 100, 10, tw.hp / tw.max, tw.side === 1 ? C.me : C.foe);
}

/** A unit: its shadow, its figure (yours: the card's icon; the rival's: the card's foe, facing left), a glow when hit,
    and a small health bar. `u.card.id` says which card it is, for art that differs per card. */
export function drawUnit(ctx: CanvasRenderingContext2D, u: SiegeUnit, C: GameColors) {
  const r = u.card.size;
  ctx.fillStyle = (u.side === 1 ? C.me : C.foe) + "40";
  ctx.beginPath(); ctx.ellipse(u.x, u.y + r * 0.45, r * 0.55, r * 0.18, 0, 0, Math.PI * 2); ctx.fill();
  ctx.font = `${r}px ${EMOJI}`;
  ctx.fillStyle = "#000"; // emoji take their transparency from the fill, so draw them with a solid one
  ctx.save(); ctx.translate(u.x, u.y - Math.abs(Math.sin(u.bob)) * 3); if (u.side === -1) ctx.scale(-1, 1);
  if (u.hit) { ctx.shadowColor = "#fff"; ctx.shadowBlur = 14 * u.hit; }
  ctx.fillText(u.side === 1 ? u.card.icon : u.card.foe, 0, 0); ctx.restore();
  drawBar(ctx, u.x - r * 0.45, u.y - r * 0.85, r * 0.9, 4, u.hp / u.card.hp, u.side === 1 ? C.me : C.foe);
}

/** How long each effect lasts, in seconds (the game drops an effect once its `t` passes this). */
export const FX_LIFE: Record<SiegeFx["kind"], number> = { text: 1.1, blast: 0.7, shot: 0.35, pop: 0.35 };

/** One effect: a shot (a line that travels to its target), a pop (a unit falling), floating text, or the Focus Blast.
    `still`: shown in place, fading, instead of travelling or spreading. */
export function drawFx(ctx: CanvasRenderingContext2D, f: SiegeFx, W: number, _C: GameColors, still = false) {
  if (still) {
    const life = FX_LIFE[f.kind];
    ctx.globalAlpha = Math.max(0, 1 - f.t / life);
    if (f.kind === "shot") { ctx.strokeStyle = f.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2!, f.y2!); ctx.stroke(); }
    if (f.kind === "pop") { ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(f.x, f.y, 14, 0, Math.PI * 2); ctx.fill(); }
    if (f.kind === "text") { ctx.fillStyle = f.color; ctx.font = "700 22px system-ui"; ctx.fillText(f.text!, f.x, f.y); }
    if (f.kind === "blast") { ctx.globalAlpha *= 0.35; ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(W * 0.75, f.y, 260, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    return;
  }
  if (f.kind === "shot") { ctx.strokeStyle = f.color; ctx.lineWidth = 3; ctx.globalAlpha = 1 - f.t / 0.35; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + (f.x2! - f.x) * Math.min(1, f.t / 0.15), f.y + (f.y2! - f.y) * Math.min(1, f.t / 0.15)); ctx.stroke(); }
  if (f.kind === "pop") { ctx.globalAlpha = 1 - f.t / 0.35; ctx.fillStyle = f.color; for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.beginPath(); ctx.arc(f.x + Math.cos(a) * f.t * 90, f.y + Math.sin(a) * f.t * 90, 4, 0, Math.PI * 2); ctx.fill(); } }
  if (f.kind === "text") { ctx.globalAlpha = 1 - f.t / 1.1; ctx.fillStyle = f.color; ctx.font = "700 22px system-ui"; ctx.fillText(f.text!, f.x, f.y - f.t * 30); }
  if (f.kind === "blast") { ctx.globalAlpha = 0.5 * (1 - f.t / 0.7); ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(W * 0.75, f.y, 40 + f.t * 700, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
}

/** A rounded health bar, `p` from 0 to 1. */
export function drawBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, p: number, c: string) {
  ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
  ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w * Math.max(0, Math.min(1, p))), h, h / 2); ctx.fill();
}

/* ---------- Fleet Hunt (DOM): what's inside a cell ---------- */

/** The inner HTML of a Fleet Hunt cell. `hit`, `sunk`, `miss` are shots; `ship` is one of your own ships, unshot. */
export function fleetMark(kind: "hit" | "sunk" | "miss" | "ship" | "") {
  return kind === "sunk" ? "🔥" : kind === "hit" ? "💥" : kind === "miss" ? "<i></i>" : kind === "ship" ? "<u></u>" : "";
}

/* ---------- Marker Rush (DOM) ---------- */

/** The highlighter that catches answers (inside `.mrcatch`). */
export const rushCatcher = () => `<span>🖍️</span>`;

/* ---------- the games tab: each game card's art (inside `.pgart`) ---------- */

export function cardArt(id: GameId) {
  if (id === "siege") return `<span class="a1">🏰</span><span class="a2">✏️</span><span class="a3">👻</span><span class="a4">🏯</span>`;
  if (id === "fleet") return `<span class="grid">${[...Array(25)].map((_, i) => `<i class="${[6, 7, 8, 17, 22].includes(i) ? "s" : [12, 3].includes(i) ? "h" : ""}"></i>`).join("")}</span>`;
  return `<span class="lanes"><i style="--d:0s">A</i><i style="--d:.5s">B</i><i style="--d:1s">C</i><i style="--d:1.5s">D</i></span><span class="hl">🖍️</span>`;
}
