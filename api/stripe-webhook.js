// Stripe webhook: on a paid checkout for the Income Gap Check, record the
// purchase in Supabase and email the buyer an invite to set their password.
// Vercel env vars:
//   STRIPE_WEBHOOK_SECRET        whsec_... from the Stripe webhook endpoint
//   SUPABASE_URL                 https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    service role / secret key (server only)
//   SITE_URL                     optional, default https://income-gap-site.vercel.app
//   INCOME_GAP_PAYMENT_LINK_ID   optional plink_... ; if unset, any paid $199 USD checkout counts
const crypto = require('crypto');

function rawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function verify(payload, header, secret, toleranceSec = 300) {
  if (!header || !secret) return false;
  const parts = Object.create(null);
  const sigs = [];
  for (const kv of header.split(',')) {
    const i = kv.indexOf('=');
    const k = kv.slice(0, i), v = kv.slice(i + 1);
    if (k === 'v1') sigs.push(v); else parts[k] = v;
  }
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  const e = Buffer.from(expected);
  return sigs.some(s => { const b = Buffer.from(s); return b.length === e.length && crypto.timingSafeEqual(b, e); });
}

function isIncomeGapCheckout(s) {
  if (s.payment_status !== 'paid') return false;
  const link = process.env.INCOME_GAP_PAYMENT_LINK_ID;
  if (link) return s.payment_link === link;
  return s.amount_total === 19900 && String(s.currency).toLowerCase() === 'usd';
}

async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  const { STRIPE_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  const site = (process.env.SITE_URL || 'https://income-gap-site.vercel.app').replace(/\/$/, '');
  const buf = await rawBody(req);
  if (!verify(buf.toString('utf8'), req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET)) {
    return res.status(400).json({ error: 'bad signature' });
  }
  let event;
  try { event = JSON.parse(buf.toString('utf8')); } catch { return res.status(400).json({ error: 'bad json' }); }
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    return res.status(200).json({ ignored: event.type });
  }
  const s = event.data && event.data.object || {};
  if (!isIncomeGapCheckout(s)) return res.status(200).json({ ignored: 'not the income gap check' });
  const email = String((s.customer_details && s.customer_details.email) || s.customer_email || '').trim().toLowerCase();
  const name = (s.customer_details && s.customer_details.name) || null;
  if (!email) return res.status(200).json({ ignored: 'no email' });
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error('stripe-webhook: Supabase not configured'); return res.status(500).end(); }

  const H = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
  // 1. Record the purchase (idempotent on the Checkout Session id).
  const ins = await fetch(`${SUPABASE_URL}/rest/v1/purchases?on_conflict=stripe_session_id`, {
    method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({ email, name, amount_cents: s.amount_total, currency: s.currency, stripe_session_id: s.id,
      stripe_customer_id: typeof s.customer === 'string' ? s.customer : null, livemode: !!event.livemode })
  });
  if (!ins.ok) { console.error('stripe-webhook: insert failed', ins.status, (await ins.text()).slice(0, 300)); return res.status(500).end(); }

  // 2. Invite the buyer: Supabase emails a link to set their password. Existing users already have a login.
  const inv = await fetch(`${SUPABASE_URL}/auth/v1/invite?redirect_to=${encodeURIComponent(site + '/carmen/login.html?welcome=1')}`, {
    method: 'POST', headers: H, body: JSON.stringify({ email, data: { full_name: name } })
  });
  if (!inv.ok) {
    const txt = (await inv.text()).slice(0, 300);
    if (inv.status === 422 || /already/i.test(txt)) return res.status(200).json({ ok: true, existing: true });
    console.error('stripe-webhook: invite failed', inv.status, txt); return res.status(500).end();
  }
  return res.status(200).json({ ok: true });
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
module.exports._verify = verify;
