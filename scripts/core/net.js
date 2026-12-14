/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/net.js  (транспорт между приложением и сервером синхронизации, БЕЗ UI)

   ЭТАП 6 — НАСТОЯЩАЯ СИНХРОНИЗАЦИЯ. Приложение на ПК, сайт жюри на GitHub Pages и будущее приложение работают с одним сервером
   (server/abai_server.py): настройки аккаунта, уставки и калибровки, датчики, плагины, «полярная ночь», аварии стенда, сессии и журнал
   аудита лежат ТАМ, а не в cookie / localStorage браузера. Здесь — только связь: выбор режима, запросы с Bearer-токеном, длинный опрос
   событий, очередь неотправленных изменений, жизненный цикл сессии. Что именно и как синхронизируется — в net-docs.js (документы, журнал)
   и net-plant.js (подстанция); вход, права и заявки — users-remote.js.

   РЕЖИМЫ (Net.mode()):
     'remote' — сервер найден (GET /api/v1/health): он единственный источник правды. Данные аккаунта и подстанции в localStorage НЕ пишутся:
                кэш для первой отрисовки лежит в sessionStorage вкладки и стирается при выходе; сессия — непрозрачный Bearer-токен во вкладке (sessionStorage).
                В localStorage остаётся только случайный номер устройства abai.device (по нему сессии группируются в «Устройства»).
     'local'  — сервера нет (файл index.html, статический хостинг без сервера, тесты): прежний режим «мок-сервера» в браузере.
     'down'   — боевой режим (OFFLINE_FALLBACK=false), а сервер недоступен: вход закрыт, связь проверяется каждые 3 с.
   Адрес сервера: #abai-srv=<адрес> в ссылке-QR (принимается ТОЛЬКО вместе с токеном #abai-qr) → sessionStorage вкладки; иначе
   ABAI_CONFIG.API_BASE: '' = адрес, откуда загружена страница, 'none' = без сервера, 'https://host' = явный адрес.
   ЧУЖОЙ АДРЕС ИЗ ССЫЛКИ — главная точка подмены данных (честная страница + сервер злоумышленника = ложные показания на телефоне жюри), поэтому:
     • задан ABAI_CONFIG.SERVER_ALLOW → принимается только адрес из списка (или '*');
     • список пуст → молча только тот же адрес, что у страницы, явный API_BASE и петля (localhost / 127.x / [::1]); любой другой адрес —
       лишь после подтверждения человеком (окно с именем хоста), иначе он отбрасывается, а на экране входа появляется пояснение.
   Подтверждённый адрес запоминается на время вкладки (sessionStorage abai.s.srvok) и повторно не спрашивается.
   События (window): abai:net {state:'ready'|'online'|'offline'|'down', mode}, abai:net-reject {what, reason, status}, abai:sessions {}.
   Публичное API: window.Net. */
