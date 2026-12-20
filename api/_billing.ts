/*
  Shared by api/pro.ts and api/stripe-webhook.ts (the leading underscore keeps Vercel from serving this file itself).
  Talks to Stripe's REST API with fetch (no SDK) and to Supabase with the service role key, server side only.

  Env (server only, never VITE_):
    STRIPE_SECRET_KEY            sk_live_… (or sk_test_…): checkout and the billing portal. Unset, buying isn't open.
    STRIPE_WEBHOOK_SECRET        whsec_…: checks each webhook really came from Stripe.
    SUPABASE_SERVICE_ROLE_KEY    writes Pro grants (through pro_stripe_sync) and finds a customer for the portal.
    SUPABASE_URL, SUPABASE_ANON_KEY   already set for /api/marker: used to check who is signed in.
    SITE_URL                     optional: where Stripe sends people back (defaults to the address the request came to).
*/
import { createHmac, timingSafeEqual } from "node:crypto";

export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export const PRICES = { monthly: { amount: 499, interval: "month" }, yearly: { amount: 3999, interval: "year" } } as const; // src/pro/plan.ts PLANS shows the same
export type Plan = keyof typeof PRICES;

const env = (k: string) => (process.env[k] || "").trim();
export const supabaseReady = () => !!(env("SUPABASE_URL") && env("SUPABASE_ANON_KEY") && env("SUPABASE_SERVICE_ROLE_KEY"));
export const checkoutReady = () => !!env("STRIPE_SECRET_KEY") && supabaseReady();

/** Stripe's form encoding: nested keys as a[b][c]=v. */
export function form(o: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v as Record<string, unknown>, key, out); else out.append(key, String(v));
  }
  return out;
}
export async function stripe<T = Record<string, unknown>>(path: string, params?: Record<string, unknown>): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`https://api.stripe.com${path}`, {
      method: params ? "POST" : "GET",
      headers: { authorization: `Bearer ${env("STRIPE_SECRET_KEY")}`, ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      body: params ? form(params).toString() : undefined,
      signal: AbortSignal.timeout(10000)
    });
  } catch { throw new HttpError(502, "Couldn't reach the payment service. Try again in a moment."); }
  const j = await r.json().catch(() => null) as T & { error?: { message?: string } } | null;
  if (!r.ok || !j) { console.error(JSON.stringify({ stripe: path.split("/").slice(0, 3).join("/"), status: r.status, code: (j as { error?: { code?: string } })?.error?.code })); throw new HttpError(502, "The payment service said no. Try again in a moment."); }
  return j;
}

/** Stripe-Signature: "t=<unix seconds>,v1=<hex hmac>[,v1=…]". The HMAC is SHA-256 over "<t>.<raw body>" with the
    webhook's signing secret. Refuses anything older or newer than `tolerance` seconds (replays). */
export function verifySignature(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), tolerance = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map(p => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k, v]) => k === "v1" && /^[0-9a-f]{64}$/.test(v || "")).map(([, v]) => Buffer.from(v, "hex"));
  if (!Number.isInteger(t) || !sigs.length || Math.abs(nowSec - t) > tolerance) return false;
  const want = createHmac("sha256", secret).update(`${t}.${raw}`, "utf8").digest();
  return sigs.some(s => s.length === want.length && timingSafeEqual(s, want));
}

/** Supabase with the service role key: PostgREST paths under /rest/v1. */
export async function db<T = unknown>(path: string, body?: unknown): Promise<T> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  let r: Response;
  try {
    r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
  } catch { throw new HttpError(503, "The database couldn't be reached."); }
  if (!r.ok) { console.error(JSON.stringify({ db: path.split("?")[0], status: r.status })); throw new HttpError(503, "The database refused the request."); }
  return await r.json().catch(() => null) as T;
}

/** The signed-in person behind a request's Bearer token, checked with Supabase. */
export async function signedInUser(request: Request): Promise<{ id: string; email: string | null }> {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new HttpError(401, "Sign in first.");
  let r: Response;
  try { r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_ANON_KEY"), authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000) }); }
  catch { throw new HttpError(503, "Couldn't check your sign-in right now. Try again in a moment."); }
  if (r.status === 401 || r.status === 403) throw new HttpError(401, "Your session expired. Sign in again.");
  if (!r.ok) throw new HttpError(503, "Couldn't check your sign-in right now. Try again in a moment.");
  const u = await r.json().catch(() => null) as { id?: unknown; email?: unknown } | null;
  if (!u || typeof u.id !== "string" || !u.id) throw new HttpError(401, "Your session expired. Sign in again.");
  return { id: u.id, email: typeof u.email === "string" ? u.email : null };
}
