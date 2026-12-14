/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/auth/auth.js  (UI-контроллер экрана входа #auth: вход, выход, восстановление сессии, индикатор связи)
   Подключаемые части экрана входа: auth-recover.js (восстановление пароля), auth-demo.js (меню [?], только DEMO_MODE), qr-jury.js (вход по QR / коду).
   Часы UTC+7, переключатель 6 языков, глазок, вход / выход, встряска при ошибке, «Доступ разрешён».

   ЭТАП 6 — СЕРВЕР:
   • Режим работы выбирает net.js (Net.ready): 'remote' — вход проверяет сервер (пароль, QR, PIN), сессия — непрозрачный Bearer-токен во вкладке; 'local' — прежний режим
     «мок-сервера» в браузере (файл, статический хостинг, тесты); 'down' — боевой режим, сервер не найден: вход закрыт, связь проверяется каждые 3 с.
   • «Доступ разрешён» не показывает приложение, пока не загружено общее состояние аккаунта (настройки, уставки, плагины, журнал): за 1,4 с анимации сервер успевает ответить,
     тема и язык аккаунта применяются плавно ещё на экране входа, а #app открывается уже с актуальными данными. Нет связи — открывается кэш вкладки, догонит опрос.
   • Полоса состояния связи вверху — настоящая: «Синхронизация: адрес сервера» / «Локальный режим» / «Нет связи». Кнопки «Полярная ночь» здесь больше нет: ночь включается по датам (Store.polar).
   • Сессию могут завершить с другого устройства (раздел «Устройства» профиля): вкладка получает событие и возвращается на экран входа с пояснением.
   ЭТАП 4 (остаётся):
   • «Выйти» стирает токен и счётчик неудач (UsersDB.wipeSession); настройки у каждой учётной записи свои, на экране входа действует профиль гостя.
   • Клавиатура телефона: класс .kbd на <html> и --kb (watchViewport) — карточка входа сжимается без прокрутки.
   События (window): abai:auth {type:'login'|'logout', user, via, ts, restored?}; via: password | jury-test | jury-code | jury-scan | jury-link | session-code | session-scan | session-link | restore;
   abai:auth-close {by} — закрыть всплывающие части экрана входа (приходит при входе, выходе и открытии другой части).
   Слушает abai:session-ok, abai:session, abai:net, abai:lang. Публичное API: window.AuthApp. */
(function (g) {
'use strict';
const $ = id => document.getElementById(id), qa = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s)), B = document.body, H = document.documentElement;
const DB = () => g.UsersDB, ST = () => g.Store, NET = () => g.Net || null, T = (k, p) => g.I18N.t(k, p), pad = n => String(n).padStart(2, '0');
const S = { user: null, t0: 0, busy: false, via: '', lockTimer: 0, blocked: false, started: false };
const emit = (name, detail) => g.dispatchEvent(new CustomEvent(name, { detail }));
const coarse = () => g.matchMedia('(pointer:coarse)').matches;
const reduced = () => B.classList.contains('no-animations') || g.matchMedia('(prefers-reduced-motion:reduce)').matches;
const remote = () => !!(NET() && NET().mode() === 'remote');

/* ---------- часы экрана входа (внутренние часы #app ведёт app-shell.js) ---------- */
function tick() { const a = $('authClock'); if (a) { const st = ST(); a.textContent = st.tzLabel() + ' ' + st.fmtClock(); a.setAttribute('datetime', new Date().toISOString()); } }
(function loop() { tick(); setTimeout(loop, 1000 - Date.now() % 1000 + 5); })();                     // тик ровно на границе секунды

/* ---------- переключатель языка (6 языков, мгновенно, без перезагрузки) ---------- */
function renderLang() { const cur = g.I18N.get(); qa('#authLang [data-lang]').forEach(b => { const on = b.dataset.lang === cur; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.classList.toggle('on', on); }); }
function initLang() { qa('#authLang [data-lang]').forEach(b => b.addEventListener('click', () => ST().set('lang', b.dataset.lang))); renderLang(); }

/* ---------- состояние связи с сервером (настоящее, не декорация) ---------- */
function renderNet() {
  const el = $('authNet'), tx = $('authNetT'); if (!el || !tx) return;
  const n = NET(), mode = n ? n.mode() : 'local';
  let s = 'local', key = 'net.local', p = null;
  if (mode === 'remote') { s = n.online() ? 'ok' : 'warn'; key = n.online() ? 'net.remote' : 'net.offline'; p = { host: n.server() || '—' }; }
  else if (mode === 'down') { s = 'err'; key = 'net.down.s'; }
  el.dataset.s = s; tx.textContent = T(key, p);
}

/* ---------- ошибки / встряска ---------- */
const SHAKE = [{ transform: 'translateX(0)' }, { transform: 'translateX(-14px) rotate(-.5deg)', offset: .1 }, { transform: 'translateX(11px) rotate(.4deg)', offset: .22 }, { transform: 'translateX(-8px)', offset: .34 },
  { transform: 'translateX(5px)', offset: .46 }, { transform: 'translateX(-3px)', offset: .58 }, { transform: 'translateX(1px)', offset: .72 }, { transform: 'translateX(0)' }];
const shakeEl = (el, ms) => { if (el && el.animate && !reduced()) el.animate(SHAKE, { duration: ms || 620, easing: 'cubic-bezier(.36,.07,.19,.97)' }); };
function shake() {
  const c = $('card'); if (!c) return;
  c.classList.add('shake', 'err');                                                                   // классы — только маркеры состояния: анимации на них нет
  shakeEl(c);
  clearTimeout(shake.t1); clearTimeout(shake.t2); shake.t1 = setTimeout(() => c.classList.remove('shake'), 700); shake.t2 = setTimeout(() => c.classList.remove('err'), 1500);
  if (g.FrostCanvas) g.FrostCanvas.pulse(1);
}
function authMsg(text, kind) { const m = $('authMsg'); m.textContent = text || ''; m.className = 'msg ' + (kind || 'err'); m.hidden = !text; }
function fail(text, field) { authMsg(text, 'err'); shake(); if (field) { field.focus(); try { field.select(); } catch (e) { /* ok */ } } }
function showLock(ms) {                                                                              // блокировка подбора: живой отсчёт
  clearInterval(S.lockTimer); const until = Date.now() + ms;
  const upd = () => { const left = until - Date.now(); if (left <= 0) { clearInterval(S.lockTimer); const m = $('authMsg'); if (m.dataset.lock) { delete m.dataset.lock; authMsg(''); } return; } authMsg(T('auth.err.locked', { s: Math.ceil(left / 1000) }), 'err'); $('authMsg').dataset.lock = '1'; };
  upd(); S.lockTimer = setInterval(upd, 500);
}

/* ---------- профиль / вход / выход ---------- */
/* строка профиля: <ID>_<язык>_<тема>_<вид>_<пояс>_<анимации>, например 1073819_ru_dark_grid_utc7_anim1 */
function profile(u) {
  const St = g.Store, view = (g.AppShell && g.AppShell.view && g.AppShell.view()) || 'grid';
  return [u.id, St.get('lang'), St.get('theme'), view, St.get('tz'), St.get('anim') ? 'anim1' : 'anim0'].join('_');
}
function mark(u) { B.dataset.role = u.role; B.dataset.uid = u.id; qa('[data-perm=admin]').forEach(b => { b.hidden = u.role !== 'admin'; }); }
const VIA = { password: 'password', qr: 'session-link', code: 'session-code', 'qr-jury': 'jury-link', 'code-jury': 'jury-code', 'test-jury': 'jury-test' };
function enter(view, via, restored) {
  const user = view.user; S.user = user; S.t0 = view.iat; S.via = via; S.busy = false; mark(user);
  B.classList.remove('locked'); H.classList.remove('restoring'); $('grant').hidden = true; $('loginBtn').disabled = false; $('loginPass').value = ''; authMsg('');
  if (!restored) { B.classList.add('entering'); setTimeout(() => B.classList.remove('entering'), 700); }
  emit('abai:auth', { type: 'login', user, via, ts: Date.now(), restored: !!restored });
}
/* общее состояние аккаунта с сервера: настройки, уставки, плагины, журнал. Локальный режим — готово сразу. → Promise<boolean> (false: сервер отверг токен) */
const openNet = () => (remote() ? NET().open().catch(() => true) : Promise.resolve(true));
const endText = reason => (reason === 'expired' ? 'auth.sess.expired' : reason === 'tamper' ? 'auth.sess.tamper' : reason === 'srv' ? 'auth.srv.refused' : 'auth.sess.revoked');
const endKind = reason => (reason === 'tamper' || reason === 'srv' ? 'err' : 'info');
function backToLogin(reason) {
  S.busy = false; $('grant').hidden = true; $('loginBtn').disabled = false; H.classList.remove('restoring');
  if (reason) authMsg(T(endText(reason)), endKind(reason));
}
/* res — ответ «сервера»: {ok, user, token}. */
function grant(res, via) {
  if (S.user || S.busy || S.blocked || !res || !res.token) return false;
  const view = ST().session.start(res.token);
  if (!view) { fail(T('auth.sess.tamper')); return false; }
  S.busy = true; emit('abai:auth-close', { by: 'grant' });
  const ready = openNet();
  $('loginBtn').disabled = true; $('grantMsg').textContent = T('auth.grant', { cfg: profile(view.user) }); $('grant').hidden = false;
  const done = new Promise(r => setTimeout(r, 1400));
  Promise.all([ready, done]).then(([ok]) => {
    if (!ok || !ST().session.active()) return backToLogin('revoked');
    $('grantMsg').textContent = T('auth.grant', { cfg: profile(view.user) });                          // настройки аккаунта к этому моменту уже пришли с сервера
    enter(view, via || 'password', false);
  });
  return true;
}
function logout(reason) {
  const prev = S.user; if (!prev) return;
  S.user = null; S.via = ''; S.t0 = 0; clearInterval(S.lockTimer);
  ST().session.end(reason || 'logout');                                                              // токен, ключи abai.s.*, ВСЕ таймеры сессии — до смены экрана
  delete B.dataset.role; delete B.dataset.uid;
  B.classList.add('locked'); H.classList.remove('restoring'); $('loginPass').value = ''; $('loginPass').type = 'password'; $('eyeBtn').setAttribute('aria-pressed', 'false'); authMsg('');
  const c = $('card'); c.classList.remove('shake', 'err'); c.style.animation = 'none'; void c.offsetWidth; c.style.animation = '';
  emit('abai:auth-close', { by: 'logout' });
  emit('abai:auth', { type: 'logout', user: prev, reason: reason || 'logout', ts: Date.now() });
  if (reason && reason !== 'logout') authMsg(T(endText(reason)), endKind(reason));
  if (!coarse()) $('loginUser').focus();
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault(); if (S.busy || S.blocked) return;
  const u = $('loginUser').value.trim(), p = $('loginPass').value;
  if (u && !p) { $('loginPass').focus(); return; }                                                   // Enter в логине → к паролю
  S.busy = true; $('loginBtn').disabled = true; $('loginBtn').classList.add('busy');
  let r; try { r = await DB().authenticate(u, p); } catch (err) { r = { ok: false, reason: 'ERROR' }; }
  S.busy = false; $('loginBtn').disabled = false; $('loginBtn').classList.remove('busy');
  $('loginPass').value = '';                                                                          // пароль не остаётся в DOM ни при успехе, ни при ошибке
  if (r.ok) return grant(r, 'password');
  if (r.reason === 'LOCKED' || r.reason === 'RATE') { shake(); return showLock(r.retryMs || 1000); }
  if (r.reason === 'NO_USER' || r.reason === 'BAD_PASS') return fail(T('auth.err.cred'), $('loginPass'));   // одно нейтральное сообщение: логины не перебираются
  if (r.reason === 'NETWORK') return fail(T('auth.err.net'), null);
  if (r.reason === 'DISABLED') return fail(T('auth.link.disabled'), null);
  if (r.reason === 'ERROR') return fail(T('auth.err.fail'), null);
  fail(T('auth.err.empty'), u ? $('loginPass') : $('loginUser'));
});
['loginUser', 'loginPass'].forEach(id => $(id).addEventListener('input', () => { const m = $('authMsg'); if (!m.hidden && m.classList.contains('err') && !m.dataset.lock) authMsg(''); }));
$('loginPass').addEventListener('keyup', e => { const on = e.getModifierState && e.getModifierState('CapsLock'); const m = $('authMsg'); if (on) authMsg(T('auth.caps'), 'info'); else if (m.classList.contains('info')) authMsg(''); });
$('eyeBtn').addEventListener('click', () => { const i = $('loginPass'), show = i.type === 'password'; i.type = show ? 'text' : 'password'; $('eyeBtn').setAttribute('aria-pressed', show); i.focus(); });

