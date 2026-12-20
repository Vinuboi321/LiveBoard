import { aiHealth } from "./ai";
import { openFeedback } from "./feedback";
import { ACCOUNTS } from "./pilot";
import { blockedCount, course, exportAll, liveCourses, pendingCount, putCourse, putMeta, rekeyRefused, restoreBackup, state, wipeLocal } from "./store";
import { createClass, currentUser, deleteAccountData, reuploadAfterErase, signIn, signOut, syncConfigured, verifyCode } from "./sync";
import { MAX_BACKUP_BYTES, validateBackup } from "./backup";
import { $, armButton, esc, toast } from "./util";
import { setTheme, themeChoice, type ThemeChoice } from "./theme";
import { themeCardsHTML, wireThemeCards } from "./themePicker";
import { legalUrl } from "./legal";
import { classroomUrl, getRole, rolesOn, setRole, type Role } from "./role";
import { openClassroom } from "./classroom/open";
import { parentsSectionHTML, wireParentsSection } from "./parents/studentSide";

export { classroomUrl };

/* Settings: account, AI status, courses and classes, backup. */
function blockedReasons() {
  const r = new Set(state.blocked.values());
  return [r.has("too-large") ? "Some are too large for the server (split very long notes into smaller ones)." : "", r.has("refused") ? "Some were refused, usually because they came from a backup of another account." : ""].filter(Boolean).join(" ");
}
let panel: HTMLElement | null = null;

let opener: HTMLElement | null = null; // what had focus before Settings opened, to go back to when it closes
export function closeSettings() {
  if (!panel) return;
  panel.remove(); panel = null;
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}

