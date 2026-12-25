import { esc, toast } from "./util";
import { mdToNoteHtml } from "./md";
import { describePdf } from "./pdf";
import type { NotePdf, PdfFile } from "./types";
import { asTitle } from "./noteName";

/* Turn an uploaded lecture file into note HTML. */
/** `named`: the title is the file's first heading or line, so it keeps up with the note until the student types one. */
export interface Imported { title: string; named?: boolean; html: string | null; pdf?: NotePdf; file?: PdfFile; missing?: string }
const OPENS = "LiveBoard opens PDF, PowerPoint (.pptx), Word (.docx), .txt and .md files. Save it as a PDF and import that.";

/** Reads one file on the device. Throws with a sentence to show when it can't. */
export async function fileToHtml(file: File): Promise<Imported> {
  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120) || "Imported lecture";
  const ext = (file.name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
  if (!file.size) throw new Error(/^(pages|key|numbers)$/.test(ext) ? APPLE : "That file is empty. If it's still downloading, wait for it to finish and try again.");
  if (/^g(doc|slides|sheet)$/.test(ext)) throw new Error(GOOGLE);
  if (/^(key|pages|numbers)$/.test(ext)) throw new Error(APPLE);
  // what a file is comes from its first bytes: names are often wrong, and phones sometimes leave the ending off
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer()), starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Error(await oldOrLocked(file, ext));
  if (starts(0x50, 0x4b) && !/^(txt|md|markdown)$/.test(ext)) {
    toast("Reading your file…", 60_000);
    const r = await (await import("./office")).readOffice(file, m => toast(m, 60_000));
    return { title, html: r.html, missing: r.missing };
  }
  if (/^(pptx|ppsx|pptm|potx|docx|docm|dotx)$/.test(ext)) throw new Error("That file couldn't be read. It may be damaged; open it in the app it was made in, save it again and import that.");
  if (/^(ppt|pps|doc|dot)$/.test(ext)) throw new Error(OLD(ext)); // not even the old format inside, but the way out is the same
  if (file.size > 40 * 1024 * 1024) throw new Error("That file is over 40 MB. Try a smaller export.");
  if (ext === "pdf" || file.type === "application/pdf" || starts(0x25, 0x50, 0x44, 0x46)) return { title, ...(await pdfImport(file)) };
  if (/^(md|markdown)$/.test(ext) || file.type === "text/markdown") {
    const html = mdToNoteHtml(await file.text());
    const first = [...new DOMParser().parseFromString(html, "text/html").body.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, pre, td, th")].map(e => e.textContent || "").find(t => t.trim());
    return { ...fromFirstLine(first, title), html };
  }
  if (ext === "txt" || (file.type.startsWith("text/") && !/html|rtf|csv/.test(file.type))) {
    const text = await file.text();
    return { ...fromFirstLine(text, title), html: textToHtml(text) };
  }
  throw new Error(OPENS);
}

const APPLE = "LiveBoard can't open Keynote or Pages files. In that app, choose File, Export To, then PDF (on an iPad: Share, Export), and import the PDF.";
export const GOOGLE = "LiveBoard can't open Google Docs links. In Google Docs or Slides, choose File, Download, then PDF, and import that file.";
const OLD = (ext: string) => /^(ppt|pps)$/.test(ext) ? "That's an older PowerPoint file. Open it, save it as .pptx or PDF, and import that." : "That's an older Word file. Open it, save it as .docx or PDF, and import that.";
/** Old .ppt and .doc files, and new ones with a password, share the same outer format; a name inside tells them apart. */
async function oldOrLocked(file: File, ext: string): Promise<string> {
  const h = new DataView(await file.slice(0, 512).arrayBuffer());
  const has = (bytes: Uint8Array, name: string) => new TextDecoder("utf-16le").decode(bytes).includes(name);
  if (h.byteLength === 512) {
    const at = (h.getUint32(48, true) + 1) * 2 ** Math.min(12, h.getUint16(30, true));
    const dir = new Uint8Array(await file.slice(at, at + 4096).arrayBuffer());
    if (has(dir, "EncryptedPackage")) return "That file is password-protected. Open it, take the password off, save it and import that.";
    if (has(dir, "PowerPoint Document")) return OLD("ppt");
    if (has(dir, "WordDocument")) return OLD("doc");
  }
  if (/^(pptx|ppsx|docx|pptm|docm)$/.test(ext)) return "That file is password-protected or in an older format. Open it, save it as a PDF and import that.";
  return /^(ppt|pps|doc|dot)$/.test(ext) ? OLD(ext) : OPENS;
}

/** An imported text is called what a typed one would be: its first line, or the file's name when it has no words. */
function fromFirstLine(text: string | undefined, fileName: string) {
  const first = asTitle((text || "").replace(/^\uFEFF/, "").split(/\r?\n/).find(l => l.trim()) || "");
  return first ? { title: first, named: true } : { title: fileName };
}

export function textToHtml(t: string) {
  return t.replace(/\r/g, "").split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p).replace(/\n/g, " ")}</p>`).join("") || "<p></p>";
}

/** A PDF is kept as itself: its pages are shown as they are, and its text is read for search, recall and markers. */
async function pdfImport(file: File): Promise<{ html: null; pdf: NotePdf; file: PdfFile }> {
  toast("Reading PDF…", 8000);
  const bytes = await file.arrayBuffer();
  const pdf = await describePdf(bytes, file.name);
  return { html: null, pdf, file: { id: pdf.fileId, name: pdf.name, bytes: new Blob([bytes], { type: "application/pdf" }), size: bytes.byteLength, at: Date.now() } };
}
