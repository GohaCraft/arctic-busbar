/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/glance-ui.js  (ЭТАП 6: «1 взгляд для жюри» + переключатель режимов + обучающий тур)
   Жюри открывает сайт по QR с телефона: бросать человека на плотную SCADA-панель нельзя. Поэтому вход по QR / коду / роли «жюри» ведёт в «1 взгляд»: крупная схема болтового стыка,
   три показателя («Температура», «Состояние болта», «Прогноз») и ОДИН график «Обычный ИИ (врёт на ветру) vs наш Edge-PINN». Граф, плагины, журналы, RX-only и тонкие настройки — в «Инженерном режиме».
   Режим — настройка АККАУНТА (Store.set('mode')): на сервере она общая для устройств этого аккаунта, не в cookie. Пока человек не выбрал, режим даёт Store.mode() (жюри/QR → «1 взгляд»).
   ГРАФИК честный: берутся реальные ряды PINN.series('temp'): r — показание датчика «как есть» (так считал бы обычный ИИ), v — оценка Edge-PINN после проверки током и физикой
   (фильтр Kirchhoff Guard / резерв EKF). Пока датчик не врёт, линии совпадают — об этом сказано под графиком. Кнопка «Показать помеху пурги» (только DEMO_MODE; в боевой сборке её нет в DOM) запускает
   настоящее испытание «spoof»: оно общее для всех устройств и пишется в журнал аудита.
   Число Био: Bi = h·Lc/λ, h = h₀ + h₁·v (PINN.core.hOf); Lc = 0,05 м и λ = 237 Вт/(м·К) (алюминий) — ОРИЕНТИРОВОЧНЫЕ константы, заменить паспортными данными шины.
   Обучающий тур (4 шага): жюри/QR видят его при первом открытии КАЖДОГО сеанса (флаг в sessionStorage), сотрудники — один раз на аккаунт (Store 'tour'); повтор — кнопка «Как читать этот экран».
   API: window.GlanceUI = { home, setMode, paint, tour }. Зависит от ui-kit.js, hints.js, store.js, pinn-simulator.js, app-shell.js (вызывается после него). */
