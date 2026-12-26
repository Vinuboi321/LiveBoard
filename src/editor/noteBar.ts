import { $, esc } from "../util";
import type { Note } from "../types";

/* A note has the whole screen (docs/easy-start-plan.md). One slim bar stays over it: the way back, the note's name once
   its title has scrolled away, a running Focus timer, and the Marker control. The app's own top line (search, themes,
   Review, settings and the rest) waits just past the top edge. The tab that hangs from the edge brings it down; so does
   resting the mouse on the edge, and the keyboard. It lies over the page, so nothing under it moves. */

const CHEV = (d: string) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** `format` and `marker` are the Format bar and the Marker control, which noteView.ts draws and wires. */
export function noteBarHTML(n: Note, format: string, marker: string) {
  const back = n.from
    ? `<button class="nbback" id="sheetClose" aria-label="Close this page and go back to its marker" title="Back to the marker (Esc)">${CHEV("M12 4l-6 6 6 6")}<span>Marker</span></button>`
    : `<button class="nbback" id="backBtn" aria-label="Return to dial">${CHEV("M12 4l-6 6 6 6")}<span><i>Return to </i>dial</span></button>`;
  return `${back}
    <button class="nbtitle" id="nbTitle" title="Back to the top" hidden></button>
    ${format}
    <span class="nbspace"></span>
    <button class="nbfocus" id="nbFocus" hidden><i aria-hidden="true"></i><b></b></button>
    <button class="tbtn test" id="testBtn" aria-pressed="false" title="Leave Test me" hidden>Test me</button>
    <button class="nbpull" id="barPull" aria-expanded="false" aria-controls="appTop" aria-label="Show search, themes, settings and more" title="Search, themes, settings and more">${CHEV("M5 8l5 5 5-5")}</button>
    ${marker}`;
}

let leftAt = -1e4;

/** Wires the bar for as long as the note is open. Returns what undoes it. */
export function mountNoteBar(bar: HTMLElement, stage: HTMLElement, title: HTMLInputElement) {
  const top = $("header.top")!, pull = $("#barPull", bar)!, body = document.body, off: (() => void)[] = [];
  const on = <T extends EventTarget>(t: T, ev: string, f: (e: never) => void, o?: AddEventListenerOptions | boolean) => { t.addEventListener(ev, f as EventListener, o); off.push(() => t.removeEventListener(ev, f as EventListener, o)); };
  top.id = "appTop";
  // from one note straight to another (a marker's page, a jump) the line is already away: it mustn't show itself leaving again
  const again = performance.now() - leftAt < 400;
  if (again) top.style.transition = "none";
  body.classList.add("innote");
  if (again) { void top.offsetHeight; top.style.transition = ""; }

  /* ----- the app's top line, in and out ----- */
  let by: "tap" | "keys" | "mouse" | null = null, rest = 0;
  const busy = () => !!top.querySelector('[aria-expanded="true"]'); // Themes or Review is open and hangs from it
  const show = (how: NonNullable<typeof by>) => {
    clearTimeout(rest);
    if (by) { if (how !== "mouse") by = how; return; }
    by = how;
    body.style.setProperty("--toph", `${top.offsetHeight}px`);
    body.classList.add("topout");
    pull.setAttribute("aria-expanded", "true"); pull.setAttribute("aria-label", "Hide search, themes, settings and more");
    if (how === "keys") requestAnimationFrame(() => top.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true }));
  };
  const hide = (refocus = false) => {
    clearTimeout(rest);
    if (!by) return;
    by = null;
    if (refocus || top.contains(document.activeElement)) pull.focus({ preventScroll: true });
    body.classList.remove("topout");
    pull.setAttribute("aria-expanded", "false"); pull.setAttribute("aria-label", "Show search, themes, settings and more");
  };
  on(pull, "click", (e: MouseEvent) => { if (by && by !== "mouse") hide(); else show(e.detail ? "tap" : "keys"); });
  // resting the mouse on the very top edge brings it down; moving away from it lets it go again
  on(document, "pointermove", (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    if (!by) { clearTimeout(rest); if (e.clientY <= 3) rest = window.setTimeout(() => show("mouse"), 130); return; }
    if (by === "mouse" && e.clientY > top.offsetHeight + 28 && !busy() && !top.contains(document.activeElement)) hide();
  });
  on(document, "pointerdown", (e: PointerEvent) => { const t = e.target as Element; if (by && !busy() && !t.closest?.("header.top, #barPull, [data-pop], [role=dialog]")) hide(); }, true);
  on(document, "focusin", (e: FocusEvent) => { if (by === "keys" && !busy() && !(e.target as Element).closest?.("header.top, #barPull, [data-pop], [role=dialog]")) hide(); });
  on(document, "keydown", (e: KeyboardEvent) => { if (e.key === "Escape" && by && !busy() && !document.querySelector('[aria-modal="true"]')) { e.preventDefault(); e.stopImmediatePropagation(); hide(true); } }, true);
  // something chosen from it has opened: the line has done its job (Light and dark, and what hangs from it, keep it there)
  on(top, "click", (e: MouseEvent) => { if (!(e.target as Element).closest("#themeBtn")) setTimeout(() => { if (by && !busy()) hide(); }, 60); });

  /* ----- a running Focus timer stays in sight, small ----- */
  const focus = $("#focusBtn"), chip = $("#nbFocus", bar) as HTMLButtonElement;
  if (focus) {
    const sync = () => {
      const running = focus.classList.contains("on"), t = focus.querySelector(".fbt")?.textContent?.match(/\d+(:\d+)+/)?.[0] || "";
      chip.hidden = !running || !t;
      if (chip.hidden) return;
      chip.querySelector("b")!.textContent = t;
      chip.classList.toggle("paused", focus.classList.contains("paused")); chip.classList.toggle("brk", focus.classList.contains("brk"));
      chip.setAttribute("aria-label", focus.getAttribute("aria-label") || "Focus timer"); chip.title = focus.title;
    };
    const seen = new MutationObserver(sync);
    seen.observe(focus, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "aria-label"] });
    off.push(() => seen.disconnect());
    chip.onclick = e => { e.stopPropagation(); focus.click(); };
    sync();
  }

  /* ----- the note's name, once its title is out of sight ----- */
  const name = $("#nbTitle", bar) as HTMLButtonElement;
  const onScroll = () => {
    bar.classList.toggle("over", stage.scrollTop > 6);
    const gone = title.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom + 2;
    if (gone) name.innerHTML = `<span>${esc(title.value.trim() || title.placeholder)}</span>`;
    name.hidden = !gone;
  };
  name.onclick = () => stage.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  on(stage, "scroll", onScroll, { passive: true });

  /* ----- the on-screen keyboard: on a phone the Format bar rides on it, and the bar stays in what's left of the screen ----- */
  const vv = window.visualViewport, desk = bar.parentElement!;
  const onKeys = () => {
    if (!vv || vv.scale > 1.01) return; // zoomed in: leave it be
    desk.style.setProperty("--kb", `${Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))}px`);
    desk.style.setProperty("--vtop", `${Math.max(0, Math.round(vv.offsetTop))}px`);
  };
  if (vv) { on(vv, "resize", onKeys); on(vv, "scroll", onKeys); onKeys(); }

  return () => {
    leftAt = performance.now();
    clearTimeout(rest);
    off.forEach(f => f());
    desk.style.removeProperty("--kb"); desk.style.removeProperty("--vtop");
    body.classList.remove("innote", "topout");
    body.style.removeProperty("--toph");
    bar.remove();
  };
}
