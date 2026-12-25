import { pencilNear, watch, type Verdict } from "./palm";
import { esc } from "../util";

/*
  A recorder for trying the Pencil on a real iPad: open the app with ?pencillog=1 and a small panel sits on the note.
  It notes what kind of event came, when, how big the contact was, how far it moved and what the app did with it, in
  memory only. It never notes where on the page something happened, any text, or any ink. Copy puts it on the clipboard.
*/
const MAX = 4000;
interface Row { t: number; what: string; from: string; id: number; size: string; moved: number; on: string; did: string; n: number; gap: number; slow: number }
const rows: Row[] = [];
let mounted = false, t0 = 0;

/** What kind of thing was touched, never its words. */
const PLACES: [string, string][] = [[".penbar", "pen bar"], [".mws", "marker card"], [".pin, .rdot", "marker"], [".pdfpage", "PDF page"], [".ProseMirror", "text"], [".editorwrap", "sheet"], [".paper", "paper"], [".top", "top line"]];
const place = (t: EventTarget | null) => (t instanceof Element ? PLACES.find(([s]) => t.closest(s))?.[1] || "elsewhere" : "window");

export function startPencilLog() {
  if (mounted) return;
  mounted = true;
  t0 = performance.now();
  const at = new Map<string, [number, number]>(), ids = new Map<number, number>();
  const box = document.createElement("div");
  box.className = "pencillog";
  box.innerHTML = `<b>Pencil log</b><span role="status"></span><button type="button" data-copy>Copy</button><button type="button" data-clear>Clear</button><textarea readonly hidden aria-label="The log, to copy by hand"></textarea>`;
  document.body.append(box);
  const status = box.querySelector("span")!, ta = box.querySelector("textarea")!;
  const add = (e: Event, did: string) => {
    if (e.target instanceof Node && box.contains(e.target)) return;
    const p = e as PointerEvent, touch = (e as TouchEvent).changedTouches?.[0];
    const from = p.pointerType || (touch ? ((touch as Touch & { touchType?: string }).touchType === "stylus" ? "pen" : "touch") : "");
    const raw = p.pointerId ?? touch?.identifier ?? -1;
    if (!ids.has(raw)) ids.set(raw, ids.size + 1);
    const size = touch ? `${Math.round(touch.radiusX * 2 || 0)}x${Math.round(touch.radiusY * 2 || 0)}` : p.pointerType ? `${Math.round(p.width || 0)}x${Math.round(p.height || 0)}` : "";
    const x = touch?.clientX ?? p.clientX ?? 0, y = touch?.clientY ?? p.clientY ?? 0, key = from + raw + (touch ? "t" : "p");
    if (/down|start/.test(e.type)) at.set(key, [x, y]);
    const s = at.get(key), moved = s && !/cancel/.test(e.type) ? Math.round(Math.hypot(x - s[0], y - s[1])) : 0;
    const t = Math.round(performance.now() - t0), late = Math.max(0, Math.round(performance.now() - e.timeStamp)), last = rows[rows.length - 1];
    // a run of moves is one line: how many, the longest wait between two, and the slowest to reach the app
    if (/move/.test(e.type) && last?.what === e.type && last.id === ids.get(raw) && last.did === did) {
      last.gap = Math.max(last.gap, t - last.t); last.t = t; last.n++; last.moved = moved; last.size = size; last.slow = Math.max(last.slow, late);
      return;
    }
    rows.push({ t, what: e.type + (e.defaultPrevented ? "*" : ""), from, id: ids.get(raw)!, size, moved, on: place(e.target), did, n: 1, gap: 0, slow: late });
    if (rows.length > MAX) rows.splice(0, 500);
  };
  const tell = (e: Event) => add(e, pencilNear() ? "pencil near" : "");
  watch((e, v: Verdict) => add(e, v));
  for (const k of ["scroll", "resize", "blur", "focus", "focusin", "focusout", "selectionchange", "beforeinput", "pagehide", "lb-ink"]) (k === "selectionchange" ? document : window).addEventListener(k, e => add(e, e instanceof CustomEvent ? String(e.detail) : pencilNear() ? "pencil near" : ""), { capture: true, passive: true });
  document.addEventListener("visibilitychange", tell);
  setInterval(() => { status.textContent = `${rows.length} lines`; }, 1000);
  const text = () => {
    const head = [`LiveBoard pencil log`, navigator.userAgent, `${innerWidth}x${innerHeight} @${devicePixelRatio}, touch points ${navigator.maxTouchPoints}`,
      `coalesced ${"getCoalescedEvents" in PointerEvent.prototype}, predicted ${"getPredictedEvents" in PointerEvent.prototype}`, `* = the browser's own action was stopped`,
      "ms\tevent\tfrom\t#\tsize\tmoved\ton\tapp did\tcount\tlongest gap\tslowest"];
    return [...head, ...rows.map(r => [r.t, r.what, r.from, r.id, r.size, r.moved, r.on, r.did, r.n, r.gap, r.slow].join("\t"))].join("\n");
  };
  box.addEventListener("click", async e => {
    const b = (e.target as Element).closest("button");
    if (!b) return;
    if (b.hasAttribute("data-clear")) { rows.length = 0; ta.hidden = true; status.textContent = "Cleared"; return; }
    try { await navigator.clipboard.writeText(text()); status.innerHTML = esc("Copied"); }
    catch { ta.hidden = false; ta.value = text(); ta.focus(); ta.select(); status.textContent = "Select all and copy"; }
  });
}
