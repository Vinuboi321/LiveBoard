import Dexie, { type Table } from "dexie";
import type { Course, DayProgress, Marker, Meta, Note, NotePdf, PdfFile } from "./types";
import { COURSE_COLORS, DAY, htmlText, uid } from "./util";
import { getRole } from "./role";
import { firstLine, nextTitle, UNTITLED } from "./noteName";

/*
  Local-first storage. Everything lives in IndexedDB and works offline; sync.ts mirrors it to Supabase.

  Each account gets its own database on the device ("liveboard-u-<id>"); notes made while signed out live in "liveboard".
  Switching accounts opens a different database, so one person's notes are never shown to, mixed with or deleted for another.

  Every change is written together with an outbox entry in one transaction. The outbox survives restarts and is only
  cleared when the server confirms that exact version, so an edit made offline can't be lost by closing the app.
*/
export type Kind = "notes" | "markers" | "courses";
export interface OutboxRow { key: string; kind: Kind | "meta"; id: string; ver: number; at: number; legacy?: boolean; blocked?: string | null }
/** Why the server refused a record. It stays in the outbox (never counted as saved) until it is fixed or re-uploaded. */
export type BlockReason = "refused" | "too-large" | "erased";

class LiveBoardDB extends Dexie {
  notes!: Table<Note, string>;
  markers!: Table<Marker, string>;
  courses!: Table<Course, string>;
  meta!: Table<Meta, string>;
  outbox!: Table<OutboxRow, string>;
  /** Imported PDFs. Never in the outbox; pdfSync.ts copies them to the account when the server can keep them. Lives in the account's own database, so it goes
      with that account's notes (and is deleted with them). */
  files!: Table<PdfFile, string>;
  constructor(name: string) {
    super(name);
    const v1 = { notes: "id, courseId, openedAt, updatedAt", markers: "id, noteId, due, updatedAt", courses: "id, updatedAt", meta: "key" };
    this.version(1).stores(v1);
    this.version(2).stores({ ...v1, outbox: "key, kind, at" });
    this.version(3).stores({ ...v1, outbox: "key, kind, at", files: "id" });
  }
}

export const ANON_DB = import.meta.env?.VITE_SHOWCASE ? "liveboard-showcase-v1" : "liveboard";
export const dbNameFor = (owner: string | null) => (owner ? `liveboard-u-${owner.replace(/[^\w-]/g, "")}` : ANON_DB);
export let db: LiveBoardDB = new LiveBoardDB(ANON_DB);
export const openDb = (name: string) => new LiveBoardDB(name);

type ChangeKind = Kind | "meta";
type Listener = (kind: ChangeKind) => void;
const listeners = new Set<Listener>();
export const onChange = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (k: ChangeKind) => listeners.forEach(fn => fn(k));
/** Fired when sync replaces records with another device's version (so an open editor can reload). */
type RemoteListener = (kind: Kind, ids: string[]) => void;
const remoteListeners = new Set<RemoteListener>();
export const onRemote = (fn: RemoteListener) => { remoteListeners.add(fn); return () => remoteListeners.delete(fn); };

/** Called after every local write so sync.ts can schedule an upload. */
let wrote: () => void = () => {};
export const setWriteHook = (fn: () => void) => { wrote = fn; };

export const state = {
  owner: null as string | null,
  notes: new Map<string, Note>(),
  markers: new Map<string, Marker>(),
  courses: new Map<string, Course>(),
  meta: null as unknown as Meta,
  /** keys of records with changes the server hasn't confirmed yet ("notes:<id>") */
  pending: new Set<string>(),
  /** outbox entries the server refused, by key, with the reason */
  blocked: new Map<string, BlockReason>()
};

const defaultMeta = (): Meta => ({ key: "meta", studyDays: [], points: 0, scope: "due", showTools: true, lastPull: 0, displayName: "", updatedAt: Date.now(), seeded: false });
const SYNCED_META: (keyof Meta)[] = ["studyDays", "restoredDays", "points", "displayName", "deadlines", "progress"];

/** Open the database for this owner (null = signed out) and load it. Nothing renders before this resolves. */
export async function openStore(owner: string | null) {
  if (db.name !== dbNameFor(owner)) { db.close(); db = new LiveBoardDB(dbNameFor(owner)); }
  state.owner = owner;
  await loadAll();
  await recoverUnsaved();
  listenToOtherTabs();
}

