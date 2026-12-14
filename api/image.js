// مسار خادم على Vercel: يرسم المطوية كاملة كصورة.
// الأولوية: OPENROUTER_API_KEY ثم GEMINI_API_KEY (Nano Banana Pro من Google)،
// وإلا يجرب نماذج الرسم من OpenAI (تحتاج توثيق الحساب).
// المفاتيح تُقرأ من متغيرات البيئة في Vercel ولا تظهر للزوار.
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const MAX_OUT = 4 * 1024 * 1024; // حد حجم الرد في Vercel تقريباً 4.5MB

async function toJpeg(b64, mime) {
  if (sharp) {
    try {
      const buf = await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
      return 'data:image/jpeg;base64,' + buf.toString('base64');
    } catch (e) { /* نرجع الصورة كما هي */ }
  }
  return 'data:' + (mime || 'image/png') + ';base64,' + b64;
}

/* ---------- OpenRouter: نفس نموذج Google (Nano Banana Pro) بدفع مباشر ---------- */
async function openrouter(key, prompt, or, tried) {
  const models = [...new Set([process.env.OPENROUTER_IMAGE_MODEL, 'google/gemini-3-pro-image', 'google/gemini-3-pro-image-preview'].filter(Boolean))];
  for (const model of models) {
    const r = await fetch('https://openrouter.ai/api/v1/images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, prompt, response_format: 'b64_json', resolution: process.env.GEMINI_IMAGE_SIZE || '2K', aspect_ratio: or === 'P' ? '3:4' : '4:3', n: 1 })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const d = j.data && j.data[0];
      if (d && d.b64_json) return { image: await toJpeg(d.b64_json, d.media_type), model };
      if (d && d.url) {
        const ir = await fetch(d.url);
        const buf = Buffer.from(await ir.arrayBuffer());
        return { image: await toJpeg(buf.toString('base64'), ir.headers.get('content-type')), model };
      }
      return { error: 'empty', model };
    }
    const msg = (j.error && j.error.message) || '';
    tried.push(model + ': ' + msg.slice(0, 160));
    if (r.status === 404 || /not found|no endpoints|not a valid model/i.test(msg)) continue;
    return {
      status: r.status,
      error: r.status === 402 ? 'quota' : r.status === 429 ? 'rate_limited' : r.status === 401 ? 'no_key' : /moderat|safety|blocked/i.test(msg) ? 'blocked' : 'openrouter_' + r.status,
      detail: msg.slice(0, 200), model
    };
  }
  return { status: 403, error: 'no_image_model' };
}

/* ---------- Google: Nano Banana Pro ---------- */
async function gemini(key, prompt, or, tried) {
  const models = [...new Set([process.env.GEMINI_IMAGE_MODEL, 'gemini-3-pro-image', 'gemini-3-pro-image-preview'].filter(Boolean))];
  for (const model of models) {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio: or === 'P' ? '3:4' : '4:3', imageSize: process.env.GEMINI_IMAGE_SIZE || '2K' }
        }
      })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const img = parts.find(p => p.inlineData || p.inline_data);
      if (!img) {
        const reason = (j.candidates && j.candidates[0] && j.candidates[0].finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || 'no_image';
        return { error: /SAFETY|BLOCK|PROHIBITED/i.test(reason) ? 'blocked' : 'empty', detail: reason, model };
      }
      const d = img.inlineData || img.inline_data;
      return { image: await toJpeg(d.data, d.mimeType || d.mime_type), model };
    }
    const msg = (j.error && j.error.message) || '';
    tried.push(model + ': ' + msg.slice(0, 160));
    if (r.status === 404 || /not found|not supported/i.test(msg)) continue;
    const st = (j.error && j.error.status) || '';
    return {
      status: r.status,
      error: r.status === 429 || st === 'RESOURCE_EXHAUSTED' ? 'rate_limited'
        : /billing|FAILED_PRECONDITION/i.test(msg + st) ? 'billing'
        : r.status === 400 && /API key/i.test(msg) ? 'no_key'
        : 'gemini_' + r.status,
      detail: msg.slice(0, 200), model
    };
  }
  return { status: 403, error: 'no_image_model' };
}

/* ---------- OpenAI (احتياطي) ---------- */
async function openai(key, prompt, or, tried) {
  const SIZES = { L: '1536x1024', P: '1024x1536' };
  const models = [...new Set([process.env.OPENAI_IMAGE_MODEL, 'gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini'].filter(Boolean))];
  for (const model of models) {
    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, prompt, size: SIZES[or] || SIZES.L, quality: process.env.OPENAI_IMAGE_QUALITY || 'high', output_format: 'jpeg', output_compression: 88, n: 1 })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const b64 = j.data && j.data[0] && j.data[0].b64_json;
      return b64 ? { image: 'data:image/jpeg;base64,' + b64, model } : { error: 'empty', model };
    }
    const t = (j.error && (j.error.code || j.error.type)) || '';
    const msg = (j.error && j.error.message) || '';
    tried.push(model + ': ' + msg.slice(0, 160));
    if (/does not exist|not found|must be verified|verify|not have access|model_not_found/i.test(msg + ' ' + t) || r.status === 403 || r.status === 404) continue;
    return {
      status: r.status,
      error: t === 'insufficient_quota' ? 'quota' : t === 'moderation_blocked' ? 'blocked' : r.status === 429 ? 'rate_limited' : 'openai_' + r.status,
      detail: msg.slice(0, 200), model
    };
  }
  return { status: 403, error: 'no_image_model' };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  // يقبل الطلبات القادمة من موقعك فقط
  const origin = req.headers.origin || req.headers.referer || '';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  if (origin && host && !origin.includes(host)) return res.status(403).json({ error: 'forbidden' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = String((body && body.prompt) || '');
  const or = body && body.or;
  if (!prompt || prompt.length > 12000) return res.status(400).json({ error: 'bad_prompt', code: 'bad_prompt' });

  const rKey = process.env.OPENROUTER_API_KEY;
  const gKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const oKey = process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY;
  if (!rKey && !gKey && !oKey) return res.status(500).json({ error: 'no_key', code: 'no_key' });

  const tried = [];
  try {
    const out = rKey ? await openrouter(rKey, prompt, or, tried) : gKey ? await gemini(gKey, prompt, or, tried) : await openai(oKey, prompt, or, tried);
    if (out.image) {
      if (out.image.length > MAX_OUT) return res.status(502).json({ error: 'too_big', code: 'too_big', model: out.model });
      return res.status(200).json({ image: out.image, model: out.model, provider: rKey ? 'openrouter' : gKey ? 'google' : 'openai' });
    }
    return res.status(out.status || 502).json({ error: out.error, code: out.error, detail: out.detail, model: out.model, tried });
  } catch (e) {
    return res.status(502).json({ error: 'network', code: 'network', tried });
  }
};
