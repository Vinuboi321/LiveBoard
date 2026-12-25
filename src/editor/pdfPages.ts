import DOMPurify from "dompurify";
import { mdToNoteHtml } from "../md";
import { openPdf, fileHash, pdfjs } from "../pdf";
import { getFile, markersOf, newMarker, note, onChange, patchNote, pdfPlain, putFile, putMarker, state } from "../store";
import { fetchPdf, filesOn, soon, type Got } from "../pdfSync";
import { linesFromTextLayer, ocrLines, passageNear, reading, type Line } from "./pdfRead";
import type { Marker, Note, PdfCard } from "../types";
import { esc, toast, uid } from "../util";
import { paintPin, renderMermaid } from "./extensions";
import { GOT, inkState, inkVars, paintSeal, sealSVG } from "./markerInk";
import { setPdfOps, type Fmt } from "./ops";

/*
  A PDF note shows the imported file as its real pages: a canvas for the picture and PDF.js's invisible text layer on
  top, so words can be selected. A marker placed on a page remembers the page and the highlighted boxes (as fractions of
  the page, so they line up at any size), and what it writes appears as a card on the page itself, near the passage.
  Markers and cards sync like any other marker data; the file comes from the account when it isn't here (pdfSync.ts).
*/

type Doc = Awaited<ReturnType<typeof openPdf>>;
type Rect = [number, number, number, number];
interface Opts { openBox: (id: string, anchor?: Element | null) => void; isTesting: () => boolean }

let active: { noteId: string; root: HTMLElement; destroy: () => void } | null = null;

export function destroyPdf() { active?.destroy(); active = null; setPdfOps(null); }

