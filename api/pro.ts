/*
  /api/pro: buying and managing LiveBoard Pro.
    GET                          → { checkout: boolean }  whether buying is open here (Stripe and Supabase are set up)
    POST { action: "checkout", plan: "monthly" | "yearly" }  (signed in) → { url }  a Stripe Checkout page
    POST { action: "portal" }    (signed in) → { url }  Stripe's billing portal: change card, switch plan, cancel
  Pro itself is turned on by the webhook (api/stripe-webhook.ts), never here. Env: see api/_billing.ts.
*/
import { checkoutReady, db, HttpError, json, PRICES, signedInUser, stripe, type Plan } from "./_billing.js";

interface Grant { stripe_customer_id: string | null; ends_at: string; status: string }
const origin = (request: Request) => {
  const site = (process.env.SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[^\s/]+$/.test(site)) return site;
  const o = new URL(request.url).origin;
  return /^https:\/\//.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o) ? o : null;
};
/** This account's Stripe grants, newest first. */
const grants = (uid: string) => db<Grant[]>(`pro_grants?select=stripe_customer_id,ends_at,status&user_id=eq.${encodeURIComponent(uid)}&source=eq.stripe&order=created_at.desc&limit=20`).then(g => Array.isArray(g) ? g : []);

export function GET() { return json(200, { checkout: checkoutReady() }); }

export async function POST(request: Request) {
  try {
    if (!checkoutReady()) throw new HttpError(503, "Buying Pro isn't open yet.");
    const raw = await request.text();
    if (raw.length > 2000) throw new HttpError(413, "That request is too large.");
    let b: { action?: unknown; plan?: unknown };
    try { b = JSON.parse(raw || "{}"); } catch { throw new HttpError(400, "The request wasn't valid JSON."); }
    const back = origin(request);
    if (!back) throw new HttpError(400, "Open LiveBoard from its web address to buy Pro.");
    const user = await signedInUser(request);
    const mine = await grants(user.id);
    const customer = mine.find(g => g.stripe_customer_id)?.stripe_customer_id || undefined;

    if (b.action === "checkout") {
      const plan = b.plan === "monthly" || b.plan === "yearly" ? b.plan as Plan : null;
      if (!plan) throw new HttpError(400, "Pick monthly or yearly.");
      if (mine.some(g => Date.parse(g.ends_at) > Date.now() && g.status !== "canceled")) throw new HttpError(409, "You already have Pro. Change or cancel it from Your Pro.");
      const p = PRICES[plan];
      const s = await stripe<{ url?: string }>("/v1/checkout/sessions", {
        mode: "subscription",
        client_reference_id: user.id,
        ...(customer ? { customer } : user.email ? { customer_email: user.email } : {}),
        line_items: { 0: { quantity: 1, price_data: { currency: "usd", unit_amount: p.amount, recurring: { interval: p.interval }, product_data: { name: plan === "yearly" ? "LiveBoard Pro (yearly)" : "LiveBoard Pro (monthly)" } } } },
        metadata: { user_id: user.id, plan },
        subscription_data: { metadata: { user_id: user.id, plan } },
        success_url: `${back}/?pro=welcome`,
        cancel_url: `${back}/?pro=cancel`
      });
      if (!s.url) throw new HttpError(502, "The payment service didn't return a checkout page. Try again.");
      return json(200, { url: s.url });
    }
    if (b.action === "portal") {
      if (!customer) throw new HttpError(404, "There's no paid Pro on this account to manage.");
      const s = await stripe<{ url?: string }>("/v1/billing_portal/sessions", { customer, return_url: `${back}/` });
      if (!s.url) throw new HttpError(502, "The payment service didn't return a page. Try again.");
      return json(200, { url: s.url });
    }
    throw new HttpError(400, "Unknown action.");
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error(JSON.stringify({ pro: "error", message: String((e as Error)?.message || e).slice(0, 200) }));
    return json(500, { error: "Something went wrong. Try again in a moment." });
  }
}
