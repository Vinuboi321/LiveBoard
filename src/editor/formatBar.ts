import { Extension, type Editor } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import { oneMenu } from "../util";

/*
  The Format bar (Aa): plain formatting for the written part of a note, laid out the way people know from Google Docs.
  Undo and redo, a text style menu, then groups for text, highlight, lists and blocks. Every tool says what it is and
  its shortcut: on hover with a mouse, and for a moment after a tap on a touch screen. Markers still do the thinking;
  this is only for how the page looks.
*/

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const key = (k: string) => (MAC ? k.replace(/Mod/g, "⌘").replace(/Shift/g, "⇧").replace(/Alt/g, "⌥").replace(/\+/g, "") : k.replace(/Mod/g, "Ctrl").replace(/Alt/g, "Alt"));

/** Highlight colours. Stored as CSS variables, so each one reads right on a light or dark page. */
export const HL = [["yellow", "Yellow"], ["green", "Green"], ["blue", "Blue"], ["pink", "Pink"]] as const;
const hlVar = (c: string) => `var(--hl-${c})`;

type Tool = { id: string; name: string; keys?: string; icon: string; run: (e: Editor) => void; on?: (e: Editor) => boolean; can?: (e: Editor) => boolean };
const svg = (d: string) => `<svg viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`;
const I = {
  undo: svg('<path d="M7.5 5L4 8.5 7.5 12" /><path d="M4.5 8.5h7a4 4 0 010 8H9" />'),
  redo: svg('<path d="M12.5 5L16 8.5 12.5 12" /><path d="M15.5 8.5h-7a4 4 0 000 8H11" />'),
  bold: svg('<path d="M6 4h5a3 3 0 010 6H6zM6 10h6a3 3 0 010 6H6z" stroke-width="2.1" />'),
  italic: svg('<path d="M12 4H8.5M11.5 16H8M11 4l-2 12" />'),
  underline: svg('<path d="M6 4v5a4 4 0 008 0V4M5 17h10" />'),
  strike: svg('<path d="M4 10h12M13.5 6.2C13 5 11.7 4 10 4 8 4 6.6 5 6.6 6.5c0 1.2.8 2 2 2.5M7 13.6C7.6 15.1 8.8 16 10.3 16c2 0 3.3-1.1 3.3-2.6 0-.6-.2-1.1-.5-1.4" />'),
  code: svg('<path d="M7 6l-4 4 4 4M13 6l4 4-4 4" />'),
  bullet: svg('<circle cx="4.5" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="10" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="14" r="1" fill="currentColor" stroke="none" /><path d="M8 6h8M8 10h8M8 14h8" />'),
  numbered: svg('<path d="M3.5 4.5h1v3M3.3 7.5h2.2M3.3 11.2c.3-.5.8-.7 1.2-.7.6 0 1 .4 1 .9 0 .8-2.2 1.6-2.2 2.6h2.3" stroke-width="1.2" /><path d="M8.5 6h8M8.5 12h8" />'),
  check: svg('<rect x="3" y="4" width="4.5" height="4.5" rx="1" /><path d="M3.8 13.2l1.2 1.2 2.2-2.4" /><path d="M10 6.2h7M10 13.5h7" />'),
  outdent: svg('<path d="M9 5h8M9 10h8M9 15h8M6.5 7.5L3.5 10l3 2.5" />'),
  indent: svg('<path d="M9 5h8M9 10h8M9 15h8M3.5 7.5l3 2.5-3 2.5" />'),
  quote: svg('<path d="M5 13.5c-1-.6-1.5-1.6-1.5-3C3.5 8 5 6.3 7 6M12 13.5c-1-.6-1.5-1.6-1.5-3C10.5 8 12 6.3 14 6" /><circle cx="6" cy="12" r="1.8" /><circle cx="13" cy="12" r="1.8" />'),
  codeblock: svg('<rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M8 8l-2 2 2 2M12 8l2 2-2 2" />'),
  rule: svg('<path d="M3 10h14" /><path d="M6 6.5h8M6 13.5h8" opacity=".35" />'),
  picture: svg('<rect x="2.5" y="4" width="15" height="12" rx="2" /><circle cx="7" cy="8.2" r="1.4" /><path d="M3 14.5l4.5-4 3 2.6 2.5-2 4.2 3.4" />'),
  clear: svg('<path d="M5 4.5h9M9.5 4.5l-2.8 11M12 13l4 4M16 13l-4 4" />'),
  pen: svg('<path d="M4 16l1.2-4.2L13 4l3 3-7.8 7.8z" /><path d="M11.5 5.5l3 3" />')
};

