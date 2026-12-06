// مسار خادم على Vercel: يستقبل نص الطلب من الموقع ويرسله إلى OpenAI.
// المفتاح يُقرأ من متغير البيئة OPENAI_API_KEY ولا يظهر للزوار أبداً.
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  // يقبل الطلبات القادمة من موقعك فقط
  const origin = req.headers.origin || req.headers.referer || '';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  if (origin && host && !origin.includes(host)) return res.status(403).json({ error: 'forbidden' });

  const key = process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY;
  if (!key) return res.status(500).json({ error: 'no_key', code: 'no_key' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = String((body && body.prompt) || '');
  if (!prompt || prompt.length > 8000) return res.status(400).json({ error: 'bad_prompt' });

  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        temperature: 0.4,
        messages: [
          { role: 'system', content: 'أعد كائن JSON واحداً صالحاً. كل مفتاح يظهر مرة واحدة فقط، وكل الأقسام داخل مصفوفة sections واحدة.' },
          { role: 'user', content: prompt }
        ]
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const t = (j.error && (j.error.code || j.error.type)) || '';
      const code = t === 'insufficient_quota' ? 'quota' : r.status === 429 ? 'rate_limited' : 'openai_' + r.status;
      return res.status(r.status).json({ error: code, code });
    }
    let text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    // إذا كرر النموذج مفتاح sections، ندمج المصفوفات في مصفوفة واحدة
    text = text.replace(/\]\s*,\s*"sections"\s*:\s*\[/g, ',');
    return res.status(200).json({ text });
  } catch (e) {
    return res.status(502).json({ error: 'network', code: 'network' });
  }
};
