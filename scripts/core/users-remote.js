/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/users-remote.js  (UsersDB, который работает через сервер; БЕЗ UI)

   В режиме remote (Net.mode() === 'remote') заменяет window.UsersDB тем же API, но настоящим: пароли проверяет сервер (PBKDF2, блокировка перебора по аккаунту / устройству / IP),
   QR и PIN выпускает и гасит сервер (одноразовые), права (RBAC), заявки на сброс пароля и временные пароли лежат в его базе. Сессия — непрозрачный Bearer-токен;
   Store.session по-прежнему «проверяет» токен через DB().verifySession, а здесь ответ берётся из копии, которую выдал сервер при входе (/me, /auth/login).
   Копия не подделывает доверие: любое действие всё равно проверяется сервером по токену при каждом запросе (снятое право или завершённая сессия действуют мгновенно).
   Методы, которые раньше были синхронными и меняли состояние (setPerm, resolve, qr.issue …), возвращают Promise; чтение (list, byId, pending …) — из кэша, который
   обновляют события сервера (abai:rbac, abai:pwdsync …). В режиме local этот файл ничего не делает. */
(function (g) {
'use strict';
const N = g.Net, B = g.UsersDB; if (!N || !B) return;
const emit = (name, detail) => { try { g.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* ok */ } };
const CFG = g.ABAI_CONFIG || {};
const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-z0-9а-я]/g, '');
const permList = perms => B.PERMS.filter(k => perms && perms[k] === true);
const dig = c => String(c || '').replace(/\D/g, '');

const sess = new Map();                                                            // токен → { payload, user, next } — копия сервера для Store.session
const cache = { users: [], dir: [], reqs: [], jury: null, juryUntil: 0, juryBusy: false, lockUntil: 0, qrUsed: {} };
const device = () => ({ id: N.dev, name: '' });                                    // название устройства сервер определяет сам (из User-Agent), пользователь может его переименовать

/* ---------- сессия ---------- */
function remember(token, user, s) {
  const payload = { typ: 'sess', sub: user.id, sid: s.sid, role: user.role, pm: permList(user.perms), via: s.via, iat: Math.floor(s.iat / 1000), exp: Math.floor(s.exp / 1000) };
  const old = sess.get(token); sess.set(token, { payload: old ? old.payload : payload, user: old ? old.user : user, next: old ? { payload, user } : null });
  if (!old) N.setToken(token);
}
function verifySession(tok) {                                                       // {ok, payload, user} | {ok:false, reason}
  const e = sess.get(tok); if (!e) return { ok: false, reason: 'UNKNOWN' };
  if (Date.now() / 1000 >= e.payload.exp) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, payload: e.payload, user: e.user };
}
/* «перевыпуск» после смены прав: токен тот же, меняется только копия данных (сервер уже применил права) */
function reissue(tok) { const e = sess.get(tok); if (!e) return null; if (e.next) { e.payload = e.next.payload; e.user = e.next.user; e.next = null; } return tok; }
async function pullMe() {                                                          // права / профиль сессии изменились на сервере: обновить копию и перевыпустить токен Store
  const tok = g.Store.session.bearer(); if (!tok) return;
  try { const me = await N.request('GET', '/me'); remember(tok, me.user, me.session); g.Store.session.refresh(); emit('abai:rbac', { remote: true }); } catch (e) { /* связь вернётся — опрос догонит */ }
}
const fail = (e, extra) => {
  if (e && e.status === 429) return Object.assign({ ok: false, reason: e.reason === 'LOCKED' ? 'LOCKED' : 'RATE', retryMs: (e.body && e.body.retryMs) || 0 }, extra);
  if (e && e.net) return Object.assign({ ok: false, reason: 'NETWORK' }, extra);
  return Object.assign({ ok: false, reason: e && e.reason ? e.reason : 'ERROR' }, extra);
};
const accept = (r, kind) => { remember(r.token, r.user, { sid: r.sid, via: r.via, iat: r.iat, exp: r.exp }); const out = { ok: true, user: r.user, token: r.token }; if (kind || r.kind) out.kind = kind || r.kind; if (r.tmpUsed) out.tmpUsed = r.tmpUsed; return out; };
function lockFrom(res) { if (res && res.reason === 'LOCKED' && res.retryMs) cache.lockUntil = Date.now() + res.retryMs; return res; }

