import { createRoot } from "react-dom/client";
import Page from "./app/page";
import "../src/fonts/fonts.css";
import "./app/globals.css";
import { initTheme, isDark, onTheme } from "../src/theme";
import { supabaseRooms } from "../src/classroom/rooms";
import { setRoomsBackend } from "./app/roomsApi";
import { setClassesBackend } from "./app/classesApi";
import { supabaseClasses } from "../src/classroom/classes";
import { installDevSwitch } from "../src/devSwitch";
import { PILOT } from "../src/pilot";
import { openFeedbackForm } from "../src/feedbackForm";
import { classroomClient } from "../src/classroom/client";
import { deviceId } from "../src/util";
import { setFeedback } from "./app/host";

// The classroom is bundled into LiveBoard: it shares the notes side's origin, storage, light/dark choice and server.
// LiveBoard leaves data-theme unset when following the device; the classroom's stylesheet wants it spelled out.
const spellOut = () => { document.documentElement.dataset.theme = isDark() ? "dark" : "light"; };
onTheme(spellOut);
initTheme();
const live = supabaseRooms();
if (live) setRoomsBackend(live);
// otherwise /api/rooms, the stand-alone classroom runtime used in local development
setClassesBackend(supabaseClasses()); // a teacher's classes need LiveBoard's accounts; without them the Classes screen says so

const params = new URLSearchParams(location.search);
if (!params.has("view") && !params.has("room") && !params.has("deck")) {
  params.set("view", "library");
  history.replaceState(null, "", location.pathname + "?" + params);
}
if (!PILOT) installDevSwitch(); // development only (see src/devSwitch.ts); testers never see it
/* The pilot's Feedback form, here too: the same questions (teachers get teaching ones), sent through the classroom's
   own connection to send_feedback, under the account if signed in, otherwise under this device's random id. */
if (PILOT) setFeedback(role => {
  const c = classroomClient();
  openFeedbackForm({
    online: !!c, who: role,
    send: async answers => {
      if (!c) throw new Error("This copy of LiveBoard can't send feedback.");
      const { data } = await c.auth.getSession();
      const { error } = await c.rpc("send_feedback", { p_answers: { ...answers, usage: role === "teacher" ? "teacher side" : "live lesson" }, p_app: role === "teacher" ? "teacher" : "live", p_device: data.session ? null : deviceId() });
      if (error) throw new Error(/sign in/i.test(error.message) ? "Sign in to send feedback." : error.message || "Couldn't send. Try again in a moment.");
    },
    done: msg => { const t = document.createElement("div"); t.className = "lb-toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2800); }
  });
});
createRoot(document.getElementById("classroom-root")!).render(<Page />);