(function (g) {
'use strict';
const D = g.document, U = g.UI, $ = U.$, qa = U.qa, T = U.T, num = U.num;
const ST = () => g.Store, PN = () => g.PINN, AS = () => g.AppShell, HI = () => g.Hints;
const DEMO = !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const WIN_MS = 120000, PAINT_MS = 500, BIOT = Object.freeze({ Lc: 0.05, lambda: 237 });
const TOUR_FLAG = 'abai.s.tour', QR_VIA = ['qr', 'jury', 'pin', 'jury-code'];
let last = 0, lastEng = 'grid', shown = false, tour = null;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* цвет температуры: −30 °C синий → +40 °C зелёный (норма) → порог аварии красный (через жёлтый) */
const heatColor = (t, thr) => 'hsl(' + Math.round(t <= 40 ? 210 - clamp(t + 30, 0, 70) / 70 * 75 : 135 - clamp((t - 40) / Math.max(5, thr - 40), 0, 1) * 135) + ' 85% 52%)';
const setText = (id, s) => { const e = $(id); if (e && e.textContent !== s) e.textContent = s; };
const setKey = (id, key) => { const e = $(id); if (e) { e.setAttribute('data-i18n', key); setText(id, T(key)); } };
const biot = S => PN().core.hOf(S.v || 0, PN().cal().h1) * BIOT.Lc / BIOT.lambda;

/* ======================= модель экрана из состояния подстанции ======================= */
function model() {
  const S = PN().state(), C = PN().C, thr = ST().thr.get('T_max'), H = S.have || {}, kind = S.alarm && S.alarm.active ? S.alarm.kind : '';
  const off = !S.running || S.source === 'none' || !H.T, r = H.Rk ? S.Rk / C.R0 : 0;
  const m = { S, C, thr, H, off, kind, boltK: !H.Rk ? 'off' : r <= 1.5 ? 'ok' : r <= 3 ? 'warn' : 'err' };
  m.tK = off ? 'off' : S.T >= thr ? 'err' : S.T >= 0.9 * thr ? 'warn' : 'ok';
  m.fK = !H.rul ? 'off' : S.rul > 1440 ? 'ok' : S.rul > 60 ? 'warn' : 'err';
  if (off) { m.k = 'off'; m.key = 'gl.st.off'; }
  else if (kind === 'blackout') { m.k = 'err'; m.key = 'gl.st.blk'; }
  else if (kind === 'heat' || kind === 'false') { m.k = 'err'; m.key = 'gl.st.err'; }
  else if (S.ekf && S.ekf.active) { m.k = 'warn'; m.key = 'gl.st.ekf'; }
  else if (m.tK === 'warn' || m.boltK === 'warn') { m.k = 'warn'; m.key = 'gl.st.warn'; }
  else { m.k = 'ok'; m.key = 'gl.st.ok'; }
  return m;
}

/* ======================= график «обычный ИИ vs Edge-PINN» ======================= */
function plot(m) {
  const ser = PN().series('temp'), n = ser.t.length, H = 190, W = 720; if (!n || m.off) { ['glRaw', 'glPinn'].forEach(id => $(id).setAttribute('points', '')); $('glFalse').textContent = ''; setText('glCap', ''); return; }
  const now = ser.t[n - 1], t0 = now - WIN_MS; let i0 = 0; while (i0 < n && ser.t[i0] < t0) i0++;
  let lo = Infinity, hi = -Infinity; for (let i = i0; i < n; i++) { lo = Math.min(lo, ser.v[i], ser.r[i]); hi = Math.max(hi, ser.v[i], ser.r[i]); }
  hi = Math.max(hi, m.thr); const pad = (hi - lo) * 0.08 + 1; lo -= pad; hi += pad;
  const X = t => ((t - t0) / WIN_MS * W).toFixed(1), Y = v => (H - (v - lo) / (hi - lo) * H).toFixed(1), step = Math.max(1, Math.ceil((n - i0) / 400));
  let a = '', b = '', runs = '', run = -1;
  for (let i = i0; i < n; i += step) {
    a += X(ser.t[i]) + ',' + Y(ser.r[i]) + ' '; b += X(ser.t[i]) + ',' + Y(ser.v[i]) + ' ';
    const fa = ser.r[i] >= m.thr && ser.v[i] < m.thr;                                                     // обычный ИИ поднял бы тревогу, а стык в порядке
    if (fa && run < 0) run = ser.t[i]; else if (!fa && run >= 0) { runs += '<rect x="' + X(run) + '" y="0" width="' + Math.max(2, X(ser.t[i]) - X(run)).toFixed(1) + '" height="' + H + '"/>'; run = -1; }
  }
  if (run >= 0) runs += '<rect x="' + X(run) + '" y="0" width="' + Math.max(2, W - X(run)).toFixed(1) + '" height="' + H + '"/>';
  $('glRaw').setAttribute('points', a.trim()); $('glPinn').setAttribute('points', b.trim()); $('glFalse').innerHTML = runs;
  $('glThrL').setAttribute('y1', Y(m.thr)); $('glThrL').setAttribute('y2', Y(m.thr));
  setText('glYmax', num(hi, 0) + ' °C'); setText('glYmin', num(lo, 0) + ' °C'); setText('glThrT', T('gl.c.thr', { t: num(m.thr, 0) }));
  let dMax = 0, rMax = -Infinity, fa = false, vAt = 0;                                                 // подпись по последним 30 с
  for (let i = n - 1; i >= 0 && ser.t[i] >= now - 30000; i--) { const d = Math.abs(ser.r[i] - ser.v[i]); if (d > dMax) { dMax = d; rMax = ser.r[i]; vAt = ser.v[i]; } if (ser.r[i] >= m.thr && ser.v[i] < m.thr) fa = true; }
  setText('glCap', fa ? T('gl.c.false', { raw: num(rMax, 0), t: num(vAt, 0) }) : dMax >= 3 ? T('gl.c.diff', { d: num(dMax, 0) }) : T('gl.c.same'));
}

/* ======================= отрисовка ======================= */
function paint(force) {
  const now = Date.now(); if (!shown || !PN() || (!force && now - last < PAINT_MS)) return; last = now;
  const m = model(), S = m.S, H = m.H, off = m.off, C = m.C;
  const st = $('glStatus'); st.dataset.k = m.k; setText('glStatusT', T(m.key));
  $('glKT').dataset.k = m.tK; $('glKB').dataset.k = m.boltK; $('glKF').dataset.k = m.fK;
  setText('glT', off ? '—' : num(S.T, 1)); const dT = S.T - S.Ta;
  setText('glTSub', off ? T('gl.na') : T('gl.t.sub', { ta: num(S.Ta, 0), d: (dT < 0 ? '−' : '+') + num(Math.abs(dT), 0) }));
  setText('glB', m.boltK === 'off' ? '—' : T('gl.b.' + m.boltK));
  setText('glBSub', m.boltK === 'off' ? T('gl.na') : S.source === 'sim' ? T('gl.b.sub', { f: num(S.F, 1), r: num(S.Rk, 1) }) : T('gl.b.sub.hw', { r: num(S.Rk, 1), n: num(1.5 * C.R0, 0) }));
  setText('glF', m.fK === 'off' ? '—' : U.rul(S.rul)); setKey('glFSub', m.fK === 'err' && (m.kind === 'heat' || m.kind === 'false') ? 'gl.f.sub.err' : 'gl.f.sub');
  const col = heatColor(off ? S.Ta : S.T, m.thr), amp = clamp(0.2 + (S.T - S.Ta) / Math.max(10, m.thr - S.Ta) * 0.7, 0.18, 0.95);
  $('glHeatG').style.color = col; $('glGlow').setAttribute('opacity', (off ? 0.12 : amp).toFixed(2)); $('glBeam').style.fill = col;
  qa('#glSvg .gl-bolt').forEach(b => { b.dataset.k = m.boltK; });
  setText('glI', H.I ? 'I = ' + num(S.I, 0) + ' ' + T('u.a') + ' →' : '');
  setText('glBi', T('gl.chip.bi', { bi: num(biot(S), 5) })); setText('glRk', H.Rk ? T('gl.chip.rk', { r: num(S.Rk, 1) }) : 'R_пер: ' + T('gl.na'));
  const tb = $('glTry'); if (tb) tb.disabled = !(S.running && S.source === 'sim');
  plot(m);
}

/* ======================= режимы ======================= */
const mode = () => ST().mode();
function paintSwitch() {
  const m = mode();
  qa('#modeSw button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === m ? 'true' : 'false'));
  const bm = $('btnModeM'); if (bm) { const eng = m === 'glance'; bm.dataset.mode = eng ? 'engineer' : 'glance'; bm.querySelector('use').setAttribute('href', eng ? '#i-sliders' : '#i-eye'); const s = bm.querySelector('span'); s.setAttribute('data-i18n', eng ? 'mode.eng.s' : 'mode.glance'); s.textContent = T(eng ? 'mode.eng.s' : 'mode.glance'); bm.title = s.textContent; bm.setAttribute('aria-label', s.textContent); }   // на телефоне кнопка — иконка, имя остаётся в title и aria-label
}
/* привести открытый вид в соответствие с режимом (при входе, по кнопке и когда режим сменили на другом устройстве аккаунта) */
function applyMode() {
  const as = AS(); if (!as || !ST().session.user) return; const m = mode(), v = as.view();
  if (m === 'glance' && v !== 'glance') as.show('glance'); else if (m === 'engineer' && v === 'glance') as.show(lastEng);
  paintSwitch();
}
function setMode(m) { if (m !== 'glance' && m !== 'engineer') return false; ST().set('mode', m); applyMode(); return true; }
const home = () => (mode() === 'glance' ? 'glance' : 'grid');

/* ======================= обучающий тур ======================= */
const STEPS = [{ sel: '#glSvg', n: 1 }, { sel: '#glKpis', n: 2 }, { sel: '#glChartCard .gl-plot', n: 3 }, { sel: '#glGoEng', n: 4 }];
const qrSession = () => { const inf = ST().session.info; return !!inf && (inf.user.role === 'jury' || QR_VIA.indexOf(inf.via) >= 0); };
const flag = () => { try { return g.sessionStorage.getItem(TOUR_FLAG) === '1'; } catch (e) { return false; } };
function markSeen() { ST().set('tour', true); try { g.sessionStorage.setItem(TOUR_FLAG, '1'); } catch (e) { /* хранилище закрыто */ } }
const tourDue = () => mode() === 'glance' && shown && !(qrSession() ? flag() : ST().get('tour'));
function tourPlace() {
  if (!tour) return; const s = STEPS[tour.i], el = D.querySelector(s.sel), hl = tour.el.querySelector('.tour-hl'), card = tour.el.querySelector('.tour-card'); if (!el) return;
  const r = el.getBoundingClientRect(), pad = 6, vh = g.innerHeight, vw = g.innerWidth;
  hl.style.left = (r.left - pad) + 'px'; hl.style.top = (r.top - pad) + 'px'; hl.style.width = (r.width + 2 * pad) + 'px'; hl.style.height = (r.height + 2 * pad) + 'px';
  const h = card.offsetHeight, w = card.offsetWidth, floor = vh - (vw <= 820 ? 86 : 8); let top;
  if (r.bottom + pad + h + 12 <= floor) top = r.bottom + pad + 12; else if (r.top - pad - h - 12 >= 52) top = r.top - pad - h - 12; else top = floor - h - 8;
  card.style.top = Math.max(8, top) + 'px'; if (vw > 820) card.style.left = clamp(r.left, 12, vw - w - 12) + 'px';
}
function tourShow() {
  const s = STEPS[tour.i], el = D.querySelector(s.sel); if (el && el.scrollIntoView) { el.style.scrollMarginTop = '54px'; el.scrollIntoView({ block: 'start', behavior: 'auto' }); }
  const c = tour.el; c.querySelector('.tour-n').textContent = T('tour.step', { n: tour.i + 1, m: STEPS.length });
  c.querySelector('h3').textContent = T('tour.' + s.n + '.t'); c.querySelector('p').textContent = T('tour.' + s.n + '.d');
  c.querySelector('[data-t=skip]').textContent = T('tour.skip'); c.querySelector('[data-t=next]').textContent = T(tour.i === STEPS.length - 1 ? 'tour.done' : 'tour.next');
  c.querySelector('[data-t=skip]').hidden = tour.i === STEPS.length - 1; requestAnimationFrame(() => { tourPlace(); c.querySelector('[data-t=next]').focus({ preventScroll: true }); });
}
function tourEnd() { if (!tour) return; tour.el.remove(); tour = null; markSeen(); $('main').scrollTop = 0; }
function tourStart() {
  if (tour || !shown) return; const el = D.createElement('div'); el.className = 'tour'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-labelledby', 'tourT');
  el.innerHTML = '<div class="tour-hl"></div><div class="tour-card float"><div class="tour-n"></div><h3 id="tourT"></h3><p></p><div class="tour-btns"><button type="button" class="btn btn-ghost btn-sm" data-t="skip"></button><button type="button" class="btn btn-pri btn-sm" data-t="next"></button></div></div>';
  D.body.appendChild(el); tour = { el, i: 0 };
  el.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; if (b.dataset.t === 'skip' || tour.i === STEPS.length - 1) tourEnd(); else { tour.i++; tourShow(); } });
  tourShow();
}

/* ======================= запуск ======================= */
function init() {
  if (!$('view-glance')) return;
  if (!DEMO) { const b = $('glTry'); if (b) b.remove(); }                                              // боевая сборка: кнопки испытаний в DOM нет
  if (HI()) { HI().provide('gl.t', () => ({ t: num(ST().thr.get('T_max'), 0) })); HI().provide('bi', () => ({ bi: num(biot(PN().state()), 5) })); }
  D.addEventListener('click', e => {
    const mb = e.target.closest('[data-mode]'); if (mb && mb.closest('#modeSw, #btnModeM, #mdock, #glGoEng')) { setMode(mb.dataset.mode); return; }
    if (e.target.closest('#glTour')) { tourStart(); return; }
    if (e.target.closest('#glGoStand') && g.StandLive) { g.StandLive.open(); return; }
    if (e.target.closest('#glTry')) { if (!PN().scenario('spoof') && AS()) AS().toast('warn', T('act.fail'), T('gl.c.try.no')); }
  });
  $('modeSw').addEventListener('keydown', e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); setMode(mode() === 'glance' ? 'engineer' : 'glance'); const b = $('modeSw').querySelector('[aria-selected=true]'); if (b) b.focus(); });
  g.addEventListener('abai:sim', () => paint(false));
  ['abai:alarm', 'abai:thresholds', 'abai:lang', 'abai:source'].forEach(ev => g.addEventListener(ev, () => { paintSwitch(); paint(true); }));
  g.addEventListener('abai:settings', e => { if (e.detail && e.detail.key === 'mode') applyMode(); });
  g.addEventListener('abai:view', e => {
    const v = e.detail && e.detail.view; shown = v === 'glance'; if (v && v !== 'glance') lastEng = v; paintSwitch(); paint(true);
    if (!shown) tourEnd();                                                                              // ушли из «1 взгляда» (док, переключатель, клавиши): подсветка привязана к его элементам, тур закрываем
    else setTimeout(() => { if (tourDue() && !tour) tourStart(); }, 900);
  });
  g.addEventListener('abai:auth', e => { if (e.detail && e.detail.type === 'logout') { tourEnd(); try { g.sessionStorage.removeItem(TOUR_FLAG); } catch (err) { /* ok */ } } });
  g.addEventListener('resize', () => tourPlace());
  D.addEventListener('keydown', e => { if (!tour) return; if (e.key === 'Escape') { e.stopPropagation(); tourEnd(); } }, true);
  paintSwitch();
}
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();

g.GlanceUI = Object.freeze({ home, setMode, paint: () => paint(true), tour: tourStart });
})(window);
