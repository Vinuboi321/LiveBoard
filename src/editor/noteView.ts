import DOMPurify from "dompurify";
import { LOST } from "./journey";
import { Editor, generateHTML } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import Highlight from "@tiptap/extension-highlight";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { Diagram, MarkerMark, MarkerOutput, Picture, Pin, repaintAll } from "./extensions";
import { isPicture, NOTE_PICTURE_BUDGET, shrink } from "./picture";
import { aiAvailable, closeBox, contextActions, openBox, runIntent, setOpenNote, setPendingOpen, takePendingOpen, TYPE_INFO } from "./markerBox";
import { dropFreeMarker, giveOutputIds, markRange, moveFreeMarker, outputsInDoc, pdfLayer, pinIds, setEditor } from "./ops";
import { courseColor, deleteNote, liveCourses, liveMarkers, markersOf, newCourse, newMarker, note, onChange, onRemote, patchNote, putMarker, putMeta, putNote, recordOpened, reconcilePins, state } from "../store";
import type { Marker, Note } from "../types";
import { fingerprint, gradeMarker } from "../study";
import { findCandidates, type Candidate } from "./suggest";
import { $, armButton, debounce, esc, toast, uid } from "../util";
import { stripMarkers } from "../sync";
import { bindNoteMenu } from "./noteMenu";
import { destroyPdf, mountPdf } from "./pdfPages";
import { destroyInk, inkControls, mountInk } from "./ink";
import { pdfPlain } from "../store";

let ed: Editor | null = null;
let unsub: (() => void) | null = null;
let cleanup: (() => void)[] = [];
let flushSave: (() => void) | null = null;
/** Write any edit still waiting in the editor (used before switching accounts and when the page is hidden). */
export function flushNote() { flushSave?.(); }

export function destroyNote() {
  addPicturesFn = null;
  closeBox();
  destroyPdf();
  destroyInk();
  document.querySelector(".sheetback")?.remove();
  document.querySelector("#stage")?.classList.remove("sheeting");
  cleanup.forEach(f => f());
  cleanup = [];
  flushSave = null;
  unsub?.();
  unsub = null;
  if (ed) { ed.destroy(); ed = null; setEditor(null); }
  document.querySelectorAll(".floatbtn,.floatmore,.railwrap,.testpill,.readbar,#testStyle").forEach(e => e.remove());
  (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.delete("suggest");
}

/** Set by the open note: adds image files to it. */
let addPicturesFn: ((files: File[]) => Promise<void>) | null = null;
/** Ask for image files (the classic tools' Picture button). On a phone this offers the camera too. */
function pickPictures() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*"; inp.multiple = true; inp.id = "picFile"; inp.hidden = true;
  inp.onchange = () => { const fs = [...(inp.files || [])].filter(isPicture); inp.remove(); if (fs.length) void addPicturesFn?.(fs); };
  document.querySelector("#picFile")?.remove();
  document.body.appendChild(inp);
  inp.click();
  return true;
}
const TOOLS: [string, string, (e: Editor) => void, (e: Editor) => boolean][] = [
  ["B", "Bold", e => e.chain().focus().toggleBold().run(), e => e.isActive("bold")],
  ["I", "Italic", e => e.chain().focus().toggleItalic().run(), e => e.isActive("italic")],
  ["U", "Underline", e => e.chain().focus().toggleUnderline().run(), e => e.isActive("underline")],
  ["H", "Heading", e => e.chain().focus().toggleHeading({ level: 2 }).run(), e => e.isActive("heading", { level: 2 })],
  ["h", "Subheading", e => e.chain().focus().toggleHeading({ level: 3 }).run(), e => e.isActive("heading", { level: 3 })],
  ["•", "Bullet list", e => e.chain().focus().toggleBulletList().run(), e => e.isActive("bulletList")],
  ["1.", "Numbered list", e => e.chain().focus().toggleOrderedList().run(), e => e.isActive("orderedList")],
  ["☐", "Checklist", e => e.chain().focus().toggleTaskList().run(), e => e.isActive("taskList")],
  ["❝", "Quote", e => e.chain().focus().toggleBlockquote().run(), e => e.isActive("blockquote")],
  ["</>", "Code", e => e.chain().focus().toggleCodeBlock().run(), e => e.isActive("codeBlock")],
  ["▮", "Highlight", e => e.chain().focus().toggleHighlight().run(), e => e.isActive("highlight")],
  ["▣", "Picture", () => pickPictures(), () => false],
  ["↶", "Undo", e => e.chain().focus().undo().run(), () => false],
  ["↷", "Redo", e => e.chain().focus().redo().run(), () => false]
];

/** Everything a note's document can hold (also used to draw a note behind a page, without an editor). */
const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false, trailingNode: false }),
  Highlight, TaskList, TaskItem.configure({ nested: true }),
  MarkerMark, Pin, MarkerOutput, Diagram, Picture
];

/** The strip at the top of a page expanded from a marker: where it came from, and which paper it's on. */
function originBar(n: Note) {
  if (!n.from && !n.paper) return "";
  const src = n.from ? note(n.from.note) : null, m = n.from ? state.markers.get(n.from.marker) : null;
  const passage = (m?.text || "").replace(/\s+/g, " ").trim();
  const papers: [string, string][] = [["ruled", "Ruled"], ["blank", "Blank"], ["graph", "Graph"]];
  return `<div class="originbar">
    ${n.from ? `<button class="originback" id="originBack" title="Open the marker this page came from"><i class="pindot" aria-hidden="true"></i><span>Expanded from ${src && !src.deleted ? `<b>${esc(src.title)}</b>` : "a deleted note"}${passage ? `: “${esc(passage.length > 90 ? passage.slice(0, 90) + "…" : passage)}”` : ""}</span><span class="go">Back to the marker ↗</span></button>` : ""}
    <span class="paperpick2" id="paperPick" role="group" aria-label="Paper">${papers.map(([k, l]) => `<button data-p="${k}" aria-pressed="${(n.paper || "blank") === k}" title="${l} paper"><span class="sw ${k}" aria-hidden="true"></span>${l}</button>`).join("")}</span>
  </div>`;
}

