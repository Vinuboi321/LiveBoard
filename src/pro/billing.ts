import { authToken, currentUser, sb, sessionKnown } from "../sync";
import { deviceId, toast } from "../util";
import { cachedServerUid, clearRef, launchOpen, notifyPro, now, pendingRef, serverPro, setServerPro, type PlanId, type ServerPro } from "./plan";

/* Pro from the server, for someone signed in.

   - Status: the database function my_pro() (security invoker, so row-level security decides what it sees) returns the
     account's live grants and its referral numbers. Cached in plan.ts so isPro() stays instant and works offline.
   - Referral: a ?ref= code this device arrived with is claimed once someone is signed in (claim_referral). The month
     itself is given by the database when the friend writes their first note, never by this code.
   - Buying: /api/pro makes a Stripe Checkout or customer-portal session and we go there. The webhook
     (api/stripe-webhook.ts) is what turns paid Pro on.
   With no accounts on this server, or signed out, all of it stays quiet and launch Pro works as before. */

export interface Referral { code: string | null; joined: number; credited: number; months: number; cap: number; freeUntil: number | null; referred: boolean }
interface Grant { source: "stripe" | "referral"; starts_at: string; ends_at: string; status: string; plan: PlanId | null; cancels: boolean }
let ref: Referral | null = null, loaded = false, loadErr = false, checkout: boolean | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());
export const onBilling = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const referral = () => ref;
export const billingLoaded = () => loaded;
export const billingFailed = () => loadErr;
export const signedIn = () => !!currentUser();
export const accounts = () => !!sb;

/** The live grant that counts: paid Pro first, then the referral month that runs latest. */
function pick(grants: Grant[]): ServerPro | null {
  const t = now(), uid = currentUser()?.id;
  if (!uid) return null;
  const live = grants.filter(g => Date.parse(g.starts_at) <= t && Date.parse(g.ends_at) > t);
  const paid = live.find(g => g.source === "stripe");
  if (paid) return { uid, source: "stripe", endsAt: Date.parse(paid.ends_at), plan: paid.plan, status: paid.status, cancels: !!paid.cancels };
  if (!live.some(g => g.source === "referral")) return null;
  // referral months run back to back, so free Pro lasts until the last one ends
  const end = Math.max(...grants.filter(g => g.source === "referral").map(g => Date.parse(g.ends_at)));
  return { uid, source: "referral", endsAt: end, plan: null, status: "active", cancels: false };
}

/** Asks the server for this account's Pro and referral numbers. */
export async function refresh(): Promise<void> {
  if (!sb || !currentUser()) { ref = null; loaded = true; setServerPro(null); emit(); return; }
  const { data, error } = await sb.rpc("my_pro");
  if (error || !data || typeof data !== "object") { loadErr = true; loaded = true; emit(); return; }
  const d = data as { grants?: Grant[]; code?: string | null; joined?: number; credited?: number; months?: number; cap?: number; referred?: boolean };
  const grants = Array.isArray(d.grants) ? d.grants : [];
  const refEnds = grants.filter(g => g.source === "referral").map(g => Date.parse(g.ends_at)).filter(Number.isFinite);
  ref = { code: d.code || null, joined: Number(d.joined) || 0, credited: Number(d.credited) || 0, months: Number(d.months) || 0, cap: Number(d.cap) || 3, freeUntil: refEnds.length ? Math.max(...refEnds) : null, referred: !!d.referred };
  loaded = true; loadErr = false;
  setServerPro(pick(grants));
  emit();
}

