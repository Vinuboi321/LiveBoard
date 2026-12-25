import { SHEET_IDS } from "./sheets";
import DOMPurify from "dompurify";
import { PIC_SRC } from "./editor/picture";
import { course, note, state } from "./store";
import { cleanFolder } from "./home/folderLook";
import type { Course, Marker, Note, NotePdf, PageLayout, PageSize, Paper, PdfCard, Stroke, ThreadMsg } from "./types";

/*
  Backup files are untrusted input: they may be old, hand-edited, truncated or crafted.
  validateBackup checks everything before anything is written; restoreBackup (store.ts) then writes it all in one transaction.
*/
export const MAX_BACKUP_BYTES = 40 * 1024 * 1024;
const LIMITS = { notes: 5000, markers: 50000, courses: 300, thread: 500, nodes: 300000, depth: 80 };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NODES = new Set(["doc", "paragraph", "text", "heading", "bulletList", "orderedList", "listItem", "blockquote", "codeBlock", "horizontalRule", "hardBreak", "taskList", "taskItem", "pin", "markerOutput", "diagram", "picture"]);
const MARKS = new Set(["bold", "italic", "underline", "strike", "code", "highlight", "marker", "link"]);
const TYPES = new Set(["note", "question", "explain", "math", "visual", "link", "reminder"]);

class BackupError extends Error {}
const fail = (msg: string): never => { throw new BackupError(msg); };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number, what: string, optional = false) => {
  if (v === undefined || v === null) return optional ? null : fail(`${what} is missing.`);
  if (typeof v !== "string") fail(`${what} must be text.`);
  return (v as string).slice(0, max);
};
const num = (v: unknown, what: string, dflt?: number) => {
  if ((v === undefined || v === null) && dflt !== undefined) return dflt;
  if (typeof v !== "number" || !Number.isFinite(v)) fail(`${what} must be a number.`);
  return v as number;
};
const id = (v: unknown, what: string) => (typeof v === "string" && ID.test(v) ? v : fail(`${what} has an invalid id.`));

/** Check a ProseMirror document: known node and mark types only, plain attributes, bounded size and depth. */
function checkDoc(doc: unknown, where: string) {
  if (doc === null || doc === undefined) return null;
  let count = 0;
  const walk = (n: unknown, depth: number): void => {
    if (!isObj(n)) fail(`${where}: the note content is damaged.`);
    const node = n as Record<string, unknown>;
    if (++count > LIMITS.nodes) fail(`${where} is too large to restore.`);
    if (depth > LIMITS.depth) fail(`${where} is nested too deeply.`);
    if (typeof node.type !== "string" || !NODES.has(node.type)) fail(`${where} contains content LiveBoard doesn't recognise (${String(node.type).slice(0, 30)}).`);
    if (node.type === "text" && typeof node.text !== "string") fail(`${where}: text is damaged.`);
    if (node.attrs !== undefined) {
      if (!isObj(node.attrs)) fail(`${where}: formatting is damaged.`);
      for (const v of Object.values(node.attrs as object)) if (v !== null && !["string", "number", "boolean"].includes(typeof v)) fail(`${where}: formatting is damaged.`);
    }
    if (node.type === "picture") { // a picture must be inline data, never an address to fetch
      const src = (node.attrs as Record<string, unknown> | undefined)?.src;
      if (src !== undefined && src !== "" && !(typeof src === "string" && PIC_SRC.test(src))) fail(`${where} contains a picture LiveBoard can't restore.`);
    }
    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks)) fail(`${where}: formatting is damaged.`);
      for (const m of node.marks as unknown[]) if (!isObj(m) || !MARKS.has(String(m.type))) fail(`${where} contains formatting LiveBoard doesn't recognise.`);
    }
    if (node.content !== undefined) {
      if (!Array.isArray(node.content)) fail(`${where}: the note content is damaged.`);
      for (const c of node.content as unknown[]) walk(c, depth + 1);
    }
  };
  walk(doc, 0);
  if ((doc as { type?: string }).type !== "doc") fail(`${where}: the note content is damaged.`);
  return doc;
}

