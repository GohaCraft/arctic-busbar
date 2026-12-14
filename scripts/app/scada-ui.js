/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/scada-ui.js  (рабочие виды #app: датчики, инспектор, калибровка, аудит, плагины)
   • Матрица датчиков: 4 живые карточки (значения плавно «скользят», спарклайн 60 FPS с градиентной заливкой и пунктирной уставкой, статусы, формулы PINN, «Калибровка уставки»).
   • Инспектор: выезжающий лист справа (клик по карточке датчика или узлу графа) — живые параметры, формулы, управление с проверкой RBAC.
   • Журнал аудита: фильтры период / сотрудник / тип, сортировка колонок, «Откатить (Rollback)», .CSV. Все события симулятора и действия пользователей пишутся в журнал.
   • Плагины: переключатели, JSON-параметры ⚙; окно «Добавить плагин» (папка / код) — plugin-ui.js; кнопки правки скрыты без CAN_MANAGE_PLUGINS.
     ЭТАП 6 (Б16): в строке плагина — состояние его эффекта (PluginEffects.pill) и «Проверить голос»; кнопки «Экспорт .XLSX» / «PDF / печать» в журнале и «Паспорт узла» в инспекторе
     видны только при включённых плагинах EXPORT-XLSX-PDF / NANOCAD-PASSPORT (сама выгрузка — scripts/app/plugin-effects.js; включение общее для всех устройств).
   • Верхняя панель: метрики, аварийная плашка, меню «Испытания стенда» (только DEMO_MODE).
   ЭТАП 3: права читаются ТОЛЬКО из Store.session (иммутабельная сессия), не из localStorage и не из UsersDB; привилегированные вызовы UsersDB несут Bearer-токен сессии.
   Состояние источника данных (PINN.state().source / have): 'none' → OFFLINE и «—», 'hw' → только реально пришедшие величины, 'sim' → демо.
   Зависимости (загружаются раньше): Store, UsersDB, I18N, PINN, AuthApp. Окна/тосты/переключение видов — AppShell (вызывается во время работы).
   API: window.ScadaUI = { init, setView, renderGrid, renderAudit, renderPlugins, inspect, closeInspector, inspectorTarget, openCalibration, openPluginEditor, auditFilter, evText, whoName, tok, can, stats, passport } */
(function (g) {
'use strict';
const D = document, $ = id => D.getElementById(id), qa = (s, r) => Array.prototype.slice.call((r || D).querySelectorAll(s));
const T = (k, p) => g.I18N.t(k, p), ST = () => g.Store, PN = () => g.PINN, DB = () => g.UsersDB;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), fx = (v, d) => (+v).toFixed(d == null ? 1 : d);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (n, c) => '<svg class="ico' + (c ? ' ' + c : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
const me = () => ST().session.user;
const can = perm => ST().session.has(perm);                                      // ЭТАП 3: право = подписанный токен в замороженной сессии (не localStorage, не UsersDB)
const toast = (k, a, b, topic) => { if (g.AppShell && g.AppShell.toast) g.AppShell.toast(k, a, b, topic); };   /* topic 'state' — уведомление о состоянии узла: экран «Живой стенд» показывает его баннером, дубль не нужен */
const setT = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const whoName = e => (e.role === 'jury' ? T('name.jury') : e.user);
const SRC_S = { IN1: 'ok', IN2: 'warn', LTO: 'err', DGU: 'err' };
let view = 'grid', run = false, raf = 0, lastT = 0, frame = 0, draws = 0, simTick = 0;

/* ======================= ДАТЧИКИ ======================= */
const stT = st => T(st === 'err' ? 'sc.err' : st === 'warn' ? 'sc.warn' : st === 'off' ? 'sc.off' : 'sc.ok');
const SENS = [
  { id: 'MLX90614-IR-01', tag: 'temp', thr: 'T_max', ser: 'temp', ms: 0.7, raw: true,
    m: [['sc.l.temp', S => S.T, 1, '°C', S => (S.status['MLX90614-IR-01'] === 'err' ? 'hot' : ''), 'T'], ['sc.l.rk', S => S.Rk, 1, 'µΩ', S => (S.Rk > 40 ? 'hot' : ''), 'Rk'], ['sc.l.force', S => S.F, 1, 'kN', null, 'F']],
    fx: S => 'R_k = K/√F = ' + fx(S.Rk, 1) + ' µΩ',
    flag: S => (S.guard.active ? ['warn', 'Kirchhoff Guard · SPOOF FILTERED'] : S.alarm.active && S.alarm.kind !== 'blackout' ? ['err', T('sc.flag.alarm')] : S.status['MLX90614-IR-01'] === 'warn' ? ['warn', T('sc.flag.warn')] : null) },
  { id: 'INA219-CUR-01', tag: 'current', thr: 'I_max', ser: 'cur', ms: 10,
    m: [['sc.l.cur', S => S.mI, 0, 'u.a', null, 'I'], ['sc.l.volt', S => S.mU, 1, 'u.kv', null, 'U'], ['sc.l.pow', S => S.mS, 1, 'MVA', null, 'S']],
    fx: S => 'S = √3·U·I = ' + fx(S.mS, 1) + ' MVA',
    flag: S => (!S.link.ina && S.source === 'sim' ? ['warn', 'LINK LOST'] : S.have.U && S.U < 5 ? ['warn', T('sc.flag.nov')] : S.status['INA219-CUR-01'] === 'err' ? ['err', T('sc.flag.over')] : null) },
  { id: 'MPU6050-VIB-01', tag: 'vib', thr: 'A_max', ser: 'acc', ms: 0.035,
    m: [['sc.l.freq', S => S.freq, 1, 'Hz', null, 'freq'], ['sc.l.acc', S => S.acc, 2, 'g', null, 'acc'], ['sc.l.state', S => stT(S.vibState), 'txt', '', S => S.vibState, 'acc']],
    fx: S => 'a_rms = √(Σa²/N) = ' + fx(S.acc, 2) + ' g',
    flag: S => (S.vibState !== 'ok' ? [S.vibState, T('sc.flag.vib')] : null) },
  { id: 'LTO-BAT-BUF', tag: 'power', thr: 'U_min', ser: 'vdc', ms: 0.7,
    m: [['sc.l.vdc', S => S.vdc, 1, 'V DC', null, 'vdc'], ['sc.l.soc', S => S.soc, 0, '%', null, 'soc'], ['sc.l.state', S => T('sc.lto.' + S.ltoState), 'txt', '', S => (S.ltoState === 'discharge' ? 'warn' : 'ok'), 'vdc']],
    fx: S => 'U_dc = f(SoC) = ' + fx(S.vdc, 1) + ' V',
    flag: S => (S.ltoState === 'discharge' ? ['warn', T('sc.flag.dis')] : S.status['LTO-BAT-BUF'] === 'err' ? ['err', 'U < U_min'] : null) }
];
const SBY = {}; SENS.forEach(s => { SBY[s.id] = s; });
const HINT_OF = { 'MLX90614-IR-01': 'ir', s_ir: 'ir', 'INA219-CUR-01': 'ina', s_cur: 'ina', 'MPU6050-VIB-01': 'mpu', s_vib: 'mpu', 'LTO-BAT-BUF': 'lto', lto: 'lto', ats: 'ats', dgu: 'dgu', core: 'kirch', joint: 'rper' };   // узел/датчик → ключ подсказки «?» (словарь h.*, «переводчик с энергетического на человеческий»)
const PL_HINT = { 'IEC61850-RX-TAP': 'rx', 'PINN-KIRCHHOFF-GUARD': 'kirch', 'ATS-AUTO-TRANSFER': 'ats', 'LTO-DGU-STARTER': 'dgu' };
const THR_OF = {}; Object.keys(ST().THR).forEach(k => { THR_OF[ST().THR[k].sensor] = k; });
let cards = [], gridFilter = { tag: 'all', q: '' };

function cardHTML(s) {
  const th = ST().THR[s.thr];
  return '<article class="sc" data-sid="' + s.id + '" data-tag="' + s.tag + '" data-st="ok" tabindex="0" role="button" aria-label="' + s.id + '">' +
    '<div class="sc-head"><div class="sc-id"><i class="sc-dot"></i><b>' + s.id + '</b></div><span class="pill" data-i18n="tag.' + s.tag + '"></span></div>' +
    '<p class="sc-desc" data-i18n="sd.' + s.id + '"></p>' +
    '<div class="sc-read">' + s.m.map(m => '<div class="sc-m"><div class="sc-val' + (m[2] === 'txt' ? ' st' : '') + '"><span class="v">—</span>' +
      (m[2] === 'txt' ? '' : '<u' + (/^u\./.test(m[3]) ? ' data-i18n="' + m[3] + '"' : '') + '>' + (/^u\./.test(m[3]) ? '' : m[3]) + '</u>') + '</div><span class="sc-lbl" data-i18n="' + m[0] + '"></span></div>').join('') + '</div>' +
    '<div class="sc-spark"><canvas aria-hidden="true"></canvas><span class="pill sc-flag"></span></div>' +
    '<div class="sc-foot"><span class="sc-fx"></span><span class="sc-thr"><span class="mono sc-sp">' + s.thr + ' —</span><button type="button" class="btn btn-sm" data-calib="' + s.thr + '" data-i18n="cb.btn"></button></span></div></article>';
}
function renderGrid() {
  const grid = $('sensorGrid'); if (!grid) return;
  if (!cards.length) {
    grid.innerHTML = SENS.map(cardHTML).join(''); I18N_apply(grid);
    cards = qa('.sc', grid).map((el, i) => ({ el, s: SENS[i], vals: [], v: qa('.sc-val .v', el), val: qa('.sc-val', el), fx: el.querySelector('.sc-fx'), sp: el.querySelector('.sc-sp'), flag: el.querySelector('.sc-flag'), cv: el.querySelector('canvas'), rng: null, st: 'ok', txt: [], fl: '' }));
    cards.forEach(c => { c.box = c.cv.parentElement; });
    if (g.ResizeObserver) { const ro = new ResizeObserver(es => es.forEach(en => { const c = cards.find(x => x.box === en.target); if (c) fit(c.cv); })); cards.forEach(c => ro.observe(c.box)); }
    cards.forEach(c => fit(c.cv));
  }
  states('grid'); applyGridFilter(); updateCards(0, true);
}
function fit(cv) {
  const r = cv.parentElement.getBoundingClientRect(); if (r.width < 8) return;
  cv._d = Math.min(2, g.devicePixelRatio || 1); cv._w = r.width; cv._h = r.height; cv.width = Math.round(r.width * cv._d); cv.height = Math.round(r.height * cv._d);
}
function I18N_apply(root) { g.I18N.apply(root); }
function states(name) {
  const box = D.querySelector('.states[data-for="' + name + '"]'); if (!box) return;
  if (!box.firstChild) box.innerHTML = '<div data-s="loading"><span class="spin"></span><span data-i18n="st.loading"></span></div><div data-s="empty"><b>∅</b><span data-i18n="st.empty"></span></div><div data-s="offline"><b>!</b><span data-i18n="st.offline"></span><button type="button" class="btn btn-sm" data-open="hardware"><svg class="ico"><use href="#i-chip"/></svg><span data-i18n="hw.connect"></span></button></div><div data-s="error"><b>×</b><span data-i18n="st.error"></span></div>';
  I18N_apply(box);
}
function applyGridFilter() {
  const q = gridFilter.q.trim().toLowerCase(); let n = 0;
  cards.forEach(c => {
    const ok = (gridFilter.tag === 'all' || (gridFilter.tag === 'anomaly' ? c.st !== 'ok' : c.s.tag === gridFilter.tag)) && (!q || (c.s.id + ' ' + T('sd.' + c.s.id) + ' ' + T('tag.' + c.s.tag)).toLowerCase().indexOf(q) >= 0);
    c.el.hidden = !ok; if (ok) n++;
  });
  const v = $('view-grid'); if (v) v.dataset.state = !PN().isRunning() || PN().source() === 'none' ? 'offline' : n ? 'ok' : 'empty';
}

/* значения карточек: плавное скольжение к целевым (60 FPS), текст обновляется только при изменении; чего нет в данных — «—» */
function updateCards(dt, force) {
  const S = PN().state(), thr = ST().thr.all(), k = force ? 1 : 1 - Math.exp(-dt / 0.16), fxOn = !!ST().get('fx'), none = S.source === 'none';
  cards.forEach(c => {
    c.s.m.forEach((m, i) => {
      if (none || (m[5] && S.have[m[5]] === false)) {                                    // нет данных от оборудования
        c.vals[i] = null; if (c.txt[i] !== '—') { c.txt[i] = '—'; c.v[i].textContent = '—'; }
        c.val[i].className = 'sc-val' + (m[2] === 'txt' ? ' st' : '') + ' off'; c.val[i].dataset.c = ''; return;
      }
      if (m[2] === 'txt') { const t = m[1](S); if (c.txt[i] !== t) { c.txt[i] = t; c.v[i].textContent = t; } const cl = m[4] ? m[4](S) : 'ok'; c.val[i].className = 'sc-val st ' + (cl === 'ok' ? '' : cl); return; }
      if (c.txt[i] === '—') { c.txt[i] = null; c.val[i].classList.remove('off'); }
      const tg = +m[1](S); c.vals[i] = c.vals[i] == null ? tg : c.vals[i] + (tg - c.vals[i]) * k;
      setT(c.v[i], fx(c.vals[i], m[2])); const cl = m[4] ? m[4](S) : ''; if (c.val[i].dataset.c !== cl) { c.val[i].dataset.c = cl; c.val[i].classList.toggle('hot', cl === 'hot'); }
    });
    const st = none ? 'off' : (S.status[c.s.id] || 'ok'); if (c.st !== st) { c.st = st; c.el.dataset.st = st; if (gridFilter.tag === 'anomaly') applyGridFilter(); }
    c.el.dataset.off = st === 'off' || (c.s.id === 'INA219-CUR-01' && !S.link.ina && S.source === 'sim') ? '1' : '0';
    const sp = THR_OF[c.s.id] ? thr[c.s.thr] : 0; setT(c.sp, c.s.thr + ' ' + ST().thr.fmt(c.s.thr, sp) + ' ' + ST().THR[c.s.thr].unit);
    c.fx.hidden = !fxOn || st === 'off'; if (fxOn && st !== 'off') setT(c.fx, c.s.fx(S));
    const f = st === 'off' ? ['off', 'OFFLINE'] : c.s.flag(S), key = f ? f[0] + '|' + f[1] : ''; if (c.fl !== key) { c.fl = key; if (f) { c.flag.className = 'pill sc-flag on ' + (f[0] === 'off' ? 'off' : 'pill-' + f[0]); c.flag.textContent = f[1]; } else c.flag.className = 'pill sc-flag'; }   // без флага все модификаторы (в т.ч. off) снимаются
  });
}

/* ---------- спарклайн: плавная лента 60 с, градиент, пунктирная уставка ---------- */
const WIN = 60000;
function spark(cv, o) {
  const w = cv._w, h = cv._h; if (!w || !h) return;
  const s = PN().series(o.ser), n = s.t.length;
  if (n < 2) { if (!cv._blank) { const x0 = cv.getContext('2d'); x0.setTransform(1, 0, 0, 1, 0, 0); x0.clearRect(0, 0, cv.width, cv.height); cv._blank = true; } return; }   // нет данных: лента пустая
  cv._blank = false;
  const x = cv.getContext('2d'), d = cv._d, P = ST().palette(), now = Date.now(), t0 = now - WIN, S = PN().state();
  x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h);
  let i0 = 0; while (i0 < n - 1 && s.t[i0 + 1] < t0) i0++;
  const showRaw = !!(o.raw && S.guard.active); let lo = 1e18, hi = -1e18;
  for (let i = i0; i < n; i++) { const v = s.v[i]; if (v < lo) lo = v; if (v > hi) hi = v; if (showRaw) { const r = s.r[i]; if (r < lo) lo = r; if (r > hi) hi = r; } }
  const span = Math.max(hi - lo, o.ms), c = (hi + lo) / 2; let tl = c - span * 0.62, th = c + span * 0.62;
  if (Math.abs(o.sp - c) < span * 3.4) { tl = Math.min(tl, o.sp - span * 0.12); th = Math.max(th, o.sp + span * 0.12); }
  const rg = o.rng || (o.rng = { lo: tl, hi: th }), a = o.first ? 1 : 1 - Math.pow(0.002, o.dt || 0.016);
  rg.lo += (tl - rg.lo) * a; rg.hi += (th - rg.hi) * a;
  const pad = 7, yy = v => h - pad - (v - rg.lo) / (rg.hi - rg.lo) * (h - pad * 2), xx = t => (t - t0) / WIN * w;
  const col = o.st === 'err' ? P.err : o.st === 'warn' ? P.warn : P.acc;
  const pts = [], stride = Math.max(1, Math.floor((n - i0) / (w * 0.8)));
  for (let i = i0; i < n; i += stride) pts.push([xx(s.t[i]), yy(s.v[i])]);
  pts.push([w, yy(s.v[n - 1])]);
  /* уставка */
  if (o.sp != null && isFinite(o.sp)) {
    const inRange = o.sp >= rg.lo && o.sp <= rg.hi, ys = inRange ? yy(o.sp) : (o.sp > rg.hi ? 5 : h - 5);
    x.save(); x.setLineDash([5, 4]); x.lineWidth = 1; x.strokeStyle = ST().rgba(P.warn, 0.85); x.beginPath(); x.moveTo(0, ys); x.lineTo(w, ys); x.stroke(); x.restore();
    x.font = '500 10px ' + P.mono; x.fillStyle = ST().rgba(P.warn, 0.95); x.textAlign = 'left'; x.textBaseline = ys < h / 2 ? 'top' : 'bottom';
    x.fillText((inRange ? '' : o.sp > rg.hi ? '▲ ' : '▼ ') + o.spT, 2, ys + (ys < h / 2 ? 3 : -3));
  }
  /* сырой сигнал при подавленной помехе */
  if (showRaw) {
    x.save(); x.setLineDash([2, 3]); x.lineWidth = 1; x.strokeStyle = ST().rgba(P.err, 0.7); x.beginPath(); let first = true;
    for (let i = i0; i < n; i += stride) { const px = xx(s.t[i]), py = yy(s.r[i]); if (first) { x.moveTo(px, py); first = false; } else x.lineTo(px, py); }
    x.stroke(); x.restore();
  }
  /* градиент и линия */
  const path = () => { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length - 1; i++) { const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2; x.quadraticCurveTo(pts[i][0], pts[i][1], mx, my); } x.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]); };
  path(); x.lineTo(w, h); x.lineTo(pts[0][0], h); x.closePath();
  const gr = x.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, ST().rgba(col, P.light ? 0.26 : 0.3)); gr.addColorStop(1, ST().rgba(col, 0)); x.fillStyle = gr; x.fill();
  path(); x.lineWidth = 1.6; x.lineJoin = 'round'; x.lineCap = 'round'; x.strokeStyle = col; x.stroke();
  const lx = w - 1, ly = pts[pts.length - 1][1], pr = 3 + (g.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : (Math.sin(now / 340) + 1) * 1.6);
  x.fillStyle = ST().rgba(col, 0.2); x.beginPath(); x.arc(lx - 3, ly, pr + 2, 0, 6.2832); x.fill(); x.fillStyle = col; x.beginPath(); x.arc(lx - 3, ly, 2.6, 0, 6.2832); x.fill();
  o.first = false; draws++;
}
function drawCards(dt) {
  const thr = ST().thr.all(), S = PN().state();
  cards.forEach(c => { if (c.el.hidden) return; const th = ST().THR[c.s.thr]; c.o = c.o || { first: true, ser: c.s.ser, ms: c.s.ms, raw: c.s.raw }; c.o.sp = thr[c.s.thr]; c.o.spT = ST().thr.fmt(c.s.thr, c.o.sp); c.o.st = S.status[c.s.id] || 'ok'; c.o.rng = c.o.rng || null; c.o.dt = dt; spark(c.cv, c.o); });
}

