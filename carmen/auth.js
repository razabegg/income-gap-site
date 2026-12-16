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
  async function hasAccess(sb) {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) return false;
    var r = await sb.from('purchases').select('id').limit(1);
    return !r.error && r.data && r.data.length > 0;
  }
  return { client: client, hasAccess: hasAccess, REPORT: REPORT };
})();
