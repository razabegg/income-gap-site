# Income gap site

Static site, deployed on Vercel with no build step.

- `/`, `/carmen/` : redirect to the free picture (`vercel.json`); `index.html` kept but not served at `/`
- `/carmen/my-report-0f25d61b61.html` : paid calculator + PDF report. Opens only for a signed-in buyer with a row in `purchases`.
- `/carmen/login.html` : log in, forgot password, and set password (from the invite/reset email)
- `/carmen/profile.html` : signed-in buyer's saved reports (open, rename, delete) and Log out. Reports are saved from the calculator's "Save report" box into the Supabase `saved_reports` table; row level security limits each buyer to their own rows.
- `/carmen/landing.html` : landing page
- `/carmen/free.html` : free static income gap example (no inputs)
- `/carmen/vendor/` : html2pdf.js and supabase-js (both MIT); html2pdf is used by the paid calculator's "Download my report (PDF)" button
- `/carmen/couples.html` : couples page
- `/carmen/membership.html` : sales page for the $49/month membership (Upgrade buttons point here); buy buttons go to the Stripe membership Payment Link
- `/carmen/dashboard.html` : member dashboard (goal, weekly check-in, monthly review, expenses, debt payoff, lessons, couple mode with a couple scoreboard and treat). Scoreboard settings are saved in the shared goal as `goal.game`, so no database change is needed. Math and lessons in `carmen/member.js`, shared styles in `carmen/member.css`. Non-members see an upgrade screen.
- `/api/invite-partner` : a member with the partner seat invites their partner by email
- `/api/add-partner-seat` : a member adds the +$20/month partner seat to their existing Stripe subscription (charged now, prorated); needs `STRIPE_SECRET_KEY` and `STRIPE_PARTNER_PRICE_ID`
- `/api/coaching-checkout` : starts a Stripe Checkout for the one-time $499 one-on-one coaching session on `carmen/agent-profile.html`; needs `STRIPE_SECRET_KEY` and `STRIPE_COACHING_PRICE_ID` (a one-time $499 USD price). After payment the profile shows a thank-you and opens calendarcarmen.com; the Stripe webhook sends the buyer to GoHighLevel tagged `coaching-paid` so a GHL workflow can email the booking link.
- `/api/optin` : landing-page opt-in handler, sends signups to GoHighLevel.
  Set in Vercel env vars either `GHL_WEBHOOK_URL` (workflow Inbound Webhook URL)
  or `GHL_TOKEN` + `GHL_LOCATION_ID` (sub-account Private Integration token with contacts.write).

## Logins (Supabase + Stripe)

1. Run `supabase/schema.sql` in the Supabase SQL editor (safe to re-run; it creates `purchases` and `saved_reports` if missing and drops no tables).
2. Supabase Auth: turn off "Allow new users to sign up"; set Site URL to `https://income-gap-site.vercel.app` and add `https://income-gap-site.vercel.app/carmen/login.html*` to Redirect URLs.
3. Stripe: add a webhook endpoint `https://income-gap-site.vercel.app/api/stripe-webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Set the $199 Payment Link's after-payment redirect to `https://income-gap-site.vercel.app/carmen/login.html?paid=1`.
4. Vercel env vars: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (public), `SUPABASE_SERVICE_ROLE_KEY` (secret), `STRIPE_WEBHOOK_SECRET`; optional `INCOME_GAP_PAYMENT_LINK_ID`, `SITE_URL`.

After a paid checkout the webhook records the purchase and Supabase emails an invite to set a password. The username is the buyer's email.

## Membership ($49/month, optional +$20 partner seat)

1. Run `supabase/schema.sql` again (adds `memberships`, `households`, `household_members`, `goals`, `checkins`, `monthly_reviews`, `expenses`, `debts`, and the `member_home()` function; drops nothing).
2. Stripe: on the existing webhook endpoint, also send `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. The membership Payment Link redirects to `/carmen/login.html?member=1`.
3. Vercel env vars (optional but recommended): `STRIPE_MEMBERSHIP_PRICE_ID` (the $49 price), `STRIPE_PARTNER_PRICE_ID` (the $20 price), `MEMBERSHIP_PAYMENT_LINK_ID`. Without them the webhook recognises the membership by amount ($49 or $69 a month, USD).
4. Before going live, swap the test Payment Link in `carmen/membership.html` for the live one, and, if you want a billing panel on the dashboard, paste a Stripe customer portal link into `BILLING_URL` in `carmen/dashboard.html` (no billing panel shows while it is empty).

A membership checkout records the subscription and sends the same Supabase invite email as the $199 check. Subscription events keep the status current; access lasts while the status is active, trialing or past_due. Row level security limits every member table to people in a paid household (`can_use_household()`).