export function mountPdf(host: HTMLElement, n: Note, opts: Opts) {
  destroyPdf();
  if (!n.pdf) return;
  const pdf = n.pdf;
  const noteId = n.id;
  const root = document.createElement("section");
  root.className = "pdfdoc";
  root.setAttribute("aria-label", `PDF: ${pdf.name}`);
  host.prepend(root);
  let doc: Doc | null = null;
  let dead = false;
  const cleanups: (() => void)[] = [];
  const rendered = new Map<number, number>(); // page index -> CSS width it was drawn at
  const pages: HTMLElement[] = [];

  /* ----- page skeletons: sized to the PDF's own proportions so nothing jumps while pages draw ----- */
  for (let i = 0; i < pdf.pages; i++) {
    const [w, h] = pdf.size[i] || pdf.size[0] || [612, 792];
    const pg = document.createElement("div");
    pg.className = "pdfpage";
    pg.dataset.page = String(i);
    pg.style.aspectRatio = `${w} / ${h}`;
    pg.innerHTML = `<canvas aria-hidden="true"></canvas><div class="textLayer"></div><div class="pdfmarks"></div><div class="pdfcards"></div><span class="pdfpno" aria-hidden="true">${i + 1}</span>`;
    root.appendChild(pg);
    pages.push(pg);
  }
  const below = document.createElement("div");
  below.className = "pdfbelow";
  below.innerHTML = `<span>Your notes</span>`;
  root.appendChild(below);

  /* ----- the file: on this device, in the student's account, or ask for it once ----- */
  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    try { await find(); } finally { loading = false; }
  }
  const retry = () => { if (!dead && !doc && filesOn()) void load(); }; // back online, or the other device has sent it since
  for (const ev of ["online", "lb-pdfs"]) { addEventListener(ev, retry); cleanups.push(() => removeEventListener(ev, retry)); }
  async function find() {
    let f = await getFile(pdf.fileId), why: Got | undefined;
    if (dead) return;
    if (!f && filesOn()) {
      const box = missing();
      box.innerHTML = `<p><b>Getting the PDF…</b> <span class="pdfgot"></span></p><progress max="1" aria-label="Getting the PDF"></progress>`;
      why = await fetchPdf(pdf, part => { box.querySelector("progress")!.value = part; box.querySelector(".pdfgot")!.textContent = `${Math.round(part * 100)}%`; });
      if (dead) return;
      f = await getFile(pdf.fileId);
      if (dead) return;
    }
    if (!f) { showMissing(false, why); return; }
    try { doc = await openPdf(await f.bytes.arrayBuffer()); }
    catch (e) { toast((e as Error).message); showMissing(true); return; }
    if (dead) { void doc.destroy(); return; }
    root.classList.remove("missing");
    root.querySelector(".pdfmissing")?.remove();
    observe();
  }
  /** The box over the pages while the file isn't here. Their text still shows, so markers and recall make sense without it. */
  function missing() {
    root.classList.add("missing");
    root.querySelector(".pdfmissing")?.remove();
    const box = document.createElement("div");
    box.className = "pdfmissing";
    root.prepend(box);
    pages.forEach((pg, i) => { const tl = pg.querySelector<HTMLElement>(".textLayer")!; tl.classList.add("plain"); tl.textContent = pdf.text[i] || ""; });
    return box;
  }
  const WHY: Record<Got, string> = {
    ok: "", offline: "You're offline. The pages will come by themselves when you're back online, or add",
    none: "It isn't in your account yet. Open LiveBoard on the device you added it on, or add",
    failed: "It couldn't be fetched just now. Try again in a moment, or add"
  };
  function showMissing(broken = false, why?: Got) {
    const box = missing();
    box.innerHTML = `<p><b>${broken ? "This PDF couldn't be opened here." : "The PDF isn't on this device yet."}</b> ${why && WHY[why] ? `${WHY[why]} <i>${esc(pdf.name)}</i> here.` : `PDFs stay on the device you import them on; your markers and cards sync. Add <i>${esc(pdf.name)}</i> here once to see the pages.`}</p>
      <label class="btn primary">Add the PDF<input type="file" accept="application/pdf,.pdf" hidden></label>`;
    const inp = box.querySelector("input")!;
    inp.onchange = async () => {
      const file = inp.files?.[0];
      inp.value = "";
      if (!file) return;
      const bytes = await file.arrayBuffer();
      if ((await fileHash(bytes)) !== pdf.fileId) { toast(`That's a different file. This note was made from "${pdf.name}".`, 6000); return; }
      await putFile({ id: pdf.fileId, name: pdf.name, bytes: new Blob([bytes], { type: "application/pdf" }), size: bytes.byteLength, at: Date.now() });
      soon();
      toast("PDF added on this device.");
      void load();
    };
  }

  /* ----- drawing pages as they come near the screen ----- */
  let io: IntersectionObserver | null = null;
  const near = new Set<number>();
  function observe() {
    pages.forEach(pg => { const tl = pg.querySelector<HTMLElement>(".textLayer")!; tl.classList.remove("plain"); tl.textContent = ""; });
    io = new IntersectionObserver(entries => {
      for (const e of entries) {
        const i = +(e.target as HTMLElement).dataset.page!;
        if (e.isIntersecting) { near.add(i); void draw(i); } else near.delete(i);
      }
    }, { rootMargin: "900px 0px" });
    pages.forEach(p => io!.observe(p));
  }
  const drawing = new Set<number>();
  async function draw(i: number) {
    if (!doc || dead || drawing.has(i)) return;
    const pg = pages[i];
    const cssW = pg.clientWidth;
    if (!cssW) return;
    const scale = cssW / (pdf.size[i]?.[0] || 612);
    pg.style.setProperty("--scale-factor", String(scale));
    const was = rendered.get(i);
    if (was && Math.abs(was - cssW) < 40) return; // text layer follows --scale-factor; the picture is sharp enough
    drawing.add(i);
    try {
      const page = await doc.getPage(i + 1);
      if (dead) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = page.getViewport({ scale: scale * dpr });
      const canvas = pg.querySelector("canvas")!;
      const fresh = document.createElement("canvas");
      fresh.width = Math.floor(vp.width); fresh.height = Math.floor(vp.height);
      fresh.setAttribute("aria-hidden", "true");
      await page.render({ canvasContext: fresh.getContext("2d")!, viewport: vp }).promise;
      if (dead) return;
      canvas.replaceWith(fresh); // swap when ready, so a redraw never flashes blank
      if (!was) {
        const lib = await pdfjs();
        const tl = pg.querySelector<HTMLElement>(".textLayer")!;
        tl.textContent = "";
        const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: page.getViewport({ scale }) });
        await layer.render();
        const end = document.createElement("div"); end.className = "endOfContent"; tl.appendChild(end);
      }
      rendered.set(i, cssW);
      page.cleanup();
    } catch { /* a page that fails to draw stays blank; the rest still work */ }
    finally { drawing.delete(i); }
  }
  const onResize = () => { pages.forEach((pg, i) => { const w = pg.clientWidth; if (w) pg.style.setProperty("--scale-factor", String(w / (pdf.size[i]?.[0] || 612))); }); near.forEach(i => void draw(i)); paintAll(); };
  const ro = new ResizeObserver(() => onResize());
  ro.observe(root);
  cleanups.push(() => ro.disconnect());

  /* ----- markers and cards on the pages ----- */
  const pdfMarkers = () => markersOf(noteId).filter(m => m.pdf);
  function paintAll() { pages.forEach((_, i) => paintPage(i)); }
  function paintPage(i: number) {
    const pg = pages[i];
    const marks = pg.querySelector<HTMLElement>(".pdfmarks")!, cards = pg.querySelector<HTMLElement>(".pdfcards")!;
    const here = pdfMarkers().filter(m => m.pdf!.page === i);
    marks.innerHTML = here.map(m => {
      const rs = m.pdf!.rects;
      // the ink runs on from one line of the passage to the next
      const lines = rs.filter(r => r[2] > 0.002), look = inkVars(m.type, inkState(m));
      let ink = GOT[inkState(m)] * lines.reduce((a, r) => a + r[2], 0);
      const hl = lines.map(r => { const got = Math.max(0, Math.min(1, ink / r[2])); ink -= r[2]; return `<i class="pdfhl" data-marker="${m.id}" style="${look};--got:${got * 100}%;left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%"></i>`; }).join("");
      const last = rs[rs.length - 1] || [0.5, 0.5, 0, 0];
      // the page can't make room, so the stroke turns down at the end of the words and the sign hangs in the gap below them
      const at = `--h:${last[3] * 100}cqh;left:${(last[0] + last[2]) * 100}%;top:${(last[1] + last[3]) * 100}%`;
      return hl + (last[2] > 0.002 ? `<svg class="pdfturn" style="${look};${at}" viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0C8 0 2 10 10 10" vector-effect="non-scaling-stroke"/></svg>` : "") + `<button class="pin pdfpin${last[2] > 0.002 ? "" : " spot"}" data-pin="${m.id}" aria-label="Open marker" style="${at}"></button>`;
    }).join("");
    marks.querySelectorAll<HTMLElement>("[data-pin],[data-marker]").forEach(el => {
      paintPin(el, true);
      const m = state.markers.get(el.dataset.pin || el.dataset.marker!);
      if (m && el.dataset.pin) el.style.setProperty("--tc", `var(--t-${m.type})`);
      el.onclick = e => { e.stopPropagation(); const id = el.dataset.pin || el.dataset.marker!; opts.openBox(id, marks.querySelector(`[data-pin="${CSS.escape(id)}"]`)); };
    });
    const keep = new Set<string>();
    for (const m of here) for (const c of m.cards || []) {
      keep.add(c.oid);
      let el = cards.querySelector<HTMLElement>(`.pdfcard[data-oid="${CSS.escape(c.oid)}"]`);
      if (!el) { el = cardEl(m, c); cards.appendChild(el); }
      else if (document.activeElement !== el.querySelector(".pcbody")) syncCard(el, m, c);
    }
    cards.querySelectorAll<HTMLElement>(".pdfcard").forEach(el => { if (!keep.has(el.dataset.oid!)) el.remove(); });
  }
  function syncCard(el: HTMLElement, m: Marker, c: PdfCard) {
    el.style.left = `${c.x * 100}%`; el.style.top = `${c.y * 100}%`; el.style.width = `${c.w * 100}%`;
    el.style.setProperty("--tc", `var(--t-${m.type})`);
    el.classList.toggle("folded", !!c.folded);
    el.dataset.status = c.status;
    paintSeal(el.querySelector<HTMLElement>(".pcdot")!, m.type, inkState(m));
    const body = el.querySelector<HTMLElement>(".pcbody")!;
    const clean = DOMPurify.sanitize(c.html);
    if (body.dataset.html !== clean) { body.innerHTML = clean; body.dataset.html = clean; void drawDiagrams(body); }
    el.querySelector<HTMLElement>(".pcpend")!.hidden = c.status !== "pending";
    el.querySelector<HTMLElement>(".pcfold")!.textContent = c.folded ? "▸" : "▾";
    el.querySelector<HTMLElement>(".pcfold")!.setAttribute("aria-label", c.folded ? "Show card" : "Fold card");
    el.querySelector<HTMLElement>(".pcpeek")!.textContent = c.text.slice(0, 60);
  }
  function cardEl(m: Marker, c: PdfCard) {
    const el = document.createElement("div");
    el.className = "pdfcard";
    el.dataset.oid = c.oid; el.dataset.marker = m.id;
    el.innerHTML = `<div class="pchead"><button class="pcdot" aria-label="Open the marker that wrote this"></button><span class="pcpeek"></span>
        <span class="pcpend"><button class="pckeep">Keep</button><button class="pcdrop">Remove</button></span>
        <button class="pcfold"></button></div>
      <div class="pcbody" contenteditable="true" spellcheck="true"></div><span class="pcsize" aria-hidden="true"></span>`;
    syncCard(el, m, c);
    const body = el.querySelector<HTMLElement>(".pcbody")!;
    el.querySelector<HTMLElement>(".pcdot")!.onclick = e => { e.stopPropagation(); opts.openBox(m.id, el); };
    el.querySelector<HTMLElement>(".pcfold")!.onclick = e => { e.stopPropagation(); void updateCard(m.id, c.oid, cur => ({ folded: !cur.folded })); };
    el.querySelector<HTMLElement>(".pckeep")!.onclick = e => { e.stopPropagation(); void updateCard(m.id, c.oid, () => ({ status: "accepted" })); };
    el.querySelector<HTMLElement>(".pcdrop")!.onclick = e => { e.stopPropagation(); void removeCard(m.id, c.oid); };
    body.onblur = () => {
      const html = DOMPurify.sanitize(body.innerHTML), text = (body.textContent || "").trim();
      if (!text) { void removeCard(m.id, c.oid); return; }
      void updateCard(m.id, c.oid, cur => (cur.html === html ? {} : { html, text, status: "accepted" }), true);
    };
    // drag by the header, resize from the corner; positions are fractions of the page
    const drag = (e: PointerEvent, mode: "move" | "size") => {
      if ((e.target as HTMLElement).closest("button")) return;
      e.preventDefault();
      const pg = el.closest<HTMLElement>(".pdfpage")!, box = pg.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, start = { x: el.offsetLeft / box.width, y: el.offsetTop / box.height, w: el.offsetWidth / box.width };
      let last = start;
      const mv = (ev: PointerEvent) => {
        const dx = (ev.clientX - sx) / box.width, dy = (ev.clientY - sy) / box.height;
        last = mode === "move"
          ? { ...start, x: clamp(start.x + dx, -0.2, 0.98 - Math.min(start.w, 0.3)), y: clamp(start.y + dy, -0.05, 1.2) }
          : { ...start, w: clamp(start.w + dx, 0.18, 1) };
        el.style.left = `${last.x * 100}%`; el.style.top = `${last.y * 100}%`; el.style.width = `${last.w * 100}%`;
      };
      const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); void updateCard(m.id, c.oid, () => last); };
      addEventListener("pointermove", mv); addEventListener("pointerup", up);
    };
    el.querySelector<HTMLElement>(".pchead")!.addEventListener("pointerdown", e => drag(e, "move"));
    el.querySelector<HTMLElement>(".pcsize")!.addEventListener("pointerdown", e => drag(e, "size"));
    return el;
  }
  async function updateCard(mid: string, oid: string, fn: (c: PdfCard) => Partial<PdfCard>, revision = false) {
    const m = state.markers.get(mid);
    const c = m?.cards?.find(x => x.oid === oid);
    if (!m || !c) return;
    const p = fn(c);
    if (!Object.keys(p).length) return;
    const next = { ...c, ...p };
    const outputs = revision ? withRevision(m, next) : m.outputs;
    await putMarker({ ...m, cards: (m.cards || []).map(x => (x.oid === oid ? next : x)), outputs });
  }
  async function removeCard(mid: string, oid: string) {
    const m = state.markers.get(mid);
    if (!m) return;
    await putMarker({ ...m, cards: (m.cards || []).filter(x => x.oid !== oid) });
  }

  /* ----- placing a marker from selected words on a page ----- */
  const place = document.createElement("button");
  place.className = "floatbtn place pdfplace";
  place.hidden = true;
  place.innerHTML = `<span class="pindot">${sealSVG("note")}</span>Place marker`;
  document.body.appendChild(place);
  cleanups.push(() => place.remove());
  place.addEventListener("mousedown", e => e.preventDefault());
  function selectionOnPage() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const a = (r.startContainer as Node).parentElement?.closest<HTMLElement>(".pdfpage .textLayer");
    const b = (r.endContainer as Node).parentElement?.closest<HTMLElement>(".pdfpage .textLayer");
    if (!a || a !== b || !root.contains(a)) return null;
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (!text) return null;
    return { range: r, page: a.closest<HTMLElement>(".pdfpage")!, text };
  }
  const onSel = () => {
    const s = selectionOnPage();
    if (!s || opts.isTesting()) { place.hidden = true; return; }
    const rects = [...s.range.getClientRects()];
    const last = rects[rects.length - 1] || s.range.getBoundingClientRect();
    place.hidden = false;
    place.style.left = `${Math.min(innerWidth - 150, Math.max(8, last.right - 60))}px`;
    place.style.top = `${Math.min(innerHeight - 50, last.bottom + 8)}px`;
  };
  document.addEventListener("selectionchange", onSel);
  cleanups.push(() => document.removeEventListener("selectionchange", onSel));
  place.onclick = () => {
    const s = selectionOnPage();
    if (!s) { place.hidden = true; return; }
    const box = s.page.getBoundingClientRect();
    const rects = mergeRects([...s.range.getClientRects()]
      .filter(r => r.width > 1 && r.height > 1)
      .map(r => [(r.left - box.left) / box.width, (r.top - box.top) / box.height, r.width / box.width, r.height / box.height] as Rect));
    if (!rects.length) return;
    const pageIx = +s.page.dataset.page!;
    if (pdfMarkers().some(m => m.pdf!.page === pageIx && m.pdf!.rects.some(a => rects.some(b => overlaps(a, b))))) {
      toast("Markers can't overlap. Select words outside an existing marker.");
      return;
    }
    const m: Marker = { ...newMarker(noteId, s.text.slice(0, 2000), "question"), pdf: { page: pageIx, rects: rects.map(roundRect) } };
    state.markers.set(m.id, m);
    void putMarker(m);
    getSelection()?.removeAllRanges();
    place.hidden = true;
    paintPage(pageIx);
    opts.openBox(m.id, s.page.querySelector(`[data-pin="${CSS.escape(m.id)}"]`));
  };

  /** "+ Marker" dropped on a page: a marker on that spot, for pictures, diagrams and scanned pages. */
  function dropAt(x: number, y: number) {
    const pg = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(".pdfpage");
    if (!pg || !root.contains(pg)) return false;
    const box = pg.getBoundingClientRect();
    const m: Marker = { ...newMarker(noteId, "", "note"), pdf: { page: +pg.dataset.page!, rects: [roundRect([(x - box.left) / box.width, (y - box.top) / box.height, 0, 0.012])] } };
    state.markers.set(m.id, m);
    void putMarker(m);
    paintPage(+pg.dataset.page!);
    reading.add(m.id);
    setTimeout(() => opts.openBox(m.id, pg.querySelector(`[data-pin="${CSS.escape(m.id)}"]`)), 30);
    void readSpot(m.id, +pg.dataset.page!, (x - box.left) / box.width, (y - box.top) / box.height);
    return true;
  }

  /* ----- reading the words where a marker was dropped (src/editor/pdfRead.ts) ----- */
  const ocrd = new Map<number, Promise<Line[]>>(); // page -> its lines, read once per visit
  /** The page drawn sharp enough to read (about 1800px wide), on this device; then its lines. A page that had no text
      layer keeps what was read as its text, so later markers, Related and search see it too. */
  function pageByOcr(i: number): Promise<Line[]> {
    let p = ocrd.get(i);
    if (!p) {
      p = (async () => {
        if (!doc) throw new Error("The PDF isn't open on this device.");
        const page = await doc.getPage(i + 1);
        const vp = page.getViewport({ scale: Math.min(4, 1800 / (pdf.size[i]?.[0] || 612)) });
        const c = document.createElement("canvas");
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        const g = c.getContext("2d")!;
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const { lines, text } = await ocrLines(c);
        const cur = (note(noteId) || n).pdf;
        if (cur && text && !(cur.text[i] || "").trim()) {
          const t = [...cur.text]; t[i] = text.slice(0, 6000);
          await patchNote(noteId, { pdf: { ...cur, text: t } });
        }
        return lines;
      })();
      ocrd.set(i, p);
      p.catch(() => ocrd.delete(i));
    }
    return p;
  }
  async function readSpot(id: string, i: number, px: number, py: number) {
    try {
      const hasText = ((note(noteId) || n).pdf?.text[i] || "").trim().length > 20;
      let lines = hasText ? linesFromTextLayer(pages[i]) : [];
      if (!lines.length) lines = await pageByOcr(i);
      const passage = passageNear(lines, px, py);
      const latest = state.markers.get(id);
      if (passage && latest && !latest.text) await putMarker({ ...latest, text: passage });
    } catch {
      toast("This part of the page couldn't be read. You can still ask the marker about it.");
    } finally {
      reading.delete(id);
      dispatchEvent(new CustomEvent("lb-marker-read", { detail: id }));
    }
  }

  /* ----- what the marker card asks of the note, for markers on these pages ----- */
  setPdfOps({
    owns: id => !!state.markers.get(id)?.pdf && state.markers.get(id)!.noteId === noteId,
    context(id) {
      const m = state.markers.get(id)!, n0 = note(noteId) || n;
      const pg = m.pdf!.page, all = n0.pdf || pdf;
      const pageText = all.text[pg] || "";
      const probe = m.text.slice(0, 80);
      const at = probe ? Math.max(0, pageText.indexOf(probe)) : 0;
      const prev = all.text.slice(Math.max(0, pg - 2), pg).join("\n\n");
      const next = all.text.slice(pg + 1, pg + 3).join("\n\n");
      const before = (prev + "\n\n" + `[Page ${pg + 1}]\n` + pageText.slice(0, at)).slice(-1500);
      const after = (pageText.slice(at + m.text.length) + "\n\n" + next).slice(0, 1500);
      return { before, after, pages: pdfPlain(all) };
    },
    insert(id, markdown, extra) {
      const m = state.markers.get(id);
      if (!m?.pdf) return false;
      let html = markdown.trim() ? mdToNoteHtml(markdown) : "";
      if (extra.calcLine) html += `<p><strong>${esc(extra.calcLine)}</strong></p>`;
      if (extra.mermaid) html += `<div class="pcdiagram" data-code="${esc(extra.mermaid)}"></div>`;
      if (!html) return false;
      const holder = document.createElement("div"); holder.innerHTML = html;
      const r = m.pdf.rects[m.pdf.rects.length - 1] || [0.1, 0.1, 0, 0];
      const w = 0.44, right = r[0] + r[2] + 0.02;
      const others = (m.cards || []).length;
      const card: PdfCard = {
        oid: uid(), html: DOMPurify.sanitize(html), text: (holder.textContent || "").trim().slice(0, 20000),
        x: right + w <= 1.02 ? right : clamp(r[0], 0, 1 - w), y: clamp((right + w <= 1.02 ? r[1] : r[1] + r[3] + 0.01) + others * 0.04, 0, 1.1),
        w, status: extra.status || "pending", at: Date.now()
      };
      void putMarker({ ...m, cards: [...(m.cards || []), card], outputs: withRevision(m, card) });
      requestAnimationFrame(() => { paintPage(m.pdf!.page); scrollCard(card.oid); });
      return true;
    },
    format(id, fmt) {
      const m = state.markers.get(id);
      if (!m?.pdf || !m.text) { toast("Formatting needs words selected on the page."); return false; }
      return this.insert(id, formatted(m.text, fmt), { status: "accepted" });
    },
    remove(id) { const m = state.markers.get(id); if (m?.pdf) requestAnimationFrame(() => paintPage(m.pdf!.page)); },
    restore(oid, html) {
      const m = pdfMarkers().find(x => x.cards?.some(c => c.oid === oid));
      if (!m) return false;
      void updateCard(m.id, oid, () => ({ html: DOMPurify.sanitize(html) }));
      return true;
    },
    scrollTo: scrollCard,
    pinEl: id => root.querySelector<HTMLElement>(`.pdfpin[data-pin="${CSS.escape(id)}"]`),
    markBox(page, box, ink) {
      const pg = pages[page];
      if (!pg) return null;
      const r = pg.getBoundingClientRect();
      const m: Marker = { ...newMarker(noteId, "", "question"), ink, pdf: { page, rects: [roundRect([(box.left - r.left) / r.width, (box.top - r.top) / r.height, box.width / r.width, box.height / r.height])] } };
      state.markers.set(m.id, m);
      void putMarker(m);
      paintPage(page);
      return m.id;
    },
    dropAt
  });
  function scrollCard(oid: string) {
    const el = root.querySelector<HTMLElement>(`.pdfcard[data-oid="${CSS.escape(oid)}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1200);
    return true;
  }

  cleanups.push(onChange(k => { if (k === "markers") paintAll(); }));
  paintAll();
  void load();

  active = {
    noteId, root,
    destroy() {
      dead = true;
      io?.disconnect();
      cleanups.forEach(f => f());
      void doc?.destroy();
      root.remove();
    }
  };
}

/* ---------- helpers ---------- */
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const roundRect = (r: Rect): Rect => r.map(v => Math.round(v * 10000) / 10000) as Rect;
function overlaps(a: Rect, b: Rect) { return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]; }
/** Join the per-word boxes a selection gives into one box per line. */
function mergeRects(rs: Rect[]) {
  const out: Rect[] = [];
  for (const r of rs.sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const l = out[out.length - 1];
    if (l && Math.abs(l[1] - r[1]) < Math.max(l[3], r[3]) * 0.5 && r[0] <= l[0] + l[2] + 0.02) {
      const x1 = Math.min(l[0], r[0]), x2 = Math.max(l[0] + l[2], r[0] + r[2]), y1 = Math.min(l[1], r[1]), y2 = Math.max(l[1] + l[3], r[1] + r[3]);
      out[out.length - 1] = [x1, y1, x2 - x1, y2 - y1];
    } else out.push(r);
  }
  return out.slice(0, 60);
}
function withRevision(m: Marker, c: PdfCard) {
  const hist = { ...(m.outputs || {}) };
  const list = hist[c.oid] || [];
  if (list[list.length - 1]?.text !== c.text) hist[c.oid] = [...list, { at: Date.now(), text: c.text, html: c.html }].slice(-12);
  return hist;
}
/** "Make this a list" and friends on a PDF passage: the words, reshaped, as a card beside them. */
function formatted(text: string, fmt: Fmt) {
  const parts = text.split(/(?<=[.;!?])\s+|\s*[•●▪]\s*|\n+/).map(s => s.trim()).filter(Boolean);
  switch (fmt) {
    case "list": return parts.map(p => `- ${p}`).join("\n");
    case "numbered": return parts.map((p, i) => `${i + 1}. ${p}`).join("\n");
    case "checklist": return parts.map(p => `- [ ] ${p}`).join("\n");
    case "heading": return `## ${text}`;
    case "subheading": return `### ${text}`;
    case "bold": return `**${text}**`;
    case "highlight": return `**${text}**`;
    case "quote": return `> ${text}`;
    default: return text;
  }
}
async function drawDiagrams(body: HTMLElement) {
  for (const d of body.querySelectorAll<HTMLElement>(".pcdiagram[data-code]")) {
    const code = d.dataset.code || "";
    try { d.innerHTML = DOMPurify.sanitize(await renderMermaid(code), { USE_PROFILES: { svg: true, svgFilters: true } }); }
    catch { d.innerHTML = ""; const pre = document.createElement("pre"); pre.textContent = code; d.appendChild(pre); }
  }
}
