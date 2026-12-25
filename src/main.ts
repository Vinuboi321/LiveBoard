import "./fonts/fonts.css";
import "./tokens.css";
import "./styles.css";
import "./home/home.css"; // cut out of styles.css: this order decides ties between them, so keep it
import "./editor/note.css";
import "./study.css";
import "./people.css";
import "./editor/markers.css";
import "./editor/page.css";
import { applyTheme, initTheme, isDark, onTheme, setProCheck, toggleTheme } from "./theme";
import { isPro, onPro } from "./pro/plan";
import { closeThemePicker, toggleThemePicker } from "./themePicker";
import { initSession } from "./session";
initTheme(); // before anything renders, so there is no flash of the other theme
setProCheck(isPro); onPro(applyTheme); // seasonal themes are Pro: they switch on and off with it
import { cardFor, destroyHome, diveInto, queueRecall, takeSwipe, installHomeListeners, renderHome, setFocusNote, homeAlive, inRecall } from "./home/home";
import { destroyNote, flushNote, renderNote, typeOnOpen } from "./editor/noteView";
import { fileToHtml } from "./importers";
import { installDrop } from "./drop";
import { whereItLives } from "./pdfSync";
import { classroomUrl, openSettings } from "./settings";
import { openSearch } from "./search";
import { course, courseForNew, ensureStarterCourse, liveCourses, liveNotes, markersOf, newNote, note, onChange, openStore, putFile, putMarker, putMeta, putNote, state, deleteNote } from "./store";
import { bootOwner, claimSignedOutNotes, initSync, landed, migrateLegacyShared, push, signedOutNotes } from "./sync";
import { type Place, takePlace } from "./afterSignIn";
import { resumeMarker } from "./editor/markerBox";
import { $, debounce, esc, htmlText, reducedMotion, toast } from "./util";
import { UNTITLED } from "./noteName";
import { newMarker } from "./store";
import { renderTeacher } from "./teacher/workspace";
import { mdToNoteHtml } from "./md";
import { getRole, pickRole, roleFromAddress, roleKept, rolesOn, setRole } from "./role";
import { FRESH, installDevSwitch } from "./devSwitch";
import { ANON_DB } from "./store";
import { sb } from "./sync";
import { applyPilot, PILOT } from "./pilot";
import { watchTopLine } from "./topLine";
import { openFeedback } from "./feedback";
import { startTour, tourDone } from "./tour";
import { classroomShowing, onClassroomLeave, openClassroom } from "./classroom/open";
import { renderClasses } from "./home/classes";
import { renderParents } from "./parents/parents";
import { noticeParentAsks } from "./parents/studentSide";
import { check as checkLive, startLiveNotices } from "./home/liveNotice";
import { openFriends, startCrewNotices } from "./friends/friends";
import { initReview } from "./review/review";

const stage = () => $("#stage")!;
let currentNote: string | null = null;
let closeTeacher: (() => void) | null = null;
let routeRevision = 0;

