/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/update-watcher.js  (ЭТАП 6: «вышла ли новая версия сайта?»)
   Сайт открывается у жюри с телефонов, а команда работает в приложении на ПК: после выкладки новой сборки открытая вкладка продолжает жить на старом коде.
   UpdateWatcher раз в ABAI_CONFIG.UPDATE_CHECK_S секунд (по умолчанию 600; 0 = не проверять) читает version.json (cache: 'no-store', т.е. всегда свежий) и сравнивает:
     • версию: если на сайте выше, чем ABAI_CONFIG.VERSION, — «Доступна новая версия»;
     • при ТОЙ ЖЕ версии — отпечаток сборки: version.json.build против <meta name="abai-build"> в index.html (его пишет tools/release.py), чтобы поймать выкладку без повышения версии.
   Проверки идут также при возвращении на вкладку и при появлении сети (не чаще раза в минуту). Нет сети, file://, нет version.json, ответ неверного вида → состояние «не проверено», без ошибок в консоли
   и без всплывающих окон: ложных «обновлений» не бывает. Само обновление — перезагрузка страницы (apply): штампы ?v=<хеш> у скриптов и стилей (tools/release.py) гарантируют, что подтянутся новые файлы, а не кэш.
   События: window 'abai:update' { state, current, latest, build, date, notes }.
   Состояния: idle · checking · ok (установлена актуальная) · new (есть обновление) · error (проверка не удалась) · na (file:// или проверка выключена).
   API: window.UpdateWatcher = { current, state, check(), apply(), start(), cmp(a, b) }. Зависимостей нет. */
(function (g) {
'use strict';
const D = g.document, L = g.location, CFG = g.ABAI_CONFIG || {}, CUR = String(CFG.VERSION || ''), EVERY = Math.max(0, +CFG.UPDATE_CHECK_S || 0) * 1000;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/, BUILD = /^[0-9a-f]{6,16}$/;
const num = v => String(v).split('-')[0].split('.').map(n => +n || 0);
function cmp(a, b) { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) { const p = x[i] || 0, q = y[i] || 0; if (p !== q) return p < q ? -1 : 1; } return 0; }
const myBuild = () => { try { const m = D.querySelector('meta[name="abai-build"]'); return m ? String(m.content || '') : ''; } catch (e) { return ''; } };

let st = { state: EVERY > 0 ? 'idle' : 'na', current: CUR, latest: '', build: '', date: '', notes: '', at: 0 }, busy = null, timer = 0, started = false;
function put(o) {
  const was = st.state + '|' + st.latest + '|' + st.build; st = Object.assign({}, st, o);
  if (was !== st.state + '|' + st.latest + '|' + st.build) { try { g.dispatchEvent(new g.CustomEvent('abai:update', { detail: Object.assign({}, st) })); } catch (e) { /* нет window */ } }
}

function check(force) {
  if (L.protocol !== 'http:' && L.protocol !== 'https:') { put({ state: 'na' }); return Promise.resolve(Object.assign({}, st)); }
  if (busy) return busy;
  if (!force && st.at && Date.now() - st.at < 60000) return Promise.resolve(Object.assign({}, st));
  put({ state: st.state === 'new' ? 'new' : 'checking' });
  const ctl = typeof g.AbortController === 'function' ? new g.AbortController() : null, to = ctl ? setTimeout(() => ctl.abort(), 8000) : 0;
  busy = g.fetch('version.json?_=' + Date.now(), { cache: 'no-store', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
    .then(j => {
      if (!j || typeof j !== 'object' || typeof j.version !== 'string' || !SEMVER.test(j.version)) throw new Error('FORMAT');
      const build = typeof j.build === 'string' && BUILD.test(j.build) ? j.build : '', mine = myBuild(), c = cmp(j.version, CUR);
      const fresh = c > 0 || (c === 0 && !!build && !!mine && build !== mine);
      put({ state: fresh ? 'new' : 'ok', latest: j.version, build, date: typeof j.date === 'string' ? j.date.slice(0, 10) : '', notes: typeof j.notes === 'string' ? j.notes.slice(0, 400) : '', at: Date.now() });
    })
    .catch(() => { put({ state: st.state === 'new' ? 'new' : 'error', at: Date.now() }); })
    .then(() => { clearTimeout(to); busy = null; return Object.assign({}, st); });
  return busy;
}

function apply() { try { L.reload(); } catch (e) { /* нет window */ } }
function start() {
  if (started || !EVERY) return; started = true;
  setTimeout(() => check(true), 6000);                                          // не мешаем загрузке: первая проверка через 6 с
  timer = setInterval(() => check(true), EVERY);
  D.addEventListener('visibilitychange', () => { if (D.visibilityState === 'visible') check(false); });
  g.addEventListener('online', () => check(false));
}

g.UpdateWatcher = Object.freeze({ current: CUR, state: () => Object.assign({}, st), check, apply, start, cmp, get running() { return !!timer; } });
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', start); else start();
})(window);
