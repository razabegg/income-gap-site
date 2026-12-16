// Shared login helpers for the paid pages. Needs vendor/supabase.js loaded first.
window.IG = (function () {
  var REPORT = 'my-report-0f25d61b61.html';
  var p = null;
  function client() {
    return p || (p = fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
      if (!c.url || !c.anonKey) throw new Error('not_configured');
      return window.supabase.createClient(c.url, c.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } });
    }).catch(function (e) { p = null; throw e; }));
  }
  async function hasPurchase(sb) {
    var r = await sb.from('purchases').select('id').limit(1);
    return !r.error && r.data && r.data.length > 0;
  }
  // Membership status from Supabase: { member, household_id, role, mode, partner_seat }.
  // Also joins a partner to their household the first time they log in.
  async function membership(sb) {
    var r = await sb.rpc('member_home');
    return (!r.error && r.data) || { member: false };
  }
  // The calculator is open to $199 buyers and to members (and their partners).
  async function hasAccess(sb) {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) return false;
    if (await hasPurchase(sb)) return true;
    return !!(await membership(sb)).member;
  }
  // Signs out and goes to the login page. Clears this browser's copy of the
  // calculator inputs so the next person on a shared computer starts fresh.
  async function logOut(sb) {
    try { await sb.auth.signOut(); } catch (e) {}
    try { localStorage.removeItem('retireRichGapInputs'); } catch (e) {}
    location.replace('login.html?out=1');
  }
  return { client: client, hasAccess: hasAccess, hasPurchase: hasPurchase, membership: membership, DASHBOARD: 'dashboard.html', MEMBERSHIP: 'membership.html', logOut: logOut, REPORT: REPORT, PROFILE: 'profile.html' };
})();
