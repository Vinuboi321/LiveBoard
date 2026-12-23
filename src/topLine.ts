import { $ } from "./util";

/* The top line fits by the room it has, not by the window's width: what's in it changes (the Focus timer, the pilot's
   Feedback button, Pro, a wider font), so no list of widths can be right for all of it. When it doesn't fit, things
   step aside in this order until it does. Each step is a word in the header's data-fit; what it does is in styles.css. */
const STEPS = [
  "date", "review", "name", "search", "focus", // words go, their icons stay (Focus keeps the ring, or the time)
  "feedback", "pro", "light", "nopro", "edge", "snug", // then it gets smaller; light or dark is in the themes too, and Review leads to Pro
  "tight", // the gaps close up as far as they have to
  "feedicon", "nofeedback" // Feedback is a speech bubble, then in Settings only
];
const WORDS = 5, SPARE = 16; // with words in it, the line keeps some air
const LEAST = 3; // px between two buttons, so an edge is never its neighbour's

function fit(top: HTMLElement) {
  if (!top.clientWidth) return;
  top.style.removeProperty("--gap");
  for (let n = 0; n <= STEPS.length; n++) {
    top.dataset.fit = STEPS.slice(0, n).join(" ");
    const cs = getComputedStyle(top), gap = parseFloat(cs.columnGap) || 0;
    let room = top.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), gaps = -1;
    for (const e of top.children as HTMLCollectionOf<HTMLElement>) {
      if (e.id === "syncState") continue; // it gives way by itself, and comes and goes with every save
      const w = e.getBoundingClientRect().width, spacer = e.classList.contains("spacer");
      if (!w && !spacer) continue;
      gaps++;
      if (!spacer) { const m = getComputedStyle(e); room -= w + parseFloat(m.marginLeft) + parseFloat(m.marginRight); }
    }
    if (room >= gaps * gap + (n < WORDS ? SPARE : 0)) return;
    const last = n === STEPS.length, each = Math.floor(room / gaps * 10) / 10;
    if (last || (n >= STEPS.indexOf("tight") + 1 && each >= LEAST)) { top.style.setProperty("--gap", `${Math.max(0, each)}px`); return; }
  }
}

/** Keeps the top line fitting: when the window changes, and when what's in it does. */
export function watchTopLine() {
  const top = $("header.top"), root = document.documentElement;
  if (!top) return;
  let was = "";
  const check = (always = false) => {
    // the timer's digits are all one width, so a tick changes nothing here
    const now = [top.clientWidth, root.dataset.role, ...[...top.children].filter(e => e.id !== "syncState").map(e => `${e.className}${(e as HTMLElement).hidden}${e.querySelector("button")?.className || ""}${e.textContent!.replace(/\d/g, "0")}`)].join("|");
    if (!always && now === was) return;
    was = now;
    fit(top);
  };
  const seen = new MutationObserver(() => check());
  seen.observe(top, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden"] });
  seen.observe(root, { attributes: true, attributeFilter: ["data-role"] });
  addEventListener("resize", () => check(true));
  // any other way its own width changes, such as being hidden while the page starts and shown later
  if (typeof ResizeObserver === "function") new ResizeObserver(() => requestAnimationFrame(() => check())).observe(top);
  void document.fonts?.ready.then(() => check(true));
  document.fonts?.addEventListener?.("loadingdone", () => check(true));
  check(true);
}