/* ======================= ВЕРХНЯЯ ПАНЕЛЬ, ТРЕВОГИ ======================= */
function onSim(S) {
  const thr = ST().thr.all(), H = S.have, off = S.source === 'none', num = (ok, v, d) => (ok ? fx(v, d) : '—');
  setT($('tU'), num(H.U, S.mU, 1)); setT($('tI'), num(H.I, S.mI, 0)); setT($('tT'), num(H.T, S.T, 1)); setT($('tRul'), H.rul ? g.I18N.dur(S.rul) : '—'); setT($('mU'), num(H.U, S.mU, 1)); setT($('mT'), num(H.T, S.T, 1));
  [['tU', H.U], ['tI', H.I], ['tT', H.T], ['tRul', H.rul]].forEach(a => $(a[0]).classList.toggle('off', !a[1]));
  const hot = !!H.T && S.T >= thr.T_max * 0.9; $('tT').classList.toggle('hot', hot); const tp = $('mTp'); if (tp) tp.classList.toggle('hot', hot);
  const sl = off ? '—' : T('src.' + S.src), ss = off ? 'off' : (SRC_S[S.src] || 'ok'); setT($('tSrc'), sl); setT($('mSrc'), sl); $('tSrcBox').dataset.s = ss; $('mSrc').dataset.s = ss;
  const cs = $('coreStatus'); if (cs) cs.dataset.s = off ? 'off' : S.alarm.active ? 'err' : S.guard.active ? 'warn' : S.source === 'sim' ? 'sim' : 'ok';
  alarmUI(S); if ((++simTick & 3) === 0) { if (view === 'grid') applyGridFilter(); } updateInspector(S);
}
function alarmUI(S) {
  const A = S.alarm, el = $('alarm'); if (!el) return; const show = A.active && !A.acked;
  if (!show) { if (!el.hidden) el.hidden = true; return; }
  const k = A.kind; el.dataset.k = k === 'false' ? 'warn' : 'err';
  setT($('alarmTitle'), T('al.' + k + '.t')); setT($('alarmMsg'), T('al.' + k + '.m', { t: fx(S.T, 1), rul: g.I18N.dur(S.rul), src: T('src.' + S.src), soc: S.have.soc ? Math.round(S.soc) : '—' }));
  if (el.hidden) el.hidden = false;
}

