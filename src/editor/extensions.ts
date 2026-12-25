import { Mark, Node, mergeAttributes } from "@tiptap/core";
import { state } from "../store";
import { GOT, inkState, isLanding, landing, LANDING_MS, paintSeal, pinName } from "./markerInk";
import { pluck } from "./pluck";
import { isDark } from "../theme";
import { PIC_SRC } from "./picture";

/* The marked passage: one line under the words, which the ink thickens as the point is learned. */
export const MarkerMark = Mark.create({
  name: "marker",
  inclusive: false,
  excludes: "",
  addAttributes() {
    return { id: { default: null, parseHTML: el => el.getAttribute("data-marker"), renderHTML: a => ({ "data-marker": a.id }) } };
  },
  parseHTML() { return [{ tag: "span[data-marker]" }]; },
  renderHTML({ HTMLAttributes }) { return ["span", mergeAttributes(HTMLAttributes, { class: "mk" }), 0]; },
  // What the marker looks like is set on the span itself, never saved. The editor would redraw the note for a changed
  // attribute, so it is told those are ours.
  addMarkView() {
    return ({ mark }) => {
      const dom = document.createElement("span");
      dom.className = "mk";
      dom.dataset.marker = mark.attrs.id;
      paintWords(dom);
      settleSoon();
      return { dom, contentDOM: dom, ignoreMutation: r => r.type === "attributes" };
    };
  }
});

const lookup = (id?: string | null) => (id ? state.markers.get(id) : undefined);

/** Give a marked passage its colour, its line and how far the ink has got. By class, not by style: spans that match the
    same rules share one computed style, which is what keeps typing quick in a note full of them. */
function paintWords(el: HTMLElement) {
  const m = lookup(el.dataset.marker), type = m?.type || "note";
  const cls = `mk s${m ? inkState(m) : "0"}${m && m.id === openId ? " lit" : ""}${m && isLanding(m.id) ? " fresh" : ""}${el.classList.contains("plucked") ? " plucked" : ""}`;
  if (el.dataset.type !== type) el.dataset.type = type;
  if (el.className !== cls) el.className = cls;
}

/* Two things a passage can't know alone. Where markers overlap, the outer one's line runs just under the inner one's, so
   both can be read. And where bold words or a new paragraph split a passage into pieces, the ink goes on from one piece to
   the next instead of starting again. */
let settling = 0;
const settleSoon = () => { settling ||= requestAnimationFrame(() => { settling = 0; settle(); }); };
function settle() {
  const bits = new Map<string, HTMLElement[]>(), drops = new Map<string, number>();
  document.querySelectorAll<HTMLElement>("#editor .mk").forEach(el => {
    const id = el.dataset.marker!, had = bits.get(id);
    if (had) had.push(el); else bits.set(id, [el]);
    for (let up = el.parentElement?.closest<HTMLElement>(".mk"), k = 1; up; up = up.parentElement?.closest<HTMLElement>(".mk"), k++) drops.set(up.dataset.marker!, Math.max(k, drops.get(up.dataset.marker!) || 0));
  });
  const set = (el: HTMLElement, k: string, v: string) => { if (el.style.getPropertyValue(k) !== v) { if (v) el.style.setProperty(k, v); else el.style.removeProperty(k); } };
  for (const [id, els] of bits) {
    const m = lookup(id), drop = drops.has(id) ? `${Math.min(2, drops.get(id)!) * 4}px` : "";
    els.forEach(el => set(el, "--drop", drop));
    if (drops.has(id) || dropped.has(id)) document.querySelectorAll<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(id)}"]`).forEach(el => set(el, "--drop", drop));
    if (els.length === 1 && m) set(els[0], "--got", "");
    else if (m) {
      const len = els.map(el => el.textContent!.length || 1);
      let left = GOT[inkState(m)] * len.reduce((a, b) => a + b, 0);
      els.forEach((el, i) => { set(el, "--got", `${Math.round(Math.max(0, Math.min(1, left / len[i])) * 100)}%`); left -= len[i]; });
    }
  }
  dropped = new Set(drops.keys());
}
let dropped = new Set<string>();

/** Paint a pin or a highlight on a PDF from its marker's current type and status. `live` is a pin arriving on the open
    page, which is drawn in one go if its marker was just made. */
