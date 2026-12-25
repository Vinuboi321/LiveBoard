import { esc } from "../util";

/* What a slide or a page is turned into on the way to a note: blocks of simple HTML, and places where a picture goes. */

export interface Pic { part: string; alt: string; crop: [number, number, number, number] | null; where: number; lost: Lost }
export type Block = string | Pic;

/* ---------- words and their look ---------- */
export interface Look { b?: boolean; i?: boolean; u?: boolean; s?: boolean }
/** One line of text. Office splits a sentence into many runs; runs that look the same are joined again. */
export class Line {
  private runs: { t: string; k: string; look: Look }[] = [];
  add(t: string, look: Look = {}) {
    // control characters aren't text; a vertical tab is PowerPoint's soft line break
    t = t.replace(/\v/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ");
    if (!t) return;
    const blank = !t.trim();
    const k = [look.b && "strong", look.i && "em", look.u && "u", look.s && "s"].filter(Boolean).join();
    const last = this.runs[this.runs.length - 1];
    if (last && (last.k === k || blank)) last.t += t;
    else this.runs.push({ t, k, look });
  }
  text() { return this.runs.map(r => r.t).join("").replace(/\s+/g, " ").trim(); }
  html(plain = false) {
    const one = this.runs.map(({ t, k }) => {
      const body = esc(t).replace(/[ \u00a0]*\n[ \u00a0]*/g, "<br>");
      if (plain || !k) return body;
      const tags = k.split(",");
      // spaces stay outside the bold, so it never starts or ends on one
      const [, a, mid, z] = body.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      return mid ? a + tags.map(x => `<${x}>`).join("") + mid + tags.reverse().map(x => `</${x}>`).join("") + z : body;
    }).join("");
    return one.replace(/ {2,}/g, " ").replace(/^(\s|<br>)+|(\s|<br>)+$/g, "");
  }
}

/* ---------- lists ---------- */
export interface Item { lvl: number; num: boolean; start?: number; html: string }
/** Nested lists from a flat run of items, each with its depth. A jump of two levels nests once: there's nothing between. */
export function listHtml(items: Item[]): string {
  let i = 0;
  const level = (base: number): string => {
    let out = "";
    while (i < items.length && items[i].lvl >= base) {
      const num = items[i].num, start = items[i].start;
      out += num ? `<ol${start && start > 1 ? ` start="${start}"` : ""}>` : "<ul>";
      while (i < items.length && items[i].lvl >= base && items[i].num === num) {
        const it = items[i++];
        let li = `<li><p>${it.html}</p>`;
        if (i < items.length && items[i].lvl > it.lvl) li += level(items[i].lvl);
        out += li + "</li>";
      }
      out += num ? "</ol>" : "</ul>";
    }
    return out;
  };
  return level(items.reduce((m, x) => Math.min(m, x.lvl), 99));
}

/** A bullet someone typed as a character instead of using a list. */
export function typedBullet(html: string): Omit<Item, "num"> | null {
  const m = html.match(/^([•●◦○▪■‣⁃])\s*(\S.*)$/s);
  return m ? { lvl: /[•●‣]/.test(m[1]) ? 0 : /[◦○⁃]/.test(m[1]) ? 1 : 2, html: m[2] } : null;
}

/** Rows of cells. Notes have no tables, so md.ts turns this into the same list of rows a Markdown table becomes. */
export function tableHtml(rows: string[][], header: boolean) {
  const full = rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
  if (!full.length) return "";
  if (Math.max(...full.map(r => r.length)) === 1) return full.map(r => `<p>${r[0]}</p>`).join("");
  return `<table>${full.map((r, i) => `<tr>${r.map(c => (i === 0 && header ? `<th>${c}</th>` : `<td>${c}</td>`)).join("")}</tr>`).join("")}</table>`;
}

/* ---------- symbol fonts ----------
   Slides are full of arrows and Greek typed as ordinary letters in the Symbol and Wingdings fonts. */
const SYMBOL: Record<string, string> = Object.fromEntries([
  ...[..."abcdefghijklmnopqrstuvwxyz"].map((c, i) => [c, [..."αβχδεφγηιϕκλμνοπθρστυϖωξψζ"][i]]),
  ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c, i) => [c, [..."ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ"][i]]),
  ...Object.entries({ 0x22: "∀", 0x24: "∃", 0x27: "∋", 0x2d: "−", 0x40: "≅", 0x5c: "∴", 0x5e: "⊥", 0xa2: "′", 0xa3: "≤", 0xa5: "∞", 0xab: "↔", 0xac: "←", 0xad: "↑", 0xae: "→", 0xaf: "↓", 0xb0: "°", 0xb1: "±", 0xb2: "″", 0xb3: "≥", 0xb4: "×", 0xb5: "∝", 0xb6: "∂", 0xb7: "•", 0xb8: "÷", 0xb9: "≠", 0xba: "≡", 0xbb: "≈", 0xbc: "…", 0xc5: "⊕", 0xc6: "∅", 0xc7: "∩", 0xc8: "∪", 0xc9: "⊃", 0xca: "⊇", 0xcc: "⊂", 0xcd: "⊆", 0xce: "∈", 0xcf: "∉", 0xd0: "∠", 0xd1: "∇", 0xd5: "∏", 0xd6: "√", 0xd7: "⋅", 0xd8: "¬", 0xd9: "∧", 0xda: "∨", 0xdb: "⇔", 0xdc: "⇐", 0xdd: "⇑", 0xde: "⇒", 0xdf: "⇓", 0xe5: "∑", 0xf2: "∫" }).map(([c, v]) => [String.fromCharCode(+c), v])
]);
const WINGDINGS: Record<string, string> = Object.fromEntries(Object.entries({ 0x4a: "☺", 0x4c: "☹", 0x6c: "●", 0x6e: "■", 0x71: "❑", 0x75: "◆", 0x76: "❖", 0xa7: "▪", 0xa8: "◻", 0xd8: "➢", 0xdf: "←", 0xe0: "→", 0xe1: "↑", 0xe2: "↓", 0xe7: "←", 0xe8: "→", 0xe9: "↑", 0xea: "↓", 0xef: "⇦", 0xf0: "⇨", 0xf3: "⇔", 0xfb: "✗", 0xfc: "✓", 0xfd: "☒", 0xfe: "☑" }).map(([c, v]) => [String.fromCharCode(+c), v]));
export function fromSymbolFont(t: string, font: string | null | undefined): string {
  const map = /^symbol$/i.test(font || "") ? SYMBOL : /^wingdings$/i.test(font || "") ? WINGDINGS : null;
  // some files keep these in a private range instead (U+F0xx), whatever the font is called
  return [...t].map(c => { const n = c.codePointAt(0)!, low = n >= 0xf020 && n <= 0xf0ff ? String.fromCharCode(n - 0xf000) : c; return map ? map[low] ?? (low === c ? c : " ") : low === c ? c : WINGDINGS[low] ?? " "; }).join("");
}

