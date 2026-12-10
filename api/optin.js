// Vercel serverless function: receives opt-ins from carmen/landing.html
// and sends them to GoHighLevel. Set ONE of these in Vercel → Settings → Environment Variables:
//   GHL_WEBHOOK_URL                 a GHL workflow "Inbound Webhook" trigger URL, or
//   GHL_TOKEN + GHL_LOCATION_ID     a sub-account Private Integration token (contacts.write) and its Location ID
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const name = String(b.name || '').trim().slice(0, 80);
  const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
  const intent = b.intent === 'free' ? 'free' : 'buy';
  if (b.website) return res.status(200).json({ ok: true }); // honeypot
  if (!name || !EMAIL.test(email) || b.consent !== true) return res.status(400).json({ ok: false, error: 'invalid' });

  const tags = ['income-gap-optin', intent === 'buy' ? 'income-gap-checkout-started' : 'income-gap-free'];
  const source = 'Income Gap landing page';
  const { GHL_WEBHOOK_URL, GHL_TOKEN, GHL_LOCATION_ID } = process.env;
  try {
    let r;
    if (GHL_WEBHOOK_URL) {
      r = await fetch(GHL_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ first_name: name, email, intent, tags: tags.join(','), source, page: String(b.page || '').slice(0, 200), consent: true }) });
    } else if (GHL_TOKEN && GHL_LOCATION_ID) {
      r = await fetch('https://services.leadconnectorhq.com/contacts/upsert', { method: 'POST',
        headers: { Authorization: `Bearer ${GHL_TOKEN}`, Version: '2021-07-28', 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ locationId: GHL_LOCATION_ID, firstName: name, email, tags, source }) });
    } else {
      console.error('optin: GoHighLevel is not configured');
      return res.status(503).json({ ok: false, error: 'not_configured' });
    }
    if (!r.ok) { console.error('optin: GHL responded', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ ok: false }); }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('optin: GHL request failed', e.message);
    return res.status(502).json({ ok: false });
  }
};
