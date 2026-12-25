import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import Dexie from "dexie";
import { cleanDeadlines, mergeDeadlines, sameDeadlines } from "./deadlines";
import { ack, ANON_DB, applyRemote, applyRemoteMeta, block, blockAll, blockedCount, db, dbNameFor, type Kind, openDb, outboxRows, pendingCount, putCourse, putLocalMeta, putMarker, putMeta, putNote, requeueAll, setWriteHook, state, deleteLocalDb } from "./store";
import type { DayProgress, Course, Marker, MarkerType, Meta, Note, ThreadMsg } from "./types";
import { ACCOUNTS } from "./pilot";
import { $, deviceId, uid } from "./util";

/*
  Mirrors the local store to Supabase.
  Rows are { id, user_id, data (jsonb), updated_at, deleted, rev, seq }. Uploads go through the push_rows function, which only
  applies a change made on top of the latest server revision; anything else comes back as a conflict and is merged here,
  so no device silently overwrites another. Downloads follow the server's sequence number, never a device clock.
*/
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
/** What the address said when the page opened, read before supabase-js tidies it: a sign-in that went wrong, or one that came from Google. */
export const landed = (() => {
  const p = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
  const failed = p.has("error_description") || q.has("error_description");
  return { failed, expired: failed && (p.get("error_code") || q.get("error_code")) === "otp_expired", cancelled: failed && (p.get("error") || q.get("error")) === "access_denied", google: p.has("provider_token") };
})();
export const sb: SupabaseClient | null = URL_ && KEY ? createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
export const syncConfigured = () => !!sb;
export const storageUrl = URL_ && KEY ? { url: `${URL_}/storage/v1`, key: KEY } : null;
/** Filled in by pdfSync.ts, which keeps imported PDFs in the account (this file can't import it: it imports this one). */
export const fileHooks = { synced: (_pulled: boolean): void => {}, flush: async () => {}, stop: async () => {}, clear: async () => {} };

let session: Session | null = null;
export const currentUser = () => session?.user ?? null;
let known: () => void = () => {};
let settled = false;
/** Settles once start-up has asked supabase-js whether anyone is signed in (or there are no accounts here). */
export const sessionKnown = new Promise<void>(r => { known = () => { settled = true; r(); }; });
/** Accounts are on here and it's certain nobody is signed in, so signing in is something to offer. */
export const signedOut = () => !!sb && ACCOUNTS && settled && !session && !state.owner;
export const authToken = () => session?.access_token ?? null;

let pushTimer: number | undefined;
let pushing: Promise<boolean> | null = null;
let notice: (msg: string) => void = () => {};

function setStatus(text: string | null) {
  const el = $("#syncState");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
}
const canSync = () => !!(sb && session && state.owner && session.user.id === state.owner && !suspended);

export const syncReady = canSync;

setWriteHook(() => { if (canSync()) schedulePush(1200); });
function schedulePush(ms: number) { clearTimeout(pushTimer); pushTimer = window.setTimeout(() => { push(); }, ms); }
export const hasUnsynced = () => pendingCount() > 0;

/* ---------- which account's notes to open ---------- */
const authStorageKey = () => (sb?.auth as unknown as { storageKey?: string })?.storageKey || Object.keys(localStorage).find(k => /^sb-.+-auth-token$/.test(k)) || "";

/** Decide whose notes to open before anything renders. Reads the saved sign-in without waiting for the network. */
export async function bootOwner(): Promise<string | null> {
  if (!sb) return null;
  const authInUrl = /access_token=|refresh_token=|[?&]code=|error_description=/.test(location.hash + location.search);
  if (authInUrl) {
    const { data } = await sb.auth.getSession(); // finishes a magic-link sign-in
    return data.session?.user.id ?? null;
  }
  try {
    const key = authStorageKey();
    const raw = key ? localStorage.getItem(key) : null;
    const id = raw ? (JSON.parse(raw) as { user?: { id?: string } }).user?.id : null;
    return typeof id === "string" && /^[\w-]{8,64}$/.test(id) ? id : null;
  } catch { return null; }
}

/** Before LiveBoard kept one database per account, everything shared "liveboard". Move such a copy to its owner's database. */
export async function migrateLegacyShared() {
  const anon = openDb(ANON_DB);
  try {
    const meta = await anon.meta.get("meta");
    const owner = meta?.ownerId;
    if (!owner) return;
    await copyBetween(anon, dbNameFor(owner), { legacy: true });
    await anon.transaction("rw", [anon.notes, anon.markers, anon.courses, anon.outbox, anon.meta], async () => {
      await Promise.all([anon.notes.clear(), anon.markers.clear(), anon.courses.clear(), anon.outbox.clear()]);
      await anon.meta.put({ ...meta, ownerId: null, seeded: true, demoSeeded: true, demoVersion: 99, cursors: {}, lastPull: 0 } as Meta);
    });
  } finally { anon.close(); }
}

/** Copy records into another database and queue them for upload there. Copy first, delete after: a crash can duplicate, never lose. */
async function copyBetween(from: ReturnType<typeof openDb>, toName: string, opts: { legacy?: boolean; skipNotes?: Set<string> } = {}) {
  const to = openDb(toName);
  try {
    const skip = opts.skipNotes || new Set<string>();
    const notes = (await from.notes.toArray()).filter(n => !skip.has(n.id));
    const markers = (await from.markers.toArray()).filter(m => !skip.has(m.noteId));
    const courses = await from.courses.toArray();
    // the PDFs those notes show come along (no outbox entry: pdfSync.ts works out what to keep online)
    const fileIds = new Set(notes.map(n => n.pdf?.fileId).filter((x): x is string => !!x));
    const files = (await from.files.bulkGet([...fileIds])).filter((f): f is NonNullable<typeof f> => !!f);
    const now = Date.now();
    await to.transaction("rw", [to.notes, to.markers, to.courses, to.outbox, to.files], async () => {
      for (const f of files) if (!(await to.files.get(f.id))) await to.files.put(f);
      for (const [kind, rows] of [["courses", courses], ["notes", notes], ["markers", markers]] as const) {
        for (const r of rows as (Note | Marker | Course)[]) {
          const t = to[kind] as unknown as Dexie.Table<Note | Marker | Course, string>;
          const cur = await t.get(r.id);
          if (cur && cur.updatedAt >= r.updatedAt) continue;
          await t.put({ ...r, rev: opts.legacy ? undefined : cur?.rev });
          await to.outbox.put({ key: `${kind}:${r.id}`, kind, id: r.id, ver: r.updatedAt, at: now, legacy: opts.legacy });
        }
      }
    });
  } finally { to.close(); }
}

