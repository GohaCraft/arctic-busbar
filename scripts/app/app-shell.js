/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/app-shell.js  (каркас #app)
   • Переключение видов (Ribbon / Bottom Dock / клавиши 1–5), заголовок раздела, старт и остановка графа только на виде «Граф».
   • Менеджер окон (профиль, настройки, калибровка, плагин, отчёт): плавное открытие, фокус-ловушка, Esc, клик по фону, возврат фокуса. Окно сообщает о себе событиями
     abai:wnd {id, open} и abai:wtab {id, tab} — модули окон (profile-ui.js, settings-ui.js) подписываются на них сами.
   • Тосты, живые часы (пояс из Store), меню «Испытания стенда» (ТОЛЬКО DEMO_MODE: иначе кнопки и меню удалены из DOM), отчёт для Claude со stack trace и 5 последними пакетами телеметрии.
   ЭТАП 6: «Профиль» (QR телефона, устройства, RBAC, заявки, станция) → profile-ui.js, «Настройки» → settings-ui.js, общие мелкие функции → ui-kit.js. Здесь остались только каркас и мостики
   AppShell.openProfile / openSettings / refreshAccess / renderRequests / renderRbac для старого кода.
   ЭТАП 6: вид «1 взгляд для жюри» (#view-glance, glance-ui.js) — девятый «вид» рядом с пятью разделами инженерного режима; режим (#app[data-mode]) определяется открытым видом, вход ведёт в Store.mode().
   ЭТАП 3: пользователь, роль и права — только Store.session (иммутабельный объект в памяти); все таймеры сессии регистрируются через Store.session.interval и гасятся при выходе.
   API: window.AppShell = { show, view, openWnd, closeWnd, closeAll, setTab, toast, inspect, open, openProfile, openSettings, refreshAccess, renderRequests, renderRbac, copy, state } */
(function (g) {
'use strict';
const D = document, B = D.body, U = g.UI, $ = U.$, qa = U.qa, esc = U.esc, ico = U.ico, T = U.T;
const ST = () => g.Store, PN = () => g.PINN, SU = () => g.ScadaUI, PU = () => g.ProfileUI;
const DEMO = !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const me = () => ST().session.user;                                              // замороженный объект сессии: ни роль, ни права из localStorage не читаются
const emit = (name, detail) => { try { g.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* ok */ } };
const VIEWS = ['grid', 'graph', 'audit', 'plugins', 'pinn'];                  // разделы «Инженерного режима» (клавиши 1–5)
const ALL = VIEWS.concat('glance');                                           // + «1 взгляд для жюри» (scripts/app/glance-ui.js)
const titleKey = v => (v === 'glance' ? 'mode.glance' : 'nav.' + v);
const S = { view: 'grid', stack: [], menu: false, lastErr: null };

/* ======================= буфер обмена ======================= */
function copy(text, label) {
  const done = ok => toast(ok ? 'ok' : 'err', T(ok ? 'common.copied' : 'common.copyfail'), label || '');
  const fallback = () => { try { const ta = D.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0'; D.body.appendChild(ta); ta.select(); const ok = D.execCommand('copy'); ta.remove(); done(ok); } catch (e) { done(false); } };
  try { if (g.navigator.clipboard && g.isSecureContext) g.navigator.clipboard.writeText(text).then(() => done(true), fallback); else fallback(); } catch (e) { fallback(); }
}

/* ======================= тосты ======================= */
function toast(kind, title, msg, topic) {
  const box = $('toasts'); if (!box) return null; kind = kind || 'info';
  if (topic === 'state' && D.body.dataset.standOn === '1') return null;                         /* экран «Живой стенд» уже показывает это состояние большим баннером */
  const dup = qa('.toast', box).find(t => t.dataset.t === title + '|' + (msg || '')); if (dup) { clearTimeout(dup._t); dup._t = setTimeout(() => dismiss(dup), 4500); return dup; }
  const el = D.createElement('div'); el.className = 'toast float'; el.dataset.k = kind; el.dataset.t = title + '|' + (msg || ''); el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.innerHTML = ico(kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'warn') + '<b>' + esc(title) + '</b><button type="button" class="x" aria-label="' + esc(T('common.close')) + '">' + ico('x') + '</button>' + (msg ? '<span>' + esc(msg) + '</span>' : '');
  box.appendChild(el); for (let live = qa('.toast', box).filter(t => !t._gone); live.length > 4; live.shift()) dismiss(live[0], true);   /* не больше 4 живых тостов; цикл конечен: каждый проход помечает один тост */
  el.querySelector('.x').addEventListener('click', () => dismiss(el)); el._t = setTimeout(() => dismiss(el), kind === 'err' ? 8000 : 4500); return el;
}
function dismiss(el, now) { if (!el || el._gone) return; el._gone = true; clearTimeout(el._t); el.dataset.out = '1'; if (now) el.remove(); else setTimeout(() => el.remove(), 240); }

/* ======================= окна ======================= */
const BASE = ['ribbon', 'top', 'main', 'mdock'];
function setInert(on) { BASE.forEach(id => { const el = $(id); if (el) { if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert'); } }); }
const focusable = root => qa('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])', root).filter(x => x.offsetParent !== null);
function openWnd(id, focusEl) {
  const w = $(id); if (!w) return; if (S.stack.indexOf(id) >= 0 && w.dataset.open === '1') return;
  closeMenu(); clearTimeout(w._c); w._ret = D.activeElement; w.hidden = false; S.stack = S.stack.filter(x => x !== id); S.stack.push(id); setInert(true);
  requestAnimationFrame(() => requestAnimationFrame(() => { w.dataset.open = '1'; }));
  setTimeout(() => { const f = focusEl || w.querySelector('.wnd-tab.on, .st-nav .on') || focusable(w)[0]; if (f && f.focus && !g.matchMedia('(pointer:coarse)').matches) f.focus({ preventScroll: true }); }, 60);
  emit('abai:wnd', { id, open: true });
}
function closeWnd(id, instant) {
  const w = $(id); if (!w || w.hidden) return; S.stack = S.stack.filter(x => x !== id); delete w.dataset.open;
  const fin = () => { if (w.dataset.open !== '1') w.hidden = true; if (!S.stack.length) setInert(false); const r = w._ret; w._ret = null; if (!instant && r && r.focus && D.contains(r) && !B.classList.contains('locked')) { try { r.focus({ preventScroll: true }); } catch (e) { /* ok */ } } };
  emit('abai:wnd', { id, open: false });                                     // профиль: личный код телефона отзывается, пока окно закрыто
  if (instant) { fin(); return; } clearTimeout(w._c); w._c = setTimeout(fin, 230);
}
function closeAll(instant) { S.stack.slice().forEach(id => closeWnd(id, instant)); }
function topWnd() { return S.stack[S.stack.length - 1] || null; }
/* вкладка окна (профиль, оборудование, плагин): переключает кнопки и панели и сообщает об этом модулю окна */
function setTab(wid, tab) {
  const w = $(wid); if (!w) return;
  qa('.wnd-tab', w).forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  qa('.wnd-pane', w).forEach(p => p.classList.toggle('on', p.dataset.pane === tab));
  emit('abai:wtab', { id: wid, tab });
}
D.addEventListener('mousedown', e => { const w = e.target.classList && e.target.classList.contains('wnd-wrap') ? e.target : null; if (w) closeWnd(w.id); });
D.addEventListener('click', e => { const c = e.target.closest('[data-close]'); if (c) { const w = c.closest('.wnd-wrap'); if (w) closeWnd(w.id); } });
D.addEventListener('keydown', e => {
  if (e.key === 'Tab') { const id = topWnd(); const w = id && $(id); if (!w) return; const f = focusable(w); if (!f.length) return; if (e.shiftKey && D.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && D.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } return; }
  if (B.classList.contains('locked')) return;
  if (e.key === 'Escape') { if (S.menu) return closeMenu(true); const id = topWnd(); if (id) return closeWnd(id); if (SU().inspectorTarget()) SU().closeInspector(); return; }
  const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); if (typing || e.ctrlKey || e.metaKey || e.altKey || S.stack.length) return;
  const n = '12345'.indexOf(e.key); if (n >= 0) { if (S.view !== 'glance') show(VIEWS[n]); return; }
  if (e.key === ',') openSettings(); else if (e.key === 'p' || e.key === 'P') openProfile('id');
});

/* ======================= виды ======================= */
function show(v) {
  if (v === 'rbac') return openProfile('req');
  if (ALL.indexOf(v) < 0) return;
  const was = S.view; S.view = v; const app = $('app'); app.dataset.view = v; app.dataset.mode = v === 'glance' ? 'glance' : 'engineer';
  ALL.forEach(n => { const el = $('view-' + n); if (el) { const on = n === v; el.classList.toggle('on', on); } });
  qa('#rbNav .rb-btn').forEach(b => { const on = b.dataset.view === v; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  qa('#mdock .md-btn[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  const t = $('secTitle'); t.setAttribute('data-i18n', titleKey(v)); t.textContent = T(titleKey(v));
  if (was !== v && SU().inspectorTarget()) SU().closeInspector();
  SU().setView(v); if (g.TrainerUI) g.TrainerUI.setView(v); $('main').scrollTop = 0;
  if (g.ObsidianGraph) { if (v === 'graph') requestAnimationFrame(() => requestAnimationFrame(() => { g.ObsidianGraph.start(); g.ObsidianGraph.resize(); })); else g.ObsidianGraph.stop(); }
  if (PU()) PU().updateCfg();                                                // строка профиля содержит текущий вид
  emit('abai:view', { view: v, was });
}
D.addEventListener('click', e => {
  const nv = e.target.closest('#rbNav [data-view], #mdock [data-view]'); if (nv) return show(nv.dataset.view);
  const op = e.target.closest('button[data-open]'); if (op) { const k = op.dataset.open; if (k === 'profile') openProfile('id'); else if (k === 'settings') openSettings(); return; }
  if (e.target.closest('[data-act="crash"]')) openCrash();
});
/* клик вне инспектора закрывает его */
D.addEventListener('pointerdown', e => {
  if (!SU().inspectorTarget()) return; if (e.target.closest('#insp, .sc, #graphCanvas, .wnd-wrap, #demoMenu, .toast, #btnDemo, #btnDemoM')) return;
  if (e.target.closest('#app')) SU().closeInspector();
});

/* ======================= часы, сессия ======================= */
function paintClock() { const c = $('tClock'); if (c) { const s = ST().fmtClock(); if (c.textContent !== s) c.textContent = s; const z = $('tzLabel'); if (z) z.textContent = ST().tzLabel(); } }
/* единственный таймер интерфейса: часы + таймеры сессии. Регистрируется в Store.session и гасится при выходе (ни один таймер не переживает сессию) */
function startClock() { const t = () => { paintClock(); if (PU()) PU().tick(); }; t(); ST().session.interval(t, 250); }

/* ======================= меню «Испытания стенда» ======================= */
function openMenu(btn) { const m = $('demoMenu'); m.hidden = false; S.menu = true; qa('#btnDemo, #btnDemoM').forEach(b => b.setAttribute('aria-expanded', 'true')); syncDemo(); const f = m.querySelector('.dm-item'); if (f && !g.matchMedia('(pointer:coarse)').matches) f.focus({ preventScroll: true }); void btn; }
function closeMenu(focus) { const m = $('demoMenu'); if (!m || m.hidden) return; m.hidden = true; S.menu = false; qa('#btnDemo, #btnDemoM').forEach(b => b.setAttribute('aria-expanded', 'false')); if (focus) { const b = g.matchMedia('(max-width:820px)').matches ? $('btnDemoM') : $('btnDemo'); if (b) b.focus(); } }
function syncDemo() { if (!$('demoMenu')) return; const sc = PN().state().scenario; qa('#demoMenu .dm-item').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === sc ? 'true' : 'false')); }
function initMenu() {
  if (!DEMO) { ['btnDemo', 'btnDemoM', 'demoMenu'].forEach(id => { const el = $(id); if (el) el.remove(); }); return; }   // боевой режим: испытаний стенда нет вообще (не скрыты, а удалены)
  qa('#btnDemo, #btnDemoM').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); S.menu ? closeMenu() : openMenu(b); }));
  $('demoMenu').addEventListener('click', e => { const it = e.target.closest('.dm-item'); if (!it) return; closeMenu(); if (!PN().scenario(it.dataset.k)) toast('warn', T('act.fail'), T('act.state')); });
  $('demoMenu').addEventListener('keydown', e => { const items = qa('.dm-item', $('demoMenu')), i = items.indexOf(D.activeElement); if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); } });
  D.addEventListener('click', e => { if (S.menu && !e.target.closest('#demoMenu, #btnDemo, #btnDemoM')) closeMenu(); });
  g.addEventListener('abai:scenario', syncDemo);
}

/* ======================= окна профиля и настроек (мостики к модулям) ======================= */
const openProfile = tab => { if (PU()) PU().open(tab); };
const openSettings = cat => { if (g.SettingsUI) g.SettingsUI.open(cat); };
/* права или данные доступа изменились (RBAC, перевыпуск токена): перерисовать профиль, инспектор, журнал и плагины */
function refreshAccess() { if (PU()) PU().refresh(); if (SU().inspectorTarget()) SU().inspect(SU().inspectorTarget()); SU().renderAudit(); SU().renderPlugins(); }

/* ======================= Отчёт для Claude ======================= */
function crashText() {
  const u = me(), ua = g.navigator.userAgent, e = S.lastErr;
  const pk = PN().packets().map(p => JSON.stringify(p)).join('\n') || '—';
  return ['ARCTIC BUSBAR AI v' + ST().VERSION + ' — ' + T('cr.prompt.h'), '', T('cr.cfg') + ': ' + (u ? g.AuthApp.profile(u) : '—'), T('cr.env') + ': ' + ua + '; ' + g.innerWidth + '×' + g.innerHeight + '@' + (g.devicePixelRatio || 1),
    'Stack trace:', e ? e.stack : T('cr.nostack'), '', T('cr.pk') + ':', pk, '', T('cr.prompt.t')].join('\n');
}
function openCrash() {
  const u = me(), e = S.lastErr;
  $('crashCfg').textContent = (u ? g.AuthApp.profile(u) : '—') + '\nv' + ST().VERSION + ' · ' + g.navigator.userAgent.slice(0, 90);
  $('crashStack').textContent = e ? e.stack : T('cr.nostack'); $('crashPackets').textContent = PN().packets().map(p => JSON.stringify(p)).join('\n') || '—';
  openWnd('mCrash');
}
g.addEventListener('error', e => { S.lastErr = { stack: (e.error && e.error.stack) || (e.message + ' @ ' + e.filename + ':' + e.lineno + ':' + e.colno) }; });
g.addEventListener('unhandledrejection', e => { const r = e.reason; S.lastErr = { stack: (r && r.stack) || String(r) }; });

/* ======================= события ======================= */
function onLogin() { closeAll(true); closeMenu(); show(g.GlanceUI ? g.GlanceUI.home() : 'grid'); refreshAccess(); startClock(); }
function onLogout() { closeAll(true); closeMenu(); if (g.ObsidianGraph) g.ObsidianGraph.stop(); S.view = 'grid'; qa('#toasts .toast').forEach(t => dismiss(t, true)); }
function init() {
  show('grid'); initMenu();
  ['mProfile', 'mHardware', 'mPlugin'].forEach(id => qa('#' + id + ' .wnd-tab').forEach(b => b.addEventListener('click', () => setTab(id, b.dataset.tab))));
  $('crashCopy').addEventListener('click', () => copy(crashText(), T('cr.title')));
  g.addEventListener('abai:auth', e => { const d = e.detail || {}; if (d.type === 'login') onLogin(); else if (d.type === 'logout') onLogout(); });
  g.addEventListener('abai:lang', () => { const t = $('secTitle'); t.textContent = T(titleKey(S.view)); if (!$('mCrash').hidden) openCrash(); syncDemo(); });
  g.addEventListener('abai:settings', e => {
    const k = e.detail && e.detail.key;
    if (k === 'fx') { const c = $('gShowF'); if (c) { c.checked = !!e.detail.value; c.dispatchEvent(new Event('input')); } }
    if (k === 'tz') paintClock();                                             // смена часового пояса видна сразу, не ждёт следующей секунды
  });
  const gf = $('gShowF'); if (gf) gf.checked = !!ST().get('fx');
}

g.AppShell = { show, view: () => S.view, openWnd, closeWnd, closeAll, setTab, toast, inspect: t => SU().inspect(t), open: k => (k === 'settings' ? openSettings() : k === 'crash' ? openCrash() : openProfile('id')), openProfile, openSettings, refreshAccess,
  renderRequests: () => PU() && PU().renderRequests(), renderRbac: () => PU() && PU().renderRbac(), copy,
  state: () => ({ view: S.view, windows: S.stack.slice(), menu: S.menu, via: PU() ? PU().via() : '' }) };
init();
})(window);
