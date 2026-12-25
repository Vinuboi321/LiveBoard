import type { Marker, MarkerType } from "../types";

/* How a marker is drawn (docs/markers-design.md). Every marker is one line: it runs under the words and on into the sign
   of its type, without lifting the pen. As the student learns the point the ink thickens along the line, and once it is
   known it fills the sign. This file holds the shapes and names; the colours, weights and motion are in markers.css.
   Nothing here is stored: it is all worked out from the marker's type and status. */

/** Each type's sign (24 x 24), one stroke that starts where the line under the words ends, at 0,21. `dot` is a touch of the pen. */
export const SIGN: Record<MarkerType | "done", { d: string; dot?: string }> = {
  note: { d: "M0 21C9 21 18 13.5 17 7C16.3 2.3 9.8 2.8 9.5 9.5C9.2 16 13 21 21.5 19.5" }, // a loop of handwriting
  question: { d: "M0 21H9.5C13.3 21 13.3 18.5 13.3 16C13.3 12 20.1 11.5 20.1 7C20.1 1.2 9.7 1 9.1 7.6", dot: "M19.5 20.9V21" },
  explain: { d: "M0 21H6L13.2 2.6L19.2 21L4.8 9.3H21.6L6 21" }, // a star in five strokes
  math: { d: "M0 21H20.5M7 21L14 12L7 3H20.5" }, // a sum
  visual: { d: "M0 21H20.5V4.5H4.8V21", dot: "M12.7 12.7V12.8" }, // a frame with a subject in it
  link: { d: "M0 21C6.5 21 8.8 15 12.5 11C15.6 7.4 21.8 6.8 21.8 11.5C21.8 16.2 15.6 15.6 12.5 11.5C9.5 7.5 3.4 6.5 3.4 11.2C3.4 14.5 6.6 15.5 9.2 14" }, // a knot
  reminder: { d: "M0 21H12.5A8.7 8.7 0 1 0 3.8 12.3M12.5 7.3V12.6L16 14.8" }, // a clock
  done: { d: "M0 21H6C10 21 8 12 11 15.5L13 18L21 7" } // closed out: a tick
};

/** What a marker's ink is doing. Closed out wins over how well it's known. */
export type InkState = "0" | "1" | "2" | "done";
export const inkState = (m: Pick<Marker, "mastery" | "closedAt">): InkState => (m.closedAt ? "done" : (String(m.mastery) as InkState));
export const STATE_NAME: Record<InkState, string> = { "0": "unsure", "1": "getting it", "2": "mastered", done: "closed out" };
export const TYPE_NAME: Record<MarkerType, string> = { note: "Writing", question: "Question", explain: "Explanation", math: "Math", visual: "Visual", link: "Link", reminder: "Reminder" };

/** The sign: the line itself (`la-g`), the ink that thickens it (`la-i`), and its dot. Its class says the state, so a
    changed state glides. `halo` puts an edge of paper round the strokes, for signs that stand on a picture
    or on words; a closed shape is backed all over, so nothing shows through it. */
export function sealSVG(type: MarkerType, state: InkState = "0", halo = false) {
  const { d, dot } = SIGN[state === "done" ? "done" : type] || SIGN.note;
  return `<svg class="seal s${state}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${halo ? `<path class="la-h${/visual|reminder|explain|link/.test(type) ? " full" : ""}" d="${d}${dot || ""}"/>` : ""}<path class="la-g" pathLength="100" d="${d}"/><path class="la-i" pathLength="100" d="${d}"/>${dot ? `<path class="la-d" d="${dot}"/>` : ""}</svg>`;
}
/** Draw or update the sign inside a pin. It is only rebuilt when its shape changes, so the ink can glide between states. */
export function paintSeal(el: HTMLElement, type: MarkerType, state: InkState, halo = false) {
  const key = (state === "done" ? "done" : type) + (halo ? "+" : ""), had = el.querySelector(":scope > .seal");
  if (had && el.dataset.seal === key) { had.setAttribute("class", `seal s${state}`); return; }
  el.dataset.seal = key;
  had?.remove();
  el.insertAdjacentHTML("afterbegin", sealSVG(type, state, halo));
}

/** A pin's name for screen readers: what it is, how well it's known, and the words it's on. */
export function pinName(m: Marker | undefined) {
  if (!m) return "Open marker";
  const t = m.text.trim();
  return `${TYPE_NAME[m.type] || "Marker"} marker, ${STATE_NAME[inkState(m)]}${t ? `: ${t.length > 80 ? t.slice(0, 80) + "…" : t}` : ""}`;
}

/** How far along the words the ink has got. */
export const GOT: Record<InkState, number> = { "0": 0, "1": .55, "2": 1, done: 0 };
/** The custom properties that give a marked passage its colour and its line. */
export const inkVars = (type: MarkerType, state: InkState) => `--tc:var(--t-${type});--got:${GOT[state] * 100}%;--thin:${state === "done" ? 1 : 1.7}px`;

/* ---------- placing ---------- */
const LAND_MS = 1200;
const landed = new Map<string, number>();
/** A marker made a moment ago lands on the page: its line runs along the words and on into its sign, once. */
export function landing(m: Marker | undefined, now = Date.now()): number | null {
  if (!m) return null;
  const at = landed.get(m.id);
  if (at === undefined) { if (now - m.createdAt > 1500) return null; landed.set(m.id, now); return 0; }
  return now - at < LAND_MS ? now - at : null;
}
/** Still landing (without starting it). */
export const isLanding = (id: string, now = Date.now()) => { const at = landed.get(id); return at !== undefined && now - at < LAND_MS; };
export const LANDING_MS = LAND_MS;