export async function openSettings(section?: string, onChanged?: () => void) {
  closeSettings();
  panel = document.createElement("div");
  panel.className = "sheetwrap";
  panel.innerHTML = `<div class="sheet" role="dialog" aria-label="Settings" aria-modal="true"><div class="sheethead"><h2>Settings</h2><button class="mx" id="sClose" aria-label="Close settings">×</button></div><div class="sheetbody" id="sBody">Loading…</div></div>`;
  opener ??= document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  document.body.appendChild(panel);
  // a dialog: focus moves into it, and Tab cycles inside it until it closes
  panel.querySelector<HTMLElement>("#sClose")?.focus({ preventScroll: true });
  panel.addEventListener("pointerdown", e => { if (e.target === panel) closeSettings(); });
  $("#sClose", panel)!.onclick = closeSettings;
  const ai = await aiHealth();
  if (!panel) return;
  const user = currentUser();
  const courses = liveCourses();
  const role: Role = getRole() || "student", school = role !== "individual" && role !== "parent"; // class sharing, exam dates and leaderboards are school things
  const parent = role === "parent"; // a parent has no notes here: just their account, the look, help
  const sides = rolesOn(); // one personal account, unless the other sides are back for development (src/role.ts)
  $("#sBody", panel)!.innerHTML = `
    <section id="account"><h3>Account</h3>
      ${sides ? `<p class="muted classroom-row">You're using LiveBoard ${{ individual: "for <b>yourself</b>: notes, notebooks and a calendar, with no class features.", student: `as a <b>student</b>. In class, <a class="classroom-link" id="studentDiscussion" href="${esc(classroomUrl("student"))}">join a live lesson</a> with your teacher's code.`, teacher: `as a <b>teacher</b>: <a class="classroom-link" id="teacherPresentation" href="${esc(classroomUrl("teacher"))}">Presentations</a> and live classes, plus <a class="classroom-link" href="#teacher">Worksheets</a> from your PDFs.`, parent: "as a <b>parent</b>: you follow how your student is doing, once they allow it." }[role]}</p>
      <div class="seg roleseg" id="sRole" role="radiogroup" aria-label="Use LiveBoard as">${(["individual", "student", "parent", "teacher"] as const).filter(r => !import.meta.env.VITE_SHOWCASE || r === "student" || r === "individual").map(r => `<button role="radio" data-to="${r}" aria-checked="${role === r}">${{ individual: "Just me", student: "Student", teacher: "Teacher", parent: "Parent" }[r]}</button>`).join("")}</div>`
        : `<p class="acctkind"><b>Personal account</b><span class="muted">Your notes, courses, classes and crew, in one place.</span></p>`}
      ${!syncConfigured() ? `<p class="muted">Notes are saved on this device only. Export a backup to move them.</p>`
        : user ? `<p>Signed in as <b>${esc(user.email)}</b>. Notes sync across your devices.${pendingCount() ? ` <span class="muted">${pendingCount()} change${pendingCount() === 1 ? "" : "s"} waiting to upload.</span>` : ""}</p>
          <div class="row"><button class="btn" id="sOut">Sign out</button><button class="btn" id="sOutRemove" title="Also delete this account's notes from this device once they're uploaded">Sign out and remove from this device</button></div>
          <p class="muted small">Signing out keeps a copy on this device for next time, unless you remove it. Someone else signing in here never sees it.${sides ? "" : " To switch accounts, sign out, then sign in with the other email."}</p>`
        : !ACCOUNTS ? `<p class="muted">In this test version your notes are saved on this device. Export a backup below to keep a copy.</p>`
        : `<p class="muted">${parent ? "Sign in to connect to your student." : "Sign in to sync notes across devices, use AI markers and join a class."}</p><form id="sIn"><div class="row"><input type="email" id="sEmail" required placeholder="Your email" autocomplete="email" aria-label="Your email"><button class="btn primary">Email me a sign-in link</button></div>
          <label class="agree"><input type="checkbox" id="sAgree" required> <span>I'm 13 or older and agree to the <a href="${legalUrl("terms")}" target="_blank" rel="noopener">Terms</a> and <a href="${legalUrl("privacy")}" target="_blank" rel="noopener">Privacy Policy</a>.</span></label></form>
          <form class="row" id="sCode" hidden><input id="sCodeIn" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="Code from the email" aria-label="Code from the email"><button class="btn primary">Sign in</button></form>
          <p class="muted small" id="sCodeHint" hidden>Tap the link in the email, or type the code from it here. On iPad, use the code if you added LiveBoard to your home screen.</p>`}
      ${user && state.meta.erasedAt ? `<div class="restorebox" role="alert"><p><b>This account's online notes were deleted</b> from another device. The notes on this device weren't uploaded again, and they stay here only.</p><div class="row"><button class="btn" data-export>Download a backup</button><button class="btn" id="sReupload">Upload them again as my account's notes</button></div></div>` : ""}
      ${user && !state.meta.erasedAt && blockedCount() ? `<div class="restorebox" role="alert"><p><b>${blockedCount()} item${blockedCount() === 1 ? "" : "s"} couldn't upload.</b> ${blockedReasons()} They are kept on this device and aren't counted as saved, so this device's copy can't be removed until they're fixed.</p><div class="row"><button class="btn" data-export>Download a backup</button>${[...state.blocked.values()].includes("refused") ? `<button class="btn" id="sRekey">Upload them as new copies</button>` : ""}</div></div>` : ""}
      ${parent ? "" : `<label class="field">Your name${role === "individual" ? "" : sides ? " (shown on class leaderboards and to a parent you connect)" : " (shown on class leaderboards)"}<input id="sName" maxlength="40" value="${esc(state.meta.displayName)}" placeholder="First name"></label>`}
    </section>
    ${role === "student" && sides ? parentsSectionHTML() : ""}
    <section><h3>Appearance</h3>
      <div class="thgrid" id="sPalette" role="group" aria-label="App theme">${themeCardsHTML()}</div>
      <div class="seg themeseg" id="sTheme" role="radiogroup" aria-label="Theme">${(["system", "light", "dark"] as const).map(t => `<button role="radio" data-theme-pick="${t}" aria-checked="${themeChoice() === t}">${t === "system" ? "Match device" : t === "light" ? "Light" : "Dark"}</button>`).join("")}</div>
      <p class="muted">Saved on this device only. Each note can have its own sheet colour too: open a note, then Page → Sheet colour.</p>
    </section>
    <section><h3>Help</h3>
      <div class="row">${role !== "teacher" && !parent ? `<button class="btn" id="sTour">Take the marker tour</button>` : ""}<button class="btn" id="sFeedback">Send feedback</button></div>
    </section>
    ${parent ? "" : `<section><h3>AI markers</h3>
      <p class="${ai.ai ? "" : "muted"}">${ai.ai ? `Connected${ai.model ? ` · ${esc(ai.model)}` : ""}.` : "Not available. Math, formatting, links and reminders still work."}</p>
    </section>
    <section id="classes" class="${school ? "" : "noclass"}"><h3>${school ? "Courses and classes" : "Notebooks"}</h3>
      <p class="muted pilothide">${school ? "Share a course as a class to get a class leaderboard. Anyone with the code can join." : "Each notebook has its own colour on the dial. Rename them here, and give one a date when you're getting ready for something: an exam, an interview, a talk."}</p>
      <div class="clist">${courses.map(c => `<div class="crow" data-id="${c.id}"><span class="dot" style="background:${c.color}"></span><input class="cname" value="${esc(c.name)}" maxlength="32" aria-label="${school ? "Course" : "Notebook"} name">
        ${role === "individual" ? `<span class="goal" role="group" aria-label="What ${esc(c.name)} is getting ready for"><span>Getting ready for</span><input class="cgoal" value="${esc(c.goal || "")}" maxlength="40" placeholder="e.g. AWS exam" aria-label="What you're getting ready for with ${esc(c.name)}"><input type="date" class="cexam" value="${esc(c.examDate || "")}" aria-label="When it is"></span>`
          : `<label class="exam" title="Exam date, used by “remind me before the exam”"><span>Exam</span><input type="date" class="cexam" value="${esc(c.examDate || "")}" aria-label="Exam date for ${esc(c.name)}"></label>`}
        ${c.classCode ? `<span class="code" title="Class code">${esc(c.classCode)}</span>` : `<button class="btn small" data-share="${c.id}" ${user ? "" : "disabled title='Sign in first'"}>Share as class</button>`}</div>`).join("")}</div>
      ${school ? `<p class="row pilothide"><a class="btn" id="sJoin" href="#classes">Join a class with a code</a><span class="muted small">Your classes, and any live lesson, are under Classes.</span></p>` : ""}
      ${user || !school ? "" : `<p class="muted small pilothide">${syncConfigured() ? "Sign in to share a course as a class." : "Classes need an account."}</p>`}
    </section>`}
    <section><h3>Backup</h3>
      ${import.meta.env.VITE_ARTIFACT ? `<p class="muted small">This is a preview filled with sample notes. Backups download from the installed app.</p><button class="btn" id="sDemo">Remove sample notes</button>` : `<div class="row"><button class="btn" id="sExport">Download backup</button><label class="btn" for="sImport">Restore backup</label><input type="file" id="sImport" accept="application/json,.json" hidden></div>`}
      <button class="btn danger" id="sWipe">Delete everything on this device</button>
      ${user ? `<button class="btn danger" id="sDelServer">Delete my account data</button><p class="muted small">Deletes everything this account stored online and the copy on this device, including changes that haven't uploaded. Download a backup first if you want to keep anything. Other devices signed in to this account keep their own copies but can no longer upload them.</p>` : ""}
    </section>
    <p class="muted small legalrow">LiveBoard · notes are stored on your device${syncConfigured() ? " and, when signed in, in your account" : ""}. <a href="${legalUrl("privacy")}" target="_blank" rel="noopener">Privacy Policy</a> · <a href="${legalUrl("terms")}" target="_blank" rel="noopener">Terms</a> · <a href="${legalUrl("cookies")}" target="_blank" rel="noopener">Cookies</a> · <a href="${legalUrl("licenses")}" target="_blank" rel="noopener">Licences</a> · <a href="mailto:26menonv@gmail.com">Contact</a></p>`;
  panel.querySelectorAll<HTMLButtonElement>("[data-export]").forEach(b => b.onclick = () => ($("#sExport", panel!) as HTMLButtonElement | null)?.click());
  const tour = $("#sTour", panel); if (tour) tour.onclick = () => { closeSettings(); dispatchEvent(new Event("lb-start-tour")); };
  $("#sFeedback", panel)!.onclick = () => { closeSettings(); openFeedback(); };
  panel.querySelectorAll<HTMLElement>("[data-theme-pick]").forEach(b => b.onclick = () => {
    setTheme(b.dataset.themePick as ThemeChoice);
    panel!.querySelectorAll("[data-theme-pick]").forEach(x => x.setAttribute("aria-checked", String(x === b)));
    $("#sPalette", panel!)!.innerHTML = themeCardsHTML();
  });
  const pal = $("#sPalette", panel)!;
  wireThemeCards(pal, () => { pal.innerHTML = themeCardsHTML(); }, false);
  $("#sRole", panel)?.addEventListener("click", e => {
    const to = (e.target as HTMLElement).closest<HTMLElement>("[data-to]")?.dataset.to as Role | undefined;
    if (!to || to === role) return;
    closeSettings();
    setRole(to);
    if (import.meta.env.VITE_SHOWCASE) { location.reload(); return; }
    if (to === "teacher") void openClassroom("teacher");
    else if (location.hash) location.hash = ""; else onChanged?.();
  });
  const name = $("#sName", panel) as HTMLInputElement | null;
  if (name) name.onchange = () => putMeta({ displayName: name.value.trim() });
  void wireParentsSection(panel);
  const out = async (removeDeviceCopy: boolean) => {
    try {
      const r = await signOut({ removeDeviceCopy });
      toast(removeDeviceCopy ? "Signed out and removed from this device. Your notes are in your account." : r.unsynced ? `Signed out. ${r.unsynced} change${r.unsynced === 1 ? " is" : "s are"} kept on this device and will upload when you sign in again.` : "Signed out. Your notes are in your account.", 5000);
      setTimeout(() => location.reload(), 900);
    } catch (err) { toast((err as Error).message, 7000); }
  };
  $("#sOut", panel)?.addEventListener("click", () => out(false));
  const outRm = $("#sOutRemove", panel);
  if (outRm) armButton(outRm, "Sign out and remove from this device", "Tap again to remove this device's copy", () => out(true));
  ($("#sIn", panel) as HTMLFormElement | null)?.addEventListener("submit", async e => {
    e.preventDefault();
    const email = ($("#sEmail", panel!) as HTMLInputElement).value.trim();
    try {
      await signIn(email, ($("#sAgree", panel!) as HTMLInputElement).checked);
      toast(`Check ${email} for a sign-in email.`, 5000);
      $("#sCode", panel!)!.hidden = false; $("#sCodeHint", panel!)!.hidden = false;
      ($("#sCodeIn", panel!) as HTMLInputElement).focus();
    } catch (err) { toast((err as Error).message, 6000); }
  });
  ($("#sCode", panel) as HTMLFormElement | null)?.addEventListener("submit", async e => {
    e.preventDefault();
    const email = ($("#sEmail", panel!) as HTMLInputElement).value.trim(), code = ($("#sCodeIn", panel!) as HTMLInputElement).value.trim();
    if (!code) return;
    try { await verifyCode(email, code); toast("Signed in."); void openSettings("account", onChanged); }
    catch (err) { toast((err as Error).message, 6000); }
  });
  const delSrv = $("#sDelServer", panel);
  if (delSrv) armButton(delSrv, "Delete my account data", "Tap again: deletes it online and on this device", async () => {
    try {
      await deleteAccountData();
      toast("Your notes, markers and class points were deleted online and from this device.", 7000);
      setTimeout(() => location.reload(), 1200);
    } catch (err) { toast((err as Error).message, 7000); }
  });
  $("#sReupload", panel)?.addEventListener("click", async () => {
    try { await reuploadAfterErase(); toast("Uploading this device's notes as your account's online copy."); openSettings(); }
    catch (err) { toast((err as Error).message, 6000); }
  });
  $("#sRekey", panel)?.addEventListener("click", async () => {
    const n = await rekeyRefused();
    toast(n ? `Saved ${n} item${n === 1 ? "" : "s"} as new copies; uploading them now.` : "Nothing to fix.");
    openSettings();
  });
  panel.querySelectorAll<HTMLInputElement>(".cname").forEach(inp => inp.onchange = async () => {
    const c = course(inp.closest<HTMLElement>(".crow")!.dataset.id!);
    if (c && inp.value.trim()) { await putCourse({ ...c, name: inp.value.trim().toUpperCase() }); onChanged?.(); }
  });
  panel.querySelectorAll<HTMLInputElement>(".cexam").forEach(inp => inp.onchange = async () => {
    const c = course(inp.closest<HTMLElement>(".crow")!.dataset.id!);
    if (c) { await putCourse({ ...c, examDate: /^\d{4}-\d\d-\d\d$/.test(inp.value) ? inp.value : null }); onChanged?.(); }
  });
  panel.querySelectorAll<HTMLInputElement>(".cgoal").forEach(inp => inp.onchange = async () => {
    const c = course(inp.closest<HTMLElement>(".crow")!.dataset.id!);
    if (c) { await putCourse({ ...c, goal: inp.value.trim().slice(0, 40) || null }); onChanged?.(); }
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-share]").forEach(b => b.onclick = async () => {
    const c = course(b.dataset.share!);
    if (!c) return;
    try {
      const r = await createClass(c.name, state.meta.displayName);
      await putCourse({ ...c, classId: r.id, classCode: r.code });
      toast(`Class created. Share the code ${r.code} with classmates.`, 6000);
      openSettings("classes", onChanged);
    } catch (err) { toast((err as Error).message); }
  });
  const sj = $("#sJoin", panel); if (sj) sj.onclick = () => closeSettings();
  if ($("#sExport", panel)) $("#sExport", panel)!.onclick = async () => {
    const blob = new Blob([await exportAll()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `liveboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  if ($("#sImport", panel)) ($("#sImport", panel) as HTMLInputElement).onchange = async e => {
    const input = e.target as HTMLInputElement, f = input.files?.[0];
    input.value = "";
    if (!f) return;
    if (f.size > MAX_BACKUP_BYTES) { toast("That backup is too large to restore here."); return; }
    let b: ReturnType<typeof validateBackup>;
    try { b = validateBackup(await f.text()); }
    catch (err) { toast((err as Error).message || "Couldn't read that backup.", 6000); return; }
    // Show what will happen before anything changes.
    const box = document.createElement("div");
    box.className = "restorebox";
    const s = b.summary;
    box.innerHTML = `<p><b>Restore this backup?</b>${s.exportedAt ? ` <span class="muted small">Made ${esc(new Date(s.exportedAt).toLocaleString())}</span>` : ""}</p>
      <p>${s.notes} note${s.notes === 1 ? "" : "s"}, ${s.markers} marker${s.markers === 1 ? "" : "s"} and ${s.courses} course${s.courses === 1 ? "" : "s"} will be added.${s.replaces ? ` ${s.replaces} item${s.replaces === 1 ? "" : "s"} already here will be replaced by the backup's version.` : " Nothing here is replaced."}</p>
      <div class="row"><button class="btn primary" id="rGo">Restore</button><button class="btn" id="rSave">Download what's here first</button><button class="btn" id="rNo">Cancel</button></div>`;
    $("#sExport", panel!)!.closest("section")!.appendChild(box);
    $("#rNo", box)!.onclick = () => box.remove();
    $("#rSave", box)!.onclick = () => $("#sExport", panel!)!.click();
    $("#rGo", box)!.onclick = async () => {
      try { await restoreBackup(b); toast("Backup restored."); onChanged?.(); closeSettings(); }
      catch (err) { console.warn(err); toast("Couldn't restore that backup. Nothing was changed.", 6000); }
    };
  };
  const demoBtn = $("#sDemo", panel);
  if (demoBtn) armButton(demoBtn, "Remove sample notes", "Tap again to remove them", async () => {
    const { removeDemo } = await import("./demo");
    await removeDemo();
    toast("Sample notes removed.");
    closeSettings();
    onChanged?.();
  });
  armButton($("#sWipe", panel)!, "Delete everything on this device", "Tap again to delete all local notes", () => wipeLocal());
  if (section) $(`#${section}`, panel)?.scrollIntoView({ block: "start" });
}

document.addEventListener("keydown", e => {
  if (!panel) return;
  if (e.key === "Escape") { closeSettings(); return; }
  if (e.key !== "Tab") return;
  const all = [...panel.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.hasAttribute("disabled") && x.offsetParent !== null);
  if (!all.length) return;
  const first = all[0], last = all[all.length - 1], at = document.activeElement;
  if (!panel.contains(at)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
});
