/* PowerPoint and Word files are zip folders of XML and pictures. This reads one without a library, a piece at a time:
   the list of contents first, then only the parts asked for, unpacked by the browser itself. The file is someone
   else's, so nothing it says about itself is trusted: every part is measured as it unpacks and stopped at a limit. */

/** A problem worth telling the student about, in words they can use. */
export class FileProblem extends Error {}

const DAMAGED = "That file couldn't be read. It may be damaged; open it in the app it was made in, save it again and import that.";
const HUGE = "That file unpacks to far more than a lecture should, so it wasn't opened. Save it as a PDF and import that instead.";
const MAX_ENTRIES = 12_000;
const MAX_LIST = 6 * 1024 * 1024; // bytes of contents list
const MAX_TOTAL = 500 * 1024 * 1024; // everything unpacked from one file, over the whole import
export const MAX_XML = 24 * 1024 * 1024;
export const MAX_PICTURE = 60 * 1024 * 1024;

interface Entry { method: number; size: number; at: number; locked: boolean }

export class Zip {
  private unpacked = 0;
  private constructor(private file: Blob, private entries: Map<string, Entry>) {}

  static async open(file: Blob): Promise<Zip> {
    if (typeof DecompressionStream === "undefined") throw new FileProblem("This browser is too old to open PowerPoint and Word files. Update it, or save the file as a PDF and import that.");
    // the contents list is at the end, before an optional comment of up to 64 KB
    const tailAt = Math.max(0, file.size - 65_557);
    const tail = await view(file, tailAt, file.size);
    let e = tail.byteLength - 22;
    while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new FileProblem(DAMAGED);
    let count = tail.getUint16(e + 10, true), len = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
    // very large files, and some exporters, keep the real numbers in a second record (zip64)
    if ((count === 0xffff || len === 0xffffffff || at === 0xffffffff) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
      const z = big(tail, e - 20 + 8);
      const r = await view(file, z, z + 56);
      if (r.byteLength < 56 || r.getUint32(0, true) !== 0x06064b50) throw new FileProblem(DAMAGED);
      count = big(r, 32); len = big(r, 40); at = big(r, 48);
    }
    if (count > MAX_ENTRIES || len > MAX_LIST) throw new FileProblem(HUGE);
    const list = await view(file, at, at + len);
    const entries = new Map<string, Entry>();
    const utf8 = new TextDecoder();
    for (let i = 0, p = 0; i < count; i++) {
      if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw new FileProblem(DAMAGED);
      const nameLen = list.getUint16(p + 28, true), extra = list.getUint16(p + 30, true), comment = list.getUint16(p + 32, true);
      let size = list.getUint32(p + 20, true), full = list.getUint32(p + 24, true), start = list.getUint32(p + 42, true);
      if (p + 46 + nameLen + extra > list.byteLength) throw new FileProblem(DAMAGED);
      const name = utf8.decode(new Uint8Array(list.buffer, p + 46, nameLen));
      for (let x = p + 46 + nameLen, end = x + extra; x + 4 <= end;) {
        const id = list.getUint16(x, true), n = list.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          const next = () => { if (q + 8 > end) throw new FileProblem(DAMAGED); const v = big(list, q); q += 8; return v; };
          if (full === 0xffffffff) full = next();
          if (size === 0xffffffff) size = next();
          if (start === 0xffffffff) start = next();
        }
        x += 4 + n;
      }
      entries.set(key(name), { method: list.getUint16(p + 10, true), size, at: start, locked: !!(list.getUint16(p + 8, true) & 1) });
      p += 46 + nameLen + extra + comment;
    }
    return new Zip(file, entries);
  }

  has(name: string) { return this.entries.has(key(name)); }

  /** One part, unpacked. Null when the file doesn't have it. */
  async bytes(name: string, limit: number): Promise<Uint8Array | null> {
    const e = this.entries.get(key(name));
    if (!e) return null;
    if (e.locked) throw new FileProblem("That file is password-protected. Open it, take the password off, save it and import that.");
    const head = await view(this.file, e.at, e.at + 30);
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new FileProblem(DAMAGED);
    const from = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const packed = this.file.slice(from, from + e.size);
    if (packed.size !== e.size || (e.method !== 0 && e.method !== 8)) throw new FileProblem(DAMAGED);
    const most = Math.min(limit, MAX_TOTAL - this.unpacked);
    const stream = e.method === 8 ? packed.stream().pipeThrough(new DecompressionStream("deflate-raw")) : packed.stream();
    const reader = stream.getReader(), chunks: Uint8Array[] = [];
    let n = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > most) { void reader.cancel().catch(() => {}); throw new FileProblem(HUGE); }
        chunks.push(value);
      }
    } catch (err) { throw err instanceof FileProblem ? err : new FileProblem(DAMAGED); }
    this.unpacked += n;
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.byteLength; }
    return out;
  }

  /** One XML part, parsed. Office never writes a DOCTYPE, which is what entity tricks need, so a part with one is refused. */
  async xml(name: string): Promise<Element | null> {
    const b = await this.bytes(name, MAX_XML);
    if (!b) return null;
    const wide = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : "utf-8";
    const text = new TextDecoder(wide).decode(b);
    if (/<!(DOCTYPE|ENTITY)/i.test(text)) throw new FileProblem(DAMAGED);
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new FileProblem(DAMAGED);
    return doc.documentElement;
  }
}

