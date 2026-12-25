import { altOf, breathe, chosen, fromSymbolFont, Line, listHtml, tableHtml, typedBullet, type Block, type Item, type Look, type Lost, type Missing } from "./build";
import { equation, plainLetters } from "./omml";
import { cropOf, raised } from "./pptx";
import { all, attr, FileProblem, kid, kids, rels, relId, type Rel, type Zip } from "./zip";

/* A Word document as a note: headings, lists, bold and italics, tables, pictures, equations and footnotes. Tracked
   changes come in as if accepted; hidden text, the table of contents, headers and footers stay out. */

interface Style { base: string | null; name: string; head: number | null; num: { id: string; lvl: number } | null; look: Look }
interface Level { num: boolean; none: boolean; start: number }
interface Doc { zip: Zip; rel: Map<string, Rel>; miss: Missing; styles: Map<string, Style>; nums: Map<string, Level[]>; count: Map<string, number>; notes: Element[]; noteText: Map<string, Element>; fields: boolean[] }

const on = (pr: Element | undefined, k: string): boolean | undefined => { const e = kid(pr, k); return e ? !/^(0|false|none|off)$/.test(attr(e, "val") ?? "1") : undefined; };

export async function readPages(zip: Zip, main: string, root: Element, miss: Missing, full: (b: Block[]) => boolean): Promise<Block[]> {
  const body = kid(root, "body");
  if (!body) throw new FileProblem("That document has nothing in it.");
  const rel = await rels(zip, main);
  const part = async (type: string) => { const r = [...rel.values()].find(x => x.type === type && !x.external); return r ? zip.xml(r.target) : null; };
  const noteText = new Map<string, Element>();
  for (const [type, tag] of [["footnotes", "footnote"], ["endnotes", "endnote"]] as const)
    for (const f of kids(await part(type), tag)) if (!attr(f, "type") || attr(f, "type") === "normal") noteText.set(`${tag}:${attr(f, "id")}`, f);
  const d: Doc = { zip, rel, miss, styles: readStyles(await part("styles")), nums: readNumbering(await part("numbering")), count: new Map(), notes: [], noteText, fields: [] };

  const out: Block[] = [];
  let items: Item[] = [];
  const flush = () => { if (items.length) out.push(listHtml(items)); items = []; };
  let i = 0;
  const blocks = async (list: Element[]): Promise<boolean> => {
    for (const el of list) {
      if (el.localName === "p") {
        const p = para(el, d);
        const line = p.head ? p.line.html(true).replace(/<br>/g, " ") : p.line.html();
        if (line && p.head) { flush(); out.push(`<h${p.head}>${line}</h${p.head}>`); }
        else if (line && p.item) items.push({ ...p.item, html: line });
        else if (line && typedBullet(line)) items.push({ ...typedBullet(line)!, num: false });
        else if (line) { flush(); out.push(`<p>${line}</p>`); }
        if (p.pics.length) { flush(); out.push(...p.pics); }
        if (p.boxes.length) { flush(); if (!(await blocks(p.boxes))) return false; }
      } else if (el.localName === "tbl") {
        flush();
        const t = table(el, d);
        if (t.boxed) { if (!(await blocks(t.boxed))) return false; } else { if (t.html) out.push(t.html); out.push(...t.pics); }
      } else if (el.localName === "sdt") {
        if (/table of contents/i.test(attr(kid(el, "sdtPr", "docPartObj", "docPartGallery"), "val") || "")) continue;
        if (!(await blocks([...(kid(el, "sdtContent")?.children || [])]))) return false;
      } else if (el.localName === "AlternateContent") { if (!(await blocks(chosen(el)))) return false; }
      else if (/^(ins|moveTo|customXml|smartTag)$/.test(el.localName)) { if (!(await blocks([...el.children]))) return false; }
      else if (el.localName === "altChunk") miss.add("embedded file");
      if (++i % 200 === 0) { if (full(out)) return false; await breathe(); }
    }
    return true;
  };
  const whole = await blocks([...body.children]);
  flush();
  if (!whole || full(out)) { while (out.length && full(out)) out.pop(); miss.cut = 0; }
  else if (d.notes.length) {
    out.push("<h3>Footnotes</h3>", listHtml(d.notes.map(f => {
      const line = new Line();
      for (const p of all(f, "p")) { if (line.text()) line.add(" "); for (const c of p.children) inline(c, line, d, {}, [], []); }
      return { lvl: 0, num: true, html: line.html() || "…" };
    })));
  }
  return out;
}