/* ======================= ИНСПЕКТОР ======================= */
let insp = null;                                                               // {kind:'sensor'|'node', id, rows:[], o}
/* ручной пуск / останов ДГУ: у узла «ДГУ» и в инспекторе буферной батареи LTO (узел графа lto и карточка LTO-BAT-BUF). Право CAN_SWITCH_RELAY проверяет renderActs и ещё раз inspAction */
const DGU_ACTS = [['dgu.start', 'in.dgustart', 'CAN_SWITCH_RELAY', S => S.dgu === 'standby'], ['dgu.stop', 'in.dgustop', 'CAN_SWITCH_RELAY', S => S.dgu !== 'standby']];
const NODE = {
  in1: { t: 'node.in1', d: 'nd.in1', kv: [['kv.volt', S => fx(S.mU, 1) + ' ' + T('u.kv')], ['kv.state', S => (S.in1 === 'closed' ? (PN().isLive() ? T('sd.load') : T('sd.off')) : T('sd.open')), S => (S.in1 === 'closed' && PN().isLive() ? 'ok' : 'warn')], ['kv.cur', S => fx(S.mI, 0) + ' ' + T('u.a')]], acts: [] },
  in2: { t: 'node.in2', d: 'nd.in2', kv: [['kv.volt', S => fx(S.U, 1) + ' ' + T('u.kv')], ['kv.state', S => (PN().isLive() ? (S.in1 === 'open' ? T('sd.load') : T('sd.standby')) : T('sd.off')), S => (S.in1 === 'open' ? 'warn' : 'ok')]], acts: [] },
  ats: { t: 'node.ats', d: 'nd.ats', kv: [['kv.pos', S => (S.ats === 'closed' ? T('sd.closed') : T('sd.open')), S => (S.ats === 'closed' ? 'warn' : 'ok')], ['kv.src', S => T('src.' + S.src)], ['kv.rulmin', S => '≤ ' + ((ST().plugins.get('ATS-AUTO-TRANSFER') || { params: {} }).params.rul_min || 15) + ' ' + T('u.min')]],
    fx: ['RUL ≤ RUL_min → ATS', 'ΣI = 0'], acts: [['transfer', 'in.transfer', 'CAN_SWITCH_RELAY', S => S.ats === 'open' && S.in1 === 'closed'], ['return', 'in.return', 'CAN_SWITCH_RELAY', S => S.ats === 'closed' || S.in1 === 'open']] },
  bus1: { t: 'node.bus1', d: 'nd.bus', kv: [['kv.volt', S => fx(S.mU, 1) + ' ' + T('u.kv')], ['kv.cur', S => fx(S.mI, 0) + ' ' + T('u.a')], ['kv.pow', S => fx(S.mS, 1) + ' MVA']], fx: ['S = √3·U·I'], acts: [] },
  bus2: { t: 'node.bus2', d: 'nd.bus', kv: [['kv.volt', S => fx(S.U, 1) + ' ' + T('u.kv')], ['kv.state', S => (PN().isLive() ? T('sd.standby') : T('sd.off'))]], acts: [] },
  joint: { t: 'node.joint', d: 'nd.joint', sensor: 'MLX90614-IR-01', kv: [['kv.t', S => fx(S.T, 1) + ' °C', S => S.status['MLX90614-IR-01']], ['kv.rk', S => fx(S.Rk, 1) + ' µΩ', S => (S.Rk > 40 ? 'err' : '')], ['kv.f', S => fx(S.F, 1) + ' kN'], ['kv.p', S => fx(S.P, 1) + ' ' + T('u.w')], ['kv.rul', S => g.I18N.dur(S.rul), S => (S.rul < 60 ? 'err' : S.rul < 600 ? 'warn' : '')]],
    fx: ['R_k = K / √F · film', 'ΔP = I² · R_k', 'RUL = RUL₀ · exp(−c · (R_k/R₀ − 1))', 'T → T_ss = T_amb + ΔT·(I/I₀)²'], acts: [['calib:T_max', 'cb.btn', 'CAN_EDIT_PINN']] },
  s_ir: { sensor: 'MLX90614-IR-01' }, s_cur: { sensor: 'INA219-CUR-01' }, s_vib: { sensor: 'MPU6050-VIB-01' }, lto: { sensor: 'LTO-BAT-BUF', extra: true },
  core: { t: 'node.core', d: 'nd.core', kv: [['kv.guard', S => (S.guard.active ? 'SPOOF FILTERED' : T('sd.standby')), S => (S.guard.active ? 'warn' : 'ok')], ['kv.traw', S => fx(S.Traw, 1) + ' °C', S => (S.guard.active ? 'warn' : '')], ['kv.test', S => fx(S.guard.est, 1) + ' °C'], ['kv.plug', () => ST().plugins.list().filter(p => p.on).length + ' / ' + ST().plugins.list().length]],
    fx: ['|T_ir − T_phys| > 6 °C ∧ ΔI = 0 → SPOOF', 'ΣI_in = ΣI_out'], acts: [['ack', 'al.ack', 'CAN_SWITCH_RELAY', S => S.alarm.active && !S.alarm.acked]] },
  dgu: { t: 'node.dgu', d: 'nd.dgu', kv: [['kv.state', S => T('sd.' + S.dgu), S => (S.dgu === 'active' ? 'warn' : '')], ['kv.soc', S => Math.round(S.soc) + ' %']], acts: DGU_ACTS }
};
const HAVE_OF = { 'kv.volt': 'U', 'kv.cur': 'I', 'kv.pow': 'S', 'kv.t': 'T', 'kv.rk': 'Rk', 'kv.f': 'F', 'kv.p': 'Rk', 'kv.rul': 'rul', 'kv.soc': 'soc', 'kv.traw': 'T', 'kv.test': 'T',
  'sc.l.temp': 'T', 'sc.l.rk': 'Rk', 'sc.l.force': 'F', 'sc.l.cur': 'I', 'sc.l.volt': 'U', 'sc.l.pow': 'S', 'sc.l.freq': 'freq', 'sc.l.acc': 'acc', 'sc.l.vdc': 'vdc', 'sc.l.soc': 'soc' };
