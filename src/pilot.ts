/* Pilot mode: a build of LiveBoard trimmed to the core loop for a first round of testers. Import a lecture or write,
   mark what matters, ask the marker, and get quizzed on it each morning, with the dial, folders, search, sync and
   backups. Everything else (Focus, the calendar and voice, classes and live lessons, the teacher side, the folder
   wheel, the map, the dev switch) is hidden, not removed.

   Turned on at build time with LIVEBOARD_PILOT=1 (see vite.config.ts and docs/pilot.md). Adding ?full=1 to the address shows everything on that device (for you, not for
   testers); ?full=0 hides it again. The pilot also puts a Feedback button in the header, which opens the in-app form
   (src/feedback.ts); LIVEBOARD_FEEDBACK_URL is only a fallback link for a copy that isn't connected to a server. */
declare const __PILOT__: boolean;
declare const __FEEDBACK_URL__: string;
declare const __ACCOUNTS__: boolean;

const KEY = "lb-full";
function fullHere(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("full");
    if (q === "1") localStorage.setItem(KEY, "1");
    if (q === "0") localStorage.removeItem(KEY);
    return localStorage.getItem(KEY) === "1";
  } catch { return false; }
}
const built = typeof __PILOT__ !== "undefined" && __PILOT__;
export const PILOT: boolean = built && !fullHere();
/** False when the build hides sign-in (LIVEBOARD_ACCOUNTS=0): notes stay on the device, feedback still sends. */
export const ACCOUNTS: boolean = typeof __ACCOUNTS__ === "undefined" || __ACCOUNTS__;
export const FEEDBACK_URL: string = typeof __FEEDBACK_URL__ !== "undefined" && /^(https:\/\/|mailto:)/.test(__FEEDBACK_URL__) ? __FEEDBACK_URL__ : "";

/** Marks the page for the pilot's CSS and adds the Feedback button (`open` shows the form). Call before anything renders. */
export function applyPilot(open: () => void) {
  if (!PILOT) return;
  document.documentElement.dataset.pilot = "";
  if (!document.getElementById("feedbackBtn")) {
    const b = document.createElement("button");
    b.id = "feedbackBtn"; b.className = "btn feedbackbtn"; b.type = "button";
    b.innerHTML = `<span>Feedback</span>`; b.title = "Tell us what worked and what didn't";
    // it pulses until it's been opened once, so nobody misses it
    try { if (!localStorage.getItem("lb-feedback-seen")) b.classList.add("fresh"); } catch { /* no pulse */ }
    b.onclick = () => { b.classList.remove("fresh"); try { localStorage.setItem("lb-feedback-seen", "1"); } catch { /* fine */ } open(); };
    document.querySelector(".top .searchbtn")?.before(b);
  }
}