/* ---------- экранная клавиатура телефона ----------
   Окно входа должно оставаться целиком видимым: когда видимая область (visualViewport) низкая, на <html> ставится класс .kbd (стили сжимают отступы),
   при совсем низкой — .kbd-tight; --kb — высота клавиатуры для нижней шторки QR. То же делает @media (max-height:560px). */
function watchViewport() {
  const vv = g.visualViewport; let raf = 0;
  const apply = () => {
    raf = 0; const h = vv ? vv.height : g.innerHeight, kb = vv ? Math.max(0, Math.round(g.innerHeight - vv.height - vv.offsetTop)) : 0;
    H.style.setProperty('--kb', kb + 'px'); H.classList.toggle('kbd', h < 560); H.classList.toggle('kbd-tight', h < 400);
    const a = document.activeElement; if (kb > 80 && a && a.closest && a.closest('#loginForm')) { const b = $('loginBtn'); if (b) b.scrollIntoView({ block: 'nearest' }); }
  };
  const sched = () => { if (!raf) raf = requestAnimationFrame(apply); };
  if (vv) { vv.addEventListener('resize', sched); vv.addEventListener('scroll', sched); }
  g.addEventListener('resize', sched); g.addEventListener('orientationchange', sched); apply();
}

/* ---------- события ---------- */
g.addEventListener('abai:session-ok', e => { const d = e.detail || {}; if (d.user && d.token) grant({ user: d.user, token: d.token }, (d.kind === 'jury' ? 'jury-' : 'session-') + (d.via || 'code')); });
g.addEventListener('abai:jury-fail', () => shake());
g.addEventListener('abai:session', e => { const d = e.detail || {}; if (d.state === 'end' && S.user && d.reason !== 'logout') logout(d.reason); });
g.addEventListener('abai:lang', () => { renderLang(); renderNet(); const m = $('authMsg'); if (m && !m.hidden && m.classList.contains('info') && !S.user && !S.blocked && !m.dataset.lock) authMsg(T('auth.caps'), 'info'); });
g.addEventListener('abai:net', e => { renderNet(); if (e.detail && e.detail.state === 'ready' && e.detail.mode === 'remote' && S.blocked) { S.blocked = false; S.started = false; start(); } });

