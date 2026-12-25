/* The sign-in form, the same in Settings and in a marker's card: the 13-or-older and Terms box, Google (only while the
   Supabase project has it on), and the emailed link and code. */
import "./signInForm.css";
import googleG from "./google-g.png";
import { rememberPlace, type Place } from "./afterSignIn";
import { legalUrl } from "./legal";
import { patchNote, state } from "./store";
import { googleKnown, googleOn, signIn, signInWithGoogle, verifyCode } from "./sync";
import { $, toast } from "./util";

export const signInHTML = () => `<form id="sIn" class="signin"><div class="row"><input type="email" id="sEmail" required placeholder="Your email" autocomplete="email" aria-label="Your email"><button class="btn primary">Email me a sign-in link</button></div>
  <label class="agree"><input type="checkbox" id="sAgree" required> <span>I'm 13 or older and agree to the <a href="${legalUrl("terms")}" target="_blank" rel="noopener">Terms</a> and <a href="${legalUrl("privacy")}" target="_blank" rel="noopener">Privacy Policy</a>.</span></label></form>
  <form class="row" id="sCode" hidden><input id="sCodeIn" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="Code from the email" aria-label="Code from the email"><button class="btn primary">Sign in</button></form>
  <p class="muted small" id="sCodeHint" hidden>Tap the link in the email, or type the code from it here. On iPad, use the code if you added LiveBoard to your home screen.</p>`;

/** `place` says where to come back to; `done` runs once a code is accepted (the page then reopens as the account). */
export function bindSignIn(root: HTMLElement, place: () => Omit<Place, "at">, done: () => void = () => {}) {
  const form = $("#sIn", root) as HTMLFormElement | null, code = $("#sCode", root) as HTMLFormElement | null;
  if (!form || !code) return;
  const email = $("#sEmail", root) as HTMLInputElement, agree = $("#sAgree", root) as HTMLInputElement, codeIn = $("#sCodeIn", root) as HTMLInputElement;
  const leaving = async () => {
    const p = place();
    // a question asked in the starter note makes it a note of theirs, so it's offered to the account with the rest
    if (p.job) await patchNote(p.note, {});
    rememberPlace({ ...p, welcome: !!p.note && p.note === state.meta.welcomeId });
  };
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const to = email.value.trim();
    try {
      await signIn(to, agree.checked);
      await leaving();
      toast(`Check ${to} for a sign-in email.`, 5000);
      code.hidden = false; $("#sCodeHint", root)!.hidden = false;
      codeIn.focus();
    } catch (err) { toast((err as Error).message, 6000); }
  });
  code.addEventListener("submit", async e => {
    e.preventDefault();
    const typed = codeIn.value.trim();
    if (!typed) return;
    try { await leaving(); await verifyCode(email.value.trim(), typed); toast("Signed in."); done(); }
    catch (err) { toast((err as Error).message, 6000); }
  });

  const showGoogle = (on: boolean) => {
    const was = $("#sGoogle", form);
    if (!on) { was?.remove(); $(".signor", form)?.remove(); if (was) form.append(agree.closest(".agree")!); return; }
    if (was) return;
    const b = document.createElement("button"), or = document.createElement("p");
    b.type = "button"; b.id = "sGoogle"; b.className = "gbtn";
    b.innerHTML = `<img src="${googleG}" alt="" width="20" height="20"><span>Sign in with Google</span>`;
    or.className = "signor"; or.textContent = "or";
    form.prepend(agree.closest(".agree")!, b, or); // the box covers both ways in, so it comes first
    b.onclick = async () => {
      if (!agree.reportValidity()) return;
      b.disabled = true;
      try { await leaving(); await signInWithGoogle(agree.checked); }
      catch (err) { b.disabled = false; toast((err as Error).message, 6000); if (!googleKnown()) showGoogle(false); }
    };
    addEventListener("pageshow", () => { b.disabled = false; }); // back from Google without signing in
  };
  showGoogle(googleKnown());
  void googleOn().then(showGoogle);
}
