const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGeminiModel(modelName, geminiApiKey, parts) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiApiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2
        }
      })
    }
  );
  const data = await response.json();
  return { ok: response.ok, status: response.status, data };
}

async function getCandidateModels(geminiApiKey, primaryModel) {
  const candidates = [primaryModel];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiApiKey}`
    );
    if (!res.ok) return candidates;
    const listData = await res.json();
    const available = (listData.models || [])
      .filter((m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        m.name &&
        m.name.includes('gemini-') &&
        !m.name.includes('tts') &&
        !m.name.includes('image') &&
        !m.name.includes('embedding') &&
        !m.name.includes('robotics') &&
        !m.name.includes('computer-use') &&
        !m.name.includes('deep-research')
      )
      .map((m) => m.name.replace(/^models\//, ''));

    // Prioritize Flash and Flash-Lite models (newest first) as fast, multimodal backups
    const flashBackups = available
      .filter((name) => name !== primaryModel && name.includes('flash'))
      .sort()
      .reverse();

    const otherBackups = available
      .filter((name) => name !== primaryModel && !name.includes('flash') && name.includes('pro'))
      .sort()
      .reverse();

    for (const model of [...flashBackups, ...otherBackups]) {
      if (!candidates.includes(model) && candidates.length < 4) {
        candidates.push(model);
      }
    }
  } catch (_) {
    // Ignore listing errors and rely on primaryModel
  }
  return candidates;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const geminiApiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;

  if (!geminiApiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is missing in Vercel environment variables.' });
  }

  // Verify that the request comes from an authenticated Supabase user
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) {
    return res.status(401).json({ error: 'נדרשת התחברות למערכת כדי להשתמש בזיהוי AI.' });
  }

  try {
    if (supabaseUrl && supabaseAnonKey) {
      const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${token}`
        }
      });
      if (!userRes.ok) {
        return res.status(401).json({ error: 'פג תוקף ההתחברות, אנא התחברי מחדש.' });
      }
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { text, imageBase64, mimeType } = body;

    if (!text && !imageBase64) {
      return res.status(400).json({ error: 'יש לספק תיאור טקסט או תמונה.' });
    }

    const parts = [
      {
        text: `אתה תזונאי מומחה. נתח את הארוחה הבאה (מתוך התמונה ו/או הטקסט המצורף) והערך בצורה מדויקת ככל הניתן את שם המנה בעברית, סך הקלוריות, גרם חלבון וגרם פחמימות.
אם המשתמש ציין הערת כמות (כמו "חצי צלחת" או "150 גרם"), התחשב בה בחישוב.
החזר תשובת JSON בלבד במבנה הבא:
{
  "name": "שם קצר וברור של המנה בעברית",
  "calories": 0,
  "protein": 0,
  "carbs": 0,
  "notes": "הסבר קצר של שורה אחת על ההערכה בעברית"
}`
      }
    ];

    if (text) {
      parts.push({ text: `תיאור המשתמש: ${text}` });
    }

    if (imageBase64) {
      parts.push({
        inline_data: {
          mime_type: mimeType || 'image/jpeg',
          data: imageBase64
        }
      });
    }

    const primaryModel = 'gemini-3.8-flash';
    let result = await callGeminiModel(primaryModel, geminiApiKey, parts);

    // If primary model is experiencing high demand (503/429) or is unavailable, automatically try backup models
    if (!result.ok) {
      const candidates = await getCandidateModels(geminiApiKey, primaryModel);
      for (let i = 1; i < candidates.length; i++) {
        await sleep(500);
        result = await callGeminiModel(candidates[i], geminiApiKey, parts);
        if (result.ok) break;
      }
    }

    if (!result.ok) {
      const rawMsg = result.data?.error?.message || 'Gemini API error';
      const isTemporaryLoad =
        result.status === 503 ||
        result.status === 429 ||
        rawMsg.toLowerCase().includes('high demand') ||
        rawMsg.toLowerCase().includes('overloaded') ||
        rawMsg.toLowerCase().includes('unavailable');

      const friendlyMsg = isTemporaryLoad
        ? 'שרתי ה-AI של גוגל חווים כרגע עומס זמני. המתיני מספר שניות ולחצי שוב על כפתור הניתוח.'
        : rawMsg;

      return res.status(502).json({ error: friendlyMsg });
    }

    const rawText = result.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const cleanedJson = rawText.replace(/^```json\s*|```$/g, '').trim();
    const parsed = JSON.parse(cleanedJson);

    return res.status(200).json({
      name: parsed.name || 'ארוחה',
      calories: Number(parsed.calories) || 0,
      protein: Number(parsed.protein) || 0,
      carbs: Number(parsed.carbs) || 0,
      notes: parsed.notes || ''
    });
  } catch (err) {
    console.error('Analyze error:', err);
    return res.status(500).json({ error: 'אירעה שגיאה בעיבוד הנתונים: ' + err.message });
  }
};
