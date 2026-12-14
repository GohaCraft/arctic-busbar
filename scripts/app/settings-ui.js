/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/settings-ui.js  (окно «Настройки» — ЭТАП 6, вынесено из app-shell.js)
   Одно окно в стиле Obsidian Settings: интерфейс (тема, фон, акцент, формулы), язык и регион, производительность, оборудование, база данных и бэкап.
   Все пользовательские настройки (язык, тема, цвет, фон, анимации, частота телеметрии, FPS графа, часовой пояс, режим просмотра) принадлежат АККАУНТУ:
   Store.set() пишет их в документ аккаунта на сервере, и они одинаково открываются на всех устройствах и во всех вкладках, без повторного входа и без cookie.
   Сверху окна — честная строка о том, где именно сейчас хранятся настройки (на сервере / только в этом браузере) и есть ли связь.
   «Полярная ночь» здесь больше не настройка: у станции одно общее расписание по датам (Профиль → Станция).
   API: window.SettingsUI = { open, sync, dbStat, setCat }. Зависит от ui-kit.js; окна и тосты — из AppShell. */
(function (g) {
'use strict';
const U = g.UI, $ = U.$, qa = U.qa, esc = U.esc, T = U.T;
const ST = () => g.Store, DB = () => g.UsersDB, AS = () => g.AppShell;
const DEMO = !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
let rstTimer = 0;

/* строка «где лежат настройки»: сервер + связь | автономный режим */
function paintWhere() {
  const box = $('stWhere'); if (!box) return; const N = g.Net, remote = U.remote(), online = !remote || N.online();
  box.dataset.mode = remote ? (online ? 'remote' : 'offline') : 'local';
  $('stWhereT').textContent = T(remote ? 'set.where.srv' : 'set.where.loc');
  $('stWhereD').textContent = T(remote ? (online ? 'set.where.srv.d' : 'set.where.off.d') : 'set.where.loc.d');
  $('stWherePill').textContent = T(remote ? (online ? 'set.where.sync' : 'net.offline') : 'net.local'); $('stWherePill').className = 'pill ' + (remote ? (online ? 'pill-ok' : 'pill-warn') : '');
}
function sync() {
  const s = ST().get();
  qa('#themeGrid .theme-card').forEach(b => b.setAttribute('aria-pressed', b.dataset.theme === s.theme ? 'true' : 'false'));
  qa('#langGrid .lang-btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.lang === s.lang ? 'true' : 'false'));
  qa('#accRow .acc-sw').forEach(b => b.setAttribute('aria-pressed', s.accent && b.dataset.acc.toLowerCase() === s.accent ? 'true' : 'false'));
  const ia = $('inpAccent'); if (ia) ia.value = s.accent || ST().palette().acc.toLowerCase().slice(0, 7) || '#7dd3fc';
  $('accAuto').setAttribute('aria-pressed', s.accent ? 'false' : 'true');
  qa('#bgGrid .bg-card').forEach(b => b.setAttribute('aria-pressed', b.dataset.bg === s.bg ? 'true' : 'false'));
  $('chkFx').checked = !!s.fx; $('chkAnim').checked = !!s.anim;
  [['segTz', s.tz], ['segTele', String(s.tele)], ['segFps', String(s.fps)]].forEach(a => qa('#' + a[0] + ' button').forEach(b => b.classList.toggle('on', b.dataset.v === a[1])));
  paintWhere(); dbStat();
}
function dbStat() {
  const el = $('dbStat'); if (!el) return; const kb = Math.max(1, Math.round(ST().backup.size() / 1024));
  el.innerHTML = '<span>' + esc(T('set.stat.audit')) + ' <b>' + ST().audit.count() + '</b></span><span>' + esc(T('set.stat.plug')) + ' <b>' + ST().plugins.list().length + '</b></span><span>' + esc(T('set.stat.req')) + ' <b>' + DB().allRequests().length + '</b></span><span>' + esc(T('set.stat.size')) + ' <b>' + kb + ' ' + esc(T('u.kb')) + '</b></span><span>v <b>' + ST().VERSION + '</b></span>';
}
function setCat(c) { const w = $('mSettings'); qa('.st-nav button', w).forEach(b => { const on = b.dataset.cat === c; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }); qa('.st-pane', w).forEach(p => p.classList.toggle('on', p.dataset.pane === c)); }
function open(cat) { sync(); setCat(cat || 'ui'); AS().openWnd('mSettings'); }

function init() {
  const on = (sel, ev, f) => qa(sel).forEach(el => el.addEventListener(ev, f));
  on('.st-nav button', 'click', e => setCat(e.currentTarget.dataset.cat));
  on('#themeGrid .theme-card', 'click', e => ST().set('theme', e.currentTarget.dataset.theme));
  on('#langGrid .lang-btn', 'click', e => ST().set('lang', e.currentTarget.dataset.lang));
  on('#accRow .acc-sw', 'click', e => ST().set('accent', e.currentTarget.dataset.acc));
  on('#inpAccent', 'input', e => ST().set('accent', e.target.value));
  on('#accAuto', 'click', () => ST().set('accent', null));
  on('#chkFx', 'change', e => ST().set('fx', e.target.checked));
  on('#chkAnim', 'change', e => ST().set('anim', e.target.checked));
  on('#bgGrid .bg-card', 'click', e => ST().set('bg', e.currentTarget.dataset.bg));
  if (!DEMO) { const r = $('rowReset'); if (r) r.remove(); }                // сброс демо-данных существует только в DEMO_MODE
  [['segTz', 'tz', false], ['segTele', 'tele', true], ['segFps', 'fps', true]].forEach(a => on('#' + a[0] + ' button', 'click', e => ST().set(a[1], a[2] ? +e.currentTarget.dataset.v : e.currentTarget.dataset.v)));
  on('#btnBackup', 'click', () => { const d = ST().backup.export(); ST().log({ cat: 'CONFIG', k: 'ev.cfg.backup', node: 'backup.json', old: '', nw: 'OK' }); AS().toast('ok', T('set.exp.done'), T('set.exp.info', { n: d.audit.length })); dbStat(); });
  on('#btnRestore', 'click', () => { const f = $('fileRestore'); f.value = ''; f.click(); });
  on('#fileRestore', 'change', e => {
    const f = e.target.files && e.target.files[0]; if (!f) return; const rd = new FileReader();
    rd.onload = () => { const r = ST().backup.import(String(rd.result || '')); if (r.ok) AS().toast('ok', T('set.imp.ok'), T('set.imp.info', { n: r.audit })); else AS().toast('err', T('set.imp.fail'), T(r.reason === 'JSON' ? 'set.imp.json' : 'set.imp.fmt')); };
    rd.onerror = () => AS().toast('err', T('set.imp.fail'), T('set.imp.json')); rd.readAsText(f);
  });
  on('#btnResetDemo', 'click', e => {
    if (!DEMO) return;
    const b = e.currentTarget, sp = b.querySelector('span');
    if (b.dataset.arm === '1') { clearTimeout(rstTimer); b.dataset.arm = '0'; sp.textContent = T('set.rst.b'); ST().backup.resetDemo(); AS().toast('ok', T('set.rst.done'), ''); return; }
    b.dataset.arm = '1'; sp.textContent = T('set.rst.sure'); rstTimer = setTimeout(() => { b.dataset.arm = '0'; sp.textContent = T('set.rst.b'); }, 3500);
  });
  g.addEventListener('abai:lang', () => { sync(); const b = $('btnResetDemo'); if (b) { b.dataset.arm = '0'; b.querySelector('span').textContent = T('set.rst.b'); } });
  g.addEventListener('abai:settings', () => sync());
  g.addEventListener('abai:restored', () => sync());
  g.addEventListener('abai:audit', () => dbStat());
  g.addEventListener('abai:pwdsync', () => dbStat());
  g.addEventListener('abai:net', () => paintWhere());
  sync();
}
g.SettingsUI = Object.freeze({ open, sync, dbStat, setCat });
init();
})(window);
