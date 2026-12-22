import { currentUser, myParents, parentAnswer, parentInvite, parentUnlink, sessionKnown, syncConfigured, type ParentLink } from "../sync";
import { armButton, esc, toast } from "../util";

/*
  The student's side of parents (Settings → Parents): get a code for a parent, allow or turn down a parent who asked,
  and stop sharing. What a parent sees is spelled out right there.
*/

type Src = { list(): Promise<ParentLink[]>; invite(): Promise<{ code: string; expires_at: string } | undefined>; answer(id: string, allow: boolean): Promise<unknown>; unlink(id: string): Promise<unknown>; ok(): boolean };
const server: Src = { list: myParents, invite: parentInvite, answer: parentAnswer, unlink: parentUnlink, ok: () => syncConfigured() && !!currentUser() };
function sample(): Src {
  const rows: ParentLink[] = [{ id: "s-mom", parent_name: "Mom", parent_email: "mom@example.com", status: "active", started_by: "student", code: null, expires_at: null }];
  return {
    ok: () => true, list: async () => rows.map(r => ({ ...r })),
    invite: async () => { const code = "K7Q2M9XP", exp = new Date(Date.now() + 7 * 864e5).toISOString(); const i = rows.findIndex(r => r.status === "open"); if (i >= 0) rows.splice(i, 1); rows.push({ id: "s-code", parent_name: "", parent_email: null, status: "open", started_by: "student", code, expires_at: exp }); return { code, expires_at: exp }; },
    answer: async (id, allow) => { const i = rows.findIndex(r => r.id === id); if (i >= 0) { if (allow) rows[i].status = "active"; else rows.splice(i, 1); } },
    unlink: async id => { const i = rows.findIndex(r => r.id === id); if (i >= 0) rows.splice(i, 1); }
  };
}
const src: Src = import.meta.env.VITE_ARTIFACT ? sample() : server;

export const WHAT_PARENTS_SEE = "Whether you did recall each day and how it went, your streak, Focus time, and how many markers in each subject are unsure, getting there or mastered, with your learning map as stars. Never your notes, what you marked, your answers or grades.";

/** `linkedOnly`: with one personal account (src/role.ts) nobody new connects a parent, so there's no section to show; but
    someone who connected one before must still be able to see that and stop it, so it appears when there's a link or a
    request. */
export function parentsSectionHTML(linkedOnly = false) {
  return `<section id="parents"${linkedOnly ? " data-linked-only hidden" : ""}><h3>Parents</h3>
    <p class="muted">${linkedOnly ? "A parent connected to your account can follow how you're doing." : "Let a parent follow how you're doing."} They see: ${esc(WHAT_PARENTS_SEE)}</p>
    <div id="sParents"><p class="muted small">Loading…</p></div></section>`;
}

