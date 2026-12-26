import { liveCourses, liveMarkers, liveNotes, note, state } from "../store";
import { cleanFolder } from "./folderLook";
import type { Marker, Note } from "../types";

/* Someone with nothing of their own yet gets a calm home: the greeting, the two ways to start, and little else. It goes
   by what they have, never by a setting: the first note, marker or folder of their own brings the rest in. */

/** The tour's practice pages: title, first sentence (the one marked), second. */
export const PRACTICE = {
  student: ["Try it: osmosis", "Osmosis moves water across a membrane toward the side with more dissolved solute.", "It needs no energy from the cell, so it is a kind of passive transport."],
  individual: ["Try it: compound interest", "Compound interest earns interest on the interest already added, so savings grow faster every year.", "The more often it compounds, the faster the balance grows."]
} as const;
const bareText = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const PAGES = Object.values(PRACTICE).map(([t, a, b]) => ({ t, text: bareText(a + b) }));
/** A practice page from the tour that nothing has been written on. */
const isPractice = (n: Note | undefined) => !!n && PAGES.some(p => p.t === n.title && bareText(n.plain || "").startsWith(p.text) && bareText(n.plain || "").length < p.text.length + 12) && !n.ink?.length;

/** Markers that are theirs: not the one the starter note comes with, nor the one the tour had them make. */
const theirMarkers = (): Marker[] => liveMarkers().filter(m => {
  const n = note(m.noteId);
  return !isPractice(n) && !(n && n.id === state.meta.welcomeId && m.createdAt - n.createdAt < 5000);
});
const theirNotes = () => liveNotes().filter(n => n.id !== state.meta.welcomeId && !isPractice(n));

const ALL = "lb-all";
/** "Show everything" was pressed: the whole screen, for the rest of this visit. */
const all = () => { try { return sessionStorage.getItem(ALL) === "1"; } catch { return false; } };
export const showAll = () => { try { sessionStorage.setItem(ALL, "1"); } catch { /* until the next redraw, then */ } };
export const isFresh = () => !all() && !theirNotes().length && !theirMarkers().length && !liveCourses().some(c => cleanFolder(c.folder)) && !state.meta.studyDays.length;
