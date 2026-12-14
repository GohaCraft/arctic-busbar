/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/stand-live.js  (ЭТАП 6, А3: режим «Живой стенд НТПИС»)
   Крупный высококонтрастный экран живого эксперимента — третья вкладка окна «Подключение оборудования» (вход и подключение по USB — hardware-ui.js). Показывает ТО, что реально считает PINN, и ничего своего:
   • баннер фазы: НОРМА → ИДЁТ НАГРЕВ → «АВАРИЯ: РОСТ R_пер» (горелка, ≈ +85 °C) → «ШОКОВАЯ ЗАМОРОЗКА → ПОДКЛЮЧЁН РЕЗЕРВ EKF» (спрей, −55…−60 °C); а также «ПОМЕХА ДАТЧИКА ОТСЕЯНА» (Kirchhoff Guard),
     «ПОДСТАНЦИЯ ОБЕСТОЧЕНА» и «НЕТ ДАННЫХ». Фаза выводится из состояния PINN (S.alarm, S.ekf, S.guard), а не рисуется отдельно: тревога и включение резерва EKF пишутся в журнал аудита самим PINN
     (scada-ui), экран их только показывает — поэтому картина совпадает на всех устройствах аккаунта;
   • крупная температура (оценка Edge-PINN) и рядом показание самого датчика: в заморозку датчик «−58 °C», оценка ≈ 42 °C — расхождение видно сразу; ток, воздух, R_пер, RUL;
   • ход эксперимента: три последовательные фазы (норма → горелка → баллончик) с временем срабатывания. Журнал фаз живёт в памяти вкладки (в журнале аудита записи остаются навсегда);
   • график за 2 минуты: сырое показание датчика и оценка Edge-PINN, порог аварии и зона заморозки −55…−60 °C (шкала фиксирована −70…+100 °C, чтобы было видно оба события);
   • «Подключить стенд по USB» одной кнопкой (HardwareUI.connectOne), «Отключить», «На весь экран» (Fullscreen API на всю страницу, чтобы подсказки «?» оставались видны; без него — окно на весь экран средствами CSS);
   • DEMO_MODE: блок «Репетиция без стенда» запускает настоящие испытания симулятора (нагрев / заморозка / сброс); в боевой сборке блок удалён из DOM, а не скрыт.
   Данные берутся из PINN.state() и PINN.series('temp'), поэтому экран одинаково работает на ПК, к которому подключён стенд (ведущая вкладка), и на телефоне жюри (состояние приходит через слой синхронизации).
   API: window.StandLive = { open, close, phase }; phase() — текущая фаза: 'ok' | 'warn' | 'heat' | 'freeze' | 'spoof' | 'blk' | 'off'. Зависит от ui-kit.js, i18n.js, hints.js, pinn-simulator.js, hardware-link.js, hardware-ui.js. */
