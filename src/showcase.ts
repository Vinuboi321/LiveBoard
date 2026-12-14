import { setPendingOpen } from "./editor/markerBox";
import { getRole, setRole } from "./role";
import { liveMarkers } from "./store";
import { recallable } from "./study";
import { queueRecall } from "./home/home";
import { openFolders } from "./home/rotunda";
import { toast } from "./util";
import { chapterArt } from "./showcaseArt";
import "./showcase.css";

export function showcase(openNote: (id: string) => void, tour: () => void) {
  const student = getRole() === "student";
  const lead = student ? "demo-m-atp" : "demo-m-spaced";
  const click = (selector: string) => () => {
    const control = document.querySelector<HTMLElement>(selector);
    if (!control || control.matches(":disabled")) { toast("This view is unavailable. Try another example."); return; }
    control.click();
  };
  const example = (id: string) => () => {
    const m = liveMarkers().find(item => item.id === id);
    if (!m) { toast("Sample removed. Choose another note on the dial."); return; }
    setPendingOpen(m.id);
    openNote(m.noteId);
  };
  const review = () => {
    const m = liveMarkers().find(item => item.id === lead && recallable(item));
    if (!m) return click("#recallSlip")();
    // A deliberate one-card review, even after the presenter rehearsed it.
    queueRecall([m.id], "");
  };
  const term = student ? "gradient" : "practice";
  const search = () => {
    click("#searchBtn")();
    const input = document.querySelector<HTMLInputElement>("#qIn");
    if (input) { input.value = term; input.dispatchEvent(new Event("input")); input.select(); }
  };
  type Stop = [string, string, () => void];
  const main: Stop[] = [
    [student ? "Inside a lecture" : "Inside a notebook", student ? "ATP synthase" : "Spaced practice", example(lead)],
    ["Morning Recall", "Test the same passage", review],
    ["Learning map", "See what changed", click("#mapOpen")]
  ];
  const stops: Stop[] = [
    ["Calculate in context", "12 entries ÷ 16 buckets", example("demo-m-load")],
    ["Find a passage", "Search for “" + term + "”", search],
    [student ? "Course folders" : "Notebooks", "Browse by subject", () => openFolders()],
    ["Calendar", "Plan the next session", click("#calBtn")],
    ["Focus timer", "End a session with a quiz", click("#focusBtn")],
    ["Study crew", "Weekly goals and challenges", click("#frBtn")],
    ["LiveBoard Pro", "Review games and summaries", click("#proBtn")],
    ["Make a marker", "Hands-on tutorial", tour]
  ];
  if (student) stops.unshift(["Exam prep", "Practice chemistry from notes", click('[data-cram="demo-chem"]')],
    ["Classes", "Try the sample biology quiz", click("#discussionJoin")]);
  const menu = document.createElement("aside");
  menu.id = "showcase";
  menu.innerHTML = `<button id="demoToggle" popovertarget="demoMenu"><span>▶</span> Demo</button>
    <section id="demoMenu" popover aria-label="Explore LiveBoard">
      <header><div><small>LiveBoard · Sample notes</small><h2>${student ? "Student" : "Individual"}</h2></div>
      <button id="demoSwitch">Switch to ${student ? "Individual" : "Student"} ⇄</button>
      <button popovertarget="demoMenu" popovertargetaction="hide" aria-label="Close demo menu">×</button></header>
      <nav aria-label="From note to review">${main.map(([title,hint], i) => `<button data-stop="${i}" aria-label="${title}, ${hint}">${chapterArt(i,student)}</button>`).join("")}</nav>
      <div class="demoMore">${stops.map(([title, hint], i) => `<button data-stop="${i+main.length}"><span>${title}<small>${hint}</small></span><i aria-hidden="true">↗</i></button>`).join("")}</div>
    </section>`;
  document.body.append(menu);
  const panel = menu.querySelector<HTMLElement>("#demoMenu")!;
  const all = [...main,...stops];
  menu.querySelectorAll<HTMLButtonElement>("[data-stop]").forEach(b => b.onclick = () => {
    panel.hidePopover();
    all[Number(b.dataset.stop)][2]();
  });
  menu.querySelector<HTMLButtonElement>("#demoSwitch")!.onclick = () => {
    setRole(student ? "individual" : "student");
    location.reload();
  };
}
