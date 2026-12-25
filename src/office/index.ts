import DOMPurify from "dompurify";
import { PIC_SRC, shrink } from "../editor/picture";
import { tablesToLists } from "../md";
import { esc, htmlText } from "../util";
import { breathe, Missing, type Block, type Pic } from "./build";
import { readPages } from "./docx";
import { measure } from "./measure";
import { readSlides } from "./pptx";
import { FileProblem, MAX_PICTURE, rels, Zip } from "./zip";

/* PowerPoint (.pptx) and Word (.docx) files, read on the device and turned into a note. Loaded only when one is
   imported. Nothing in the file runs and nothing it links to is fetched: only its words, their shape and its pictures
   are taken, and the result is cleaned like anything else that arrives from outside. */

const MAX_FILE = 300 * 1024 * 1024; // read a part at a time, so a big deck is mostly pictures left on disk
/* A note syncs as one record of about 2 MB (sync.ts). Its text is stored twice, once laid out and once plain for search;
   pictures get what's left, with room to spare for the student's own markers and writing. */
const TEXT_ROOM = 1_150_000, NOTE_ROOM = 1_650_000, PICTURE_ROOM = 1_400_000;
const ENOUGH = 170_000, TOO_SMALL = 16_000;

export interface Read { html: string; kind: "slides" | "document"; missing: string }

export async function readOffice(file: Blob, say: (msg: string) => void): Promise<Read> {
  if (file.size > MAX_FILE) throw new FileProblem("That file is over 300 MB. Save it as a PDF, or split it, and import that.");
  const zip = await Zip.open(file);
  const main = [...(await rels(zip, "")).values()].find(r => r.type === "officeDocument" && !r.external)?.target;
  const root = main ? await zip.xml(main) : null;
  if (!main || !root) throw new FileProblem(whatElse(zip));
  const slides = root.localName === "presentation";
  if (!slides && root.localName !== "document") throw new FileProblem(root.localName === "workbook" ? "LiveBoard doesn't open spreadsheets. Save it as a PDF and import that." : whatElse(zip));

  const miss = new Missing(slides);
  let cost = 0, counted: Block[] = [];
  const full = (blocks: Block[]) => { // only what's new since last time is measured
    if (blocks.length < counted.length) { cost = 0; counted = []; }
    for (const b of blocks.slice(counted.length)) if (typeof b === "string") cost += weigh(b);
    counted = blocks.slice();
    return cost > TEXT_ROOM;
  };
  const blocks = slides
    ? await readSlides(zip, main, root, miss, full, (n, of) => { if (of > 20 && n % 10 === 0) say(`Reading slide ${n} of ${of}…`); })
    : await readPages(zip, main, root, miss, full);
  full(blocks);
  const body = await withPictures(zip, blocks, Math.min(PICTURE_ROOM, NOTE_ROOM - cost), miss, say);
  const missing = miss.sentence();
  const html = clean((missing ? `<p><em>${esc(missing)}</em></p>` : "") + body);
  if (!htmlText(html) && !html.includes("<img")) throw new FileProblem(`LiveBoard found nothing to read in that ${slides ? "presentation" : "document"}. If its pages are pictures, save it as a PDF and import that.`);
  return { html, kind: slides ? "slides" : "document", missing };
}

const utf8 = new TextEncoder();
/** Roughly what a block takes up in the saved note: its words twice, and the wrapping around each piece. */
const weigh = (html: string) => utf8.encode(htmlText(html)).length * 2 + (html.match(/<[a-z]/g)?.length || 0) * 70;

const whatElse = (zip: Zip) =>
  zip.has("index/document.iwa") || zip.has("index.zip") || zip.has("index.apxl") ? "That's a Keynote or Pages file. Open it there, choose File, Export To, then PDF, and import the PDF."
    : zip.has("content.xml") ? "LiveBoard can't open OpenDocument files. Save it as a PDF, .pptx or .docx and import that."
      : "That isn't a PowerPoint or Word file LiveBoard can read. Save it as a PDF and import that.";

/** Put each picture in its place, shrunk to share the room fairly: what a small one doesn't use goes to the rest. */
async function withPictures(zip: Zip, blocks: Block[], room: number, miss: Missing, say: (msg: string) => void) {
  const total = blocks.filter(b => typeof b !== "string").length;
  let left = total, done = 0, last = Date.now();
  const out: string[] = [];
  for (const b of blocks) {
    if (typeof b === "string") { out.push(b); continue; }
    const src = await one(zip, b, Math.min(ENOUGH, Math.max(TOO_SMALL, room / left)), room);
    left--; done++;
    if (src) { room -= src.length; out.push(`<img src="${src}" alt="${esc(b.alt)}">`); } else miss.add(b.lost, b.where);
    if (Date.now() - last > 900) { last = Date.now(); say(`Bringing in pictures, ${done} of ${total}…`); }
    await breathe();
  }
  return out.join("");
}
async function one(zip: Zip, p: Pic, target: number, room: number): Promise<string | null> {
  if (room < TOO_SMALL) return null;
  let bytes: Uint8Array | null;
  try { bytes = await zip.bytes(p.part, MAX_PICTURE); } catch { return null; } // one bad picture doesn't lose the lecture
  const m = bytes && measure(bytes);
  if (!bytes || !m) return null;
  try { const src = await shrink(new Blob([bytes], { type: m.type }), target, p.crop || undefined); return src.length <= room ? src : null; } catch { return null; }
}

/** The same rule as pasted text: only plain formatting and inline pictures, and never anything that looks like a marker. */
function clean(html: string) {
  const box = DOMPurify.sanitize(html, { ALLOWED_TAGS: ["p", "h1", "h2", "h3", "ul", "ol", "li", "strong", "em", "u", "s", "br", "blockquote", "table", "tbody", "tr", "th", "td", "img"], ALLOWED_ATTR: ["src", "alt", "start"], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM: true }) as HTMLElement;
  box.querySelectorAll("img").forEach(i => { if (!PIC_SRC.test(i.getAttribute("src") || "")) i.remove(); });
  tablesToLists(box, false);
  return box.innerHTML;
}
