import { sendFeedback, syncConfigured } from "./sync";
import { liveMarkers, liveNotes } from "./store";
import { getRole } from "./role";
import { FEEDBACK_URL, PILOT } from "./pilot";
import { dayKey, toast } from "./util";
import { openFeedbackForm } from "./feedbackForm";

/* The Feedback form. A sheet from the right, like Settings, with the questions that matter for the pilot. Every
   question is optional, what you type is kept on this device until it's sent, and it goes to the feedback table in
   Supabase (send_feedback): under your account if you're signed in, otherwise under a random id this device keeps.
   A short usage line (how many notes and markers, on how many days) goes with it, so answers can be read alongside
   how much LiveBoard was actually used, even without an account. */

function usage() {
  const ns = liveNotes(), ms = liveMarkers(), days = new Set([...ns.map(n => n.createdAt), ...ms.map(m => m.createdAt)].filter(Boolean).map(t => dayKey(t)));
  return `notes ${ns.length}, markers ${ms.length}, days used ${days.size}`;
}

export function openFeedback() {
  const role = getRole();
  openFeedbackForm({
    online: syncConfigured(), fallbackUrl: FEEDBACK_URL, who: role === "teacher" ? "teacher" : role === "student" ? "student" : "individual",
    send: answers => sendFeedback({ ...answers, usage: usage() }, PILOT ? "pilot" : "full"),
    done: msg => toast(msg)
  });
}