/* ---------- the last moment before the page closes ----------
   A database write that starts while the page is closing is cut off, so whatever was typed or marked just before a reload
   or a closed tab was lost. The open note is kept in localStorage instead, which is written before the page goes, and
   put into the database (with its upload entry, like any edit) the next time this database opens. One per database, so
   it never crosses accounts. */
type Unsaved = { id: string; base: number; at: number; doc: unknown; plain: string };
const unsavedKey = (name: string) => `lb-unsaved:${name}`;
/** `base`: the note's updatedAt when the edits began. */
export function keepUnsaved(id: string, base: number, doc: unknown, plain: string) {
  try { localStorage.setItem(unsavedKey(db.name), JSON.stringify({ id, base, at: Date.now(), doc, plain } satisfies Unsaved)); } catch { /* full or blocked: the ordinary save may still land */ }
}
async function recoverUnsaved() {
  let u: Unsaved | null = null;
  try { u = JSON.parse(localStorage.getItem(unsavedKey(db.name)) || "null"); } catch { /* damaged or blocked: nothing to bring back */ }
  if (!u) return;
  const cur = state.notes.get(u.id);
  // gone or deleted: nothing to add to. As new as the edits: the ordinary save landed after all.
  if (cur && !cur.deleted && u.doc && cur.updatedAt < u.at) {
    if (cur.updatedAt === u.base) await putNote({ ...cur, ...nextTitle(cur, firstLine(cur.doc), firstLine(u.doc)), doc: u.doc as Note["doc"], html: null, plain: String(u.plain || "").slice(0, 200000) });
    else { // it changed somewhere else in between: keep both, never write over the other version
      const t = Date.now();
      await putNote({ ...cur, id: uid(), title: `${cur.title} (unsaved changes)`.slice(0, 140), doc: withoutPins(u.doc) as Note["doc"], html: null, plain: String(u.plain || "").slice(0, 200000), conflictOf: cur.id, rev: undefined, createdAt: t, openedAt: t, updatedAt: t });
    }
  }
  try { localStorage.removeItem(unsavedKey(db.name)); } catch { /* storage blocked */ }
}
/** A copy of a note must not carry the original's markers: their pins and highlights come out, the words stay. */
function withoutPins(d: unknown): unknown {
  if (!d || typeof d !== "object") return d;
  const { content, marks, ...rest } = d as { content?: { type?: string }[]; marks?: { type?: string }[] };
  return { ...rest, ...(marks ? { marks: marks.filter(m => m.type !== "marker") } : {}), ...(content ? { content: content.filter(c => c.type !== "pin").map(withoutPins) } : {}) };
}

/* ---------- other tabs ----------
   Two tabs (or an installed app plus a browser tab) share one database. Each write is announced, and the other tabs
   reload that record, so an open editor shows the newer text instead of saving over it later. */
