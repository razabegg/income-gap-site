// Stripe webhook: on a paid checkout for the Income Gap Check, record the
// purchase in Supabase and email the buyer an invite to set their password.
// Vercel env vars:
//   STRIPE_WEBHOOK_SECRET        whsec_... from the Stripe webhook endpoint
//   SUPABASE_URL                 https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    service role / secret key (server only)
//   SITE_URL                     optional, default https://income-gap-site.vercel.app
//   INCOME_GAP_PAYMENT_LINK_ID   optional plink_... ; if unset, any paid $199 USD checkout counts
// Membership ($49/month, optional +$20 partner seat):
//   STRIPE_MEMBERSHIP_PRICE_ID   optional price_... of the $49/month price; if unset, any $49/month USD price counts
//   STRIPE_PARTNER_PRICE_ID      optional price_... of the $20/month partner seat; if unset, any $20/month USD price counts
//   MEMBERSHIP_PAYMENT_LINK_ID   optional plink_... ; if unset, any paid $49 or $69 USD subscription checkout counts
// One-on-one coaching ($499 one-time, from /api/coaching-checkout, metadata.product=coaching_session):
//   the buyer is sent to GoHighLevel with the tag "coaching-paid" (same GHL_WEBHOOK_URL or
//   GHL_TOKEN + GHL_LOCATION_ID as api/optin.js). A GHL workflow on that tag emails the booking link.
//   COACHING_BOOKING_URL         optional, default https://calendarcarmen.com/
// Stripe events to send: checkout.session.completed, checkout.session.async_payment_succeeded,
//   customer.subscription.created, customer.subscription.updated, customer.subscription.deleted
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