/* ---------- вход ---------- */
async function authenticate(query, password) {
  if (!String(query || '').trim() || !String(password || '')) return { ok: false, reason: 'EMPTY' };
  const left = cache.lockUntil - Date.now(); if (left > 0) return { ok: false, reason: 'LOCKED', retryMs: left };
  try { return accept(await N.request('POST', '/auth/login', { login: String(query), password: String(password), device: device() }, { anon: true })); }
  catch (e) { const r = fail(e); if (r.reason === 'BAD_CREDENTIALS') r.reason = 'BAD_PASS'; return lockFrom(r); }                // сервер не различает «нет такого» и «неверный пароль»
}
const lockLeft = () => Math.max(0, cache.lockUntil - Date.now());

/* ---------- ссылка / токен ---------- */
const LINK_KEY = 'abai-qr', TOKEN = /^(qr1\.[A-Za-z0-9_-]{16,40}|jq1\.\d{10,14}\.[A-Za-z0-9_-]{4,16}\.[0-9a-f]{32})$/;
function parseLink(text) {
  text = String(text || '').trim(); if (!text) return null;
  const m = new RegExp('[#?&]' + LINK_KEY + '=([A-Za-z0-9_.-]{20,2048})').exec(text);
  if (m) return m[1];
  return TOKEN.test(text) ? text : null;
}
const isLegacy = text => /[?&](qr_auth|code)=/.test(String(text || ''));
function publicBase() {
  const o = CFG.PUBLIC_URL || (N.info() && N.info().publicUrl); if (o) return String(o).split('#')[0].split('?')[0];
  return /^https?:$/.test(g.location.protocol) ? g.location.origin + g.location.pathname : B.JURY_BASE_URL;
}
/* ссылка для телефона: страница сайта + токен; адрес сервера добавляется, когда сайт и сервер — на разных адресах (GitHub Pages ↔ стенд) */
function linkOf(token) {
  const base = publicBase(); let srv = '';
  try { if (new URL(base).origin !== new URL(N.base()).origin) srv = '&abai-srv=' + encodeURIComponent(N.base()); } catch (e) { srv = ''; }
  return base + '#' + LINK_KEY + '=' + token + srv;
}
const mapTok = e => {
  const r = fail(e);
  if (e && e.status === 400 && (e.reason === 'FORMAT' || e.reason === 'LEGACY')) return { ok: false, reason: e.reason };
  if (e && e.status === 403) return { ok: false, reason: e.reason === 'DISABLED' ? 'DISABLED' : 'FORBIDDEN' };
  return lockFrom(r);
};

/* код и QR жюри (витрина стенда, только DEMO): копия ответа /auth/jury/current, окно 30 с; обновляется сама, когда окно истекло */
async function pullJury() {
  if (cache.juryBusy || !N.info() || !N.info().demo) return; cache.juryBusy = true;
  try { const j = await N.request('GET', '/auth/jury/current', null, { anon: true, quiet: true }); cache.jury = j; cache.juryUntil = Date.now() + j.leftMs; }
  catch (e) { /* повтор при следующем обращении */ } finally { cache.juryBusy = false; }
}
const juryNow = () => { if (!cache.jury || Date.now() >= cache.juryUntil) pullJury(); return cache.jury; };
const jury = {
  get enabled() { return !!(N.info() && N.info().demo); },
  win: () => { const j = juryNow(); return j ? j.win + (Date.now() >= cache.juryUntil ? 1 : 0) : 0; },
  left: () => { const j = juryNow(); return j ? Math.max(0, cache.juryUntil - Date.now()) / j.stepMs : 0; },
  code: () => { const j = juryNow(); return j && Date.now() < cache.juryUntil ? j.code : ''; },
  verify: () => false,                                                             // сверку делает сервер (pin.redeem)
  token: () => { const j = juryNow(); return j && Date.now() < cache.juryUntil ? j.token : ''; },
  link: () => { const t = jury.token(); return t ? linkOf(t) : ''; },
  login: async () => { try { return accept(await N.request('POST', '/auth/jury/login', { device: device() }, { anon: true }), 'jury'); } catch (e) { return mapTok(e); } }
};

