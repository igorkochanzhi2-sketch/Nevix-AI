// NEVIX CODE — мостик к Gemini. Один канал, просто.
const http = require('http');
const PORT = process.env.PORT || 3001;
const GK = process.env.GEMINI_KEY || '';
const OK = process.env.OPENROUTER_KEY || '';
const ORURL = 'https://openrouter.ai/api/v1';
const GCID = process.env.GOOGLE_ID || '';
const GSEC = process.env.GOOGLE_SECRET || '';
const GBASE = process.env.PUBLIC_URL || 'https://nevix-ai.onrender.com';
const GREDIR = GBASE + '/auth/google/callback';
const SESS = {};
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
      if (/lyria|whisper|embed|tts|image|vision-only|dall|flux|stable-diffusion|rerank/i.test(m.id)) continue;
      out.push({ id: m.id, name: (m.name || m.id).replace(/:free$/, ' · free') });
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
  orList = [{ id: 'openrouter/free', name: 'Авто · бесплатные' }].concat(out.filter((o) => o.id !== 'openrouter/free')).slice(0, 12);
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
    body: JSON.stringify({ model: model, messages: [{ role: 'system', content: LUMA }].concat(messages.map((m) => {
      if (!Array.isArray(m.images) || !m.images.length) return { role: m.role, content: m.content };
      const parts = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      for (const im of m.images.slice(0, 3)) parts.push({ type: 'image_url', image_url: { url: im } });
      return { role: m.role, content: parts };
    })), temperature: 0.7, max_tokens: 2048 })
  });
  const d = await r.json().catch(() => ({}));
  const t = String((d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '').trim();
  return { ok: r.ok && !!t, t: t, e: (d.error && (d.error.message || d.error.code)) || ('HTTP ' + r.status) };
}

function imgPart(dataUrl) {
  const m = /^data:(image\/[\w+.-]+);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  return { inline_data: { mime_type: m[1], data: m[2] } };
}

