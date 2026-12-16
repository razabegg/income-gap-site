// Public Supabase settings for the browser (the anon/publishable key is meant to be public).
module.exports = (req, res) => {
  const url = process.env.SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({ url, anonKey });
};