let channel: BroadcastChannel | null = null;
function listenToOtherTabs() {
  channel?.close();
  if (typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(`lb:${db.name}`);
  channel.onmessage = async (e: MessageEvent<{ kind: Kind; id: string }>) => {
    const { kind, id } = e.data || ({} as { kind: Kind; id: string });
    if (!["notes", "markers", "courses"].includes(kind) || typeof id !== "string") return;
    const rec = await table(kind).get(id);
    if (!rec) return;
    (state[kind] as Map<string, Note | Marker | Course>).set(id, kind === "courses" ? { ...rec, color: safeColor((rec as Course).color) } : rec);
    if (await db.outbox.get(`${kind}:${id}`)) state.pending.add(`${kind}:${id}`);
    emit(kind);
    remoteListeners.forEach(fn => fn(kind, [id]));
  };
}
const announce = (kind: Kind, id: string) => { try { channel?.postMessage({ kind, id }); } catch { /* channel closed */ } };

export async function loadAll() {
  const [notes, markers, courses, meta, outbox] = await Promise.all([db.notes.toArray(), db.markers.toArray(), db.courses.toArray(), db.meta.get("meta"), db.outbox.toArray()]);
  state.notes.clear(); state.markers.clear(); state.courses.clear(); state.pending.clear(); state.blocked.clear();
  const now = Date.now();
  // a note can't have been opened in the future (a skewed clock on another device, an old preview): treat it as now
  notes.forEach(n => state.notes.set(n.id, n.openedAt > now ? { ...n, openedAt: now } : n));
  markers.forEach(m => state.markers.set(m.id, m));
  courses.forEach(c => state.courses.set(c.id, { ...c, color: safeColor(c.color) }));
  outbox.forEach(o => { state.pending.add(o.key); if (o.blocked) state.blocked.set(o.key, o.blocked as BlockReason); });
  state.meta = { ...defaultMeta(), ...(meta || {}) };
  if ((state.meta.scope as string) !== "due" && !["night", "week", "unit"].includes(state.meta.scope)) state.meta.scope = "due";
}

/* ---------- reads ---------- */
export const liveNotes = () => [...state.notes.values()].filter(n => !n.deleted);
export const liveCourses = () => [...state.courses.values()].filter(c => !c.deleted).sort((a, b) => a.name.localeCompare(b.name));
export const note = (id?: string | null) => (id ? state.notes.get(id) : undefined);
export const course = (id?: string | null) => (id ? state.courses.get(id) : undefined);
export const safeColor = (c: unknown) => (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#8892A0");
export const courseColor = (id?: string | null) => safeColor(course(id)?.color);
export const courseName = (id?: string | null) => course(id)?.name || "No course";
export const markersOf = (noteId: string) => [...state.markers.values()].filter(m => m.noteId === noteId && !m.deleted);
export const liveMarkers = () => [...state.markers.values()].filter(m => !m.deleted && state.notes.get(m.noteId) && !state.notes.get(m.noteId)!.deleted);
export const pendingCount = () => state.pending.size;
export const blockedCount = () => state.blocked.size;

/* ---------- writes ---------- */
const maxRev = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : Math.max(a || 0, b || 0));
const table = (kind: Kind) => db[kind] as unknown as Table<Note | Marker | Course, string>;

async function write(kind: Kind, rec: Note | Marker | Course) {
  const key = `${kind}:${rec.id}`;
  state.pending.add(key);
  if (state.blocked.get(key) !== "erased") state.blocked.delete(key); // an edit is worth trying again, unless the account was erased
  const erased = state.blocked.get(key) === "erased";
  await db.transaction("rw", table(kind), db.outbox, async () => {
    const disk = await table(kind).get(rec.id);
    const stored = { ...rec, rev: maxRev(disk?.rev, rec.rev) };
    await table(kind).put(stored);
    const map = state[kind] as Map<string, Note | Marker | Course>;
    if (map.get(rec.id) === rec) map.set(rec.id, stored);
    await db.outbox.put({ key, kind, id: rec.id, ver: rec.updatedAt, at: Date.now(), blocked: erased ? "erased" : null });
  });
  announce(kind, rec.id);
  wrote();
}

/** Writes always build on the latest stored copy, so a stale object can't undo a newer change or drop the server revision. */
export async function putNote(n: Note, touch = true) {
  const cur = state.notes.get(n.id);
  const rec: Note = { ...n, rev: maxRev(cur?.rev, n.rev), updatedAt: touch ? Math.max(Date.now(), (cur?.updatedAt || 0) + 1) : n.updatedAt };
  state.notes.set(rec.id, rec);
  await write("notes", rec);
  emit("notes");
}
/** Reading a note changes local recency, never creates an upload that can overwrite newer remote content. */
export async function recordOpened(id: string) {
  const cur=state.notes.get(id); if(!cur)return;
  const at=Date.now();
  state.notes.set(id,{...cur,openedAt:at});
  await db.transaction("rw",db.notes,async()=>{
    const saved=await db.notes.get(id);
    // opening is always the newest thing: a time from a skewed clock or an old preview must not keep a note ahead of it
    if(saved)await db.notes.put({...saved,openedAt:at});
  });
  emit("notes");
}
/** Update fields of a note in place, on top of whatever is stored now. */
export async function patchNote(id: string, patch: Partial<Note>, touch = true) {
  const cur = state.notes.get(id);
  if (!cur) return;
  await putNote({ ...cur, ...patch }, touch);
}
export async function putMarker(m: Marker) {
  const cur = state.markers.get(m.id);
  const rec: Marker = { ...m, rev: maxRev(cur?.rev, m.rev), updatedAt: Math.max(Date.now(), (cur?.updatedAt || 0) + 1) };
  state.markers.set(rec.id, rec);
  await write("markers", rec);
  emit("markers");
}
export async function putCourse(c: Course) {
  const cur = state.courses.get(c.id);
  const rec: Course = { ...c, color: safeColor(c.color), rev: maxRev(cur?.rev, c.rev), updatedAt: Math.max(Date.now(), (cur?.updatedAt || 0) + 1) };
  state.courses.set(rec.id, rec);
  await write("courses", rec);
  emit("courses");
}
export async function putMeta(patch: Partial<Meta>) {
  state.meta = { ...state.meta, ...patch, updatedAt: Date.now() };
  const synced = SYNCED_META.some(k => k in patch);
  if (synced) state.pending.add("meta:meta");
  await db.transaction("rw", db.meta, db.outbox, async () => {
    await db.meta.put(state.meta);
    if (synced) await db.outbox.put({ key: "meta:meta", kind: "meta", id: "meta", ver: state.meta.updatedAt, at: Date.now() });
  });
  if (synced) wrote();
  emit("meta");
}
/** Local-only settings (cursors, view choices): never queued for upload. */
/** Adds to today's counts (recall answers, Focus minutes). Keeps the last 120 days. */
export async function tallyDay(add: Partial<DayProgress>, at = Date.now()) {
  const d = new Date(at), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const p = { ...(state.meta.progress || {}) }, cur = p[key] || { got: 0, again: 0, mins: 0 };
  p[key] = { got: cur.got + (add.got || 0), again: cur.again + (add.again || 0), mins: Math.min(1440, cur.mins + (add.mins || 0)) };
  const keep = Object.keys(p).sort().slice(-120);
  await putMeta({ progress: Object.fromEntries(keep.map(k => [k, p[k]])) });
}

export async function putLocalMeta(patch: Partial<Meta>) {
  state.meta = { ...state.meta, ...patch };
  await db.meta.put(state.meta);
}

/* ---------- used by sync ---------- */
export const outboxRows = () => db.outbox.orderBy("at").toArray();

/** The server refused this version. Keep it queued and marked, so it is never treated as saved. */
export async function block(kind: Kind | "meta", id: string, ver: number | null, reason: BlockReason) {
  const key = `${kind}:${id}`;
  await db.transaction("rw", db.outbox, async () => {
    const o = await db.outbox.get(key);
    if (!o || (ver !== null && o.ver !== ver)) return; // edited since: the new version gets its own try
    await db.outbox.put({ ...o, blocked: reason });
    state.blocked.set(key, reason);
  });
}
/** Mark everything waiting to upload as blocked (used when the account's online data was deleted elsewhere). */
export async function blockAll(reason: BlockReason) {
  await db.transaction("rw", db.outbox, async () => {
    const rows = await db.outbox.toArray();
    await db.outbox.bulkPut(rows.map(o => ({ ...o, blocked: reason })));
    rows.forEach(o => state.blocked.set(o.key, reason));
  });
}
/** Queue every record on this device for upload again (after the account's online data was deleted). */
export async function requeueAll() {
  const now = Date.now();
  await db.transaction("rw", [db.notes, db.markers, db.courses, db.outbox, db.meta], async () => {
    await db.outbox.clear();
    for (const kind of ["courses", "notes", "markers"] as const) {
      const rows = (await table(kind).toArray()).filter(r => !r.deleted).map(r => ({ ...r, rev: undefined }));
      await table(kind).bulkPut(rows);
      await db.outbox.bulkPut(rows.map(r => ({ key: `${kind}:${r.id}`, kind, id: r.id, ver: r.updatedAt, at: now, blocked: null })));
    }
    await db.outbox.put({ key: "meta:meta", kind: "meta", id: "meta", ver: state.meta.updatedAt, at: now, blocked: null });
  });
  await loadAll();
  wrote();
}
/**
  Records refused because their id belongs to another account (usually a backup restored into a second account):
  give them, and everything that points at them, new ids, and queue them again. Nothing is deleted until the new copies are written.
*/
export async function rekeyRefused() {
  const refused = [...state.blocked].filter(([, r]) => r === "refused").map(([k]) => k.split(":") as [Kind, string]);
  if (!refused.length) return 0;
  const map = new Map<string, string>(refused.map(([, id]) => [id, uid()]));
  const re = (id?: string | null) => (id && map.get(id)) || id;
  const reDoc = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(reDoc);
    if (!n || typeof n !== "object") return n;
    const o = { ...(n as Record<string, unknown>) };
    if (o.attrs && typeof o.attrs === "object") { const a = { ...(o.attrs as Record<string, unknown>) }; if (typeof a.id === "string") a.id = re(a.id); if (typeof a.marker === "string") a.marker = re(a.marker); o.attrs = a; }
    if (o.marks) o.marks = reDoc(o.marks);
    if (o.content) o.content = reDoc(o.content);
    return o;
  };
  const now = Date.now();
  await db.transaction("rw", [db.notes, db.markers, db.courses, db.outbox], async () => {
    let i = 0;
    for (const kind of ["courses", "notes", "markers"] as const) {
      for (const r of await table(kind).toArray()) {
        const moved = map.has(r.id);
        let next: Note | Marker | Course = { ...r, id: re(r.id)! };
        if (kind === "notes") next = { ...(next as Note), courseId: re((r as Note).courseId)!, doc: reDoc((r as Note).doc) };
        if (kind === "markers") { const m = r as Marker; next = { ...(next as Marker), noteId: re(m.noteId)!, linkNoteId: re(m.linkNoteId), links: m.links?.map(x => re(x)!) }; }
        if (!moved && JSON.stringify(next) === JSON.stringify(r)) continue;
        next = { ...next, rev: moved ? undefined : r.rev, updatedAt: now + i++ };
        await table(kind).put(next);
        await db.outbox.put({ key: `${kind}:${next.id}`, kind, id: next.id, ver: next.updatedAt, at: now, blocked: null });
        if (moved) { await table(kind).delete(r.id); await db.outbox.delete(`${kind}:${r.id}`); }
      }
    }
  });
  await loadAll();
  wrote();
  (["courses", "notes", "markers"] as const).forEach(emit);
  return map.size;
}