async function askChat(model, messages) {
  const contents = messages.map((m) => {
    const parts = [];
    const t = String(m.content || '');
    if (t) parts.push({ text: t });
    if (Array.isArray(m.images)) for (const im of m.images.slice(0, 3)) {
      const p = imgPart(im);
      if (p) parts.push(p);
    }
    if (!parts.length) parts.push({ text: ' ' });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts: parts };
  });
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
        }http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST' });
    return res.end();
  }
  const u = new URL(req.url, 'http://x');

  if (u.pathname === '/auth/google') {
    if (!GCID) return j(res, 500, { error: 'нет GOOGLE_ID на сервере' });
    const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
    SESS[st] = { t: Date.now() };
    const a = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    a.searchParams.set('client_id', GCID);
    a.searchParams.set('redirect_uri', GREDIR);
    a.searchParams.set('response_type', 'code');
    a.searchParams.set('scope', 'openid email profile');
    a.searchParams.set('state', st);
    a.searchParams.set('prompt', 'select_account');
    res.writeHead(302, { location: a.toString() });
    return res.end();
  }

  if (u.pathname === '/auth/google/callback') {
    const code = u.searchParams.get('code');
    const st = u.searchParams.get('state');
    const err = u.searchParams.get('error');
    if (err || !code || !st || !SESS[st]) {
      res.writeHead(302, { location: GBASE + '/luma?login=error' });
      return res.end();
    }
    try {
      const tk = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: GCID, client_secret: GSEC,
          redirect_uri: GREDIR, grant_type: 'authorization_code'
        })
      }).then(r => r.json());
      if (!tk.access_token) throw new Error(tk.error_description || tk.error || 'нет токена');
      const me = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { authorization: 'Bearer ' + tk.access_token }
      }).then(r => r.json());
      const sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      SESS[sid] = { t: Date.now(), name: me.name || me.email, email: me.email, pic: me.picture };
      delete SESS[st];
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><meta charset="utf-8"><body style="background:#0a0a0c;color:#f4f4f7;font-family:system-ui;text-align:center;padding:60px 20px">'
        + '<h2 style="color:#ff5566">Вход выполнен</h2><p>Можно закрыть эту страницу.</p>'
        + '<script>try{localStorage.setItem("luma.user",' + JSON.stringify(JSON.stringify(me.name || me.email)) + ');'
        + 'localStorage.setItem("luma.email",' + JSON.stringify(JSON.stringify(me.email)) + ');'
        + 'localStorage.setItem("luma.sid","' + sid + '");'
        + 'location.replace("' + GBASE + '/luma?login=ok");}catch(e){document.body.innerHTML+="<p>"+e.message+"</p>"}</script></body>');
    } catch (e) {
      res.writeHead(302, { location: GBASE + '/luma?login=fail' });
      return res.end();
    }
  }

  if (u.pathname === '/auth/me') {
    const sid = u.searchParams.get('sid') || '';
    const d = SESS[sid];
    if (!d) return j(res, 401, { ok: false });
    return j(res, 200, { ok: true, name: d.name, email: d.email, pic: d.pic });
  }

  if (u.pathname === '/luma' || u.pathname === '/luma.html') {
    const fs = require('fs');
    const path = require('path');
    const f = path.join(__dirname, 'luma.html');
    if (!fs.existsSync(f)) return j(res, 404, { error: 'нет файла luma.html рядом с сервером' });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(f));
  }

  if (u.pathname === '/read') {
    const target = u.searchParams.get('url') || '';
    if (!/^https?:\/\//i.test(target)) return j(res, 400, { ok: false, error: 'нужна ссылка http(s)' });
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(target, {
        signal: ctl.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
          'accept': 'text/html,application/xhtml+xml',
          'accept-language': 'ru,en;q=0.8'
        }
      });
      clearTimeout(t);
      if (!r.ok) return j(res, 502, { ok: false, error: 'сайт ответил ' + r.status });
      const html = (await r.text()).slice(0, 900000);
      let body = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ');
      const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleM ? titleM[1].replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      body = body
        .replace(/<(p|div|br|li|h[1-6]|tr)[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
        .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n+/g, '\n')
        .trim();
      if (body.length < 200) return j(res, 502, { ok: false, error: 'на странице мало текста' });
      return j(res, 200, { ok: true, title: title, text: body.slice(0, 20000) });
    } catch (e) {
      return j(res, 502, { ok: false, error: 'не открылось: ' + String(e.message || e).slice(0, 60) });
    }
  }

  if (u.pathname === '/health') {
    return j(res, 200, { ok: true, hasKey: !!GK, hasOpenRouter: !!OK, google: !!(GCID && GSEC), model: good || MODELS[0] });
      }  if (u.pathname === '/models') {
    const out = [];
    if (GK) {
      const seen = [];
      for (const m of (good ? [good].concat(MODELS) : MODELS)) {
        if (seen.indexOf(m) >= 0) continue;
        seen.push(m);
        out.push({ id: m, name: m.replace('gemini-', '') + ' · Google', src: 'gemini' });
      }
    }
    if (OK) for (const m of await orModels()) out.push({ id: m.id, name: m.name, src: 'openrouter' });
    return j(res, 200, { models: out });
  }

  if (u.pathname === '/chat' && req.method === 'POST') {
    if (!GK) return j(res, 400, { error: 'Нет ключа GEMINI_KEY на сервере' });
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
    '<h2>NEVIX CODE мостик</h2><p>Ключ Gemini: ' + (GK ? 'есть' : 'нет') + '</p>' +
    '<p style="color:#8f8fa0">POST /ai — вопрос по коду · POST /chat — диалог с памятью · GET /models · GET /read — текст со страницы</p></body>');
}).listen(PORT, '0.0.0.0', () => console.log('мостик на ' + PORT));