(function (g) {
'use strict';
const CFG = g.ABAI_CONFIG || {}, P = '/api/v1';
const SK = { tok: 'abai.s.tok', sub: 'abai.s.sub', srv: 'abai.s.srv', ok: 'abai.s.srvok' }, DEV_KEY = 'abai.device';
const emit = (name, detail) => { try { g.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* ok */ } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const store = kind => { try { const s = g[kind]; s.setItem('abai.probe', '1'); s.removeItem('abai.probe'); return s; } catch (e) { return null; } };
const SSN = store('sessionStorage'), LSN = store('localStorage');
const sget = k => { try { return SSN ? SSN.getItem(k) : null; } catch (e) { return null; } };
const sput = (k, v) => { try { if (SSN) SSN.setItem(k, v); } catch (e) { /* ok */ } };

/* идентификаторы: вкладка (меняется при каждой загрузке) и устройство (живёт в браузере — по нему сессии группируются в «Устройства») */
const rnd = n => { try { return g.CryptoLite.randomId(n); } catch (e) { return Math.random().toString(36).slice(2, 2 + n); } };
const CID = 't' + rnd(9).replace(/[^A-Za-z0-9]/g, 'x');
const DEV = (() => { let d = null; try { d = LSN && LSN.getItem(DEV_KEY); } catch (e) { d = null; } if (!/^[A-Za-z0-9_-]{6,40}$/.test(d || '')) { d = 'd' + rnd(12).replace(/[^A-Za-z0-9]/g, 'x'); try { if (LSN) LSN.setItem(DEV_KEY, d); } catch (e) { /* ok */ } } return d; })();

/* ---------- выбор адреса сервера ---------- */
function cleanUrl(u) {
  try { const x = new URL(String(u)); if (!/^https?:$/.test(x.protocol) || x.username || x.password) return ''; return (x.origin + x.pathname).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, ''); } catch (e) { return ''; }
}
const LOOP = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;                                                    // петля: приложение и страница на одном ПК
const originOf = u => { try { const o = new URL(String(u)).origin; return o === 'null' ? '' : o; } catch (e) { return ''; } };
/* 'ok' — доверяем молча · 'ask' — спросить человека · 'no' — отказ. Список SERVER_ALLOW, если он задан, решает единолично. */
function verdict(u) {
  const o = originOf(u); if (!o) return 'no';
  const list = Array.isArray(CFG.SERVER_ALLOW) ? CFG.SERVER_ALLOW : [];
  if (list.length) return list.some(a => a === o || a === '*') ? 'ok' : 'no';
  let h = ''; try { h = new URL(o).hostname; } catch (e) { h = ''; }
  return LOOP.test(h) || o === originOf(g.location.href) || o === originOf(CFG.API_BASE) ? 'ok' : 'ask';
}
function confirmHost(u) {                                                                                     // нет окна подтверждения (встроенный просмотрщик, тест) = отказ
  let host = ''; try { host = new URL(u).host; } catch (e) { return false; }
  try { return typeof g.confirm === 'function' && g.confirm(g.I18N ? g.I18N.t('net.srv.confirm', { host }) : 'Connect to ' + host + '?') === true; } catch (e) { return false; }
}
function pickBase() {
  if (CFG.API_BASE === 'none') return '';
  let u = '';
  try {
    const h = g.location.hash || '', m = /[#&]abai-srv=([^&]+)/.exec(h);
    if (m && h.indexOf('abai-qr=') >= 0) {                                                                      // адрес из ссылки — только вместе с токеном входа
      u = cleanUrl(decodeURIComponent(m[1]));
      const v = u ? verdict(u) : 'no', known = v === 'ask' && sget(SK.ok) === u;
      if (v === 'ok' || known || (v === 'ask' && confirmHost(u))) { sput(SK.srv, u); if (v === 'ask') sput(SK.ok, u); }
      else { u = ''; S.lastReject = 'srv'; emit('abai:net-reject', { what: 'srv', reason: 'NOT_ALLOWED', status: 0 }); }
    }
  } catch (e) { u = ''; }
  if (!u) { u = sget(SK.srv) || ''; const v = u ? verdict(u) : 'no'; if (v === 'no' || (v === 'ask' && sget(SK.ok) !== u)) u = ''; }
  if (!u) {
    const a = String(CFG.API_BASE || '');
    if (/^https?:\/\//i.test(a)) u = cleanUrl(a);
    else if (/^https?:$/.test(g.location.protocol)) u = cleanUrl(g.location.origin + a);
  }
  return u;
}

/* ---------- состояние ---------- */
const S = { mode: 'local', base: '', info: null, tok: '', online: false, cursor: -1, gen: 0, opened: false, polling: false, fails: 0, abort: null };
const hooks = { remote: [], me: [], topics: {}, open: [], close: [] };
const T = { remote: true };                                                                                 // транспорт для Store.sync.attach: net-docs.js и net-plant.js дописывают в него методы

async function probe(base) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), +CFG.NET_PROBE_MS > 0 ? +CFG.NET_PROBE_MS : 2500);
  try {
    const r = await g.fetch(base + P + '/health', { cache: 'no-store', signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json(); return j && j.ok === true && j.name === 'ARCTIC BUSBAR AI' ? j : null;
  } catch (e) { return null; } finally { clearTimeout(t); }
}

/* ---------- запросы ---------- */
function setOnline(v) { if (S.online === v) return; S.online = v; emit('abai:net', { state: v ? 'online' : 'offline', mode: S.mode }); if (v) drain(); }
const bearer = () => S.tok;
function onUnauthorized(err) {
  const why = err.reason === 'EXPIRED' ? 'expired' : 'revoked';                                              // отозвана («кик», выход в другой вкладке) / истекла
  try { if (g.Store && g.Store.session.active()) g.Store.session.end(why); } catch (e) { /* ok */ }
}
/* → Promise<тело ответа>; ошибка: Error{status, reason, body}; сеть / тайм-аут: Error{net:true, status:0} */
async function request(method, path, body, o) {
  o = o || {};
  if (S.mode !== 'remote') throw Object.assign(new Error('LOCAL'), { status: 0, reason: 'LOCAL', net: true });
  const h = { 'X-ABAI-Client': CID }; if (body != null) h['Content-Type'] = 'application/json';
  if (!o.anon && S.tok) h.Authorization = 'Bearer ' + S.tok; else if (o.token) h.Authorization = 'Bearer ' + o.token;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), o.timeout || 12000);
  if (o.signal) { if (o.signal.aborted) ctl.abort(); else o.signal.addEventListener('abort', () => ctl.abort()); }
  let r;
  try { r = await g.fetch(S.base + P + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body), signal: ctl.signal, cache: 'no-store', keepalive: !!o.keepalive }); }
  catch (e) { if (!o.quiet) setOnline(false); throw Object.assign(new Error(e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK'), { status: 0, reason: 'NETWORK', net: true, aborted: !!(o.signal && o.signal.aborted) }); }
  finally { clearTimeout(t); }
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (r.ok) { if (!o.quiet) setOnline(true); return j || { ok: true }; }
  const reason = (j && j.reason) || 'HTTP_' + r.status;
  const err = Object.assign(new Error(reason), { status: r.status, reason, body: j });
  if (r.status === 401 && !o.anon && !o.token) onUnauthorized(err);
  throw err;
}

/* ---------- очередь неотправленных изменений: повтор с задержкой, последнее значение по ключу побеждает ---------- */
const jobs = new Map(); let draining = false, backoff = 0;
/* run() вызывается в момент отправки и сама берёт актуальное значение (поэтому подряд идущие правки одного ключа сливаются).
   Сетевая ошибка → run бросает Error{net:true}: задача остаётся в очереди; любой другой исход run обрабатывает сама. */
function enqueue(key, run) { jobs.set(key, run); drain(); }
async function drain() {
  if (draining || S.mode !== 'remote') return; draining = true;
  try {
    while (jobs.size && S.opened) {
      const k = jobs.keys().next().value, run = jobs.get(k); jobs.delete(k);
      try { await run(); backoff = 0; }
      catch (e) {
        if (e && e.net) { if (!jobs.has(k)) jobs.set(k, run); backoff = Math.min(15000, backoff ? backoff * 2 : 1000); await sleep(backoff); }
        else { backoff = 0; setTimeout(() => { throw e; }); }
      }
    }
  } finally { draining = false; }
}

/* ---------- события: длинный опрос с курсором ---------- */
function topic(name, fn) { (hooks.topics[name] = hooks.topics[name] || []).push(fn); }
function dispatch(ev) {
  (hooks.topics[ev.topic] || []).forEach(fn => { try { fn(ev.data, ev); } catch (e) { setTimeout(() => { throw e; }); } });
}
async function resync() {
  const s = await request('GET', '/state', null, { timeout: 20000 });
  S.cursor = s.seq; (hooks.topics.state || []).forEach(fn => { try { fn(s); } catch (e) { setTimeout(() => { throw e; }); } });
  return s;
}
async function poll(gen) {
  if (S.polling) return; S.polling = true;
  try {
    while (S.opened && S.gen === gen) {
      const ctl = S.abort = new AbortController();
      try {
        const r = await request('GET', '/events?since=' + S.cursor + '&wait=20', null, { timeout: 32000, signal: ctl.signal, quiet: true });
        if (S.gen !== gen) break;
        S.fails = 0; setOnline(true);
        if (r.reset) { await resync(); (hooks.topics.reset || []).forEach(fn => fn({ by: '' })); continue; }
        S.cursor = r.seq; r.events.forEach(dispatch);
      } catch (e) {
        if (S.gen !== gen || !S.opened) break;
        if (e.aborted) continue;                                                                              // вкладку вернули на экран: опрос перезапущен намеренно
        if (e.status === 401) break;                                                                           // сессия закончилась: onUnauthorized уже вышел
        S.fails++; setOnline(false); await sleep(Math.min(8000, 400 * Math.pow(2, Math.min(S.fails, 5))));
        if (e.status === 0 && S.opened && S.gen === gen) { try { await resync(); setOnline(true); } catch (e2) { /* ещё нет связи: повтор по циклу */ } }
      }
    }
  } finally { S.polling = false; }
}
function wake() { if (S.opened && S.abort) { try { S.abort.abort(); } catch (e) { /* ok */ } } }                    // телефон проснулся / сеть вернулась: не ждать конца старого опроса
g.addEventListener('online', wake);
g.document.addEventListener('visibilitychange', () => { if (!g.document.hidden) wake(); });

/* ---------- жизненный цикл ---------- */
/* после Store.session.start / restore: загрузить общее состояние и начать слушать сервер */
async function open() {
  if (S.mode !== 'remote' || S.opened) return S.opened;
  S.tok = (g.Store && g.Store.session.bearer()) || S.tok;
  if (!S.tok) return false;
  S.opened = true; const gen = ++S.gen;
  try { await resync(); } catch (e) { if (e.status === 401) { S.opened = false; return false; } /* нет связи: работаем с кэшем, опрос догонит */ }
  hooks.open.forEach(fn => { try { fn(); } catch (e) { setTimeout(() => { throw e; }); } });
  poll(gen); return true;
}
/* выход / конец сессии: очередь и опрос останавливаются, кэш вкладки и память Store стираются (net-docs.js → cap.clear()), на сервер уходит logout */
function close(reason) {
  const tok = S.tok; S.opened = false; S.gen++; S.tok = ''; jobs.clear(); try { if (S.abort) S.abort.abort(); } catch (e) { /* ok */ }
  hooks.close.forEach(fn => { try { fn(reason); } catch (e) { setTimeout(() => { throw e; }); } });
  if (S.mode === 'remote') {
    if (reason === 'logout' && tok) { try { g.fetch(S.base + P + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'X-ABAI-Client': CID, 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {}); } catch (e) { /* ok */ } }
  }
}
g.addEventListener('abai:session', e => {
  const d = e.detail || {};
  if (S.mode !== 'remote') return;
  if (d.state === 'end') close(d.reason || 'logout');
  else if (g.Store) { S.tok = g.Store.session.bearer(); if (d.state === 'start' || d.state === 'restore') sput(SK.sub, (g.Store.session.user || {}).id || ''); }
});

/* ---------- запуск: определить режим, при необходимости проверить токен вкладки ---------- */
/* Модули-расширения (net-docs / net-plant / users-remote) подключаются обычными <script> ПОСЛЕ этого файла и регистрируют onRemote-обработчики:
   режим выбирается только когда страница разобрана целиком, иначе быстрый ответ сервера опередил бы их загрузку. Сам запрос /health уходит сразу. */
const domReady = () => new Promise(r => { if (g.document.readyState === 'loading') g.document.addEventListener('DOMContentLoaded', () => r(), { once: true }); else r(); });
const settleLocal = () => { try { if (g.Store && g.Store.sync) g.Store.sync.settle(); } catch (e) { /* ok */ } };
async function init() {
  const base = pickBase(), probing = base ? probe(base) : null;
  await domReady();
  if (!base) { S.mode = 'local'; settleLocal(); return { mode: 'local' }; }
  const info = await probing;
  if (!info) {
    const fb = CFG.OFFLINE_FALLBACK == null ? CFG.DEMO_MODE === true : CFG.OFFLINE_FALLBACK === true;
    if (fb) { S.mode = 'local'; settleLocal(); return { mode: 'local', fallback: true }; }
    S.mode = 'down'; S.base = base; watchDown(); return { mode: 'down' };
  }
  await goRemote(base, info); return { mode: 'remote', info };
}
async function goRemote(base, info) {
  S.mode = 'remote'; S.base = base; S.info = info; S.online = true;
  const cap = g.Store.sync.attach(T);                                                                         // единственная точка входа Store: возвращает «право» записи кэша, которое получает только этот модуль
  if (!cap) throw new Error('STORE_ATTACH');
  for (const fn of hooks.remote) { try { await fn(info, T, cap); } catch (e) { setTimeout(() => { throw e; }); } }       // users-remote подменяет UsersDB, net-docs / net-plant заполняют транспорт
  const t = sget(SK.tok);
  if (t && /^abt1\./.test(t)) {                                                                              // F5: токен вкладки жив на сервере? тогда сессия восстановится без пароля
    try { S.tok = t; const me = await request('GET', '/me', null, { quiet: true }); for (const fn of hooks.me) await fn(t, me); }
    catch (e) { S.tok = ''; if (e.status === 401 || e.status === 403) { try { g.sessionStorage.removeItem(SK.tok); g.sessionStorage.removeItem(SK.sub); } catch (e2) { /* ok */ } S.lastReject = e.reason === 'EXPIRED' ? 'expired' : 'revoked'; } }
  }
}
function watchDown() {
  emit('abai:net', { state: 'down', mode: 'down' });
  const t = setInterval(async () => { const info = await probe(S.base); if (info) { clearInterval(t); await goRemote(S.base, info); emit('abai:net', { state: 'ready', mode: 'remote' }); } }, 3000);
}

const ready = init().catch(e => { setTimeout(() => { throw e; }); S.mode = S.mode === 'remote' ? 'down' : S.mode; return { mode: S.mode, error: true }; }).then(r => { emit('abai:net', { state: 'ready', mode: S.mode }); return r; });
g.Net = Object.freeze({
  ready, mode: () => S.mode, base: () => S.base, info: () => S.info, online: () => S.online, opened: () => S.opened, cid: CID, dev: DEV, request, topic, enqueue, open, resync, bearer,
  setToken(t) { S.tok = String(t || ''); },
  /* для модулей-расширений: onRemote(fn) — до того, как ready выполнится в режиме remote; onMe(fn(token, me)) — токен вкладки подтверждён сервером */
  onRemote(fn) { hooks.remote.push(fn); }, onMe(fn) { hooks.me.push(fn); }, onOpen(fn) { hooks.open.push(fn); }, onClose(fn) { hooks.close.push(fn); },
  lastReject() { const r = S.lastReject || ''; S.lastReject = ''; return r; }, cursor: () => S.cursor,
  server: () => { try { return new URL(S.base).host; } catch (e) { return ''; } }
});
})(window);