/** Notes made on this device while signed out, other than the untouched starter note. */
export async function signedOutNotes() {
  const anon = openDb(ANON_DB);
  try {
    const meta = await anon.meta.get("meta");
    if (state.owner && meta?.claimDeclined?.includes(state.owner)) return 0;
    const notes = await anon.notes.toArray();
    return notes.filter(n => !n.deleted && !(n.id === meta?.welcomeId && n.updatedAt - n.createdAt < 5000)).length;
  } finally { anon.close(); }
}
/** Move the signed-out notes into the signed-in account (or remember that they should stay separate). */
export async function claimSignedOutNotes(move: boolean) {
  if (!state.owner) return;
  const anon = openDb(ANON_DB);
  try {
    const meta = await anon.meta.get("meta");
    if (!move) { await anon.meta.put({ ...(meta as Meta), claimDeclined: [...new Set([...(meta?.claimDeclined || []), state.owner])] }); return; }
    const welcome = meta?.welcomeId ? await anon.notes.get(meta.welcomeId) : null;
    const skip = new Set<string>(welcome && welcome.updatedAt - welcome.createdAt < 5000 ? [welcome.id] : []);
    await copyBetween(anon, db.name, { skipNotes: skip });
    // what this device already asked or remembers comes along, so the account doesn't ask again
    if (meta?.courseAsked || meta?.lastPaper) await putLocalMeta({ courseAsked: state.meta.courseAsked || meta.courseAsked, lastPaper: state.meta.lastPaper || meta.lastPaper });
    await anon.transaction("rw", [anon.notes, anon.markers, anon.courses, anon.outbox, anon.files], async () => {
      await Promise.all([anon.notes.clear(), anon.markers.clear(), anon.courses.clear(), anon.outbox.clear(), anon.files.clear()]);
    });
  } finally { anon.close(); }
}

/* ---------- upload ---------- */
let suspended = false; // set while deleting the account's data: nothing may upload
export function push(): Promise<boolean> {
  if (pushing) return pushing.then(() => push()); // one upload at a time; queue another pass after it
  pushing = doPush().finally(() => { pushing = null; });
  return pushing;
}
const MAX_RECORD_BYTES = 1_900_000; // the server refuses records over about 2 MB

function statusLine() {
  const blocked = blockedCount(), waiting = pendingCount() - blocked;
  if (state.meta.erasedAt) return "This account's online copy was deleted · notes here are on this device only";
  if (blocked) return `${blocked} item${blocked === 1 ? "" : "s"} couldn't upload · open Settings`;
  return waiting ? "Syncing…" : null;
}

async function doPush(): Promise<boolean> {
  if (!canSync() || suspended) return false;
  if (!navigator.onLine) { setStatus(`Offline · ${pendingCount()} change${pendingCount() === 1 ? "" : "s"} saved on this device`); return false; }
  try {
    if (state.meta.gen === undefined && !(await checkGeneration())) return false;
    if (state.meta.erasedAt) { setStatus(statusLine()); return false; }
    const rows = (await outboxRows()).filter(o => !o.blocked);
    for (const kind of ["courses", "notes", "markers"] as const) {
      const items = rows.filter(r => r.kind === kind);
      for (let i = 0; i < items.length; i += 100) {
        if (suspended) return false;
        const batch = items.slice(i, i + 100).map(o => ({ o, rec: (state[kind] as Map<string, Note | Marker | Course>).get(o.id) })).filter(x => x.rec && x.rec.updatedAt === x.o.ver);
        const send: typeof batch = [];
        for (const x of batch) {
          const { rev: _rev, ...data } = x.rec!;
          if (JSON.stringify(data).length > MAX_RECORD_BYTES) await block(kind, x.rec!.id, x.o.ver, "too-large");
          else send.push(x);
        }
        if (!send.length) continue;
        const payload = send.map(({ o, rec }) => {
          const { rev, ...data } = rec!;
          return { id: rec!.id, base_rev: o.legacy ? null : rev ?? 0, data, updated_at: rec!.updatedAt, deleted: !!rec!.deleted };
        });
        const { data, error } = await sb!.rpc("push_rows", { p_kind: kind, p_rows: payload, p_gen: state.meta.gen });
        if (error) throw error;
        const results = Array.isArray(data) ? data as PushResult[] : [];
        if (results.some(r => r.status === "erased")) { await accountErased(); return false; }
        for (const { o, rec } of send) {
          const r = results.find(x => x.id === rec!.id);
          if (!r) continue; // no answer for this one: it stays queued
          if (r.status === "ok") await ack(kind, rec!.id, o.ver, r.rev);
          else if (r.status === "conflict" || r.status === "stale") await resolve(kind, rec!.id, r);
          else await block(kind, rec!.id, o.ver, "refused"); // never counted as saved
        }
      }
    }
    const meta = rows.find(r => r.kind === "meta");
    if (meta && !suspended) {
      const m = state.meta;
      const { data, error } = await sb!.rpc("push_profile", { p_data: { studyDays: m.studyDays, restoredDays: m.restoredDays || [], points: m.points, displayName: m.displayName, deadlines: m.deadlines || [], progress: m.progress || {} }, p_gen: m.gen });
      if (error) throw error;
      if ((data as { status?: string } | null)?.status === "erased") { await accountErased(); return false; }
      if ((data as { status?: string } | null)?.status === "ok") await ack("meta", "meta", meta.ver);
    }
    const left = pendingCount() - blockedCount();
    setStatus(statusLine());
    if (left > 0) schedulePush(800); else fileHooks.synced(false);
    return left === 0 && blockedCount() === 0;
  } catch (e) {
    console.warn("sync push failed", e);
    setStatus(`Sync paused · ${pendingCount()} change${pendingCount() === 1 ? "" : "s"} saved on this device`);
    schedulePush(15000);
    return false;
  }
}