function readStyles(root: Element | null) {
  const m = new Map<string, Style>();
  for (const s of kids(root, "style")) {
    const pr = kid(s, "pPr"), r = kid(s, "rPr"), name = attr(kid(s, "name"), "val") || "", lvl = attr(kid(pr, "outlineLvl"), "val"), np = kid(pr, "numPr");
    const named = name.match(/^heading (\d)/i);
    const head = named ? +named[1] : /^title$/i.test(name) ? 1 : lvl !== null && +lvl < 9 ? +lvl + 1 : null;
    m.set(attr(s, "styleId") || "", { base: attr(kid(s, "basedOn"), "val"), name, head, num: np ? { id: attr(kid(np, "numId"), "val") || "", lvl: +(attr(kid(np, "ilvl"), "val") || 0) } : null, look: attr(s, "type") === "character" ? { b: on(r, "b"), i: on(r, "i"), u: on(r, "u"), s: on(r, "strike") } : {} });
  }
  return m;
}
/** Something a style says, or the style it's based on. */
function styled<T>(d: Doc, id: string | null, pick: (s: Style) => T | null): T | null {
  for (let n = 0; id && n < 20; n++) { const s = d.styles.get(id); if (!s) return null; const v = pick(s); if (v !== null && v !== undefined) return v; id = s.base; }
  return null;
}
function readNumbering(root: Element | null) {
  const level = (l: Element): Level => { const f = attr(kid(l, "numFmt"), "val") || "decimal"; return { num: f !== "bullet" && f !== "none", none: f === "none", start: +(attr(kid(l, "start"), "val") || 1) || 1 }; };
  const abs = new Map(kids(root, "abstractNum").map(a => [attr(a, "abstractNumId"), a]));
  const out = new Map<string, Level[]>();
  for (const n of kids(root, "num")) {
    const list: Level[] = [];
    for (const l of kids(abs.get(attr(kid(n, "abstractNumId"), "val")), "lvl")) list[+(attr(l, "ilvl") || 0)] = level(l);
    for (const o of kids(n, "lvlOverride")) {
      const at = +(attr(o, "ilvl") || 0), l = kid(o, "lvl"), s = attr(kid(o, "startOverride"), "val");
      if (l) list[at] = level(l);
      if (s && list[at]) list[at] = { ...list[at], start: +s || 1 };
    }
    out.set(attr(n, "numId") || "", list);
  }
  return out;
}

function para(p: Element, d: Doc) {
  const pr = kid(p, "pPr"), style = attr(kid(pr, "pStyle"), "val");
  const line = new Line(), pics: Block[] = [], boxes: Element[] = [];
  const name = styled(d, style, s => s.name || null) || "";
  if (/^toc (\d|heading)/i.test(name)) return { line, pics, boxes, head: 0, item: null };
  for (const el of p.children) inline(el, line, d, {}, pics, boxes);
  const own = attr(kid(pr, "outlineLvl"), "val");
  const lvl = own !== null && +own < 9 ? +own + 1 : styled(d, style, s => s.head) || 0;
  const head = Math.min(3, lvl);
  let item: Omit<Item, "html"> | null = null;
  if (!head && line.text()) {
    const np = kid(pr, "numPr"), s = styled(d, style, x => (x.num?.id ? x.num : null));
    const id = (np && attr(kid(np, "numId"), "val")) ?? s?.id, at = +((np && attr(kid(np, "ilvl"), "val")) ?? s?.lvl ?? 0);
    const l = id && id !== "0" ? d.nums.get(id)?.[at] : undefined;
    if (l && !l.none) {
      // Word counts on across a paragraph in between, and starts deeper levels again
      const n = d.count.get(`${id}:${at}`) ?? l.start;
      d.count.set(`${id}:${at}`, n + 1);
      for (let k = at + 1; k < 9; k++) d.count.delete(`${id}:${k}`);
      // "List Bullet 2" is a list of its own whose depth is only in its name
      item = { lvl: at || +(name.match(/^list (?:bullet|number) ([2-5])$/i)?.[1] || 1) - 1, num: l.num, start: n };
    }
  }
  return { line, pics, boxes, head, item };
}

