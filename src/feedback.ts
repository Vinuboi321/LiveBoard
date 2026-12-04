import { sendFeedback, syncConfigured } from "./sync";
import { liveMarkers, liveNotes } from "./store";
import { getRole } from "./role";
import { FEEDBACK_URL, PILOT } from "./pilot";
import { $, dayKey, esc, reducedMotion, toast } from "./util";

/* The Feedback form. A sheet from the right, like Settings, with the questions that matter for the pilot. Every
   question is optional, what you type is kept on this device until it's sent, and it goes to the feedback table in
   Supabase (send_feedback): under your account if you're signed in, otherwise under a random id this device keeps.
   A short usage line (how many notes and markers, on how many days) goes with it, so answers can be read alongside
   how much LiveBoard was actually used, even without an account. */

function usage() {
  const ns = liveNotes(), ms = liveMarkers(), days = new Set([...ns.map(n => n.createdAt), ...ms.map(m => m.createdAt)].filter(Boolean).map(t => dayKey(t)));
  return `notes ${ns.length}, markers ${ms.length}, days used ${days.size}`;
}

const DRAFT = "lb-feedback-draft";
type Answers = Record<string, string>;
const readDraft = (): Answers => { try { return JSON.parse(localStorage.getItem(DRAFT) || "{}") || {}; } catch { return {}; } };
const saveDraft = (a: Answers) => { try { localStorage.setItem(DRAFT, JSON.stringify(a)); } catch { /* kept until the sheet closes */ } };
const clearDraft = () => { try { localStorage.removeItem(DRAFT); } catch { /* nothing to clear */ } };

export function openFeedback() {
  document.querySelector("#feedbackSheet")?.remove();
  const a = readDraft(), online = syncConfigured();
  const student = getRole() === "student";
  const wrap = document.createElement("div");
  wrap.className = "sheetwrap"; wrap.id = "feedbackSheet";
  const text = (k: string, label: string, ph: string, rows = 2) =>
    `<label class="fbq"><span>${label}</span><textarea data-k="${k}" rows="${rows}" maxlength="1500" placeholder="${esc(ph)}">${esc(a[k] || "")}</textarea></label>`;
  const pick = (k: string, label: string, opts: [string, string][]) =>
    `<fieldset class="fbq"><legend>${label}</legend><div class="fbpick" role="radiogroup">${opts.map(([v, l]) => `<button type="button" role="radio" data-k="${k}" data-v="${v}" aria-checked="${a[k] === v}">${l}</button>`).join("")}</div></fieldset>`;
  wrap.innerHTML = `<div class="sheet fbsheet" role="dialog" aria-modal="true" aria-labelledby="fbTitle">
    <div class="sheethead"><h2 id="fbTitle">Feedback</h2><button class="mx" id="fbClose" aria-label="Close">×</button></div>
    <form class="fbbody" id="fbForm">
      <p class="muted">Answer as many as you like. Honest beats nice.</p>
      ${!online ? `<p class="fbwarn">This copy of LiveBoard isn't connected to a server, so feedback can't be sent from here.${FEEDBACK_URL ? ` <a href="${esc(FEEDBACK_URL)}" target="_blank" rel="noopener">Use the online form</a>.` : ""}</p>`
        : ""}
      ${text("used", "What did you use LiveBoard for?", student ? "e.g. Bio lectures, problem sets" : "e.g. reading notes, a project")}
      ${text("best", "What was the most useful moment?", "When did it actually help?")}
      ${text("annoyed", "What annoyed you or got in the way?", "Anything confusing, slow or broken")}
      ${pick("recall", "Did you do the morning recall?", [["most", "Most days"], ["some", "A few times"], ["never", "Never"]])}
      ${text("recall_why", "Why, or why not?", "", 2)}
      ${pick("without", "How would you feel if you could no longer use LiveBoard?", [["very", "Very disappointed"], ["somewhat", "Somewhat"], ["not", "Not disappointed"]])}
      ${text("switch", "What do you use for notes now? Would you switch?", "e.g. GoodNotes, Notion, paper")}
      ${text("other", "Anything else?", "", 3)}
      <div class="fbfoot"><button class="btn primary" id="fbSend" ${online ? "" : "disabled"}>Send feedback</button><span class="muted small" id="fbStatus" role="status"></span></div>
    </form></div>`;
  document.body.appendChild(wrap);
  const sheet = $(".fbsheet", wrap)!;
  if (!reducedMotion()) sheet.querySelectorAll<HTMLElement>(".fbq").forEach((q, i) => q.animate([{ opacity: 0, transform: "translateX(18px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 80 + i * 35, easing: "cubic-bezier(.2,.9,.3,1.1)", fill: "backwards" }));
  const close = () => { wrap.remove(); removeEventListener("keydown", onKey, true); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && document.body.contains(wrap)) { e.stopPropagation(); close(); } };
  addEventListener("keydown", onKey, true);
  $("#fbClose", wrap)!.onclick = close;
  wrap.addEventListener("pointerdown", e => { if (e.target === wrap) close(); });
  const collect = (): Answers => {
    const out: Answers = {};
    wrap.querySelectorAll<HTMLTextAreaElement>("textarea[data-k]").forEach(t => { if (t.value.trim()) out[t.dataset.k!] = t.value; });
    wrap.querySelectorAll<HTMLButtonElement>('[data-v][aria-checked="true"]').forEach(b => { out[b.dataset.k!] = b.dataset.v!; });
    return out;
  };
  wrap.querySelectorAll<HTMLTextAreaElement>("textarea[data-k]").forEach(t => t.oninput = () => saveDraft(collect()));
  wrap.querySelectorAll<HTMLButtonElement>("[data-v]").forEach(b => b.onclick = () => {
    const on = b.getAttribute("aria-checked") !== "true";
    wrap.querySelectorAll<HTMLButtonElement>(`[data-k="${b.dataset.k}"][data-v]`).forEach(x => x.setAttribute("aria-checked", String(x === b && on)));
    saveDraft(collect());
  });
  const status = $("#fbStatus", wrap)!, send = $("#fbSend", wrap) as HTMLButtonElement;
  ($("#fbForm", wrap) as HTMLFormElement).onsubmit = async e => {
    e.preventDefault();
    const answers = collect();
    if (!Object.keys(answers).length) { status.textContent = "Answer at least one question first."; return; }
    send.disabled = true; status.textContent = "Sending…";
    try {
      await sendFeedback({ ...answers, usage: usage() }, PILOT ? "pilot" : "full");
      clearDraft(); close(); toast("Thanks. Feedback sent.");
    } catch (err) {
      send.disabled = false; status.textContent = (err as Error).message;
    }
  };
  setTimeout(() => (wrap.querySelector("textarea") as HTMLTextAreaElement | null)?.focus({ preventScroll: true }), 60);
}
