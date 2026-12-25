import type { Marker, MarkerType } from "../types";

/* How a marker is drawn (docs/markers-design.md): a soft highlight on the words and one round badge after them. Every
   type has the same badge with its own plain icon in it, and the badge says how well the point is known: an outline, half
   filled, or solid. This file holds the icons and names; colours, sizes and motion are in markers.css. Nothing here is
   stored: it is all worked out from the marker's type and status. */

/** Each type's icon, inside a circle on a 24 x 24 grid. `solid` ones are filled, the rest are strokes. */
export const ICON: Record<MarkerType | "done", { d: string; solid?: boolean }> = {
  note: { d: "M7.4 16.6 8.2 13.3 14.2 7.3 16.7 9.8 10.7 15.8Z", solid: true }, // a pencil
  question: { d: "M9.2 9.7C9.2 6.2 14.8 6.2 14.8 9.6 14.8 11.7 12 11.7 12 13.7M12 17V17.01" },
  explain: { d: "M10.1 15C10.1 13.4 8.1 12.8 8.1 10.3A3.9 3.9 0 0 1 15.9 10.3C15.9 12.8 13.9 13.4 13.9 15ZM10.6 17.7H13.4" }, // a light bulb
  math: { d: "M15.6 7.4H8.6L12.4 12 8.6 16.6H15.6" }, // a sum
  visual: { d: "M6.4 16 10.2 10.2 12.6 13.7 14.2 11.8 17.6 16ZM14.9 8.2V8.21", solid: true }, // a picture
  link: { d: "M11 9.2 12.6 7.6A2.7 2.7 0 0 1 16.4 11.4L14.8 13M13 14.8 11.4 16.4A2.7 2.7 0 0 1 7.6 12.6L9.2 11M10.8 13.2 13.2 10.8" }, // a chain
  reminder: { d: "M7.4 15.2H16.6C15.4 14 15.6 12.6 15.4 10.9 15.1 8.6 13.8 7.3 12 7.3S8.9 8.6 8.6 10.9C8.4 12.6 8.6 14 7.4 15.2ZM11.3 17.8H12.7" }, // a bell
  done: { d: "M7.6 12.4 10.7 15.4 16.4 9" } // closed out: a tick
};

/** What a badge shows. Closed out wins over how well it's known. */
export type InkState = "0" | "1" | "2" | "done";
export const inkState = (m: Pick<Marker, "mastery" | "closedAt">): InkState => (m.closedAt ? "done" : (String(m.mastery) as InkState));
export const STATE_NAME: Record<InkState, string> = { "0": "unsure", "1": "getting it", "2": "mastered", done: "closed out" };
export const TYPE_NAME: Record<MarkerType, string> = { note: "Writing", question: "Question", explain: "Explanation", math: "Math", visual: "Visual", link: "Link", reminder: "Reminder" };

/** The badge: a circle, its left half (shown when getting it), and the icon. Its class says the state. */
export function sealSVG(type: MarkerType, state: InkState = "0") {
  const { d, solid } = ICON[state === "done" ? "done" : type] || ICON.note;
  return `<svg class="seal s${state}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle class="bd-c" cx="12" cy="12" r="10.8"/><path class="bd-h" d="M12 2.2A9.8 9.8 0 0 0 12 21.8Z"/><path class="bd-i${solid ? " solid" : ""}" d="${d}"/></svg>`;
}
/** Draw or update the badge inside a pin. */
export function paintSeal(el: HTMLElement, type: MarkerType, state: InkState) {
  const key = state === "done" ? "done" : type, had = el.querySelector(":scope > .seal");
  if (had && el.dataset.seal === key) { had.setAttribute("class", `seal s${state}`); return; }
  el.dataset.seal = key;
  had?.remove();
  el.insertAdjacentHTML("afterbegin", sealSVG(type, state));
}

/** A pin's name for screen readers: what it is, how well it's known, and the words it's on. */
export function pinName(m: Marker | undefined) {
  if (!m) return "Open marker";
  const t = m.text.trim();
  return `${TYPE_NAME[m.type] || "Marker"} marker, ${STATE_NAME[inkState(m)]}${t ? `: ${t.length > 80 ? t.slice(0, 80) + "…" : t}` : ""}`;
}

/* ---------- placing ---------- */
const LAND_MS = 360;
const landed = new Map<string, number>();
/** A marker made a moment ago pops onto the page, once. */
export function landing(m: Marker | undefined, now = Date.now()): number | null {
  if (!m) return null;
  const at = landed.get(m.id);
  if (at === undefined) { if (now - m.createdAt > 1500) return null; landed.set(m.id, now); return 0; }
  return now - at < LAND_MS ? now - at : null;
}
export const LANDING_MS = LAND_MS;
