import type { NotePdf } from "./types";

/* PDF.js, loaded only when a PDF is imported or opened. */
type PdfJs = typeof import("pdfjs-dist");
let lib: Promise<PdfJs> | null = null;
export function pdfjs(): Promise<PdfJs> {
  if (!lib) lib = (async () => {
    const pdfjs = await import("pdfjs-dist");
    if (import.meta.env.VITE_ARTIFACT) {
      // Inside an artifact there's no separate worker file, so PDF.js runs its worker code on the page.
      (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.min.mjs");
    } else {
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    }
    return pdfjs;
  })();
  return lib;
}

export const MAX_PAGES = 300;
const PAGE_TEXT_CAP = 6000; // characters kept per page for search and AI context
const TOTAL_TEXT_CAP = 400_000; // keeps the synced note well under the server's 2 MB record limit

export async function openPdf(data: ArrayBuffer | Uint8Array) {
  const lib = await pdfjs();
  return lib.getDocument({ data: data instanceof Uint8Array ? data : new Uint8Array(data), isEvalSupported: false }).promise.catch((e: Error) => {
    if (/password/i.test(e?.name + e?.message)) throw new Error("That PDF is password-protected. Save an unlocked copy and import that.");
    throw new Error("That PDF couldn't be read. It may be damaged; try exporting it again.");
  });
}

/** A short id from the file's bytes, so the same PDF added again (or on another device) is recognised. */
export async function fileHash(bytes: ArrayBuffer) {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return "pdf_" + [...new Uint8Array(d)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Read a PDF's page count, page sizes and text (one string per page, lines joined in reading order). */
export async function describePdf(bytes: ArrayBuffer, name: string): Promise<NotePdf> {
  const doc = await openPdf(bytes.slice(0));
  try {
    if (doc.numPages > MAX_PAGES) throw new Error(`That PDF has ${doc.numPages} pages. LiveBoard shows up to ${MAX_PAGES}; split it and import the parts.`);
    const text: string[] = [], size: [number, number][] = [];
    let total = 0;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      size.push([Math.round(vp.width * 100) / 100, Math.round(vp.height * 100) / 100]);
      const tc = await page.getTextContent();
      let t = "";
      for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
        if (typeof it.str !== "string") continue;
        t += it.str + (it.hasEOL ? "\n" : "");
      }
      t = t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, PAGE_TEXT_CAP);
      if (total + t.length > TOTAL_TEXT_CAP) t = t.slice(0, Math.max(0, TOTAL_TEXT_CAP - total));
      total += t.length;
      text.push(t);
      page.cleanup();
    }
    return { fileId: await fileHash(bytes), name: name.slice(0, 200), pages: doc.numPages, text, size };
  } finally { void doc.destroy(); }
}
