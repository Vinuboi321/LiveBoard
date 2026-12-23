import { classroomUrl, getRole, isRole, rolesOn, setRole, type Role } from "./role";
import { classroomShowing, leaveClassroom, openClassroom, redrawNotes } from "./classroom/open";

/* DEVELOPMENT ONLY — remove before launch (delete this file and its two imports: src/main.ts and
   marker-slides/client.tsx), or build with VITE_DEV_SWITCH=0 to leave it out.
   A small "DEV" dot in the bottom-left corner of every screen. It opens "Start over", which starts this device over as
   a brand-new user. With the other sides back on for development (src/role.ts), it also has a button for each side
   (Just me, Student, Teacher, Parent) that flips this device to it and takes you to that side's home, and Start over
   shows the welcome dial again. */
const KEY = "liveboard-role";
/** Set by Start over: the next launch is a fresh start (read in src/main.ts). */
export const FRESH = "lb-dev-fresh";
const NAMES: Record<Role, string> = { individual: "Just me", student: "Student", teacher: "Teacher", parent: "Parent" };

export function installDevSwitch() {
  if (import.meta.env.VITE_DEV_SWITCH === "0" || document.getElementById("devSwitch")) return;
  const onClassroom = location.pathname.endsWith("/classroom.html");
  const notesHome = new URL(onClassroom ? "./" : location.pathname, location.href).pathname;
  const sides = rolesOn() ? (Object.keys(NAMES) as Role[]) : []; // one personal account: nothing to switch to
  const el = document.createElement("div");
  el.id = "devSwitch";
  el.innerHTML = `<style>
    #devSwitch{position:fixed;left:8px;bottom:8px;z-index:3000;display:flex;align-items:center;gap:4px;font:600 11px ui-monospace,Menlo,Consolas,monospace}
    #devSwitch button{border:1px solid #8884;background:#16131ff0;color:#fff;border-radius:99px;padding:5px 9px;font:inherit;cursor:pointer;line-height:1}
    #devSwitch .devdot{width:34px;height:24px;padding:0;background:#ff5d8f;border-color:#ff5d8f;color:#16131f;letter-spacing:.04em}
    #devSwitch button[aria-pressed="true"]{background:#fff;color:#16131f}
    #devSwitch .devopts{display:none;gap:4px}
    #devSwitch.open .devopts{display:flex}
    body:has([aria-modal="true"]:not(.welcome *)) #devSwitch:not(.open){display:none} /* a sheet's own buttons sit in this corner */
    @media (max-width:620px){body:has(#notices > *) #devSwitch:not(.open){display:none}}
    @media print{#devSwitch{display:none}}
  </style><button class="devdot" id="devDot" aria-expanded="false" title="${sides.length ? "Developer: switch between Just me, Student, Teacher and Parent, or start over (remove before launch)" : "Developer: start over as a new user (remove before launch)"}">DEV</button>
  <span class="devopts" role="group" aria-label="${sides.length ? "Developer: switch side" : "Developer"}">${sides.map(r => `<button data-dev="${r}" aria-pressed="${getRole() === r}">${NAMES[r]}</button>`).join("")}<button data-dev="welcome" title="${sides.length ? "Forget the choice and show the welcome dial" : "Start over as a new user on this device"}">Start over</button></span>`;
  document.body.appendChild(el);
  const dot = el.querySelector<HTMLButtonElement>("#devDot")!;
  dot.onclick = () => dot.setAttribute("aria-expanded", String(el.classList.toggle("open")));
  el.querySelectorAll<HTMLButtonElement>("[data-dev]").forEach(b => b.onclick = () => {
    const to = b.dataset.dev!;
    // Welcome starts over as a brand-new user: the next launch clears this device's signed-out notes and settings,
    // shows the welcome dial, and opens the role picked with the sample notes and the tour (src/main.ts, freshStart)
    if (to === "welcome") { try { localStorage.removeItem(KEY); localStorage.setItem(FRESH, "1"); } catch {} if (import.meta.env.VITE_ARTIFACT) location.reload(); else location.assign(notesHome); return; }
    if (!isRole(to)) return;
    setRole(to);
    el.querySelectorAll<HTMLElement>("[data-dev]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.dev === to)));
    if (import.meta.env.VITE_ARTIFACT) { // the preview is one page holding both sides: swap them in place
      dispatchEvent(new Event("lb-role-switched")); // the notes side replays its opening, as a fresh launch would
      if (to === "teacher") void openClassroom("teacher");
      else if (classroomShowing()) void leaveClassroom(to);
      else { if (location.hash) location.hash = ""; redrawNotes(); }
      return;
    }
    location.assign(to === "teacher" ? classroomUrl("teacher") : notesHome);
  });
}
