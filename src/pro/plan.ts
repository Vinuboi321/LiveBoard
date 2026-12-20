/* LiveBoard Pro: the paid tier. Review games, lecture summaries and the seasonal themes live behind it.

   Two periods, switched by one date (LAUNCH_ENDS, local midnight):
   - Launch: until then the paywall has no prices, just "Activate Pro". It turns Pro on for this device, free, no
     account, until LAUNCH_ENDS. That flag is kept on the device on purpose: it isn't a security boundary.
   - After launch: the paywall shows the plans, with checkout on Stripe, and "Refer a friend". Paid and referral Pro are
     grants the server keeps (the pro_grants table, written only by the Stripe webhook and the database's own referral
     functions). billing.ts reads them when someone is signed in and caches them here, per account.

   now() is the app's clock for all of this. A test clock (?clock=2027-01-20 in the address, or the "lb-clock" key)
   lets tests and the sample preview look ahead; ?clock=off clears it. It only ever moves time forward (never earlier
   than the real clock, so it can't keep launch Pro going), and production deploys (VERCEL_ENV=production) and builds
   with VITE_DEV_SWITCH=0 ignore it entirely (__TEST_CLOCK__, set in vite.config.ts). */

/** The day the launch period ends and prices come back (local midnight at the start of this day). */
export const LAUNCH_ENDS_ON = "2027-01-16";
const localDay = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };
export const LAUNCH_ENDS = localDay(LAUNCH_ENDS_ON);
/** Free months a person can earn by referring friends (each friend who joins and writes a note is one). The database
    enforces it (public.referral_cap() in supabase/schema.sql); keep the two the same. */
export const REFERRAL_CAP_MONTHS = 3;

export type PlanId = "monthly" | "yearly";
export const PLANS: Record<PlanId, { label: string; price: string; per: string; note: string }> = {
  monthly: { label: "Monthly", price: "$4.99", per: "/ month", note: "Cancel any time" },
  yearly: { label: "Yearly", price: "$39.99", per: "/ year", note: "Save 33%" }
};

/* ---------- the clock ---------- */
const CLOCK = "lb-clock";
declare const __TEST_CLOCK__: boolean;
const clockAllowed = typeof __TEST_CLOCK__ !== "undefined" && __TEST_CLOCK__ && import.meta.env?.VITE_DEV_SWITCH !== "0";
function parseClock(v: string): number | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return localDay(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) { const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; } // read as local time
  return null;
}
if (clockAllowed && typeof location !== "undefined") {
  try {
    const q = new URLSearchParams(location.search).get("clock");
    if (q === "off") localStorage.removeItem(CLOCK); else if (q && parseClock(q)) localStorage.setItem(CLOCK, q);
  } catch { /* no storage: the real clock */ }
}
/** The time Pro is judged by: the real clock, or a later test clock when one is set. Never earlier than the real one. */
export function now(): number {
  const real = Date.now();
  if (clockAllowed) { try { const v = localStorage.getItem(CLOCK); const t = v ? parseClock(v) : null; if (t) return Math.max(t, real); } catch { /* real clock */ } }
  return real;
}
/** True until LAUNCH_ENDS: Pro is free to switch on, and no prices are shown. */
export const launchOpen = () => now() < LAUNCH_ENDS;