function inline(el: Element, line: Line, d: Doc, look: Look, pics: Block[], boxes: Element[]) {
  switch (el.localName) {
    case "r": {
      const pr = kid(el, "rPr"), cs = attr(kid(pr, "rStyle"), "val");
      if (on(pr, "vanish")) return;
      const pick = (k: string, s: keyof Look) => on(pr, k) ?? styled(d, cs, x => x.look[s] ?? null) ?? look[s];
      const mine: Look = { b: pick("b", "b"), i: pick("i", "i"), u: pick("u", "u"), s: pick("strike", "s") };
      const v = attr(kid(pr, "vertAlign"), "val"), font = attr(kid(pr, "rFonts"), "ascii");
      for (const c of el.children) {
        switch (c.localName) {
          case "t": if (!d.fields.includes(true)) { const t = fromSymbolFont(plainLetters(c.textContent || ""), font); line.add((v === "superscript" || v === "subscript") && t.trim() ? raised(t, v === "superscript") : t, mine); } break;
          case "tab": line.add(" "); break;
          case "br": line.add(attr(c, "type") === "page" ? " " : "\n"); break;
          case "cr": line.add("\n"); break;
          case "noBreakHyphen": line.add("-"); break;
          case "sym": line.add(fromSymbolFont(String.fromCodePoint(parseInt(attr(c, "char") || "20", 16) || 32), attr(c, "font")), mine); break;
          case "fldChar": { // from begin to separate is a field's code; from there to end is what it shows. Fields can sit inside each other
            const t = attr(c, "fldCharType");
            if (t === "begin") d.fields.push(true); else if (t === "separate") d.fields[d.fields.length - 1] = false; else d.fields.pop();
            break;
          }
          case "footnoteReference": case "endnoteReference": {
            const f = d.noteText.get(`${c.localName.replace("Reference", "")}:${attr(c, "id")}`);
            if (f) { d.notes.push(f); line.add(`[${d.notes.length}]`); }
            break;
          }
          case "drawing": case "pict": case "object": drawing(c, d, pics, boxes); break;
          case "AlternateContent": for (const x of chosen(c)) if (/^(drawing|pict|object)$/.test(x.localName)) drawing(x, d, pics, boxes); break;
        }
      }
      break;
    }
    case "oMath": line.add(equation(el)); break;
    case "oMathPara": for (const m of kids(el, "oMath")) line.add((line.text() ? "\n" : "") + equation(m)); break;
    case "hyperlink": case "ins": case "moveTo": case "smartTag": case "fldSimple": case "customXml": case "dir": case "bdo":
      for (const c of el.children) inline(c, line, d, look, pics, boxes); break;
    case "sdt": for (const c of kid(el, "sdtContent")?.children || []) inline(c, line, d, look, pics, boxes); break;
    case "AlternateContent": for (const c of chosen(el)) inline(c, line, d, look, pics, boxes); break;
  }
}

/** Something placed in the text: a picture, a text box, a chart, a SmartArt diagram or an object from another app. */
function drawing(el: Element, d: Doc, pics: Block[], boxes: Element[]) {
  const lost: Lost = /equation|mathtype/i.test(attr(all(el, "OLEObject")[0], "ProgID") || "") ? "equation" : el.localName === "object" ? "embedded file" : "picture";
  const alt = altOf(attr(all(el, "docPr")[0], "descr") || attr(all(el, "shape")[0], "alt"));
  let found = false;
  const take = (id: string | null, crop: [number, number, number, number] | null) => {
    if (!id) return;
    found = true;
    const r = d.rel.get(id);
    if (!r || r.external || !d.zip.has(r.target)) { d.miss.add(lost); return; }
    pics.push({ part: r.target, alt, crop, where: 0, lost });
  };
  for (const b of all(el, "blip")) { if (b.closest("txbxContent")) continue; if (relId(b, "embed")) take(relId(b, "embed"), b.parentElement ? cropOf(b.parentElement) : null); else if (relId(b, "link")) { found = true; d.miss.add(lost); } }
  if (!found) for (const b of all(el, "imagedata")) take(relId(b, "id"), null);
  const text = all(el, "txbxContent").filter(t => !t.parentElement?.closest("txbxContent"));
  for (const t of text) boxes.push(...t.children);
  if (found || text.length) return;
  if (all(el, "chart").length) d.miss.add("chart");
  else if (all(el, "relIds").length || all(el, "wsp").length > 1) d.miss.add("drawing");
  else if (el.localName === "object") d.miss.add(lost);
}

/** A table's rows. One used only to lay out the page (a single cell, or a box around lists and headings) is opened up. */
function table(tbl: Element, d: Doc): { html: string; pics: Block[]; boxed?: Element[] } {
  const rows = all(tbl, "tr").filter(r => nearestTable(r) === tbl).map(r => cells(r));
  if (rows.every(r => r.length <= 1)) return { html: "", pics: [], boxed: rows.flatMap(r => r.flatMap(c => [...c.children].filter(x => x.localName !== "tcPr"))) };
  const pics: Block[] = [];
  const text = rows.map(r => r.map(c => all(c, "p").map(p => { const x = para(p, d); pics.push(...x.pics); for (const b of x.boxes) if (b.localName === "p") { const y = para(b, d); if (y.line.text()) x.line.add(" " + y.line.text()); } return x.line.html(); }).filter(Boolean).join(" ")));
  const first = attr(kid(tbl, "tblPr", "tblLook"), "firstRow"), val = attr(kid(tbl, "tblPr", "tblLook"), "val");
  const header = first ? first === "1" : val ? !!(parseInt(val, 16) & 0x20) : false;
  return { html: tableHtml(text, header), pics };
}
const cells = (r: Element): Element[] => [...r.children].flatMap(c => (c.localName === "tc" ? [c] : c.localName === "sdt" ? kids(kid(c, "sdtContent"), "tc") : []));
const nearestTable = (r: Element) => { let e = r.parentElement; while (e && e.localName !== "tbl") e = e.parentElement; return e; };