/** This account's referral code, made the first time it's asked for. */
export async function ensureCode(): Promise<string | null> {
  if (!sb || !currentUser()) return null;
  if (ref?.code) return ref.code;
  const { data, error } = await sb.rpc("my_referral_code", { p_device: deviceId() });
  if (error || typeof data !== "string") throw new Error("Couldn't make your link right now. Try again in a moment.");
  ref = { ...(ref || { joined: 0, credited: 0, months: 0, cap: 3, freeUntil: null, referred: false }), code: data };
  emit();
  return data;
}
const SITE = "https://liveboard-jet.vercel.app";
export const referralLink = (code: string) => `${import.meta.env.VITE_ARTIFACT || !/^https?:$/.test(location.protocol) ? SITE : location.origin}/?ref=${encodeURIComponent(code)}`;

/** Claims the referral code this device arrived with, once, after sign-in. */
async function claimPending() {
  const code = pendingRef();
  if (!code || !sb || !currentUser()) return;
  const { data, error } = await sb.rpc("claim_referral", { p_code: code, p_device: deviceId() });
  if (error) return; // try again next time
  clearRef();
  if (data === "ok") toast("You joined with a friend's link. Write your first note and you both get a month of Pro.", 6000);
}

/* ---------- Stripe, through /api/pro ---------- */
async function api(body: Record<string, unknown>): Promise<{ url: string }> {
  const token = authToken();
  if (!token) throw new Error("Sign in first.");
  let r: Response;
  try { r = await fetch("/api/pro", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }); }
  catch { throw new Error("Couldn't reach LiveBoard. Check your connection and try again."); }
  const j = await r.json().catch(() => null) as { url?: string; error?: string } | null;
  if (!r.ok || !j?.url || !/^https:\/\//.test(j.url)) throw new Error(j?.error || "That didn't work. Try again in a moment.");
  return { url: j.url };
}
/** Whether buying is open on this server (Stripe is set up). Asked once. */
export async function checkoutOpen(): Promise<boolean> {
  if (checkout !== null) return checkout;
  try { const r = await fetch("/api/pro"); const j = r.ok ? await r.json() : null; checkout = !!j?.checkout; }
  catch { checkout = false; }
  emit();
  return checkout;
}
export const checkoutKnown = () => checkout;
export async function startCheckout(plan: PlanId) { const { url } = await api({ action: "checkout", plan }); location.assign(url); }
export async function openPortal() { const { url } = await api({ action: "portal" }); location.assign(url); }

/* ---------- start-up ---------- */
let started = false;
export function startBilling() {
  if (started) return;
  started = true;
  const back = new URLSearchParams(location.search).get("pro"); // coming back from Stripe
  if (back) { try { const u = new URL(location.href); u.searchParams.delete("pro"); history.replaceState(history.state, "", u.pathname + u.search + u.hash); } catch { /* the address keeps it */ } }
  void sessionKnown.then(async () => {
    const u = currentUser();
    if (cachedServerUid() && cachedServerUid() !== u?.id) setServerPro(null); // another account's Pro (or signed out)
    if (!u) {
      if (pendingRef() && sb && !launchOpen()) toast("A friend invited you to LiveBoard. Make an account (Settings → Account) and write a note: you both get a month of Pro.", 7000);
      return;
    }
    await claimPending();
    await refresh();
    if (back === "welcome") {
      // the webhook usually lands within seconds of Stripe sending us back
      for (let i = 0; i < 10 && serverPro()?.source !== "stripe"; i++) { await new Promise(r => setTimeout(r, 2000)); await refresh(); }
      toast(serverPro()?.source === "stripe" ? "Pro is on. Thank you!" : "Payment received. Pro turns on in a moment; reopen LiveBoard if it hasn't.", 5000);
    }
  });
  sb?.auth.onAuthStateChange((event, s) => {
    if (event === "SIGNED_OUT" || !s) { ref = null; setServerPro(null); emit(); return; }
    if (event === "SIGNED_IN") void claimPending().then(refresh);
  });
  // Pro bought or ended in another tab
  addEventListener("storage", e => { if (e.key?.startsWith("lb-pro")) notifyPro(); });
  // a referral month can start or end while the app is open
  setInterval(() => { if (currentUser()) void refresh(); }, 6 * 3600_000);
}
