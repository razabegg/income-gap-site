# Income gap site

Static site, deployed on Vercel with no build step.

- `/`, `/carmen/` : redirect to the free picture (`vercel.json`); `index.html` kept but not served at `/`
- `/carmen/my-report-0f25d61b61.html` : paid calculator + PDF report (unlisted, noindex). Stripe checkout should redirect here after payment.
- `/carmen/landing.html` : landing page
- `/carmen/free.html` : free static income gap example (no inputs)
- `/carmen/vendor/` : html2pdf.js (MIT), used by the paid calculator's "Download my report (PDF)" button
- `/carmen/couples.html` : couples page
- `/api/optin` : landing-page opt-in handler, sends signups to GoHighLevel.
  Set in Vercel env vars either `GHL_WEBHOOK_URL` (workflow Inbound Webhook URL)
  or `GHL_TOKEN` + `GHL_LOCATION_ID` (sub-account Private Integration token with contacts.write).