/* ---------- a referral link someone arrived by ---------- */
const REF = "lb-ref";
if (typeof location !== "undefined") {
  try {
    const u = new URL(location.href), code = (u.searchParams.get("ref") || "").trim().toUpperCase();
    if (/^[A-Z0-9]{6,16}$/.test(code)) {
      localStorage.setItem(REF, JSON.stringify({ code, at: Date.now() }));
      u.searchParams.delete("ref"); history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  } catch { /* not kept */ }
}
/** The referral code this device arrived with (kept for 30 days, until it's claimed after sign-in). */
export function pendingRef(): string | null {
  try { const v = JSON.parse(localStorage.getItem(REF) || "null"); return v && typeof v.code === "string" && Date.now() - Number(v.at || 0) < 30 * 864e5 ? v.code : null; } catch { return null; }
}
export function clearRef() { try { localStorage.removeItem(REF); } catch { /* fine */ } }

/* ---------- where Pro comes from ---------- */
const KEY = import.meta.env?.VITE_SHOWCASE ? "lb-pro-showcase" : "lb-pro";
const SERVER = KEY + "-server";
/** On this device: the launch flag ({ plan: "launch", until }), or an older 7-day trial still running. */
interface LocalState { on: boolean; plan: PlanId | "launch"; since: number; trial: boolean; until?: number }
/** What the server says for the signed-in account (billing.ts writes it). */
export interface ServerPro { uid: string; source: "stripe" | "referral"; endsAt: number; plan: PlanId | null; status: string; cancels: boolean }
export interface ProInfo { source: "launch" | "trial" | "device" | "stripe" | "referral"; until: number | null; plan: PlanId | null; status: string; cancels: boolean }
export const TRIAL_DAYS = 7; // the old device trial: anyone still in one keeps it until it ends
const listeners = new Set<() => void>();

function readLocal(): LocalState | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!v || typeof v !== "object" || v.on !== true) return null;
    if (typeof v.until === "number" && now() >= v.until) return null; // launch Pro has ended
    if (v.trial && now() - Number(v.since || 0) > TRIAL_DAYS * 864e5) return null; // an old free trial has ended
    return v as LocalState;
  } catch { return null; }
}
function readServer(): ServerPro | null {
  try {
    const v = JSON.parse(localStorage.getItem(SERVER) || "null");
    return v && typeof v.uid === "string" && typeof v.endsAt === "number" && v.endsAt > now() ? v as ServerPro : null;
  } catch { return null; }
}
/** Where this person's Pro comes from right now, or null without Pro. Paid Pro wins, then referral months, then this device. */
export function proState(): ProInfo | null {
  const s = readServer();
  if (s) return { source: s.source, until: s.endsAt, plan: s.plan, status: s.status, cancels: s.cancels };
  const l = readLocal();
  if (!l) return null;
  if (l.plan === "launch") return { source: "launch", until: l.until ?? LAUNCH_ENDS, plan: null, status: "active", cancels: false };
  return { source: l.trial ? "trial" : "device", until: l.trial ? l.since + TRIAL_DAYS * 864e5 : null, plan: l.plan as PlanId, status: "active", cancels: false };
}
export const isPro = () => !!proState();
/** True when this device had launch Pro and the launch has ended (the paywall thanks them). */
export function hadLaunch() { try { return JSON.parse(localStorage.getItem(KEY) || "null")?.plan === "launch" && !launchOpen(); } catch { return false; } }
export const notifyPro = () => listeners.forEach(f => f());
/** "Activate Pro" during the launch: on for this device until LAUNCH_ENDS. False once the launch has ended. */
export function activateLaunch(): boolean {
  if (!launchOpen()) return false;
  try { localStorage.setItem(KEY, JSON.stringify({ on: true, plan: "launch", since: now(), trial: false, until: LAUNCH_ENDS } satisfies LocalState)); } catch { /* storage blocked: Pro just won't stick */ }
  notifyPro();
  return true;
}
/** Turns this device's own Pro (launch or trial) on or off. Server Pro isn't touched: that's managed on Stripe. */
export function setPro(on: boolean, plan: PlanId = "monthly", trial = true) {
  try {
    if (on) localStorage.setItem(KEY, JSON.stringify({ on: true, plan, since: now(), trial } satisfies LocalState));
    else localStorage.setItem(KEY, JSON.stringify({ on: false, trial: !!readLocal()?.trial }));
  } catch { /* storage blocked */ }
  notifyPro();
}
/** billing.ts: the signed-in account's Pro from the server (null: none, or signed out). */
export function setServerPro(s: ServerPro | null) {
  try {
    const before = localStorage.getItem(SERVER);
    if (s) localStorage.setItem(SERVER, JSON.stringify(s)); else localStorage.removeItem(SERVER);
    if (before === localStorage.getItem(SERVER)) return;
  } catch { /* storage blocked: nothing cached, so nothing changes */ return; }
  notifyPro();
}
export const serverPro = readServer;
export const cachedServerUid = () => { try { return JSON.parse(localStorage.getItem(SERVER) || "null")?.uid ?? null; } catch { return null; } };
export const onPro = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The way into Pro for screens outside the Pro screen (classmate games): during the launch, "Activate Pro";
    after it, a button that opens the Pro screen with the plans. */
export function proOffer(): { cta: string; fine: string; activates: boolean } {
  return launchOpen()
    ? { cta: "Activate Pro", fine: "Free while LiveBoard launches. No card needed.", activates: true }
    : { cta: "See Pro", fine: "Pro is a monthly or yearly plan, or free for a month each time a friend joins.", activates: false };
}

/* Start reading the server's Pro once the app is up (no-op without accounts). */
if (typeof window !== "undefined" && !import.meta.env?.VITE_SHOWCASE) void import("./billing").then(m => m.startBilling()).catch(() => { /* offline first load */ });