export interface ValidBackup {
  courses: Course[]; notes: Note[]; markers: Marker[];
  meta?: { studyDays: string[]; restoredDays?: string[]; points: number };
  summary: { notes: number; markers: number; courses: number; replaces: number; exportedAt: string | null };
}

export function validateBackup(text: string): ValidBackup {
  if (text.length > MAX_BACKUP_BYTES) fail("That backup is too large to restore here.");
  let data: unknown;
  try { data = JSON.parse(text); } catch { fail("That file isn't a LiveBoard backup (it isn't valid JSON)."); }
  if (!isObj(data) || data.app !== "liveboard") fail("That file isn't a LiveBoard backup.");
  const b = data as Record<string, unknown>;
  if (![1, 2].includes(b.version as number)) fail("This backup is from a newer version of LiveBoard. Update the app and try again.");
  for (const k of ["notes", "markers", "courses"] as const) if (b[k] !== undefined && !Array.isArray(b[k])) fail(`The backup's ${k} list is damaged.`);
  const rawC = (b.courses as unknown[]) || [], rawN = (b.notes as unknown[]) || [], rawM = (b.markers as unknown[]) || [];
  if (rawN.length > LIMITS.notes || rawM.length > LIMITS.markers || rawC.length > LIMITS.courses) fail("That backup has more notes than LiveBoard can restore at once.");

  const seen = new Set<string>();
  const unique = (v: string, what: string) => { if (seen.has(v)) fail(`${what} appears twice in the backup.`); seen.add(v); return v; };

  const courses: Course[] = rawC.map((c, i) => {
    if (!isObj(c)) return fail(`Course ${i + 1} is damaged.`);
    const color = typeof c.color === "string" && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : "#8892A0";
    const code = typeof c.classCode === "string" && /^[A-Z0-9]{4,8}$/.test(c.classCode) ? c.classCode : null;
    const classId = typeof c.classId === "string" && /^[0-9a-f-]{36}$/i.test(c.classId) ? c.classId : null;
    const exam = typeof c.examDate === "string" && /^\d{4}-\d\d-\d\d$/.test(c.examDate) ? c.examDate : null;
    const goal = typeof c.goal === "string" && c.goal.trim() ? c.goal.trim().slice(0, 40) : null;
    return { id: unique(id(c.id, `Course ${i + 1}`), "A course"), name: str(c.name, 32, `Course ${i + 1}'s name`)!.toUpperCase() || "COURSE", color, classId, classCode: code, examDate: exam, goal, folder: cleanFolder(c.folder), updatedAt: num(c.updatedAt, "A course date", Date.now()), deleted: !!c.deleted };
  });
  const courseIds = new Set(courses.map(c => c.id));
  const fallbackCourse = courses[0]?.id || [...state.courses.keys()][0] || null;

  const notes: Note[] = rawN.map((n, i) => {
    const where = `Note ${i + 1}`;
    if (!isObj(n)) return fail(`${where} is damaged.`);
    const nid = unique(id(n.id, where), "A note");
    let courseId = typeof n.courseId === "string" ? n.courseId : "";
    const loose = n.courseId === ""; // a note that was never put in a course stays that way
    if (!loose && !courseIds.has(courseId) && !course(courseId)) courseId = fallbackCourse || "";
    const doc = checkDoc(n.doc, `“${String(n.title ?? where).slice(0, 40)}”`);
    const html = !doc && typeof n.html === "string" ? DOMPurify.sanitize(n.html.slice(0, 2_000_000)) : null;
    return {
      id: nid, courseId, title: str(n.title, 140, `${where}'s title`, true) || "Untitled note", kind: n.kind === "lecture" ? "lecture" : "blank",
      doc, html, plain: str(n.plain, 200000, `${where}'s text`, true) || "",
      ...(typeof n.autoTitle === "string" && n.autoTitle ? { autoTitle: n.autoTitle.slice(0, 140) } : {}),
      createdAt: num(n.createdAt, `${where}'s date`, Date.now()), updatedAt: num(n.updatedAt, `${where}'s date`, Date.now()), openedAt: num(n.openedAt, `${where}'s date`, Date.now()),
      ...(n.pdf !== undefined && n.pdf !== null ? { pdf: checkPdf(n.pdf, where) } : {}),
      ...(["ruled", "blank", "graph", "dotted"].includes(String(n.paper)) ? { paper: n.paper as Note["paper"] } : {}),
      ...(typeof n.sheet === "string" && SHEET_IDS.includes(n.sheet) ? { sheet: n.sheet } : {}),
      ...(Array.isArray(n.ink) ? { ink: checkInk(n.ink) } : {}),
      ...(checkLayout(n.layout) ? { layout: checkLayout(n.layout) } : {}),
      ...(isObj(n.from) && typeof n.from.marker === "string" && ID.test(n.from.marker) && typeof n.from.note === "string" && ID.test(n.from.note) ? { from: { marker: n.from.marker, note: n.from.note } } : {}),
      deleted: !!n.deleted
    };
  });
  if (notes.some((n, i) => !n.courseId && (rawN[i] as { courseId?: unknown }).courseId !== "")) fail("Some notes in the backup don't belong to a course.");
  const noteIds = new Set(notes.map(n => n.id));

  const markers: Marker[] = rawM.map((m, i) => {
    const where = `Marker ${i + 1}`;
    if (!isObj(m)) return fail(`${where} is damaged.`);
    const mid = unique(id(m.id, where), "A marker");
    const noteId = typeof m.noteId === "string" ? m.noteId : "";
    if (!noteIds.has(noteId) && !note(noteId)) fail(`${where} belongs to a note that isn't in the backup.`);
    if (m.thread !== undefined && (!Array.isArray(m.thread) || m.thread.length > LIMITS.thread)) fail(`${where}'s conversation is damaged.`);
    const thread: ThreadMsg[] = ((m.thread as unknown[]) || []).map(t => {
      if (!isObj(t) || !["user", "marker", "self"].includes(String(t.role))) return fail(`${where}'s conversation is damaged.`);
      return { sourcePassage: str(t.sourcePassage,1500,"Answer source",true) ?? undefined,
        sources: Array.isArray(t.sources) ? t.sources.slice(0,3).filter(s=>isObj(s)&&["passage","before","after"].includes(String(s.field))&&typeof s.quote==="string").map(s=>({field:s.field as "passage"|"before"|"after",quote:str(s.quote,600,"Source quote",true)||""})) : undefined,
        journey: isObj(t.journey) ? {before:str(t.journey.before,50000,"Earlier thinking",true)||"",after:str(t.journey.after,50000,"Current understanding",true)||""} : undefined, role: t.role as ThreadMsg["role"], text: str(t.text, 20000, "A message", true) || "", at: num(t.at, "A message date", 0), inserted: !!t.inserted, calc: str(t.calc, 500, "A calculation", true), result: str(t.result, 500, "A result", true) };
    });
    let outputs: Marker["outputs"] | undefined;
    if (isObj(m.outputs)) {
      outputs = {};
      for (const [oid, list] of Object.entries(m.outputs).slice(0, 200)) {
        if (!ID.test(oid) || !Array.isArray(list)) continue;
        outputs[oid] = list.slice(-12).filter(isObj).map(v => ({ at: num(v.at, "A version date", 0), text: str(v.text, 50000, "A version", true) || "", html: DOMPurify.sanitize(str(v.html, 200000, "A version", true) || "") }));
      }
    }
    const mastery = [0, 1, 2].includes(m.mastery as number) ? m.mastery as 0 | 1 | 2 : 0;
    return {
      id: mid, noteId, type: (TYPES.has(String(m.type)) ? m.type : "note") as Marker["type"], text: str(m.text, 4000, `${where}'s passage`, true) || "", thread,
      recallQ: str(m.recallQ, 1000, `${where}'s question`, true), recallA: str(m.recallA, 4000, `${where}'s answer`, true),
      mastery, due: num(m.due, `${where}'s due date`, Date.now()), ivl: Math.min(3650, Math.max(0, num(m.ivl, `${where}'s interval`, 1))),
      linkNoteId: typeof m.linkNoteId === "string" && ID.test(m.linkNoteId) ? m.linkNoteId : null,
      links: Array.isArray(m.links) ? m.links.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 100) : undefined,
      understanding: ["unresolved","working","understood"].includes(String(m.understanding)) ? m.understanding as Marker["understanding"] : undefined,
      journeyDraft: isObj(m.journeyDraft) ? {before:str(m.journeyDraft.before,50000,"Journey draft",true)||"",after:str(m.journeyDraft.after,50000,"Journey draft",true)||"",at:num(m.journeyDraft.at,"Journey draft date",0)} : undefined,
      draft: str(m.draft, 50000, `${where}'s draft`, true) || undefined, recallOff: !!m.recallOff,
      passageEditedAt: typeof m.passageEditedAt === "number" ? m.passageEditedAt : null, remindAt: typeof m.remindAt === "number" ? m.remindAt : null,
      detachedAt: typeof m.detachedAt === "number" ? m.detachedAt : null, closedAt: typeof m.closedAt === "number" ? m.closedAt : null, outputs,
      ...(m.pdf !== undefined && m.pdf !== null ? { pdf: checkPdfAnchor(m.pdf, where) } : {}),
      ...(m.cards !== undefined ? { cards: checkCards(m.cards, where) } : {}),
      ...(Array.isArray(m.ink) ? { ink: m.ink.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 500) } : {}),
      ...(Array.isArray(m.pages) ? { pages: m.pages.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 100) } : {}),
      createdAt: num(m.createdAt, `${where}'s date`, Date.now()), updatedAt: num(m.updatedAt, `${where}'s date`, Date.now()), deleted: !!m.deleted
    };
  });

  let meta: ValidBackup["meta"];
  if (isObj(b.meta)) {
    const dayList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((d): d is string => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d)).slice(-max) : []);
    meta = { studyDays: dayList(b.meta.studyDays, 3650), restoredDays: dayList(b.meta.restoredDays, 400), points: Math.min(1e7, Math.max(0, Number(b.meta.points) || 0)) };
  }
  const replaces = [...notes, ...markers, ...courses].filter(r => state.notes.has(r.id) || state.markers.has(r.id) || state.courses.has(r.id)).length;
  return { courses, notes, markers, meta, summary: { notes: notes.filter(n => !n.deleted).length, markers: markers.filter(m => !m.deleted).length, courses: courses.filter(c => !c.deleted).length, replaces, exportedAt: typeof b.exportedAt === "string" ? b.exportedAt.slice(0, 40) : null } };
}