const key = (name: string) => name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
const big = (v: DataView, at: number) => v.getUint32(at, true) + v.getUint32(at + 4, true) * 2 ** 32;
async function view(f: Blob, from: number, to: number) { return new DataView(await f.slice(from, to).arrayBuffer()); }

/* ---------- finding things in the XML ----------
   By local name: the prefixes and even the namespaces differ between the two versions of the format Office can save. */
export const kids = (el: Element | null | undefined, name?: string) => el ? [...el.children].filter(c => !name || c.localName === name) : [];
export const kid = (el: Element | null | undefined, ...path: string[]): Element | undefined => {
  let cur: Element | undefined = el || undefined;
  for (const p of path) { if (!cur) return undefined; cur = [...cur.children].find(c => c.localName === p); }
  return cur;
};
export const all = (el: Element | null | undefined, name: string) => el ? [...el.getElementsByTagNameNS("*", name)] : [];
/** An attribute by local name, whatever its prefix. */
export const attr = (el: Element | null | undefined, name: string): string | null => {
  if (!el) return null;
  for (const a of el.attributes) if (a.localName === name) return a.value;
  return null;
};
/** An attribute that points at another part (r:id, r:embed), never a plain attribute of the same name. */
export const relId = (el: Element | null | undefined, name: string): string | null => {
  if (!el) return null;
  for (const a of el.attributes) if (a.localName === name && /relationships$/i.test(a.namespaceURI || "")) return a.value;
  return null;
};

export interface Rel { type: string; target: string; external: boolean }
/** What a part links to, by id. Targets are paths inside the file; a link to anywhere else is marked and never followed. */
export async function rels(zip: Zip, part: string): Promise<Map<string, Rel>> {
  const cut = part.lastIndexOf("/") + 1, dir = part.slice(0, cut);
  const root = await zip.xml(`${dir}_rels/${part.slice(cut)}.rels`);
  const out = new Map<string, Rel>();
  for (const r of kids(root, "Relationship")) {
    const id = r.getAttribute("Id"), target = r.getAttribute("Target") || "";
    if (!id) continue;
    out.set(id, { type: (r.getAttribute("Type") || "").split("/").pop() || "", target: join(dir, target), external: r.getAttribute("TargetMode") === "External" });
  }
  return out;
}
function join(dir: string, target: string) {
  let t = target.split("#")[0];
  try { t = decodeURIComponent(t); } catch { /* not encoded */ }
  const out: string[] = [];
  for (const s of (t.startsWith("/") ? t : dir + t).split("/")) { if (s === "..") out.pop(); else if (s && s !== ".") out.push(s); }
  return out.join("/");
}
