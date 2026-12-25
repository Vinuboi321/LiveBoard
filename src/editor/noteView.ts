import DOMPurify from "dompurify";
import { openFocus } from "../session";
import { formatBarHTML, wireFormatBar, ClearFormat, ColorHighlight } from "./formatBar";
import { LOST } from "./journey";
import { setDriftHost, type Spot } from "../focusDrift";
import { Editor, generateHTML } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { Diagram, MarkerMark, MarkerOutput, Picture, Pin, repaintAll } from "./extensions";
import { isPicture, NOTE_PICTURE_BUDGET, shrink } from "./picture";
import { aiAvailable, closeBox, contextActions, openBox, openMarker, runIntent, setOpenNote, setPendingOpen, takePendingOpen, TYPE_INFO } from "./markerBox";
import { dropFreeMarker, giveOutputIds, markRange, moveFreeMarker, outputsInDoc, pdfLayer, pinIds, setEditor } from "./ops";
import { courseColor, courseName, deleteNote, keepUnsaved, liveCourses, liveMarkers, markersOf, newCourse, newMarker, note, onChange, onRemote, patchNote, putLocalMeta, putMarker, putMeta, putNote, recordOpened, reconcilePins, state } from "../store";
import type { Marker, Note, Paper } from "../types";
import { gradeMarker } from "../study";
import { inkState, sealSVG, STATE_NAME } from "./markerInk";
import { findCandidates, type Candidate } from "./suggest";
import { $, armButton, debounce, esc, oneMenu, toast, uid } from "../util";
import { stripMarkers } from "../sync";
import { bindNoteMenu } from "./noteMenu";
import { destroyPdf, mountPdf } from "./pdfPages";
import { destroyInk, inkControls, mountInk, pencilSeen } from "./ink";
import { askCourse, shouldAsk } from "./askCourse";
import { firstLine, nextTitle, UNTITLED } from "../noteName";
import { mountPages, PAGE_SIZES } from "./pageLayout";
import { SHEETS } from "../sheets";
import { pickPaper } from "../paperPicker";
import { pdfPlain } from "../store";

let ed: Editor | null = null;
let unsub: (() => void) | null = null;
let cleanup: (() => void)[] = [];
let flushSave: (() => void) | null = null;
/** A new page to start typing in as it opens. `typed` gives back what was typed while it was being drawn. */
let typing: { id: string; typed: () => string } | null = null;
export const typeOnOpen = (id: string, typed: () => string) => { typing = { id, typed }; };
/** Write any edit still waiting in the editor (used before switching accounts and when the page is hidden). */
export function flushNote() { flushSave?.(); inkControls()?.flush(); }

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

/** Everything a note's document can hold (also used to draw a note behind a page, without an editor). */
const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false, trailingNode: false }),
  ColorHighlight, TaskList, TaskItem.configure({ nested: true }), ClearFormat,
  MarkerMark, Pin, MarkerOutput, Diagram, Picture
];