/* ---------- PDF notes: the page text and where markers and cards sit (the PDF file itself isn't in a backup) ---------- */
const frac = (v: unknown, lo = -0.5, hi = 2) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
function checkPdf(p: unknown, where: string): NotePdf {
  if (!isObj(p) || typeof p.fileId !== "string" || !/^pdf_[0-9a-f]{8,64}$/.test(p.fileId)) throw new Error(`${where}'s PDF details are damaged.`);
  const pages = Number(p.pages);
  if (!Number.isInteger(pages) || pages < 1 || pages > 300 || !Array.isArray(p.text) || !Array.isArray(p.size) || p.text.length !== pages || p.size.length !== pages) throw new Error(`${where}'s PDF details are damaged.`);
  return {
    fileId: p.fileId, name: typeof p.name === "string" ? p.name.slice(0, 200) : "lecture.pdf", pages,
    text: p.text.map(t => (typeof t === "string" ? t.slice(0, 6000) : "")),
    size: p.size.map(s => (Array.isArray(s) && frac(s[0], 1, 20000) && frac(s[1], 1, 20000) ? [s[0], s[1]] as [number, number] : [612, 792] as [number, number]))
  };
}
function checkPdfAnchor(a: unknown, where: string): NonNullable<Marker["pdf"]> {
  if (!isObj(a) || !Number.isInteger(a.page) || (a.page as number) < 0 || (a.page as number) >= 300 || !Array.isArray(a.rects)) throw new Error(`${where}'s place on the PDF page is damaged.`);
  const rects = a.rects.slice(0, 60).filter((r): r is [number, number, number, number] => Array.isArray(r) && r.length === 4 && r.every(v => frac(v)));
  return { page: a.page as number, rects };
}
function checkCards(c: unknown, where: string): PdfCard[] {
  if (!Array.isArray(c)) throw new Error(`${where}'s cards are damaged.`);
  return c.slice(0, 50).filter(isObj).filter(x => typeof x.oid === "string" && ID.test(x.oid)).map(x => ({
    oid: x.oid as string, html: DOMPurify.sanitize(typeof x.html === "string" ? x.html.slice(0, 200000) : ""), text: typeof x.text === "string" ? x.text.slice(0, 20000) : "",
    x: frac(x.x) ? x.x as number : 0.5, y: frac(x.y) ? x.y as number : 0.1, w: frac(x.w, 0.1, 1) ? x.w as number : 0.44,
    folded: !!x.folded, status: x.status === "pending" ? "pending" : "accepted", at: typeof x.at === "number" ? x.at : 0
  }));
}

