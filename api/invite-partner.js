// Couple mode: a member with a paid partner seat invites their partner by email.
// The partner gets a Supabase invite email (or just logs in, if they already have an
// account) and joins the member's household the first time they open the dashboard.
// Needs: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY; optional SITE_URL.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ ok: false, error: 'not_configured' });
  const site = (process.env.SITE_URL || 'https://income-gap-site.vercel.app').replace(/\/$/, '');
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ ok: false, error: 'login' });
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
  if (!EMAIL.test(email)) return res.status(400).json({ ok: false, error: 'email' });

  // 1. Ask Supabase, as the signed-in member, for their household. RLS and
  //    member_home() decide; nothing here trusts the browser.
  const asUser = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const home = await fetch(`${SUPABASE_URL}/rest/v1/rpc/member_home`, { method: 'POST', headers: asUser, body: '{}' });
  if (!home.ok) return res.status(401).json({ ok: false, error: 'login' });
  const h = await home.json();
  if (!h.member || h.role !== 'owner') return res.status(403).json({ ok: false, error: 'not_owner' });
  if (!h.partner_seat) return res.status(402).json({ ok: false, error: 'no_partner_seat' });
  const me = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: asUser });
  const meEmail = me.ok ? String((await me.json()).email || '').toLowerCase() : '';
  if (meEmail === email) return res.status(400).json({ ok: false, error: 'self' });

  // 2. Record the invite (one partner per household), then switch on couple mode.
  const H = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
  const add = await fetch(`${SUPABASE_URL}/rest/v1/household_members`, {
    method: 'POST', headers: { ...H, Prefer: 'return=minimal' },
    body: JSON.stringify({ household_id: h.household_id, email, role: 'partner' })
  });
  if (!add.ok) {
    const t = (await add.text()).slice(0, 300);
    if (add.status === 409 || /duplicate|unique/i.test(t)) return res.status(409).json({ ok: false, error: 'has_partner' });
    console.error('invite-partner: insert failed', add.status, t); return res.status(500).json({ ok: false });
  }
  await fetch(`${SUPABASE_URL}/rest/v1/households?id=eq.${encodeURIComponent(h.household_id)}`, {
    method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ mode: 'couple' })
  });

  // 3. Email the partner a link to set a password. Someone with an account already just logs in.
  const inv = await fetch(`${SUPABASE_URL}/auth/v1/invite?redirect_to=${encodeURIComponent(site + '/carmen/login.html?welcome=1&next=dashboard.html')}`, {
    method: 'POST', headers: H, body: JSON.stringify({ email, data: { invited_as: 'partner' } })
  });
  if (!inv.ok) {
    const t = (await inv.text()).slice(0, 300);
    if (inv.status === 422 || /already/i.test(t)) return res.status(200).json({ ok: true, existing: true });
    console.error('invite-partner: invite failed', inv.status, t); return res.status(500).json({ ok: false, error: 'invite' });
  }
  return res.status(200).json({ ok: true });
};