const KEEP_OFFLINE = { 'kv.plug': 1, 'kv.setp': 1, 'kv.rulmin': 1 };
function sensRows(sid) {
  const s = SBY[sid];
  return { t: sid, d: 'sd.' + sid, sensor: sid, kv: s.m.map(m => [m[0], S => (m[2] === 'txt' ? m[1](S) : fx(m[1](S), m[2]) + ' ' + (/^u\./.test(m[3]) ? T(m[3]) : m[3])), S => (m[2] === 'txt' ? (m[4] ? m[4](S) : '') : '')]).concat([['kv.setp', () => s.thr + ' = ' + ST().thr.fmt(s.thr, ST().thr.get(s.thr)) + ' ' + ST().THR[s.thr].unit]]),
    fx: ({ 'MLX90614-IR-01': ['R_k = K / √F · film', 'ΔP = I² · R_k'], 'INA219-CUR-01': ['S = √3 · U · I / 1000', 'ΣI = 0 (Kirchhoff)'], 'MPU6050-VIB-01': ['a_rms = √(Σa² / N)'], 'LTO-BAT-BUF': ['SoC = Q / Q₀ · 100 %', 'T_LTO ≥ −55 °C'] })[sid], acts: [['calib:' + s.thr, 'cb.btn', 'CAN_EDIT_PINN']].concat(sid === 'LTO-BAT-BUF' ? DGU_ACTS : []) };
}
function defOf(t) {
  if (t.kind === 'sensor') return sensRows(t.id);
  const n = NODE[t.id]; if (!n) return null;
  if (n.sensor && !n.kv) return sensRows(n.sensor);
  if (n.sensor && n.kv) return Object.assign({}, n, { sensor: n.sensor });
  return n;
}
function inspect(target) {
  const t = typeof target === 'string' ? { kind: 'node', id: target } : target, def = defOf(t); if (!def) return;
  const S = PN().state(), sid = def.sensor || (t.kind === 'sensor' ? t.id : null);
  insp = { t, def, sid, o: { first: true, ser: sid ? SBY[sid].ser : '', ms: sid ? SBY[sid].ms : 1, raw: sid && SBY[sid].raw }, rows: [] };
  const body = $('inspBody');
  body.innerHTML = '<div class="in-id"><div class="in-t"><b' + (HINT_OF[t.id] ? ' data-hint="' + HINT_OF[t.id] + '"' : '') + '>' + esc(def.t.indexOf('node.') === 0 ? T(def.t) : def.t) + '</b></div><span>' + esc(T(def.d)) + '</span><div class="in-row" id="inPills"></div></div>' +
    '<div class="in-sec"><h4 data-i18n="insp.live"></h4><div class="in-kv" id="inKv">' + def.kv.map(r => '<div><span data-i18n="' + r[0] + '"></span><b></b></div>').join('') + '</div></div>' +
    (sid ? '<div class="in-sec"><div class="sc-spark" id="inSpark" style="height:96px"><canvas aria-hidden="true"></canvas></div></div>' : '') +
    (def.fx ? '<div class="in-sec"><h4 data-i18n="insp.phys"></h4><div class="in-fx">' + def.fx.map(f => '<span>' + esc(f) + '</span>').join('') + '</div></div>' : '') +
    '<div class="in-sec" id="inCtl"><h4 data-i18n="insp.ctl"></h4><div class="in-acts" id="inActs"></div><p class="in-note" id="inNote"></p></div>';
  I18N_apply(body); insp.rows = qa('#inKv > div > b', body); insp.cv = sid ? body.querySelector('canvas') : null; if (insp.cv) fit(insp.cv);
  renderActs(); updateInspector(S, true);
  const el = $('insp'); el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); $('inspTitle').textContent = T('insp.title');
  qa('.sc[data-sel="1"]').forEach(c => { c.dataset.sel = '0'; }); if (t.kind === 'sensor') { const c = cards.find(x => x.s.id === t.id); if (c) c.el.dataset.sel = '1'; }
  if (t.kind === 'node' && g.ObsidianGraph) g.ObsidianGraph.select(t.id);
}
function renderActs() {
  if (!insp) return; const S = PN().state(), box = $('inActs'), notes = []; let html = '';
  (insp.def.acts || []).forEach(a => {
    if (a[3] && !a[3](S)) return; const ok = !a[2] || can(a[2]); if (!ok && notes.indexOf(a[2]) < 0) notes.push(a[2]);
    html += '<button type="button" class="btn' + (a[0] === 'transfer' || a[0] === 'dgu.start' ? ' btn-pri' : '') + '" data-act="' + a[0] + '"' + (ok ? '' : ' disabled') + '>' + ico(a[0].indexOf('calib') === 0 ? 'sliders' : a[0] === 'ack' ? 'check' : a[0].indexOf('dgu') === 0 ? 'power' : 'reset') + '<span data-i18n="' + a[1] + '"></span></button>';
  });
  (g.PluginEffects ? g.PluginEffects.passportActs() : []).forEach(a => { html += '<button type="button" class="btn" data-act="' + a[0] + '">' + ico('download') + '<span data-i18n="' + a[1] + '"></span></button>'; });
  box.innerHTML = html; I18N_apply(box); $('inCtl').hidden = !html;
  setT($('inNote'), notes.length ? T('perm.denied', { perm: notes[0] }) : '');
}
/* строка инспектора «нет данных»: источник отключён или датчик этой величины не присылает */
const kvOff = (r, S) => !KEEP_OFFLINE[r[0]] && (S.source === 'none' || (HAVE_OF[r[0]] && S.have[HAVE_OF[r[0]]] === false));
/* снимок открытого инспектора для выгрузки паспорта (plugin-effects.js): подписи и значения ровно такие, как на экране, недоступные величины — «—» */
function passport() {
  if (!insp) return null; const S = PN().state(), d = insp.def;
  return { id: insp.t.id, kind: insp.t.kind, title: d.t.indexOf('node.') === 0 ? T(d.t) : d.t, desc: T(d.d), rows: d.kv.map(r => [T(r[0]), kvOff(r, S) ? '—' : String(r[1](S))]), fx: (d.fx || []).slice() };
}
function updateInspector(S, force) {
  if (!insp) return; const d = insp.def;
  d.kv.forEach((r, i) => {
    const b = insp.rows[i]; if (!b) return;
    if (kvOff(r, S)) { setT(b, '—'); if (b.dataset.c !== 'off') { b.dataset.c = 'off'; b.className = 'off'; } return; }
    setT(b, r[1](S)); const c = r[2] ? r[2](S) : ''; if (b.dataset.c !== c) { b.dataset.c = c; b.className = c || ''; }
  });
  const pills = $('inPills'); if (pills) {
    const st = S.source === 'none' ? 'off' : insp.sid ? (S.status[insp.sid] || 'ok') : (insp.t.id === 'joint' ? (S.status['MLX90614-IR-01'] || 'ok') : insp.t.id === 'core' ? (S.guard.active ? 'warn' : 'ok') : 'ok');
    const key = st + (insp.sid ? '|' + SBY[insp.sid].tag : '');
    if (pills.dataset.k !== key + g.I18N.get()) { pills.dataset.k = key + g.I18N.get(); pills.innerHTML = '<span class="pill' + (st === 'off' ? '' : ' pill-' + st) + '">' + esc(stT(st)) + '</span>' + (insp.sid ? '<span class="pill">' + esc(T('tag.' + SBY[insp.sid].tag)) + '</span>' : ''); }
  }
  if (force || (simTick & 7) === 0) renderActs();
}
function closeInspector() {
  const el = $('insp'); if (!el) return; el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); insp = null;
  qa('.sc[data-sel="1"]').forEach(c => { c.dataset.sel = '0'; }); if (g.ObsidianGraph) g.ObsidianGraph.select(null);
}
async function passportExport(kind) {                                                                           // паспорт выбранного узла: .xlsx (EXPORT-XLSX-PDF) или файл для nanoCAD (NANOCAD-PASSPORT)
  const r = await g.PluginEffects.passport(kind, passport());
  if (r.ok) toast('ok', T('px.done'), r.name); else toast('err', T('px.fail'), T('px.fail.' + r.reason));
}
function inspAction(a) {
  const S = PN().state();
  if (a.indexOf('calib:') === 0) return openCalibration(a.slice(6));
  if (a.indexOf('pass:') === 0) return passportExport(a.slice(5));
  const need = { transfer: 'CAN_SWITCH_RELAY', return: 'CAN_SWITCH_RELAY', 'dgu.start': 'CAN_SWITCH_RELAY', 'dgu.stop': 'CAN_SWITCH_RELAY', ack: 'CAN_SWITCH_RELAY' }[a];
  if (need && !can(need)) return toast('err', T('perm.t'), T('perm.denied', { perm: need }));
  if (a === 'ack') ackAlarm();
  else { const r = PN().act(a); if (!r.ok) toast('warn', T('act.fail'), T(r.reason === 'OFFLINE' ? 'act.offline' : 'act.state')); }      // журнал пишет мост событий (ведущая вкладка, автор — по токену команды)
  renderActs(); updateInspector(S, true);
}
function ackAlarm() {
  const S = PN().state(); if (!S.alarm.active || S.alarm.acked) return; const kind = S.alarm.kind;
  if (PN().ack()) { ST().log({ cat: 'PINN', k: 'ev.alarm.ack', p: { kind }, node: kind === 'blackout' ? 'SUBSTATION' : 'A-1', old: 'ALARM', nw: 'ACK' }); toast('ok', T('al.acked'), T('al.' + kind + '.t')); }
}