/** Handwriting: known tools, a plain colour, and points that are finite numbers in range (a damaged stroke is dropped). */
/** A picture placed on a page: only an inline PNG, JPEG or WebP image. */
const IMG_SRC = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
/** A note's page layout: one long page (none), or pages of a set size, each with its paper. */
function checkLayout(v: unknown): PageLayout | null {
  if (!isObj(v) || (v.mode !== "auto" && v.mode !== "manual") || !["letter", "a4", "slide"].includes(String(v.size))) return null;
  const papers = Array.isArray(v.papers) ? v.papers.slice(0, 200).filter(p => ["ruled", "blank", "graph", "dotted"].includes(String(p))) as Paper[] : [];
  return { mode: v.mode, size: v.size as PageSize, ...(papers.length ? { papers } : {}) };
}
function checkInk(list: unknown[]): Stroke[] {
  let total = 0;
  return list.slice(0, 5000).filter(isObj).filter(s => typeof s.id === "string" && ID.test(s.id) && Array.isArray(s.pts) && s.pts.length % 3 === 0 && s.pts.length >= 3).map(s => {
    const pts = (s.pts as unknown[]).slice(0, 30000).map(v => (typeof v === "number" && Number.isFinite(v) ? Math.max(-1, Math.min(60, v)) : 0));
    const img = s.tool === "img" && typeof s.src === "string" && IMG_SRC.test(s.src) && s.src.length <= 1_200_000 && typeof s.ar === "number" && s.ar > 0.02 && s.ar < 50;
    const tool = s.tool === "hl" ? "hl" as const : s.tool === "tape" ? "tape" as const : s.tool === "text" && typeof s.text === "string" ? "text" as const : img ? "img" as const : "pen" as const;
    const hex = (v: unknown) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
    return { id: s.id as string, tool, color: hex(s.color) ? s.color as string : "#1f2430",
      w: typeof s.w === "number" && s.w > 0 && s.w < (tool === "img" ? 2000 : 60) ? s.w : tool === "img" ? 300 : 2.4, ...(Number.isInteger(s.page) && (s.page as number) >= 0 && (s.page as number) < 300 ? { page: s.page as number } : {}), pts: pts.slice(0, pts.length - (pts.length % 3)),
      ...(tool === "hl" && typeof s.grad === "string" && /^[a-z]{1,16}$/.test(s.grad) ? { grad: s.grad } : {}),
      ...(tool === "text" ? { text: (s.text as string).slice(0, 4000) } : {}),
      ...(tool === "text" && hex(s.bg) ? { bg: s.bg as string } : {}),
      ...(tool === "text" && typeof s.mw === "number" && s.mw > 0.02 && s.mw <= 1 ? { mw: s.mw } : {}),
      ...(tool === "img" ? { src: s.src as string, ar: s.ar as number } : {}),
      ...(tool === "pen" && s.fill === true ? { fill: true } : {}) };
  }).filter(s => (total += s.pts.length / 3) <= 60000);
}