/** The server confirmed version `ver` as revision `rev`. Clear the outbox entry only if nothing changed since. */
export async function ack(kind: Kind | "meta", id: string, ver: number, rev?: number) {
  const key = `${kind}:${id}`;
  await db.transaction("rw", kind === "meta" ? db.meta : table(kind as Kind), db.outbox, async () => {
    const o = await db.outbox.get(key);
    const changed = () => kind === "meta" ? state.meta.updatedAt > ver : ((state[kind].get(id)?.updatedAt || 0) > ver);
    if (o && o.ver === ver && !changed()) {
      await db.outbox.delete(key);
      if (!changed()) { state.pending.delete(key); state.blocked.delete(key); }
    }
    if (kind !== "meta" && rev !== undefined) {
      const cur = await table(kind).get(id);
      if (cur && (cur.rev ?? 0) < rev) {
        const next = { ...cur, rev };
        await table(kind).put(next);
        const map = state[kind] as Map<string, Note | Marker | Course>;
        const latest = map.get(id) || next;
        map.set(id, { ...latest, rev: maxRev(latest.rev, rev) });
      }
    }
  });
}

/** Take the server's version of records. Records with unconfirmed local changes are skipped; their upload resolves the conflict. */
export async function applyRemote(kind: Kind, rows: (Note | Marker | Course)[], force = false) {
  const map = state[kind] as Map<string, Note | Marker | Course>;
  const observed = new Map(rows.map(r => [r.id, map.get(r.id)?.updatedAt]));
  const unchanged = (id: string) => map.get(id)?.updatedAt === observed.get(id);
  let winners: (Note | Marker | Course)[] = [];
  await db.transaction("rw", table(kind), db.outbox, async () => {
    winners = rows.filter(r => unchanged(r.id) && (force || !state.pending.has(`${kind}:${r.id}`)))
      .map(r => kind === "courses" ? { ...r, color: safeColor((r as Course).color) } : kind === "notes" ? {...r,openedAt:Math.max((r as Note).openedAt||0,(map.get(r.id) as Note)?.openedAt||0)} : r);
    await table(kind).bulkPut(winners);
    if (force) for (const r of winners) {
      if (!unchanged(r.id)) continue;
      await db.outbox.delete(`${kind}:${r.id}`);
      if (unchanged(r.id)) { state.pending.delete(`${kind}:${r.id}`); state.blocked.delete(`${kind}:${r.id}`); }
    }
  });
  const applied = winners.filter(r => unchanged(r.id) && (force || !state.pending.has(`${kind}:${r.id}`)));
  applied.forEach(r => map.set(r.id, kind === "notes" ? {...r,openedAt:Math.max((r as Note).openedAt||0,(map.get(r.id) as Note)?.openedAt||0)} : r));
  if (applied.length) {
    emit(kind);
    remoteListeners.forEach(fn => fn(kind, applied.map(r => r.id)));
  }
}
export async function applyRemoteMeta(patch: Partial<Meta>) {
  state.meta = { ...state.meta, ...patch };
  await db.meta.put(state.meta);
  emit("meta");
}