/* ======================= КАЛИБРОВКА УСТАВКИ ======================= */
let calKey = '';
function openCalibration(key) {
  const th = ST().THR[key]; if (!th) return; calKey = key;
  const cur = ST().thr.get(key); $('cbSensor').textContent = th.sensor + ' · ' + key; $('cbName').textContent = T('thr.' + key);
  $('cbCur').textContent = ST().thr.fmt(key, cur); $('cbUnit').textContent = th.unit; const inp = $('cbInput'); inp.value = ST().thr.fmt(key, cur); inp.step = th.dec ? String(Math.pow(10, -th.dec)) : '1';
  $('cbRange').textContent = T('cb.range', { min: th.min, max: th.max, unit: th.unit }); $('cbErr').textContent = '';
  const ok = can('CAN_EDIT_PINN'); $('cbPerm').hidden = ok; inp.disabled = !ok; $('cbApply').disabled = !ok;
  if (g.AppShell) g.AppShell.openWnd('mCalib', ok ? inp : null);
}
function applyCalibration(ev) {
  ev.preventDefault(); const key = calKey, th = ST().THR[key]; if (!th) return;
  if (!can('CAN_EDIT_PINN')) { $('cbErr').textContent = T('perm.denied', { perm: 'CAN_EDIT_PINN' }); return; }
  const raw = $('cbInput').value.replace(',', '.'), v = raw.trim() === '' ? NaN : +raw, r = ST().thr.set(key, v);
  if (!r.ok) { $('cbErr').textContent = r.reason === 'RANGE' ? T('cb.err.range', { min: th.min, max: th.max, unit: th.unit }) : T('cb.err.num'); return; }
  if (r.old === r.value) { g.AppShell.closeWnd('mCalib'); return; }
  const fmt = x => ST().thr.fmt(key, x) + ' ' + th.unit;
  ST().log({ cat: 'THRESHOLD', k: 'ev.setpoint', p: { name: key }, node: th.sensor, old: fmt(r.old), nw: fmt(r.value), undo: { kind: 'setpoint', data: { key, value: r.old } } });
  g.AppShell.closeWnd('mCalib'); toast('ok', T('cb.done'), key + ': ' + fmt(r.old) + ' → ' + fmt(r.value));
}

/* ======================= ЖУРНАЛ АУДИТА ======================= */
const AU = { period: '30d', from: NaN, to: NaN, user: '', type: '', sec: 'all', sort: 'ts', dir: -1, limit: 250 };      // ЭТАП 5: sec — подраздел журнала (all | users | sensors | pinn | system)
const tok = v => ST().audit.tok(v), evText = e => ST().audit.text(e);                                           // тексты записи «как на экране» — общие с выгрузками (.csv / .xlsx / печать): Store.audit
const sev = e => (/^ev\.(alarm\.(heat|false|blackout)|blackout)$/.test(e.k) ? 'err' : e.cat === 'CRASH_TEST' ? (e.nw === 'PASS' ? 'ok' : 'err') : /^ev\.(ats|dgu|spoof|ekf\.on|alarm|plugin\.(alarm|error)|hw\.off)/.test(e.k) || e.cat === 'ROLLBACK' ? 'warn' : e.cat === 'THRESHOLD' || e.cat === 'RBAC' || e.cat === 'SENSOR' || e.cat === 'PINN_TRAIN' ? 'acc' : '');
/* записи за выбранный период, сотрудника и тип события — БЕЗ фильтра по подразделу: по этому набору считаются счётчики подразделов (их сумма = «Все») */
function auditBase() {
  const now = Date.now(); let L = ST().audit.list().slice();
  if (AU.period === '24h') L = L.filter(e => e.ts >= now - 864e5); else if (AU.period === '30d') L = L.filter(e => e.ts >= now - 30 * 864e5);
  else if (AU.period === 'custom') L = L.filter(e => (isNaN(AU.from) || e.ts >= AU.from) && (isNaN(AU.to) || e.ts <= AU.to + 59999));
  if (AU.user) L = L.filter(e => e.userId === AU.user); if (AU.type) L = L.filter(e => e.cat === AU.type);
  return L;
}
/* таблица и экспорт .CSV: основа + подраздел + сортировка по колонке */
function auditRows() {
  let L = auditBase(); if (AU.sec !== 'all') L = L.filter(e => ST().audit.section(e) === AU.sec);
  const d = AU.dir, num = e => +String(e.id).replace(/\D/g, '');
  const key = { tx: e => num(e), ts: e => e.ts, user: e => whoName(e).toLowerCase(), cat: e => T('cat.' + e.cat).toLowerCase(), ev: e => evText(e).toLowerCase() }[AU.sort] || (e => e.ts);
  L.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * d || (b.ts - a.ts); });
  return L;
}
function auditRow(e) {
  const rb = e.undo && !e.rb, okp = can('CAN_ROLLBACK_LOGS'), chg = e.old && e.nw ? esc(tok(e.old)) + '<i>→</i>' + esc(tok(e.nw)) : (e.nw || e.old) ? esc(tok(e.nw || e.old)) : '—', s = sev(e);
  const act = e.rb ? '<span class="pill pill-warn">' + esc(T('a.rolled')) + '</span>' : rb ? '<button type="button" class="btn btn-sm" data-rb="' + esc(e.id) + '"' + (okp ? '' : ' disabled title="' + esc(T('perm.denied', { perm: 'CAN_ROLLBACK_LOGS' })) + '"') + '>' + ico('undo') + '<span>' + esc(T('a.rb')) + '</span></button>' : '';
  return '<tr data-id="' + esc(e.id) + '"' + (e.rb ? ' class="rb"' : '') + '><td class="au-tx" data-c="tx">' + esc(e.id) + '</td><td class="au-ts" data-c="ts">' + esc(ST().fmtDT(e.ts)) + '</td>' +
    '<td data-c="who"><div class="au-who"><b>' + esc(whoName(e)) + '</b><span>' + esc(T('role.' + e.role)) + '</span></div></td>' +
    '<td data-c="cat"><span class="pill au-cat' + (s ? ' pill-' + s : '') + '">' + esc(T('cat.' + e.cat)) + '</span></td>' +
    '<td data-c="ev"><div class="au-ev"><b>' + esc(evText(e)) + '</b><span>' + esc(tok(e.node)) + '</span></div></td><td class="au-chg" data-c="chg">' + chg + '</td><td class="au-act" data-c="act">' + act + '</td></tr>';
}
/* счётчики подразделов: «живые» — пересчитываются при любом событии журнала, в том числе записанном другой вкладкой (Store.sync → abai:audit {remote}) */
function paintSections() {
  const box = $('auditSections'); if (!box) return null; const c = ST().audit.counts(auditBase());
  qa('.au-tab', box).forEach(b => {
    const k = b.dataset.sec, n = c[k] || 0, em = b.querySelector('.au-n'), on = k === AU.sec;
    b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; b.dataset.z = n ? '0' : '1';
    if (em) { const t = String(n), had = em.dataset.v !== undefined; if (em.dataset.v !== t) { em.dataset.v = t; em.textContent = t; if (had) { em.classList.remove('bump'); void em.offsetWidth; em.classList.add('bump'); } } }
  });
  return c;
}
/* список «Тип события» показывает только категории выбранного подраздела; если выбранный тип в подраздел не входит — фильтр типа сбрасывается */
function syncTypeOptions() {
  const sel = $('auditType'); if (!sel) return; const SEC = ST().audit.SECTIONS, list = AU.sec === 'all' ? null : SEC[AU.sec] || [];
  Array.from(sel.options).forEach(o => { const hide = !!(o.value && list && list.indexOf(o.value) < 0); o.hidden = hide; o.disabled = hide; });
  if (AU.type && list && list.indexOf(AU.type) < 0) AU.type = ''; sel.value = AU.type;
  if (g.UISelect) g.UISelect.sync(sel);                                                                          // кнопка списка показывает значение, выставленное кодом
}
function renderAudit() {
  const body = $('auditBody'); if (!body) return;
  syncTypeOptions(); paintSections();
  const L = auditRows(), all = ST().audit.count(); body.innerHTML = L.slice(0, AU.limit).map(auditRow).join('');
  $('view-audit').dataset.state = L.length ? 'ok' : 'empty'; states('audit');
  const f = $('auditFoot'); f.textContent = AU.sec === 'all' ? T('a.foot', { n: Math.min(L.length, AU.limit), m: L.length, all }) : T('a.foot.sec', { n: Math.min(L.length, AU.limit), m: L.length, all, sec: T('a.sec.' + AU.sec) }); setT($('cAudit'), String(all));
  qa('#auditTable th[data-sort]').forEach(th => { const on = th.dataset.sort === AU.sort; if (on) th.dataset.dir = AU.dir; else delete th.dataset.dir; const a = th.querySelector('.arr'); if (a) a.textContent = on && AU.dir > 0 ? '↑' : '↓'; });
  qa('#auditPeriod button').forEach(b => b.classList.toggle('on', b.dataset.p === AU.period)); $('auditRange').classList.toggle('on', AU.period === 'custom');
  const ex = g.PluginEffects ? g.PluginEffects.exportOpts() : {}, bx = $('auditXlsx'), bp = $('auditPdf');           // кнопки .XLSX и PDF есть, только пока включён плагин EXPORT-XLSX-PDF (общий для всех устройств)
  if (bx) bx.hidden = !ex.xlsx; if (bp) bp.hidden = !ex.pdf;
}
/* список «Сотрудник»: все учётные записи + авторы записей журнала, которых в справочнике нет (например, PINN-Core). Не перерисовывается, если состав не изменился */
function fillAuditUsers() {
  const sel = $('auditUser'); if (!sel) return; const cur = AU.user, seen = {}, opts = [['', T('a.allUsers')]];
  DB().list().forEach(u => { seen[u.id] = 1; opts.push([u.id, fio(u)]); }); ST().audit.list().forEach(e => { if (!seen[e.userId]) { seen[e.userId] = 1; opts.push([e.userId, whoName(e)]); } });
  const sig = opts.map(o => o[0] + '\u0002' + o[1]).join('\u0003');
  if (sel.dataset.sig !== sig) { sel.dataset.sig = sig; sel.innerHTML = opts.map(o => '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>').join(''); }
  if (cur && !seen[cur]) AU.user = '';                                                                          // выбранного сотрудника больше нет в справочнике — фильтр сбрасывается
  sel.value = AU.user; if (g.UISelect) g.UISelect.sync(sel);
}
function fio(u) { return u.role === 'jury' ? T('name.jury') : u.fio; }
function auditFilter(o) {
  Object.assign(AU, o || {}); if (o && ('from' in o || 'to' in o)) AU.period = AU.period;
  if (ST().audit.SECTION_IDS.indexOf(AU.sec) < 0) AU.sec = 'all';                                                   // неизвестный подраздел → «Все»
  renderAudit();
}
function rollback(id) {
  const r = ST().audit.rollback(id);
  if (r.ok) { toast('ok', T('a.rbdone'), id); renderAudit(); renderPlugins(); updateCards(0, true); if (g.AppShell && g.AppShell.refreshAccess) g.AppShell.refreshAccess(); }
  else toast('err', T('a.rbfail'), r.reason === 'PERM' ? T('perm.denied', { perm: 'CAN_ROLLBACK_LOGS' }) : T('a.rb.' + r.reason));
}

