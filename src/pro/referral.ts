import { esc, toast } from "../util";
import { accounts, billingFailed, billingLoaded, ensureCode, onBilling, openPortal, referral, referralLink, refresh, signedIn } from "./billing";
import { LAUNCH_ENDS, launchOpen, now, PLANS, proState, REFERRAL_CAP_MONTHS, setPro } from "./plan";

/* "Refer a friend" and "Your Pro": plain markup, styled in the billing block at the end of pro.css (Astra restyles).

   Markup hooks
     Paywall, during the launch (pro.ts paywall()):
       .pwplans.pwlaunch > .pwfree ; button.pwgo#pwGo ("Activate Pro") ; p.pwfine
     Paywall, after the launch:
       .pwplans.pwbuy[data-open="true|false"] > .pwpick > button[data-plan][role=radio][aria-checked]
         ; .pwsignin > p + button#pwSignIn   (signed out: the one line about needing an account)
         ; button.pwgo#pwGo                  (checkout; disabled with "isn't open yet" when Stripe isn't set up)
         ; p.pwfine ; p.pwthanks             (only for people who had Pro free during the launch)
     Referral card (paywall after the launch, and Your Pro):
       section.rfcard[data-state="out|loading|ready|error"] > .rfhead > (span.rftag, h3, p)
         ; .rflink > input#rfLink[readonly] + button#rfCopy + button#rfShare   (ready)
         ; dl.rfstats > div[data-k="joined|months|until"] > dt + dd           (ready)
         ; p.rfrule ; p.rfdone (cap reached) ; button#rfRetry (error) ; .pwsignin (signed out, only when asked for)
     Your Pro (from the games tab's footer, for anyone with Pro):
       section.pyours[data-source="launch|trial|device|stripe|referral"] > button.linkbtn#pyBack ; h2 ; p.pystat[data-status]
         ; .pyacts > button#pyManage (paid) | button#pyOff (this device's Pro) ; then the referral card after the launch
*/

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
/** The last day of launch Pro, said the way people say it ("through January 15"). */
export const launchLastDay = () => new Date(LAUNCH_ENDS - 1).toLocaleDateString(undefined, { month: "long", day: "numeric" });
export const signInLine = (what = "Buying Pro and referring friends need an account.") =>
  `<div class="pwsignin"><p>${esc(what)}</p><button class="btn" id="pwSignIn">Sign in</button></div>`;

export function referralCard(withSignIn = false) {
  const head = `<div class="rfhead"><span class="rftag">Refer a friend</span><h3>Get Pro free for a month</h3>
    <p>When a friend makes an account from your link and writes their first note, you both get a month of Pro. Up to ${REFERRAL_CAP_MONTHS} free months.</p></div>`;
  if (!signedIn()) return `<section class="rfcard" data-state="out" aria-label="Refer a friend">${head}${withSignIn ? signInLine("Referring friends needs an account.") : ""}</section>`;
  const r = referral();
  if (billingFailed() && !r?.code) return `<section class="rfcard" data-state="error" aria-label="Refer a friend">${head}<p class="rfrule">Couldn't load your link just now.</p><button class="btn" id="rfRetry">Try again</button></section>`;
  if (!r?.code) return `<section class="rfcard" data-state="loading" aria-label="Refer a friend">${head}<p class="rfrule">Getting your link…</p></section>`;
  const link = referralLink(r.code), share = typeof navigator !== "undefined" && "share" in navigator;
  const capped = r.months >= r.cap;
  return `<section class="rfcard" data-state="ready" aria-label="Refer a friend">${head}
    <div class="rflink"><label class="vh" for="rfLink">Your link</label><input id="rfLink" readonly value="${esc(link)}"><button class="btn primary" id="rfCopy">Copy link</button>${share ? `<button class="btn" id="rfShare">Share</button>` : ""}</div>
    <dl class="rfstats">
      <div data-k="joined"><dt>Friends joined</dt><dd>${r.joined}</dd></div>
      <div data-k="months"><dt>Months earned</dt><dd>${r.months} <small>of ${r.cap}</small></dd></div>
      <div data-k="until"><dt>Free Pro until</dt><dd>${r.freeUntil && r.freeUntil > now() ? esc(date(r.freeUntil)) : "–"}</dd></div>
    </dl>
    ${capped ? `<p class="rfdone">You've earned all ${r.cap} free months. Thank you for sharing LiveBoard!</p>` : `<p class="rfrule">A friend counts once they write their first note. Each person can join with a link once.</p>`}
  </section>`;
}

/** Wires the referral card inside `root`, and keeps it current as the server answers. Returns a stop function. */
export function wireReferral(root: HTMLElement, onSignIn: () => void, withSignIn = false): () => void {
  const wire = () => {
    const card = root.querySelector<HTMLElement>(".rfcard");
    if (!card) return;
    card.querySelector<HTMLButtonElement>("#pwSignIn")?.addEventListener("click", onSignIn);
    card.querySelector<HTMLButtonElement>("#rfRetry")?.addEventListener("click", () => { void refresh(); });
    const input = card.querySelector<HTMLInputElement>("#rfLink");
    input?.addEventListener("focus", () => input.select());
    card.querySelector<HTMLButtonElement>("#rfCopy")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(input!.value); toast("Link copied. Send it to a friend."); }
      catch { input!.select(); toast("Select the link and copy it."); }
    });
    card.querySelector<HTMLButtonElement>("#rfShare")?.addEventListener("click", () => {
      void navigator.share({ title: "LiveBoard", text: "I take my notes in LiveBoard. Join with my link and we both get a month of Pro free.", url: input!.value }).catch(() => { /* closed */ });
    });
  };
  const update = () => {
    const card = root.querySelector<HTMLElement>(".rfcard");
    if (!card?.isConnected) { stop(); return; }
    const focused = document.activeElement?.id;
    card.outerHTML = referralCard(withSignIn);
    wire();
    if (focused) root.querySelector<HTMLElement>(`#${focused}`)?.focus();
  };
  const stop = onBilling(update);
  wire();
  if (signedIn()) {
    if (!billingLoaded()) void refresh().then(() => ensureCode()).catch(() => {});
    else if (!referral()?.code) void ensureCode().catch(() => { update(); });
  }
  return stop;
}