async function route() {
  const revision = ++routeRevision;
  closeTeacher?.(); closeTeacher = null;
  const teacher = location.hash === "#teacher";
  // #crew=CODE: a friend's crew invite link (src/friends/friends.ts); it opens the crew screen over home, ready to join
  const crewCode = location.hash.match(/^#crew=([A-Za-z0-9]{7})$/)?.[1];
  if (crewCode) {
    history.replaceState(null, "", location.pathname + location.search);
    if (getRole() !== "teacher" && getRole() !== "parent") { showHome(); openFriends({ join: crewCode.toUpperCase(), openNote }); return; }
  }
  // #account: a link in from the classroom ("sign in"); it opens Settings over the home screen
  if (location.hash === "#account") { history.replaceState(null, "", location.pathname + location.search); showHome(); openSettings("account", refresh); return; }
  // a teacher's home is the presentations side; Worksheets (#teacher) and any note link still open here
  if (!teacher && !location.hash && getRole() === "teacher" && toPresentations()) return;
  document.querySelector('#teacherLink')?.setAttribute('aria-current', teacher ? 'page' : 'false');
  document.querySelector('#discussionJoin')?.setAttribute('aria-current', location.hash === "#classes" ? 'page' : 'false');
  // a parent's LiveBoard is the parent side: how their student is doing (src/parents)
  if (getRole() === "parent") {
    destroyHome();
    await leaveNote();
    if (revision !== routeRevision) return;
    stage().scrollTop = 0;
    closeTeacher = renderParents(stage(), { openSettings: (sec?: string) => openSettings(sec, () => { void route(); }) });
    return;
  }
  if (location.hash === "#classes") {
    destroyHome();
    await leaveNote();
    if (revision !== routeRevision) return;
    stage().scrollTop = 0;
    closeTeacher = renderClasses(stage(), { openNote, newBlank, home: goHome, openSettings: (sec?: string) => openSettings(sec, () => { refresh(); void checkLive(); if (location.hash === "#classes") route(); }) });
    return;
  }
  if (teacher) {
    destroyHome();
    await leaveNote();
    if (revision !== routeRevision) return;
    stage().scrollTop = 0;
    closeTeacher = renderTeacher(stage());
    return;
  }
  const m = location.hash.match(/^#note-([\w-]+)/);
  if (m) showNote(m[1]);
  else showHome();
}

/** Change screens with a morph where the browser supports it: the note's card on the dial grows into its page, and back. */
function morph(update: () => void | Promise<void>) {
  const start = (document as Document & { startViewTransition?: (cb: () => void | Promise<void>) => unknown }).startViewTransition;
  if (!start || reducedMotion() || document.visibilityState !== "visible") return void update();
  // a transition that gets interrupted by the next one rejects its promises; that is expected, not an error
  const t = start.call(document, update) as { ready?: Promise<unknown>; finished?: Promise<unknown>; updateCallbackDone?: Promise<unknown> } | undefined;
  for (const p of [t?.ready, t?.finished, t?.updateCallbackDone]) p?.catch(() => {});
}
/** Opening a marker from the home page: the whole screen swings away to the right like a door, and the note is
 *  already there behind it. Uses a view transition where there is one; elsewhere the stage slides out, then in. */
function swipeTo(open: () => void) {
  const root = document.documentElement;
  const start = (document as Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void> } }).startViewTransition;
  if (start) {
    root.classList.add("vt-swipe");
    const done = () => root.classList.remove("vt-swipe");
    try { const t = start.call(document, open) as { finished: Promise<void>; ready?: Promise<unknown> }; t.ready?.catch(() => {}); t.finished.then(done, done); } catch { done(); open(); }
    return;
  }
  const st = stage();
  if (!st.animate) return open();
  const out = st.animate([{ transform: "none", opacity: 1 }, { transform: "perspective(1600px) translateX(105%) rotateY(-24deg)", opacity: 0.5 }], { duration: 300, easing: "cubic-bezier(.6, 0, .8, .3)" });
  const next = () => { open(); st.animate([{ transform: "scale(.95)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "ease-out" }); };
  out.finished.then(next, next);
}
const homeHandlers = () => ({ openNote, newBlank, importFile: () => ($("#fileIn") as HTMLInputElement).click(), openSettings: (s?: string) => openSettings(s, refresh) });

function showHome() {
  if (location.hash.startsWith("#note-")) history.replaceState(null, "", location.pathname + location.search);
  const from = currentNote;
  if (!from) { renderHome(stage(), homeHandlers()); return; }
  morph(async () => {
    await leaveNote();
    stage().scrollTop = 0;
    renderHome(stage(), homeHandlers(), false, true);
    const card = cardFor(from);
    if (card) card.style.setProperty("view-transition-name", "note");
    setTimeout(() => card?.style.removeProperty("view-transition-name"), 700);
  });
}

async function leaveNote() {
  if (!currentNote) return;
  destroyNote();
  const n = note(currentNote);
  // A blank note left empty and untitled isn't worth keeping, unless it holds markers (their writing lives in the marker, not the page text)
  // or handwriting, shapes and text boxes (they live in its ink, not its text).
  const empty = n && !n.deleted && n.title === UNTITLED && !n.plain.trim() && !(n.html || "").trim() && !n.ink?.length && markersOf(n.id).length === 0 && ![...state.markers.values()].some(m => m.noteId === n.id && !m.deleted);
  if (empty) await deleteNote(n!.id);
  setFocusNote(n && !n.deleted ? n.id : null);
  currentNote = null;
}

function showNote(id: string) {
  if (!note(id) || note(id)!.deleted) { goHome(); return; }
  const open = () => {
    destroyHome();
    if (currentNote && currentNote !== id) { destroyNote(); }
    currentNote = id;
    setFocusNote(id);
    stage().scrollTop = 0;
    renderNote(stage(), id, goHome, openNote);
  };
  if (homeAlive() && takeSwipe() && !reducedMotion() && document.visibilityState === "visible") { swipeTo(open); return; }
  const card = homeAlive() ? cardFor(id) : null;
  if (!card) { open(); return; }
  const dive = diveInto(id);
  if (dive) {
    // the card drops into the hub and the view follows it; the page is drawn once the hub's light fills the screen
    dive.then(land => { if (location.hash === `#note-${id}`) open(); else route(); land(); });
    return;
  }
  card.style.setProperty("view-transition-name", "note");
  morph(open);
}

function openNote(id: string) { location.hash = `note-${id}`; }
function goHome() { if (location.hash) location.hash = ""; else route(); }

/** Something to type into until the page is drawn. An iPhone only brings up its keyboard for a field focused during the
    tap itself, and then keeps it up when the page takes over; letters typed in between are handed on. */
function holdKeyboard(): () => string {
  const i = document.createElement("input");
  i.className = "typeahead"; i.setAttribute("aria-label", "Note text"); i.autocomplete = "off";
  i.style.cssText = "position:fixed;left:0;top:30%;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none";
  document.body.appendChild(i);
  i.focus({ preventScroll: true });
  const gone = setTimeout(() => i.remove(), 5000);
  return () => { clearTimeout(gone); const typed = i.value; i.remove(); return typed; };
}

/** A new page, ready to type in: the paper used last, in the course used last. Both can be changed from the page. */
let making = false; // a second tap while the first page is on its way
async function newBlank(courseId?: string) {
  if (making) return;
  making = true;
  const typed = holdKeyboard();
  const cid = courseId && course(courseId) && !course(courseId)!.deleted ? courseId : courseForNew();
  const n = await newNote(cid, UNTITLED, "blank", null, null, { paper: state.meta.lastPaper || "blank" }).finally(() => { making = false; });
  typeOnOpen(n.id, typed);
  openNote(n.id);
}

($("#fileIn") as HTMLInputElement).onchange = e => {
  const input = e.target as HTMLInputElement, files = [...(input.files || [])];
  input.value = "";
  void importFiles(files);
};
/** Bring lecture files in as notes, whether picked or dropped, one at a time, and open the last one. */
let importing = false;
async function importFiles(files: File[]) {
  if (!files.length) return;
  if (importing) { toast("Still bringing in the last file. Try again in a moment."); return; }
  importing = true;
  let open: string | null = null, said = "";
  try {
    for (const f of files) {
      try {
        const r = await fileToHtml(f);
        // the PDF is saved on this device first, so a note never points at a file that isn't here
        if (r.file) await putFile(r.file);
        open = (await newNote(courseForNew(), r.title, "lecture", r.html, r.pdf || null, r.named ? { autoTitle: r.title } : {})).id;
        said = r.pdf ? `PDF imported as it is. Select words on a page to place a marker. ${whereItLives(r.pdf.fileId, r.file?.size || 0)}` : r.missing || "Lecture imported. Select any text to place a marker.";
      } catch (err) { said = (err as Error).message || "Couldn't read that file."; }
    }
  } finally { importing = false; }
  if (open) openNote(open);
  toast(said, 8000);
}

/* Re-render the home screen when data changes underneath it (sync pulls, settings edits). */
const refresh = debounce(() => { if (homeAlive() && !inRecall()) renderHome(stage(), homeHandlers(), true); }, 400);

async function seedWelcome() {
  if (state.meta.seeded) return;
  await ensureStarterCourse();
  const cid = liveCourses()[0].id;
  const n = await newNote(cid, "Start here: how markers work", "blank", null);
  const m = newMarker(n.id, "Markers are the only tool in LiveBoard", "explain");
  m.thread = [
    { role: "user", text: "What can a marker do?", at: Date.now() },
    { role: "marker", text: "Anything you'd reach for a toolbar for. Type what you want in plain words: **explain**, **give an example**, **turn this into a list**, **draw a diagram**, **e^0.5 * 2**, **link to** another note, or **remind me Friday**. Results that belong in your notes are written in, tinted until you keep them.", at: Date.now(), inserted: true }
  ];
  m.recallQ = "What is the one tool you use for everything in LiveBoard?";
  m.recallA = "Markers. Select text (or tap + on an empty line), then type what you want.";
  state.markers.set(m.id, m);
  await putMarker(m);
  const html = `<h2>Welcome to LiveBoard</h2>
<p><span data-marker="${m.id}">Markers are the only tool in LiveBoard</span><span data-pin="${m.id}"></span>. Tap its badge to open this one.</p>
<p>To place your own, select any words in this note and press <strong>Place marker</strong>. Then type what you want: explain it, expand it, calculate something, turn it into a list, draw it, or link it to another note.</p>
<p>On an empty line, tap the <strong>+</strong> in the margin to write or generate from a marker, like "outline what I know about this topic".</p>
<p></p>
<p>Every marker remembers how well you know it. Each morning, the <strong>Recall</strong> tab on the left edge of the home screen quizzes you on what you marked, and your answers move markers from unsure to mastered.</p>
<p>Need bold, headings or lists by hand? Tap <strong>Aa</strong> at the top of a note to show the classic tools.</p>`;
  await putNote({ ...n, html, plain: htmlText(html) });
  await putMeta({ seeded: true, welcomeId: n.id });
}

/** Sends a teacher to the presentations side. The preview can't leave its frame, so there it opens a new tab instead. */
/** A teacher's home is the classroom. In the app that is another page, so this leaves (returns true). In the
    single-file preview the classroom opens over the notes side in the same page, and start-up carries on underneath. */
function toPresentations() {
  if (import.meta.env.VITE_ARTIFACT) { if (!classroomShowing()) void openClassroom("teacher"); return false; }
  location.replace(classroomUrl("teacher"));
  return true;
}

/** The classroom (same origin) leaves a student's class questions in a small queue (marker-slides/app/notesLink.ts);
    each becomes a note here. The text is treated like any imported Markdown: sanitised, never run. */
const CLASS_NOTES_KEY = "lb-class-notes";
let takingClassNotes = false;
async function takeClassNotes() {
  if (takingClassNotes) return;
  takingClassNotes = true;
  try {
    let list: unknown;
    try { list = JSON.parse(localStorage.getItem(CLASS_NOTES_KEY) || "[]"); localStorage.removeItem(CLASS_NOTES_KEY); } catch { return; }
    const items = (Array.isArray(list) ? list : []).filter((n): n is { title: string; markdown: string } => !!n && typeof n.title === "string" && typeof n.markdown === "string").slice(0, 20);
    if (!items.length) return;
    for (const n of items) await newNote(courseForNew(), n.title.slice(0, 140), "lecture", mdToNoteHtml(n.markdown.slice(0, 200000)));
    refresh();
    toast(items.length === 1 ? "Your class questions were added to your notes." : `${items.length} sets of class questions were added to your notes.`, 6000);
  } finally { takingClassNotes = false; }
}

/** The dev switch's Start over: start over as a new user on this device. Signed-out notes and this device's settings go
 *  (the look is kept); an account's notes stay on the device and online, it's just signed out here. Then it opens with
 *  the sample notes and the tour (with the sides on, src/role.ts, the welcome dial asks first). Development only. */
async function freshStart(): Promise<boolean> {
  let fresh = false;
  try { fresh = localStorage.getItem(FRESH) === "1"; } catch { return false; }
  if (!fresh) return false;
  let signedIn = false;
  try {
    for (const k of Object.keys(localStorage)) {
      if (/^sb-.*-auth-token$/.test(k)) signedIn = true;
      if ((k.startsWith("lb-") && k !== "lb-theme" && k !== "lb-roles" && k !== "lb-teaching") || /^sb-.*-auth-token$/.test(k)) localStorage.removeItem(k); // the look and the dev sides stay
    }
  } catch { /* storage blocked: nothing to clear */ }
  if (signedIn) await sb?.auth.signOut({ scope: "local" }).catch(() => {}); // this device only; the account is untouched
  await new Promise<void>(res => { try { const r = indexedDB.deleteDatabase(ANON_DB); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch { res(); } });
  return true;
}

async function boot() {
  // Students get the notes app, teachers the presentations side; the choice is made once per device.
  applyPilot(openFeedback);
  watchTopLine();
  roleFromAddress();
  if (!PILOT) installDevSwitch(); // the dev switch is for development only (see src/devSwitch.ts); testers never see it
  const fresh = !import.meta.env.VITE_SHOWCASE && !PILOT && await freshStart();
  if (import.meta.env.VITE_SHOWCASE && !["student", "individual"].includes(getRole() || "")) setRole("student");
  // One personal account (src/role.ts): a new device goes straight in, and one that picked another side before opens as
  // the personal account. Only with the sides back on for development does a first run ask, on the welcome dial.
  const firstRun = !roleKept();
  const role = rolesOn() && firstRun ? await pickRole() : getRole()!;
  setRole(role); // kept, so the next visit isn't a first run
  // In the app a teacher goes straight to the classroom page. The single-file preview carries both sides in one page,
  // so there the notes side still starts up underneath and the classroom opens over it (route() does that).
  if (role === "teacher" && !location.hash && toPresentations()) return;
  $("#today")!.textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  // Whose notes these are is settled before anything is shown, so one account's notes never flash up for another.
  await migrateLegacyShared().catch(e => console.warn("legacy move", e));
  const owner = await bootOwner();
  const place = owner || landed.failed ? takePlace() : null; // where they were when they left to sign in
  if (landed.failed) history.replaceState(null, "", location.pathname);
  await openStore(owner);
  // A signed-in account gets its starter note only once it's known to be empty, so each new device doesn't add another.
  if (!owner) await seedWelcome();
  if (import.meta.env.VITE_ARTIFACT || (fresh && !owner)) await (await import("./demo")).seedDemo();
  installHomeListeners();
  const tb = $("#themeBtn")!, labelTheme = () => tb.setAttribute("aria-label", isDark() ? "Switch to light mode" : "Switch to dark mode");
  tb.onclick = toggleTheme; onTheme(labelTheme); labelTheme();
  const pb = $("#paletteBtn"); if (pb) pb.onclick = () => toggleThemePicker(pb);
  addEventListener("hashchange", () => closeThemePicker());
  const join = $("#discussionJoin") as HTMLAnchorElement;
  const pres = $("#presentationsLink") as HTMLAnchorElement;
  join.href = "#classes"; pres.href = classroomUrl("teacher");
  if (import.meta.env.VITE_ARTIFACT) pres.addEventListener("click", e => { e.preventDefault(); void openClassroom("teacher"); });
  onClassroomLeave(() => { void route(); refresh(); });
  $("#settingsBtn")!.onclick = () => openSettings(undefined, refresh);
  // a study session ends with a quiz, on the dial, of exactly what was marked during it
  initSession({ openNote, exitTicket: ids => { queueRecall(ids, "Exit ticket"); if (location.hash.startsWith("#note-")) goHome(); } });
  const ss = $("#syncState")!; // the sync line opens Settings, where waiting or refused items are explained
  ss.setAttribute("role", "button"); ss.tabIndex = 0;
  ss.onclick = () => openSettings(undefined, refresh);
  ss.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSettings(undefined, refresh); } };
  $("#searchBtn")!.onclick = () => openSearch(openNote);
  installDrop(files => void importFiles(files));
  // Review (header): exam cram, and the Pro screen (review games, lecture summaries) on the tab picked; ✦ Pro without Pro
  initReview({ openNote, refresh, startRecall: () => { const now = !location.hash; goHome(); setTimeout(() => dispatchEvent(new CustomEvent("lb-recall-now")), now ? 0 : 450); } });
  addEventListener("lb-open-pro", () => { void import("./pro/pro").then(m => m.openPro({ openNote, onClose: refresh })); }); // a locked seasonal theme
  document.addEventListener("keydown", e => {
    const typing = (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable='true']");
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); openSearch(openNote); }
  });
  addEventListener("hashchange", route);
  route();
  if (landed.failed && !owner) {
    // back from a sign-in that didn't happen: the same note, with everything still in it
    if (place && note(place.note)) backTo({ ...place, job: undefined });
    toast(landed.expired ? "That sign-in link has expired or was already used. Ask for a new email." : landed.cancelled ? "You didn't sign in. Your notes are still here." : "Signing in didn't work. Try again, or use your email.", 7000);
  }
  // the marker tour: once, right after the welcome, for the notes side (src/tour.ts); Settings → Help replays it
  const tour = () => startTour({ openNote, goHome, later: tourLater });
  /** The first-run tour waits for the dial: it never opens over a page someone has started writing on. */
  const tourLater = () => { if (location.hash) addEventListener("hashchange", tourLater, { once: true }); else setTimeout(() => { if (location.hash) tourLater(); else if (!tourDone()) tour(); }, 900); };
  addEventListener("lb-start-tour", () => { if (location.hash) goHome(); setTimeout(tour, 350); });
  if (import.meta.env.VITE_SHOWCASE) (await import("./showcase")).showcase(openNote, tour);
  if (firstRun && role !== "teacher" && role !== "parent" && !tourDone()) tourLater();
  // a parent asked to follow this student's progress: say so on the home screen (parents are one of the sides kept
  // for later, src/role.ts, so only with the sides on)
  if (role === "student" && rolesOn()) void noticeParentAsks(() => openSettings("parents", refresh));
  startLiveNotices();
  // the study crew: a cheer when a page is finished, and a notice when a classmate challenges you to a game
  if (role !== "teacher" && role !== "parent") startCrewNotices(openNote);
  installUpdates();
  onChange(k => { if (k !== "meta") refresh(); });
  // class questions a student added during a live lesson arrive as notes: now, and whenever this tab is looked at again
  void takeClassNotes();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void takeClassNotes(); });
  addEventListener("storage", e => { if (e.key === CLASS_NOTES_KEY) void takeClassNotes(); });
  initSync({
    beforeSwitch: async () => { flushNote(); await new Promise(r => setTimeout(r, 50)); },
    notice: msg => toast(msg, 6000)
  }).then(async pulled => {
    if (!owner) return;
    if (pulled && !state.meta.seeded) {
      // their own starter note, with a question in it, is waiting to be added: no second one
      if (!liveNotes().length && !(place?.job && await signedOutNotes())) { await seedWelcome(); refresh(); }
      else if (liveNotes().length) await putMeta({ seeded: true });
    }
    if (landed.google && !place && /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 && !matchMedia("(display-mode: standalone)").matches)
      toast("You're signed in here, in the browser. In LiveBoard on your home screen, sign in with the emailed code.", 9000);
    const here = place && (place.welcome && !place.job && !note(place.note) ? { ...place, note: state.meta.welcomeId || "" } : place);
    if (here && note(here.note)) { backTo(here); await offerClaim(); }
    else await offerClaim(place);
  }).catch(e => console.warn(e));
}

