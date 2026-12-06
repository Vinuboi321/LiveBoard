import { esc, toast } from "./util";
import { mdToNoteHtml } from "./md";
import { describePdf } from "./pdf";
import type { NotePdf, PdfFile } from "./types";

/* Turn an uploaded lecture file into note HTML. */
export interface Imported { title: string; html: string | null; pdf?: NotePdf; file?: PdfFile }
export async function fileToHtml(file: File): Promise<Imported | null> {
  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120) || "Imported lecture";
  if (file.size > 40 * 1024 * 1024) { toast("That file is over 40 MB. Try a smaller export."); return null; }
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") return { title, ...(await pdfImport(file)) };
  if (/\.(md|markdown)$/i.test(file.name) || file.type === "text/markdown") return { title, html: mdToNoteHtml(await file.text()) };
  if (/\.txt$/i.test(file.name) || file.type.startsWith("text/")) return { title, html: textToHtml(await file.text()) };
  toast("Import a .pdf, .txt or .md file.");
  return null;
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