/* обработчики отката (журнал пишет сам Store.audit.rollback) */
function registerUndo() {
  const A = ST().audit;
  A.registerUndo('setpoint', d => { const th = ST().THR[d.key], old = ST().thr.get(d.key), r = ST().thr.set(d.key, d.value); return r.ok ? { node: th.sensor, old: ST().thr.fmt(d.key, old) + ' ' + th.unit, nw: ST().thr.fmt(d.key, d.value) + ' ' + th.unit } : null; });
  A.registerUndo('rbac', d => { const o = (DB().permsOf(d.userId) || {})[d.perm], r = DB().setPerm(d.userId, d.perm, d.value, ST().session.bearer()); return r.ok ? { node: d.perm + ' · ' + d.userId, old: o ? 'ON' : 'OFF', nw: d.value ? 'ON' : 'OFF' } : null; });
  A.registerUndo('plugin', d => { const p = ST().plugins.get(d.id), o = p && p.on, r = ST().plugins.setOn(d.id, d.on); return r ? { node: d.id, old: o ? 'ON' : 'OFF', nw: d.on ? 'ON' : 'OFF' } : null; });
  A.registerUndo('pluginParams', d => { const p = ST().plugins.get(d.id), o = p && JSON.stringify(p.params), r = ST().plugins.setParams(d.id, d.params); return r ? { node: d.id, old: o, nw: JSON.stringify(d.params) } : null; });
}

/* ======================= ПЛАГИНЫ ======================= */
function plugRow(p) {
  const err = PN().pluginErrors()[p.id], lang = p.lang === 'py' ? 'Python' : 'JavaScript', edit = can('CAN_MANAGE_PLUGINS'), st = g.PluginEffects ? g.PluginEffects.pill(p) : null;     // st — состояние эффекта плагина (что он сейчас делает)
  return '<div class="pl-row" data-on="' + (p.on ? 1 : 0) + '" data-id="' + esc(p.id) + '"><div class="pl-main"><div class="pl-t"><b' + (PL_HINT[p.id] ? ' data-hint="' + PL_HINT[p.id] + '"' : '') + '>' + esc(p.id) + '</b></div><span>' + esc(p.builtin ? T('pd.' + p.id) : T('p.custom.d', { lang })) + '</span>' +
    '<div class="pl-meta"><span class="pill">' + esc(T(p.cat)) + '</span><span class="pill">v' + esc(p.ver) + '</span><span class="pill">' + esc(p.lat) + ' ' + esc(T('u.ms')) + '</span>' + (p.builtin ? '' : '<span class="pill pill-acc">' + (p.lang === 'py' ? 'PY' : 'JS') + '</span>') + (!p.builtin && p.lang === 'py' ? '<span class="pill">' + esc(T('p.py.wait')) + '</span>' : '') + (err ? '<span class="pill pill-err">' + esc(err) + '</span>' : '') + (st ? '<span class="pill pill-' + st.c + '">' + esc(st.t) + '</span>' : '') + '</div></div>' +
    '<div class="pl-ctl">' + (p.id === 'VOICE-ALARM-TTS' && p.on ? '<button type="button" class="btn btn-ghost btn-sm" data-pl-voice="1">' + ico('pulse') + '<span>' + esc(T('px.voice.test')) + '</span></button>' : '') + (edit ? '<button type="button" class="btn btn-ghost btn-sm btn-ic" data-pl-cfg="' + esc(p.id) + '" aria-label="' + esc(T('p.cfg')) + '" title="' + esc(T('p.cfg')) + '">' + ico('gear') + '</button>' : '') +
    (p.builtin || !edit ? '' : '<button type="button" class="btn btn-ghost btn-sm btn-ic" data-pl-del="' + esc(p.id) + '" aria-label="' + esc(T('p.del')) + '" title="' + esc(T('p.del')) + '">' + ico('x') + '</button>') +
    '<label class="sw"><input type="checkbox" data-pl-on="' + esc(p.id) + '"' + (p.on ? ' checked' : '') + (edit ? '' : ' disabled') + ' aria-label="' + esc(p.id) + '"><i></i></label></div></div>';
}
function renderPlugins() {
  const box = $('plugList'); if (!box) return; const L = ST().plugins.list();
  box.innerHTML = L.map(plugRow).join(''); setT($('plCount'), T('p.count', { n: L.length, a: L.filter(p => p.on).length })); setT($('cPlug'), String(L.length)); states('plugins'); $('view-plugins').dataset.state = 'ok';
  const add = $('btnAddPlugin'); if (add) add.hidden = !can('CAN_MANAGE_PLUGINS');                                 // без права CAN_MANAGE_PLUGINS кнопок правки нет в видимой части
}
const openPluginEditor = id => { if (g.PluginUI) g.PluginUI.open(id || null); };

function togglePlugin(id, on, input) {
  if (!can('CAN_MANAGE_PLUGINS')) { input.checked = !on; return toast('err', T('perm.t'), T('perm.denied', { perm: 'CAN_MANAGE_PLUGINS' })); }
  const r = ST().plugins.setOn(id, on); if (!r) return;
  ST().log({ cat: 'PLUGIN', k: on ? 'ev.plugin.on' : 'ev.plugin.off', p: { id }, node: id, old: r.old ? 'ON' : 'OFF', nw: on ? 'ON' : 'OFF', undo: { kind: 'plugin', data: { id, on: r.old } } });
  const row = input.closest('.pl-row'); if (row) row.dataset.on = on ? '1' : '0'; setT($('plCount'), T('p.count', { n: ST().plugins.list().length, a: ST().plugins.list().filter(p => p.on).length }));
}
function voiceTest() {                                                                                           // «Проверить голос»: фраза произносится теми же правилами, что и настоящая тревога (язык, скорость, роль)
  const r = g.PluginEffects.voice.speak('test'); if (r.ok) toast('ok', T('px.voice.t'), r.text); else toast('warn', T('px.voice.t'), T('px.voice.no.' + r.reason));
}
function deletePlugin(id) {
  if (!can('CAN_MANAGE_PLUGINS')) return toast('err', T('perm.t'), T('perm.denied', { perm: 'CAN_MANAGE_PLUGINS' }));
  if (ST().plugins.remove(id)) { ST().log({ cat: 'PLUGIN', k: 'ev.plugin.remove', p: { id }, node: id, old: 'ON', nw: '' }); toast('ok', T('p.removed'), id); renderPlugins(); }
}

