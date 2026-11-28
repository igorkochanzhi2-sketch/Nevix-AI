const http = require('http');
const PORT = process.env.PORT || 3001;
const GK = process.env.GEMINI_KEY || '';
const OK = process.env.OPENROUTER_KEY || '';
const ORURL = 'https://openrouter.ai/api/v1';
const SYS = 'Ты NEVIX CODE AI, помощник по коду для новичков. Отвечай по-русски, коротко и по делу. Сначала объясни ошибку в 1-2 строках, потом дай исправленный код. Без звёздочек.';
const LUMA = 'Ты Лума, дружелюбный помощник. Отвечай по-русски, коротко и по делу. Без звёздочек.';
const MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-2.5-flash'];
let good = '';

function j(res, c, o) {
  res.writeHead(c, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS'
  });
  res.end(JSON.stringify(o));
}
function body(r) {
  return new Promise((x) => { let b = ''; r.on('data', (c) => b += c); r.on('end', () => x(b)); });
}

let orList = null;
async function orModels() {
  if (orList) return orList;
  const out = [];
  try {
    const r = await fetch(ORURL + '/models', { headers: { authorization: 'Bearer ' + OK } });
    const d = await r.json();
    for (const m of (d.data || [])) {
      const pr = m.pricing || {};
      const free = String(pr.prompt) === '0' && String(pr.completion) === '0';
      if (!free) continue;
      out.push({ id: m.id, name: (m.name || m.id).replace(/:free$/, '') + ' · free' });
    }
  } catch (e) {}
  const score = (o) => {
    let s = 0;
    if (/gemini/i.test(o.id)) s -= 40;
    if (/deepseek/i.test(o.id)) s -= 35;
    if (/llama-3\.3|llama-4/i.test(o.id)) s -= 25;
    if (/qwen/i.test(o.id)) s -= 20;
    if (/mistral|mixtral/i.test(o.id)) s -= 10;
    if (/uncensored|experimental|preview/i.test(o.id)) s += 15;
    return s;
  };
  out.sort((a, b) => score(a) - score(b));
  orList = out.slice(0, 12);
  return orList;
}

async function askOR(model, messages) {
  const r = await fetch(ORURL + '/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + OK,
      'HTTP-Referer': 'https://nevixmail.is-pro.dev',
      'X-Title': 'Luma'
    },
    body: JSON.stringify({ model: model, messages: [{ role: 'system', content: LUMA }].concat(messages), temperature: 0.7, max_tokens: 2048 })
  });
  const d = await r.json().catch(() => ({}));
  const t = String((d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '').trim();
  return { ok: r.ok && !!t, t: t, e: (d.error && (d.error.message || d.error.code)) || ('HTTP ' + r.status) };
}

async function askChat(model, messages) {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }]
  }));
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model +
    ':generateContent?key=' + encodeURIComponent(GK), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: LUMA }] },
      contents: contents,
      generationConfig: { temperature: 0.7, maxOutputTokens: 2048 }
    })
  });
  const d = await r.json().catch(() => ({}));
  const t = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [])
    .map((p) => p.text || '').join('').trim();
  return { ok: r.ok && !!t, t: t, e: (d.error && d.error.message) || ('HTTP ' + r.status) };
}

async function ask(model, prompt) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model +
    ':generateContent?key=' + encodeURIComponent(GK), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYS }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 2048 }
    })
  });
  const d = await r.json().catch(() => ({}));
  const t = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [])
    .map((p) => p.text || '').join('').trim();
  return { ok: r.ok && !!t, t: t, e: (d.error && d.error.message) || ('HTTP ' + r.status) };
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST' });
    return res.end();
  }
  const u = new URL(req.url, 'http://x');

  if (u.pathname === '/health') {
    return j(res, 200, { ok: true, hasKey: !!GK, hasOpenRouter: !!OK, model: good || MODELS[0] });
  }

  if (u.pathname === '/models') {
    const out = [];
    if (GK) for (const m of (good ? [good].concat(MODELS) : MODELS)) out.push({ id: m, name: m.replace('gemini-', '') + ' · Google', src: 'gemini' });
    if (OK) for (const m of await orModels()) out.push({ id: m.id, name: m.name, src: 'openrouter' });
    return j(res, 200, { models: out });
  }

  if (u.pathname === '/chat' && req.method === 'POST') {
    if (!GK && !OK) return j(res, 400, { error: 'Нет ключей на сервере' });
    let d = {};
    try { d = JSON.parse(await body(req)); } catch (e) { return j(res, 400, { error: 'плохой запрос' }); }
    const msgs = Array.isArray(d.messages) ? d.messages.filter((m) => m && m.content).slice(-20) : [];
    if (!msgs.length) return j(res, 400, { error: 'пустой диалог' });
    const want = String(d.model || '');
    const src = String(d.src || (want.indexOf('/') > 0 ? 'openrouter' : 'gemini'));
    const errs = [];
    if (src === 'openrouter' && OK) {
      const list = want ? [want].concat((await orModels()).map((x) => x.id)) : (await orModels()).map((x) => x.id);
      for (const m of list.slice(0, 4)) {
        const r = await askOR(m, msgs).catch((e) => ({ ok: false, e: String(e.message || e) }));
        if (r.ok) return j(res, 200, { ok: true, text: r.t, model: m, src: 'openrouter' });
        errs.push(m + ': ' + r.e.slice(0, 60));
      }
    } else if (GK) {
      const list = (want && MODELS.indexOf(want) >= 0) ? [want].concat(MODELS) : (good ? [good].concat(MODELS) : MODELS);
      for (const m of list) {
        const r = await askChat(m, msgs).catch((e) => ({ ok: false, e: String(e.message || e) }));
        if (r.ok) { good = m; return j(res, 200, { ok: true, text: r.t, model: m, src: 'gemini' }); }
        errs.push(m + ': ' + r.e.slice(0, 60));
      }
    }
    return j(res, 502, { error: errs.slice(0, 2).join(' | ') || 'нет доступных каналов' });
  }

  if (u.pathname === '/ai' && req.method === 'POST') {
    if (!GK) return j(res, 400, { error: 'Нет ключа GEMINI_KEY на сервере' });
    let d = {};
    try { d = JSON.parse(await body(req)); } catch (e) { return j(res, 400, { error: 'плохой запрос' }); }
    const q = String(d.question || '').trim();
    if (!q) return j(res, 400, { error: 'пустой вопрос' });
    const prompt = (d.code ? 'Язык ' + d.lang + '\nКод:\n' + String(d.code).slice(0, 20000) + '\n\n' : '') + 'Вопрос: ' + q;
    const list = good ? [good].concat(MODELS) : MODELS;
    const errs = [];
    for (const m of list) {
      const r = await ask(m, prompt).catch((e) => ({ ok: false, e: String(e.message || e) }));
      if (r.ok) { good = m; return j(res, 200, { ok: true, text: r.t, model: m }); }
      errs.push(m + ': ' + r.e.slice(0, 70));
    }
    return j(res, 502, { error: errs.slice(0, 3).join(' | ') });
  }

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><meta charset="utf-8"><body style="background:#0a0a0c;color:#f4f4f7;font-family:system-ui;padding:24px">' +
    '<h2>Nevix AI — мостик</h2><p>Gemini: ' + (GK ? 'есть' : 'нет') + ' · OpenRouter: ' + (OK ? 'есть' : 'нет') + '</p>' +
    '<p style="color:#8f8fa0">POST /ai — вопрос по коду · POST /chat — диалог · GET /models</p></body>');
}).listen(PORT, '0.0.0.0', () => console.log('мостик на ' + PORT));