const qr = {
  /* «Подключить телефон»: токен выпускается по нажатию, только для аккаунта вошедшей сессии */
  issue: async () => { try { const r = await N.request('POST', '/auth/qr/issue'); return { ok: true, token: r.token, url: linkOf(r.token), exp: r.exp, ttl: r.ttl, pin: r.pin }; } catch (e) { return fail(e); } },
  redeem: async tokenOrLink => {
    if (isLegacy(tokenOrLink) && !parseLink(tokenOrLink)) return { ok: false, reason: 'LEGACY' };
    const tok = parseLink(tokenOrLink); if (!tok) return { ok: false, reason: 'FORMAT' };
    const left = cache.lockUntil - Date.now(); if (left > 0) return { ok: false, reason: 'LOCKED', retryMs: left };
    try { return accept(await N.request('POST', '/auth/qr/redeem', { token: tok, device: device() }, { anon: true })); } catch (e) { return mapTok(e); }
  },
  revoke: async (bearer, tokenOrLink) => { const t = parseLink(tokenOrLink); if (!t) return { ok: false, reason: 'FORMAT' }; try { const r = await N.request('POST', '/auth/qr/revoke', { token: t }); return { ok: !!r.ok }; } catch (e) { return fail(e); } },
  used: async tokenOrLink => { const t = parseLink(tokenOrLink); if (!t) return false; try { const r = await N.request('GET', '/auth/qr/used?token=' + encodeURIComponent(t), null, { quiet: true }); return !!r.used; } catch (e) { return false; } },
  parse: parseLink, isLegacy, KEY: LINK_KEY,
  inspect: tokenOrLink => { const t = parseLink(tokenOrLink); return t ? { typ: t.indexOf('jq1.') === 0 ? 'jury' : 'qr', sub: '', exp: 0 } : null; }
};
const pin = {
  win: jury.win, left: jury.left,
  code: () => '',                                                                  // PIN показывает ответ qr.issue (сервер знает его только владельцу сессии)
  redeem: async (code, uid) => {
    const left = cache.lockUntil - Date.now(); if (left > 0) return { ok: false, reason: 'LOCKED', retryMs: left };
    code = dig(code); if (code.length !== 6) return { ok: false, reason: 'BAD' };
    try { return accept(await N.request('POST', '/auth/pin/redeem', { code, uid: uid || '', device: device() }, { anon: true })); } catch (e) { const r = mapTok(e); if (r.reason === 'UNAUTHENTICATED' || r.reason === 'BAD_CREDENTIALS') r.reason = 'BAD'; return r; }
  }
};

/* ---------- сотрудники и права ---------- */
async function pullUsers() {
  try { const d = await N.request('GET', '/directory'); cache.dir = d.users || []; } catch (e) { /* ok */ }
  if (g.Store.session.isAdmin()) { try { const u = await N.request('GET', '/users'); cache.users = u.users || []; } catch (e) { /* ok */ } } else cache.users = [];
}
async function pullRequests() {
  if (!g.Store.session.isAdmin()) { cache.reqs = []; return; }
  try { const r = await N.request('GET', '/pwd/requests'); cache.reqs = r.requests || []; } catch (e) { /* ok */ }
}
const merged = () => { const byId = {}; cache.dir.forEach(u => { byId[u.id] = Object.assign({ login: '', perms: null }, u); }); cache.users.forEach(u => { byId[u.id] = u; }); return Object.keys(byId).sort().map(k => byId[k]); };
const meUser = () => { const u = g.Store.session.user; return u ? Object.assign({}, u, { perms: Object.assign({}, u.perms) }) : null; };
const byId = id => { id = String(id); const u = merged().find(x => x.id === id); return u || (meUser() && meUser().id === id ? meUser() : null); };
function find(q) { const n = norm(q); if (!n) return null; return merged().find(u => norm(u.login) === n || norm(u.code) === n || norm(u.fio) === n || (n.length >= 5 && /[а-я]/.test(n) && norm(u.fio).indexOf(n) === 0)) || null; }
const permsOf = id => { const u = byId(id); return u && u.perms ? Object.assign({}, u.perms) : null; };
async function setPerm(userId, perm, value) {
  try {
    const r = await N.request('PUT', '/rbac/' + encodeURIComponent(userId) + '/' + encodeURIComponent(perm), { value: !!value });
    const u = cache.users.find(x => x.id === String(userId)); if (u && u.perms) u.perms[perm] = !!value;
    emit('abai:rbac', { userId: r.userId, perm: r.perm, value: r.value, old: r.old }); return r;
  } catch (e) { const r = fail(e); if (e.status === 403) r.reason = 'FORBIDDEN'; else if (e.status === 422) r.reason = 'BAD_ARGS'; return r; }
}