interface PushResult { id: string; status: "ok" | "conflict" | "stale" | "invalid" | "erased"; rev: number; data?: unknown; deleted?: boolean }

/* ---------- the account's data generation ----------
   Deleting the account's online data bumps a server-side generation number. Uploads carry the generation they were
   made under, so a device that was offline during the deletion can't quietly put the deleted notes back. */
async function checkGeneration(): Promise<boolean> {
  const { data, error } = await sb!.rpc("sync_state");
  if (error || typeof (data as { gen?: unknown } | null)?.gen !== "number") { console.warn("sync_state", error); return false; }
  const gen = (data as { gen: number }).gen;
  await noteFiles(data);
  if (state.meta.gen === undefined) { await putLocalMeta({ gen }); return true; }
  if (gen !== state.meta.gen) { await accountErased(); return false; }
  return true;
}
export const sameGeneration = checkGeneration;
/** Whether the server can keep PDFs, and how much room there is. Silent until its migration has been run. */
async function noteFiles(data: unknown) {
  const f = (data as { files?: { used?: unknown; each?: unknown; student?: unknown } } | null)?.files;
  const files = f && [f.used, f.each, f.student].every(n => typeof n === "number" && n >= 0) ? { used: f.used as number, each: f.each as number, student: f.student as number } : null;
  if (JSON.stringify(files) === JSON.stringify(state.meta.files ?? null)) return;
  const first = files && !state.meta.files;
  await putLocalMeta({ files });
  // the day it's switched on, someone whose PDFs have only ever been here is told, as the privacy page promises
  if (first && [...state.notes.values()].some(n => !n.deleted && n.pdf)) notice("Your PDFs can now open on your other devices: LiveBoard keeps a private copy in your account.");
}
async function accountErased() {
  if (!state.meta.erasedAt) {
    await blockAll("erased");
    await putLocalMeta({ erasedAt: Date.now() });
    notice("This account's online notes were deleted from another device. The notes on this device are kept here only. Settings has options.");
  }
  setStatus(statusLine());
}
/** After a deletion elsewhere: upload everything on this device again, as the account's new online copy. */
export async function reuploadAfterErase() {
  const { data, error } = await sb!.rpc("sync_state");
  if (error) throw new Error("Couldn't reach the server. Try again when you're online.");
  await putLocalMeta({ gen: (data as { gen: number }).gen, erasedAt: null, cursors: {} });
  await requeueAll();
  await push();
}

/* ---------- conflicts: keep both sides, never drop either ----------
   Always resolved against the record as it is NOW (the student may have kept typing while the upload was in flight),
   never against the copy that was sent. Reading the latest copy and writing the result happen with no wait in between. */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const latest = <T extends Note | Marker | Course>(kind: Kind, id: string) => (state[kind] as Map<string, T>).get(id);

async function resolve(kind: Kind, id: string, r: PushResult) {
  const server = { ...(r.data as object), id, rev: r.rev, deleted: !!r.deleted } as Note | Marker | Course;
  const now0 = latest(kind, id);
  if (!now0) { await applyRemote(kind, [server], true); return; }

  if (kind === "markers") {
    const cur = latest<Marker>(kind, id)!;
    await putMarker({ ...mergeMarkers(cur, server as Marker), rev: Math.max(cur.rev || 0, r.rev) });
    return;
  }
  if (kind === "courses") {
    const cur = latest<Course>(kind, id)!;
    if (cur.updatedAt >= server.updatedAt || r.status === "conflict") await putCourse({ ...cur, rev: Math.max(cur.rev || 0, r.rev) });
    else await applyRemote(kind, [server], true);
    return;
  }
  // notes: this device's latest version stays in place; a different server version is kept as a copy
  const s = server as Note;
  const l0 = now0 as Note;
  if (l0.deleted && !s.deleted) { await applyRemote("notes", [s], true); notice(`“${s.title}” was edited on another device, so it was kept.`); return; }
  if (!s.deleted && !l0.deleted && (!same(l0.doc, s.doc) || l0.title !== s.title) && !same(s.doc, null)) {
    await conflictCopy(s, "from another device");
    notice(`“${l0.title}” changed on two devices. This device's version stayed; the other was saved as a copy.`);
  }
  const cur = latest<Note>("notes", id)!; // re-read: the copy above took a moment, and typing may have continued
  await putNote({ ...cur, courseId: cur.courseId || s.courseId, rev: Math.max(cur.rev || 0, r.rev) }, true);
}