function tools(pickPictures: () => void): Record<string, Tool> {
  const inList = (e: Editor) => e.isActive("listItem") || e.isActive("taskItem");
  const item = (e: Editor) => (e.isActive("taskItem") ? "taskItem" : "listItem");
  return {
    undo: { id: "undo", name: "Undo", keys: "Mod+Z", icon: I.undo, run: e => e.chain().focus().undo().run(), can: e => e.can().undo() },
    redo: { id: "redo", name: "Redo", keys: "Mod+Shift+Z", icon: I.redo, run: e => e.chain().focus().redo().run(), can: e => e.can().redo() },
    bold: { id: "bold", name: "Bold", keys: "Mod+B", icon: I.bold, run: e => e.chain().focus().toggleBold().run(), on: e => e.isActive("bold") },
    italic: { id: "italic", name: "Italic", keys: "Mod+I", icon: I.italic, run: e => e.chain().focus().toggleItalic().run(), on: e => e.isActive("italic") },
    underline: { id: "underline", name: "Underline", keys: "Mod+U", icon: I.underline, run: e => e.chain().focus().toggleUnderline().run(), on: e => e.isActive("underline") },
    strike: { id: "strike", name: "Strikethrough", keys: "Mod+Shift+S", icon: I.strike, run: e => e.chain().focus().toggleStrike().run(), on: e => e.isActive("strike") },
    code: { id: "code", name: "Inline code", keys: "Mod+E", icon: I.code, run: e => e.chain().focus().toggleCode().run(), on: e => e.isActive("code") },
    bullet: { id: "bullet", name: "Bulleted list", keys: "Mod+Shift+8", icon: I.bullet, run: e => e.chain().focus().toggleBulletList().run(), on: e => e.isActive("bulletList") },
    numbered: { id: "numbered", name: "Numbered list", keys: "Mod+Shift+7", icon: I.numbered, run: e => e.chain().focus().toggleOrderedList().run(), on: e => e.isActive("orderedList") },
    check: { id: "check", name: "Checklist", keys: "Mod+Shift+9", icon: I.check, run: e => e.chain().focus().toggleTaskList().run(), on: e => e.isActive("taskList") },
    outdent: { id: "outdent", name: "Decrease indent", keys: "Shift+Tab", icon: I.outdent, run: e => { e.chain().focus().liftListItem(item(e)).run(); }, can: e => inList(e) },
    indent: { id: "indent", name: "Increase indent", keys: "Tab", icon: I.indent, run: e => { e.chain().focus().sinkListItem(item(e)).run(); }, can: e => inList(e) && e.can().sinkListItem(item(e)) },
    quote: { id: "quote", name: "Quote", keys: "Mod+Shift+B", icon: I.quote, run: e => e.chain().focus().toggleBlockquote().run(), on: e => e.isActive("blockquote") },
    codeblock: { id: "codeblock", name: "Code block", keys: "Mod+Alt+C", icon: I.codeblock, run: e => e.chain().focus().toggleCodeBlock().run(), on: e => e.isActive("codeBlock") },
    rule: { id: "rule", name: "Divider line", icon: I.rule, run: e => e.chain().focus().setHorizontalRule().run() },
    picture: { id: "picture", name: "Insert picture", icon: I.picture, run: () => pickPictures() },
    clear: { id: "clear", name: "Clear formatting", keys: "Mod+\\", icon: I.clear, run: e => e.chain().focus().unsetAllMarks().clearNodes().run() }
  };
}

const GROUPS = [["undo", "redo"], ["STYLE"], ["bold", "italic", "underline", "strike", "code"], ["HL"], ["bullet", "numbered", "check", "outdent", "indent"], ["quote", "codeblock", "rule", "picture"], ["clear"]];
const STYLES = [["p", "Normal text"], ["1", "Heading 1"], ["2", "Heading 2"], ["3", "Heading 3"]] as const;

