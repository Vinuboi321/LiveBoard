import { fileHash } from "./pdf";
import { db, dropFileIfUnused, getFile, putFile, state } from "./store";
import { fileHooks, pull, sameGeneration, sb, storageUrl, syncReady } from "./sync";
import type { NotePdf } from "./types";

/*
  Imported PDFs on every device (supabase/migrations/20261224_pdf_files.sql). Signed in, a PDF is copied to the student's
  own private folder once its note has synced, and another device fetches it when the note is opened. Nobody else can read
  it. It all waits on the server saying it can keep files (`files` in sync_state): until then, signed out, or over the
  limits, a PDF stays on the device that imported it.

  What should be online is worked out, not queued: every PDF a live note shows, and nothing else. So a note deleted on a
  plane, or on another device, loses its file at the next sync without any list to keep in step.
*/
const BUCKET = "pdfs";
const RELIST = 10 * 60_000;
export const filesOn = () => !!(sb && state.owner && state.meta?.files);
const path = (id: string) => `${state.owner}/${id}.pdf`;
const live = () => new Set([...state.notes.values()].filter(n => !n.deleted && n.pdf?.fileId).map(n => n.pdf!.fileId));

/** One sentence for a PDF just imported: where it will be. */
export function whereItLives(id: string, size: number) {
  const f = state.meta.files;
  if (!filesOn() || !f) return "The PDF stays on this device; your markers sync.";
  if (online?.has(id)) return "Your other devices get it too.";
  if (size > f.each) return `It's over ${Math.round(f.each / 1048576)} MB, so the PDF stays on this device; your markers sync.`;
  if (f.used + size > f.student) return "Your account has no room left for PDFs, so this one stays on this device; your markers sync.";
  return "Your other devices get it too.";
}

/* ---------- keeping the student's folder in step ---------- */
let online: Set<string> | null = null, listed = 0; // what's in the folder, as last seen
const refused = new Set<string>(); // the server said no; not asked again until the app is next opened
let running: Promise<void> | null = null, stopping: AbortController | null = null, timer = 0, again = false;

/** Mobile data, or a browser asked to save data. Where a browser can't tell, it counts as Wi-Fi. */
const metered = () => { const c = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection; return !!c && (c.saveData === true || c.type === "cellular"); };

/** After a sync: a little later, and when the page is idle, so it never competes with the student. */
export function soon(ms = 1500) {
  if (!filesOn()) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => { const go = () => void run(); if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 5000 }); else go(); /* Safari has none */ }, ms);
}
function run() {
  if (running) { again = true; return running; }
  stopping = new AbortController();
  running = step(stopping.signal).catch(e => console.warn("pdf sync", e)).finally(() => { running = null; if (again) { again = false; soon(); } });
  return running;
}

async function step(stop: AbortSignal) {
  const ok = () => filesOn() && syncReady() && navigator.onLine && !state.meta.erasedAt && !stop.aborted;
  if (!ok()) return;
  const known = [...state.notes.values()].filter(n => n.pdf?.fileId);
  if (!known.length) return;
  if (!online || Date.now() - listed > RELIST) { online = await list(); listed = Date.now(); }
  // A file is only taken once its note is on the server, so pulling after the list shows the note of anything in it.
  // What still has no note was deleted with it.
  if ([...online].some(id => !live().has(id)) && await pull() && ok()) {
    const keep = live(), gone = [...online].filter(id => !keep.has(id));
    if (gone.length) { await remove(gone); gone.forEach(id => online!.delete(id)); await sameGeneration(); }
  }
  const mine = live();
  for (const n of known) if (n.deleted && !mine.has(n.pdf!.fileId)) { const f = await getFile(n.pdf!.fileId); if (f && Date.now() - f.at > 36e5) await dropFileIfUnused(f.id); } // deleted on another device
  if (metered()) return;
  const here = new Set(await db.files.toCollection().primaryKeys());
  for (const id of mine) {
    if (!ok()) return;
    if (online.has(id) || !here.has(id) || refused.has(id) || [...state.notes.values()].some(n => n.pdf?.fileId === id && state.pending.has(`notes:${n.id}`))) continue;
    const f = await getFile(id), room = state.meta.files;
    if (!f || !room || f.size > room.each || room.used + f.size > room.student) continue;
    const said = await send(id, f.bytes, stop);
    if (said === "later") return;
    if (said === "no") { refused.add(id); continue; }
    online.add(id);
    if (!(await sameGeneration())) { await remove([id]); return; } // the account's data was deleted while this was going up
    if (!live().has(id)) again = true;
  }
}

