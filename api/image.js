// مسار خادم على Vercel: يرسم المطوية كاملة كصورة عبر نموذج الرسم من OpenAI.
// المفتاح يُقرأ من متغير البيئة OPENAI_API_KEY (أو OPEN_API_KEY) ولا يظهر للزوار.
// يمكن تغيير النموذج والجودة من Vercel بالمتغيرين OPENAI_IMAGE_MODEL و OPENAI_IMAGE_QUALITY.
const SIZES = { L: '1536x1024', P: '1024x1536' };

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
  const size = SIZES[body && body.or] || SIZES.L;
  if (!prompt || prompt.length > 12000) return res.status(400).json({ error: 'bad_prompt', code: 'bad_prompt' });

  try {
    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1.5',
        prompt,
        size,
        quality: process.env.OPENAI_IMAGE_QUALITY || 'high',
        output_format: 'jpeg',
        output_compression: 88,
        n: 1
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const t = (j.error && (j.error.code || j.error.type)) || '';
      const code = t === 'insufficient_quota' ? 'quota'
        : t === 'moderation_blocked' ? 'blocked'
        : r.status === 429 ? 'rate_limited'
        : 'openai_' + r.status;
      return res.status(r.status).json({ error: code, code, detail: (j.error && j.error.message || '').slice(0, 200) });
    }
    const b64 = j.data && j.data[0] && j.data[0].b64_json;
    if (!b64) return res.status(502).json({ error: 'empty', code: 'empty' });
    return res.status(200).json({ image: 'data:image/jpeg;base64,' + b64 });
  } catch (e) {
    return res.status(502).json({ error: 'network', code: 'network' });
  }
};
