import { note } from "../store";
import type { PageSize, Paper } from "../types";
import { box } from "./ink";

/*
  Pages. A note is one long page unless it's set to pages of a set size (Letter, A4 or a 16:9 slide):
  - auto: the note is split into pages as you write; a new page appears when the writing reaches the end of the last;
  - manual: you add each page with Add page, picking its paper (the last page's paper is offered first).
  Each page is drawn on its own paper behind the writing, with a gap and its number where one page ends and the next
  begins. The writing itself (text and ink) still flows as one column, so nothing is cut when the size changes.
*/
export const PAGE_SIZES: Record<PageSize, [string, number]> = { letter: ["Letter", 11 / 8.5], a4: ["A4", 297 / 210], slide: ["Slide 16:9", 9 / 16] };
/** Ruled lines are 30px apart: a page is a whole number of lines tall, so the rules carry on across pages. */
const LINE = 30;

export interface Pages { render: () => void; count: () => number; lastPaper: () => Paper; destroy: () => void }

export function mountPages(paper: HTMLElement, wrap: HTMLElement, noteId: string): Pages {
  const layer = document.createElement("div");
  layer.className = "pglayer";
  layer.setAttribute("aria-hidden", "true");
  wrap.prepend(layer);
  let last = "", pages: Paper[] = [];

  function clear() {
    paper.classList.remove("paged");
    layer.innerHTML = ""; pages = [];
    wrap.style.removeProperty("--pages-h");
    delete wrap.dataset.pagesh;
    last = "";
  }
  function render() {
    const n = note(noteId), L = n?.layout;
    if (!n || !L) { if (last || paper.classList.contains("paged")) clear(); return; }
    const W = wrap.clientWidth;
    if (!W) return;
    paper.classList.add("paged");
    const pageH = Math.max(LINE * 6, Math.round(W * PAGE_SIZES[L.size][1] / LINE) * LINE);
    // how far down the note's writing goes: its last line of text, and its lowest ink
    const wr = wrap.getBoundingClientRect(), body = wrap.querySelector<HTMLElement>(".ProseMirror");
    let need = 0;
    const end = body?.lastElementChild;
    if (end) need = end.getBoundingClientRect().bottom - wr.top;
    for (const st of n.ink || []) if (st.page === undefined) need = Math.max(need, box(st, wr.width, wr.width)[3] * wr.width);
    const byHand = L.mode === "manual" ? 1 + (L.papers?.length || 0) : 1;
    const count = Math.max(byHand, Math.ceil((need + 24) / pageH) || 1);
    const first: Paper = n.paper || "blank";
    pages = Array.from({ length: count }, (_, i) => (i === 0 || L.mode === "auto" ? first : L.papers?.[i - 1] || L.papers?.[L.papers.length - 1] || first));
    const bodyTop = body ? body.getBoundingClientRect().top - wr.top : 0;
    const key = [W, pageH, pages.join(), L.mode, Math.round(bodyTop)].join("|");
    if (key === last) return;
    last = key;
    layer.style.setProperty("--rl", `${(((bodyTop - 6) % LINE) + LINE) % LINE}px`);
    layer.innerHTML = pages.map((p, i) => `<div class="pg" data-paper="${p}" style="top:${i * pageH}px;height:${pageH}px">${i ? `<span class="pgno">Page ${i + 1}</span>` : ""}</div>`).join("");
    wrap.style.setProperty("--pages-h", `${count * pageH}px`);
    if (L.mode === "manual") wrap.dataset.pagesh = String(count * pageH); else delete wrap.dataset.pagesh;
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
    lastPaper: () => pages[pages.length - 1] || note(noteId)?.paper || "blank",
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); layer.remove(); clear(); }
  };
}