/* ======================= МОСТ: события стенда и системы → журнал аудита и уведомления ======================= */
/* ЭТАП 4: событие подстанции приходит в каждую вкладку, но в журнал его пишет только ВЕДУЩАЯ (detail.remote отсутствует): одна запись, а не по числу вкладок.
   Автор записи о ручной команде — владелец токена, который её отправил (detail.by); у системных событий автора нет (sys). Уведомления (toast) и перерисовка — в каждой вкладке. */
function bridge() {
  const on = (n, f) => g.addEventListener(n, e => f(e.detail || {}));
  const L = e => ST().log(e), S = () => PN().state();
  /* «Шторм» событий: сбойный датчик (напряжение 0 ↔ 220 В каждый такт, дребезг связи) порождал бы запись на каждое переключение. Системные записи одного узла и вида
     пропускаются не чаще 5 в минуту, остальное сворачивается в ОДНУ сводную запись «повторы свёрнуты: N» (scripts/core/storm-gate.js). Действия людей не ограничиваются. */
  const gate = g.StormGate.create({ win: 60000, max: 5 });
  const lg = (d, e) => {                                                                                              // журнал: только ведущая вкладка; автор — по токену команды (на сервере — по номеру команды)
    if (d.remote) return;
    if (e.sys && !gate.pass(e.k + '|' + (e.node || ''), (key, n) => L({ sys: true, cat: e.cat, k: 'ev.storm', p: { n }, node: e.node || '', old: '', nw: '×' + n }))) return;
    if (d.by && !e.sys) e = Object.assign({ userObj: d.by, cmd: d.by.cmd || '' }, e);
    L(e);
  };
  const refreshCtl = () => { if (insp) { renderActs(); updateInspector(S(), true); } };                              // кнопки инспектора следуют за состоянием подстанции без ожидания такта
  on('abai:auth', d => {
    if (d.type === 'login') { if (!d.restored) L({ cat: 'AUTH', k: 'ev.login', node: '', old: '', nw: d.via || 'password', userObj: d.user }); }   // восстановление после F5 — не новый вход
    else if (d.type === 'logout') L({ cat: 'AUTH', k: 'ev.logout', node: '', old: '', nw: '', userObj: d.user });
  });
  on('abai:pwdrequest', r => L({ cat: 'PWD_RESET', k: 'ev.pwd.req', p: { id: r.id }, node: r.id, old: '', nw: 'PENDING', userObj: DB().byId(r.userId) }));
  on('abai:pwdresolved', d => { const r = d.request; L({ cat: 'PWD_RESET', k: r.status === 'APPROVED' ? 'ev.pwd.ok' : 'ev.pwd.no', p: { id: r.id }, node: r.id, old: 'PENDING', nw: r.status }); });
  on('abai:pwdused', d => { const r = d.request; L({ cat: 'PWD_RESET', k: 'ev.pwd.used', p: { id: r.id }, node: r.id, old: 'APPROVED', nw: 'USED', userObj: DB().byId(r.userId) }); });   // сотрудник вошёл с временным паролем: запись от его имени (сессии ещё нет)
  on('abai:alarm', d => {
    if (!d.active || d.acked) { refreshCtl(); return; } const s = S();
    if (d.kind === 'blackout') { lg(d, { sys: true, cat: 'PINN', k: 'ev.blackout', node: 'SUBSTATION', old: '110.2 kV', nw: '0 kV' }); toast('err', T('al.blackout.t'), T('al.blackout.m', { src: T('src.LTO'), soc: Math.round(s.soc) }), 'state'); }
    else if (d.kind === 'heat') { lg(d, { sys: true, cat: 'PINN', k: 'ev.alarm.heat', p: { t: fx(d.T, 1), rul: fx(d.rul, 0) }, node: 'A-1', old: '42.4 °C', nw: fx(d.T, 1) + ' °C' }); toast('err', T('al.heat.t'), T('al.heat.m', { t: fx(d.T, 1), rul: g.I18N.dur(d.rul), src: T('src.' + s.src) }), 'state'); }
    else { lg(d, { sys: true, cat: 'PINN', k: 'ev.alarm.false', p: { t: fx(d.T, 1) }, node: 'MLX90614-IR-01', old: '42.4 °C', nw: fx(d.T, 1) + ' °C' }); toast('warn', T('al.false.t'), T('al.false.m'), 'state'); }
    refreshCtl();
  });
  on('abai:ats', d => {
    if (d.auto) { lg(d, { sys: true, cat: 'RELAY', k: 'ev.ats.auto', node: 'ATS', old: 'IN1', nw: 'IN2' }); toast('warn', T('toast.ats'), T('toast.ats.d')); }
    else if (d.to === 'IN2') { lg(d, { cat: 'RELAY', k: 'ev.ats.manual', node: 'ATS', old: 'IN1', nw: 'IN2' }); toast('ok', T('toast.ats.m'), T('toast.ats.d')); }
    else { lg(d, { cat: 'RELAY', k: 'ev.ats.back', node: 'ATS', old: 'IN2', nw: 'IN1' }); toast('ok', T('toast.back'), T('src.IN1')); }
    refreshCtl();
  });
  on('abai:dgu', d => {
    if (d.state === 'active') { lg(d, { sys: !!d.auto, cat: 'RELAY', k: 'ev.dgu.start', node: 'DGU', old: 'STANDBY', nw: 'ACTIVE' }); toast('warn', T('toast.dgu'), T('toast.dgu.d')); }
    else if (d.state === 'standby') lg(d, { cat: 'RELAY', k: 'ev.dgu.stop', node: 'DGU', old: 'ACTIVE', nw: 'STANDBY' });
    refreshCtl();
  });
  on('abai:ekf', d => { lg(d, { sys: true, cat: 'PINN', k: d.active ? 'ev.ekf.on' : 'ev.ekf.off', p: { raw: fx(d.raw, 1), est: fx(d.est, 1), t: fx(d.est, 1) }, node: 'MLX90614-IR-01', old: d.active ? fx(d.raw, 1) + ' °C' : 'EKF', nw: d.active ? fx(d.est, 1) + ' °C (EKF)' : fx(d.est, 1) + ' °C' }); toast(d.active ? 'warn' : 'ok', d.active ? T('sl.b.freeze') : 'EKF', d.active ? T('sl.b.freeze.d', { raw: fx(d.raw, 1), est: fx(d.est, 1) }) : T('ev.ekf.off', { t: fx(d.est, 1) }), 'state'); });
  on('abai:spoof', d => { lg(d, { sys: true, cat: 'PINN', k: 'ev.spoof', p: { raw: fx(d.raw, 1), t: fx(d.filtered, 1) }, node: 'MLX90614-IR-01', old: fx(d.raw, 1) + ' °C', nw: fx(d.filtered, 1) + ' °C' }); toast('warn', 'Kirchhoff Guard · SPOOF FILTERED', T('toast.spoof', { raw: fx(d.raw, 1), t: fx(d.filtered, 1) }), 'state'); });
  on('abai:scenario', d => {
    if (d.phase === 'start') { lg(d, { cat: 'PINN', k: 'ev.demo', p: { name: d.name }, node: d.name === 'blackout' ? 'SUBSTATION' : 'MLX90614-IR-01', old: '', nw: d.name.toUpperCase() }); toast('info', T('demo.' + d.name), T('demo.' + d.name + '.d')); }
    else if (d.phase === 'reset') { lg(d, { cat: 'PINN', k: 'ev.demo', p: { name: 'reset' }, node: 'DEMO', old: String(d.name || '').toUpperCase(), nw: 'OK' }); toast('info', T('demo.reset'), T('demo.reset.d')); }
  });
  on('abai:plugin-alarm', d => lg(d, { sys: true, cat: 'PLUGIN', k: 'ev.plugin.alarm', p: { id: d.id }, node: d.id, old: '', nw: d.note || 'ALARM' }));
  on('abai:plugin-error', d => { lg(d, { sys: true, cat: 'PLUGIN', k: 'ev.plugin.error', p: { id: d.id }, node: d.id, old: '', nw: String(d.message).slice(0, 80) }); renderPlugins(); });
  on('abai:source', d => {
    if (d.source === 'hw') { const i = g.HardwareLink ? g.HardwareLink.info() : {}; lg(d, { sys: true, cat: 'SENSOR', k: 'ev.hw.on', p: { src: (i.kind === 'ws' ? i.url : i.label) || 'hw' }, node: 'HARDWARE', old: String(d.prev || '').toUpperCase(), nw: 'ONLINE' }); }
    else if (d.prev === 'hw') lg(d, { sys: true, cat: 'SENSOR', k: 'ev.hw.off', node: 'HARDWARE', old: 'ONLINE', nw: d.source === 'sim' ? 'SIM' : 'OFFLINE' });
    if (PN().isRunning()) { applyGridFilter(); updateCards(0, true); onSim(S()); }
  });
  on('abai:cmdfail', d => toast('err', T('act.fail'), T('act.sendfail', { name: d.name })));
  on('abai:session', d => { if (d.state === 'refresh') { renderPlugins(); if (insp) renderActs(); } });
  on('abai:sim', () => { /* значения обновляет onSim через опрос ниже */ });
  on('abai:audit', () => { setT($('cAudit'), String(ST().audit.count())); if (view === 'audit') { fillAuditUsers(); renderAudit(); } else paintSections(); });
  on('abai:thresholds', () => { updateCards(0, true); if (insp) updateInspector(S(), true); });             // в т.ч. уставку изменила другая вкладка (key '*', remote)
  on('abai:plugins', d => { if (view === 'plugins' || d.remote) renderPlugins(); if (view === 'audit') renderAudit(); if (insp) renderActs(); });     // в т.ч. плагины изменил другой ПК или телефон: кнопки выгрузок появляются и исчезают сразу
  on('abai:net', () => { if (view === 'plugins') renderPlugins(); });                                         // состояние шлюза уведомлений (адрес задан на сервере) приходит вместе со связью
  on('abai:restored', () => { renderGrid(); renderPlugins(); fillAuditUsers(); renderAudit(); });
  on('abai:lang', () => { cards.forEach(c => { c.txt = []; c.fl = ''; }); renderGrid(); fillAuditUsers(); renderAudit(); renderPlugins(); if (insp) inspect(insp.t); });
  on('abai:settings', d => { if (d.key === 'fx') updateCards(0, true); if (d.key === 'tz') renderAudit(); if (d.key === 'theme' || d.key === 'accent') { ST().palette(true); cards.forEach(c => { c.o && (c.o.first = true); }); } });
}

