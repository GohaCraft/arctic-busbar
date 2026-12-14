/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/update-ui.js  (ЭТАП 6: показ версии и предложение обновиться)
   Две части, обе питаются от scripts/core/update-watcher.js:
     • плашка #updBar («Доступна новая версия X» + «Обновить» / «Позже») — внизу экрана, видна и на экране входа, и в приложении (на телефоне — над нижней панелью);
       «Позже» скрывает именно эту версию (следующая новая версия покажет плашку снова); сама плашка не мешает работе и не перекрывает аварийные сообщения;
     • окно «Настройки» → «О системе»: версия, отпечаток сборки, режим (демо / боевой), сервер синхронизации (версия, адрес, связь) и кнопка «Проверить сейчас».
   Версию на экране входа и в заголовке вкладки ставит Store (data-ver, document.title); здесь добавлено значение в «О системе».
   API: window.UpdateUI = { paint }. Зависит от ui-kit.js, update-watcher.js, net.js, store.js. */
(function (g) {
'use strict';
const U = g.UI, $ = U.$, T = U.T;
const UW = () => g.UpdateWatcher, NET = () => g.Net, ST = () => g.Store;
const DEMO = !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
let hidden = '';                                                                                                // какую версию пользователь отложил кнопкой «Позже»
const keyOf = s => s.latest + '|' + s.build;
const myBuild = () => { const m = g.document.querySelector('meta[name="abai-build"]'); return m ? String(m.content || '') : ''; };

function paintBar() {
  const bar = $('updBar'); if (!bar || !UW()) return; const s = UW().state(), show = s.state === 'new' && hidden !== keyOf(s);
  if (show) $('updTxt').textContent = T(s.latest !== s.current ? 'upd.new' : 'upd.build', { v: s.latest });
  bar.hidden = !show;
}

function paintSys() {
  if (!$('sysVer')) return; const s = UW() ? UW().state() : { state: 'na' }, N = NET(), mode = N ? N.mode() : 'local', info = N && N.info();
  $('sysBuild').textContent = myBuild() || '—';
  $('sysMode').textContent = T(DEMO ? 'sys.mode.demo' : 'sys.mode.prod'); $('sysModeD').textContent = T(DEMO ? 'sys.mode.demo.d' : 'sys.mode.prod.d');
  const online = mode !== 'remote' || N.online(), host = N && N.server ? N.server() : '';
  $('sysSrv').textContent = mode === 'remote' ? (info && info.server ? 'v' + info.server : (online ? '✓' : '—')) : T(mode === 'down' ? 'sys.pill.down' : 'sys.pill.loc');
  $('sysSrv').className = 'pill ' + (mode === 'remote' ? (online ? 'pill-ok' : 'pill-warn') : '');
  $('sysSrvD').textContent = T(mode === 'remote' ? (online ? 'sys.srv.on' : 'sys.srv.off') : 'sys.srv.loc', { host: host || '—' });
  const d = $('sysUpdD'); const t = s.at ? ST().fmtDT(s.at) : '';
  d.textContent = s.state === 'new' ? T('sys.upd.new', { v: s.latest }) : s.state === 'ok' ? T('sys.upd.ok', { t }) : s.state === 'checking' ? T('sys.upd.chk') : s.state === 'error' ? T('sys.upd.err') : T(s.state === 'na' ? 'sys.upd.na' : 'sys.upd.chk');
  const b = $('sysChk'); b.hidden = s.state === 'na'; b.disabled = s.state === 'checking';
  b.dataset.act = s.state === 'new' ? 'apply' : 'check'; b.querySelector('span').textContent = T(s.state === 'new' ? 'upd.go' : 'sys.chk');
}
const paint = () => { paintBar(); paintSys(); };

function init() {
  const go = $('updGo'), x = $('updX'), chk = $('sysChk');
  if (go) go.addEventListener('click', () => UW().apply());
  if (x) x.addEventListener('click', () => { hidden = keyOf(UW().state()); paintBar(); });
  if (chk) chk.addEventListener('click', () => { if (chk.dataset.act === 'apply') UW().apply(); else UW().check(true); });
  ['abai:update', 'abai:lang', 'abai:net'].forEach(ev => g.addEventListener(ev, paint));
  g.addEventListener('abai:wnd', e => { if (e.detail && e.detail.id === 'mSettings') paintSys(); });
  paint();
}
if (g.document.readyState === 'loading') g.document.addEventListener('DOMContentLoaded', init); else init();
g.UpdateUI = Object.freeze({ paint });
})(window);
