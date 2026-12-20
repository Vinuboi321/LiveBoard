# Setting up Stripe for LiveBoard Pro

What Vinayak does in the browser, once. The code is already in place: `api/pro.ts` (checkout and the billing portal) and
`api/stripe-webhook.ts` (turns Pro on and off). Prices are sent with each checkout ($4.99 a month, $39.99 a year), so there
are no products or prices to create in Stripe.

**Cost:** no monthly fee. Stripe takes a cut of each payment: its card fee (2.9% + 30¢ for a US card when this was written)
plus Stripe Billing's share of subscription payments (0.7% when this was written). Check [stripe.com/pricing](https://stripe.com/pricing).

Do it in **test mode** first (the "Test mode" switch in the dashboard; keys start `sk_test_`, and the card `4242 4242 4242 4242`
with any future date and any CVC pays), then repeat steps 3 to 6 with the live switch off.

1. **Make a Stripe account:** [dashboard.stripe.com/register](https://dashboard.stripe.com/register). Then finish
   **Activate payments** ([dashboard.stripe.com/account/onboarding](https://dashboard.stripe.com/account/onboarding)): your
   details as a sole proprietor, and the statement name people see (for example `LIVEBOARD`).
2. **Add the bank account payouts go to:** [dashboard.stripe.com/settings/payouts](https://dashboard.stripe.com/settings/payouts)
   → Add bank account.
3. **Copy the secret key:** [dashboard.stripe.com/apikeys](https://dashboard.stripe.com/apikeys) → Secret key → Reveal → copy
   (`sk_live_…`; test mode: [dashboard.stripe.com/test/apikeys](https://dashboard.stripe.com/test/apikeys)). In Vercel, open the
   project → **Settings → Environment Variables** ([vercel.com/dashboard](https://vercel.com/dashboard)) and add
   `STRIPE_SECRET_KEY` with that value, for Production (and Preview if you test there).
4. **Add the webhook:** [dashboard.stripe.com/webhooks](https://dashboard.stripe.com/webhooks) → **Add destination** (or "Add
   endpoint"). Endpoint URL: `https://liveboard-jet.vercel.app/api/stripe-webhook` (your production address). Events, exactly these four:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
5. **Copy the signing secret:** on that webhook's page, **Signing secret → Reveal** (`whsec_…`). Add it in Vercel as
   `STRIPE_WEBHOOK_SECRET`.
6. **Add the service role key:** Supabase → [Project Settings → API keys](https://supabase.com/dashboard/project/_/settings/api-keys)
   → the **service_role** (secret) key → copy. Add it in Vercel as `SUPABASE_SERVICE_ROLE_KEY`. It must never start with
   `VITE_` (that would send it to every browser).
7. **Turn on the customer portal** (manage and cancel): [dashboard.stripe.com/settings/billing/portal](https://dashboard.stripe.com/settings/billing/portal)
   → allow customers to update payment methods, cancel subscriptions (at the end of the period) and see invoices → **Save**.
   Do it in test mode and in live mode.
8. **Run the database upgrade** if it hasn't been: `supabase/migrations/20261221_pro_billing.sql` in the Supabase SQL editor.
9. **Redeploy:** Vercel → Deployments → the latest → **⋯ → Redeploy**, so the new variables are picked up.

**Check it (test mode):** with the test clock past the launch (`https://…/?clock=2027-01-20`), sign in, open Pro, Continue,
pay with `4242 4242 4242 4242`. You come back to LiveBoard and Pro turns on within a few seconds. The webhook's page in Stripe
shows each event with a 200. Your Pro → Manage or cancel opens the portal. Then `?clock=off`.

`SITE_URL` (optional) sets where Stripe sends people back; without it, it's the address they bought from.