export function paintPin(el: HTMLElement, live = false) {
  const m = lookup(el.dataset.pin || el.dataset.marker), id = m?.id;
  const isPin = el.classList.contains("pin"), wasClosed = el.classList.contains("closed"), known = el.dataset.mastery !== undefined;
  el.dataset.type = m?.type || "note";
  el.classList.toggle("closed", !!m?.closedAt); // closed out: stays on the page, quietly
  const was = el.dataset.mastery, now = String(m?.mastery ?? 0);
  el.dataset.mastery = now;
  if (!isPin) return;
  el.classList.toggle("haspages", !!m?.pages?.some(id => { const p = state.notes.get(id); return p && !p.deleted; }));
  el.classList.toggle("open", !!id && id === openId);
  paintSeal(el, m?.type || "note", m ? inkState(m) : "0", el.matches(".free, .pdfpin"));
  const name = pinName(m);
  if (el.getAttribute("aria-label") !== name) el.setAttribute("aria-label", name);
  // the moments worth a flourish: mastered, and closed out
  if (known && was !== "2" && now === "2" && !m?.closedAt) flash(el, "spark", 1500);
  if (known && !wasClosed && m?.closedAt) flash(el, "sealing", 700);
  if (live) {
    const at = landing(m);
    if (at !== null) {
      el.style.setProperty("--since", `${-at}ms`); flash(el, "landing", LANDING_MS - at); setTimeout(paintTypes, LANDING_MS + 30);
      if (id && at < 640) setTimeout(() => pluck(id, { amp: 4 }), 640 - at);
    }
  }
}
function flash(el: HTMLElement, cls: string, ms: number) { el.classList.add(cls); setTimeout(() => el.classList.remove(cls), ms); }

/** The marker whose card is open: its words and its sign stay lit so you can see what the card belongs to. */
let openId: string | null = null;
export function setOpenMarker(id: string | null) {
  if (openId === id) return;
  openId = id;
  document.querySelectorAll<HTMLElement>(".pin.open").forEach(el => el.classList.remove("open"));
  if (id) document.querySelectorAll<HTMLElement>(`.pin[data-pin="${CSS.escape(id)}"]`).forEach(el => el.classList.add("open"));
  paintTypes();
  if (id && !isLanding(id)) pluck(id, { amp: -7 }); // one just made is still being drawn
}

function paintTypes() {
  document.querySelectorAll<HTMLElement>("#editor .mk[data-marker]").forEach(paintWords);
  settle();
}
export function repaintAll(root: ParentNode = document) {
  paintTypes();
  root.querySelectorAll<HTMLElement>("[data-pin]").forEach(el => paintPin(el));
  root.querySelectorAll<HTMLElement>(".mout[data-marker-output]").forEach(el => {
    const m = state.markers.get(el.dataset.markerOutput || "");
    if (m) el.dataset.type = m.type;
  });
}

/* The marker itself. Inline: its sign, where the line under its passage ends. Free (dx/dy set): an invisible anchor in the text with
   the sign floating at an offset from it, so it can sit anywhere on the page and still move with the words near it. */
const num = (v: string | null) => (v === null || v === "" || isNaN(Number(v)) ? null : Number(v));
export const Pin = Node.create({
  name: "pin",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes() {
    return {
      id: { default: null, parseHTML: el => el.getAttribute("data-pin"), renderHTML: a => ({ "data-pin": a.id }) },
      dx: { default: null, parseHTML: el => num(el.getAttribute("data-dx")), renderHTML: a => (a.dx === null ? {} : { "data-dx": a.dx }) },
      dy: { default: null, parseHTML: el => num(el.getAttribute("data-dy")), renderHTML: a => (a.dy === null ? {} : { "data-dy": a.dy }) }
    };
  },
  parseHTML() { return [{ tag: "span[data-pin]" }, { tag: "button[data-pin]" }]; },
  renderHTML({ HTMLAttributes }) { return ["span", mergeAttributes(HTMLAttributes, { class: "pin" })]; },
  addNodeView() {
    return ({ node, editor }) => {
      let cur = node;
      const dot = document.createElement("span");
      dot.className = "pin";
      dot.dataset.pin = node.attrs.id;
      dot.setAttribute("role", "button");
      dot.setAttribute("aria-label", "Open marker");
      dot.tabIndex = 0;
      const anchor = document.createElement("span");
      anchor.className = "pinanchor";
      anchor.contentEditable = "false";
      const place = () => {
        const free = cur.attrs.dx !== null && cur.attrs.dy !== null;
        dot.classList.toggle("free", free);
        if (free) {
          if (dot.parentNode !== anchor) anchor.appendChild(dot);
          dot.style.left = cur.attrs.dx + "px";
          dot.style.top = cur.attrs.dy + "px";
        } else { dot.style.left = dot.style.top = ""; }
        paintPin(dot, editor.isInitialized);
      };
      place();
      const free = node.attrs.dx !== null && node.attrs.dy !== null;
      if (!free) dot.contentEditable = "false";
      return {
        dom: free ? anchor : dot,
        update(n) {
          if (n.type !== cur.type) return false;
          const wasFree = cur.attrs.dx !== null, isFree = n.attrs.dx !== null;
          if (wasFree !== isFree) return false; // re-create the view when switching between inline and free
          cur = n;
          place();
          return true;
        },
        ignoreMutation: () => true
      };
    };
  }
});

