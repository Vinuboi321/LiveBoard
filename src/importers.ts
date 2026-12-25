import { esc, toast } from "./util";
import { mdToNoteHtml } from "./md";
import { describePdf } from "./pdf";
import type { NotePdf, PdfFile } from "./types";
import { asTitle } from "./noteName";

/* Turn an uploaded lecture file into note HTML. */
/** `named`: the title is the file's first heading or line, so it keeps up with the note until the student types one. */
export interface Imported { title: string; named?: boolean; html: string | null; pdf?: NotePdf; file?: PdfFile }
export async function fileToHtml(file: File): Promise<Imported | null> {
  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120) || "Imported lecture";
  if (file.size > 40 * 1024 * 1024) { toast("That file is over 40 MB. Try a smaller export."); return null; }
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") return { title, ...(await pdfImport(file)) };
  if (/\.(md|markdown)$/i.test(file.name) || file.type === "text/markdown") {
    const html = mdToNoteHtml(await file.text());
    const first = [...new DOMParser().parseFromString(html, "text/html").body.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, pre, td, th")].map(e => e.textContent || "").find(t => t.trim());
    return { ...fromFirstLine(first, title), html };
  }
  if (/\.txt$/i.test(file.name) || file.type.startsWith("text/")) {
    const text = await file.text();
    return { ...fromFirstLine(text, title), html: textToHtml(text) };
  }
  toast("Import a .pdf, .txt or .md file.");
  return null;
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
