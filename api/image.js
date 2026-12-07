// مسار خادم على Vercel: يرسم المطوية كاملة كصورة عبر نموذج الرسم من OpenAI.
// المفتاح يُقرأ من متغير البيئة OPENAI_API_KEY (أو OPEN_API_KEY) ولا يظهر للزوار.
// يمكن تحديد النموذج والجودة من Vercel بالمتغيرين OPENAI_IMAGE_MODEL و OPENAI_IMAGE_QUALITY.
const SIZES = { L: '1536x1024', P: '1024x1536' };
const DALLE = { L: '1792x1024', P: '1024x1792' };

function req(key, model, prompt, or) {
  const dalle = model === 'dall-e-3';
  const body = dalle
    ? { model, prompt: prompt.slice(0, 3900), size: DALLE[or] || DALLE.L, quality: 'hd', response_format: 'b64_json', n: 1 }
    : { model, prompt, size: SIZES[or] || SIZES.L, quality: process.env.OPENAI_IMAGE_QUALITY || 'high', output_format: 'jpeg', output_compression: 88, n: 1 };
  return fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body)
  });
}

module.exports = async (req0, res) => {
  if (req0.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  // يقبل الطلبات القادمة من موقعك فقط
  const origin = req0.headers.origin || req0.headers.referer || '';
  const host = req0.headers['x-forwarded-host'] || req0.headers.host || '';
  if (origin && host && !origin.includes(host)) return res.status(403).json({ error: 'forbidden' });

  const key = process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY;
  if (!key) return res.status(500).json({ error: 'no_key', code: 'no_key' });

  let body = req0.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = String((body && body.prompt) || '');
  const or = body && body.or;
  if (!prompt || prompt.length > 12000) return res.status(400).json({ error: 'bad_prompt', code: 'bad_prompt' });

  // يجرب النماذج بالترتيب: إذا كان النموذج غير متاح لحسابك ينتقل للذي بعده
  const models = [...new Set([process.env.OPENAI_IMAGE_MODEL, 'gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini', 'dall-e-3'].filter(Boolean))];
  const tried = [];
  try {
    for (const model of models) {
      const r = await req(key, model, prompt, or);
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const b64 = j.data && j.data[0] && j.data[0].b64_json;
        if (!b64) return res.status(502).json({ error: 'empty', code: 'empty', model });
        return res.status(200).json({ image: 'data:image/jpeg;base64,' + b64, model, tried });
      }
      const t = (j.error && (j.error.code || j.error.type)) || '';
      const msg = (j.error && j.error.message) || '';
      tried.push(model + ': ' + msg.slice(0, 160));
      const unavailable = /does not exist|not found|must be verified|verify|not have access|model_not_found/i.test(msg + ' ' + t) || r.status === 403 || r.status === 404;
      if (unavailable) continue;
      const code = t === 'insufficient_quota' ? 'quota'
        : t === 'moderation_blocked' ? 'blocked'
        : r.status === 429 ? 'rate_limited'
        : 'openai_' + r.status;
      return res.status(r.status).json({ error: code, code, model, detail: msg.slice(0, 200), tried });
    }
    return res.status(403).json({ error: 'no_image_model', code: 'no_image_model', tried });
  } catch (e) {
    return res.status(502).json({ error: 'network', code: 'network', tried });
  }
};
