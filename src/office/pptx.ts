import { altOf, breathe, chosen, fromSymbolFont, Line, listHtml, tableHtml, typedBullet, type Block, type Item, type Lost, type Look, type Missing } from "./build";
import { equation, plainLetters, sub, sup } from "./omml";
import { all, attr, FileProblem, kid, kids, rels, relId, type Rel, type Zip } from "./zip";

/* A PowerPoint deck as a note: a heading for each slide, its bullets as lists, tables, pictures, and the speaker notes
   under it. Shapes are read in the order the slide lists them, which is its reading order. */

const MAX_SLIDES = 500;
interface Ctx { n: number; zip: Zip; rel: Map<string, Rel>; miss: Missing; area: number; layout: Element[]; master: Element[]; bodyStyle?: Element; logos: Set<string> }
type Say = (done: number, of: number) => void;

export async function readSlides(zip: Zip, main: string, root: Element, miss: Missing, full: (b: Block[]) => boolean, say: Say): Promise<Block[]> {
  const top = await rels(zip, main);
  const parts = kids(kid(root, "sldIdLst"), "sldId").map(s => top.get(relId(s, "id") || "")).filter((r): r is Rel => !!r && !r.external && zip.has(r.target)).map(r => r.target);
  if (!parts.length) throw new FileProblem("That presentation has no slides in it.");
  if (parts.length > MAX_SLIDES) throw new FileProblem(`That presentation has ${parts.length} slides. LiveBoard brings in up to ${MAX_SLIDES}; split it and import the parts.`);
  const sz = kid(root, "sldSz"), area = (+(attr(sz, "cx") || 0) || 12192000) * (+(attr(sz, "cy") || 0) || 6858000);

  // the same picture on slide after slide is the template (a logo, a banner), not part of the lecture
  const slideRels: Map<string, Rel>[] = [];
  const seen = new Map<string, number>();
  for (const p of parts) {
    const r = await rels(zip, p);
    slideRels.push(r);
    for (const t of new Set([...r.values()].filter(x => x.type === "image" && !x.external).map(x => x.target))) seen.set(t, (seen.get(t) || 0) + 1);
  }
  const logos = new Set([...seen].filter(([, n]) => n >= 5 && n > parts.length * 0.4).map(([t]) => t));

  const shapesOf = new Map<string, Promise<{ shapes: Element[]; rel: Map<string, Rel>; root: Element | null }>>();
  const template = (part: string | undefined) => {
    if (!part) return Promise.resolve({ shapes: [] as Element[], rel: new Map<string, Rel>(), root: null });
    if (!shapesOf.has(part)) shapesOf.set(part, (async () => { const r = await zip.xml(part); return { shapes: all(r, "sp"), rel: await rels(zip, part), root: r }; })());
    return shapesOf.get(part)!;
  };
  const linked = (r: Map<string, Rel>, type: string) => [...r.values()].find(x => x.type === type && !x.external)?.target;

  const out: Block[] = [];
  for (let i = 0; i < parts.length; i++) {
    const n = i + 1, rel = slideRels[i];
    const slide = await zip.xml(parts[i]);
    const layout = await template(linked(rel, "slideLayout")), master = await template(linked(layout.rel, "slideMaster"));
    const c: Ctx = { n, zip, rel, miss, area, layout: layout.shapes, master: master.shapes, bodyStyle: kid(master.root, "txStyles", "bodyStyle"), logos };
    const tree = kid(slide, "cSld", "spTree");
    const page = { title: "", blocks: [] as Block[], loose: 0 };
    if (tree) await shapes([...tree.children], c, page);
    if (page.loose >= 3) miss.add("drawing", n);
    const hidden = attr(slide, "show") === "0" ? " (hidden slide)" : "";
    const add: Block[] = [`<h2>${page.title ? `${n} · ${page.title}` : `Slide ${n}`}${hidden}</h2>`, ...page.blocks];
    const notes = linked(rel, "notesSlide");
    if (notes) add.push(...await speakerNotes(zip, notes));
    out.push(...add);
    if (full(out)) { out.splice(out.length - add.length); miss.cut = i; break; }
    say(n, parts.length);
    if (i % 4 === 3) await breathe();
  }
  return out;
}

async function speakerNotes(zip: Zip, part: string): Promise<string[]> {
  const root = await zip.xml(part);
  const lines = all(root, "sp").filter(s => phType(s) === "body").flatMap(s => kids(kid(s, "txBody"), "p")).map(p => paragraph(p).html()).filter(Boolean);
  return lines.length ? [`<blockquote><p><strong>Speaker notes</strong></p>${lines.map(l => `<p>${l}</p>`).join("")}</blockquote>`] : [];
}