export function formatBarHTML() {
  const T = tools(() => {});
  const btn = (t: Tool) => `<button class="fb" data-t="${t.id}" aria-label="${t.name}${t.keys ? ` (${key(t.keys)})` : ""}" data-tip="${t.name}" data-keys="${t.keys ? key(t.keys) : ""}">${t.icon}</button>`;
  return GROUPS.map(g => `<div class="fbgroup">${g.map(id =>
    id === "STYLE" ? `<label class="fbstyle" data-tip="Text style" data-keys="${key("Mod+Alt+0")}–3"><select id="fbStyle" aria-label="Text style">${STYLES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>`
    : id === "HL" ? `<span class="fbhl"><button class="fb" data-t="hl" aria-label="Highlight (${key("Mod+Shift+H")})" data-tip="Highlight" data-keys="${key("Mod+Shift+H")}">${I.pen}<i class="fbsw" id="fbSw"></i></button><button class="fb fbcaret" id="fbHlMore" aria-label="Highlight colour" aria-haspopup="true" aria-expanded="false" data-tip="Highlight colour"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" /></svg></button>
        <span class="fbpop" id="fbHlPop" data-pop role="menu" hidden>${HL.map(([c, n]) => `<button role="menuitem" data-hl="${c}" aria-label="${n} highlight" title="${n}" style="--sw:${hlVar(c)}"></button>`).join("")}<button role="menuitem" data-hl="" class="fbnone" aria-label="No highlight" title="None">None</button></span></span>`
    : btn(T[id])).join("")}</div>`).join("");
}

/** Wires the bar to the editor. Returns a refresh to call on selection and content changes. */
export function wireFormatBar(bar: HTMLElement, editor: () => Editor | null, pickPictures: () => void) {
  const T = tools(pickPictures);
  let hl = (() => { try { return localStorage.getItem("lb-hl") || "yellow"; } catch { return "yellow"; } })();
  const sw = bar.querySelector<HTMLElement>("#fbSw")!, pop = bar.querySelector<HTMLElement>("#fbHlPop")!, more = bar.querySelector<HTMLButtonElement>("#fbHlMore")!;
  const style = bar.querySelector<HTMLSelectElement>("#fbStyle")!;
  const paint = () => { sw.style.background = hlVar(hl); };
  const shutPop = () => showPop(false);
  const showPop = (on: boolean) => { if (on) oneMenu(shutPop); pop.hidden = !on; more.setAttribute("aria-expanded", String(on)); };
  // a tap on a touch screen has no hover: the tool's name shows for a moment instead
  let tipT = 0;
  // the bar is one row that scrolls sideways where it doesn't fit, which would clip what hangs under it: names and
  // colours are placed on the screen instead, under the tool they belong to
  const under = (b: Element, w = 0) => { const r = b.getBoundingClientRect(); bar.style.setProperty("--tip-x", `${Math.round(Math.max(8 + w / 2, Math.min(innerWidth - 8 - w / 2, r.left + r.width / 2)))}px`); bar.style.setProperty("--tip-y", `${Math.round(r.bottom)}px`); };
  bar.addEventListener("pointerover", e => { const b = (e.target as Element).closest("[data-tip]"); if (b) under(b, 150); });
  bar.addEventListener("scroll", () => { showPop(false); bar.classList.toggle("runson", bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4); }, { passive: true });
  new ResizeObserver(() => bar.classList.toggle("runson", bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4)).observe(bar);
  const flashTip = (b: HTMLElement) => { under(b, 150); if (matchMedia("(hover: hover)").matches) return; bar.querySelectorAll(".tipnow").forEach(x => x.classList.remove("tipnow")); b.classList.add("tipnow"); clearTimeout(tipT); tipT = window.setTimeout(() => b.classList.remove("tipnow"), 1100); };
  bar.addEventListener("mousedown", e => { if (!(e.target as Element).closest("select")) e.preventDefault(); }); // keep the text selection
  bar.addEventListener("click", e => {
    const ed = editor();
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || !ed) return;
    flashTip(b);
    if (b === more) { under(b, 190); showPop(pop.hidden); return; }
    if (b.dataset.hl !== undefined) {
      showPop(false);
      if (!b.dataset.hl) ed.chain().focus().unsetHighlight().run();
      else { hl = b.dataset.hl; try { localStorage.setItem("lb-hl", hl); } catch { /* fine */ } paint(); ed.chain().focus().setHighlight({ color: hlVar(hl) }).run(); }
    } else if (b.dataset.t === "hl") {
      ed.isActive("highlight") ? ed.chain().focus().unsetHighlight().run() : ed.chain().focus().setHighlight({ color: hlVar(hl) }).run();
    } else T[b.dataset.t!]?.run(ed);
    refresh();
  });
  style.addEventListener("change", () => {
    const ed = editor();
    if (!ed) return;
    const v = style.value;
    if (v === "p") ed.chain().focus().setParagraph().run();
    else ed.chain().focus().setHeading({ level: +v as 1 | 2 | 3 }).run();
    refresh();
  });
  document.addEventListener("pointerdown", e => { if (!pop.hidden && !(e.target as Element).closest?.(".fbhl")) showPop(false); });
  const refresh = () => {
    const ed = editor();
    if (!ed || bar.hidden) return;
    for (const b of bar.querySelectorAll<HTMLButtonElement>("[data-t]")) {
      const t = T[b.dataset.t!];
      const on = b.dataset.t === "hl" ? ed.isActive("highlight") : !!t?.on?.(ed);
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
      if (t?.can) b.disabled = !t.can(ed);
    }
    const lvl = [1, 2, 3].find(l => ed.isActive("heading", { level: l }));
    style.value = lvl ? String(lvl) : "p";
  };
  paint();
  return refresh;
}

/** The one shortcut the bar advertises that TipTap doesn't already have: clear formatting. */
export const ClearFormat = Extension.create({
  name: "clearFormat",
  addKeyboardShortcuts() { return { "Mod-\\": () => this.editor.chain().unsetAllMarks().clearNodes().run() }; }
});

/** Highlight in LiveBoard's colours only. The colour ends up in a style attribute, so anything else (from a synced or
 *  imported note) is dropped back to the plain highlight rather than written into the page. */
const SAFE_HL = /^var\(--hl-(yellow|green|blue|pink)\)$/;
export const ColorHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: el => { const c = el.getAttribute("data-color"); return c && SAFE_HL.test(c) ? c : null; },
        renderHTML: a => (a.color && SAFE_HL.test(String(a.color)) ? { "data-color": a.color, style: `background-color: ${a.color}; color: inherit` } : {})
      }
    };
  }
}).configure({ multicolor: true });