/* ---------- Your Pro ---------- */
export function yoursView() {
  const s = proState();
  if (!s) return "";
  let stat = "", acts = "";
  if (s.source === "launch") {
    stat = `Pro is on for this device, free while LiveBoard launches, through ${esc(launchLastDay())}.`;
    acts = `<button class="btn" id="pyOff">Turn Pro off on this device</button>`;
  } else if (s.source === "trial") {
    stat = `Your free trial on this device runs until ${esc(date(s.until!))}.`;
    acts = `<button class="btn" id="pyOff">End the trial now</button>`;
  } else if (s.source === "device") {
    stat = "Pro is on for this device.";
  } else if (s.source === "stripe") {
    const plan = s.plan ? `${PLANS[s.plan].label}, ${PLANS[s.plan].price} ${PLANS[s.plan].per}. ` : "";
    stat = s.status === "past_due" ? `${plan}Your last payment didn't go through. Update your card so Pro keeps going.`
      : s.cancels ? `${plan}Cancelled: Pro stays on until ${esc(date(s.until!))}, and you won't be charged again.`
      : `${plan}Renews on ${esc(date(s.until! - 864e5))}.`; // the server adds a day's grace past the renewal
    acts = `<button class="btn primary" id="pyManage">${s.status === "past_due" ? "Update your card" : "Manage or cancel"}</button>`;
  } else {
    stat = `Free Pro from referrals until ${esc(date(s.until!))}.`;
  }
  return `<section class="pyours" data-source="${s.source}"><button class="linkbtn" id="pyBack">← Back</button>
    <h2>Your Pro</h2><p class="pystat" data-status="${esc(s.status)}">${stat}</p>${acts ? `<div class="pyacts">${acts}</div>` : ""}
    ${launchOpen() ? "" : referralCard(true)}</section>`;
}
export function wireYours(body: HTMLElement, back: () => void, onSignIn: () => void) {
  body.querySelector<HTMLButtonElement>("#pyBack")!.onclick = back;
  body.querySelector<HTMLButtonElement>("#pyOff")?.addEventListener("click", () => { setPro(false); toast("Pro is off on this device."); });
  const manage = body.querySelector<HTMLButtonElement>("#pyManage");
  manage?.addEventListener("click", async () => {
    manage.disabled = true; manage.textContent = "Opening…";
    try { await openPortal(); } catch (e) { toast((e as Error).message, 5000); manage.disabled = false; manage.textContent = "Manage or cancel"; }
  });
  if (!launchOpen()) wireReferral(body, onSignIn, true);
}
export const accountsHere = accounts;
