export const H = 36e5;
export const DAY = 864e5;

export const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector(s) as T | null;
export const $$ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => [...root.querySelectorAll(s)] as T[];

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A note's plain text from its HTML: tags become spaces and entities are decoded (so "&gt;" reads ">"), which is what
 *  search, Recall and the games read. Pure, so it runs anywhere (no DOM). */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const htmlText = (html: string) =>
  html.replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? m;
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/\s+/g, " ").trim();

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function agoLong(t: number) {
  const ms = Date.now() - t, h = ms / H, d = ms / DAY;
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)} hr ago`;
  if (d < 14) { const r = Math.round(d); return `${r} day${r > 1 ? "s" : ""} ago`; }
  if (d < 60) return `${Math.round(d / 7)} wk ago`;
  if (d < 365) return `${Math.round(d / 30)} mo ago`;
  return `${(d / 365).toFixed(1)} yr ago`;
}

export const wrapDeg = (a: number) => ((a % 360) + 540) % 360 - 180;
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Text that scrolls inside its own box can be reached with Tab and scrolled with the arrow keys. Only while there is
    more than fits: otherwise it would be a stop with nothing to do. */
export function keyScroll(el: HTMLElement | null) {
  if (!el) return;
  const fit = () => {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1) el.tabIndex = 0;
    else el.removeAttribute("tabindex");
  };
  const ro = new ResizeObserver(fit);
  ro.observe(el);
  for (const c of el.children) ro.observe(c);
}

let toastTimer: number | undefined;
export function toast(msg: string, ms = 2800) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("on"), ms);
}

/** One pop-up or menu at a time: call it as one opens, with what closes that one (safe to call when it's closed already).
    The pop-up also carries `data-pop`, hidden or gone while it's closed, so what floats over the page keeps clear of it. */
let closeMenu: (() => void) | null = null;
export function oneMenu(close: () => void) {
  const was = closeMenu;
  closeMenu = close;
  if (was && was !== close) was();
}

/** A button that needs a second tap within 3 seconds before it acts. */
export function armButton(btn: HTMLElement, idleLabel: string, armedLabel: string, action: () => void) {
  let timer: number | null = null;
  const away = (e: Event) => { if (!btn.contains(e.target as Node)) disarm(); };
  const esc2 = (e: KeyboardEvent) => { if (e.key === "Escape") disarm(); };
  // Arming asks "are you sure?". Anything other than a second press answers no: a tap or click anywhere else,
  // Escape, or three seconds passing all put the button back the way it was.
  function disarm() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    btn.textContent = idleLabel;
    btn.classList.remove("warn");
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("keydown", esc2, true);
  }
  btn.addEventListener("click", () => {
    if (timer === null) {
      btn.textContent = armedLabel;
      btn.classList.add("warn");
      timer = window.setTimeout(disarm, 3000);
      document.addEventListener("pointerdown", away, true);
      document.addEventListener("keydown", esc2, true);
      return;
    }
    disarm();
    action();
  });
}

export const COURSE_COLORS = ["#3A86FF", "#FF7A1A", "#10C49B", "#A24BFF", "#FF4FA3", "#FFB703", "#00B4D8", "#F15BB5", "#FF5A5F", "#2EC4B6"];

/** Runs `fn` once the calls stop for `ms`; with `most`, also at least that often while they keep coming. */
export const debounce = <A extends unknown[]>(fn: (...a: A) => void, ms: number, most = Infinity) => {
  let t: number | undefined, since = 0;
  const run = (...a: A) => { clearTimeout(t); since = 0; fn(...a); };
  const d = (...a: A) => { clearTimeout(t); since ||= Date.now(); t = window.setTimeout(() => run(...a), Math.max(0, Math.min(ms, since + most - Date.now()))); };
  d.flush = run;
  return d as typeof d & { flush: (...a: A) => void };
};

/** A random id this device keeps for itself (no name, no email): files feedback sent without an account. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem("lb-device");
    if (!id || !/^[A-Za-z0-9_-]{12,64}$/.test(id)) { id = "d_" + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem("lb-device", id); }
    return id;
  } catch { return "d_" + Math.random().toString(36).slice(2).padEnd(14, "0"); }
}