const phOf = (sp: Element) => kid([...sp.children].find(c => /^nv/.test(c.localName)), "nvPr", "ph");
const phType = (sp: Element) => { const ph = phOf(sp); return ph ? attr(ph, "type") || "obj" : null; };

async function shapes(list: Element[], c: Ctx, page: { title: string; blocks: Block[]; loose: number }) {
  for (const el of list) {
    switch (el.localName) {
      case "AlternateContent": await shapes(chosen(el), c, page); break;
      case "grpSp": await shapes([...el.children], c, page); break;
      case "cxnSp": page.loose++; break;
      case "sp": {
        const type = phType(el);
        if (type === "dt" || type === "ftr" || type === "sldNum" || type === "hdr") break;
        const body = kid(el, "txBody");
        if ((type === "title" || type === "ctrTitle") && !page.title) { page.title = kids(body, "p").map(p => paragraph(p).html(true).replace(/<br>/g, " ")).filter(Boolean).join(" "); break; }
        const fill = kid(el, "spPr", "blipFill");
        if (fill) picture(fill, el, c, page);
        const html = body ? textBlocks(body, el, type, c) : "";
        if (html) page.blocks.push(html); else if (!type && !fill && !invisible(el)) page.loose++;
        break;
      }
      case "pic": {
        const nv = kid(el, "nvPicPr", "nvPr");
        if (kid(nv, "videoFile")) c.miss.add("video", c.n);
        else if (kid(nv, "audioFile") || kid(nv, "wavAudioFile")) { c.miss.add("recording", c.n); break; } // its picture is only a speaker icon
        const fill = kid(el, "blipFill");
        if (fill) picture(fill, el, c, page);
        break;
      }
      case "graphicFrame": await frame(el, c, page); break;
      case "contentPart": c.miss.add("drawing", c.n); break;
    }
  }
}
const invisible = (sp: Element) => { const pr = kid(sp, "spPr"); return !!kid(pr, "noFill") && (!kid(pr, "ln") || !!kid(pr, "ln", "noFill")); };

/** A table, a chart, a SmartArt diagram or something embedded from another app. */
async function frame(el: Element, c: Ctx, page: { blocks: Block[] }) {
  const data = kid(el, "graphic", "graphicData");
  const tbl = kid(data, "tbl");
  if (tbl) {
    const rows = kids(tbl, "tr").map(tr => kids(tr, "tc").filter(tc => attr(tc, "hMerge") !== "1").map(tc => kids(kid(tc, "txBody"), "p").map(p => paragraph(p).html()).filter(Boolean).join(" ")));
    const html = tableHtml(rows, attr(kid(tbl, "tblPr"), "firstRow") === "1");
    if (html) page.blocks.push(html);
    return;
  }
  const uri = attr(data, "uri") || "";
  if (/diagram/i.test(uri)) {
    const dm = relId(all(data, "relIds")[0], "dm"), r = dm ? c.rel.get(dm) : null;
    const model = r && !r.external ? await c.zip.xml(r.target) : null;
    const words = all(model, "pt").filter(p => !/^(pres|parTrans|sibTrans)$/.test(attr(p, "type") || "")).map(p => kids(kid(p, "t"), "p").map(x => paragraph(x).html()).filter(Boolean).join(" ")).filter(Boolean);
    if (words.length) page.blocks.push(listHtml(words.map(html => ({ lvl: 0, num: false, html })))); else c.miss.add("drawing", c.n);
    return;
  }
  if (/chart/i.test(uri)) { c.miss.add("chart", c.n); return; }
  // an object from another app keeps a picture of itself; without one a browser can show, say which kind it was
  const obj = all(data, "oleObj")[0], fill = kid(all(data, "pic")[0], "blipFill");
  const kind: Lost = /equation|mathtype/i.test(attr(obj, "progId") || "") ? "equation" : "embedded file";
  if (kid(fill, "blip")) picture(fill!, el, c, page, kind); else c.miss.add(kind, c.n);
}

