import type { Marker, MarkerType } from "../types";

/* How a marker is drawn (docs/markers-design.md). Every marker is one drop of ink: it starts soaked into the words
   and moves into the marker's seal as the student learns the point. This file holds the shapes and names; the colours,
   lines and motion are in markers.css. Nothing here is stored: it is all worked out from the marker's type and status. */

/** Each type's outline (24 x 24), different enough to tell apart without colour. */
export const SEAL: Record<MarkerType, string> = {
  note: "M20.5 3.5V12A8.5 8.5 0 1 1 12 3.5Z", // a drop of ink
  question: "M12 2.7A8.5 8.5 0 1 1 7.8 18.6L3 21.2 4.8 15.8A8.5 8.5 0 0 1 12 2.7Z", // a speech bubble
  explain: "M12 1.8Q14.4 9.6 22.2 12 14.4 14.4 12 22.2 9.6 14.4 1.8 12 9.6 9.6 12 1.8Z", // a spark
  math: "M5 3.5H19A1.5 1.5 0 0 1 20.5 5V19A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5Z", // a square of graph paper
  visual: "M7.2 3.4H16.8L21.8 12 16.8 20.6H7.2L2.2 12Z", // a camera's aperture
  link: "M4.2 9.7 9.7 4.2A7.15 7.15 0 0 1 19.8 14.3L14.3 19.8A7.15 7.15 0 0 1 4.2 9.7Z", // a link of a chain
  reminder: "M12 2.6A7.8 7.8 0 0 1 19.8 10.4V15.5L21.8 19.8H2.2L4.2 15.5V10.4A7.8 7.8 0 0 1 12 2.6Z" // a bell
};
/** Closed out, the spark fills out a little so the tick has room. */
const SPARK_DONE = "M12 1.8Q15.6 8.4 22.2 12 15.6 15.6 12 22.2 8.4 15.6 1.8 12 8.4 8.4 12 1.8Z";
/** The sign inside it. `solid` ones are filled, the rest are pen strokes. */
const SIGN: Record<MarkerType | "done", { d: string; solid?: boolean }> = {
  note: { d: "M7.6 16.6 8.6 13 14.6 7 17.2 9.6 11.2 15.6Z", solid: true },
  question: { d: "M9 9.2C9.2 5.9 15.2 6.1 14.8 9.3 14.5 11.2 12 11.2 12 13.1M12 16.1V16.2" },
  explain: { d: "" }, // the spark is its own sign
  math: { d: "M15.8 7.7H8.5L12.5 12 8.5 16.3H15.8" },
  visual: { d: "M6 16.4 10 9.6 12.9 14 14.5 12 18 16.4ZM15 6.8A1.7 1.7 0 1 1 14.99 6.8Z", solid: true },
  link: { d: "M8.9 15.1 15 9M9.9 8.8H15.2V14.1" },
  reminder: { d: "M12 7.7V12.6L15.2 14.7" },
  done: { d: "M7.3 12.4 10.7 15.7 16.9 8.7" }
};

/** What a marker's ink is doing. Closed out wins over how well it's known. */
export type InkState = "0" | "1" | "2" | "done";
export const inkState = (m: Pick<Marker, "mastery" | "closedAt">): InkState => (m.closedAt ? "done" : (String(m.mastery) as InkState));
export const STATE_NAME: Record<InkState, string> = { "0": "unsure", "1": "getting it", "2": "mastered", done: "closed out" };
export const TYPE_NAME: Record<MarkerType, string> = { note: "Writing", question: "Question", explain: "Explanation", math: "Math", visual: "Visual", link: "Link", reminder: "Reminder" };

/** The seal: an outline, the ink rising inside it, and the sign on top. */
export function sealSVG(type: MarkerType, state: InkState = "0") {
  const d = type === "explain" && state === "done" ? SPARK_DONE : SEAL[type] || SEAL.note, s = SIGN[state === "done" ? "done" : type] || SIGN.note;
  return `<svg class="seal" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="sl-out" d="${d}"/><path class="sl-ink" d="${d}"/><path class="sl-sign${s.solid ? " solid" : ""}" pathLength="1" d="${s.d}"/></svg>`;
}
/** Draw or update the seal inside a pin. The outline is only rebuilt when its shape changes, so the ink can glide between levels. */
export function paintSeal(el: HTMLElement, type: MarkerType, state: InkState) {
  const key = type + (state === "done" ? "+" : "");
  if (el.dataset.seal === key && el.querySelector(":scope > .seal")) return;
  el.dataset.seal = key;
  el.querySelector(":scope > .seal")?.remove();
  el.insertAdjacentHTML("afterbegin", sealSVG(type, state));
}

/** A pin's name for screen readers: what it is, how well it's known, and the words it's on. */
export function pinName(m: Marker | undefined) {
  if (!m) return "Open marker";
  const t = m.text.trim();
  return `${TYPE_NAME[m.type] || "Marker"} marker, ${STATE_NAME[inkState(m)]}${t ? `: ${t.length > 80 ? t.slice(0, 80) + "…" : t}` : ""}`;
}

/** The custom properties that give a marked passage its colour, its line and how much ink is still in it. */
export const inkVars = (type: MarkerType, state: InkState) => `--tc:var(--t-${type});--ln:var(--ln-${type});--lw:var(--lw-${type},1.5px);--tick:var(--tick-${type},none);--base:var(--base-${type},none);--wet:var(--wet-${state});--fade:var(--fade-${state},100%)`;

/* ---------- placing ---------- */
const LAND_MS = 1100;
const landed = new Map<string, number>();
/** A marker made a moment ago lands on the page: its ink sweeps along the words and its seal drops in, once. */
export function landing(m: Marker | undefined, now = Date.now()): number | null {
  if (!m) return null;
  const at = landed.get(m.id);
  if (at === undefined) { if (now - m.createdAt > 1500) return null; landed.set(m.id, now); return 0; }
  return now - at < LAND_MS ? now - at : null;
}
/** Still landing (without starting it). */
export const isLanding = (id: string, now = Date.now()) => { const at = landed.get(id); return at !== undefined && now - at < LAND_MS; };
export const LANDING_MS = LAND_MS;