/* ---------- creation ---------- */
export async function newCourse(name: string, look?: { color?: string; folder?: Course["folder"] }) {
  const used = liveCourses().map(c => c.color);
  const color = look?.color || COURSE_COLORS.find(c => !used.includes(c)) || COURSE_COLORS[liveCourses().length % COURSE_COLORS.length];
  const c: Course = { id: uid(), name: name.trim().slice(0, 32).toUpperCase(), color, updatedAt: Date.now(), ...(look?.folder ? { folder: look.folder } : {}) };
  await putCourse(c);
  return c;
}

export async function newNote(courseId: string, title: string, kind: Note["kind"], html: string | null = null, pdf: NotePdf | null = null, extra: Pick<Note, "paper" | "from" | "autoTitle"> = {}) {
  const t = Date.now();
  const plain = [pdf ? pdfPlain(pdf) : "", html ? htmlText(html) : ""].filter(Boolean).join("\n\n");
  const n: Note = { id: uid(), courseId, title: title.slice(0, 140) || UNTITLED, kind, doc: null, html, plain, createdAt: t, updatedAt: t, openedAt: t, ...(pdf ? { pdf } : {}), ...extra };
  await putNote(n);
  return n;
}
/** A PDF note's page text, for search, related notes and AI context. */
export const pdfPlain = (pdf: NotePdf) => pdf.text.map((t, i) => `[Page ${i + 1}]\n${t}`).join("\n\n");

