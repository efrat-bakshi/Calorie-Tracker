module.exports = async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  res.status(200).json({
    configured: Boolean(supabaseUrl && supabaseAnonKey && hasGemini),
    supabaseUrl,
    supabaseAnonKey
  });
};