/* What a marker wrote into the note. Tinted until the student keeps it. */
export const MarkerOutput = Node.create({
  name: "markerOutput",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      marker: { default: null, parseHTML: el => el.getAttribute("data-marker-output"), renderHTML: a => ({ "data-marker-output": a.marker }) },
      status: { default: "pending", parseHTML: el => el.getAttribute("data-status") || "pending", renderHTML: a => ({ "data-status": a.status }) },
      oid: { default: null, parseHTML: el => el.getAttribute("data-oid"), renderHTML: a => (a.oid ? { "data-oid": a.oid } : {}) }
    };
  },
  parseHTML() { return [{ tag: "div[data-marker-output]" }]; },
  renderHTML({ HTMLAttributes }) { return ["div", mergeAttributes(HTMLAttributes, { class: "mout" }), 0]; },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement("div");
      dom.className = "mout";
      const bar = document.createElement("div");
      bar.className = "moutbar";
      bar.contentEditable = "false";
      const content = document.createElement("div");
      content.className = "moutbody";
      dom.append(bar, content);
      // writing that arrives while the note is open slides in; what was already there when it opened doesn't
      if (editor.isInitialized && node.attrs.status === "pending") { dom.classList.add("arrive"); setTimeout(() => dom.classList.remove("arrive"), 1200); }
      const render = () => {
        dom.dataset.status = cur.attrs.status;
        dom.dataset.markerOutput = cur.attrs.marker;
        if (cur.attrs.oid) dom.dataset.oid = cur.attrs.oid;
        const m = state.markers.get(cur.attrs.marker);
        dom.dataset.type = m?.type || "explain";
        const revs = (m?.outputs?.[cur.attrs.oid] || []).length;
        bar.innerHTML = cur.attrs.status === "pending"
          ? `<button type="button" class="moutlabel" data-act="open" title="Open the marker that wrote this"><i></i>Written by a marker ↗</button><button type="button" data-act="keep">Keep</button><button type="button" data-act="undo">Remove</button>`
          : `<button type="button" class="moutsrc" data-act="open" title="Open the marker that wrote this${revs > 1 ? ` · ${revs} versions` : ""}"><i></i>${revs > 1 ? `${revs} versions · ` : ""}marker ↗</button>`;
        dom.classList.toggle("kept", cur.attrs.status !== "pending");
      };
      bar.addEventListener("mousedown", e => e.preventDefault());
      bar.addEventListener("click", e => {
        const act = (e.target as HTMLElement).closest("button")?.dataset.act;
        const pos = typeof getPos === "function" ? getPos() : null;
        if (!act || pos == null) return;
        if (act === "open") {
          dom.dispatchEvent(new CustomEvent("open-marker", { bubbles: true, detail: { id: cur.attrs.marker, oid: cur.attrs.oid } }));
          return;
        }
        editor.chain().command(({ tr }) => {
          if (act === "keep") tr.setNodeMarkup(pos, undefined, { ...cur.attrs, status: "accepted" });
          else tr.delete(pos, pos + cur.nodeSize);
          return true;
        }).run();
      });
      render();
      return {
        dom,
        contentDOM: content,
        update(n) { if (n.type !== cur.type) return false; cur = n; render(); return true; },
        ignoreMutation: m => !content.contains(m.target as globalThis.Node) || (m.type === "attributes" && m.target === dom)
      };
    };
  }
});

/* A picture in the note: a pasted screenshot, a dropped file, a photo of the board. Stored inline (see picture.ts)
   and never loaded from a web address. Select it to change its size, describe it, or remove it. */