/** Back to the note they left to sign in, and to its marker, which carries on with what it had been asked. */
function backTo(p: Place) {
  if (p.marker && state.markers.get(p.marker)) resumeMarker(p.marker, p.job);
  if (currentNote === p.note) void route(); else openNote(p.note);
}

/** First sign-in on a device with signed-out notes: ask before moving them into the account (the device may be shared). */
async function offerClaim(place?: Place | null) {
  const count = await signedOutNotes();
  if (!count) return;
  const bar = document.createElement("div");
  bar.className = "claimbar";
  bar.setAttribute("role", "dialog");
  bar.setAttribute("aria-label", "Notes made while signed out");
  bar.innerHTML = `<p><b>${count} note${count === 1 ? " was" : "s were"} made on this device while signed out.</b> Add ${count === 1 ? "it" : "them"} to this account?</p><div class="row"><button class="btn primary" id="clYes">Add to my account</button><button class="btn" id="clNo">Keep separate</button></div>`;
  document.body.appendChild(bar);
  const done = async (move: boolean) => {
    bar.remove();
    await claimSignedOutNotes(move);
    if (move) { await openStore(state.owner); void push(); refresh(); if (place && note(place.note)) backTo(place); else route(); toast(`Added ${count} note${count === 1 ? "" : "s"} to your account.`); }
  };
  ($("#clYes", bar) as HTMLButtonElement).onclick = () => done(true);
  ($("#clNo", bar) as HTMLButtonElement).onclick = () => done(false);
}