/** Fills in the Parents section. */
export async function wireParentsSection(panel: HTMLElement) {
  const box = panel.querySelector<HTMLElement>("#sParents");
  if (!box) return;
  const section = box.closest<HTMLElement>("#parents")!, linkedOnly = section.hasAttribute("data-linked-only");
  if (linkedOnly && (import.meta.env.VITE_ARTIFACT || !src.ok())) return;
  const draw = async () => {
    if (!src.ok()) { box.innerHTML = `<p class="muted small">${syncConfigured() ? "Sign in (above) to connect a parent." : "Connecting a parent needs an account, which this version doesn't have yet."}</p>`; return; }
    let rows: ParentLink[];
    try { rows = await src.list(); if (linkedOnly) { rows = rows.filter(r => r.status !== "open"); section.hidden = !rows.length; if (!rows.length) return; } } catch (e) { if (linkedOnly) section.hidden = false; // say it couldn't load rather than hide a link that may be there
      box.innerHTML = `<p class="muted small">${esc((e as Error).message)}</p>`; return; }
    const asking = rows.filter(r => r.status === "asked"), on = rows.filter(r => r.status === "active"), open = rows.find(r => r.status === "open");
    const who = (r: ParentLink) => `<b>${esc(r.parent_name || "A parent")}</b>${r.parent_email ? ` <span class="muted small">${esc(r.parent_email)}</span>` : ""}`;
    box.innerHTML = `
      ${asking.length ? `<div class="parentlist">${asking.map(r => `<div class="parentrow asking"><span class="who">${who(r)} wants to follow your progress.</span><button class="btn primary small" data-allow="${esc(r.id)}">Allow</button><button class="btn small" data-deny="${esc(r.id)}">No</button></div>`).join("")}
        <p class="muted small">Only allow someone you know. The email shown is the account that asked.</p></div>` : ""}
      ${on.length ? `<div class="parentlist">${on.map(r => `<div class="parentrow"><span class="who">${who(r)} can see your progress.</span><button class="btn small" data-stop="${esc(r.id)}">Stop sharing</button></div>`).join("")}</div>` : ""}
      ${open?.code ? `<div class="parentrow"><span class="who">Give this code to your parent. They enter it on the parent side of LiveBoard, then you allow it here. <span class="muted small">Good until ${esc(new Date(open.expires_at!).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}.</span></span><span class="pcode" id="sPCode">${esc(open.code)}</span><button class="btn small" id="sPCopy">Copy</button><button class="linkbtn" data-stop="${esc(open.id)}">Cancel code</button></div>`
        : linkedOnly ? "" : `<div class="row"><button class="btn" id="sPInvite">Get a code for a parent</button></div>`}`;
    box.querySelectorAll<HTMLButtonElement>("[data-allow]").forEach(b => b.onclick = async () => { try { await src.answer(b.dataset.allow!, true); toast("Allowed. They can see your progress now."); void draw(); } catch (e) { toast((e as Error).message); } });
    box.querySelectorAll<HTMLButtonElement>("[data-deny]").forEach(b => b.onclick = async () => { try { await src.answer(b.dataset.deny!, false); void draw(); } catch (e) { toast((e as Error).message); } });
    box.querySelectorAll<HTMLButtonElement>("[data-stop]").forEach(b => armButton(b, b.textContent || "Stop sharing", "Tap again to stop", async () => { try { await src.unlink(b.dataset.stop!); void draw(); } catch (e) { toast((e as Error).message); } }));
    box.querySelector<HTMLElement>("#sPInvite")?.addEventListener("click", async () => { try { await src.invite(); void draw(); } catch (e) { toast((e as Error).message); } });
    box.querySelector<HTMLElement>("#sPCopy")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(open!.code!); toast("Code copied."); } catch { toast("Select the code to copy it."); } });
  };
  await draw();
}

/** On the student's home screen: a parent asked to follow their progress. Shown once per visit. */
export async function noticeParentAsks(openParents: () => void) {
  if (import.meta.env.VITE_ARTIFACT) return;
  await Promise.race([sessionKnown, new Promise<void>(r => setTimeout(r, 5000))]);
  if (!src.ok() || document.querySelector(".parentask")) return;
  let asking: ParentLink[] = [];
  try { asking = (await src.list()).filter(r => r.status === "asked"); } catch { return; }
  if (!asking.length) return;
  const bar = document.createElement("div");
  bar.className = "parentask"; bar.setAttribute("role", "status");
  bar.innerHTML = `<p><b>${esc(asking[0].parent_name || "A parent")}</b>${asking.length > 1 ? ` and ${asking.length - 1} more` : ""} asked to follow your progress.</p><button class="btn primary small" id="paReview">Review</button><button class="mx" id="paX" aria-label="Not now">×</button>`;
  document.body.appendChild(bar);
  bar.querySelector<HTMLElement>("#paReview")!.onclick = () => { bar.remove(); openParents(); };
  bar.querySelector<HTMLElement>("#paX")!.onclick = () => bar.remove();
}
