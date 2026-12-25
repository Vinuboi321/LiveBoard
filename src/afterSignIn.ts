/* Where someone was when they started to sign in, so they land back there. Signing in leaves the page (to Google, or to
   the email) and comes back to LiveBoard's front door, sometimes in a new tab. Kept on this device for an hour. */
import type { Paper } from "./types";

/** What a marker had been asked for when it turned out to need an account. */
export type Job = { kind: "ask"; text: string } | { kind: "page"; paper: Paper } | { kind: "recall" };
export interface Place { note: string; marker?: string; job?: Job; welcome?: boolean; at: number }

const KEY = "lb-after-signin", HOUR = 36e5;

export function rememberPlace(p: Omit<Place, "at">) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...p, at: Date.now() })); } catch { /* storage blocked: they land on home */ }
}
export function takePlace(): Place | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null") as Place | null;
    localStorage.removeItem(KEY);
    return p && typeof p.note === "string" && Date.now() - p.at < HOUR ? p : null;
  } catch { return null; }
}