/* ---------- a picture's description ---------- */
/** What the author wrote about a picture. File names and the ones Office guesses by itself aren't worth keeping. */
export function altOf(s: string | null) {
  const t = (s || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (!t || /automatically generated|AI-generated content/i.test(t) || /\.(png|jpe?g|gif|emf|wmf|bmp|tiff?|svg|webp)$/i.test(t) || /^(picture|image|graphic|content placeholder|google shape;.*)[\s\d]*$/i.test(t) || /^https?:/i.test(t)) return "";
  return t.slice(0, 200);
}

/* ---------- what couldn't come along ---------- */
export type Lost = "chart" | "equation" | "video" | "recording" | "drawing" | "picture" | "embedded file";
const and = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
export class Missing {
  private list = new Map<Lost, number[]>();
  /** The last slide that fit, when the text ran past what one note holds. */
  cut: number | null = null;
  constructor(private slides: boolean) {}
  add(what: Lost, where = 0) { this.list.set(what, [...(this.list.get(what) || []), where]); }
  /** One plain sentence, or nothing when everything came in. */
  sentence(): string {
    const parts = [...this.list].map(([what, at]) => {
      const n = at.length, on = [...new Set(at)].sort((a, b) => a - b);
      const shown = on.length > 6 ? [...on.slice(0, 5).map(String), `${on.length - 5} more`] : on.map(String);
      const noun = n === 1 ? `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}` : `${n} ${what}s`;
      return noun + (this.slides ? ` on slide${on.length === 1 ? "" : "s"} ${and(shown)}` : "");
    });
    const n = [...this.list.values()].flat().length;
    const rest = this.cut === null ? "" : this.slides ? `everything after slide ${this.cut}` : "the end of the document";
    if (!parts.length && !rest) return "";
    const s = and(rest ? [...parts, rest] : parts);
    return `${s[0].toUpperCase()}${s.slice(1)} couldn't be brought in, so keep the original for ${n + (rest ? 1 : 0) === 1 ? "that" : "those"}.`;
  }
}

/** mc:AlternateContent holds a new version and a fallback for older apps. Take the new one, except where only the
    fallback has a picture of it (old embedded objects, ink). */
export function chosen(el: Element): Element[] {
  const c = [...el.children].find(x => x.localName === "Choice"), f = [...el.children].find(x => x.localName === "Fallback");
  const pick = c && f && (/\bv\b/.test(c.getAttribute("Requires") || "") || c.getElementsByTagNameNS("*", "contentPart").length) ? f : c || f;
  return pick ? [...pick.children] : [];
}
/** Lets the page breathe between slides, so a big deck never freezes it. */
export const breathe = () => new Promise<void>(r => setTimeout(r, 0));