// ---------- Membership (subscriptions) ----------
const SUB_EVENTS = ['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];

function priceMatches(price, envId, cents) {
  if (!price) return false;
  if (envId) return price.id === envId;
  return price.unit_amount === cents && String(price.currency).toLowerCase() === 'usd' &&
    price.recurring && price.recurring.interval === 'month' && (price.recurring.interval_count || 1) === 1;
}

// Reads a subscription object: is it the membership, and does it include the partner seat?
function readSubscription(sub) {
  const items = (sub.items && sub.items.data) || [];
  const isMember = items.some(it => priceMatches(it.price, process.env.STRIPE_MEMBERSHIP_PRICE_ID, 4900));
  const partner = items.some(it => priceMatches(it.price, process.env.STRIPE_PARTNER_PRICE_ID, 2000) && (it.quantity || 1) > 0);
  // current_period_end lives on the subscription in older API versions and on each item in newer ones.
  const ends = [sub.current_period_end].concat(items.map(it => it.current_period_end)).filter(Number.isFinite);
  const end = ends.length ? new Date(Math.max(...ends) * 1000).toISOString() : null;
  return { isMember, partner, end };
}

function isMembershipCheckout(s) {
  if (s.mode !== 'subscription' || !s.subscription) return false;
  if (!['paid', 'no_payment_required'].includes(s.payment_status)) return false;
  const link = process.env.MEMBERSHIP_PAYMENT_LINK_ID;
  if (link) return s.payment_link === link;
  return [4900, 6900].includes(s.amount_total) && String(s.currency).toLowerCase() === 'usd';
}

async function upsertMembership(base, row) {
  const r = await fetch(`${base.url}/rest/v1/memberships?on_conflict=stripe_subscription_id`, {
    method: 'POST', headers: { ...base.H, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() })
  });
  if (!r.ok) console.error('stripe-webhook: membership upsert failed', r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

async function invite(base, email, name, redirect) {
  const inv = await fetch(`${base.url}/auth/v1/invite?redirect_to=${encodeURIComponent(redirect)}`, {
    method: 'POST', headers: base.H, body: JSON.stringify({ email, data: { full_name: name } })
  });
  if (inv.ok) return { ok: true };
  const txt = (await inv.text()).slice(0, 300);
  if (inv.status === 422 || /already/i.test(txt)) return { ok: true, existing: true };
  console.error('stripe-webhook: invite failed', inv.status, txt);
  return { ok: false };
}

async function handleMembership(event, base, site, res) {
  const o = event.data && event.data.object || {};
  if (SUB_EVENTS.includes(event.type)) {
    const { isMember, partner, end } = readSubscription(o);
    if (!isMember) return res.status(200).json({ ignored: 'not the membership' });
    const ok = await upsertMembership(base, {
      stripe_subscription_id: o.id, stripe_customer_id: typeof o.customer === 'string' ? o.customer : (o.customer && o.customer.id) || null,
      status: event.type === 'customer.subscription.deleted' ? 'canceled' : String(o.status || 'incomplete'),
      partner_seat: partner, current_period_end: end, cancel_at_period_end: !!o.cancel_at_period_end, livemode: !!event.livemode
    });
    return ok ? res.status(200).json({ ok: true }) : res.status(500).end();
  }
  // checkout.session.completed for a subscription: record who it belongs to, then send the login email.
  const email = String((o.customer_details && o.customer_details.email) || o.customer_email || '').trim().toLowerCase();
  const name = (o.customer_details && o.customer_details.name) || null;
  if (!email) return res.status(200).json({ ignored: 'no email' });
  // Status 'active' here only fills a gap until the subscription event arrives with the real status;
  // it is left out when updating a row that event already wrote.
  const exists = await fetch(`${base.url}/rest/v1/memberships?stripe_subscription_id=eq.${encodeURIComponent(o.subscription)}&select=status`, { headers: base.H });
  const known = exists.ok && (await exists.json()).length > 0;
  const row = { stripe_subscription_id: o.subscription, email, name,
    stripe_customer_id: typeof o.customer === 'string' ? o.customer : null, livemode: !!event.livemode };
  if (!known) row.status = 'active';
  if (!(await upsertMembership(base, row))) return res.status(500).end();
  const inv = await invite(base, email, name, site + '/carmen/login.html?welcome=1&next=dashboard.html');
  return inv.ok ? res.status(200).json({ ok: true, existing: !!inv.existing }) : res.status(500).end();
}

// ---------- Coaching session (one-time) ----------
function isCoachingCheckout(s) {
  return s.mode === 'payment' && s.payment_status === 'paid' && !!s.metadata && s.metadata.product === 'coaching_session';
}

async function sendCoachingToGhl(s) {
  const email = String((s.customer_details && s.customer_details.email) || s.customer_email || '').trim().toLowerCase();
  if (!email) return { ok: true, ignored: 'no email' };
  const fullName = String((s.customer_details && s.customer_details.name) || '').trim();
  const firstName = fullName.split(/\s+/)[0] || '';
  const booking = process.env.COACHING_BOOKING_URL || 'https://calendarcarmen.com/';
  const tags = ['coaching-paid'];
  const source = 'Coaching session checkout';
  const { GHL_WEBHOOK_URL, GHL_TOKEN, GHL_LOCATION_ID } = process.env;
  let r;
  if (GHL_WEBHOOK_URL) {
    r = await fetch(GHL_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ first_name: firstName, full_name: fullName, email, intent: 'coaching', tags: tags.join(','), source,
        booking_url: booking, amount: (s.amount_total || 0) / 100, stripe_session_id: s.id }) });
  } else if (GHL_TOKEN && GHL_LOCATION_ID) {
    r = await fetch('https://services.leadconnectorhq.com/contacts/upsert', { method: 'POST',
      headers: { Authorization: `Bearer ${GHL_TOKEN}`, Version: '2021-07-28', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ locationId: GHL_LOCATION_ID, firstName, email, tags, source }) });
  } else {
    console.error('stripe-webhook: coaching paid but GoHighLevel is not configured');
    return { ok: false };
  }
  if (!r.ok) { console.error('stripe-webhook: coaching GHL responded', r.status, (await r.text()).slice(0, 300)); return { ok: false }; }
  return { ok: true };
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
  const s = event.data && event.data.object || {};
  // Membership: subscription events, and subscription checkouts.
  const isCheckout = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type);
  if (isCheckout && isCoachingCheckout(s)) {
    const out = await sendCoachingToGhl(s);
    return out.ok ? res.status(200).json({ ok: true, coaching: true }) : res.status(500).end();
  }
  if (SUB_EVENTS.includes(event.type) || (isCheckout && isMembershipCheckout(s))) {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error('stripe-webhook: Supabase not configured'); return res.status(500).end(); }
    const H = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
    return handleMembership(event, { url: SUPABASE_URL, H }, site, res);
  }
  if (!isCheckout) {
    return res.status(200).json({ ignored: event.type });
  }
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
module.exports._readSubscription = readSubscription;
module.exports._isMembershipCheckout = isMembershipCheckout;
module.exports._isCoachingCheckout = isCoachingCheckout;