/* ---------- PDF files on this device ---------- */
export async function putFile(f: PdfFile) { await db.files.put(f); }
export async function getFile(id: string) { return db.files.get(id); }
/** Delete a PDF once no remaining note on this device shows it. */
export async function dropFileIfUnused(fileId: string) {
  if ([...state.notes.values()].some(n => !n.deleted && n.pdf?.fileId === fileId)) return;
  await db.files.delete(fileId);
}

export async function deleteNote(id: string) {
  const n = note(id);
  if (!n) return;
  await patchNote(id, { deleted: true });
  for (const m of markersOf(id)) await putMarker({ ...m, deleted: true });
  if (n.pdf?.fileId) await dropFileIfUnused(n.pdf.fileId);
}

export function newMarker(noteId: string, text: string, type: Marker["type"]): Marker {
  const t = Date.now();
  return { id: uid(), noteId, type, text, thread: [], mastery: 0, due: t + 8 * 36e5, ivl: 1, createdAt: t, updatedAt: t };
}

/**
  Keep marker records in step with the pins in a note's document.
  A marker whose pin disappears isn't deleted: its thinking (thread, writing, recall) is kept and it shows as "source removed"
  until it is reattached or deleted on purpose. Undo brings the pin back and reattaches it.
*/
export async function reconcilePins(noteId: string, pinIds: Set<string>) {
  for (const m of state.markers.values()) {
    if (m.noteId !== noteId) continue;
    if (m.pdf) continue; // sits on a PDF page, not in the written part of the note
    const present = pinIds.has(m.id);
    if (present && (m.deleted || m.detachedAt)) await putMarker({ ...m, deleted: false, detachedAt: null }); // undo brought it back
    else if (m.deleted) continue;
    else if (!present && !m.detachedAt) await putMarker({ ...m, detachedAt: Date.now() });
  }
}

