import "./askCourse.css";
import { liveCourses, newCourse, onChange, ownCourses, putLocalMeta, state } from "../store";
import type { Note } from "../types";
import { $, esc } from "../util";

/* Which course is this for? Asked once, on the first real note, in a line at the top of the page. It never takes the
   cursor, so a student who's writing can ignore it: the note just has no course until they pick one from the course
   button. Several names can be typed at once ("Econ 101, Bio, Calc 2"); each becomes a course, and one is chosen. */
export const shouldAsk = (n: Note) => !n.courseId && !n.from && !state.meta.courseAsked && !ownCourses().length;

/** "Econ 101, Bio, Calc 2" as separate names: commas, semicolons or new lines between them, repeats dropped. */
export function courseNames(typed: string): string[] {
  const seen = new Set<string>();
  return typed.split(/[,;\n]+/).map(s => s.replace(/\s+/g, " ").trim().slice(0, 32).trim()).filter(s => {
    const k = s.toUpperCase();
    return s && !seen.has(k) && !!seen.add(k);
  }).slice(0, 12);
}

/** Puts the question before `spot`. `file` puts the note in a course; `write` goes back to the page. */
export function askCourse(spot: HTMLElement, file: (courseId: string) => void, write: () => void) {
  const el = document.createElement("form");
  el.className = "askcourse"; el.id = "askCourse"; el.noValidate = true;
  el.setAttribute("aria-label", "Course for this note");
  spot.before(el);
  let off = () => {};
  const close = () => { off(); el.remove(); };
  const done = () => { close(); void putLocalMeta({ courseAsked: true }); };
  const skip = `<button type="button" class="linkbtn acskip" id="acSkip">Not now</button>`;
  const choose = (made: string[] = []) => { // the ones just typed first, in the order they were typed
    const cs = [...made.map(id => ownCourses().find(c => c.id === id)).filter(c => !!c), ...ownCourses().filter(c => !made.includes(c.id))];
    el.innerHTML = `<span class="acq" id="acQ" role="status">Which one is this note for?</span>
      <span class="acpick" role="group" aria-labelledby="acQ">${cs.map(c => `<button type="button" class="acchip" data-course="${esc(c.id)}" style="--c:${c.color}"><i aria-hidden="true"></i>${esc(c.name)}</button>`).join("")}</span>${skip}`;
  };
  el.innerHTML = `<label class="acq" for="acNames">Which course is this for?</label>
    <span class="acrow"><input id="acNames" placeholder="Econ 101, Bio, Calc 2" maxlength="400" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-describedby="acHint"><button class="btn primary" id="acAdd">Add</button></span>${skip}
    <small id="acHint">Add them all at once, with commas between.</small>`;
  // a tap on a button leaves the cursor (and a phone's keyboard) where it was
  el.addEventListener("pointerdown", e => { if ((e.target as Element).closest("button")) e.preventDefault(); });
  el.addEventListener("click", e => {
    const b = (e.target as Element).closest<HTMLElement>("#acSkip, [data-course]");
    if (!b) return;
    if (b.dataset.course) file(b.dataset.course);
    done(); write();
  });
  el.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); write(); } });
  let adding = false;
  el.onsubmit = async e => {
    e.preventDefault();
    const box = $("#acNames", el) as HTMLInputElement | null, names = courseNames(box?.value || "");
    if (!box || adding) return;
    if (!names.length) { box.focus(); return; }
    adding = true;
    const ids: string[] = [];
    for (const name of names) ids.push((liveCourses().find(c => c.name === name.toUpperCase()) || await newCourse(name)).id);
    if (!el.isConnected) return; // the note was closed meanwhile; the courses are kept
    if (ids.length === 1) { file(ids[0]); done(); write(); return; }
    choose(ids);
    el.querySelector<HTMLElement>(".acchip")?.focus();
  };
  // courses arriving from the student's other devices: offer those instead of asking them to type them again
  off = onChange(k => { if (k === "courses" && !adding && ownCourses().length && !(($("#acNames", el) as HTMLInputElement | null)?.value)) choose(); });
  return { close, done, open: () => el.isConnected };
}