/* ======================= ЦИКЛ ОТРИСОВКИ ======================= */
function loop(t) {
  if (!run) return; raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (t - (lastT || t)) / 1000); lastT = t; if (dt <= 0) return; frame++;
  if (ST().get('fps') === 30 && (frame & 1)) return;
  if (!PN().isRunning()) return;
  const hid = D.hidden === true;                                                                   // ЭТАП 4: вкладка скрыта — спарклайны не рисуем (экономия CPU/батареи); значения карточек остаются актуальными, при возврате лента дорисуется на ближайшем кадре
  if (view === 'grid') { updateCards(dt); if (!hid) drawCards(dt); }
  if (!hid && insp && insp.cv && insp.sid) { const S = PN().state(); insp.o.sp = ST().thr.get(SBY[insp.sid].thr); insp.o.spT = ST().thr.fmt(SBY[insp.sid].thr, insp.o.sp); insp.o.st = S.status[insp.sid] || 'ok'; insp.o.dt = dt; if (!insp.cv._w) fit(insp.cv); spark(insp.cv, insp.o); }
}
function start() { if (run) return; run = true; lastT = 0; raf = requestAnimationFrame(loop); }
function stop() { run = false; cancelAnimationFrame(raf); }
function setView(v) { view = v; if (v === 'grid') { applyGridFilter(); cards.forEach(c => fit(c.cv)); cards.forEach(c => { if (c.o) c.o.first = true; }); } if (v === 'audit') { fillAuditUsers(); renderAudit(); } if (v === 'plugins') renderPlugins(); }

/* ======================= ИНИЦИАЛИЗАЦИЯ ======================= */
function init() {
  registerUndo(); bridge(); renderGrid(); states('audit'); states('plugins');
  if (g.UISelect) { g.UISelect.attach($('auditUser'), { rows: 4.5 }); g.UISelect.attach($('auditType'), { rows: 5.5 }); }   // списки в стиле приложения вместо системных <select>
  fillAuditUsers();
  const on = (id, ev, f) => { const el = $(id); if (el) el.addEventListener(ev, f); };
  /* матрица датчиков */
  on('gridSearch', 'input', e => { gridFilter.q = e.target.value; applyGridFilter(); });
  on('gridTags', 'click', e => { const b = e.target.closest('[data-tag]'); if (!b) return; gridFilter.tag = b.dataset.tag; qa('#gridTags .chip').forEach(c => c.classList.toggle('on', c === b)); applyGridFilter(); });
  on('sensorGrid', 'click', e => {
    const b = e.target.closest('[data-calib]'); if (b) { e.stopPropagation(); return openCalibration(b.dataset.calib); }
    const c = e.target.closest('.sc'); if (c) inspect({ kind: 'sensor', id: c.dataset.sid });
  });
  on('sensorGrid', 'keydown', e => { if (e.key !== 'Enter' && e.key !== ' ') return; const c = e.target.closest('.sc'); if (c && e.target === c) { e.preventDefault(); inspect({ kind: 'sensor', id: c.dataset.sid }); } });
  /* инспектор */
  on('inspClose', 'click', closeInspector);
  on('inspBody', 'click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) inspAction(b.dataset.act); });
  if (g.ObsidianGraph) { g.ObsidianGraph.onSelect(n => inspect({ kind: 'node', id: n.id })); g.ObsidianGraph.onBackground(closeInspector); }
  /* калибровка */
  on('calibForm', 'submit', applyCalibration);
  /* аудит */
  on('auditPeriod', 'click', e => { const b = e.target.closest('[data-p]'); if (!b) return; AU.period = b.dataset.p; if (AU.period === 'custom' && isNaN(AU.from)) { AU.from = Date.now() - 7 * 864e5; AU.to = Date.now(); $('auditFrom').value = ST().toInput(AU.from); $('auditTo').value = ST().toInput(AU.to); } renderAudit(); });
  on('auditFrom', 'change', e => { AU.from = ST().fromInput(e.target.value); renderAudit(); }); on('auditTo', 'change', e => { AU.to = ST().fromInput(e.target.value); renderAudit(); });
  on('auditUser', 'change', e => { AU.user = e.target.value; renderAudit(); }); on('auditType', 'change', e => { AU.type = e.target.value; renderAudit(); });
  on('auditSections', 'click', e => { const b = e.target.closest('[data-sec]'); if (b) auditFilter({ sec: b.dataset.sec }); });
  on('auditSections', 'keydown', e => {                                                                           // WAI-ARIA tablist: ← → Home End
    const tabs = qa('#auditSections .au-tab'), i = tabs.indexOf(e.target.closest('.au-tab')); if (i < 0) return;
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1; if (j < 0) return;
    e.preventDefault(); auditFilter({ sec: tabs[j].dataset.sec }); tabs[j].focus();
  });
  on('auditTable', 'click', e => {
    const th = e.target.closest('th[data-sort]'); if (th) { const k = th.dataset.sort; if (AU.sort === k) AU.dir = -AU.dir; else { AU.sort = k; AU.dir = k === 'ts' || k === 'tx' ? -1 : 1; } return renderAudit(); }
    const b = e.target.closest('[data-rb]'); if (b && !b.disabled) rollback(b.dataset.rb);
  });
  on('auditCsv', 'click', () => { const L = auditRows(), PE = g.PluginEffects; ST().backup.download(PE.fileName('audit', AU.sec, 'csv'), ST().audit.csv(L, { bom: PE.exportOpts().bom }), 'text/csv;charset=utf-8'); toast('ok', T('a.csvdone'), T('a.foot', { n: L.length, m: L.length, all: ST().audit.count() })); });
  on('auditXlsx', 'click', async () => {                                                                         // плагин EXPORT-XLSX-PDF: то же, что в .csv, но с настоящими датами и типами ячеек
    const L = auditRows(), r = await g.PluginEffects.auditXlsx(L, { sec: AU.sec });
    if (r.ok) toast('ok', T('a.xlsxdone'), T('a.foot', { n: L.length, m: L.length, all: ST().audit.count() })); else toast('err', T('a.xlsxfail'), T('px.fail.' + r.reason));
  });
  on('auditPdf', 'click', () => { const r = g.PluginEffects.auditPrint(auditRows(), { sec: AU.sec }); if (!r.ok) toast('err', T('a.pdffail'), T('px.fail.' + r.reason)); });     // откроется окно печати браузера: «Сохранить как PDF»
  /* плагины */
  on('btnAddPlugin', 'click', () => { if (!can('CAN_MANAGE_PLUGINS')) return toast('err', T('perm.t'), T('perm.denied', { perm: 'CAN_MANAGE_PLUGINS' })); openPluginEditor(null); });
  on('plugList', 'change', e => { const i = e.target.closest('[data-pl-on]'); if (i) togglePlugin(i.dataset.plOn, i.checked, i); });
  on('plugList', 'click', e => { if (e.target.closest('[data-pl-voice]')) return voiceTest(); const c = e.target.closest('[data-pl-cfg]'); if (c) return openPluginEditor(c.dataset.plCfg); const d = e.target.closest('[data-pl-del]'); if (d) deletePlugin(d.dataset.plDel); });
  /* тревоги */
  on('alarmAck', 'click', () => { if (!can('CAN_SWITCH_RELAY')) return toast('err', T('perm.t'), T('perm.denied', { perm: 'CAN_SWITCH_RELAY' })); ackAlarm(); });
  g.addEventListener('abai:sim', e => onSim(e.detail));
  g.addEventListener('abai:auth', e => { const d = e.detail || {}; if (d.type === 'login') { cards.forEach(c => { c.vals = []; c.txt = []; c.fl = ''; if (c.o) { c.o.first = true; c.o.rng = null; } }); renderGrid(); renderPlugins(); fillAuditUsers(); renderAudit(); start(); } else if (d.type === 'logout') { stop(); closeInspector(); $('alarm').hidden = true; } });
}
function stats() { return { draws, frame, view, running: run, inspector: insp ? insp.t : null, cards: cards.length, audit: auditRows().length, sec: AU.sec }; }

g.ScadaUI = { init, setView, renderGrid, renderAudit, renderPlugins, inspect, closeInspector, inspectorTarget: () => (insp ? insp.t : null), openCalibration, openPluginEditor, auditFilter, evText, whoName, tok, can, stats, start, stop, ackAlarm, rollback, fio, passport };
init();
})(window);