/* ---------- публичное API ---------- */
g.AuthApp = Object.freeze({ user: () => S.user, isAuthed: () => !!S.user, since: () => S.t0, via: () => S.via, logout, login: grant, shake, shakeEl, msg: authMsg, profile, demo: () => !!(DB() && DB().DEMO) });

/* ---------- старт ---------- */
const LINK_ERR = { LEGACY: 'auth.link.legacy', EXPIRED: 'auth.link.expired', NOT_YET: 'auth.link.expired', USED: 'auth.link.used', DISABLED: 'auth.link.disabled' };
function lock(on) {                                                                                   // боевой режим без сервера: вход закрыт, пока сервер не появится
  S.blocked = on; $('loginBtn').disabled = on; ['loginUser', 'loginPass', 'qrBtn', 'rcvLink'].forEach(id => { const el = $(id); if (el) el.disabled = on; });
  B.dataset.net = on ? 'down' : '';
}
async function start() {
  if (S.started && !S.blocked) return; S.started = true;
  const mode = (await (NET() ? NET().ready : Promise.resolve({ mode: 'local' }))).mode; renderNet();
  if (mode === 'down') { lock(true); H.classList.remove('restoring'); authMsg(T('net.down'), 'err'); return; }
  lock(false); authMsg(''); B.dataset.mode = DB().DEMO ? 'demo' : 'prod';                            // признак режима (его читают тесты и стили): demo — показ, prod — боевой
  emit('abai:auth-ready', { mode });
  const r = g.QRJury && await g.QRJury.consumeUrlAuth();                                              // токен из #-части читается и сразу стирается из адресной строки
  if (r && !r.bad) { H.classList.remove('restoring'); if (!coarse()) $('loginUser').focus(); grant(r, (r.kind === 'jury' ? 'jury-' : 'session-') + 'link'); return; }
  const v = !r && ST().session.restore();                                                             // F5: токен вкладки подтверждён сервером → тихий вход
  if (v) {
    const ok = await openNet();
    if (ok && ST().session.active()) { enter(v, VIA[v.via] || 'password', true); return; }
    backToLogin('revoked'); return;
  }
  H.classList.remove('restoring');
  if (!coarse()) $('loginUser').focus();
  const nrej = NET() ? NET().lastReject() : '', rej = !r && (ST().session.rejected() || nrej);       // токен был, но подделан / просрочен / отозван (или адрес сервера из ссылки не подтверждён): объясняем, почему экран входа
  if (rej) authMsg(T(endText(rej)), endKind(rej));
  if (r && r.bad) { authMsg(T(nrej === 'srv' ? 'auth.srv.refused' : (LINK_ERR[r.reason] || 'auth.link.bad')), 'err'); if (g.QRJury) setTimeout(() => { g.QRJury.toggle(true); g.QRJury.setTab('phone'); }, 600); }
}
function boot() { initLang(); watchViewport(); renderNet(); start(); }
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', boot) : boot();
})(window);
