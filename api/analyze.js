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

async function findFallbackFlashModel(geminiApiKey, failedModel) {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiApiKey}`
    );
    if (!res.ok) return null;
    const listData = await res.json();
    const models = (listData.models || [])
      .filter((m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        m.name &&
        m.name.includes('gemini-') &&
        m.name.includes('flash') &&
        !m.name.includes('lite') &&
        !m.name.includes('tts') &&
        !m.name.includes('image') &&
        !m.name.endsWith(failedModel)
      )
      .map((m) => m.name.replace(/^models\//, ''))
      .sort()
      .reverse();
    return models[0] || null;
  } catch (_) {
    return null;
  }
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

    if (!result.ok) {
      const errMsg = result.data?.error?.message || '';
      if (
        errMsg.includes('no longer available') ||
        errMsg.includes('not found') ||
        errMsg.includes('not supported')
      ) {
        const fallbackModel = await findFallbackFlashModel(geminiApiKey, primaryModel);
        if (fallbackModel) {
          result = await callGeminiModel(fallbackModel, geminiApiKey, parts);
        }
      }
    }

    if (!result.ok) {
      const msg = result.data?.error?.message || 'Gemini API error';
      return res.status(502).json({ error: msg });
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