(function (g) {
'use strict';
const D = g.document, U = g.UI, $ = U.$, qa = U.qa, T = U.T, pad = U.pad;
const PN = () => g.PINN, ST = () => g.Store, HL = () => g.HardwareLink, HU = () => g.HardwareUI, AS = () => g.AppShell;
const DEMO = !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const WIN_MS = 120000, PAINT_MS = 250, YLO = -70, YHI = 100, WARN_K = 25, DIFF_K = 3, FRZ_LO = -60, FRZ_HI = -55, W = 640, H = 260, MAX_PTS = 400;
const ICON = { ok: 'i-check', warn: 'i-thermo', heat: 'i-warn', freeze: 'i-shield', spoof: 'i-wave', blk: 'i-power', off: 'i-plug' };
let shown = false, last = 0, fs = false, cur = 'off';
const seen = {};                                                                  // фаза → время первого срабатывания в этом эксперименте
const has = v => typeof v === 'number' && isFinite(v), fmt = U.sgn;
const clock = ts => [new Date(ts).getHours(), new Date(ts).getMinutes(), new Date(ts).getSeconds()].map(pad).join(':');
const setText = (x, t) => { const e = typeof x === 'string' ? $(x) : x; if (e && e.textContent !== t) e.textContent = t; };
const setKey = (id, k) => { const e = $(id); if (e && e.dataset.i18n !== k) { e.dataset.i18n = k; e.textContent = T(k); } };

/* ---------- модель: что сейчас показывать ---------- */
function model() {
  const S = PN().state(), H_ = S.have || {}, hl = HL().info(), usb = hl.state === 'online', fresh = HL().isFresh(), thr = ST().thr.get('T_max');
  const kind = S.alarm && S.alarm.active ? S.alarm.kind : '', lost = usb && hl.samples > 0 && !fresh;
  const off = !S.running || S.source === 'none' || (S.source === 'hw' && !H_.T) || (usb && !fresh);
  let k = 'ok';
  if (off) k = 'off';
  else if (kind === 'blackout') k = 'blk';
  else if (S.ekf && S.ekf.active) k = 'freeze';
  else if (kind === 'heat' || kind === 'false') k = 'heat';
  else if (S.guard && S.guard.active) k = 'spoof';
  else if (S.T >= thr - WARN_K) k = 'warn';
  return { S, H: H_, hl, usb, thr, k, off, lost, link: usb ? 'usb' : S.source === 'hw' ? 'remote' : S.source };
}
function describe(m) {
  const S = m.S, p = { t: fmt(S.T, 1), thr: fmt(m.thr, 0), d: fmt(Math.max(0, m.thr - S.T), 0) };
  switch (m.k) {
    case 'heat': return m.H.Rk ? T('sl.b.heat.d', { t: p.t, r: fmt(S.Rk, 1) }) : T('sl.b.heat.d0', p);
    case 'freeze': return T('sl.b.freeze.d', { raw: fmt(S.ekf.raw, 0), est: fmt(S.ekf.est, 0) });
    case 'spoof': return T('sl.b.spoof.d', { raw: fmt(S.guard.raw || S.Traw, 0), est: fmt(S.guard.est, 0) });
    case 'warn': return S.T >= m.thr && !S.live ? T('sl.b.nolive') : T('sl.b.warn.d', p);
    case 'ok': return T('sl.tip');
    case 'off': return T(m.lost ? 'sl.s.lost' : m.usb ? 'sl.s.wait' : 'sl.s.off');
    default: return '';
  }
}
/* строка о канале связи под графиком: откуда идут данные */
function linkLine(m) {
  const inf = m.hl, e = inf.state === 'error' && inf.error ? ' ' + HU().errText(inf.error.code) : '';
  if (inf.state === 'scanning' || inf.state === 'connecting' || HU().busy()) return ['wait', T('hw.s.connecting')];
  if (inf.state === 'error') return ['err', T('sl.s.off') + '.' + e];
  if (m.usb) return m.lost ? ['lost', T('sl.s.lost')] : inf.samples ? ['live', T('sl.s.live') + ' · ' + T('hw.s.online.d', { src: inf.label, n: inf.samples, baud: inf.baud })] : ['wait', T('sl.s.wait')];
  if (m.link === 'remote') return ['live', T('sl.s.remote')];
  return m.link === 'sim' ? ['wait', T('sl.s.demo')] : ['off', T('sl.s.off')];
}

/* ---------- ход эксперимента: журнал фаз (в памяти вкладки) ---------- */
const mark = k => { if (!seen[k]) seen[k] = Date.now(); };
function paintPhases(m) {
  const items = qa('#slPh li'), later = !!(seen.heat || seen.freeze);
  items.forEach(li => {
    const p = li.dataset.p, small = li.querySelector('small');
    const now = !m.off && (p === 'ok' ? (m.k === 'ok' || m.k === 'warn' || m.k === 'spoof') : p === 'heat' ? (m.k === 'heat' || m.k === 'warn') : m.k === 'freeze');
    const done = !now && (p === 'ok' ? later : !!seen[p]);
    const st = now ? 'now' : done ? 'done' : 'wait';
    if (li.dataset.s !== st) li.dataset.s = st;
    setText(small, st === 'now' ? T(p === 'heat' && m.k === 'warn' ? 'sl.b.warn' : 'sl.p.now') : st === 'done' ? (seen[p] ? T('sl.p.done', { time: clock(seen[p]) }) : '✓') : T('sl.p.wait'));
  });
  setText('slP2', T('sl.p.2', { t: fmt(m.thr, 0) }));
}

/* ---------- график: сырое показание и оценка Edge-PINN ---------- */
function plot(m) {
  const raw = $('slRaw'), est = $('slEstL'); if (!raw || !est) return;
  const ser = PN().series('temp'), n = ser.t.length;
  if (m.off || !n) { raw.setAttribute('points', ''); est.setAttribute('points', ''); return; }
  const t1 = ser.t[n - 1], t0 = t1 - WIN_MS; let i0 = 0; while (i0 < n && ser.t[i0] < t0) i0++;
  let lo = YLO, hi = Math.max(YHI, m.thr + 10);
  for (let i = i0; i < n; i++) { lo = Math.min(lo, ser.v[i] - 5, ser.r[i] - 5); hi = Math.max(hi, ser.v[i] + 5, ser.r[i] + 5); }
  const X = t => ((t - t0) / WIN_MS * W).toFixed(1), Y = v => (H - (v - lo) / (hi - lo) * H).toFixed(1), step = Math.max(1, Math.ceil((n - i0) / MAX_PTS)), a = [], b = [];
  for (let i = i0; i < n; i += step) { a.push(X(ser.t[i]) + ',' + Y(ser.r[i])); b.push(X(ser.t[i]) + ',' + Y(ser.v[i])); }
  raw.setAttribute('points', a.join(' ')); est.setAttribute('points', b.join(' '));
  const fz = $('slFz'), thr = $('slThr'), zero = $('slZero'), yT = +Y(m.thr), yF = +Y(FRZ_HI);
  fz.setAttribute('y', yF); fz.setAttribute('height', Math.max(1, +Y(FRZ_LO) - yF));
  thr.setAttribute('y1', yT); thr.setAttribute('y2', yT); zero.setAttribute('y1', Y(0)); zero.setAttribute('y2', Y(0));
  setText('slYhi', fmt(hi, 0) + ' °C'); setText('slYlo', fmt(lo, 0) + ' °C'); setText('slThrT', T('sl.c.thr', { t: fmt(m.thr, 0) })); setText('slThrLeg', T('sl.c.thr', { t: fmt(m.thr, 0) }));
  $('slThrT').style.top = (yT / H * 100).toFixed(1) + '%';
}

/* ---------- отрисовка ---------- */
function paint(force) {
  const now = Date.now(); if (!shown || !PN() || (!force && now - last < PAINT_MS)) return; last = now;
  const m = model(), S = m.S, sl = $('sl'); if (!sl) return;
  cur = m.k; if (sl.dataset.k !== m.k) sl.dataset.k = m.k;
  const ico = $('slIco'), href = '#' + ICON[m.k]; if (ico && ico.getAttribute('href') !== href) ico.setAttribute('href', href);
  setText('slBannerT', T('sl.b.' + m.k)); setText('slBannerD', describe(m));
  const ok = !m.off && has(S.T), diff = ok && has(S.Traw) && Math.abs(S.Traw - S.T) >= DIFF_K;
  setText('slT', ok ? fmt(S.T, 1) : '—'); setText('slSrc', ok && has(S.Traw) ? fmt(S.Traw, 1) + ' °C' : '—'); setText('slEst', ok ? fmt(S.T, 1) + ' °C' : '—');
  $('slPSrc').dataset.diff = diff ? '1' : '0';
  setText('slI', !m.off && m.H.I ? fmt(S.I, 0) + ' ' + T('u.a') : '—'); setText('slTa', !m.off && has(S.Ta) ? fmt(S.Ta, 1) + ' °C' : '—');
  setText('slRk', !m.off && m.H.Rk ? fmt(S.Rk, 1) + ' ' + T('u.uohm') : '—');
  setText('slRul', !m.off && m.H.Rk && has(S.rul) ? U.rul(S.rul) : '—');
  paintPhases(m); plot(m); paintBar(m);
}
function paintBar(m) {
  const sp = HL().supported().serial, [kind, text] = linkLine(m), line = $('slLine'), busy = m.hl.state === 'scanning' || m.hl.state === 'connecting' || HU().busy();
  if (line.dataset.s !== kind) line.dataset.s = kind; setText('slLine', text);
  const go = $('slConnect'); go.hidden = m.usb || !sp; go.disabled = busy; $('slOff').hidden = !m.usb && m.hl.state !== 'connecting';
  $('slNo').hidden = sp || m.link === 'remote';
  qa('[data-sim]').forEach(b => { b.disabled = m.link !== 'sim'; });                                       // репетиция — только пока данные даёт симулятор, а не настоящий стенд
}

/* ---------- на весь экран ---------- */
function setFs(on) {
  const w = $('mHardware'); if (!w) return; fs = !!on;
  if (fs) w.dataset.fs = '1'; else delete w.dataset.fs;
  setKey('slFsT', fs ? 'sl.full.off' : 'sl.full');
  const root = D.documentElement;
  if (fs && root.requestFullscreen && !D.fullscreenElement) root.requestFullscreen().catch(() => { /* браузер отказал: остаётся полноэкранное окно средствами CSS */ });
  if (!fs && D.fullscreenElement && D.exitFullscreen) D.exitFullscreen().catch(() => { /* уже вышли */ });
}

/* ---------- окно и вкладка ---------- */
function syncShown(closing) {
  const w = $('mHardware'), tab = w && w.querySelector('.wnd-tab.on'), on = !closing && !!(w && !w.hidden && tab && tab.dataset.tab === 'stand'), box = w && w.querySelector('.wnd.hw');
  if (box) { if (on) box.dataset.stand = '1'; else delete box.dataset.stand; }
  shown = on; if (on) D.body.dataset.standOn = '1'; else delete D.body.dataset.standOn;
  if (on) paint(true); else if (fs) setFs(false);
}
const open = () => { if (HU()) HU().open('stand'); };
const close = () => { if (AS()) AS().closeWnd('mHardware'); };

async function connect() {
  const r = await HU().connectOne(); paint(true);
  if (!r.ok && r.reason !== 'CANCEL' && r.reason !== 'BUSY' && AS()) AS().toast('warn', T('hw.s.error'), HU().errText(r.reason));
}
function init() {
  const w = $('mHardware'); if (!w || !$('sl')) return;
  const demo = $('slDemo'); if (demo) { if (DEMO) demo.hidden = false; else demo.remove(); }                 // боевая сборка: репетиции нет в DOM вообще
  $('slConnect').addEventListener('click', connect);
  $('slOff').addEventListener('click', () => { if (HU()) HU().disconnect().then(() => paint(true)); });
  $('slFs').addEventListener('click', () => setFs(!fs));
  if (demo && DEMO) demo.addEventListener('click', e => {
    const b = e.target.closest('[data-sim]'); if (!b) return;
    if (!PN().scenario(b.dataset.sim) && AS()) AS().toast('warn', T('act.fail'), T('act.state'));
    paint(true);
  });
  g.addEventListener('abai:wtab', e => { if (e.detail && e.detail.id === 'mHardware') syncShown(false); });
  g.addEventListener('abai:wnd', e => { if (e.detail && e.detail.id === 'mHardware') syncShown(!e.detail.open); });
  D.addEventListener('fullscreenchange', () => { if (!D.fullscreenElement && fs) setFs(false); });
  g.addEventListener('abai:alarm', e => { const d = e.detail || {}; if (d.active && !d.acked && (d.kind === 'heat' || d.kind === 'false')) mark('heat'); });
  g.addEventListener('abai:ekf', e => { if (e.detail && e.detail.active) mark('freeze'); });
  ['abai:sim', 'abai:hw', 'abai:thresholds', 'abai:source', 'abai:lang', 'abai:alarm', 'abai:ekf'].forEach(n => g.addEventListener(n, () => paint(n !== 'abai:sim' && n !== 'abai:hw')));
  g.addEventListener('abai:scenario', e => { if (e.detail && e.detail.phase === 'reset') { delete seen.heat; delete seen.freeze; paint(true); } });
  g.addEventListener('abai:auth', e => { if (e.detail && e.detail.type === 'logout') { delete seen.heat; delete seen.freeze; shown = false; delete D.body.dataset.standOn; if (fs) setFs(false); } });
}
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();
g.StandLive = Object.freeze({ open, close, phase: () => cur });
})(window);