/** Save one side of a conflict as its own note. Its markers stay with the original, so the copy holds plain text. */
async function conflictCopy(src: Note, label: string) {
  const t = Date.now();
  await putNote({ ...src, id: uid(), title: `${src.title} (${label})`.slice(0, 140), doc: stripMarkers(src.doc), html: src.doc ? null : src.html, conflictOf: src.id, rev: undefined, createdAt: t, openedAt: t, updatedAt: t, deleted: false });
}
/** Day counts from the server, kept only if they look right (a day key, three whole numbers). */
export function cleanProgress(v: unknown): Record<string, DayProgress> {
  const out: Record<string, DayProgress> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const n = (x: unknown, cap: number) => typeof x === "number" && isFinite(x) ? Math.max(0, Math.min(cap, Math.floor(x))) : 0;
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(k) || !d || typeof d !== "object") continue;
    const o = d as Record<string, unknown>;
    out[k] = { got: n(o.got, 999), again: n(o.again, 999), mins: n(o.mins, 1440) };
  }
  return out;
}
export function mergeProgress(mine: Record<string, DayProgress> | undefined, theirs: unknown): Record<string, DayProgress> {
  const a = cleanProgress(mine), b = cleanProgress(theirs), out: Record<string, DayProgress> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] || { got: 0, again: 0, mins: 0 }, y = b[k] || { got: 0, again: 0, mins: 0 };
    out[k] = { got: Math.max(x.got, y.got), again: Math.max(x.again, y.again), mins: Math.max(x.mins, y.mins) };
  }
  const keep = Object.keys(out).sort().slice(-120);
  return Object.fromEntries(keep.map(k => [k, out[k]]));
}
const sameProgress = (a: Record<string, DayProgress>, b: Record<string, DayProgress>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

export function stripMarkers(doc: unknown): unknown {
  if (!doc || typeof doc !== "object") return doc;
  const walk = (n: { type?: string; content?: unknown[]; marks?: { type: string }[] }): unknown[] => {
    if (n.type === "pin") return [];
    const kids = Array.isArray(n.content) ? n.content.flatMap(c => walk(c as typeof n)) : undefined;
    if (n.type === "markerOutput") return kids || [];
    const out: Record<string, unknown> = { ...n };
    if (kids) out.content = kids;
    if (n.marks) out.marks = n.marks.filter(m => m.type !== "marker");
    return [out];
  };
  return walk(doc as never)[0] ?? null;
}

/** Two devices changed one marker: keep every message, answer and written version from both. */
export function mergeMarkers(a: Marker, b: Marker): Marker {
  const newer = a.updatedAt >= b.updatedAt ? a : b;
  const seen = new Set<string>();
  const thread: ThreadMsg[] = [...a.thread, ...b.thread].filter(t => { const k = `${t.role}|${t.at}|${t.text}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((x, y) => x.at - y.at);
  const outputs: Marker["outputs"] = {};
  for (const src of [a.outputs || {}, b.outputs || {}]) for (const [oid, list] of Object.entries(src)) {
    const all = [...(outputs[oid] || []), ...list];
    const uniq = new Map(all.map(v => [`${v.at}|${v.text}`, v]));
    outputs[oid] = [...uniq.values()].sort((x, y) => x.at - y.at).slice(-12);
  }
  const draft = a.draft && b.draft && a.draft !== b.draft ? `${newer.draft}\n\n${newer === a ? b.draft : a.draft}` : a.draft || b.draft;
  const ja=a.journeyDraft, jb=b.journeyDraft;
  let journeyDraft = !ja ? jb : !jb ? ja : ja.at >= jb.at ? ja : jb;
  // Keep both unfinished explanations on a real concurrent conflict. A newer clear stays cleared.
  if(ja && jb && ja.before+ja.after && jb.before+jb.after && (ja.before!==jb.before || ja.after!==jb.after)) {
    const combine=(x:string,y:string)=>x===y?x:[x,y].filter(Boolean).join("\n\n— From another device —\n\n");
    journeyDraft={before:combine(ja.before,jb.before),after:combine(ja.after,jb.after),at:Math.max(ja.at,jb.at)};
  }
  return { ...newer, thread, outputs, draft, journeyDraft, links: [...new Set([...(a.links || []), ...(b.links || [])])], deleted: !!(a.deleted && b.deleted), mastery: newer.mastery, due: newer.due };
}

/* ---------- download ---------- */
export async function pull(): Promise<boolean> {
  if (!canSync()) return false;
  try {
    if (!(await checkGeneration())) { setStatus(statusLine()); return false; }
    const cursors = { ...(state.meta.cursors || {}) };
    for (const kind of ["courses", "notes", "markers"] as const) {
      for (;;) {
        const since = cursors[kind] || 0;
        const { data, error } = await sb!.from(kind).select("id, data, rev, seq, deleted").gt("seq", since).order("seq").limit(500);
        if (error) throw error;
        if (!data?.length) break;
        const rows = data.filter(r => r.data && typeof r.data === "object").map(r => ({ ...(r.data as object), id: r.id, rev: r.rev, deleted: !!r.deleted }) as Note | Marker | Course);
        await applyRemote(kind, rows);
        cursors[kind] = Math.max(since, ...data.map(r => Number(r.seq) || 0));
        await putLocalMeta({ cursors });
        if (data.length < 500) break;
      }
    }
    const { data: prof } = await sb!.from("profiles").select("data").maybeSingle();
    if (prof?.data) {
      const d = prof.data as { studyDays?: unknown; restoredDays?: unknown; points?: unknown; displayName?: unknown; deadlines?: unknown; progress?: unknown };
      // deadlines merge one by one (newest copy of each wins); if this device holds anything newer, it goes back up
      const mine = state.meta.deadlines || [], theirs = mergeDeadlines([], cleanDeadlines(d.deadlines)), merged = mergeDeadlines(mine, theirs);
      if (!sameDeadlines(merged, theirs)) await putMeta({ deadlines: merged });
      else if (!sameDeadlines(merged, mine)) await applyRemoteMeta({ deadlines: merged });
      await applyRemoteMeta({
        studyDays: [...new Set([...state.meta.studyDays, ...(Array.isArray(d.studyDays) ? d.studyDays.filter(x => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x)) : [])])],
        restoredDays: [...new Set([...(state.meta.restoredDays || []), ...(Array.isArray(d.restoredDays) ? d.restoredDays.filter(x => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x)) : [])])].sort().slice(-400),
        points: Math.max(state.meta.points, Number(d.points) || 0),
        displayName: state.meta.displayName || (typeof d.displayName === "string" ? d.displayName.slice(0, 40) : "")
      });
      // the day counts: each device adds its own, so the larger of each count wins; if this device knows more, it goes up
      const days = mergeProgress(state.meta.progress, d.progress);
      if (!sameProgress(days, cleanProgress(d.progress))) await putMeta({ progress: days });
      else if (!sameProgress(days, state.meta.progress || {})) await applyRemoteMeta({ progress: days });
    }
    setStatus(statusLine());
    fileHooks.synced(true);
    return true;
  } catch (e) {
    console.warn("sync pull failed", e);
    setStatus("Sync paused · retrying");
    return false;
  }
}

/* ---------- sign-in state ---------- */
interface Hooks { beforeSwitch: () => Promise<void> | void; notice: (msg: string) => void }
let hooks: Hooks = { beforeSwitch: () => {}, notice: () => {} };
let switching = false;

/** Leave cleanly, then reopen as `owner`. Reloading guarantees the editor, in-flight AI and caches from the old account are gone. */
async function switchTo(owner: string | null) {
  if (switching || owner === state.owner) return;
  switching = true;
  try { await hooks.beforeSwitch(); } catch (e) { console.warn(e); }
  location.reload();
}

/** Resolves after the first download, with whether it worked (false when offline or signed out). */
export async function initSync(h: Hooks): Promise<boolean> {
  hooks = h;
  notice = h.notice;
  if (!sb) { known(); return false; }
  let got: Awaited<ReturnType<NonNullable<typeof sb>["auth"]["getSession"]>>;
  try { got = await sb.auth.getSession(); } catch (e) { known(); throw e; }
  const { data, error } = got;
  session = data.session;
  known();
  // A sign-in or sign-out that happened elsewhere (another tab, or a session that expired while closed)
  if (!error && (session?.user.id ?? null) !== state.owner) {
    if (session || navigator.onLine) { await switchTo(session?.user.id ?? null); return false; }
  }
  sb.auth.onAuthStateChange((event, s) => {
    session = s;
    if (event === "SIGNED_OUT") { void switchTo(null); return; }
    if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && s && s.user.id !== state.owner) { void switchTo(s.user.id); return; }
  });
  void keepAgreement();
  addEventListener("online", () => { void keepAgreement(); void pull().then(push); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void pull(); else void push(); });
  addEventListener("pagehide", () => { void push(); });
  if (!canSync()) return false;
  const ok = await pull();
  void push();
  return ok;
}

/** The version of the Terms and Privacy Policy someone agrees to at sign-in (public/terms.html, public/privacy.html). */
export const TERMS_VERSION = "2026-12-25";
const agreement = () => ({ terms_version: TERMS_VERSION, terms_agreed_at: new Date().toISOString(), age_13_plus: true });
const MUST_AGREE = "Tick the box to say you're 13 or older and agree to the Terms and Privacy Policy.";
export async function signIn(email: string, agreed = false) {
  if (!sb) throw new Error("Accounts aren't set up on this server yet.");
  if (!agreed) throw new Error(MUST_AGREE);
  // kept with a new account (Supabase stores `data` as the user's metadata when it creates them): when they agreed, and to which version
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin, data: agreement() } });
  if (error) throw new Error(/rate|seconds/i.test(error.message) ? "Too many sign-in emails just now. Wait a minute and try again." : error.message);
}
/** The email also carries a code (6 to 8 digits, set in Supabase). Typing it signs in right here, which matters on iPad: links open in Safari,
    not in the app added to the home screen (which keeps its own storage). */
export async function verifyCode(email: string, code: string) {
  if (!sb) throw new Error("Accounts aren't set up on this server yet.");
  const { error } = await sb.auth.verifyOtp({ email, token: code.replace(/\s/g, ""), type: "email" });
  if (error) throw new Error(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Ask for a new email." : error.message);
  // the SIGNED_IN event reopens LiveBoard as this account
}

/* ---------- Sign in with Google ----------
   Supabase's own Google sign-in, as a whole-page trip there and back (a popup can't get back into an app added to the
   home screen). The button shows only while the project has Google turned on, which Supabase says publicly. Someone who
   used the emailed code before and picks the same address at Google gets the same account: Supabase links them. */
const GOOGLE_KEY = "lb-google", AGREED_KEY = "lb-agreed";
/** What this device last heard, so the button is there at once the next time. */
export const googleKnown = () => { try { return localStorage.getItem(GOOGLE_KEY) === "1"; } catch { return false; } };
/** Asks Supabase whether Google sign-in is on. Unreachable: whatever was heard last. */
export async function googleOn(): Promise<boolean> {
  if (!sb || !URL_ || !KEY) return false;
  try {
    const r = await fetch(`${URL_}/auth/v1/settings`, { headers: { apikey: KEY }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return googleKnown();
    const on = ((await r.json()) as { external?: { google?: boolean } }).external?.google === true;
    try { if (on) localStorage.setItem(GOOGLE_KEY, "1"); else localStorage.removeItem(GOOGLE_KEY); } catch { /* storage blocked */ }
    return on;
  } catch { return googleKnown(); }
}
/** Leaves for Google. The page comes back signed in, as LiveBoard's front door. */
export async function signInWithGoogle(agreed = false) {
  if (!sb) throw new Error("Accounts aren't set up on this server yet.");
  if (!agreed) throw new Error(MUST_AGREE);
  if (!navigator.onLine) throw new Error("You're offline. Signing in needs a connection; your notes are saved here.");
  if (!(await googleOn())) throw new Error("Google sign-in isn't available right now. Use your email instead.");
  await hooks.beforeSwitch(); // the open note is saved before the page goes
  // no scopes asked for: Supabase's own are the email address and basic profile. No access to anything else at Google.
  const { data, error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } } });
  if (error || !data.url) throw new Error(error?.message || "Couldn't reach Google. Try again.");
  try { localStorage.setItem(AGREED_KEY, JSON.stringify(agreement())); } catch { /* storage blocked */ }
  location.assign(data.url);
}
/** An emailed sign-in carries the agreement with it; Google's can't, so it's added to the account once it's back. */
async function keepAgreement() {
  try {
    const kept = localStorage.getItem(AGREED_KEY);
    if (!kept || !sb || !session) return;
    if (!session.user.user_metadata?.terms_version) {
      const { error } = await sb.auth.updateUser({ data: JSON.parse(kept) as Record<string, unknown> });
      if (error) return; // tried again when next online or opened
    }
    localStorage.removeItem(AGREED_KEY);
  } catch (e) { console.warn("agreement", e); }
}

/**
  Delete everything this account stored online, and this device's copy of it.
  Order matters: stop all uploads and wait for any in flight, then delete on the server (which also bumps the account's
  generation, so other devices can't re-upload the deleted notes), then sign out WITHOUT uploading, then remove the local copy.
*/
export async function deleteAccountData() {
  if (!sb || !session || !state.owner) throw new Error("Sign in first.");
  suspended = true;
  clearTimeout(pushTimer);
  try {
    await hooks.beforeSwitch(); // saves the open note locally; nothing uploads while suspended
    if (pushing) await pushing.catch(() => undefined);
    // PDFs go first: they can only be deleted through Storage, and if that fails nothing else has been touched yet
    await fileHooks.stop();
    await noteFiles((await sb.rpc("sync_state")).data ?? { files: state.meta.files });
    await fileHooks.clear().catch(() => { throw new Error("Couldn't delete your PDFs online, so nothing was deleted. Try again in a moment."); });
    const { error } = await sb.rpc("delete_my_data");
    if (error) throw new Error("Couldn't delete your data: " + error.message);
    await fileHooks.clear().catch(e => console.warn("pdfs", e)); // one another device was sending at that moment
  } catch (e) { suspended = false; schedulePush(1000); throw e; }
  const name = db.name;
  const { error } = await sb.auth.signOut({ scope: "local" });
  if (error) { try { localStorage.removeItem(authStorageKey()); } catch { /* storage blocked */ } }
  session = null;
  switching = true;
  await deleteLocalDb(name);
}


/**
  Sign out of this device. Unsynced changes are never discarded: they stay in this account's database on the device and
  upload the next time this account signs in. Removing the device copy is only allowed once everything has uploaded.
*/
export async function signOut(opts: { removeDeviceCopy?: boolean } = {}) {
  if (!sb) return { unsynced: 0 };
  await hooks.beforeSwitch();
  clearTimeout(pushTimer);
  for (let i = 0; i < 3 && pendingCount() > blockedCount() && navigator.onLine; i++) await push();
  const unsynced = pendingCount();
  if (opts.removeDeviceCopy && unsynced) throw new Error(`${unsynced} change${unsynced === 1 ? " hasn't" : "s haven't"} uploaded yet, so this device's copy can't be removed. Connect to the internet and try again, or sign out without removing it.`);
  if (opts.removeDeviceCopy) await fileHooks.flush();
  const name = db.name;
  const { error } = await sb.auth.signOut({ scope: "local" });
  if (error) {
    // supabase-js keeps the session when it can't reach the server. Offline, forget it on this device anyway;
    // the student asked to sign out, and their changes are already safe in this account's local database.
    const offline = !navigator.onLine || /fetch|network|load failed/i.test(error.message);
    if (!offline) throw new Error("Couldn't sign out: " + error.message);
    try { localStorage.removeItem(authStorageKey()); } catch { /* storage blocked */ }
  }
  session = null;
  if (opts.removeDeviceCopy) await deleteLocalDb(name);
  switching = true;
  return { unsynced };
}


/* ---------- Classes and leaderboard ---------- */
export async function createClass(name: string, displayName: string) {
  if (!sb || !session) throw new Error("Sign in to create a class.");
  const { data, error } = await sb.rpc("create_class", { p_name: name, p_display: displayName });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) as { id: string; code: string };
}
export type ClassPreview = { name: string; kind: "study" | "teacher" | "crew"; teacher: string; students: number };
export type MyClass = { id: string; name: string; code: string; kind: "study" | "teacher"; teacher: string; students: number; courseId: string | null; shares: boolean; liveRoom: string | null; liveTitle: string | null };
/** What a class code leads to, before joining it (so a teacher's class can ask for consent first). Null: no such class. */
export async function classPreview(code: string): Promise<ClassPreview | null> {
  if (!sb || !session) throw new Error("Sign in to join a class.");
  const { data, error } = await sb.rpc("class_preview", { p_code: code.trim().toUpperCase() });
  if (error) throw new Error(error.message);
  const r = (Array.isArray(data) ? data[0] : data) as { name: string; kind: string; teacher_name: string | null; students: number } | undefined;
  return r ? { name: r.name, kind: r.kind === "teacher" ? "teacher" : r.kind === "crew" ? "crew" : "study", teacher: r.teacher_name || "", students: Number(r.students) || 0 } : null;
}
/** Joins a class and links one of this student's courses to it. A teacher's class only takes `share: true`: the
 *  teacher can then read that one course's notes and markers until the student leaves. */
export async function joinClass(code: string, displayName: string, courseId: string | null = null, share = false) {
  if (!sb || !session) throw new Error("Sign in to join a class.");
  const { data, error } = await sb.rpc("join_class", { p_code: code.trim().toUpperCase(), p_display: displayName, p_course: courseId, p_share: share });
  if (error) throw new Error(/not found/i.test(error.message) ? "No class has that code." : error.message);
  return (Array.isArray(data) ? data[0] : data) as { id: string; name: string; code: string; kind: string };
}
export async function leaveClass(classId: string) {
  if (!sb || !session) throw new Error("Sign in first.");
  const { error } = await sb.rpc("leave_class", { p_class: classId });
  if (error) throw new Error(error.message);
}
export type ClassPing = { type: "live"; classId: string; room: string; title: string } | { type: "ended"; classId: string };
/** Tells `cb` the moment a teacher starts (or stops) a live lesson for one of this account's classes. It's pushed by
 *  Supabase Realtime from the class_pings table, which row level security limits to the class's members; nothing
 *  asks the server on a timer. Returns a function that stops listening. */
export function subscribeClassPings(cb: (p: ClassPing) => void): () => void {
  if (!sb || !session) return () => {};
  const client = sb;
  const ch = client.channel("class-pings").on("postgres_changes", { event: "*", schema: "public", table: "class_pings" }, (p: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
    if (p.eventType === "DELETE") { if (p.old?.class_id) cb({ type: "ended", classId: String(p.old.class_id) }); }
    else if (p.new?.class_id && p.new.room) cb({ type: "live", classId: String(p.new.class_id), room: String(p.new.room), title: String(p.new.title || "") });
  }).subscribe();
  return () => { void client.removeChannel(ch); };
}

/** Sends the Feedback form (send_feedback in supabase/schema.sql). Throws with a message to show when it can't. */
export async function sendFeedback(answers: Record<string, string>, app: string): Promise<void> {
  if (!sb) throw new Error("This copy of LiveBoard can't send feedback.");
  // signed in, it's filed under the account; otherwise under a random id this device keeps (no name, no email)
  const { error } = await sb.rpc("send_feedback", { p_answers: answers, p_app: app, p_device: session ? null : deviceId() });
  if (error) throw new Error(/sign in/i.test(error.message) ? "Sign in to send feedback." : error.message || "Couldn't send. Try again in a moment.");
}
/** The classes this account is in, with any live lesson running for each. Null when signed out or unreachable. */
export async function myClasses(): Promise<MyClass[] | null> {
  if (!sb || !session) return null;
  const { data, error } = await sb.rpc("my_classes");
  if (error) { console.warn(error); return null; }
  return ((data || []) as Record<string, unknown>[]).map(r => ({
    id: String(r.id), name: String(r.name || ""), code: String(r.code || ""), kind: r.kind === "teacher" ? "teacher" : "study", teacher: String(r.teacher_name || ""),
    students: Number(r.students) || 0, courseId: (r.course_id as string) || null, shares: !!r.shares, liveRoom: (r.live_room as string) || null, liveTitle: (r.live_title as string) || null
  }));
}
export async function leaderboard(classId: string) {
  if (!sb || !session) return null;
  const { data, error } = await sb.rpc("class_leaderboard", { p_class: classId });
  if (error) { console.warn(error); return null; }
  return data as { display_name: string; points: number; is_me: boolean }[];
}
/** The server decides the points and counts each marker once a day. */
export async function logRecall(classId: string | null | undefined, markerId: string, got: boolean) {
  if (!sb || !session || !classId) return;
  const { error } = await sb.rpc("log_recall", { p_class: classId, p_marker: markerId, p_got: got });
  if (error) console.warn(error);
}

/* ---------- parents (supabase/schema.sql, "Parents") ----------
   A student allows a parent to follow their progress: counts and days only, never notes, marker text or grades. */
export type ParentLink = { id: string; parent_name: string; parent_email: string | null; status: "open" | "asked" | "active"; started_by: "student" | "parent"; code: string | null; expires_at: string | null };
export type ChildLink = { id: string; name: string; status: "asked" | "active" };
export type ParentSubject = { name: string; color: string; unsure: number; getting: number; mastered: number; total: number; stuck?: number; behind?: number; fresh?: number; questions?: number };
/** One marker as a parent sees it: its subject, which note it's in (a number, never the note), type, how well it's known, when, and whether it's up for review. */
export type ParentStar = { s: number; m: number; at: number; n?: number; t?: string; d?: boolean };
export type ParentProgress = { name: string; studyDays: string[]; days: Record<string, DayProgress>; subjects: ParentSubject[]; stars: ParentStar[] };
const call = async <T>(fn: string, args: Record<string, unknown> = {}, what = "Parents"): Promise<T> => {
  if (!sb) throw new Error("This needs an account, which isn't set up in this version.");
  const { data, error } = await sb.rpc(fn, args);
  // the database hasn't had this version's schema run yet: say so plainly instead of a server error
  if (error) throw new Error(error.code === "PGRST202" || /Could not find the function/i.test(error.message) ? `${what} aren't switched on for this server yet. Try again soon.` : error.message);
  return data as T;
};
export const parentInvite = async () => ((await call<{ code: string; expires_at: string }[]>("parent_invite")) || [])[0];
export const myParents = () => call<ParentLink[]>("my_parents").then(r => r || []);
export const parentAnswer = (id: string, allow: boolean) => call<null>("parent_answer", { p_id: id, p_allow: allow });
export const parentUnlink = (id: string) => call<null>("parent_unlink", { p_id: id });
export const parentRedeem = (code: string, name: string) => call<string>("parent_redeem", { p_code: code, p_name: name });
export const parentRequest = (email: string, name: string) => call<string>("parent_request", { p_email: email, p_name: name });
export const myStudents = () => call<ChildLink[]>("my_students").then(r => r || []);
export const parentProgress = (id: string) => call<ParentProgress>("parent_progress", { p_id: id });

/* ---------- classmate challenges (supabase/schema.sql, "Classmate challenges and the study crew") ----------
   Two people in the same class play the same questions, live or one after the other, and compare scores. */
/** Someone you share a class or a crew with (kind "crew": a friend group from an invite link; ownerId: whose it is). */
export type Classmate = { classId: string; className: string; userId: string; name: string; pages: number; markers: number; mastered: number; sharesMap?: boolean; kind?: "study" | "teacher" | "crew"; ownerId?: string };
/** One marker on a classmate's shared map: what it marks, where and when. Never how well they know it. */
export type MapMark = { id: string; noteId: string; noteTitle: string; text: string; type: MarkerType; at: number; links: string[] };
export type MapShare = { classId: string; className: string; linked: boolean; on: boolean };
export type ChallengeQ = { q: string; a: string; choices: string[]; from?: string };
/** What a challenge is played as: a Quiz Duel, or one of the Pro review games (src/pro/games.ts). */
export type ChallengeGame = "quiz" | "siege" | "fleet" | "rush" | "summit" | "pairup";
export const CHALLENGE_GAMES: ChallengeGame[] = ["quiz", "siege", "fleet", "rush", "summit", "pairup"];
export type Challenge = { id: string; classId: string; game: ChallengeGame; live: boolean; title: string; mine: boolean; them: string; questions: ChallengeQ[];
  myScore: number | null; myRight: number | null; myDetail: number[] | null; theirScore: number | null; theirRight: number | null; theirDetail: number[] | null;
  declined: boolean; createdAt: number; finishedAt: number | null };
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const pts = (v: unknown) => (Array.isArray(v) ? v.map(Number) : null);
const asChallenge = (r: Record<string, unknown>): Challenge => ({
  id: String(r.id), classId: String(r.class_id), game: CHALLENGE_GAMES.includes(r.game as ChallengeGame) ? (r.game as ChallengeGame) : "quiz", live: !!r.live, title: String(r.title || ""), mine: !!r.mine, them: String(r.them || "Classmate"),
  questions: Array.isArray(r.questions) ? (r.questions as ChallengeQ[]) : [], myScore: num(r.my_score), myRight: num(r.my_right), myDetail: pts(r.my_detail),
  theirScore: num(r.their_score), theirRight: num(r.their_right), theirDetail: pts(r.their_detail), declined: !!r.declined,
  createdAt: Date.parse(String(r.created_at)) || Date.now(), finishedAt: r.finished_at ? Date.parse(String(r.finished_at)) : null
});
/** Everyone you share a class or crew with, and the pages and markers they finished since `since` (ms): in the course they
 *  linked to a class, in every course in a crew. */
export const classMates = (since: number) => call<Record<string, unknown>[]>("class_mates", { p_since: Math.round(since) }, "Challenges").then(rows => (rows || []).map(r => ({
  classId: String(r.class_id), className: String(r.class_name || ""), userId: String(r.user_id), name: String(r.display_name || "Classmate"),
  pages: Number(r.pages) || 0, markers: Number(r.markers) || 0, mastered: Number(r.mastered) || 0, sharesMap: !!r.shares_map,
  kind: r.class_kind === "crew" ? "crew" : r.class_kind === "teacher" ? "teacher" : "study", ownerId: r.class_owner ? String(r.class_owner) : undefined
} as Classmate)));
/** Your crew's invite: the crew's id and the code that goes in your link (the crew is made the first time). */
export const crewInvite = (displayName: string) => call<{ id: string; code: string }[]>("crew_invite", { p_display: displayName }, "Crews").then(r => (r || [])[0] || null);
/** Takes someone out of your crew, or (with your own id) takes you out of theirs. */
export const crewRemove = (classId: string, userId: string) => call<null>("crew_remove", { p_class: classId, p_user: userId }, "Crews");
const MARK_TYPES: MarkerType[] = ["note", "question", "explain", "math", "visual", "link", "reminder"];
/** A classmate's marker map, when they share it with this class (supabase/schema.sql, classmate_map). */
export const classmateMap = (classId: string, userId: string) => call<Record<string, unknown>[]>("classmate_map", { p_class: classId, p_user: userId }, "Classmates").then(rows => (rows || []).map((r): MapMark => ({
  id: String(r.marker_id), noteId: String(r.note_id), noteTitle: String(r.note_title || ""), text: String(r.marker_text || ""),
  type: MARK_TYPES.includes(r.marker_type as MarkerType) ? (r.marker_type as MarkerType) : "note", at: Number(r.placed_at) || 0, links: Array.isArray(r.linked_to) ? r.linked_to.map(String) : []
})));
export const myMapSharing = () => call<Record<string, unknown>[]>("my_map_sharing", {}, "Classmates").then(rows => (rows || []).map((r): MapShare => ({ classId: String(r.class_id), className: String(r.class_name || ""), linked: !!r.linked, on: !!r.shares_map })));
export const setMapSharing = (classId: string, on: boolean) => call<boolean>("set_map_sharing", { p_class: classId, p_on: on }, "Classmates");
export const sendChallenge = (classId: string, to: string, live: boolean, title: string, questions: ChallengeQ[], game: ChallengeGame = "quiz") =>
  call<string>("challenge_send", { p_class: classId, p_to: to, p_live: live, p_title: title, p_questions: questions, p_game: game }, "Challenges");
export const myChallenges = () => call<Record<string, unknown>[]>("my_challenges", {}, "Challenges").then(rows => (rows || []).map(asChallenge));
export const finishChallenge = (id: string, score: number, right: number, detail: number[]) =>
  call<{ my_score: number; their_score: number | null }[]>("challenge_finish", { p_id: id, p_score: score, p_right: right, p_detail: detail }, "Challenges").then(r => (r || [])[0] || null);
export const declineChallenge = (id: string) => call<null>("challenge_decline", { p_id: id }, "Challenges");
let challengeSubs = 0;
/** A challenge sent to you, or one of yours being played or turned down (row level security sends only your own). */
export function subscribeChallenges(cb: (id: string, kind: "new" | "changed") => void): () => void {
  if (!sb || !session) return () => {};
  const client = sb;
  // each listener gets its own channel: asking again for a name already subscribed hands back that channel, which can't take more
  const ch = client.channel(`challenges-${++challengeSubs}`).on("postgres_changes", { event: "*", schema: "public", table: "challenges" }, (p: { eventType: string; new: Record<string, unknown> }) => {
    if (p.new?.id) cb(String(p.new.id), p.eventType === "INSERT" ? "new" : "changed");
  }).subscribe();
  return () => { void client.removeChannel(ch); };
}
/** A live duel's channel: both players send what they do (joined, answered, their score in a game, a streak that hits the
    other's game, finished, left) and hear the other's. Nothing is stored. */
export function duelChannel(id: string, onMsg: (event: string, payload: Record<string, unknown>) => void) {
  if (!sb || !session) return null;
  const client = sb;
  let up = false, gone = false, ch: ReturnType<typeof client.channel> | null = null;
  const open = () => {
    if (gone) return;
    const c = ch = client.channel(`duel:${id}`, { config: { broadcast: { self: false } } });
    for (const ev of ["hi", "go", "ans", "st", "atk", "done", "bye"]) c.on("broadcast", { event: ev }, (m: { payload?: Record<string, unknown> }) => onMsg(ev, m.payload || {}));
    c.subscribe(status => { up = status === "SUBSCRIBED"; if (up) onMsg("joined", {}); });
  };
  // a channel of the same name still closing (you left this duel a moment ago) would be handed back, and can't take new
  // listeners: wait for it to go
  const old = client.getChannels().find(c => c.topic === `realtime:duel:${id}`);
  if (old) void client.removeChannel(old).finally(open); else open();
  return {
    send: (event: string, payload: Record<string, unknown> = {}) => { if (up && ch) void ch.send({ type: "broadcast", event, payload }); },
    leave: () => { gone = true; up = false; if (ch) void client.removeChannel(ch); }
  };
}