/** The strip at the top of a page expanded from a marker: where it came from, and which paper it's on. */
const PAPERS: [Paper, string][] = [["blank", "Blank"], ["ruled", "Lined"], ["graph", "Graph"], ["dotted", "Dotted"]];
function originBar(n: Note) {
  if (!n.from) return "";
  const src = note(n.from.note), m = state.markers.get(n.from.marker);
  const passage = (m?.text || "").replace(/\s+/g, " ").trim();
  return `<div class="originbar">
    <button class="originback" id="originBack" title="Open the marker this page came from"><i class="pindot" aria-hidden="true">${sealSVG("note")}</i><span>Expanded from ${src && !src.deleted ? `<b>${esc(src.title)}</b>` : "a deleted note"}${passage ? `: “${esc(passage.length > 90 ? passage.slice(0, 90) + "…" : passage)}”` : ""}</span><span class="go">Back to the marker ↗</span></button>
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
  let penLocked = false, readOnly = false;
  let pageMenu: { label: () => string; html: () => string; act: (b: HTMLElement) => boolean } | null = null;
  const applyEditable = () => ed?.setEditable(!testing && !penLocked && !readOnly, false);
  const shown = new Set<string>();
  const patch = (p: Partial<Note>) => { const done = patchNote(id, p); n = state.notes.get(id) || n; baseAt = n.updatedAt; return done; };

  const backlinks = liveMarkers().filter(m => m.type === "link" && m.linkNoteId === id && m.noteId !== id);
  stage.innerHTML = `
    <article class="paper" id="paper" data-paper="${n.paper || ""}"${n.sheet ? ` data-sheet="${esc(n.sheet)}"` : ""}>
      <div class="ptop">
        <div class="pleft">
          <button class="stream" id="backBtn" aria-label="Return to dial">
            <span class="streamtxt" aria-hidden="true"><i style="--i:0">R</i><i style="--i:1">e</i><i style="--i:2">t</i><i style="--i:3">u</i><i style="--i:4">r</i><i style="--i:5">n</i><i style="--i:6">&nbsp;</i><i style="--i:7">t</i><i style="--i:8">o</i><i style="--i:9">&nbsp;</i><i style="--i:10">d</i><i style="--i:11">i</i><i style="--i:12">a</i><i style="--i:13">l</i></span>
          </button>
          <div class="prow2">
            <span class="nmwrap"><button class="orb" id="moreBtn" aria-label="Menu" aria-expanded="false" aria-controls="noteMenu" aria-haspopup="true"><i class="orbring" aria-hidden="true"></i><i class="orbcore" aria-hidden="true"><span class="bars"><u></u><u></u><u></u></span></i><i class="orbdue" aria-hidden="true"></i><span class="orblabel" aria-hidden="true">Menu</span></button>
            <div class="notemenu" id="noteMenu" data-pop role="menu" hidden>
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
            <div class="coursesel" id="courseWrap"><span class="dot" id="cdot" style="background:${courseColor(n.courseId)}"></span>
              <button type="button" class="cbtn" id="courseBtn" aria-haspopup="listbox" aria-expanded="false" aria-controls="courseList" aria-label="Course"><span id="courseName">${esc(courseName(n.courseId))}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
              <ul class="clist" id="courseList" data-pop role="listbox" aria-label="Course" hidden></ul>
              <select id="courseSel" class="csel" aria-hidden="true" tabindex="-1"></select>
              <input id="newCourse" placeholder="Course name" hidden maxlength="32"></div>
          </div>
        </div>
        <span class="spacer"></span>
        <button class="tbtn test" id="testBtn" aria-pressed="false" title="Leave Test me" hidden>Test me</button>
        <div class="big3 marker1" role="group" aria-label="Marker">
          <button class="b3 drop" id="dropBtn" aria-pressed="false" title="Drop a marker anywhere on the page (or select words first)"><i class="b3dot" aria-hidden="true"></i><span>Marker</span></button>
          <button class="b3 mtools ${state.meta.showTools ? "on" : ""}" id="markTools" aria-haspopup="true" aria-expanded="false" aria-controls="markMenu" title="Tools: write and draw, insert, Format bar, Focus"><b aria-hidden="true">Aa</b><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.500l3 3 3-3"/></svg><span class="vh">More tools</span></button>
          <div class="markmenu" id="markMenu" data-pop role="dialog" aria-label="Tools" hidden>
            <p class="mmhint">Select words, then <b>Marker</b>, to explain, draw, calculate or quiz yourself on them. For the whole page:</p>
            <button class="mmi" id="toolsBtn" aria-pressed="${state.meta.showTools}"><b class="mmic serif" aria-hidden="true">Aa</b><span><b>Format bar</b><small>Headings, lists, highlight colours</small></span></button>
            <button class="mmi" id="mmFocus"><b class="mmic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="13" r="7"/><path d="M12 9.500V13l2.500 1.500M10 3h4"/></svg></b><span><b>Focus</b><small>A study timer, then a quiz on what you marked</small></span></button>
            <p class="mmsec" id="mmTools">Write and draw${matchMedia("(pointer: coarse)").matches ? `<small>An Apple Pencil always writes</small>` : ""}</p>
          </div>
        </div>
      </div>
      <input class="ptitle" id="ptitle" value="${esc(n.title === UNTITLED ? "" : n.title)}" aria-label="Title" maxlength="140" placeholder="${UNTITLED}">
      <div class="pulse"><span class="mcount" id="mcount"></span></div>
      <div class="toolbar" id="toolbar" role="toolbar" aria-label="Format" ${state.meta.showTools ? "" : "hidden"}>${formatBarHTML()}<button type="button" class="fbtools" id="fbTools" aria-haspopup="true" aria-expanded="false" aria-controls="markMenu" title="Tools: write and draw, insert, Focus" hidden><span>Tools</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.500l3 3 3-3"/></svg></button></div>
      ${n.from ? `<button class="sheetx" id="sheetClose" aria-label="Close this page and go back to its marker" title="Back to the marker (Esc)">×</button>` : ""}
      ${originBar(n)}
      ${backlinks.length ? `<div class="backlinks">Linked from ${backlinks.map(m => { const src = note(m.noteId); return src ? `<button data-open="${src.id}">${esc(src.title)}</button>` : ""; }).join("")}</div>` : ""}
      ${n.pdf ? `<div class="hint" id="hint">Select words on a page to add a marker, or tap <b>+ Marker</b> to drop one on a picture or diagram.</div>` : ""}
      <div class="editorwrap" id="ewrap"><svg class="strings" id="strings" aria-hidden="true"></svg><div id="editor"></div><div class="stringtags" id="stringTags"></div><div class="rail" id="rail" role="region" aria-label="Markers on this page"></div></div>
      <div class="sughint" id="sugHint" hidden></div>
      ${n.pdf ? "" : `<div class="hint under" id="hint"><i class="homeseal" data-type="explain" data-mastery="1" aria-hidden="true">${sealSVG("explain", "1")}</i><span>Select any words to put a marker on them, or tap <b>+ Marker</b> to drop one anywhere.</span></div>`}
      <button class="tapzone" id="tapzone" aria-label="Add a line at the end">Tap here to keep writing</button>
      <button class="addpage" id="addPage" type="button" hidden><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Add page</button>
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
  placeBtn.innerHTML = `<span class="pindot">${sealSVG("note")}</span>Place marker`;
  const plusBtn = document.createElement("button");
  plusBtn.className = "floatbtn plus";
  plusBtn.hidden = true;
  plusBtn.setAttribute("aria-label", "Place a marker on this empty line");
  plusBtn.title = "Place a marker here to write or generate";
  plusBtn.textContent = "+";
  document.body.append(placeBtn, plusBtn);

  const plainNow = () => { // the note's words, for search, recall and AI
    const written = ed!.getText({ blockSeparator: "\n" }), pdf = (state.notes.get(id) || n).pdf;
    return (pdf ? pdfPlain(pdf) + "\n\n" + written : written).slice(0, 200000);
  };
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
    patch({ doc, html: null, plain: plainNow(), ...newName });
    newName = null;
    syncPassages();
    recordRevisions();
  }, 600, 2500); // and at least every 2.5 seconds while typing without a pause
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
    if (t && document.activeElement !== t) t.value = r.title === UNTITLED ? "" : r.title;
    line = lineNow();
  }));
  const onHide = () => { if (document.visibilityState === "hidden") save.flush(); };
  const onPageHide = () => {
    if (dirty && ed) keepUnsaved(id, baseAt, ed.getJSON(), plainNow()); // the save below is cut off when the page really closes
    save.flush();
  };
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
      putMarker({ ...m, text: now, recallA: m.recallA === m.text ? now : m.recallA, passageEditedAt: Date.now() });
    }
  }
  cleanup.push(() => save.flush());

  /* An untitled note is called after its first line (noteName.ts), shown as the title while it's being written. */
  const lineNow = () => {
    let first = "";
    ed?.state.doc.descendants(b => { if (!first && b.isTextblock) first = firstLine({ content: [b.toJSON()] }); return !first && !b.isTextblock; });
    return first;
  };
  let line = "", newName: Pick<Note, "title" | "autoTitle"> | null = null; // saved together with the words it came from
  const nameIt = () => {
    const was = line;
    line = lineNow();
    const next = nextTitle({ ...n, ...newName }, was, line);
    if (!next) return;
    newName = next;
    const t = $("#ptitle", stage) as HTMLInputElement | null;
    if (t && document.activeElement !== t) t.value = next.title === UNTITLED ? "" : next.title;
  };
  let lastPins = ""; // which markers are in the text, to notice one placed or removed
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
    onUpdate: () => {
      nameIt();
      save();
      const pins = [...pinIds()].join();
      if (pins !== lastPins) { lastPins = pins; setTimeout(() => save.flush(), 0); } // a marker placed or removed is saved at once
      reconcilePins(id, pinIds()); layoutRail(); updateFloat(); refreshSuggestions(); },
    onSelectionUpdate: () => updateFloat(),
    onBlur: () => setTimeout(updateFloat, 120),
    onFocus: () => updateFloat()
  });
  setEditor(ed);
  line = lineNow();
  lastPins = [...pinIds()].join();
  if (n.pdf) mountPdf($("#ewrap", stage)!, n, { openBox: (mid, el) => openBox(mid, el), isTesting: () => testing });
  /* handwriting: the Pencil always writes; a loop drawn with the "mark handwriting" tool puts a marker on what it caught */
  mountInk($("#paper", stage)!, $("#ewrap", stage)!, id, {
    toolsHost: stage.querySelector<HTMLElement>("#markMenu")!,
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
    typeAtEnd: () => { if (!ed) return; ed.commands.setTextSelection(Math.max(1, ed.state.doc.content.size - 1)); ed.view.focus(); },
    /* Insert → into the typed text, where the cursor was (or at the end) */
    insertBlock: k => {
      if (!ed || testing) return;
      if (k === "marker") { $("#dropBtn", stage)?.click(); return; }
      inkControls()?.unlock();
      if (!ed.isFocused && ed.state.selection.from <= 1 && ed.state.doc.textContent) ed.commands.focus("end"); else ed.commands.focus();
      const c = ed.chain().focus();
      if (k === "check") c.toggleTaskList().run();
      else if (k === "quote") c.toggleBlockquote().run();
      else if (k === "code") c.toggleCodeBlock().run();
      else if (k === "hr") c.setHorizontalRule().run();
    },
    addPage: () => void addPage(),
    canAddPage: () => note(id)?.layout?.mode === "manual",
    page: { label: () => pageMenu?.label() || "Page", html: () => pageMenu?.html() || "", act: b => pageMenu?.act(b) ?? false },
    setReadOnly: on => { readOnly = on; applyEditable(); },
    undoText: () => void ed?.commands.undo(),
    spareLine: () => {
      const last = ed?.state.doc.lastChild;
      if (ed && !readOnly && !testing && last && (last.type.name !== "paragraph" || last.content.size)) ed.view.dispatch(ed.state.tr.insert(ed.state.doc.content.size, ed.schema.nodes.paragraph.create()).setMeta("addToHistory", false));
    }
  });

  /* ----- pages: one long page, or pages of a set size (split as you write, or added with Add page). Paper, layout,
     size and Go to page live in the Page menu on the top toolbar. ----- */
  const pages = mountPages(paper0, $("#ewrap", stage)!, id);
  cleanup.push(() => pages.destroy());
  const addPageBtn = $("#addPage", stage)!;
  /** The page in the middle of the screen (0 for one long page). */
  function currentPage() {
    let best = 0;
    stage.querySelectorAll<HTMLElement>(".pg").forEach((p, i) => { if (p.getBoundingClientRect().top <= innerHeight / 2) best = i; });
    return best;
  }
  const goTo = (i: number) => stage.querySelectorAll<HTMLElement>(".pg")[i]?.scrollIntoView({ behavior: "smooth", block: "start" });
  pageMenu = {
    label: () => { const L = note(id)?.layout; return L ? `Pages · ${PAGE_SIZES[L.size][0]}` : "Page"; },
    html() {
      const L = note(id)?.layout, manual = L?.mode === "manual", cnt = pages.count(), cur = currentPage();
      const shown = manual ? pages.papers()[cur] : note(id)?.paper || "blank";
      const modes: [string, string, string][] = [["", "One long page", "Scrolls on as far as you write"], ["auto", "Split into pages", "A new page starts when you fill one"], ["manual", "Add pages myself", "Each new page asks for its paper"]];
      return `<h5>Paper${manual && cnt > 1 ? ` · page ${cur + 1}` : ""}</h5><div class="pgpapers">${PAPERS.map(([k, l]) => `<button type="button" class="pgpaper" data-p="${k}" aria-pressed="${shown === k}"><span class="sw ${k}" aria-hidden="true"></span>${l}</button>`).join("")}</div>
        <h5>Sheet colour</h5><div class="pgsheets" role="group" aria-label="Sheet colour">${SHEETS.map(s => `<button type="button" class="pgsheet${s.id ? "" : " auto"}" data-sheet="${s.id}" aria-pressed="${(note(id)?.sheet || "") === s.id}" title="${s.name}" aria-label="${s.name} sheet" style="--sb:${s.bg}"><i aria-hidden="true"></i></button>`).join("")}</div>
        <h5>Pages</h5><div class="popcol">${modes.map(([k, l, d]) => `<button type="button" class="popbtn lmode" data-lm="${k}" aria-pressed="${(L?.mode || "") === k}"><b>${l}</b><small>${d}</small></button>`).join("")}</div>
        <h5>Page size</h5><span class="segc">${(Object.keys(PAGE_SIZES) as (keyof typeof PAGE_SIZES)[]).map(k => `<button type="button" data-ls="${k}" aria-pressed="${(L?.size || "letter") === k}" ${L ? "" : "disabled"}>${PAGE_SIZES[k][0]}</button>`).join("")}</span>
        ${L && cnt > 1 ? `<h5>Go to page</h5><div class="pgjump">${Array.from({ length: cnt }, (_, i) => `<button type="button" class="szb" data-goto="${i}" aria-pressed="${i === cur}" aria-label="Go to page ${i + 1}">${i + 1}</button>`).join("")}</div>` : ""}
        ${manual ? `<div class="popcol"><button type="button" class="popbtn poptool" data-addpage><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Add page</span></button></div>` : ""}`;
    },
    act(b) {
      const d = b.dataset, L = note(id)?.layout, size = L?.size || "letter";
      if (d.p) { void setPaper(d.p as Paper); return false; }
      if (d.sheet !== undefined) { void setSheet(d.sheet); return false; }
      if (d.lm !== undefined) {
        if (!d.lm) void setLayout(null);
        else if (d.lm === "auto") void setLayout({ mode: "auto", size });
        else { const have = pages.count(), last = pages.lastPaper(), papers = [...(L?.papers || [])]; while (papers.length < have - 1) papers.push(last); void setLayout({ mode: "manual", size, ...(papers.length ? { papers } : {}) }); }
        return false;
      }
      if (d.ls && L) { void setLayout({ ...L, size: d.ls as keyof typeof PAGE_SIZES }); return false; }
      if (d.goto) { goTo(+d.goto); return true; }
      if (b.hasAttribute("data-addpage")) { void addPage(); return true; }
      return false;
    }
  };
  function syncLayout() { addPageBtn.hidden = note(id)?.layout?.mode !== "manual"; inkControls()?.refresh(); }
  async function setLayout(next: Note["layout"]) { await patch({ layout: next }); pages.render(); syncLayout(); }
  /** The paper of the page in view (pages added by hand each have their own), or of the whole note. */
  async function setPaper(p: Paper) {
    const L = note(id)?.layout, cur = currentPage();
    if (L?.mode === "manual" && cur > 0) { const papers = pages.papers().slice(1); papers[cur - 1] = p; await setLayout({ ...L, papers }); return; }
    paper0.dataset.paper = p;
    void putLocalMeta({ lastPaper: p });
    await patch({ paper: p });
    pages.render(); syncLayout();
  }
  /** The note's theme: the colour of its sheet. Unset follows the app. */
  async function setSheet(s: string) {
    if (s) paper0.dataset.sheet = s; else delete paper0.dataset.sheet;
    await patch({ sheet: s || null });
    inkControls()?.repaint(); syncLayout();
  }
  /** Add page: pick the new page's paper (the last page's first), then go to it. */
  async function addPage() {
    const L = note(id)?.layout;
    if (L?.mode !== "manual") return;
    const p = await pickPaper({ title: "New page", sub: "Pick this page's paper. The last page's paper is first.", first: pages.lastPaper() });
    if (!p || !note(id)) return;
    const papers = pages.papers().slice(1); // pages the writing already fills keep the paper they show
    papers.push(p);
    await setLayout({ ...L, papers });
    requestAnimationFrame(() => goTo(pages.count() - 1));
  }
  addPageBtn.onclick = () => void addPage();
  syncLayout();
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
  /** The courses as they are now, with this note's chosen. "No course" is there only while the note has none. */
  const fillCourses = () => {
    const cs = liveCourses(), has = cs.some(c => c.id === n.courseId);
    sel.innerHTML = `${has ? "" : `<option value="" selected>No course</option>`}${cs.map(c => `<option value="${c.id}" ${c.id === n.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="__new">+ New course…</option>`;
  };
  fillCourses();
  const fileIn = (courseId: string) => {
    void patch({ courseId });
    $("#cdot", stage)!.style.background = courseColor(courseId);
    paper0.style.setProperty("--cc", courseColor(courseId));
    fillCourses(); showCourseName();
  };
  // the first real note asks which course it's for, once, without getting in the way of the writing
  const ask = shouldAsk(n) ? askCourse($("#toolbar", stage)!, fileIn, () => { if (!penLocked) ed?.view.focus(); }) : null;
  if (ask) cleanup.push(() => {
    const now = note(id); // written on and left without an answer: that's an answer too
    if (ask.open() && now && (now.plain.trim() || now.ink?.length || markersOf(id).length)) ask.done(); else ask.close();
  });
  sel.onchange = () => {
    if (sel.value === "__new") { nc.hidden = false; cbtn.hidden = true; nc.focus(); return; }
    fileIn(sel.value);
    if (ask?.open()) ask.done();
  };
  /* The course list: drawn by the page (a native list can't be themed), exactly as wide as the pill it opens from, on
     the same day or night gradient glass as the rest of the note. The <select> underneath still holds the value. */
  const cbtn = $("#courseBtn", stage) as HTMLButtonElement, clist = $("#courseList", stage) as HTMLUListElement, cwrap = $("#courseWrap", stage)!;
  const showCourseName = () => { $("#courseName", stage)!.textContent = sel.value === "__new" ? "New course" : sel.options[sel.selectedIndex]?.text || "Course"; };
  const courseOpts = () => [...clist.querySelectorAll<HTMLLIElement>("[role=option]")];
  const outside = (e: Event) => { if (!cwrap.contains(e.target as Node)) closeCourses(); };
  const closeCourses = (focus = false) => { clist.hidden = true; cbtn.setAttribute("aria-expanded", "false"); cwrap.classList.remove("open"); removeEventListener("pointerdown", outside, true); if (focus) cbtn.focus(); };
  const shutCourses = () => closeCourses();
  const pickCourse = (v: string) => { closeCourses(true); if (v !== sel.value || v === "__new") { sel.value = v; sel.dispatchEvent(new Event("change")); } };
  const courseItem = (o: HTMLOptionElement) => o.value === "__new"
    ? `<li role="option" tabindex="-1" class="cnew" data-v="__new" aria-selected="false"><span>${esc(o.text)}</span></li>`
    : `<li role="option" tabindex="-1" data-v="${esc(o.value)}" aria-selected="${o.value === sel.value}"><i style="background:${courseColor(o.value)}"></i><span>${esc(o.text)}</span></li>`;
  cbtn.onclick = () => {
    if (!clist.hidden) { closeCourses(); return; }
    oneMenu(shutCourses);
    fillCourses();
    clist.innerHTML = [...sel.options].map(courseItem).join("");
    clist.hidden = false; cbtn.setAttribute("aria-expanded", "true"); cwrap.classList.add("open");
    const cur = courseOpts().find(o => o.getAttribute("aria-selected") === "true") || courseOpts()[0];
    cur?.focus(); cur?.scrollIntoView({ block: "nearest" });
    addEventListener("pointerdown", outside, true);
  };
  clist.onclick = e => { const li = (e.target as HTMLElement).closest<HTMLLIElement>("[data-v]"); if (li) pickCourse(li.dataset.v!); };
  clist.onkeydown = e => {
    const all = courseOpts(), i = all.indexOf(document.activeElement as HTMLLIElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); all[e.key === "Home" ? 0 : all.length - 1]?.focus(); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (i >= 0) pickCourse(all[i].dataset.v!); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeCourses(true); }
  };
  cbtn.onkeydown = e => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && clist.hidden) { e.preventDefault(); cbtn.click(); } };
  nc.onkeydown = async e => {
    if (e.key === "Escape") { nc.hidden = true; cbtn.hidden = false; sel.value = n.courseId; showCourseName(); cbtn.focus(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const v = nc.value.trim();
    if (!v) return;
    const c = liveCourses().find(x => x.name.toLowerCase() === v.toLowerCase()) || (await newCourse(v));
    nc.hidden = true; cbtn.hidden = false;
    nc.value = "";
    fileIn(c.id);
    if (ask?.open()) ask.done();
  };
  nc.onblur = () => { if (!nc.value.trim()) { nc.hidden = true; cbtn.hidden = false; sel.value = n.courseId; showCourseName(); } };
  const title = $("#ptitle", stage) as HTMLInputElement;
  title.oninput = () => { newName = null; patch({ title: title.value.trim() || UNTITLED, autoTitle: null }); }; // theirs from the first letter
  title.onchange = () => { if (title.value.trim()) return; line = ""; nameIt(); if (newName) { title.value = newName.title; save(); } }; // cleared: back to its first line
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
    addEventListener("keydown", onEsc);
    cleanup.push(() => { stage.removeEventListener("click", onStageClick); removeEventListener("keydown", onEsc); });
  }


  const toolsBtn = $("#toolsBtn", stage)!, toolbar = $("#toolbar", stage)!;
  // the Marker control's menu: the page-wide tools (Format bar, Focus, and the notebook tools for writing and drawing) live with the marker
  const markTools = $("#markTools", stage)!, markMenu = $("#markMenu", stage)!;
  const fbTools = $("#fbTools", stage)!;
  /* Opened from the Marker control, the menu hangs under it. Scrolled down a long note, where the Marker control is out
     of sight, the sticky Format bar shows a Tools button that opens the same menu under itself. */
  const showMarkMenu = (on: boolean, from: HTMLElement = markTools) => {
    markMenu.hidden = !on; markTools.setAttribute("aria-expanded", String(on && from === markTools)); fbTools.setAttribute("aria-expanded", String(on && from === fbTools));
    markMenu.classList.toggle("fixed", on && from === fbTools);
    markMenu.style.top = markMenu.style.right = "";
    if (!on) return;
    oneMenu(shutMarkMenu);
    if (from === fbTools) { const r = fbTools.getBoundingClientRect(); markMenu.style.top = `${Math.round(r.bottom + 8)}px`; markMenu.style.right = `${Math.round(innerWidth - r.right)}px`; }
    // keep it on screen: on a phone the Marker control can sit at the left, where a right-aligned menu would hang off
    markMenu.style.translate = "";
    const r = markMenu.getBoundingClientRect(), edge = 8;
    if (r.left < edge) markMenu.style.translate = `${Math.round(edge - r.left)}px 0`;
    else if (r.right > innerWidth - edge) markMenu.style.translate = `${Math.round(innerWidth - edge - r.right)}px 0`;
    markMenu.querySelector<HTMLElement>(".mmi")?.focus({ preventScroll: true });
  };
  const shutMarkMenu = () => showMarkMenu(false);
  markTools.onclick = e => { e.stopPropagation(); showMarkMenu(markMenu.hidden); };
  fbTools.onclick = e => { e.stopPropagation(); showMarkMenu(markMenu.hidden, fbTools); };
  const seeMarker = new IntersectionObserver(([en]) => { fbTools.hidden = en.isIntersecting; if (en.isIntersecting && markMenu.classList.contains("fixed")) showMarkMenu(false); }, { root: stage });
  seeMarker.observe(markTools);
  cleanup.push(() => seeMarker.disconnect());
  markMenu.addEventListener("click", e => {
    const t = e.target as Element;
    if (t.closest(".mmi")) { showMarkMenu(false); return; }
    // the notebook tools: picking a tool or inserting something closes the menu so you can use it; a pop-up of
    // options (colors, Insert, Page, More) stays open until you pick from it
    const strip = t.closest(".notetools");
    if (!strip) return;
    const pop = strip.querySelector<HTMLElement>(".ntpop"), wasOpen = !!pop && !pop.hidden, tool = t.closest("[data-t], [data-ins]");
    setTimeout(() => { if (!markMenu.hidden && (tool || wasOpen) && pop?.hidden) showMarkMenu(false); });
  });
  markMenu.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); showMarkMenu(false); markTools.focus(); } });
  const offMenu = (e: PointerEvent) => {
    if (!markMenu.isConnected) { document.removeEventListener("pointerdown", offMenu); return; } // this note was closed
    if (!markMenu.hidden && !(e.target as Element).closest?.(".marker1, #fbTools")) showMarkMenu(false);
  };
  document.addEventListener("pointerdown", offMenu);
  $("#mmFocus", stage)!.onclick = () => openFocus();
  toolsBtn.onclick = () => {
    const on = toolbar.hidden;
    toolbar.hidden = !on;
    toolsBtn.classList.toggle("on", on); markTools.classList.toggle("on", on);
    toolsBtn.setAttribute("aria-pressed", String(on));
    putMeta({ showTools: on });
    refreshTools();
  };
  const refreshTools = wireFormatBar(toolbar, () => ed, () => void pickPictures());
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
    placeBtn.hidden = true;
    moreBar.hidden = true;
    openBox(m.id);
    return m;
  }
  placeBtn.onclick = () => { placeFromSelection(); };
  /** Lost me here: mark a passage (from..to, its dot at `pinAt`) as confusing, reusing a marker already on it.
      Used by the menu tile and by Focus when attention drifts (`focus`: tagged, no focus or scroll moves).
      Returns the marker, what it was before (if it existed), or null if it was already captured. */
  async function lostHere(from: number, to: number, pinAt: number, focus: boolean): Promise<{ m: Marker; old: Marker | null } | null> {
    if (!ed) return null;
    let existing: string | null = null;
    ed.state.doc.nodesBetween(from, Math.max(to, Math.min(from + 1, ed.state.doc.content.size)), nd => {
      const marked = nd.marks.find(x => x.type.name === "marker");
      if (marked) existing = marked.attrs.id;
      if (nd.type.name === "pin") existing = nd.attrs.id;
    });
    const old = existing ? state.markers.get(existing) || null : null;
    const $from = ed.state.doc.resolve(from);
    const text = ed.state.doc.textBetween(from, to, " ").trim() || $from.parent.textContent.slice(0, 2000);
    const m = old || newMarker(id, text, "question");
    if (m.thread.at(-1)?.text === LOST) return null;
    const next = {...m, understanding: "unresolved" as const, mastery: 0 as const, due: Date.now(), recallOff: false,
      // with words to go on, Recall asks about them (src/questions.ts); a bare point can only ask about itself
      recallQ: m.recallQ || (text ? null : "What was unclear here, and how would you explain it now?"),
      thread: [...m.thread, {role: "user" as const, text: LOST, at: Date.now(), ...(focus ? { from: "focus" as const } : {})}]};
    await putMarker(next);
    if (!old) {
      if (focus) ed.view.dispatch(ed.state.tr.insert(pinAt, ed.schema.nodes.pin.create({ id: m.id })));
      else ed.chain().focus().insertContentAt(pinAt, {type:"pin", attrs:{id:m.id}}).run();
    }
    repaintAll();
    return { m: next, old };
  }
  const lostBtn = $("#captureLost", stage) as HTMLButtonElement;
  lostBtn.onmousedown = e => e.preventDefault();
  lostBtn.onclick = async () => {
    if (!ed || lostBtn.disabled) return;
    if (!ed.isEditable) { toast("Leave Test me to capture a new point."); return; }
    lostBtn.disabled = true;
    try {
      const { from, to } = ed.state.selection;
      if (!await lostHere(from, to, to, false)) { toast("Already captured. Tap its marker to work through it."); return; }
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) lostBtn.animate([
        {boxShadow:'0 0 0 0 rgba(255,113,140,.6)', transform:'scale(.94)'},
        {boxShadow:'0 0 0 18px rgba(255,113,140,0)', transform:'scale(1)'}
      ], {duration:650,easing:'cubic-bezier(.16,1,.3,1)'});
      toast("Captured here. Keep listening — revisit this marker's Journey later.");
    } catch { toast("Couldn't capture this point. Please try again."); }
    finally { lostBtn.disabled = false; }
  };

  /* Focus drift (src/focusDrift.ts): where the reader is, and Lost me here on that passage. */
  const textBlocks = () => {
    const out: { pos: number; node: import("@tiptap/pm/model").Node }[] = [];
    ed?.state.doc.descendants((node, pos) => { if (node.isTextblock) { if (node.textContent.trim()) out.push({ pos, node }); return false; } return true; });
    return out;
  };
  const toSpot = (b: { pos: number; node: import("@tiptap/pm/model").Node }, i: number, all: number): Spot =>
    ({ noteId: id, from: b.pos + 1, to: b.pos + b.node.nodeSize - 1, text: b.node.textContent.slice(0, 2000), frac: all > 1 ? i / (all - 1) : 0 });
  setDriftHost({
    noteId: id,
    /** The text block under a reading line a third of the way down the note, or the last one above it. */
    spot: () => {
      if (!ed || testing || n.pdf) return null;
      const blocks = textBlocks(); if (!blocks.length) return null;
      const box = stage.getBoundingClientRect(), line = box.top + Math.min(box.height, innerHeight - box.top) / 3;
      let pick = 0;
      blocks.forEach((b, i) => { const el = ed!.view.nodeDOM(b.pos); if (el instanceof HTMLElement && el.getBoundingClientRect().top <= line) pick = i; });
      return toSpot(blocks[pick], pick, blocks.length);
    },
    mark: async spot => {
      if (!ed || testing) return null;
      // the passage may have moved since; find it again by its words
      const blocks = textBlocks(), same = (b: { node: import("@tiptap/pm/model").Node }) => b.node.textContent.slice(0, 2000) === spot.text;
      let i = blocks.findIndex(b => b.pos + 1 === spot.from && same(b));
      if (i < 0) i = blocks.findIndex(same);
      if (i < 0) return null;
      const s = toSpot(blocks[i], i, blocks.length);
      const made = await lostHere(s.from, s.to, s.to, true);
      if (!made) return null;
      const { m, old } = made;
      return { id: m.id, undo: async () => {
        if (old) { await putMarker(old); repaintAll(); return; }
        const cur = state.markers.get(m.id);
        if (cur) await putMarker({ ...cur, deleted: true });
        if (ed) { let at: number | null = null; ed.state.doc.descendants((nd, pos) => { if (nd.type.name === "pin" && nd.attrs.id === m.id) at = pos; return at === null; }); if (at !== null) ed.view.dispatch(ed.state.tr.delete(at, at + 1)); }
        repaintAll();
      } };
    },
    reveal: mid => {
      const el = document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(mid)}"]`);
      el?.scrollIntoView({ block: "center" });
      if (el) openBox(mid, el);
    }
  });
  cleanup.push(() => setDriftHost(null));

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
    if (e.type === "pointercancel") { layoutStrings(); return; } // a hand, or the system took over: it stays where it was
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

  /* ----- suggested markers (their line is under the page, so it never pushes the words down as it comes and goes): dashed dots in the margin where a passage looks worth marking ----- */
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
  const rank = (m: Marker) => (m.closedAt ? 3 : m.mastery);
  function layoutRail() {
    const rail = $("#rail");
    if (!rail || !ed) return;
    const wrapTop = rail.getBoundingClientRect().top;
    const pins = [...document.querySelectorAll<HTMLElement>("#editor .pin")];
    // one badge for each line of the page: the least known of its markers, and how many there are
    const lines: { y: number; ms: Marker[] }[] = [];
    for (const p of pins) {
      const m = state.markers.get(p.dataset.pin || "");
      if (!m) continue;
      const y = p.getBoundingClientRect().top - wrapTop, on = lines.find(l => Math.abs(l.y - y) < 14);
      if (on) on.ms.push(m); else lines.push({ y, ms: [m] });
    }
    const dots = lines.sort((a, b) => a.y - b.y).map(({ y, ms }) => {
      const m = ms.reduce((a, b) => (rank(b) < rank(a) ? b : a)), k = ms.length, what = TYPE_INFO[m.type].label;
      const words = m.text ? ": " + esc(m.text.slice(0, 60)) : "";
      return `<button class="rdot${m.closedAt ? " closed" : ""}" data-id="${m.id}" data-ids="${ms.map(x => x.id).join(" ")}" data-type="${m.type}" data-mastery="${m.mastery}" style="top:${y}px" title="${esc(what)}${words}${k > 1 ? ` · ${k} markers on this line` : ""}" aria-label="Open ${esc(what)} marker, ${STATE_NAME[inkState(m)]}${k > 1 ? `. ${k} markers on this line; press again for the next` : ""}">${sealSVG(m.type, inkState(m))}${k > 1 ? `<b class="rn" aria-hidden="true">${k}</b>` : ""}</button>`;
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
  type Room = { l: number; t: number; r: number; b: number; bare?: boolean };
  /** Where a link's tag can lie without covering a word: beside its marker, then after its paragraph's last line, in
      full or as just the arrow; then after one of the next paragraphs; and at last the page's margin. */
  function roomFor(pin: HTMLElement, a: { x: number; y: number }, title: string, wr: DOMRect, put: Room[]): Room {
    const H = 24, full = Math.min(220, 24 + 6.9 * (Math.min(28, title.length) + 2)), W = wr.width - 22; // the rail keeps the right edge
    const blocks: Element[] = [], words: Room[] = [], ends: { x: number; y: number }[] = [];
    let top: Element | null = pin.closest("#editor .ProseMirror > *");
    if (top?.previousElementSibling) blocks.push(top.previousElementSibling);
    for (let i = 0; top && i < 4; i++, top = top.nextElementSibling) blocks.push(top);
    for (const b of blocks) {
      const range = document.createRange(); range.selectNodeContents(b);
      let last: Room | null = null;
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 8) continue;
        const s = { l: r.left - wr.left - 4, t: r.top - wr.top, r: r.right - wr.left + 4, b: r.bottom - wr.top };
        words.push(s);
        if (!last || s.b > last.b + 4 || (Math.abs(s.b - last.b) <= 4 && s.r > last.r)) last = s;
      }
      if (last && (b.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_PRECEDING || b.contains(pin))) ends.push({ x: last.r + 8, y: (last.t + last.b) / 2 });
    }
    const free = (s: Room) => s.l >= 0 && s.r <= W && ![...words, ...put].some(o => o.l < s.r && o.r > s.l && o.t < s.b - 2 && o.b > s.t + 2);
    const at = (x: number, y: number, w: number, bare = false): Room => ({ l: x, t: y - H / 2, r: x + w, b: y + H / 2, bare });
    const tries = (from: typeof ends, by: boolean) => [false, true].flatMap(bare => { const w = bare ? 32 : full; return [...(by ? [at(a.x + 26, a.y + 2, w, bare), at(a.x - 26 - w, a.y + 2, w, bare)] : []), ...from.map(e => at(e.x, e.y, w, bare))]; });
    for (const s of [...tries(ends.slice(0, 1), true), ...tries(ends.slice(1), false)]) if (free(s)) return s;
    let y = a.y + 26;
    while (put.some(o => o.bare && Math.abs((o.t + o.b) / 2 - y) < 28)) y += 28;
    return at(wr.width - 34, y, 32, true);
  }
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
    const seen = new Set<string>(), put: Room[] = [...dots.values()].map(el => { const r = el.getBoundingClientRect(); return { l: r.left - wr.left - 3, t: r.top - wr.top - 3, r: r.right - wr.left + 3, b: r.bottom - wr.top + 3 }; });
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
          const title = note(other.noteId)!.title, at = roomFor(el, a, title, wr, put);
          put.push(at);
          const ex = at.l > a.x ? at.l : at.r < a.x ? at.r : (at.l + at.r) / 2, ey = (at.t + at.b) / 2;
          gi++;
          const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${((a.x + ex) / 2).toFixed(1)} ${(ey + 16).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          paths += `<g class="string out" data-a="${mid}" filter="url(#fuzz)"><path class="sline" d="${d}" stroke="${color(m.type)}"/><path class="sfiber" d="${d}" stroke="${color(m.type)}"/></g>`;
          tagHtml += `<button class="stringtag${at.bare ? " bare" : ""}" data-open-marker="${oid}" data-type="${other.type}" style="left:${at.l.toFixed(1)}px;top:${ey.toFixed(1)}px;width:${(at.r - at.l).toFixed(1)}px" aria-label="Linked to a point in ${esc(title)}" title="Linked to a point in ${esc(title)}"><span>↗${at.bare ? "" : ` ${esc(title.slice(0, 28))}`}</span></button>`;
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
    // several markers on the line: pressing again goes on to the next of them
    const ids = (b.dataset.ids || b.dataset.id!).split(" "), at = ids.indexOf(openMarker() || ""), mid = at < 0 ? b.dataset.id! : ids[(at + 1) % ids.length];
    const pinEl = document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(mid)}"]`);
    pinEl?.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(() => openBox(mid, pinEl), 280);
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
  refreshSuggestions();
  const pend = takePendingOpen();
  const resumeAt = pend ? 0 : readPos()[id] || 0;
  if (resumeAt) setTimeout(() => { stage.scrollTop = resumeAt; onRead(); }, 90);
  if (pend) setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`#editor .pin[data-pin="${CSS.escape(pend)}"]`);
    el?.scrollIntoView({ block: "center" });
    openBox(pend, el);
  }, 120);
  if (typing) {
    const { id: forId, typed } = typing;
    typing = null;
    // where an Apple Pencil writes, the page stays ready for ink: with the cursor in it, iPadOS would turn strokes into typing
    if (forId === id && !pencilSeen()) {
      inkControls()?.unlock();
      ed.view.focus();
      const early = typed();
      if (early) ed.commands.insertContent({ type: "text", text: early });
    } else typed();
  }
}

export const currentEditor = () => ed;
