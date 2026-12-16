/*
  A marker dropped on a spot of a PDF page reads the words there, so it can explain a definition on a scanned handout
  or a slide whose text is a picture just as it does on highlighted text.

  Where the page has a text layer (most exported lectures), the words come from it. Where it doesn't (scans, photos of
  the board, slides exported as images), the page is read on this device by the same OCR the teacher workspace uses:
  its files are served by LiveBoard, and the picture never leaves the device. Only the words read go to the AI, the
  same as a highlighted passage.

  The passage is the paragraph nearest the point: the closest line, then the lines above and below it that sit as
  close together as lines of one paragraph do, in the same column. Nothing close (a marker on a diagram) gives "".
*/

/** A line of text on a page, as fractions of the page's width and height. */
export type Line = { text: string; x: number; y: number; w: number; h: number };

const MAX_LINES = 8, MAX_CHARS = 900, NEAR = 0.1;

export function passageNear(lines: Line[], px: number, py: number): string {
  const ls = lines.filter(l => l.text.trim() && l.h > 0).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!ls.length) return "";
  const dist = (l: Line) => {
    const dy = py < l.y ? l.y - py : py > l.y + l.h ? py - (l.y + l.h) : 0;
    const dx = px < l.x ? l.x - px : px > l.x + l.w ? px - (l.x + l.w) : 0;
    return dy + dx * 0.5;
  };
  let at = 0;
  ls.forEach((l, i) => { if (dist(l) < dist(ls[at])) at = i; });
  if (dist(ls[at]) > NEAR) return "";
  const lh = [...ls].map(l => l.h).sort((a, b) => a - b)[ls.length >> 1];
  const sameCol = (a: Line, b: Line) => a.x < b.x + b.w && b.x < a.x + a.w; // they overlap across the page
  const close = (upper: Line, lower: Line) => lower.y - (upper.y + upper.h) < lh * 1.1 && sameCol(upper, lower);
  let lo = at, hi = at;
  const size = () => ls.slice(lo, hi + 1).reduce((n, l) => n + l.text.length + 1, 0);
  while (hi - lo + 1 < MAX_LINES) {
    const up = lo > 0 && close(ls[lo - 1], ls[lo]), down = hi < ls.length - 1 && close(ls[hi], ls[hi + 1]);
    if (!up && !down) break;
    // grow toward the nearer side first, so a long paragraph stays centred on the point
    if (down && (!up || dist(ls[hi + 1]) <= dist(ls[lo - 1]))) hi++; else lo--;
    if (size() > MAX_CHARS) { if (hi > at) hi--; else lo++; break; }
  }
  return ls.slice(lo, hi + 1).map(l => l.text.trim()).join(" ").replace(/\s+/g, " ").replace(/(\w)- (\w)/g, "$1$2").trim().slice(0, MAX_CHARS);
}

/** Lines from PDF.js's text layer on a drawn page (the invisible spans that make words selectable). */
export function linesFromTextLayer(page: HTMLElement): Line[] {
  const box = page.getBoundingClientRect();
  if (!box.width || !box.height) return [];
  const spans = [...page.querySelectorAll<HTMLElement>(".textLayer span")].filter(s => !s.querySelector("span") && (s.textContent || "").trim());
  const out: Line[] = [];
  for (const s of spans) {
    const r = s.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const l: Line = { text: s.textContent || "", x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width, h: r.height / box.height };
    // spans on one line, side by side, join into one line
    const same = out.find(o => Math.abs(o.y - l.y) < Math.min(o.h, l.h) * 0.5 && l.x - (o.x + o.w) < 0.03 && l.x >= o.x);
    if (same) { same.text += (l.x - (same.x + same.w) > 0.002 ? " " : "") + l.text; same.w = l.x + l.w - same.x; same.h = Math.max(same.h, l.h); }
    else out.push(l);
  }
  return out;
}

/** Reads a drawn page picture on this device. Lines, and the page's text in reading order. */
export async function ocrLines(canvas: HTMLCanvasElement): Promise<{ lines: Line[]; text: string }> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    workerPath: new URL("/ocr/worker.min.js", location.href).href,
    corePath: new URL("/ocr/tesseract-core-lstm.wasm.js", location.href).href,
    langPath: new URL("/ocr", location.href).href, workerBlobURL: false
  });
  try {
    const r = await worker.recognize(canvas, {}, { blocks: true });
    const W = canvas.width, H = canvas.height, lines: Line[] = [], paras: string[] = [];
    for (const b of r.data.blocks || []) for (const p of b.paragraphs) {
      const ps: string[] = [];
      for (const l of p.lines) {
        const t = l.text.replace(/\s+/g, " ").trim();
        if (!t || (l.confidence ?? 100) < 35) continue; // speckle and smudges come back as low-confidence junk
        const { x0, y0, x1, y1 } = l.bbox;
        lines.push({ text: t, x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H });
        ps.push(t);
      }
      if (ps.length) paras.push(ps.join(" "));
    }
    return { lines, text: paras.join("\n\n") };
  } finally { await worker.terminate(); }
}

/** Markers whose spot is being read right now, so their card can say so. */
export const reading = new Set<string>();
