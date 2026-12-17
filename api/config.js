// Public settings for the browser: Supabase URL and anon key (meant to be public), and the
// Google OAuth client ID used by the dashboard's "Connect Google Calendar" button (also public).
module.exports = (req, res) => {
  const url = process.env.SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const googleClientId = process.env.GOOGLE_CLIENT_ID || '';
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({ url, anonKey, googleClientId });
};
