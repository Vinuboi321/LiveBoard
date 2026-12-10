import "./games.css";
import { esc } from "../util";
import type { Gain, Level } from "./stats";

/* What a finished game earned, shown after a solo game (src/pro/pro.ts) and after a classmate duel (src/friends). */
/** What a game earned: XP into your level (and a level up), and how each topic you answered moved. */
export function gainView(g: Gain) {
  const up = g.after.level > g.before.level;
  return `<div class="gmgain ${up ? "up" : ""}">
    <div class="gmxprow"><span class="gmxpn">+${g.xp} XP</span><span class="gmlv">Level <b data-lv>${g.before.level}</b></span><span class="gmbar"><i data-from="${g.before.pct}" data-to="${up ? 100 : g.after.pct}" style="width:${g.before.pct}%"></i></span>${up ? `<span class="gmup" hidden>Level up! 🎉</span>` : ""}</div>
    ${g.topics.length ? `<div class="gmtopics">${g.topics.slice(0, 3).map(t => `<span>${esc(t.name)} <b>${t.acc}%</b>${t.delta ? `<em class="${t.delta > 0 ? "up" : "down"}">${t.delta > 0 ? "▲" : "▼"} ${Math.abs(t.delta)}</em>` : ""}</span>`).join("")}</div>` : ""}
  </div>`;
}
/** Fills the XP bar from where it was; on a level up it fills, rolls over and says so. */
export function animateGain(root: HTMLElement, g: Gain) {
  const bar = root.querySelector<HTMLElement>(".gmbar i"), up = g.after.level > g.before.level;
  if (!bar) return;
  const after = (L: Level) => { bar.style.transition = "none"; bar.style.width = "0%"; void bar.offsetWidth; bar.style.transition = ""; bar.style.width = `${L.pct}%`; };
  requestAnimationFrame(() => { bar.style.width = `${bar.dataset.to}%`; });
  if (up) setTimeout(() => {
    if (!bar.isConnected) return;
    root.querySelector("[data-lv]")!.textContent = String(g.after.level);
    root.querySelector<HTMLElement>(".gmup")!.hidden = false;
    after(g.after);
  }, 900);
}
