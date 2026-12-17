// One-on-one coaching session with Carmen: a one-time $499 payment.
// The Agent profile page (carmen/agent-profile.html) posts here; we create a Stripe
// Checkout Session for the coaching price and send the browser to it. After paying,
// Stripe sends the buyer straight to Carmen's booking page (COACHING_BOOKING_URL).
// The stripe-webhook sends the buyer to GoHighLevel (tag coaching-paid), whose workflow emails the booking link.
// Needs: STRIPE_SECRET_KEY, STRIPE_COACHING_PRICE_ID (a one-time $499 USD price).
module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  const { STRIPE_SECRET_KEY, STRIPE_COACHING_PRICE_ID } = process.env;
  if (!STRIPE_SECRET_KEY || !STRIPE_COACHING_PRICE_ID) return res.status(500).json({ ok: false, error: 'not_configured' });

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const page = `${proto}://${host}/carmen/agent-profile.html`;
  const booking = process.env.COACHING_BOOKING_URL || 'https://calendarcarmen.com/';

  const body = new URLSearchParams({
    mode: 'payment',
    'line_items[0][price]': STRIPE_COACHING_PRICE_ID,
    'line_items[0][quantity]': '1',
    // Straight to Carmen's booking page after paying (no stop on our site).
    success_url: booking,
    cancel_url: `${page}?coaching=cancelled#coaching`,
    'metadata[product]': 'coaching_session',
    'payment_intent_data[metadata][product]': 'coaching_session',
    'payment_intent_data[description]': `One-on-one coaching session with Carmen. Pick your time: ${booking}`,
    'custom_text[submit][message]': 'After paying, you will pick your session time with Carmen. We also email you the booking link.'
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
