import { note } from "../store";
import type { Note, PageSize, Paper, Stroke } from "../types";
import { box, inkControls } from "./ink";

/*
  The sheet and its pages. A note is one sheet of paper that reaches the edges of the screen (page.css), and its pattern
  (lines, grid or dots) runs edge to edge. It's one long sheet unless the note is set to pages of a set size (Letter, A4
  or a 16:9 slide):
  - auto: the note is split into pages as you write; a new page appears when the writing reaches the end of the last;
  - manual: you add each page with Add page, picking its paper (the last page's paper is offered first).
  The writing itself (text and ink) still flows as one column, so nothing is cut when the size changes.

  The column the writing is in is what ink is measured by: a stroke's points are fractions of its width. So the column's
  width decides whether ink sits on its words, and it is kept apart from the sheet:
  - a note with ink from before the full-screen page (`oldInk`) keeps the column that ink was drawn on, to the pixel;
  - any other note gets a column with a comfortable line, and its ink is stamped (`Stroke.f`, ink.ts) so it stays that way.
  Ink can use the whole sheet, so it can lie further out than a smaller screen reaches: the sheet is then as wide as the
  ink, and scrolls sideways to it.
*/
/** Ink drawn on the writing before the page went full-screen. */
export const oldInk = (n: Note) => !!n.ink?.some(s => s.page === undefined && !s.f);
export const PAGE_SIZES: Record<PageSize, [string, number]> = { letter: ["Letter", 11 / 8.5], a4: ["A4", 297 / 210], slide: ["Slide 16:9", 9 / 16] };
/** Ruled lines are 30px apart: a page and the gap between pages are whole numbers of lines, so the rules carry on. */
const LINE = 30, GAP = 30;

export interface Pages { render: () => void; count: () => number; papers: () => Paper[]; lastPaper: () => Paper; destroy: () => void }

export function mountPages(paper: HTMLElement, wrap: HTMLElement, noteId: string): Pages {
  const layer = document.createElement("div");
  layer.className = "pglayer";
  layer.setAttribute("aria-hidden", "true");
  paper.prepend(layer);
  paper.classList.add("sheeted");
  const stage = paper.parentElement!;
  let last = "", pages: Paper[] = [], side = "";

  /** How far the sheet goes on each side of the writing, and how much further out the ink on it reaches. */
  function edges(ink: Stroke[], W: number) {
    let lo = 0, hi = 1;
    for (const st of ink) if (st.page === undefined) { const b = box(st, W, W); lo = Math.min(lo, b[0]); hi = Math.max(hi, b[2]); }
    const pr = paper.getBoundingClientRect(), wr = wrap.getBoundingClientRect(), had = side.split(",").map(Number);
    const left = wr.left - pr.left - (had[2] || 0), right = pr.right - wr.right - (had[3] || 0);
    const more = (need: number, room: number) => (need > room + 6 ? Math.ceil(need - room + 14) : 0);
    const il = more(-lo * W, left), ir = more((hi - 1) * W, right), key = [Math.round(left), Math.round(right), il, ir].join();
    if (key === side) return;
    side = key;
    paper.style.setProperty("--il", `${il}px`); paper.style.setProperty("--ir", `${ir}px`);
    stage.classList.toggle("sideways", il + ir > 0);
    if (il !== (had[2] || 0)) stage.scrollLeft += il - (had[2] || 0); // the writing stays where it was on the screen
    wrap.style.setProperty("--bl", `${left + il}px`); wrap.style.setProperty("--br", `${right + ir}px`);
    wrap.dataset.bleed = `${Math.round(left + il)},${Math.round(right + ir)}`; // ink.ts: how far past the writing ink may go
    inkControls()?.repaint();
  }

  function render() {
    const n = note(noteId);
    if (!n) return;
    const L = n.layout, W = wrap.clientWidth;
    if (!W) return;
    edges((n.ink || []) as Stroke[], W);
    const first: Paper = n.paper || "blank";
    const lr = layer.getBoundingClientRect(), body = wrap.querySelector<HTMLElement>(".ProseMirror");
    const bodyTop = body ? body.getBoundingClientRect().top - lr.top : 0;
    const wr = wrap.getBoundingClientRect(), top = Math.round(wr.top - lr.top + 1); // where the writing's part of the sheet starts
    const rl = `${(((bodyTop - top - 6) % LINE) + LINE) % LINE}px`;
    layer.style.setProperty("--ml", `${Math.round(wr.left - lr.left)}px`); // the ruled page's margin line stands beside the writing
    paper.classList.toggle("paged", !!L);
    if (!L) { // one long sheet
      pages = [first];
      // lines start under the title; a grid or dots cover the whole sheet, in step with where they always were
      const from = first === "ruled" ? top : top % 22 - 22, key = `one|${first}|${rl}|${from}`;
      if (key === last) return;
      last = key;
      layer.style.setProperty("--rl", rl);
      layer.innerHTML = `<div class="pg" data-paper="${first}" style="top:${from}px;bottom:0"></div>`;
      wrap.style.removeProperty("--pages-h");
      delete wrap.dataset.pagesh;
      return;
    }
    const pageH = Math.max(LINE * 6, Math.round(W * PAGE_SIZES[L.size][1] / LINE) * LINE), step = pageH + GAP;
    // how far down the writing goes: its last line of text, and its lowest ink
    let need = 0;
    const end = body?.lastElementChild;
    if (end) need = end.getBoundingClientRect().bottom - lr.top - top;
    for (const st of n.ink || []) if (st.page === undefined) need = Math.max(need, box(st, wr.width, wr.width)[3] * wr.width);
    const byHand = L.mode === "manual" ? 1 + (L.papers?.length || 0) : 1;
    const count = Math.max(byHand, Math.ceil((need + 24 + GAP) / step) || 1);
    pages = Array.from({ length: count }, (_, i) => (i === 0 || L.mode === "auto" ? first : L.papers?.[i - 1] || L.papers?.[L.papers.length - 1] || first));
    const key = [W, pageH, pages.join(), L.mode, rl, top].join("|");
    if (key === last) return;
    last = key;
    layer.style.setProperty("--rl", rl);
    layer.innerHTML = pages.map((p, i) => `<div class="pg" data-paper="${p}" style="top:${top + i * step}px;height:${pageH}px"><span class="pgno">${i + 1}</span></div>`).join("");
    const total = count * pageH + (count - 1) * GAP;
    wrap.style.setProperty("--pages-h", `${total}px`);
    if (L.mode === "manual") wrap.dataset.pagesh = String(total); else delete wrap.dataset.pagesh;
  }
  let raf = 0;
  const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
  const ro = new ResizeObserver(soon);
  ro.observe(wrap); ro.observe(paper);
  const body = wrap.querySelector(".ProseMirror");
  if (body) ro.observe(body);
  render();
  return {
    render,
    count: () => pages.length || 1,
    papers: () => pages.slice(),
    lastPaper: () => pages[pages.length - 1] || note(noteId)?.paper || "blank",
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); layer.remove();
      paper.classList.remove("paged", "sheeted"); stage.classList.remove("sideways");
      wrap.style.removeProperty("--pages-h"); delete wrap.dataset.pagesh;
    }
  };
}