/* App updates: offer a reload once a new version is downloaded, and save first. */
function installUpdates() {
  import("virtual:pwa-register").then(({ registerSW }) => {
    const update = registerSW({
      onNeedRefresh() {
        if (document.querySelector(".updatebar")) return;
        const bar = document.createElement("div");
        bar.className = "updatebar";
        bar.innerHTML = `<span>A new version of LiveBoard is ready.</span><button class="btn primary" id="upGo">Reload</button><button class="btn" id="upLater">Later</button>`;
        document.body.appendChild(bar);
        ($("#upLater", bar) as HTMLButtonElement).onclick = () => bar.remove();
        ($("#upGo", bar) as HTMLButtonElement).onclick = async () => { flushNote(); await new Promise(r => setTimeout(r, 150)); await update(true); };
      }
    });
  }).catch(() => { /* no service worker here */ });
  // A lazily loaded part of the app (PDF import, diagrams) was replaced by a newer deploy.
  addEventListener("vite:preloadError", e => {
    e.preventDefault();
    toast("LiveBoard was updated. Your notes are saved; reload the page to use this feature.", 8000);
  });
}

/* Saving on the device failed (storage full, or blocked by the browser): say so, instead of failing silently. */
addEventListener("unhandledrejection", e => {
  const r = e.reason as { name?: string; inner?: { name?: string }; message?: string } | undefined;
  const name = `${r?.name || ""} ${r?.inner?.name || ""}`;
  if (/QuotaExceeded/.test(name)) toast("This device is out of storage space, so your latest change couldn't be saved. Free up space, then keep going.", 10000);
  else if (/DatabaseClosed|InvalidState|UnknownError|Abort/.test(name)) toast("Couldn't save on this device just now. Reload the page; anything already saved is safe.", 8000);
});

boot().catch(err => {
  console.error(err);
  const storage = /IndexedDB|MissingAPI|SecurityError|InvalidState|DatabaseClosed|Open|Quota/i.test(`${err?.name} ${err?.message}`);
  stage().innerHTML = storage
    ? `<div class="fatal"><h2>LiveBoard can't save on this browser</h2><p>LiveBoard keeps your notes on this device, and this browser is blocking that. This usually happens in a private window, or when a school or work policy turns off site storage.</p><p>Open LiveBoard in a normal window, or allow site data for this site in the browser's settings.</p></div>`
    : `<div class="fatal"><h2>LiveBoard couldn't start</h2><p>Reload the page. If it keeps happening, your notes are still saved on this device; contact support with this message:</p><p class="muted small">${esc(String(err?.message || err)).slice(0, 300)}</p></div>`;
});