export const Picture = Node.create({
  name: "picture",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: "", parseHTML: el => { const v = el.getAttribute("src") || ""; return PIC_SRC.test(v) ? v : ""; }, renderHTML: a => (PIC_SRC.test(a.src) ? { src: a.src } : {}) },
      alt: { default: "", parseHTML: el => (el.getAttribute("alt") || "").slice(0, 300), renderHTML: a => ({ alt: a.alt || "" }) },
      w: { default: "m", parseHTML: el => (["s", "m", "l"].includes(el.getAttribute("data-w") || "") ? el.getAttribute("data-w") : "m"), renderHTML: a => ({ "data-w": a.w }) }
    };
  },
  parseHTML() { return [{ tag: 'img[src^="data:image/"]' }]; },
  renderHTML({ HTMLAttributes }) { return ["img", mergeAttributes(HTMLAttributes, { class: "pic" })]; },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement("figure");
      dom.className = "pic"; dom.contentEditable = "false";
      const img = document.createElement("img"), bar = document.createElement("div"), cap = document.createElement("figcaption");
      img.draggable = false; img.decoding = "async";
      bar.className = "picbar";
      const set = (attrs: Record<string, string>) => { const pos = getPos(); if (typeof pos === "number") editor.chain().setNodeSelection(pos).updateAttributes("picture", attrs).run(); };
      const paint = () => {
        if (PIC_SRC.test(cur.attrs.src)) img.src = cur.attrs.src; else img.removeAttribute("src");
        img.alt = cur.attrs.alt || "";
        dom.dataset.w = cur.attrs.w;
        cap.textContent = cur.attrs.alt || ""; cap.hidden = !cur.attrs.alt;
        bar.innerHTML = `<span role="group" aria-label="Picture size">${([["s", "Small"], ["m", "Medium"], ["l", "Full"]] as const).map(([k, l]) => `<button type="button" data-w="${k}" aria-pressed="${cur.attrs.w === k}">${l}</button>`).join("")}</span><button type="button" data-do="cap">${cur.attrs.alt ? "Edit caption" : "Caption"}</button><button type="button" data-do="del" aria-label="Remove picture">Remove</button>`;
      };
      bar.onmousedown = e => e.preventDefault(); // keep the picture selected while pressing its buttons
      bar.onclick = e => {
        const b = (e.target as Element).closest<HTMLElement>("button");
        if (!b) return;
        if (b.dataset.w) return set({ w: b.dataset.w });
        if (b.dataset.do === "del") { const pos = getPos(); if (typeof pos === "number") editor.chain().focus().deleteRange({ from: pos, to: pos + cur.nodeSize }).run(); return; }
        // caption: an inline field in the bar, so there's no dialog to dismiss
        bar.innerHTML = `<input type="text" maxlength="300" placeholder="What is this a picture of?" aria-label="Caption"><button type="button" data-do="ok">Done</button>`;
        const inp = bar.querySelector("input")!;
        inp.value = cur.attrs.alt || "";
        inp.onmousedown = ev => ev.stopPropagation();
        const done = () => set({ alt: inp.value.trim() });
        inp.onkeydown = ev => { ev.stopPropagation(); if (ev.key === "Enter") { ev.preventDefault(); done(); } if (ev.key === "Escape") paint(); };
        bar.querySelector<HTMLElement>('[data-do="ok"]')!.onclick = ev => { ev.stopPropagation(); done(); };
        inp.focus();
      };
      dom.append(img, cap, bar);
      paint();
      return {
        dom,
        update: n => { if (n.type.name !== "picture") return false; cur = n; paint(); return true; },
        selectNode: () => dom.classList.add("on"),
        deselectNode: () => { dom.classList.remove("on"); paint(); },
        stopEvent: e => !!(e.target as Element | null)?.closest?.(".picbar"),
        ignoreMutation: () => true
      };
    };
  }
});

/* A diagram a marker drew (Mermaid source, rendered on screen). */
export const Diagram = Node.create({
  name: "diagram",
  group: "block",
  atom: true,
  addAttributes() {
    return { code: { default: "", parseHTML: el => el.getAttribute("data-code") || "", renderHTML: a => ({ "data-code": a.code }) } };
  },
  parseHTML() { return [{ tag: "div[data-diagram]" }]; },
  renderHTML({ HTMLAttributes }) { return ["div", mergeAttributes(HTMLAttributes, { "data-diagram": "", class: "diagram" })]; },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("div");
      dom.className = "diagram";
      dom.contentEditable = "false";
      dom.innerHTML = `<div class="diagram-wait">Drawing diagram…</div>`;
      renderMermaid(node.attrs.code).then(svg => { dom.innerHTML = svg; }).catch(() => {
        dom.innerHTML = `<pre class="diagram-src"></pre>`;
        dom.querySelector("pre")!.textContent = node.attrs.code;
      });
      return { dom, ignoreMutation: () => true };
    };
  }
});

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
let n = 0;
export async function renderMermaid(code: string) {
  if (!mermaidReady) {
    mermaidReady = import("mermaid").then(m => {
      const dark = isDark();
      m.default.initialize({ startOnLoad: false, theme: dark ? "dark" : "default", securityLevel: "strict", fontFamily: "Bricolage Grotesque, system-ui, sans-serif" });
      return m.default;
    });
  }
  const mermaid = await mermaidReady;
  const { svg } = await mermaid.render(`dg${Date.now()}${n++}`, code);
  return svg;
}
