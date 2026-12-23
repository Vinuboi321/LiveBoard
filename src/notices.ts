/* Where notices go: one tray in the bottom right corner. They used to each pick their own spot, so a pop quiz covered the
   live lesson before it and on a phone they all landed on one another. In the tray they stack, the most pressing first;
   where there's room for only one (a phone, either way up) the next waits behind it and its edge shows. The look is in
   people.css. A notice can still be added straight to the page: the tray picks it up from there. */

/** Most pressing first: what is happening right now, then what has a date, then what can wait. */
const ORDER = [".livenotice:not(.quiznotice)", ".duelnotice.live", ".quiznotice", ".parentask", ".claimbar", ".duelnotice", ".updatebar"];
const rank = (el: Element) => ORDER.findIndex(s => el.matches(s));

let tray: HTMLElement | null = null;
function place(el: HTMLElement) {
  if (!tray?.isConnected) {
    tray = document.createElement("div");
    tray.id = "notices";
    document.body.appendChild(tray);
    // a toast shows above the notices, never over their buttons
    new ResizeObserver(([e]) => document.documentElement.style.setProperty("--notices", `${Math.ceil(e.contentRect.height)}px`)).observe(tray);
    new MutationObserver(count).observe(tray, { childList: true });
  }
  tray.insertBefore(el, [...tray.children].find(x => rank(x) > rank(el)) || null);
}
function count() { if (tray) tray.dataset.more = String(Math.min(2, Math.max(0, tray.children.length - 1))); }

let watching = false;
export function watchNotices() {
  if (watching) return;
  watching = true;
  const take = (n: Node) => { if (n instanceof HTMLElement && rank(n) >= 0) place(n); };
  document.body.childNodes.forEach(take);
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(take))).observe(document.body, { childList: true });
}

/** Runs `gone` once `el` has been on screen for `ms`. Time it spends waiting behind another notice, or under a sheet, doesn't count. */
export function seenFor(el: HTMLElement, ms: number, gone: () => void) {
  let left = ms;
  const t = setInterval(() => {
    if (!el.isConnected) { clearInterval(t); return; }
    if (document.hidden || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return;
    if ((left -= 500) <= 0) { clearInterval(t); gone(); }
  }, 500);
}
