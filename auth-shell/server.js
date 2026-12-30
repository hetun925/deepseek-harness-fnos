'use strict';
// ds-auth: login shell in front of deepseek-harness.
// First registered account becomes admin; registration then closes.
// Node stdlib only. Users/sessions persisted under DATA_DIR.
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.AUTH_PORT || '3080', 10);
const UPSTREAM_HOST = process.env.UPSTREAM_HOST || 'deepseek-harness';
const UPSTREAM_PORT = parseInt(process.env.UPSTREAM_PORT || '3080', 10);
const DATA_DIR = process.env.AUTH_DATA_DIR || '/auth-data';
const UPSTREAM_TOKEN_FILE = process.env.UPSTREAM_TOKEN_FILE || path.join(DATA_DIR, 'upstream-token');
const SESSION_DAYS = 30;

fs.mkdirSync(DATA_DIR, { recursive: true });
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
let users = loadJson(USERS_FILE, []);        // [{username, role, salt, hash, createdAt}]
let sessions = loadJson(SESSIONS_FILE, {});  // sha256(token) -> {username, expiresAt}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).ds_session;
  if (!token) return null;
  const s = sessions[sha256(token)];
  if (!s || s.expiresAt < Date.now()) return null;
  return users.find(u => u.username === s.username) || null;
}
function isHttps(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}
function setSessionCookie(req, res, token) {
  const attrs = [`ds_session=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86400}`];
  if (isHttps(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}
function startSession(req, res, username) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions[sha256(token)] = { username, expiresAt: Date.now() + SESSION_DAYS * 86400e3 };
  saveJson(SESSIONS_FILE, sessions);
  setSessionCookie(req, res, token);
}

// simple per-IP rate limit for auth attempts
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter(t => now - t < 10 * 60e3);
  attempts.set(ip, list);
  return list.length >= 20;
}
function recordAttempt(ip) {
  const list = attempts.get(ip) || [];
  list.push(Date.now());
  attempts.set(ip, list);
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 65536) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function authPage(mode) {
  const isRegister = mode === 'register';
  const title = isRegister ? '注册管理员账号' : '登录';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · DeepSeek Harness</title>
<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;
font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:#171717;color:#eee}
.card{width:min(360px,90vw);background:#232324;border:.5px solid #ffffff29;border-radius:12px;padding:28px}
h1{font-size:18px;margin:0 0 6px}.sub{font-size:13px;color:#aaa;margin:0 0 20px}
label{display:block;font-size:13px;margin:14px 0 6px;color:#ccc}
input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #444;
background:#171717;color:#eee;font-size:15px}
button{width:100%;margin-top:22px;padding:11px;border:0;border-radius:8px;background:#4d6bfe;
color:#fff;font-size:15px;cursor:pointer}button:disabled{opacity:.5}
.err{color:#ff7b72;font-size:13px;min-height:18px;margin-top:12px}</style></head>
<body><div class="card"><h1>${title}</h1>
<p class="sub">${isRegister ? '第一个注册的账号将成为管理员，注册后将关闭公开注册。' : 'DeepSeek Harness'}</p>
<form id="f"><label>用户名</label><input id="u" autocomplete="username" required>
<label>密码</label><input id="p" type="password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required>
<button id="b">${isRegister ? '注册并进入' : '登录'}</button><div class="err" id="e"></div></form></div>
<script>
document.getElementById('f').addEventListener('submit', async ev => {
  ev.preventDefault();
  const b = document.getElementById('b'), e = document.getElementById('e');
  b.disabled = true; e.textContent = '';
  try {
    const r = await fetch('/__auth/${isRegister ? 'register' : 'login'}', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: document.getElementById('u').value.trim(),
        password: document.getElementById('p').value})});
    const d = await r.json().catch(() => ({}));
    if (r.ok) { location.href = '/'; return; }
    e.textContent = d.error || '失败，请重试';
  } catch { e.textContent = '网络错误，请重试'; }
  b.disabled = false;
});
</script></body></html>`;
}

async function handleAuth(req, res, url) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (url.pathname === '/__auth/status' && req.method === 'GET') {
    const u = currentUser(req);
    return sendJson(res, 200, { registered: users.length > 0,
      user: u ? { username: u.username, role: u.role } : null });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
  if (rateLimited(ip)) return sendJson(res, 429, { error: '尝试次数过多，请稍后再试' });

  let body;
  try { body = JSON.parse(await readBody(req) || '{}'); }
  catch { return sendJson(res, 400, { error: '请求格式错误' }); }
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (url.pathname === '/__auth/register') {
    if (users.length > 0) return sendJson(res, 403, { error: '注册已关闭' });
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username))
      return sendJson(res, 400, { error: '用户名需 3-32 位字母、数字或 _.-' });
    if (password.length < 8) return sendJson(res, 400, { error: '密码至少 8 位' });
    const salt = crypto.randomBytes(16).toString('hex');
    users = [{ username, role: 'admin', salt,
      hash: hashPassword(password, salt), createdAt: new Date().toISOString() }];
    saveJson(USERS_FILE, users);
    startSession(req, res, username);
    return sendJson(res, 200, { ok: true, username, role: 'admin' });
  }
  if (url.pathname === '/__auth/login') {
    recordAttempt(ip);
    const u = users.find(x => x.username === username);
    const ok = u && crypto.timingSafeEqual(
      Buffer.from(hashPassword(password, u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!ok) return sendJson(res, 401, { error: '用户名或密码错误' });
    startSession(req, res, username);
    return sendJson(res, 200, { ok: true, username, role: u.role });
  }
  if (url.pathname === '/__auth/logout') {
    const token = parseCookies(req).ds_session;
    if (token) { delete sessions[sha256(token)]; saveJson(SESSIONS_FILE, sessions); }
    res.setHeader('Set-Cookie', 'ds_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { error: 'not found' });
}

// The upstream app has its own launch-token layer ("Connect to this Host").
// The app entrypoint wrapper captures the per-process launch token into
// UPSTREAM_TOKEN_FILE (shared volume, mode 600, never sent to the browser).
// After ds-auth login we exchange it server-side for the app session cookie,
// so the user lands straight in the app. Any failure falls back to plain
// proxying (the upstream connect page), never to unauthenticated access:
// this only runs for requests that already passed ds-auth.
function upstreamToken() {
  try {
    const t = fs.readFileSync(UPSTREAM_TOKEN_FILE, 'utf8').trim();
    return /^[A-Za-z0-9_-]{16,}$/.test(t) ? t : null;
  } catch { return null; }
}
function upstreamGet(req, pathWithQuery) {
  return new Promise(resolve => {
    const headers = { ...req.headers };
    delete headers['content-length'];
    const up = http.request({ host: UPSTREAM_HOST, port: UPSTREAM_PORT,
      method: 'GET', path: pathWithQuery, headers }, upRes => {
      upRes.resume();
      upRes.on('end', () => resolve(upRes));
    });
    up.on('error', () => resolve(null));
    up.setTimeout(10000, () => { up.destroy(); resolve(null); });
    up.end();
  });
}
async function tryUpstreamExchange(req, res) {
  const token = upstreamToken();
  if (!token) return false;
  // Probe first: only exchange when the app cookie is missing/invalid.
  const probe = await upstreamGet(req, '/');
  if (!probe || probe.statusCode !== 401) return false;
  const exchanged = await upstreamGet(req, '/?token=' + encodeURIComponent(token));
  const cookies = exchanged && exchanged.headers['set-cookie'];
  if (!exchanged || exchanged.statusCode !== 303 || !cookies || !cookies.length) return false;
  const secure = isHttps(req);
  const out = cookies.map(c => (secure && !/;\s*Secure/i.test(c)) ? c + '; Secure' : c);
  res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store', 'Set-Cookie': out });
  res.end();
  return true;
}

function proxyHttp(req, res) {
  const headers = { ...req.headers };
  headers['x-forwarded-for'] = (req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'] + ', ' : '')
    + req.socket.remoteAddress;
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = 'http';
  const up = http.request({ host: UPSTREAM_HOST, port: UPSTREAM_PORT,
    method: req.method, path: req.url, headers }, upRes => {
    res.writeHead(upRes.statusCode, upRes.headers);
    upRes.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) sendJson(res, 502, { error: 'upstream unavailable' });
    else res.destroy();
  });
  req.pipe(up);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/__auth/')) return await handleAuth(req, res, url);
    const user = currentUser(req);
    if (!user) {
      if (url.pathname === '/login' || url.pathname === '/register') {
        const mode = users.length === 0 ? 'register' : 'login';
        const html = authPage(mode);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store' });
        return res.end(html);
      }
      const accept = req.headers.accept || '';
      if (req.method === 'GET' && accept.includes('text/html')) {
        res.writeHead(302, { Location: users.length === 0 ? '/register' : '/login' });
        return res.end();
      }
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    if (url.pathname === '/login' || url.pathname === '/register') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      if (await tryUpstreamExchange(req, res)) return;
    }
    return proxyHttp(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
  }
});

server.on('upgrade', (req, socket, head) => {
  if (!currentUser(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return socket.destroy();
  }
  const up = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    socket.pipe(up); up.pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

server.listen(PORT, '0.0.0.0', () =>
  console.log(`ds-auth listening on ${PORT}, upstream ${UPSTREAM_HOST}:${UPSTREAM_PORT}, registered=${users.length > 0}`));
