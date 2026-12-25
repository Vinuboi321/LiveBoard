import type { Note } from "./types";

/* What a note is called before anyone names it: its first heading or line. The name follows that line while the student
   writes, and stops the moment they type a title of their own.

   `note.autoTitle` holds the name LiveBoard gave. A note is still LiveBoard's to name only while its title is exactly
   that (or "Untitled note"), so a title typed anywhere, even in an older copy of the app that has never heard of
   autoTitle, is never written over. */
export const UNTITLED = "Untitled note";
const LONGEST = 80;

type Node = { type?: string; text?: string; content?: Node[] };

/** One line as a title: spaces tidied, and a long one cut at a word. */
export function asTitle(line: string) {
  const s = line.replace(/\s+/g, " ").trim();
  if (s.length <= LONGEST) return s;
  const cut = s.slice(0, LONGEST), at = cut.lastIndexOf(" ");
  return `${(at > LONGEST / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
}

/** The first heading or line with words on it ("" when nothing is written yet). */
export function firstLine(doc: unknown): string {
  const walk = (n: Node): string => {
    if (!n || typeof n !== "object" || !Array.isArray(n.content)) return "";
    if (!n.content.some(c => c?.type === "text")) {
      for (const c of n.content) { const t = walk(c); if (t) return t; }
      return "";
    }
    let line = "";
    for (const c of n.content) {
      if (c?.type === "hardBreak") { if (line.trim()) break; line = ""; } else line += c?.text || "";
    }
    return asTitle(line);
  };
  return walk(doc as Node);
}

/** Whether LiveBoard may still name this note. */
export const namesItself = (n: Pick<Note, "title" | "autoTitle">) => n.title === UNTITLED || (!!n.autoTitle && n.title === n.autoTitle);

/** The title for a note whose writing just changed from `was` to `now` (their first lines), or null to leave it. */
export function nextTitle(n: Pick<Note, "title" | "autoTitle">, was: string, now: string): Pick<Note, "title" | "autoTitle"> | null {
  if (!namesItself(n) || (n.title !== UNTITLED && was === now)) return null;
  const title = now || UNTITLED;
  return title === n.title ? null : { title, autoTitle: now || null };
}
