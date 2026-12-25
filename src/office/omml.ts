import { attr, kid, kids } from "./zip";

/* Equations from PowerPoint and Word (Office Math), written out in plain characters: x², (a + b)/c, √(1 − x), ∑_(i=1)^n.
   They read well, can be searched and marked, and survive every place a note goes. */

const SUP: Record<string, string> = Object.fromEntries([..."0123456789+-=()abcdefghijklmnoprstuvwxyzTβγδθ"].map((c, i) => [c, [..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᵀᵝᵞᵟᶿ"][i]]));
const SUB: Record<string, string> = Object.fromEntries([..."0123456789+-=()aehijklmnoprstuvxβγρφχ"].map((c, i) => [c, [..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ"][i]]));
const small = (s: string, map: Record<string, string>) => { const t = [...s.replace(/−/g, "-").replace(/\s+/g, "")]; return t.length && t.every(c => map[c]) ? t.map(c => map[c]).join("") : null; };
const simple = (s: string) => /^[\p{L}\p{N}.∞′″]+$/u.test(s) || [...s].length <= 1;
const group = (s: string) => (simple(s) || /^\([^()]*\)$/.test(s) ? s : `(${s})`);
export const sup = (s: string) => (s ? small(s, SUP) ?? `^${group(s)}` : "");
export const sub = (s: string) => (s ? small(s, SUB) ?? `_${group(s)}` : "");

/** Office writes variables in the maths alphabets (𝑥, 𝐀); plain letters read the same and can be searched. */
export const plainLetters = (s: string) => s.replace(/[\u{1D400}-\u{1D7FF}\u210E]/gu, c => c.normalize("NFKC"));

const ACCENT: Record<string, string> = { "\u0302": "\u0302", "^": "\u0302", "\u0303": "\u0303", "~": "\u0303", "\u0304": "\u0304", "\u0305": "\u0304", "¯": "\u0304", "\u0307": "\u0307", "\u0308": "\u0308", "\u20D7": "\u20D7", "→": "\u20D7", "\u030C": "\u030C", "\u0301": "\u0301", "\u0300": "\u0300", "\u0306": "\u0306" };
const over = (s: string, mark: string) => ([...s].length === 1 ? s + mark : `${group(s)}${mark}`);

export function mathText(el: Element, depth = 0): string {
  if (depth > 60) return "";
  const part = (name: string) => { const k = kid(el, name); return k ? inside(k) : ""; };
  const inside = (e: Element) => [...e.children].map(c => mathText(c, depth + 1)).join("");
  const val = (pr: string, name: string) => { const k = kid(el, pr, name); return k ? attr(k, "val") ?? "" : null; };
  switch (el.localName) {
    case "t": return plainLetters(el.textContent || "");
    case "r": return kids(el, "t").map(t => plainLetters(t.textContent || "")).join("");
    case "f": { const n = part("num"), d = part("den"); return val("fPr", "type") === "noBar" ? `(${n} ${d})` : `${group(n)}/${group(d)}`; }
    case "sSup": return group(part("e")) + sup(part("sup"));
    case "sSub": return group(part("e")) + sub(part("sub"));
    case "sSubSup": return group(part("e")) + sub(part("sub")) + sup(part("sup"));
    case "sPre": return sup(part("sup")) + sub(part("sub")) + part("e");
    case "rad": { const deg = part("deg"), e = part("e"), root = deg === "3" ? "∛" : deg === "4" ? "∜" : sup(deg) + "√"; return root + (simple(e) ? e : `(${e})`); }
    case "nary": { const e = part("e"); return `${val("naryPr", "chr") ?? "∫"}${sub(part("sub"))}${sup(part("sup"))} ${e}`; }
    case "d": {
      const open = val("dPr", "begChr") ?? "(", close = val("dPr", "endChr") ?? ")", sep = val("dPr", "sepChr") || ", ";
      const body = kids(el, "e").map(inside).join(sep);
      // a fraction bracketed by its own parentheses doesn't need a second pair
      return open + body + close;
    }
    case "func": { const f = part("fName"), e = part("e"); return f + (/^[([{|]/.test(e) ? "" : " ") + e; }
    case "limLow": return part("e") + (part("lim") ? `(${part("lim")})` : "");
    case "limUpp": return part("e") + sup(part("lim"));
    case "acc": { const c = val("accPr", "chr") ?? "\u0302"; return over(part("e"), ACCENT[c] || c); }
    case "bar": return val("barPr", "pos") === "top" ? over(part("e"), "\u0304") : part("e") + "\u0332";
    case "m": return `[${kids(el, "mr").map(r => kids(r, "e").map(inside).join(", ")).join("; ")}]`;
    case "eqArr": return kids(el, "e").map(inside).join("; ").replace(/&/g, "");
    case "br": return " ";
    default: return /Pr$/.test(el.localName) ? "" : inside(el);
  }
}
export const equation = (el: Element) => mathText(el).replace(/\s+/g, " ").trim();
