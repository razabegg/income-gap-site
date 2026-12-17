// Couple mode upgrade: a signed-in member adds the +$20/month partner seat to the
// membership they already pay for. The seat is added to the same Stripe subscription
// and charged now (prorated to the end of the current month); the Stripe webhook then
// records partner_seat on customer.subscription.updated, as for any other change.
// Needs: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY,
//        STRIPE_PARTNER_PRICE_ID (the $20/month partner seat price).
module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY, STRIPE_PARTNER_PRICE_ID } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY || !STRIPE_SECRET_KEY || !STRIPE_PARTNER_PRICE_ID) {
    return res.status(500).json({ ok: false, error: 'not_configured' });
  }
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ ok: false, error: 'login' });

  // 1. Who is asking? Supabase checks the login token.
  const asUser = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` };
  const me = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: asUser });
  if (!me.ok) return res.status(401).json({ ok: false, error: 'login' });
  const email = String((await me.json()).email || '').toLowerCase();
  if (!email) return res.status(401).json({ ok: false, error: 'login' });

  // 2. Their own active membership (partners can't buy a seat on someone else's plan).
  const H = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
  const q = await fetch(`${SUPABASE_URL}/rest/v1/memberships?select=stripe_subscription_id,partner_seat&status=in.(active,trialing)&email=ilike.${encodeURIComponent(email.replace(/[%_\\]/g, '\\$&'))}&order=updated_at.desc&limit=1`, { headers: H });
  const rows = q.ok ? await q.json() : [];
  if (!rows.length) return res.status(403).json({ ok: false, error: 'no_membership' });
  if (rows[0].partner_seat) return res.status(200).json({ ok: true, already: true });
  const sub = rows[0].stripe_subscription_id;

  // 3. Add the seat to that subscription and invoice the prorated amount now.
  const S = { Authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  const items = await fetch(`https://api.stripe.com/v1/subscription_items?subscription=${encodeURIComponent(sub)}&limit=20`, { headers: S });
  if (!items.ok) { console.error('add-partner-seat: list items failed', items.status, (await items.text()).slice(0, 300)); return res.status(502).json({ ok: false }); }
  const has = ((await items.json()).data || []).some(it => it.price && it.price.id === STRIPE_PARTNER_PRICE_ID);
  if (!has) {
    const body = new URLSearchParams({ subscription: sub, price: STRIPE_PARTNER_PRICE_ID, quantity: '1',
      proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' });
    const add = await fetch('https://api.stripe.com/v1/subscription_items', {
      method: 'POST', headers: { ...S, 'Idempotency-Key': `partner-seat-${sub}` }, body });
    if (!add.ok) {
      const t = await add.text();
      console.error('add-partner-seat: add failed', add.status, t.slice(0, 300));
      return res.status(402).json({ ok: false, error: /card|payment/i.test(t) ? 'payment_failed' : 'stripe' });
    }
  }
  // 4. Switch it on straight away; the webhook confirms it with the subscription event.
  await fetch(`${SUPABASE_URL}/rest/v1/memberships?stripe_subscription_id=eq.${encodeURIComponent(sub)}`, {
    method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ partner_seat: true, updated_at: new Date().toISOString() })
  });
  return res.status(200).json({ ok: true });
};
