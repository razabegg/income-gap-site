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
- `/api/optin` : landing-page opt-in handler, sends signups to GoHighLevel.
  Set in Vercel env vars either `GHL_WEBHOOK_URL` (workflow Inbound Webhook URL)
  or `GHL_TOKEN` + `GHL_LOCATION_ID` (sub-account Private Integration token with contacts.write).

## Logins (Supabase + Stripe)

1. Run `supabase/schema.sql` in the Supabase SQL editor (safe to re-run; it creates `purchases` and `saved_reports` if missing and drops no tables).
2. Supabase Auth: turn off "Allow new users to sign up"; set Site URL to `https://income-gap-site.vercel.app` and add `https://income-gap-site.vercel.app/carmen/login.html*` to Redirect URLs.
3. Stripe: add a webhook endpoint `https://income-gap-site.vercel.app/api/stripe-webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Set the $199 Payment Link's after-payment redirect to `https://income-gap-site.vercel.app/carmen/login.html?paid=1`.
4. Vercel env vars: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (public), `SUPABASE_SERVICE_ROLE_KEY` (secret), `STRIPE_WEBHOOK_SECRET`; optional `INCOME_GAP_PAYMENT_LINK_ID`, `SITE_URL`.

After a paid checkout the webhook records the purchase and Supabase emails an invite to set a password. The username is the buyer's email.