async function headers() {
  const token = (await sb!.auth.getSession()).data.session?.access_token;
  if (!token) throw new Error("not signed in");
  return { apikey: storageUrl!.key, authorization: `Bearer ${token}` };
}
async function send(id: string, bytes: Blob, signal: AbortSignal): Promise<"ok" | "no" | "later"> {
  try {
    const body = await bytes.arrayBuffer();
    if ((await fileHash(body)) !== id) return "no"; // a damaged copy here must not become everyone's
    const r = await fetch(`${storageUrl!.url}/object/${BUCKET}/${path(id)}`, { method: "POST", signal, headers: { ...(await headers()), "content-type": "application/pdf", "x-upsert": "false", "cache-control": "max-age=31536000" }, body });
    if (r.ok) return "ok";
    const code = Number(((await r.json().catch(() => null)) as { statusCode?: string } | null)?.statusCode) || r.status; // Storage wraps its own code in a 400
    return code === 409 ? "ok" : code === 401 || code === 429 || code >= 500 ? "later" : "no";
  } catch { return "later"; }
}
async function list(): Promise<Set<string>> {
  const { data, error } = await sb!.storage.from(BUCKET).list(state.owner!, { limit: 1000 });
  if (error) throw error;
  return new Set((data || []).map(f => f.name.replace(/\.pdf$/, "")).filter(n => /^pdf_[0-9a-f]+$/.test(n)));
}
async function remove(ids: string[]) {
  const { error } = await sb!.storage.from(BUCKET).remove(ids.map(path));
  if (error) throw error;
}

fileHooks.synced = pulled => { soon(); if (pulled) dispatchEvent(new Event("lb-pdfs")); };
/** Before this device's copy is removed: one last go at sending what isn't online yet. */
fileHooks.flush = async () => { clearTimeout(timer); await Promise.race([run(), new Promise(r => setTimeout(r, 20_000))]); };
/** Before the account's data is deleted: nothing more goes up. */
fileHooks.stop = async () => { clearTimeout(timer); again = false; stopping?.abort(); await running; again = false; };
/** Every file in the student's folder, checked by looking again. */
fileHooks.clear = async () => {
  if (!filesOn()) return;
  for (let i = 0; i < 5; i++) { const ids = [...await list()]; online = new Set(); if (!ids.length) return; await remove(ids); }
  throw new Error("some files are still there");
};

/* ---------- fetching one on another device ---------- */
export type Got = "ok" | "offline" | "none" | "failed";
const getting = new Map<string, { done: Promise<Got>; tell: Set<(part: number) => void> }>();
/** Bring a note's PDF to this device. `tell` hears how much has arrived, 0 to 1. */
export function fetchPdf(pdf: NotePdf, tell: (part: number) => void): Promise<Got> {
  let g = getting.get(pdf.fileId);
  if (!g) {
    const listeners = new Set<(part: number) => void>();
    g = { tell: listeners, done: bring(pdf, part => listeners.forEach(fn => fn(part))).finally(() => getting.delete(pdf.fileId)) };
    getting.set(pdf.fileId, g);
  }
  g.tell.add(tell);
  return g.done;
}
async function bring(pdf: NotePdf, tell: (part: number) => void): Promise<Got> {
  if (!navigator.onLine) return "offline";
  try {
    const r = await fetch(`${storageUrl!.url}/object/authenticated/${BUCKET}/${path(pdf.fileId)}`, { headers: await headers() });
    if (!r.ok || !r.body) return r.status === 404 || r.status === 400 ? "none" : "failed";
    const total = Number(r.headers.get("content-length")) || 0, most = Math.max(state.meta.files?.each || 0, 52428800);
    const parts: Uint8Array[] = [], reader = r.body.getReader();
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > most) { void reader.cancel(); return "failed"; }
      parts.push(value);
      if (total) tell(Math.min(1, n / total));
    }
    const bytes = new Blob(parts as BlobPart[], { type: "application/pdf" });
    if ((await fileHash(await bytes.arrayBuffer())) !== pdf.fileId) { await remove([pdf.fileId]).catch(() => {}); return "failed"; } // not the file this note was made from: out it goes, so a device with the right one can send it again
    await putFile({ id: pdf.fileId, name: pdf.name, bytes, size: n, at: Date.now() });
    return "ok";
  } catch { return navigator.onLine ? "failed" : "offline"; }
}
