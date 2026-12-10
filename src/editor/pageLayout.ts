import { note } from "../store";
import type { PageSize, Paper } from "../types";
import { box } from "./ink";

/*
  The sheet and its pages. The writing area is a sheet of paper: its pattern (lines, grid or dots) runs edge to edge
  and is centred, so both sides match. A note is one long sheet unless it's set to pages of a set size (Letter, A4 or
  a 16:9 slide):
  - auto: the note is split into pages as you write; a new page appears when the writing reaches the end of the last;
  - manual: you add each page with Add page, picking its paper (the last page's paper is offered first).
  Pages are separate sheets with a gap between them, like pages in Goodnotes or Notability. The writing itself (text
  and ink) still flows as one column, so nothing is cut when the size changes.
*/
export const PAGE_SIZES: Record<PageSize, [string, number]> = { letter: ["Letter", 11 / 8.5], a4: ["A4", 297 / 210], slide: ["Slide 16:9", 9 / 16] };
/** Ruled lines are 30px apart: a page and the gap between pages are whole numbers of lines, so the rules carry on. */
const LINE = 30, GAP = 30;

export interface Pages { render: () => void; count: () => number; papers: () => Paper[]; lastPaper: () => Paper; destroy: () => void }

export function mountPages(paper: HTMLElement, wrap: HTMLElement, noteId: string): Pages {
  const layer = document.createElement("div");
  layer.className = "pglayer";
  layer.setAttribute("aria-hidden", "true");
  wrap.prepend(layer);
  paper.classList.add("sheeted");
  let last = "", pages: Paper[] = [];

  function render() {
    const n = note(noteId);
    if (!n) return;
    const L = n.layout, W = wrap.clientWidth;
    if (!W) return;
    const first: Paper = n.paper || "blank";
    const lr = layer.getBoundingClientRect(), body = wrap.querySelector<HTMLElement>(".ProseMirror");
    const bodyTop = body ? body.getBoundingClientRect().top - lr.top : 0;
    const rl = `${(((bodyTop - 6) % LINE) + LINE) % LINE}px`;
    paper.classList.toggle("paged", !!L);
    if (!L) { // one long sheet
      pages = [first];
      const key = `one|${first}|${rl}`;
      if (key === last) return;
      last = key;
      layer.style.setProperty("--rl", rl);
      layer.innerHTML = `<div class="pg" data-paper="${first}" style="top:0;bottom:0"></div>`;
      wrap.style.removeProperty("--pages-h");
      delete wrap.dataset.pagesh;
      return;
    }
    const pageH = Math.max(LINE * 6, Math.round(W * PAGE_SIZES[L.size][1] / LINE) * LINE), step = pageH + GAP;
    // how far down the writing goes: its last line of text, and its lowest ink
    let need = 0;
    const end = body?.lastElementChild;
    if (end) need = end.getBoundingClientRect().bottom - lr.top;
    const wr = wrap.getBoundingClientRect();
    for (const st of n.ink || []) if (st.page === undefined) need = Math.max(need, box(st, wr.width, wr.width)[3] * wr.width);
    const byHand = L.mode === "manual" ? 1 + (L.papers?.length || 0) : 1;
    const count = Math.max(byHand, Math.ceil((need + 24 + GAP) / step) || 1);
    pages = Array.from({ length: count }, (_, i) => (i === 0 || L.mode === "auto" ? first : L.papers?.[i - 1] || L.papers?.[L.papers.length - 1] || first));
    const key = [W, pageH, pages.join(), L.mode, rl].join("|");
    if (key === last) return;
    last = key;
    layer.style.setProperty("--rl", rl);
    layer.innerHTML = pages.map((p, i) => `<div class="pg" data-paper="${p}" style="top:${i * step}px;height:${pageH}px"><span class="pgno">${i + 1}</span></div>`).join("");
    const total = count * pageH + (count - 1) * GAP;
    wrap.style.setProperty("--pages-h", `${total}px`);
    if (L.mode === "manual") wrap.dataset.pagesh = String(total); else delete wrap.dataset.pagesh;
  }
  let raf = 0;
  const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
  const ro = new ResizeObserver(soon);
  ro.observe(wrap);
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
      paper.classList.remove("paged", "sheeted");
      wrap.style.removeProperty("--pages-h"); delete wrap.dataset.pagesh;
    }
  };
}