/* ---------- заявки на сброс пароля ---------- */
async function requestReset(query) {
  try { const r = await N.request('POST', '/auth/pwd/request', { query: String(query || '') }, { anon: true }); return { ok: true, request: r.request, to: r.to, subject: r.subject, body: r.body, mailto: r.mailto, nextAt: r.nextAt }; }
  catch (e) {
    const b = e.body || {};
    if (e.status === 404) return { ok: false, reason: 'NO_USER', text: 'Сотрудник не найден. Проверьте логин, табельный код или ФИО.' };
    if (e.status === 429 && e.reason === 'LIMIT') return { ok: false, reason: 'LIMIT', userId: b.userId, fio: b.fio, remainingMs: b.remainingMs, nextAt: b.nextAt, text: 'Запрос на смену пароля для этого аккаунта уже отправлялся. Повторный запрос возможен через ' + B.formatClock(b.remainingMs) + '.' };
    return fail(e);
  }
}
async function requestStatus(query) {
  try { const r = await N.request('GET', '/auth/pwd/status?q=' + encodeURIComponent(String(query || '')), null, { anon: true, quiet: true }); return r; }
  catch (e) { return e.status === 404 ? { ok: false, reason: 'NO_USER' } : fail(e); }
}
const allRequests = () => cache.reqs.slice();
const pending = () => cache.reqs.filter(r => r.status === 'PENDING');
async function resolve(id, approve) {
  try {
    const r = await N.request('POST', '/pwd/' + encodeURIComponent(id) + '/resolve', { approve: !!approve });
    const i = cache.reqs.findIndex(x => x.id === id); if (i >= 0) cache.reqs[i] = r.request;
    emit('abai:pwdresolved', { request: r.request, tempPassword: r.tempPassword || null }); return r;
  } catch (e) { const r = fail(e); if (e.status === 404) r.reason = 'NOT_FOUND'; else if (e.status === 403) r.reason = 'FORBIDDEN'; return r; }
}
async function tempFor(reqId) { try { const r = await N.request('GET', '/pwd/' + encodeURIComponent(reqId) + '/temp'); return r.password || ''; } catch (e) { return ''; } }

/* ---------- устройства и сессии (окно «Профиль → Устройства»): ошибки приходят как Error{status, reason, net} ---------- */
const sessions = {
  list: async all => (await N.request('GET', '/sessions' + (all ? '?all=1' : ''), null, { quiet: true })).sessions || [],
  kick: sid => N.request('DELETE', '/sessions/' + encodeURIComponent(sid)),
  kickOthers: () => N.request('POST', '/sessions/revoke-others', {}),
  rename: (sid, name, whole) => N.request('PATCH', '/sessions/' + encodeURIComponent(sid), { name: String(name || ''), device: whole === true })
};

/* ---------- события сервера ---------- */
function wire() {
  N.topic('session', d => {
    if (d.op === 'perms') pullMe();                                                // права этого сотрудника изменил администратор
    else if (d.op === 'revoked') { try { g.Store.session.end('revoked'); } catch (e) { /* ok */ } }
  });
  N.topic('rbac', d => { const u = cache.users.find(x => x.id === d.userId); if (u && u.perms) u.perms[d.perm] = !!d.value; emit('abai:rbac', { remote: true, userId: d.userId, perm: d.perm, value: !!d.value }); });
  N.topic('sessions', () => emit('abai:sessions', {}));
  N.topic('pwd', d => {
    const r = d.request; if (!r) return;
    const i = cache.reqs.findIndex(x => x.id === r.id); if (i >= 0) cache.reqs[i] = r; else cache.reqs.unshift(r);
    if (d.op === 'new') emit('abai:pwdrequest', r); else if (d.op === 'resolved') emit('abai:pwdresolved', { request: r }); else if (d.op === 'used') emit('abai:pwdused', { request: r });
    emit('abai:pwdsync', { remote: true });
  });
  N.onOpen(() => { pullUsers().then(() => emit('abai:rbac', { remote: true })); pullRequests().then(() => emit('abai:pwdsync', { remote: true })); });
  N.onClose(() => { sess.clear(); cache.users = []; cache.dir = []; cache.reqs = []; cache.qrUsed = {}; });
}

N.onRemote(info => {
  g.UsersDB = Object.freeze(Object.assign({}, B, {
    DEMO: !!(B.DEMO && info && info.demo),                                         // демо-данные и испытания есть, только если их разрешили и клиент (DEMO_MODE), и сервер (config.json: demo)
    jury: Object.freeze(jury), qr: Object.freeze(qr), pin: Object.freeze(pin), sessions: Object.freeze(sessions), devices: () => (cache.jury && cache.jury.devices) | 0, countDevice: () => 0, publicBase,
    list: () => merged(), find, juryUser: () => cache.dir.find(u => u.role === 'jury') || null, authenticate, byId, verifySession, reissue,
    snapshot: () => ({ requests: [], last: {} }), restore: () => true, resetDemo: () => {},
    permsOf, setPerm, lockLeft, integrity: () => [], requestReset, requestStatus, pending, allRequests, resolve, tempFor,
    resetLimit: () => ({ ok: false, reason: 'UNSUPPORTED' })
  }));
  wire(); pullJury();
});
/* F5: токен вкладки подтверждён сервером — Store.session.restore() получит его из этой копии */
N.onMe((token, me) => { remember(token, me.user, me.session); });
})(window);