/** Queue a picture for the slide. `lost` is what to call it if it turns out it can't be shown. */
function picture(fill: Element, owner: Element, c: Ctx, page: { blocks: Block[] }, lost: Lost = "picture") {
  const blip = kid(fill, "blip"), id = relId(blip, "embed"), r = id ? c.rel.get(id) : null;
  if (!r || r.external || !c.zip.has(r.target)) { if (r || relId(blip, "link")) c.miss.add(lost, c.n); return; } // a picture kept on the web is never fetched
  if (c.logos.has(r.target)) return;
  const ext = kid(kid(owner, "spPr", "xfrm") || kid(owner, "xfrm"), "ext"), share = ext ? +(attr(ext, "cx") || 0) * +(attr(ext, "cy") || 0) / c.area : 1;
  if (share > 0 && share < 0.003 && lost === "picture") return; // a bullet or icon the size of a letter
  page.blocks.push({ part: r.target, alt: altOf(attr(all(owner, "cNvPr")[0], "descr")), crop: cropOf(fill), where: c.n, lost });
}
/** How much of each side was cropped away on the slide, as fractions. */
export function cropOf(fill: Element): [number, number, number, number] | null {
  const s = kid(fill, "srcRect");
  if (!s) return null;
  const side = (k: string) => { const v = attr(s, k) || "0"; return Math.min(0.98, Math.max(0, /%$/.test(v) ? parseFloat(v) / 100 : +v / 100000)) || 0; };
  const c: [number, number, number, number] = [side("l"), side("t"), side("r"), side("b")];
  return c.some(Boolean) && c[0] + c[2] < 0.99 && c[1] + c[3] < 0.99 ? c : null;
}

/** A shape's text: paragraphs that have bullets become a list, the rest stay paragraphs. */
function textBlocks(body: Element, sp: Element, type: string | null, c: Ctx): string {
  const ph = phOf(sp), idx = attr(ph, "idx");
  const same = (list: Element[], byIdx: boolean) => list.find(s => { const p = phOf(s); return p && (byIdx && idx !== null ? attr(p, "idx") === idx : (attr(p, "type") || "obj") === type || (type === "obj" && attr(p, "type") === "body")); });
  const holder = type && type !== "subTitle" ? type : null;
  // where a paragraph's bullet is decided, nearest first: itself, its shape, the slide's layout, the deck's master
  const from = [kid(body, "lstStyle"), ...(type ? [same(c.layout, true), same(c.master, false)].map(s => kid(s, "txBody", "lstStyle")) : []), ...(holder ? [c.bodyStyle] : [])];
  let html = "", items: Item[] = [];
  const flush = () => { if (items.length) html += listHtml(items); items = []; };
  for (const p of kids(body, "p")) {
    const line = paragraph(p).html();
    if (!line) continue;
    const pr = kid(p, "pPr"), lvl = Math.min(8, Math.max(0, +(attr(pr, "lvl") || 0) || 0));
    let mark = "", start: number | undefined;
    for (const s of [pr, ...from.map(f => kid(f, `lvl${lvl + 1}pPr`))]) {
      const b = kids(s).find(k => /^bu(None|Char|AutoNum|Blip)$/.test(k.localName));
      if (b) { mark = b.localName; start = +(attr(b, "startAt") || 0) || undefined; break; }
    }
    if (!mark) mark = holder ? "buChar" : "buNone";
    const typed = mark === "buNone" ? typedBullet(line) : null;
    if (typed) items.push({ ...typed, num: false });
    else if (mark === "buNone") { flush(); html += `<p>${line}</p>`; } else items.push({ lvl, num: mark === "buAutoNum", start, html: line });
  }
  flush();
  return html;
}

function paragraph(p: Element): Line {
  const line = new Line();
  const walk = (list: Element[]) => {
    for (const el of list) {
      if (el.localName === "r" || el.localName === "fld") {
        const pr = kid(el, "rPr"), base = +(attr(pr, "baseline") || 0);
        if (el.localName === "fld" && /slidenum|datetime/i.test(attr(el, "type") || "")) continue;
        const on = (k: string) => /^(1|true)$/.test(attr(pr, k) || "");
        const look: Look = { b: on("b"), i: on("i"), u: !!attr(pr, "u") && attr(pr, "u") !== "none", s: /^(sng|dbl)Strike$/.test(attr(pr, "strike") || "") };
        let t = fromSymbolFont(plainLetters(kids(el, "t").map(x => x.textContent || "").join("")), attr(kid(pr, "sym"), "typeface") || attr(kid(pr, "latin"), "typeface"));
        if (base && t.trim()) t = raised(t, base > 0);
        line.add(t, look);
      } else if (el.localName === "br") line.add("\n");
      else if (el.localName === "AlternateContent") walk(chosen(el));
      else if (el.localName === "oMath") line.add(equation(el));
      else if (el.localName === "m" || el.localName === "oMathPara") walk([...el.children]); // what PowerPoint wraps an equation in
    }
  };
  walk([...p.children]);
  return line;
}
/** Superscript and subscript text (x², H₂O). "1st" and its kind read better flat. */
export const raised = (t: string, up: boolean) => (up && /^(st|nd|rd|th)$/i.test(t.trim()) ? t : (t.match(/^\s*/)![0] + (up ? sup(t.trim()) : sub(t.trim())) + t.match(/\s*$/)![0]));