/* ---------- streak ---------- */
export function streak() {
  const set = new Set([...state.meta.studyDays, ...(state.meta.restoredDays || [])]); // a restored day (Pro) keeps the run going
  let d = Date.now(), n = 0;
  const key = (t: number) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  if (!set.has(key(d))) d -= DAY;
  while (set.has(key(d))) { n++; d -= DAY; }
  return n;
}

const STARTER = "My first course";
/** The course the sample note lives in. A student's own notes are never put there for them (they can still choose it). */
export const isStarter = (c: Course) => c.name === STARTER.toUpperCase();
export async function ensureStarterCourse() {
  if (liveCourses().length) return;
  await newCourse(getRole() === "individual" ? "Personal" : STARTER);
}
/** The courses a student made or joined, without the sample's. */
export const ownCourses = () => liveCourses().filter(c => !isStarter(c));
/** Where a new note goes: the course used last, or "" (no course) until there is one. */
export function courseForNew(): string {
  const own = ownCourses(), ids = new Set(own.map(c => c.id));
  let last: Note | null = null;
  for (const n of state.notes.values()) if (!n.deleted && ids.has(n.courseId) && (!last || n.openedAt > last.openedAt)) last = n;
  return last?.courseId || (own.length === 1 ? own[0].id : "");
}

/* ---------- backup ---------- */
export async function exportAll() {
  return JSON.stringify({ app: "liveboard", version: 2, exportedAt: new Date().toISOString(), notes: [...state.notes.values()], markers: [...state.markers.values()], courses: [...state.courses.values()], meta: { studyDays: state.meta.studyDays, restoredDays: state.meta.restoredDays || [], points: state.meta.points, displayName: state.meta.displayName } }, null, 2);
}

/** Add a validated backup in one transaction: either everything is restored or nothing changes. */
export async function restoreBackup(b: { notes: Note[]; markers: Marker[]; courses: Course[]; meta?: { studyDays: string[]; restoredDays?: string[]; points: number } }) {
  const now = Date.now();
  const stamp = <T extends { updatedAt: number; rev?: number }>(r: T, i: number): T => ({ ...r, rev: undefined, updatedAt: now + i });
  const courses = b.courses.map(stamp), notes = b.notes.map(stamp), markers = b.markers.map(stamp);
  await db.transaction("rw", [db.courses, db.notes, db.markers, db.outbox, db.meta], async () => {
    for (const [kind, rows] of [["courses", courses], ["notes", notes], ["markers", markers]] as const) {
      // keep the server revision of records that already exist here, so the upload replaces them cleanly
      for (const r of rows) { const cur = await table(kind).get(r.id); if (cur?.rev) r.rev = cur.rev; }
      await table(kind).bulkPut(rows);
      await db.outbox.bulkPut(rows.map(r => ({ key: `${kind}:${r.id}`, kind, id: r.id, ver: r.updatedAt, at: now })));
    }
    if (b.meta) {
      state.meta = { ...state.meta, studyDays: [...new Set([...state.meta.studyDays, ...b.meta.studyDays])].sort(), restoredDays: [...new Set([...(state.meta.restoredDays || []), ...(b.meta.restoredDays || [])])].sort().slice(-400), points: Math.max(state.meta.points, b.meta.points), updatedAt: now };
      await db.meta.put(state.meta);
      await db.outbox.put({ key: "meta:meta", kind: "meta", id: "meta", ver: state.meta.updatedAt, at: now });
    }
  });
  await loadAll();
  wrote();
  (["courses", "notes", "markers", "meta"] as const).forEach(emit);
}

/** Delete this device's copy of the current database (only after everything has uploaded, or on purpose). */
export async function deleteLocalDb(name: string) {
  if (db.name === name) db.close();
  await Dexie.delete(name);
  try { localStorage.removeItem(unsavedKey(name)); } catch { /* storage blocked */ }
}
export async function wipeLocal() {
  const name = db.name;
  db.close();
  await Dexie.delete(name);
  try { localStorage.removeItem(unsavedKey(name)); } catch { /* storage blocked */ }
  location.hash = "";
  location.reload();
}
