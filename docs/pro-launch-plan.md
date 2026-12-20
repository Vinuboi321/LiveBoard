# Pro launch, referrals, Stripe, and deeper games (plan)

Asked by Vinayak on 2026-12-20.

## Goals
1. Launch period: until 2027-01-16, the paywall shows no prices — one "Activate Pro" button, free, no card.
   On 2027-01-16 (local midnight) the paywall goes back to showing prices, now with real Stripe checkout,
   plus "Refer a friend, get a month of Pro free" with referral tracking.
2. Review games: much deeper, with more complexity, animation and visual polish. Summit first (it feels simple and dull).
3. Stripe checkout and payouts. No monthly fee; Stripe takes a cut of each payment. Code is done by Claude; account, bank and keys are done by Vinayak in his browser.

## Workstreams (file ownership never overlaps)
A. Claude "billing": src/pro/plan.ts, the paywall part of src/pro/pro.ts (paywall(), wirePaywall(), trial lines), new src/pro/referral.ts,
   new src/pro/billing.ts, new api/checkout.ts, api/stripe-webhook.ts, api/portal.ts, api/referral.ts (or one api/pro.ts),
   new supabase/migrations/20261221_pro_billing.sql, vercel.json (functions only), tests/billing.cjs, legal terms text for Pro and referrals,
   README/docs for env vars, docs/pro-launch-plan.md. New CSS: plain, in a marked block at the end of src/pro/pro.css ("/* billing: plain, Astra restyles */").
B. Claude "games": src/pro/games.ts, src/pro/games/*.ts, src/pro/gain.ts, src/pro/stats.ts, tests/games.cjs, docs/games-plan.md (append).
   New CSS for new markup goes in a NEW file src/pro/games-mech.css (plain); new drawing goes in new files under src/pro/games/ (plain).
   Must not edit pro.ts, games.css, gameart.ts or src/pro/art/*.
C. Astra "games look": src/pro/games.css, src/pro/gameart.ts, src/pro/art/*. Visuals only. Animations on existing markup hooks.
   After B merges, Astra does a second pass over games-mech.css and B's new drawing. After A merges, Astra restyles the paywall and referral block.

## Defaults (Vinayak may change)
- People who activate free before Jan 16 keep Pro until 2027-01-16; then they see prices and the referral offer. One constant: LAUNCH_ENDS.
- Referral: when a friend makes an account from your link and writes their first note, you get one free month (stacks, **capped at 3**,
  Vinayak's decision on 2026-12-20; it was 12). The friend gets a month too.
- Prices unchanged: $4.99/month, $39.99/year.

## Workstream A: what was built

Each default is one constant:

| What | Where |
| --- | --- |
| Launch ends (local midnight) | `LAUNCH_ENDS_ON = "2027-01-16"` in `src/pro/plan.ts` |
| Prices shown | `PLANS` in `src/pro/plan.ts` |
| Prices charged | `PRICES` in `api/_billing.ts` (cents; keep equal to `PLANS`) |
| Referral cap | `referral_cap()` in `supabase/schema.sql` (the rule), `REFERRAL_CAP_MONTHS` in `src/pro/plan.ts` (the copy) |
| A referral is for new accounts | 14 days, in `claim_referral` |

**Before 2027-01-16.** The paywall (Pro screen and the classmate games lock in `src/friends/friends.ts`) has no prices and one
button, "Activate Pro". It turns Pro on for that device, with no account, until `LAUNCH_ENDS`; it is kept in local storage
like the old trial. Anyone mid-way through the old 7-day trial keeps it until it ends.

**From 2027-01-16.** Launch Pro switches off. The paywall shows the two plans; signed out, one line ("Buying Pro and referring
friends need an account.") and a Sign in button; signed in, "Continue · $39.99 / year", which asks `/api/pro` for a Stripe
Checkout session and goes there. With no Stripe key on the server, the button says "Buying Pro isn't open yet". Below it, the
referral card: your link (Copy, Share), friends joined, months earned (of 3), and when free Pro ends. Anyone who had launch
Pro is thanked on the paywall. "Your Pro" (from the games tab footer) shows where Pro comes from and has "Manage or cancel"
(Stripe's billing portal), or "Update your card" after a failed renewal, and the referral card.

**Server truth.** `pro_grants` (user, source stripe|referral, starts/ends, status, plan, Stripe ids), `referral_codes`,
`referrals`; RLS lets each person read only their own rows, and no one can write them. Grants are written only by
`pro_stripe_sync` / `pro_stripe_payment_failed` (service role only, called by the webhook) and by the referral functions
inside the database: `claim_referral` records who joined with whose link; a trigger on `notes` gives both months when the
friend's first real note arrives (not a sample note, the starter note or an empty one). The app reads it all with `my_pro()`
(security invoker) and caches it per account; launch Pro stays a device flag.

**Referral rules.** A person is referred once (by account and by normalised email hash, which survives account deletion);
self-referral (same account, same email with Gmail dots or +tags, or the referrer's device) doesn't count; a second referral
from the same device doesn't count; accounts older than 14 days can't be referred. Referral months stack back to back.

**Stripe.** `api/pro.ts` (GET: is buying open; POST checkout or portal, signed in), `api/stripe-webhook.ts` (signature checked
over the raw body; `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`,
`invoice.payment_failed`). Prices are inline (`price_data`), so there are no products to create. Setup: `docs/stripe-setup.md`.

**Tests.** `tests/billing.cjs` (the webhook's signature check and each event, checkout and portal sessions, and the app on both
sides of the date, signed out and signed in, with screenshots at desktop and phone, light and dark) and `tests/sql/billing.sql`
(referral rules, the cap, stacking, RLS, Stripe ordering, grant expiry). A test clock looks ahead:
`?clock=2027-01-20` in the address (or the `lb-clock` key; `?clock=off` clears it). It never goes earlier than the real
date, so it can't keep launch Pro, and production deploys (`VERCEL_ENV=production`) and `VITE_DEV_SWITCH=0` builds ignore it.
Once the launch has really ended, the tests skip the before-the-date checks.

## Open questions for Vinayak
- **Paying and referred at once.** A referral month runs alongside a paid plan rather than pausing it (the terms say so).
  If that should become a credit on the next Stripe invoice instead, it's a small follow-up in the webhook/portal code.
- **Refunds.** The terms say partial periods aren't refunded except where the law requires or for our mistakes. Change it if you want something more generous.
- **TERMS_VERSION** in `src/sync.ts` should be bumped when this ships (not done here: that file isn't in this workstream).
- **Migration.** `supabase/migrations/20261221_pro_billing.sql` has not been run on production.
- **Delete my data** doesn't cancel a Stripe subscription; cancel in the portal first. Worth a line in the delete flow later.