export function renderNote(stage: HTMLElement, id: string, goHome: () => void, openNote: (id: string) => void) {
  destroyNote();
  const n0 = note(id);
  if (!n0 || n0.deleted) { goHome(); return; }
  setOpenNote(openNote);
  let n: Note = { ...n0, openedAt: Date.now() };
  recordOpened(id);
  /** The server revision the editor's content is built on. If sync replaces the note underneath, a save keeps both versions. */
  let baseRev = n0.rev ?? 0;
  /** The saved version the editor's content is built on; another tab or device saving a newer one counts as a change underneath. */
  let baseAt = n0.updatedAt;
  let dirty = false;
  /** Test me: marked passages are covered until tapped. The note can't be edited while it's on. */
  let testing = false;
  /** Pencil mode (src/editor/ink.ts): while the Apple Pencil is in use the text is locked, so Scribble can't take it. */
  let penLocked = false;
  const applyEditable = () => ed?.setEditable(!testing && !penLocked, false);
  const shown = new Set<string>();
  const patch = (p: Partial<Note>) => { const done = patchNote(id, p); n = state.notes.get(id) || n; baseAt = n.updatedAt; return done; };

  const courses = liveCourses();
  const backlinks = liveMarkers().filter(m => m.type === "link" && m.linkNoteId === id && m.noteId !== id);
  stage.innerHTML = `
    <article class="paper" id="paper" data-paper="${n.paper || ""}">
      <div class="ptop">
        <div class="pleft">
          <button class="stream" id="backBtn" aria-label="Return to dial">
            <span class="streamtxt" aria-hidden="true"><i style="--i:0">R</i><i style="--i:1">e</i><i style="--i:2">t</i><i style="--i:3">u</i><i style="--i:4">r</i><i style="--i:5">n</i><i style="--i:6">&nbsp;</i><i style="--i:7">t</i><i style="--i:8">o</i><i style="--i:9">&nbsp;</i><i style="--i:10">d</i><i style="--i:11">i</i><i style="--i:12">a</i><i style="--i:13">l</i></span>
          </button>
          <div class="prow2">
            <span class="nmwrap"><button class="orb" id="moreBtn" aria-label="Menu" aria-expanded="false" aria-controls="noteMenu" aria-haspopup="true"><i class="orbring" aria-hidden="true"></i><i class="orbcore" aria-hidden="true"><span class="bars"><u></u><u></u><u></u></span></i><i class="orbdue" aria-hidden="true"></i><span class="orblabel" aria-hidden="true">Menu</span></button>
            <div class="notemenu" id="noteMenu" role="menu" hidden>
              <div id="noteMenuTop"></div>
              <div class="nmquick">
                <button class="nmtile lost" id="captureLost" data-close title="Capture confusion at your selection or cursor"><i aria-hidden="true">◌</i><b>Lost me here</b><small>Flag the spot that confused you</small></button>
                <button class="nmtile test" id="testStart" data-close hidden><i aria-hidden="true">◐</i><b>Test me</b><small>Hide what you marked and recall it</small></button>
                <button class="nmtile pic" data-act="picture" data-close><i aria-hidden="true">▣</i><b>Picture</b><small>Or paste a screenshot</small></button>
                <button class="nmtile pen" id="penBtn" data-close aria-pressed="false" title="An Apple Pencil always writes; this lets a mouse or trackpad write too"><i aria-hidden="true">✎</i><b>Write by hand</b><small>Mouse or trackpad ink</small></button>
              </div>
              <div id="noteMenuDyn"></div>
              <div class="nmdanger"><button id="delNote">Delete note</button></div>
            </div></span>
            <label class="coursesel"><span class="dot" id="cdot" style="background:${courseColor(n.courseId)}"></span>
              <select id="courseSel" aria-label="Course">${courses.map(c => `<option value="${c.id}" ${c.id === n.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="__new">+ New course…</option></select>
              <input id="newCourse" placeholder="Course name" hidden maxlength="32"></label>
          </div>
        </div>
        <span class="spacer"></span>
        <button class="tbtn test" id="testBtn" aria-pressed="false" title="Leave Test me" hidden>Test me</button>
        <div class="big3" role="group" aria-label="Note tools">
          <button class="b3 drop" id="dropBtn" aria-pressed="false" title="Drop a marker anywhere on the page"><i class="b3dot" aria-hidden="true"></i><span>Marker</span></button>
          <button class="b3 aa ${state.meta.showTools ? "on" : ""}" id="toolsBtn" aria-pressed="${state.meta.showTools}" title="Text formatting tools"><b aria-hidden="true">Aa</b><span>Format</span></button>
        </div>
      </div>
      <div class="toolbar" id="toolbar" ${state.meta.showTools ? "" : "hidden"}>${TOOLS.map((t, i) => `<button data-i="${i}" title="${t[1]}" aria-label="${t[1]}">${esc(t[0])}</button>`).join("")}</div>
      <input class="ptitle" id="ptitle" value="${esc(n.title)}" aria-label="Title" maxlength="140" placeholder="Untitled note">
      <div class="pulse"><span class="pfp" id="pfp"></span><span class="mcount" id="mcount"></span></div>
      ${n.from ? `<button class="sheetx" id="sheetClose" aria-label="Close this page and go back to its marker" title="Back to the marker (Esc)">×</button>` : ""}
      ${originBar(n)}
      ${backlinks.length ? `<div class="backlinks">Linked from ${backlinks.map(m => { const src = note(m.noteId); return src ? `<button data-open="${src.id}">${esc(src.title)}</button>` : ""; }).join("")}</div>` : ""}
      <div class="hint" id="hint">${n.pdf ? "Select words on a page to add a marker, or tap <b>+ Marker</b> to drop one on a picture or diagram." : "Select text to add a marker, or tap <b>+ Marker</b> to drop one anywhere."}</div>
      <div class="sughint" id="sugHint" hidden></div>
      <div class="editorwrap" id="ewrap"><svg class="strings" id="strings" aria-hidden="true"></svg><div id="editor"></div><div class="stringtags" id="stringTags"></div><div class="rail" id="rail" aria-label="Markers on this page"></div></div>
      <button class="tapzone" id="tapzone" aria-label="Add a line at the end">Tap here to keep writing</button>
    </article>`;

  const paper0 = $("#paper", stage)!;
  paper0.style.setProperty("--cc", courseColor(n.courseId));
  // a thin bar under the header fills as you read down the note
  const readbar = document.createElement("div");
  readbar.className = "readbar";
  $("#desk")!.appendChild(readbar);
  // quick actions beside "Place marker": mark the selection and tell the marker what to do in one tap
  const moreBar = document.createElement("div");
  moreBar.className = "floatmore";
  moreBar.hidden = true;
  document.body.appendChild(moreBar);
  const placeBtn = document.createElement("button");
  placeBtn.className = "floatbtn place";
  placeBtn.hidden = true;
  placeBtn.innerHTML = `<span class="pindot"></span>Place marker`;
  const plusBtn = document.createElement("button");
  plusBtn.className = "floatbtn plus";
  plusBtn.hidden = true;
  plusBtn.setAttribute("aria-label", "Place a marker on this empty line");
  plusBtn.title = "Place a marker here to write or generate";
  plusBtn.textContent = "+";
  document.body.append(placeBtn, plusBtn);

  const save0 = debounce(() => {
    if (!ed) return;
    dirty = false;
    const cur = state.notes.get(id);
    if (cur && ((cur.rev ?? 0) > baseRev || cur.updatedAt > baseAt) && JSON.stringify(cur.doc) !== JSON.stringify(n.doc)) {
      // Another device's version arrived while this one was being edited. Keep it as a copy, then save what's on screen.
      const t = Date.now();
      putNote({ ...cur, id: uid(), title: `${cur.title} (from another device)`.slice(0, 140), doc: stripMarkers(cur.doc), conflictOf: id, rev: undefined, createdAt: t, openedAt: t, updatedAt: t });
      toast("This note also changed in another tab or device. That version was saved as a copy.", 6000);
    }
    baseRev = cur?.rev ?? baseRev;
    const doc = ed.getJSON();
    n = { ...n, doc };
    const written = ed.getText({ blockSeparator: "\n" });
    const pdf = (state.notes.get(id) || n).pdf;
    patch({ doc, html: null, plain: (pdf ? pdfPlain(pdf) + "\n\n" + written : written).slice(0, 200000) });
    syncPassages();
    recordRevisions();
  }, 600);
  const save = Object.assign(() => { dirty = true; save0(); }, { flush: () => { if (dirty || !n.doc) save0.flush(); } });
  flushSave = () => save.flush();
  /* Another device's version replaced this note: show it, unless there are unsaved edits (then the save keeps both). */
  cleanup.push(onRemote((kind, ids) => {
    if (kind !== "notes" || !ids.includes(id) || !ed) return;
    const r = state.notes.get(id);
    if (!r) return;
    if (r.deleted) { toast("This note was deleted on another device."); goHome(); return; }
    if (dirty) return;
    baseRev = r.rev ?? baseRev;
    baseAt = r.updatedAt;
    n = r;
    if (JSON.stringify(r.doc) !== JSON.stringify(ed.getJSON()) && r.doc) {
      const { from } = ed.state.selection;
      ed.commands.setContent(r.doc as object, { emitUpdate: false });
      try { ed.commands.setTextSelection(Math.min(from, ed.state.doc.content.size)); } catch { /* selection outside the new doc */ }
      repaintAll(); layoutRail();
    }
    const t = $("#ptitle", stage) as HTMLInputElement | null;
    if (t && document.activeElement !== t) t.value = r.title;
  }));
  const onHide = () => { if (document.visibilityState === "hidden") save.flush(); };
  const onPageHide = () => save.flush();
  document.addEventListener("visibilitychange", onHide);
  addEventListener("pagehide", onPageHide);
  cleanup.push(() => { document.removeEventListener("visibilitychange", onHide); removeEventListener("pagehide", onPageHide); });
  /** Keep a short history of every block a marker wrote, so edits can be traced and undone later. */
  function recordRevisions() {
    if (!ed) return;
    giveOutputIds();
    const byMarker = new Map<string, ReturnType<typeof outputsInDoc>>();
    for (const o of outputsInDoc()) if (o.oid) byMarker.set(o.marker, [...(byMarker.get(o.marker) || []), o]);
    for (const [mid, outs] of byMarker) {
      const m = state.markers.get(mid);
      if (!m) continue;
      const hist = { ...(m.outputs || {}) };
      let changed = false;
      for (const o of outs) {
        const list = hist[o.oid!] || [];
        if (list[list.length - 1]?.text === o.text) continue;
        hist[o.oid!] = [...list, { at: Date.now(), text: o.text, html: o.html }].slice(-12);
        changed = true;
      }
      if (changed) putMarker({ ...m, outputs: hist });
    }
  }
  /** When a marked passage is edited, the marker (and its default recall answer) follows the new wording. */
  function syncPassages() {
    if (!ed) return;
    for (const m of markersOf(id)) {
      if (!m.text) continue;
      const r = markRange(m.id);
      if (!r) continue;
      const now = ed.state.doc.textBetween(r.from, r.to, " ").replace(/\s+/g, " ").trim().slice(0, 2000);
      if (!now || now === m.text) continue;
      putMarker({ ...m, text: now, recallA: !m.recallA || m.recallA === m.text ? now : m.recallA, passageEditedAt: Date.now() });
    }
  }
  cleanup.push(() => save.flush());

  ed = new Editor({
    element: $("#editor", stage)!,
    extensions: [
      ...EXTENSIONS,
      Placeholder.configure({ placeholder: ({ node }) => (node.type.name === "heading" ? "Heading" : "Start writing, or tap + to place a marker here") })
    ],
    content: (n.doc as object) || n.html || "",
    editorProps: {
      attributes: { class: "body", spellcheck: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Note text" },
      transformPastedHTML: html => html.replace(/data-(pin|marker|marker-output)="[^"]*"/g, ""),
      // a screenshot on the clipboard, or image files dropped on the page, become pictures in the note
      handlePaste: (_v, e) => {
        const files = [...(e.clipboardData?.files || [])].filter(isPicture);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(files);
        return true;
      },
      handleDrop: (view, e, _slice, movedInside) => {
        const files = movedInside ? [] : [...(e.dataTransfer?.files || [])].filter(isPicture);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(files, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos);
        return true;
      }
    },
    onUpdate: () => { save(); reconcilePins(id, pinIds()); layoutRail(); updateFloat(); refreshSuggestions(); },
    onSelectionUpdate: () => updateFloat(),
    onBlur: () => setTimeout(updateFloat, 120),
    onFocus: () => updateFloat()
  });
  setEditor(ed);
  if (n.pdf) mountPdf($("#ewrap", stage)!, n, { openBox: (mid, el) => openBox(mid, el), isTesting: () => testing });
  /* handwriting: the Pencil always writes; a loop drawn with the "mark handwriting" tool puts a marker on what it caught */
  mountInk($("#paper", stage)!, $("#ewrap", stage)!, id, {
    onLasso: (box, page, ink) => {
      if (page !== undefined) { const mid = pdfLayer()?.markBox(page, box, ink); if (mid) setTimeout(() => openBox(mid, document.querySelector(`.pdfpin[data-pin="${CSS.escape(mid)}"]`)), 30); return; }
      const m = { ...newMarker(id, "", "question"), ink };
      state.markers.set(m.id, m);
      putMarker(m);
      if (!dropFreeMarker(m.id, box.right + 8, box.top + Math.min(box.height / 2, 24))) { toast("Couldn't place a marker there."); return; }
      repaintAll();
      setTimeout(() => openBox(m.id), 30);
    },
    lockText: on => { penLocked = on; applyEditable(); },
    typeAtEnd: () => { if (!ed) return; ed.commands.setTextSelection(Math.max(1, ed.state.doc.content.size - 1)); ed.view.focus(); }
  });
  /** Shrink each image and put it in the note, at `at` or at the cursor. Says so when the note has no room left. */
  async function addPictures(files: File[], at?: number) {
    if (!ed) return;
    let added = 0;
    for (const f of files.slice(0, 8)) {
      let src: string;
      try { src = await shrink(f); } catch (err) { toast((err as Error).message); continue; }
      if (!ed || ed.isDestroyed) return;
      if (JSON.stringify(ed.getJSON()).length + src.length > NOTE_PICTURE_BUDGET) {
        toast("This note is full: pictures share about 1.5 MB per note so it can sync. Start a new note for more.");
        break;
      }
      const node = { type: "picture", attrs: { src, alt: "", w: "m" } };
      if (typeof at === "number") { ed.chain().insertContentAt(at, node).run(); at = undefined; }
      else ed.chain().focus().insertContent(node).run();
      added++;
    }
    if (added) toast(added === 1 ? "Picture added. Tap it to resize or caption it." : `${added} pictures added.`);
  }
  addPicturesFn = addPictures;
  if (!n.doc) save();
  reconcilePins(id, pinIds());

  /* ----- header ----- */
  $("#backBtn", stage)!.onclick = goHome;
  const sel = $("#courseSel", stage) as HTMLSelectElement, nc = $("#newCourse", stage) as HTMLInputElement;
  sel.onchange = () => {
    if (sel.value === "__new") { nc.hidden = false; nc.focus(); return; }
    patch({ courseId: sel.value });
    $("#cdot", stage)!.style.background = courseColor(n.courseId);
  };
  nc.onkeydown = async e => {
    if (e.key === "Escape") { nc.hidden = true; sel.value = n.courseId; return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const v = nc.value.trim();
    if (!v) return;
    const c = liveCourses().find(x => x.name.toLowerCase() === v.toLowerCase()) || (await newCourse(v));
    await patch({ courseId: c.id });
    sel.insertAdjacentHTML("afterbegin", `<option value="${c.id}">${esc(c.name)}</option>`);
    sel.value = c.id;
    nc.hidden = true;
    nc.value = "";
    $("#cdot", stage)!.style.background = c.color;
  };
  nc.onblur = () => { if (!nc.value.trim()) { nc.hidden = true; sel.value = n.courseId; } };
  const title = $("#ptitle", stage) as HTMLInputElement;
  title.oninput = () => { patch({ title: title.value.trim() || "Untitled note" }); };
  title.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); ed?.commands.focus("start"); } };
  bindNoteMenu($("#moreBtn", stage)!, $("#noteMenu", stage)!, () => note(id), () => void pickPictures());
  armButton($("#delNote", stage)!, "Delete note", "Tap again to delete this note", async () => { save.flush(); await deleteNote(id); toast("Note deleted."); goHome(); });
  stage.querySelectorAll<HTMLButtonElement>(".backlinks [data-open]").forEach(b => b.onclick = () => openNote(b.dataset.open!));
  /* a page expanded from a marker: back to that marker, and the paper it's drawn on */
  const backToMarker = () => {
    const f = n.from;
    if (!f || !note(f.note) || note(f.note)!.deleted) { toast("The note this page came from was deleted."); goHome(); return; }
    save.flush();
    if (state.markers.get(f.marker) && !state.markers.get(f.marker)!.deleted) setPendingOpen(f.marker);
    openNote(f.note);
  };
  $("#originBack", stage)?.addEventListener("click", backToMarker);
  $("#sheetClose", stage)?.addEventListener("click", backToMarker);
  if (n.from) {
    /* A page made from a marker opens as a sheet over the note it came from: that note stays behind it, dimmed, at the
       spot of the marker, and closing the sheet (×, Esc, or a tap on the edges) goes back to the marker. */
    stage.classList.add("sheeting");
    const back = document.createElement("div");
    back.className = "sheetback";
    back.setAttribute("aria-hidden", "true");
    back.innerHTML = `<article class="paper ghost"><h1 class="ghosttitle"></h1><div class="body ghostbody"></div></article>`;
    const src = note(n.from.note);
    back.querySelector(".ghosttitle")!.textContent = src?.title || "";
    const gb = back.querySelector<HTMLElement>(".ghostbody")!;
    try { gb.innerHTML = src?.doc ? generateHTML(src.doc as never, EXTENSIONS) : DOMPurify.sanitize(src?.html || ""); }
    catch { gb.textContent = src?.plain || ""; }
    $("#desk")!.insertBefore(back, $("#desk")!.firstChild);
    // line the ghost up so the marker the page came from sits in view behind the sheet
    requestAnimationFrame(() => {
      const pin = gb.querySelector<HTMLElement>(`[data-pin="${CSS.escape(n.from!.marker)}"]`) || gb.querySelector<HTMLElement>(`[data-marker="${CSS.escape(n.from!.marker)}"]`);
      const ghost = back.querySelector<HTMLElement>(".ghost")!;
      if (pin) ghost.style.transform = `translateY(${-Math.max(0, pin.offsetTop - 160)}px)`;
      pin?.classList.add("ghosthere");
    });
    const onStageClick = (e: MouseEvent) => { if (e.target === stage) backToMarker(); };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".mws, .notemenu:not([hidden]), #feedbackSheet, .sheetwrap")) return;
      e.preventDefault(); backToMarker();
    };
    stage.addEventListener("click", onStageClick);
    /* Until the page has writing of its own, it suggests three places to start, faded. They aren't text in the note:
       tapping one starts that section for real. */
    const hints = document.createElement("div");
    hints.className = "pagehints";
    hints.innerHTML = [["In my words", "Explain it as if to a friend"], ["An example", "Work one through"], ["Questions I still have", "What's still fuzzy?"]]
      .map(([h, s]) => `<button data-h="${esc(h)}"><b>${esc(h)}</b><small>${esc(s)}</small></button>`).join("");
    $("#ewrap", stage)!.appendChild(hints);
    const placeHints = () => {
      if (!ed) return;
      const own = ed.state.doc.content.content.filter(b => b.type.name !== "blockquote").some(b => b.textContent.trim() || b.type.name !== "paragraph");
      hints.hidden = own;
      if (own) return;
      const wrapTop = $("#ewrap", stage)!.getBoundingClientRect().top;
      const last = ed.view.dom.lastElementChild as HTMLElement | null;
      hints.style.top = `${(last ? last.getBoundingClientRect().bottom : ed.view.dom.getBoundingClientRect().top) - wrapTop + 18}px`;
    };
    hints.addEventListener("mousedown", e => e.preventDefault());
    hints.addEventListener("click", e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-h]");
      if (!b || !ed) return;
      inkControls()?.unlock(); // starting a section means typing, even on an iPad in pencil mode
      const end = ed.state.doc.content.size;
      const lastEmpty = ed.state.doc.lastChild?.type.name === "paragraph" && !ed.state.doc.lastChild.textContent;
      ed.chain().insertContentAt(lastEmpty ? { from: end - ed.state.doc.lastChild!.nodeSize, to: end } : end, [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: b.dataset.h! }] }, { type: "paragraph" }]).run();
      ed.commands.setTextSelection(ed.state.doc.content.size - 1); // inside the empty line under the new heading
      ed.view.focus(); // now, not on the next frame, so the first keystrokes land in the new section
    });
    ed?.on("update", placeHints);
    requestAnimationFrame(placeHints);
    cleanup.push(() => ed?.off("update", placeHints));
    addEventListener("keydown", onEsc);
    cleanup.push(() => { stage.removeEventListener("click", onStageClick); removeEventListener("keydown", onEsc); });
  }
  stage.querySelectorAll<HTMLButtonElement>("#paperPick [data-p]").forEach(b => b.onclick = () => {
    const p = b.dataset.p as NonNullable<Note["paper"]>;
    patch({ paper: p });
    paper0.dataset.paper = p;
    stage.querySelectorAll<HTMLButtonElement>("#paperPick [data-p]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  });

  const toolsBtn = $("#toolsBtn", stage)!, toolbar = $("#toolbar", stage)!;
  toolsBtn.onclick = () => {
    const on = toolbar.hidden;
    toolbar.hidden = !on;
    toolsBtn.classList.toggle("on", on);
    toolsBtn.setAttribute("aria-pressed", String(on));
    putMeta({ showTools: on });
  };
  toolbar.addEventListener("mousedown", e => e.preventDefault());
  toolbar.querySelectorAll<HTMLButtonElement>("button").forEach(b => b.onclick = () => { if (ed) { TOOLS[+b.dataset.i!][2](ed); refreshTools(); } });
  const refreshTools = () => { if (!ed || toolbar.hidden) return; toolbar.querySelectorAll<HTMLButtonElement>("button").forEach(b => b.classList.toggle("on", TOOLS[+b.dataset.i!][3](ed!))); };
  ed.on("selectionUpdate", refreshTools);
  ed.on("transaction", refreshTools);

  $("#tapzone", stage)!.onclick = () => {
    if (!ed) return;
    const last = ed.state.doc.lastChild;
    if (last && (last.type.name !== "paragraph" || last.content.size > 0)) ed.chain().insertContentAt(ed.state.doc.content.size, "<p></p>").run();
    ed.commands.focus("end");
  };

  /* ----- placing markers ----- */
  function updateFloat() {
    if (!ed) return;
    const { state: st, view } = ed;
    const s = st.selection;
    placeBtn.hidden = true;
    plusBtn.hidden = true;
    moreBar.hidden = true;
    if (testing) return;
    if (!view.hasFocus() && document.activeElement !== placeBtn && document.activeElement !== plusBtn && !moreBar.contains(document.activeElement)) return;
    if (!s.empty) {
      const text = st.doc.textBetween(s.from, s.to, " ").trim();
      if (!text) return;
      const a = view.coordsAtPos(s.from), b = view.coordsAtPos(s.to);
      placeBtn.hidden = false;
      const w = placeBtn.offsetWidth;
      const mid = (Math.min(a.left, b.left) + Math.max(a.right, b.right)) / 2;
      placeBtn.style.left = Math.max(12, Math.min(innerWidth - w - 12, mid - w / 2)) + "px";
      placeBtn.style.top = (a.top > 70 ? a.top - 46 : b.bottom + 10) + "px";
      showQuick(text);
      return;
    }
    const $f = s.$from;
    if ($f.parent.isTextblock && $f.parent.content.size === 0 && $f.parent.type.name !== "codeBlock") {
      const c = view.coordsAtPos(s.from);
      const paper = $("#paper")!.getBoundingClientRect();
      plusBtn.hidden = false;
      plusBtn.style.left = Math.max(4, paper.left + 4) + "px";
      plusBtn.style.top = c.top + (c.bottom - c.top) / 2 - 15 + "px";
    }
  }
  /** One-tap actions for the selected text. With AI they fit what's selected (math gets steps, a definition gets a
   *  flashcard); without it they're the things a marker can do offline. Each one places the marker and runs in it. */
  function showQuick(text: string) {
    const mathy = /^[\d\s.+\-*/^()%×÷,eπ!]+$/.test(text) && /\d\s*[-+*/^×÷]\s*\(?\s*\d/.test(text);
    const acts: [string, string][] = aiAvailable()
      ? contextActions({ text } as Marker).slice(0, 3).map(a => [a.replace(/^(Explain this simpler)$/, "Simplify").replace(/ (this|me on this)$/, "").replace(/^Give me an example$/, "Example"), a])
      : [...(mathy ? [["= Calculate", text] as [string, string]] : []), ["Highlight", "highlight"], ["Remind me tomorrow", "remind me tomorrow"]];
    moreBar.innerHTML = acts.map(([label, said]) => `<button data-said="${esc(said)}">${esc(label)}</button>`).join("");
    moreBar.hidden = false;
    const pr = placeBtn.getBoundingClientRect(), w = moreBar.offsetWidth;
    if (pr.right + 6 + w <= innerWidth - 8) { moreBar.style.left = pr.right + 6 + "px"; moreBar.style.top = pr.top + "px"; }
    else { moreBar.style.left = Math.max(8, Math.min(innerWidth - w - 8, pr.left + pr.width / 2 - w / 2)) + "px"; moreBar.style.top = (pr.top > 120 ? pr.top - 42 : pr.bottom + 6) + "px"; }
  }
  moreBar.addEventListener("mousedown", e => e.preventDefault());
  moreBar.addEventListener("click", e => {
    const said = (e.target as HTMLElement).closest<HTMLElement>("[data-said]")?.dataset.said;
    if (!said) return;
    const m = placeFromSelection();
    if (m) setTimeout(() => runIntent(said), 60);
  });
  placeBtn.addEventListener("mousedown", e => e.preventDefault());
  plusBtn.addEventListener("mousedown", e => e.preventDefault());
  /** Turn the selected words (or a given range) into a marker and open it. */
  function placeFromSelection(range?: { from: number; to: number }) {
    if (!ed) return null;
    if (range) ed.commands.setTextSelection(range);
    const { from, to, $from, $to } = ed.state.selection;
    if ($from.parent !== $to.parent) { toast("Select text within one paragraph to place a marker."); return null; }
    let hasPin = false;
    ed.state.doc.nodesBetween(from, to, nd => { if (nd.type.name === "pin") hasPin = true; });
    if (hasPin || ed.state.doc.rangeHasMark(from, to, ed.schema.marks.marker)) { toast("Markers can't overlap. Select text outside an existing marker."); return null; }
    const text = ed.state.doc.textBetween(from, to, " ").trim().slice(0, 2000);
    const m = newMarker(id, text, "question");
    state.markers.set(m.id, m);
    putMarker(m);
    ed.chain().focus().insertContentAt(to, { type: "pin", attrs: { id: m.id } }).setTextSelection({ from, to }).setMark("marker", { id: m.id }).setTextSelection(to + 1).run();
    repaintAll();
    lightUp();
    placeBtn.hidden = true;
    moreBar.hidden = true;
    openBox(m.id);
    return m;
  }
  placeBtn.onclick = () => { placeFromSelection(); };
  const lostBtn = $("#captureLost", stage) as HTMLButtonElement;
  lostBtn.onmousedown = e => e.preventDefault();
  lostBtn.onclick = async () => {
    if (!ed || lostBtn.disabled) return;
    if (!ed.isEditable) { toast("Leave Test me to capture a new point."); return; }
    lostBtn.disabled = true;
    try {
      const { from, to, $from } = ed.state.selection;
      let existing: string | null = null;
      ed.state.doc.nodesBetween(from, Math.max(to, Math.min(from + 1, ed.state.doc.content.size)), nd => {
        const marked = nd.marks.find(x => x.type.name === "marker");
        if (marked) existing = marked.attrs.id;
        if (nd.type.name === "pin") existing = nd.attrs.id;
      });
      const old = existing ? state.markers.get(existing) : null;
      const text = ed.state.doc.textBetween(from, to, " ").trim() || $from.parent.textContent.slice(0,2000);
      const m = old || newMarker(id, text, "question");
      if (m.thread.at(-1)?.text === LOST) { toast("Already captured. Tap its marker to work through it."); return; }
      const next = {...m, understanding: "unresolved" as const, mastery: 0 as const, due: Date.now(), recallOff: false,
        recallQ: m.recallQ || "What was unclear here, and how would you explain it now?",
        thread: [...m.thread, {role: "user" as const, text: LOST, at: Date.now()}]};
      await putMarker(next);
      if (!old) ed.chain().focus().insertContentAt(to, {type:"pin", attrs:{id:m.id}}).run();
      repaintAll(); lightUp();
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) lostBtn.animate([
        {boxShadow:'0 0 0 0 rgba(255,113,140,.6)', transform:'scale(.94)'},
        {boxShadow:'0 0 0 18px rgba(255,113,140,0)', transform:'scale(1)'}
      ], {duration:650,easing:'cubic-bezier(.16,1,.3,1)'});
      toast("Captured here. Keep listening — revisit this marker's Journey later.");
    } catch { toast("Couldn't capture this point. Please try again."); }
    finally { lostBtn.disabled = false; }
  };

  plusBtn.onclick = () => {
    if (!ed) return;
    const m = newMarker(id, "", "note");
    state.markers.set(m.id, m);
    putMarker(m);
    ed.chain().focus().insertContent({ type: "pin", attrs: { id: m.id } }).run();
    plusBtn.hidden = true;
    openBox(m.id);
  };

  /* ----- free markers: drop anywhere, drag to move ----- */
  const paperEl = $("#paper", stage)!, wrapEl = $("#ewrap", stage)!, dropBtn = $("#dropBtn", stage)!;
  let dropMode = false;
  const setDrop = (on: boolean) => { dropMode = on; dropBtn.setAttribute("aria-pressed", String(on)); dropBtn.classList.toggle("on", on); paperEl.classList.toggle("dropping", on); };
  dropBtn.onclick = e => { e.stopPropagation(); setDrop(!dropMode); if (dropMode) toast("Tap anywhere on the page to drop a marker."); };
  const penBtn = $("#penBtn", stage)!;
  penBtn.onclick = e => {
    e.stopPropagation();
    const ink = inkControls();
    if (!ink) return;
    ink.setMouseInk(!ink.mouseInk());
    penBtn.setAttribute("aria-pressed", String(ink.mouseInk()));
    penBtn.classList.toggle("on", ink.mouseInk());
    if (ink.mouseInk()) toast("Writing by hand: drag to write. Done on the pen bar switches it off. An Apple Pencil writes any time.");
  };
  const dropAt = (x: number, y: number) => {
    if (!ed || testing) return;
    if (pdfLayer()?.dropAt(x, y)) { setDrop(false); return; }
    const m = newMarker(id, "", "note");
    state.markers.set(m.id, m);
    putMarker(m);
    if (!dropFreeMarker(m.id, x, y)) { toast("Couldn't place a marker there."); return; }
    repaintAll();
    setDrop(false);
    setTimeout(() => openBox(m.id), 30);
  };
  const inPaper = (x: number, y: number) => { const r = paperEl.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  paperEl.addEventListener("click", e => {
    if (!dropMode || (e.target as Element).closest("#dropBtn,.pin,.ptop,.toolbar,input,select,.backlinks,.pdfcard,.pdfmissing")) return;
    e.preventDefault(); e.stopPropagation();
    dropAt(e.clientX, e.clientY);
  }, true);
  // double-click in the page margins (not on text) drops a marker there
  paperEl.addEventListener("dblclick", e => {
    const t = e.target as Element;
    if (t.closest(".ProseMirror p, .ProseMirror li, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror blockquote, .ptop, .toolbar, input, button, .mout, .pdfdoc")) return;
    if (!t.closest(".editorwrap, .paper")) return;
    e.preventDefault();
    dropAt(e.clientX, e.clientY);
  });
  // press and hold (mouse or pen) anywhere on the page
  let holdTimer: number | undefined, holdStart: { x: number; y: number } | null = null;
  wrapEl.addEventListener("pointerdown", e => {
    if (e.pointerType === "touch" || e.button !== 0 || (e.target as Element).closest(".pin, .mout, .rail, .stringtag")) return;
    holdStart = { x: e.clientX, y: e.clientY };
    clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => { if (holdStart) { getSelection()?.removeAllRanges(); dropAt(holdStart.x, holdStart.y); holdStart = null; } }, 650);
  });
  const cancelHold = (e: PointerEvent) => { if (holdStart && (e.type !== "pointermove" || Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 6)) { clearTimeout(holdTimer); holdStart = null; } };
  wrapEl.addEventListener("pointermove", cancelHold);
  wrapEl.addEventListener("pointerup", cancelHold);
  wrapEl.addEventListener("pointercancel", cancelHold);
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && dropMode) setDrop(false); };
  document.addEventListener("keydown", onKey);
  cleanup.push(() => document.removeEventListener("keydown", onKey));

  // drag a free marker to move it
  let drag: { id: string; el: HTMLElement; sx: number; sy: number; moved: boolean; pid: number } | null = null;
  wrapEl.addEventListener("pointerdown", e => {
    const el = (e.target as Element).closest<HTMLElement>(".pin.free");
    if (!el?.dataset.pin) return;
    e.preventDefault();
    clearTimeout(holdTimer); holdStart = null;
    drag = { id: el.dataset.pin, el, sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId };
    el.setPointerCapture(e.pointerId);
  });
  wrapEl.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    drag.el.classList.add("dragging");
    drag.el.style.translate = `${dx}px ${dy}px`;
    layoutStrings();
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    d.el.classList.remove("dragging");
    d.el.style.translate = "";
    if (!d.moved) { openBox(d.id, d.el); return; }
    if (inPaper(e.clientX, e.clientY)) moveFreeMarker(d.id, e.clientX, e.clientY);
    setTimeout(layoutRail, 30);
  };
  wrapEl.addEventListener("pointerup", endDrag);
  wrapEl.addEventListener("pointercancel", endDrag);

  // "marker ↗" on anything a marker wrote reopens that marker on its Write tab, where its versions live
  const onOpenMarker = (e: Event) => {
    const { id: mid } = (e as CustomEvent).detail || {};
    if (mid && state.markers.get(mid)) openBox(mid, document.querySelector(`#editor .pin[data-pin="${CSS.escape(mid)}"]`), "write");
  };
  stage.addEventListener("open-marker", onOpenMarker);
  cleanup.push(() => stage.removeEventListener("open-marker", onOpenMarker));

  /* ----- small touches ----- */
  /** Highlights draw themselves in and marker dots pop, when the note opens and when a marker is placed. */
  function lightUp() {
    const el = $("#editor", stage);
    if (!el) return;
    el.classList.remove("lighting");
    void el.offsetWidth;
    el.classList.add("lighting");
    setTimeout(() => el.classList.remove("lighting"), 1100);
  }
  // Reopen where you left off, and show how far down the note you are.
  const POS_KEY = "lb-readpos";
  const readPos = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(POS_KEY) || "{}") || {}; } catch { return {}; } };
  const savePos = debounce(() => {
    try {
      const all = readPos();
      delete all[id];
      if (stage.scrollTop > 40) all[id] = Math.round(stage.scrollTop);
      const keys = Object.keys(all);
      keys.slice(0, Math.max(0, keys.length - 60)).forEach(k => delete all[k]);
      localStorage.setItem(POS_KEY, JSON.stringify(all));
    } catch { /* private window or storage full: the note just opens at the top */ }
  }, 300);
  const onRead = () => {
    const max = stage.scrollHeight - stage.clientHeight;
    readbar.style.setProperty("--read", max > 60 ? String(Math.min(1, stage.scrollTop / max)) : "0");
    savePos();
  };
  stage.addEventListener("scroll", onRead, { passive: true });
  cleanup.push(() => stage.removeEventListener("scroll", onRead));

  /* ----- Test me: cover every marked passage, tap to reveal, then say whether you knew it ----- */
  const testBtn = $("#testBtn", stage)!;
  const testStyle = document.createElement("style");
  testStyle.id = "testStyle";
  document.head.appendChild(testStyle);
  let pill: HTMLElement | null = null;
  const testable = () => markersOf(id).filter(m => m.text && !m.detachedAt && !m.closedAt && document.querySelector(`#editor .mk[data-marker="${CSS.escape(m.id)}"]`));
  let known = 0;
  function paintTest() {
    testStyle.textContent = [...shown].map(x => `.paper.testing .mk[data-marker="${CSS.escape(x)}"]{color:inherit;background:color-mix(in srgb,var(--tc,var(--mark)) 18%,transparent);box-shadow:none}`).join("");
    const all = testable().length;
    testBtn.textContent = testing ? `Done · ${shown.size} of ${all}` : "Test me";
    testBtn.setAttribute("aria-pressed", String(testing));
    testBtn.classList.toggle("on", testing);
  }
  function setTesting(on: boolean) {
    if (!ed || on === testing) return;
    if (on && !testable().length) return toast("Mark a passage first, then Test me hides it.");
    save.flush();
    closeBox();
    testing = on;
    shown.clear();
    known = 0;
    pill?.remove(); pill = null;
    applyEditable();
    paperEl.classList.toggle("testing", on);
    if (on) { getSelection()?.removeAllRanges(); toast("Marked passages are covered. Tap one to check what you remember."); }
    paintTest();
    updateFloat();
  }
  testBtn.onclick = () => setTesting(!testing);
  ($("#testStart", stage) as HTMLButtonElement).onclick = () => setTesting(true);
  function revealInTest(mid: string, at: HTMLElement) {
    pill?.remove(); pill = null;
    if (shown.has(mid)) return;
    shown.add(mid);
    paintTest();
    const m = state.markers.get(mid);
    if (!m) return;
    const r = at.getBoundingClientRect();
    pill = document.createElement("div");
    pill.className = "testpill";
    pill.dataset.type = m.type;
    pill.setAttribute("role", "group");
    pill.setAttribute("aria-label", "Did you know it?");
    pill.innerHTML = `<span>Knew it?</span><button data-g="0">Not yet</button><button data-g="1" class="yes">Knew it</button>`;
    document.body.appendChild(pill);
    const w = pill.offsetWidth;
    pill.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
    pill.style.top = (r.bottom + 8 > innerHeight - 60 ? r.top - 46 : r.bottom + 8) + "px";
    pill.onclick = async e => {
      const g = (e.target as HTMLElement).closest<HTMLElement>("[data-g]")?.dataset.g;
      if (g === undefined) return;
      pill?.remove(); pill = null;
      if (g === "1") known++;
      await gradeMarker(m, g === "1");
      const all = testable().length;
      if (shown.size >= all) toast(`All ${all} revealed · you knew ${known}. ${known === all ? "Solid." : "The rest come back in your next recall."}`, 4200);
    };
  }
  const onTestKey = (e: KeyboardEvent) => { if (e.key === "Escape" && testing && !document.querySelector(".mws")) setTesting(false); };
  document.addEventListener("keydown", onTestKey);
  cleanup.push(() => document.removeEventListener("keydown", onTestKey));

  /* ----- suggested markers: dashed dots in the margin where a passage looks worth marking ----- */
  let candidates: Candidate[] = [];
  const NOSUG = "lb-nosuggest";
  const sugOff = () => { try { return (JSON.parse(localStorage.getItem(NOSUG) || "[]") as string[]).includes(id); } catch { return false; } };
  const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const refreshSuggestions = debounce(() => {
    if (!ed) return;
    candidates = sugOff() || testing || markersOf(id).length >= 12 ? [] : findCandidates(ed);
    const hint = $("#sugHint", stage);
    if (hint) {
      hint.hidden = !candidates.length;
      hint.innerHTML = candidates.length ? `<span><b>✦ ${candidates.length} passage${candidates.length > 1 ? "s look" : " looks"} worth marking.</b> Tap a dashed dot in the margin to mark it.</span><button id="sugHide">Hide</button>` : "";
      const hide = $("#sugHide", hint);
      if (hide) hide.onclick = () => {
        try { localStorage.setItem(NOSUG, JSON.stringify([...(JSON.parse(localStorage.getItem(NOSUG) || "[]") as string[]).slice(-80), id])); } catch { /* not remembered, only hidden for now */ }
        candidates = [];
        hint.hidden = true;
        layoutRail();
      };
    }
    layoutRail();
  }, 700);
  const showCandidate = (c: Candidate | null) => {
    if (!hl || !ed) return;
    hl.delete("suggest");
    if (!c) return;
    try {
      const a = ed.view.domAtPos(c.from), b = ed.view.domAtPos(c.to), r = document.createRange();
      r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset);
      hl.set("suggest", new (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight(r));
    } catch { /* the passage moved; the next refresh finds it again */ }
  };

  /* ----- opening markers from the page ----- */
  const edEl = $("#editor", stage)!;
  edEl.addEventListener("click", e => {
    const t = e.target as HTMLElement;
    if (testing) {
      const mk = t.closest<HTMLElement>(".mk");
      e.preventDefault();
      if (mk?.dataset.marker) revealInTest(mk.dataset.marker, mk);
      else { pill?.remove(); pill = null; }
      return;
    }
    const pinEl = t.closest<HTMLElement>(".pin");
    if (pinEl?.dataset.pin) { e.preventDefault(); if (!pinEl.classList.contains("free")) openBox(pinEl.dataset.pin, pinEl); return; }
    const mk = t.closest<HTMLElement>(".mk");
    if (mk?.dataset.marker && ed?.state.selection.empty) openBox(mk.dataset.marker, mk);
  });
  edEl.addEventListener("keydown", e => {
    const t = e.target as HTMLElement;
    if ((e.key === "Enter" || e.key === " ") && t.classList?.contains("pin") && t.dataset.pin) { e.preventDefault(); openBox(t.dataset.pin, t); }
  });

  /* ----- margin rail ----- */
  function layoutRail() {
    const rail = $("#rail");
    if (!rail || !ed) return;
    const wrapTop = rail.getBoundingClientRect().top;
    const pins = [...document.querySelectorAll<HTMLElement>("#editor .pin")];
    let lastY = -20;
    const dots = pins.map(p => {
      const m = state.markers.get(p.dataset.pin || "");
      if (!m) return "";
      let y = p.getBoundingClientRect().top - wrapTop;
      if (y < lastY + 14) y = lastY + 14;
      lastY = y;
      return `<button class="rdot${m.closedAt ? " closed" : ""}" data-id="${m.id}" data-type="${m.type}" data-mastery="${m.mastery}" style="top:${y}px" title="${esc(TYPE_INFO[m.type].label)}${m.text ? ": " + esc(m.text.slice(0, 60)) : ""}" aria-label="Open ${esc(TYPE_INFO[m.type].label)} marker"></button>`;
    }).join("");
    // suggestions sit on the same rail as dashed dots, kept clear of the real ones
    const taken = pins.map(p => p.getBoundingClientRect().top - wrapTop);
    const ghosts = candidates.map((c, i) => {
      let y: number;
      try { y = ed!.view.coordsAtPos(c.from).top - wrapTop; } catch { return ""; }
      if (taken.some(t => Math.abs(t - y) < 16)) return "";
      taken.push(y);
      return `<button class="rdot ghost" data-sug="${i}" style="top:${y}px" title="Worth marking: ${esc(c.text.slice(0, 70))}" aria-label="Mark this suggested passage: ${esc(c.text.slice(0, 70))}"></button>`;
    }).join("");
    // Only touch the rail when it actually changed: rebuilding it mid-tap would swallow the tap.
    const html = dots + ghosts;
    if (rail.dataset.html !== html) { rail.innerHTML = html; rail.dataset.html = html; }
    layoutStrings();
    const ms = markersOf(id);
    const pfp = $("#pfp");
    if (pfp) pfp.innerHTML = fingerprint(id, 24);
    const tb = $("#testBtn");
    // Test me starts from the menu; the header only shows it while a test is running, as the way out
    if (tb) tb.hidden = !testing;
    const ts = $("#testStart");
    if (ts) ts.hidden = testing || !ms.some(m => m.text && !m.detachedAt && !m.closedAt);
    $("#moreBtn")?.classList.toggle("has-due", ms.some(m => !m.detachedAt && !m.closedAt && !m.recallOff && m.due <= Date.now()));
    const hint0 = $("#hint");
    if (hint0) hint0.hidden = ms.length > 0; // the how-to line is for a note with no markers yet
    if (testing) paintTest();
    const mastered = ms.filter(m => m.mastery === 2).length;
    const mc = $("#mcount");
    const lost = ms.filter(m => m.detachedAt);
    if (mc) {
      mc.innerHTML = (ms.length ? `${ms.length} marker${ms.length > 1 ? "s" : ""} · ${mastered} mastered` : "")
        + (lost.length ? ` <button class="lostbtn" id="lostBtn" title="Markers whose passage was deleted. Their thinking is kept.">${lost.length} lost ${lost.length > 1 ? "their" : "its"} place</button>` : "");
      const lb = $("#lostBtn");
      if (lb) lb.onclick = () => openBox(lost[0].id, null);
    }
  }
  /* ----- strings: a thin thread between connected markers ----- */
  function layoutStrings() {
    const svg = $("#strings") as SVGSVGElement | null, tags = $("#stringTags");
    const wrap = $("#ewrap");
    if (!svg || !tags || !wrap) return;
    const wr = wrap.getBoundingClientRect();
    document.querySelectorAll<HTMLElement>("#editor .pin.free:not(.dragging)").forEach(el => {
      el.style.marginLeft = "";
      const r = el.getBoundingClientRect();
      const over = r.right - (wr.right + 14), under = (wr.left - 30) - r.left;
      if (over > 0) el.style.marginLeft = `${-over}px`;
      else if (under > 0) el.style.marginLeft = `${under}px`;
    });
    svg.setAttribute("width", String(wr.width));
    svg.setAttribute("height", String(wr.height));
    const center = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2 - wr.left, y: r.top + r.height / 2 - wr.top }; };
    const dots = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>("#editor .pin[data-pin]").forEach(el => dots.set(el.dataset.pin!, el));
    const seen = new Set<string>();
    let paths = "", tagHtml = "", gi = 0;
    const color = (t: string) => getComputedStyle(document.documentElement).getPropertyValue(`--t-${t}`).trim() || "#8338EC";
    for (const [mid, el] of dots) {
      const m = state.markers.get(mid);
      if (!m) continue;
      const a = center(el);
      for (const oid of m.links || []) {
        const key = [mid, oid].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        const other = state.markers.get(oid);
        if (!other || other.deleted) continue;
        const oel = dots.get(oid);
        if (oel) {
          const b = center(oel);
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          const sag = Math.min(90, 18 + dist * 0.22);
          const cx = (a.x + b.x) / 2, cy = Math.max(a.y, b.y) + sag;
          const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
          const g = `sg${gi++}`;
          paths += `<defs><linearGradient id="${g}" gradientUnits="userSpaceOnUse" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><stop offset="0" stop-color="${color(m.type)}"/><stop offset="1" stop-color="${color(other.type)}"/></linearGradient></defs>
            <g class="string" data-a="${mid}" data-b="${oid}" filter="url(#fuzz)"><path class="sline" d="${d}" stroke="url(#${g})"/><path class="sfiber" d="${d}" stroke="url(#${g})" transform="translate(0 -.8)"/><path class="sfiber b" d="${d}" stroke="url(#${g})" transform="translate(0 .8)"/></g>`;
        } else if (note(other.noteId) && !note(other.noteId)!.deleted) {
          // the other end lives in another note: a short dangling thread ending in a tag
          const left = a.x > wr.width * 0.55; // near the right edge, the thread swings down and to the left
          const ex = left ? a.x - 64 : a.x + 64, ey = a.y + 30 + (gi % 3) * 22;
          gi++;
          const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${((a.x + ex) / 2).toFixed(1)} ${(ey + 16).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          paths += `<g class="string out" data-a="${mid}" filter="url(#fuzz)"><path class="sline" d="${d}" stroke="${color(m.type)}"/><path class="sfiber" d="${d}" stroke="${color(m.type)}"/></g>`;
          tagHtml += `<button class="stringtag ${left ? "toleft" : ""}" data-open-marker="${oid}" data-type="${other.type}" style="left:${ex}px;top:${ey}px" title="Linked to a point in ${esc(note(other.noteId)!.title)}">↗ ${esc(note(other.noteId)!.title.slice(0, 28))}</button>`;
        }
      }
    }
    svg.innerHTML = `<defs><filter id="fuzz" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" xChannelSelector="R" yChannelSelector="G"/></filter></defs>` + paths;
    tags.innerHTML = tagHtml;
  }
  $("#stringTags", stage)!.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-open-marker]");
    const other = b ? state.markers.get(b.dataset.openMarker!) : null;
    if (!other) return;
    setPendingOpen(other.id);
    openNote(other.noteId);
  });
  // light up a marker's strings while you hover it
  $("#ewrap", stage)!.addEventListener("pointerover", e => {
    const el = (e.target as Element).closest<HTMLElement>(".pin[data-pin]");
    document.querySelectorAll(".string.lit").forEach(g => g.classList.remove("lit"));
    if (el) document.querySelectorAll(`.string[data-a="${CSS.escape(el.dataset.pin!)}"], .string[data-b="${CSS.escape(el.dataset.pin!)}"]`).forEach(g => g.classList.add("lit"));
  });

  const railEl = $("#rail", stage)!;
  railEl.addEventListener("pointerover", e => {
    const g = (e.target as HTMLElement).closest<HTMLElement>(".rdot.ghost");
    showCandidate(g ? candidates[Number(g.dataset.sug)] : null);
  });
  railEl.addEventListener("pointerleave", () => showCandidate(null));
  // If the rail is rebuilt between press and release, the click lands on the rail itself; remember what was pressed.
  let pressed: { c: Candidate; at: number } | null = null;
  // With a mouse, resting on a suggestion dot shows the passage it means. Touch has no resting, so the first tap shows it
  // and a second tap marks it.
  let byTouch = false, armed = "";
  railEl.addEventListener("pointerdown", e => {
    const g = (e.target as HTMLElement).closest<HTMLElement>(".rdot.ghost");
    pressed = g && candidates[Number(g.dataset.sug)] ? { c: candidates[Number(g.dataset.sug)], at: Date.now() } : null;
    byTouch = e.pointerType === "touch";
  });
  $("#rail", stage)!.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".rdot");
    const lost = !b && pressed && Date.now() - pressed.at < 1500 ? pressed.c : null;
    pressed = null;
    if (!b && !lost) return;
    if (lost || b!.classList.contains("ghost")) {
      const c = lost ?? candidates[Number(b!.dataset.sug)];
      if (byTouch && c && armed !== c.text) { armed = c.text; showCandidate(c); toast("Tap the dot again to mark this passage", 2200); return; }
      armed = "";
      showCandidate(null);
      if (!c || !ed || testing) return;
      // the text may have shifted since it was found; only mark it if it still reads the same
      if (ed.state.doc.textBetween(c.from, Math.min(c.to, ed.state.doc.content.size), " ").trim() !== c.text) { refreshSuggestions(); return; }
      placeFromSelection({ from: c.from, to: c.to });
      refreshSuggestions();
      return;
    }
    if (testing || !b) return;
    const pinEl = document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(b.dataset.id!)}"]`);
    pinEl?.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(() => openBox(b.dataset.id!, pinEl), 280);
  });
  const ro = new ResizeObserver(() => layoutRail());
  ro.observe($("#editor", stage)!);
  cleanup.push(() => ro.disconnect());
  const onScroll = () => { placeBtn.hidden = true; plusBtn.hidden = true; };
  stage.addEventListener("scroll", onScroll);
  cleanup.push(() => stage.removeEventListener("scroll", onScroll));
  const onResize = () => { layoutRail(); updateFloat(); };
  addEventListener("resize", onResize);
  cleanup.push(() => removeEventListener("resize", onResize));
  unsub = onChange(k => { if (k === "markers") { repaintAll(); layoutRail(); } });
  setTimeout(() => { repaintAll(); layoutRail(); }, 50);
  lightUp();
  refreshSuggestions();
  const pend = takePendingOpen();
  const resumeAt = pend ? 0 : readPos()[id] || 0;
  if (resumeAt) setTimeout(() => { stage.scrollTop = resumeAt; onRead(); }, 90);
  if (pend) setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(pend)}"]`);
    el?.scrollIntoView({ block: "center" });
    openBox(pend, el);
  }, 120);
  if (!n.plain.trim() && n.title === "Untitled note") title.select();
}

export const currentEditor = () => ed;
