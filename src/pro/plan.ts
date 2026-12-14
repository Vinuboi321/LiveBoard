/* LiveBoard Pro: the paid tier. Review games and lecture summaries live behind it.

   Payments aren't wired to a provider yet. When LIVEBOARD_PRO_CHECKOUT_URL is set at build time (a hosted checkout
   page, such as a payment link), "Upgrade" opens it. Until a payment provider confirms purchases on the server, Pro is
   a flag kept on this device, so it can be tried and tested: it is not a security boundary. */

declare const __PRO_CHECKOUT_URL__: string;
export const CHECKOUT_URL: string = typeof __PRO_CHECKOUT_URL__ !== "undefined" && /^https:\/\//.test(__PRO_CHECKOUT_URL__) ? __PRO_CHECKOUT_URL__ : "";

export type PlanId = "monthly" | "yearly";
export const PLANS: Record<PlanId, { label: string; price: string; per: string; note: string }> = {
  monthly: { label: "Monthly", price: "$4.99", per: "/ month", note: "Cancel any time" },
  yearly: { label: "Yearly", price: "$39.99", per: "/ year", note: "Save 33%" }
};

const KEY = import.meta.env?.VITE_SHOWCASE ? "lb-pro-showcase" : "lb-pro";
interface ProState { on: boolean; plan: PlanId; since: number; trial: boolean }
const listeners = new Set<() => void>();

function read(): ProState | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!v || typeof v !== "object" || v.on !== true) return null;
    if (v.trial && Date.now() - Number(v.since || 0) > TRIAL_DAYS * 864e5) return null; // the free trial has ended
    return v as ProState;
  } catch { return null; }
}
export const TRIAL_DAYS = 7;
/** Whole days left in the free trial, or null when this isn't a trial. */
export function trialLeft() { const s = read(); return s?.trial ? Math.max(0, Math.ceil((s.since + TRIAL_DAYS * 864e5 - Date.now()) / 864e5)) : null; }
/** True once a free trial on this device has been used, so it's offered only once. */
export function trialUsed() { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return !!v?.trial; } catch { return false; } }
export const isPro = () => !!read();
export const proState = read;
export function setPro(on: boolean, plan: PlanId = "monthly", trial = true) {
  try {
    if (on) localStorage.setItem(KEY, JSON.stringify({ on: true, plan, since: Date.now(), trial } satisfies ProState));
    else localStorage.setItem(KEY, JSON.stringify({ on: false, trial: trialUsed() || !!read()?.trial })); // ending it early still uses up the trial
  } catch { /* storage blocked: Pro just won't stick */ }
  listeners.forEach(f => f());
}
export const onPro = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
