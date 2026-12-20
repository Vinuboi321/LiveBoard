/*
  POST /api/stripe-webhook: Stripe tells us about subscriptions. The only place paid Pro is turned on or off.
  Every request's Stripe-Signature is checked against STRIPE_WEBHOOK_SECRET over the raw body before anything is read.

  Events (add exactly these to the endpoint in Stripe):
    checkout.session.completed      a subscription was bought: fetch it and give Pro to the account that started checkout
    customer.subscription.updated   renewed, plan switched, set to cancel at period end, or gone past due
    customer.subscription.deleted   ended: Pro stops
    invoice.payment_failed          a renewal failed: Pro carries on while Stripe retries, and the app asks for a new card
  Each one is saved through the database function pro_stripe_sync, which ignores an event older than the last one applied.
  A database failure answers 500 so Stripe retries; anything we don't handle answers 200 so it doesn't.
*/
import { db, HttpError, json, stripe, supabaseReady, verifySignature } from "./_billing.js";

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const iso = (sec: unknown) => typeof sec === "number" && sec > 0 ? new Date(sec * 1000).toISOString() : null;
const id = (v: unknown) => typeof v === "string" ? v : v && typeof v === "object" && typeof (v as Obj).id === "string" ? (v as Obj).id as string : null;

/** One subscription, as the database keeps it. Handles both Stripe API shapes (period end on the subscription, or on
    its items since the 2025 API versions). */
async function save(sub: Obj, user: string | null, eventAt: string | null) {
  const item = sub.items?.data?.[0];
  const interval = item?.price?.recurring?.interval ?? item?.plan?.interval;
  const plan = interval === "year" ? "yearly" : interval === "month" ? "monthly" : (sub.metadata?.plan === "yearly" || sub.metadata?.plan === "monthly" ? sub.metadata.plan : null);
  const uid = user || (typeof sub.metadata?.user_id === "string" ? sub.metadata.user_id : null);
  return db<string>("rpc/pro_stripe_sync", {
    p_user: uid && /^[0-9a-f-]{36}$/i.test(uid) ? uid : null,
    p_subscription: id(sub.id),
    p_customer: id(sub.customer),
    p_plan: plan,
    p_status: typeof sub.status === "string" ? sub.status : null,
    p_period_end: iso(sub.current_period_end ?? item?.current_period_end),
    p_cancel_at_period_end: !!sub.cancel_at_period_end || !!sub.cancel_at,
    p_event_at: eventAt
  });
}

export async function POST(request: Request) {
  const secret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
  if (!secret || !supabaseReady()) return json(503, { error: "Webhook isn't set up." });
  const raw = await request.text();
  if (raw.length > 512_000) return json(413, { error: "Too large." });
  if (!verifySignature(raw, request.headers.get("stripe-signature"), secret)) return json(400, { error: "Bad signature." });
  let event: Obj;
  try { event = JSON.parse(raw); } catch { return json(400, { error: "Bad JSON." }); }
  const type = String(event?.type || ""), obj: Obj = event?.data?.object || {}, at = iso(event?.created);
  try {
    let result = "ignored";
    if (type === "checkout.session.completed") {
      if (obj.mode === "subscription" && id(obj.subscription)) {
        const sub = await stripe<Obj>(`/v1/subscriptions/${encodeURIComponent(id(obj.subscription)!)}`);
        result = await save(sub, typeof obj.client_reference_id === "string" ? obj.client_reference_id : obj.metadata?.user_id ?? null, at);
      }
    } else if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
      result = await save(type === "customer.subscription.deleted" ? { ...obj, status: "canceled" } : obj, null, at);
    } else if (type === "invoice.payment_failed") {
      const sub = id(obj.subscription) ?? id(obj.parent?.subscription_details?.subscription);
      if (sub) result = await db<string>("rpc/pro_stripe_payment_failed", { p_subscription: sub });
    }
    console.log(JSON.stringify({ stripe_event: type, result })); // no names, emails or ids
    return json(200, { received: true, result });
  } catch (e) {
    console.error(JSON.stringify({ stripe_event: type, error: e instanceof HttpError ? e.status : "error" }));
    return json(500, { error: "Couldn't save that event; Stripe will retry." });
  }
}
