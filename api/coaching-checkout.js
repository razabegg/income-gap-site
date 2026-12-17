// One-on-one coaching session with Carmen: a one-time $499 payment.
// The Agent profile page (carmen/agent-profile.html) posts here; we create a Stripe
// Checkout Session for the coaching price and send the browser to it. After paying,
// Stripe returns the buyer to the profile, which shows the link to pick a time.
// The stripe-webhook ignores this payment (it only acts on the $199 check and memberships).
// Needs: STRIPE_SECRET_KEY, STRIPE_COACHING_PRICE_ID (a one-time $499 USD price).
module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  const { STRIPE_SECRET_KEY, STRIPE_COACHING_PRICE_ID } = process.env;
  if (!STRIPE_SECRET_KEY || !STRIPE_COACHING_PRICE_ID) return res.status(500).json({ ok: false, error: 'not_configured' });

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const page = `${proto}://${host}/carmen/agent-profile.html`;

  const body = new URLSearchParams({
    mode: 'payment',
    'line_items[0][price]': STRIPE_COACHING_PRICE_ID,
    'line_items[0][quantity]': '1',
    success_url: `${page}?coaching=paid#coaching`,
    cancel_url: `${page}?coaching=cancelled#coaching`,
    'metadata[product]': 'coaching_session',
    'payment_intent_data[metadata][product]': 'coaching_session'
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!r.ok) {
    console.error('coaching-checkout: create session failed', r.status, (await r.text()).slice(0, 300));
    return res.status(502).json({ ok: false, error: 'stripe' });
  }
  const s = await r.json();
  return res.status(200).json({ ok: true, url: s.url });
};
