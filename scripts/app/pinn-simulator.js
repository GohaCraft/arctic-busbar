/* ARCTIC BUSBAR AI v2.4.0-prod: scripts/app/pinn-simulator.js  (физическое ядро стенда, БЕЗ DOM)
   «Живая» подстанция: ток / напряжение (S = √3·U·I), болтовой стык по Хольму (R_k = K / √F · film), температура с тепловой инерцией,
   RUL = RUL0·exp(−c·(R_k/R0 − 1)), вибрация проводов, буфер LTO + ДГУ, автоматический ввод резерва (АВР).
   Фильтр «PINN Kirchhoff Guard»: сравнивает ИК-температуру с физической оценкой при неизменном токе; нефизичный скачок помечается SPOOF FILTERED.
   Три испытания стенда: heat (нагрев стыка → авария → АВР на Ввод 2), spoof (помеха пурги), blackout (0 В → LTO → ДГУ) + reset.
   Работает только между входом и выходом из системы (abai:auth). Частота телеметрии — Store.get('tele') Гц; на экране значения плавно «скользят» (UI рисует спарклайны 60 FPS).

   ЭТАП 3: ИСТОЧНИК ДАННЫХ.  S.source:  'sim'  — симулятор (только DEMO_MODE=true, пока нет живого оборудования);
                                        'hw'   — настоящие пакеты HardwareLink (событие abai:hw → ingest): физика не выдумывает ничего,
                                                 R_k и RUL считаются из измерений (R_k = ΔP / I², ΔP = (T − T_возд) / R_тепл), а чего датчик не прислал — не показывается;
                                        'none' — боевой режим без оборудования: OFFLINE, данные «—», тревог нет, симуляции нет.
   S.have = {T, Ta, I, U, S, acc, freq, vdc, soc, ltoT, Rk, F, rul, sw}: какие величины реально есть (UI рисует «—» там, где false).
   Нет пакетов 5 с (abai:hw stale) → DEMO: возврат к симулятору, боевой режим: OFFLINE.  Пользовательские JS-плагины исполняет PluginHost (Web Worker), не этот файл.

   ЭТАП 4: ОДНА ПОДСТАНЦИЯ НА ВСЕХ.  Состояние подстанции — общее, а не «личное состояние вкладки»:
   • Якорь abai.plant_state (localStorage): сценарий (scenario), деградация стыка (h, hT, Tt, Rk, F, rul), положения и источники (in1, in2, ats, dgu, src, U, I, vdc, soc),
     авария (alarm {active, kind, since, acked}), фильтр (guard), источник данных (source) и сжатая история графиков. Ведущая вкладка пишет якорь раз в 2 с и сразу при любом
     событии подстанции. Выход из системы состояние НЕ сбрасывает (stop() только останавливает такт и сохраняет якорь).
   • Вход (start()) НЕ делает fresh() вслепую: если есть актуальное состояние (в памяти вкладки или в якоре, не старше 12 часов), оно подхватывается и «догоняется» на прошедшее
     время dt (сценарий идёт дальше, ДГУ запускается, батарея LTO разряжается): после смены eng.rza → disp.smena / jury.qr видны тот же «Блэкаут 0 В», тот же перегрев, АВР на Вводе 2.
   • Несколько вкладок одного браузера: физику считает ОДНА «ведущая» вкладка (Store.sync.lead('plant'): видимая вкладка и вкладка с живым оборудованием важнее),
     каждый такт она рассылает снимок состояния по BroadcastChannel (запасной путь — шина в localStorage), остальные вкладки только показывают (events abai:sim с теми же данными).
     События подстанции (abai:alarm, abai:ats, abai:dgu, abai:scenario, abai:spoof, abai:source, abai:plugin-*) доезжают до остальных вкладок с detail.remote = true — журнал аудита пишет
     только ведущая (одна запись, а не по числу вкладок). Команды (сценарий, АВР, ДГУ, квитирование, сброс) из «ведомой» вкладки уходят ведущей вместе с Bearer-токеном сессии:
     ведущая проверяет подпись и право (CAN_SWITCH_RELAY) — Zero Trust работает и между вкладками; в журнале автором записи остаётся тот, кто нажал кнопку (detail.by).
     Ведущая вкладка закрыта или вышла из системы → ближайшая живая вкладка берёт руководство за ≤ 2.5 с и догоняет физику с последнего принятого такта.
   • Вернуть штатный режим можно только явно: «Сброс в штатный режим» (scenario('reset') / demoReset) или «Сброс демо-данных» (abai:restored, reason 'reset').
   ЧЕСТНО О ГРАНИЦАХ: вкладки делят localStorage / BroadcastChannel только внутри одного браузерного профиля и одного адреса страницы. Телефон и ПК (разные устройства) без сервера
   друг друга не видят — для них нужен транспорт Phase 2 (WebSocket FastAPI): точка подключения — Store.sync.post / Store.sync.on('plant').

   ЭТАП 5: КАЛИБРУЕМАЯ ФИЗИКА.  Чистые функции PINN.core (без состояния / Store / DOM: hOf, rthEff, tempSS, rkFromIR, kirchhoff, irJump, physGate, EKF-«виртуальный ИК-датчик»)
   считают и живой стенд, и обучение на архиве (PINNTrainer), и краш-тесты (песочница): «боевая» и «тестовая» физика не могут разойтись.
   Модель стыка (CIGRE TB 601, установившийся режим): ΔT = I²·R_пер·R_тепл(v),  R_тепл(v) = R_тепл(0)/(1 + β·v),  β = h₁/h₀,  h(v) = h₀ + h₁·v,  h₀ = 5,7 Вт/(м²·К).
   Коэффициенты cal = {Rth, h1, kirTol} лежат в Store.cal (результат калибровки на архиве, общий для вкладок; запись — CAN_EDIT_PINN). Без калибровки — прежние константы
   (C.RTH, h₁ = 3,8, допуск 6 К), поэтому поведение стенда и все прежние сценарии не меняются. Ветер v (м/с) — необязательное поле протокола HardwareLink (метео-модуль BME280 + анемометр);
   если его нет, а в реестре Store.sensors есть MPU6050, скорость ветра грубо оценивается по вибрации (ЭВРИСТИКА: 0,02 g на 1 м/с над фоном — не измерение, поэтому только при привязанном MPU6050).
   Реестр Store.sensors (SensorAutoDetect) определяет, какие формулы «привязаны» к узлам: PINN.bindings() отдаёт их с признаком live (данные этой роли реально идут).
   «Виртуальный датчик» EKF (состояние [T, R_пер], прогноз по I(t) при слепом ИК) живёт в ядре и в краш-тесте №3; в живой ingest-цепочке он НЕ включён —
   принцип этапа 3 «чего датчик не прислал, того не показываем» важнее.

   События (window): abai:sim (каждый такт, detail = state), abai:source {source, prev}, abai:alarm {kind, active, ...}, abai:ats {to, auto, reason}, abai:scenario {name, phase},
   abai:spoof {raw, filtered}, abai:dgu {state, auto}, abai:plugin-alarm {id, note}, abai:plugin-error {id, message}, abai:cmdfail {name}; у событий, принятых от ведущей вкладки, detail.remote = true,
   у событий от удалённой команды — detail.by = {id, fio, role}.
   API: window.PINN. Python-плагины здесь НЕ исполняются (Phase 2: сервер FastAPI). */
(function (g) {
'use strict';
const C = { U0: 110.2, I0: 780, T0: 42.4, TEND: 85, TAMB: -18, R0: 14.2, REND: 95, F0: 31.5, FEND: 12, RUL0: 4200, RULEND: 15, FREQ0: 3.2, ACC0: 0.18, SOC0: 98, LTOT: -18.4, HEAT_DUR: 18, SPOOF_DUR: 14 };
C.K = C.R0 * Math.sqrt(C.F0);                                             // 79.7 µΩ·√kN
C.FILM = C.REND / (C.K / Math.sqrt(C.FEND));                              // 4.129: при F = 12 кН и пленке 4.13 → R_k = 95 µΩ
C.RULC = Math.log(C.RUL0 / C.RULEND) / (C.REND / C.R0 - 1);               // RUL(95 µΩ) = 15 мин
C.RTH = (C.T0 - C.TAMB) / (C.I0 * C.I0 * C.R0 * 1e-6);                    // 6.99 К/Вт: тепловое сопротивление стыка стенда (для R_k = ΔP / I² по измерениям)
const SQ3 = Math.sqrt(3), SPAN = 120;                                     // хранение истории, с

/* ======================= ЭТАП 5: ЧИСТОЕ ЯДРО ФИЗИКИ (PINN.core) ======================= */
const H0 = 5.7, CAL_DEF = Object.freeze({ Rth: C.RTH, h1: 3.8, kirTol: 6 });
const core = (() => {
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mk = c => ({ Rth: num(c && c.Rth, CAL_DEF.Rth), h1: num(c && c.h1, CAL_DEF.h1), kirTol: num(c && c.kirTol, CAL_DEF.kirTol) });
  const hOf = (v, h1) => H0 + h1 * Math.max(0, num(v, 0));                                     // h(v) = h₀ + h₁·v
  const rthEff = (cal, v) => cal.Rth * H0 / hOf(v, cal.h1);                                      // R_тепл(v) = R_тепл(0) / (1 + β·v)
  const dTss = (I, Rk, v, cal) => I * I * Rk * 1e-6 * rthEff(cal, v);                           // ΔT установившийся, К (R_пер в мкОм, I в А)
  const tempSS = (I, Rk, Ta, v, cal) => Ta + dTss(I, Rk, v, cal);
  const rkFromIR = (T, Ta, I, v, cal) => (I > 0 ? Math.max(0, (T - Ta) / rthEff(cal, v)) / (I * I) * 1e6 : 0);   // обратная задача: R_пер = ΔT / R_тепл / I²
  const windFromVib = acc => clamp((num(acc, 0) - C.ACC0) / 0.02, 0, 40);                       // ЭВРИСТИКА (не измерение): 0,02 g на 1 м/с над фоновой вибрацией
  /* Кирхгоф узла: ΣI_вх = ΣI_вых. tol — доля (0,05 = класс 5 %). res — относительная невязка. */
  const kirchhoff = (Iin, outs, tol) => {
    const s = (Array.isArray(outs) ? outs : []).reduce((a, b) => a + num(b, 0), 0), a = num(Iin, 0), ref = Math.max(Math.abs(a), Math.abs(s), 1), res = Math.abs(a - s) / ref;
    return { res, ok: res <= (tol == null ? 0.05 : tol) };
  };
  /* Скачок ИК при неизменном токе (одиночный, больше допуска и от прошлого отсчёта, и от оценки) — нефизичен. Те же условия, что были в ingest() до этапа 5. */
  const irJump = (raw, lastRaw, est, I, lastI, cal, hasI) => {
    const steady = !hasI || lastI == null || Math.abs(I - lastI) <= 0.1 * Math.max(I, 50);
    return steady && lastRaw != null && Math.abs(raw - lastRaw) > cal.kirTol && Math.abs(raw - est) > cal.kirTol;
  };
  /* Шлюз физичности пакета: (1) Кирхгоф по токам, (2) тепловая инерция — температура не может уйти от прошлого значения дальше, чем позволяет релаксация к установившемуся значению при данном токе
     (запас ×1,5 + допуск). s = {Iin, outs, kirFrac, I, Rk, Ta, v, raw, prev, dt, tau} → {ok, why: '' | 'KIRCHHOFF' | 'INERTIA'}. */
  const physGate = (s, cal) => {
    const k = kirchhoff(s.Iin, s.outs, s.kirFrac);
    if (!k.ok) return { ok: false, why: 'KIRCHHOFF', res: k.res };
    const Tss = tempSS(s.I, s.Rk, s.Ta, s.v, cal), lim = Math.abs(Tss - s.prev) * (1 - Math.exp(-s.dt / s.tau)) * 1.5 + cal.kirTol;
    if (Math.abs(s.raw - s.prev) > lim) return { ok: false, why: 'INERTIA', lim };
    return { ok: true, why: '' };
  };
  /* Расширенный фильтр Калмана: состояние [T, R_пер]; процесс T' = (T_уст(I, R_пер, v) − T)/τ, R_пер ≈ const (случайное блуждание). z = ИК-температура или null:
     ИК «слепой» → чистый прогноз по I(t) на последней оценке R_пер («виртуальный датчик»), ковариация растёт. u = {I, Ta, v, dt, tau}; sig — СКО ИК-датчика, К. */
  const ekfNew = (T, Rk) => ({ T, Rk, p00: 4, p01: 0, p11: Math.pow(0.2 * Math.max(Rk, 1), 2) });
  const ekfPredict = (f, u, cal) => {                                                              // прогноз по I(t): T' = (T_уст − T)/τ, R_пер ≈ const
    const a = Math.exp(-u.dt / u.tau), b = 1 - a, k = u.I * u.I * 1e-6 * rthEff(cal, u.v), Tss = u.Ta + k * f.Rk;
    const F00 = a, F01 = b * k, qT = 0.01 * u.dt, qR = Math.pow(0.0003 * Math.max(f.Rk, 1), 2) * u.dt;
    return { T: f.T * a + Tss * b, Rk: f.Rk, p00: F00 * F00 * f.p00 + 2 * F00 * F01 * f.p01 + F01 * F01 * f.p11 + qT, p01: F00 * f.p01 + F01 * f.p11, p11: f.p11 + qR };
  };
  const ekfUpdate = (fp, z, sig) => {                                                              // коррекция по ИК-отсчёту z (H = [1, 0])
    const S = fp.p00 + sig * sig, K0 = fp.p00 / S, K1 = fp.p01 / S, y = z - fp.T;
    return { T: fp.T + K0 * y, Rk: Math.max(0, fp.Rk + K1 * y), p00: fp.p00 * sig * sig / S, p01: fp.p01 * sig * sig / S, p11: fp.p11 - fp.p01 * fp.p01 / S };
  };
  const ekfStep = (f, u, z, cal, sig) => { const fp = ekfPredict(f, u, cal); return z != null && isFinite(z) ? ekfUpdate(fp, z, sig) : fp; };
  /* Фильтр Кирхгофа (шаг): a = {est, lastT, lastI} — оценка и прошлые отсчёты; gd = {until, raw, active, est} — удержание. Тот же код — в ingest() живого стенда и в краш-тестах. */
  const guardStep = (a, gd, raw, I, hasI, dt, now, cal, hold, gOn) => {
    if (a.est === null) a.est = raw;
    const flagged = !!(gOn && irJump(raw, a.lastT, a.est, I, a.lastI, cal, hasI)), filtered = a.est;
    if (flagged) { gd.until = now + hold; gd.raw = Math.max(gd.raw, raw); }
    a.lastT = raw; a.lastI = hasI ? I : null;
    gd.active = !!gOn && now < gd.until;
    if (!gd.active) { gd.raw = 0; a.est = lerpk(a.est, raw, dt, 1.5); }
    gd.est = a.est;
    return { flagged, filtered, active: gd.active, out: gd.active ? a.est : raw };
  };
  return Object.freeze({ H0, DEF: CAL_DEF, mk, hOf, rthEff, dTss, tempSS, rkFromIR, windFromVib, kirchhoff, irJump, physGate, ekfNew, ekfPredict, ekfUpdate, ekfStep, guardStep });
})();
const rnd = Math.random, gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.732;
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const lerpk = (cur, tgt, dt, tau) => cur + (tgt - cur) * (1 - Math.exp(-dt / tau));
const emitLocal = (n, d) => g.dispatchEvent(new CustomEvent(n, { detail: d }));
const ST = () => g.Store, plugOn = id => !!(ST() && ST().plugins.enabled(id)), plugP = id => { const p = ST() && ST().plugins.get(id); return (p && p.params) || {}; };
const DEMO = () => !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
/* Калибровка: Store.cal (общая для вкладок). Без Store / без калибровки — прежние константы ядра; точное C.RTH сохраняется, пока коэффициенты штатные (6,99 К/Вт — это его округление). */
function cal() {
  const s = ST(), c = s && s.cal; if (!c) return { Rth: CAL_DEF.Rth, h1: CAL_DEF.h1, kirTol: CAL_DEF.kirTol };
  const v = c.vals(); return core.mk({ Rth: c.isDefault() ? CAL_DEF.Rth : v.Rth, h1: v.h1, kirTol: v.kirTol });
}
/* Привязки датчиков (Store.sensors ← SensorAutoDetect): роль → признак «данные этой роли реально идут» (у симулятора идут все). Кэш сбрасывается по abai:sensors. */
const ROLE_HAVE = { ir: 'T', cur: 'I', vib: 'acc', meteo: 'Ta', lto: 'vdc' };
let boundCache = null;
const boundRoles = () => {
  if (boundCache) return boundCache;
  const s = ST(), set = new Set(); try { if (s && s.sensors) s.sensors.list().forEach(r => set.add(r.role)); } catch (e) { /* реестр недоступен */ }
  return (boundCache = set);
};
function bindings() {
  const s = ST(); if (!s || !s.sensors) return [];
  return s.sensors.list().map(r => Object.assign({}, r, { live: S.source === 'sim' ? true : !!(S.have && S.have[ROLE_HAVE[r.role]]) }));
}
const HWL = () => g.HardwareLink || null, PH = () => g.PluginHost || null, DBS = () => g.UsersDB || null;
const HAVE_KEYS = ['T', 'Ta', 'I', 'U', 'S', 'acc', 'freq', 'vdc', 'soc', 'ltoT', 'Rk', 'F', 'rul'];
const allHave = v => { const o = { sw: false, v: false }; HAVE_KEYS.forEach(k => { o[k] = v; }); return o; };      // v (ветер) в симуляторе не моделируется — только из пакета оборудования

/* ---------- топология для графа ---------- */
const TOPO = {
  nodes: [
    { id: 'in1', kind: 'source', k: 'node.in1', r: 17 }, { id: 'in2', kind: 'source', k: 'node.in2', r: 17, res: true },
    { id: 'ats', kind: 'breaker', k: 'node.ats', r: 14, res: true }, { id: 'bus1', kind: 'bus', k: 'node.bus1', r: 15 }, { id: 'bus2', kind: 'bus', k: 'node.bus2', r: 15 },
    { id: 'joint', kind: 'joint', k: 'node.joint', r: 19, crit: true }, { id: 's_ir', kind: 'sensor', k: 'node.s_ir', r: 9, sensor: 'MLX90614-IR-01' },
    { id: 's_cur', kind: 'sensor', k: 'node.s_cur', r: 9, sensor: 'INA219-CUR-01' }, { id: 's_vib', kind: 'sensor', k: 'node.s_vib', r: 9, sensor: 'MPU6050-VIB-01' },
    { id: 'core', kind: 'core', k: 'node.core', r: 20 }, { id: 'lto', kind: 'backup', k: 'node.lto', r: 14, res: true, sensor: 'LTO-BAT-BUF' }, { id: 'dgu', kind: 'backup', k: 'node.dgu', r: 14, res: true }
  ],
  edges: [
    { id: 'e_in1_joint', a: 'in1', b: 'joint', t: 'power', fx: 'I = I₁' }, { id: 'e_joint_bus1', a: 'joint', b: 'bus1', t: 'power', fx: 'ΔU = I · R_k' },
    { id: 'e_in2_bus2', a: 'in2', b: 'bus2', t: 'power', res: true }, { id: 'e_bus2_ats', a: 'bus2', b: 'ats', t: 'power', res: true }, { id: 'e_ats_bus1', a: 'ats', b: 'bus1', t: 'power', res: true, fx: 'ΣI = 0' },
    { id: 'e_ir_joint', a: 's_ir', b: 'joint', t: 'sensor', fx: 'R_k = ΔP / I²' }, { id: 'e_cur_bus1', a: 's_cur', b: 'bus1', t: 'sensor', fx: 'S = √3·U·I' }, { id: 'e_vib_bus1', a: 's_vib', b: 'bus1', t: 'sensor', fx: 'a_rms' },
    { id: 'e_ir_core', a: 's_ir', b: 'core', t: 'tele' }, { id: 'e_cur_core', a: 's_cur', b: 'core', t: 'tele' }, { id: 'e_vib_core', a: 's_vib', b: 'core', t: 'tele' },
    { id: 'e_core_ats', a: 'core', b: 'ats', t: 'cmd', res: true, fx: 'RUL ≤ RUL_min → ATS' },
    { id: 'e_lto_core', a: 'lto', b: 'core', t: 'backup', res: true }, { id: 'e_lto_ats', a: 'lto', b: 'ats', t: 'backup', res: true }, { id: 'e_dgu_lto', a: 'dgu', b: 'lto', t: 'backup', res: true }, { id: 'e_dgu_bus1', a: 'dgu', b: 'bus1', t: 'backup', res: true }
  ]
};

/* ---------- состояние ---------- */
const S = {};
const series = {};                                                        // имя → {t:[мс], v:[], r:[сырое]}
const SERIES_KEYS = ['temp', 'cur', 'acc', 'vdc', 'rk', 'volt'];
let packets = [], timer = 0, wanderP = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
let sp = { next: 0, until: 0, off: 0, first: true };
let pluginErr = {}, pluginAlarm = {};
let sinceBlackout = 0, hw = { last: 0, lastEmit: 0, est: null, lastT: null, lastI: null, rk: null }, hbAt = 0;
/* Этап 4: роль вкладки и общий якорь */
let leader = true, lead = null, booting = false, haveState = false, awaitFull = false, dirty = false, lastAnchor = 0, unsub = null, actor = null;
const stats = { out: 0, inn: 0, cmdOut: 0, cmdIn: 0, taken: 0, lost: 0, anchors: 0 };
const KEY_PLANT = 'abai.plant_state', MAX_AGE_MS = 12 * 3600e3, ANCHOR_EVERY_MS = 2000;
const SCEN = ['heat', 'spoof', 'blackout'];

const nominal = () => ({
  running: false, source: 'none', have: allHave(false), live: false, Ta: C.TAMB, v: 0, ts: Date.now(), scenario: 'none', scenT: 0, h: 0, hT: 0,
  U: C.U0, I: C.I0, S: SQ3 * C.U0 * C.I0 / 1000, mU: C.U0, mI: C.I0, mS: SQ3 * C.U0 * C.I0 / 1000, Tt: C.T0, Traw: C.T0, T: C.T0, Rk: C.R0, F: C.F0, P: C.I0 * C.I0 * C.R0 * 1e-6, rul: C.RUL0,
  freq: C.FREQ0, acc: C.ACC0, vdc: 220.4, soc: C.SOC0, ltoT: C.LTOT,
  in1: 'closed', in2: 'closed', ats: 'open', dgu: 'standby', src: 'IN1', dguAt: 0,
  guard: { active: false, until: 0, raw: 0, est: C.T0 }, link: { ina: true }, spoofSeen: false,
  alarm: { active: false, kind: '', since: 0, acked: false }, status: {}, vibState: 'ok', ltoState: 'standby', cmdUntil: 0
});
function freshSeries() {
  Object.keys(series).forEach(k => delete series[k]);
  SERIES_KEYS.forEach(k => { series[k] = { t: [], v: [], r: [] }; });
  packets = [];
}
function fresh() {
  Object.assign(S, nominal());
  freshSeries(); sp = { next: 0, until: 0, off: 0, first: true }; pluginAlarm = {}; sinceBlackout = 0;
  hw = { last: 0, lastEmit: 0, est: null, lastT: null, lastI: null, rk: null };
}
const wander = (t, a, b, i) => Math.sin(t / 37.3 + wanderP[i]) * a + Math.sin(t / 11.1 + wanderP[(i + 1) % 4]) * b;
const jointI = () => (S.in1 === 'closed' && S.U > 5 ? S.I : 0);
const rulOf = rk => C.RUL0 * Math.exp(-C.RULC * (rk / C.R0 - 1));

/* ======================= ЭТАП 4: СВЯЗЬ МЕЖДУ ВКЛАДКАМИ ======================= */
const SYNC = () => (ST() && ST().sync) || null;
const ME = () => (SYNC() ? SYNC().id : '');
const FWD = { 'abai:alarm': 1, 'abai:ats': 1, 'abai:dgu': 1, 'abai:scenario': 1, 'abai:spoof': 1, 'abai:source': 1, 'abai:plugin-alarm': 1, 'abai:plugin-error': 1, 'abai:cmdfail': 1 };
const SNAP_KEYS = ['source', 'have', 'live', 'Ta', 'v', 'ts', 'scenario', 'scenT', 'h', 'hT', 'U', 'I', 'S', 'mU', 'mI', 'mS', 'Tt', 'Traw', 'T', 'Rk', 'F', 'P', 'rul', 'freq', 'acc', 'vdc', 'soc', 'ltoT',
  'in1', 'in2', 'ats', 'dgu', 'src', 'dguAt', 'guard', 'link', 'spoofSeen', 'alarm', 'status', 'vibState', 'ltoState', 'cmdUntil'];
const NUMF = { Ta: [-100, 80], v: [0, 80], ts: [0, 4e12], scenT: [0, 1e7], h: [0, 1], hT: [0, 1], U: [0, 500], I: [0, 6000], S: [0, 2000], mU: [0, 500], mI: [0, 6000], mS: [0, 2000], Tt: [-100, 500], Traw: [-100, 3000], T: [-100, 500],
  Rk: [0, 1e5], F: [0, 200], P: [0, 1e7], rul: [0, 1e7], freq: [0, 200], acc: [0, 100], vdc: [0, 500], soc: [0, 100], ltoT: [-100, 120], dguAt: [0, 4e12], cmdUntil: [0, 4e12] };
const ENUMF = { source: ['sim', 'hw', 'none'], scenario: ['none'].concat(SCEN), in1: ['open', 'closed'], in2: ['open', 'closed'], ats: ['open', 'closed'], dgu: ['standby', 'starting', 'active'],
  src: ['IN1', 'IN2', 'LTO', 'DGU'], vibState: ['ok', 'warn', 'err', 'off'], ltoState: ['standby', 'discharge', 'charge'] };
const SENSOR_IDS = ['MLX90614-IR-01', 'INA219-CUR-01', 'MPU6050-VIB-01', 'LTO-BAT-BUF'];
const fin = (v, d) => { v = +v; return isFinite(v) ? v : d; };
const clampn = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* Снимок физического состояния (для такта, события и якоря). Только простые типы: безопасно для structured clone и JSON. */
function snap() { const o = {}; SNAP_KEYS.forEach(k => { const v = S[k]; o[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; }); return o; }
const extra = () => ({ sb: sinceBlackout, sp: { next: sp.next, until: sp.until, off: sp.off, first: !!sp.first }, pe: pluginErr });
/* Всё, что пришло извне (якорь из localStorage, такт из другой вкладки, ответ «full»), проходит через очистку: типы, перечисления, диапазоны.
   Подправленный вручную localStorage не может положить в интерфейс NaN, объект вместо числа или чужое значение перечисления. */
function cleanSnap(r) {
  const o = nominal(); delete o.running; r = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  Object.keys(NUMF).forEach(k => { if (r[k] != null && isFinite(+r[k])) o[k] = clampn(+r[k], NUMF[k][0], NUMF[k][1]); });
  Object.keys(ENUMF).forEach(k => { if (ENUMF[k].indexOf(r[k]) >= 0) o[k] = r[k]; });
  ['live', 'spoofSeen'].forEach(k => { if (typeof r[k] === 'boolean') o[k] = r[k]; });
  if (r.have && typeof r.have === 'object') { const h = allHave(false); Object.keys(h).forEach(k => { h[k] = r.have[k] === true; }); o.have = h; }
  if (r.guard && typeof r.guard === 'object') o.guard = { active: r.guard.active === true, until: clampn(fin(r.guard.until, 0), 0, 4e12), raw: clampn(fin(r.guard.raw, 0), -100, 3000), est: clampn(fin(r.guard.est, C.T0), -100, 500) };
  if (r.link && typeof r.link === 'object') o.link = { ina: r.link.ina !== false };
  if (r.alarm && typeof r.alarm === 'object') o.alarm = { active: r.alarm.active === true, kind: ['heat', 'false', 'blackout'].indexOf(r.alarm.kind) >= 0 ? r.alarm.kind : '', since: clampn(fin(r.alarm.since, 0), 0, 4e12), acked: r.alarm.acked === true };
  if (!o.alarm.active) o.alarm = { active: false, kind: '', since: 0, acked: false };
  o.status = {}; SENSOR_IDS.forEach(id => { const v = r.status && r.status[id]; o.status[id] = ['ok', 'warn', 'err', 'off'].indexOf(v) >= 0 ? v : 'ok'; });
  return o;
}
function cleanExtra(x) {
  x = x && typeof x === 'object' ? x : {}; const p = x.sp && typeof x.sp === 'object' ? x.sp : {};
  const pe = {}; if (x.pe && typeof x.pe === 'object') Object.keys(x.pe).slice(0, 40).forEach(id => { if (typeof x.pe[id] === 'string') pe[String(id).slice(0, 60)] = x.pe[id].slice(0, 200); });
  return { sb: clampn(fin(x.sb, 0), 0, 1e7), sp: { next: clampn(fin(p.next, 0), 0, 4e12), until: clampn(fin(p.until, 0), 0, 4e12), off: clampn(fin(p.off, 0), 0, 500), first: p.first !== false }, pe };
}
/* принять очищенный снимок: S, модульные переменные тактов, при смене источника — история графиков не смешивается */
function adoptSnap(c, x) {
  const run = S.running, old = S.source;
  Object.assign(S, c); S.running = run;
  if (x) { sinceBlackout = x.sb; sp = x.sp; pluginErr = x.pe; }
  if (c.source !== old) freshSeries();
}
function packSeries(ts) {                                                  // сжатая история для якоря: ≤ 1 точка в секунду, время — десятые доли секунды от ts
  const out = {};
  SERIES_KEYS.forEach(k => {
    const s = series[k], t = [], v = [], r = []; let prev = Infinity;
    for (let i = s.t.length - 1; i >= 0 && t.length < 130; i--) if (prev === Infinity || prev - s.t[i] >= 900) { t.push(Math.round((s.t[i] - ts) / 100)); v.push(s.v[i]); r.push(s.r[i]); prev = s.t[i]; }
    out[k] = { t: t.reverse(), v: v.reverse(), r: r.reverse() };
  });
  return out;
}
function unpackSeries(h, ts) {
  freshSeries(); if (!h || typeof h !== 'object') return;
  SERIES_KEYS.forEach(k => {
    const a = h[k]; if (!a || !Array.isArray(a.t) || !Array.isArray(a.v) || !Array.isArray(a.r) || a.t.length !== a.v.length || a.t.length !== a.r.length || a.t.length > 400) return;
    const s = series[k]; let prev = -Infinity;
    for (let i = 0; i < a.t.length; i++) { const t = ts + fin(a.t[i], NaN) * 100, v = fin(a.v[i], NaN), r = fin(a.r[i], NaN); if (isFinite(t) && isFinite(v) && isFinite(r) && t > prev) { s.t.push(t); s.v.push(v); s.r.push(r); prev = t; } }
  });
}

/* ---------- якорь abai.plant_state ---------- */
const memStore = {};
const lsGet = k => { try { return g.localStorage.getItem(k); } catch (e) { return k in memStore ? memStore[k] : null; } };
const lsSet = (k, v) => { memStore[k] = v; try { g.localStorage.setItem(k, v); } catch (e) { /* остаётся в памяти вкладки */ } };
const lsDel = k => { delete memStore[k]; try { g.localStorage.removeItem(k); } catch (e) { /* ok */ } };
function readAnchor() {
  const raw = lsGet(KEY_PLANT); if (!raw) return null;
  let a; try { a = JSON.parse(raw); } catch (e) { return null; }
  if (!a || a.v !== 1 || !a.s || typeof a.s !== 'object' || !isFinite(+a.ts)) return null;
  const age = Date.now() - a.ts; if (age > MAX_AGE_MS || age < -60000) return null;                    // старше 12 часов или «из будущего»: подстанция начинается заново
  const s = cleanSnap(a.s); s.ts = a.ts;
  return { ts: +a.ts, s, x: cleanExtra(a.x), h: a.h, by: String(a.by || '') };
}
function persist(force) {
  if (!S.running || !leader || S.source !== 'sim') return;
  const now = Date.now(); if (!force && !dirty && now - lastAnchor < ANCHOR_EVERY_MS) return;
  dirty = false; lastAnchor = now; stats.anchors++;
  const a = { v: 1, ts: S.ts, by: ME(), s: snap(), x: extra(), h: packSeries(S.ts) };
  lsSet(KEY_PLANT, JSON.stringify(a, (k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
}
const dropAnchor = () => lsDel(KEY_PLANT);

/* ---------- сообщения между вкладками ---------- */
function wire(k, o) { const y = SYNC(); if (!y) return false; o.k = k; return y.post('plant', o); }
const bearer = () => { try { return ST().session.bearer() || ''; } catch (e) { return ''; } };
function forward(c, a) { const tok = bearer(); if (!tok || !SYNC()) return false; stats.cmdOut++; return wire('cmd', { c, a, tok }); }
/* единственная точка рассылки событий: свои — сразу слушателям; ведущая вкладка ещё и остальным вкладкам (со снимком состояния на момент события) */
function emit(n, d) {
  if (actor && FWD[n]) d = Object.assign({}, d, { by: actor });
  emitLocal(n, d);
  if (FWD[n] && S.running) { dirty = true; if (leader) { stats.out++; wire('ev', { n, d, snap: snap(), x: extra() }); } }
}
function pushSeries(now) {                                                 // история для спарклайнов; в режиме hw — только реально пришедшие величины
  const H = S.have, push = (k, v, raw) => { const s = series[k]; s.t.push(now); s.v.push(v); s.r.push(raw == null ? v : raw); const cut = now - SPAN * 1000; while (s.t.length && s.t[0] < cut) { s.t.shift(); s.v.shift(); s.r.shift(); } };
  if (H.T) push('temp', S.T, S.Traw); if (H.I) push('cur', S.mI); if (H.acc) push('acc', S.acc); if (H.vdc) push('vdc', S.vdc); if (H.Rk) push('rk', S.Rk); if (H.U) push('volt', S.mU);
}
/* ведомая вкладка: такт ведущей */
function applyTick(d) {
  stats.inn++; adoptSnap(cleanSnap(d.s), cleanExtra(d.x)); pushSeries(S.ts);
  if (d.pk && typeof d.pk === 'object') { packets.push(d.pk); if (packets.length > 5) packets.shift(); }
  emitLocal('abai:sim', S);
}
function applyEvent(d) {
  if (!FWD[d.n]) return;
  stats.inn++; adoptSnap(cleanSnap(d.snap), cleanExtra(d.x));
  emitLocal(d.n, Object.assign({}, d.d && typeof d.d === 'object' ? d.d : {}, { remote: true })); emitLocal('abai:sim', S);
}
function applyFull(d) {
  stats.inn++; adoptSnap(cleanSnap(d.snap), cleanExtra(d.x));
  if (d.ser && typeof d.ser === 'object') SERIES_KEYS.forEach(k => { const a = d.ser[k]; if (a && Array.isArray(a.t) && Array.isArray(a.v) && Array.isArray(a.r) && a.t.length === a.v.length && a.t.length === a.r.length && a.t.length <= 600) series[k] = { t: a.t.map(Number), v: a.v.map(Number), r: a.r.map(Number) }; });
  packets = Array.isArray(d.pk) ? d.pk.slice(-5) : []; awaitFull = false; emitLocal('abai:sim', S);
}
const sendFull = () => { stats.out++; wire('full', { snap: snap(), x: extra(), ser: series, pk: packets }); };
function onWire(m) {
  if (m.key) return;                                                       // якорь в localStorage: при живом канале такты важнее, при холодном старте якорь читает start()
  const d = m.data; if (!d || typeof d !== 'object' || !S.running) return;
  if (d.k === 'cmd') { if (leader) runCmd(d); return; }
  if (d.k === 'hello') { if (leader) sendFull(); return; }
  if (leader) { if (d.k === 'tick' || d.k === 'ev') { if (lead) lead.beat(); } return; }      // два «ведущих»: пересчитать выборы по heartbeat
  if (d.k === 'tick') applyTick(d); else if (d.k === 'ev') applyEvent(d); else if (d.k === 'full') applyFull(d);
}
const tickOut = pk => { if (leader && S.running) { stats.out++; wire('tick', { s: snap(), x: extra(), pk: pk || null }); } };

/* команда из ведомой вкладки: подпись токена, право, затем обычное выполнение; автор события — владелец токена */
function runCmd(d) {
  const v = typeof d.tok === 'string' && DBS() ? DBS().verifySession(d.tok) : null;
  if (!v || !v.ok) return;                                                 // без действующей подписи команда не исполняется
  stats.cmdIn++; const pm = v.payload.pm || [], a = Array.isArray(d.a) ? d.a : [];
  actor = { id: v.user.id, fio: v.user.fio, role: v.user.role, login: v.user.login };
  try {
    if (d.c === 'act') { if (['transfer', 'return', 'dgu.start', 'dgu.stop'].indexOf(a[0]) >= 0 && pm.indexOf('CAN_SWITCH_RELAY') >= 0) execAct(String(a[0])); }
    else if (d.c === 'ack') { if (pm.indexOf('CAN_SWITCH_RELAY') >= 0) ack(); }
    else if (d.c === 'scenario') execScenario(String(a[0]));
    else if (d.c === 'reset') { if (S.source === 'sim') reset(false); }
  } finally { actor = null; }
}

/* выборы ведущей вкладки: видимая вкладка и вкладка с живым оборудованием важнее */
function prio() {
  let p = 0;
  try { const H = HWL(); if (H && H.isFresh && H.isFresh()) p += 2; } catch (e) { /* ok */ }
  try { if (g.document && g.document.visibilityState === 'visible') p += 1; } catch (e) { /* ok */ }
  return p;
}
function onRole(is) {
  leader = is; if (booting || !S.running) return;
  if (is) {                                                                // стали ведущей: догнать физику с последнего принятого такта, запустить плагины и таймер
    stats.taken++; const now = Date.now(); hw = { last: 0, lastEmit: 0, est: null, lastT: null, lastI: null, rk: null };
    advance(now, true); syncPlugins(); restartTimer(); persist(true);
  } else {                                                                 // уступили: больше не считаем, плагины не гоняем, просим у ведущей полный снимок
    stats.lost++; clearInterval(timer); timer = 0; const H = PH(); if (H) H.stop(); awaitFull = true; wire('hello', {});
  }
}

/* ---------- пользовательские JS-плагины: исполняет PluginHost (Web Worker); здесь только вызов и разбор ответов (только ведущая вкладка) ---------- */
function runPlugins(pk) { const H = PH(); if (H) H.tick({ packet: pk, state: { src: S.src, ats: S.ats, scenario: S.scenario } }); }
function onPluginResult(r) {
  if (!S.running || !leader || !r) return;
  if (r.ok) {
    const on = !!r.alarm;
    if (on && !pluginAlarm[r.id]) emit('abai:plugin-alarm', { id: r.id, note: r.note || '' });
    pluginAlarm[r.id] = on; delete pluginErr[r.id];
  } else {
    const m = r.message || 'ERROR';
    if (pluginErr[r.id] !== m) { pluginErr[r.id] = m; emit('abai:plugin-error', { id: r.id, message: m, disabled: !!r.disabled }); }
  }
}
const syncPlugins = () => { const H = PH(); if (H && ST() && leader) H.sync(ST().plugins.list()); };

/* ---------- один такт физики ---------- */
function step(dt, at, quiet) {
  const now = at || Date.now(), thr = ST().thr.all(), tSec = now / 1000;
  const blackout = S.scenario === 'blackout';
  /* сценарии */
  if (S.scenario !== 'none') {
    S.scenT += dt;
    if (S.scenario === 'heat') S.hT = smooth(S.scenT / C.HEAT_DUR);
    if (S.scenario === 'spoof' && S.scenT > C.SPOOF_DUR) endScenario();
    if (S.scenario === 'heat' && S.scenT > 55) endScenario();
  } else S.hT = 0;
  const energized = S.in1 === 'closed' && S.U > 5;
  if (energized) { if (S.h < S.hT) S.h = S.hT; else if (S.h > S.hT) S.h = Math.max(S.hT, S.h - 0.8 * dt); }   // дефектный стык деградирует только под током

  /* электрика */
  const Ut = blackout ? 0 : C.U0 + wander(tSec, 0.05, 0.03, 0), It = blackout ? 0 : C.I0 + wander(tSec, 4, 2.5, 1);
  S.U = Math.max(0, lerpk(S.U, Ut, dt, Ut < S.U ? 0.35 : 1.4) + gauss() * 0.012);
  S.I = Math.max(0, lerpk(S.I, It, dt, 0.3) + gauss() * 0.9);
  if (blackout && S.U < 0.3) { S.U = 0; S.I = Math.min(S.I, 0.4) * 0; }
  S.S = SQ3 * S.U * S.I / 1000; S.live = S.U > 5;
  S.link.ina = plugOn('IEC61850-RX-TAP');                                      // без шлюза МЭК 61850 измерения INA219 «замирают» (LINK LOST)
  if (S.link.ina) { S.mU = S.U; S.mI = S.I; S.mS = S.S; }
  /* стык: Хольм + тепловая инерция */
  S.F = C.F0 + (C.FEND - C.F0) * S.h;
  const film = 1 + (C.FILM - 1) * Math.pow(S.h, 1.4);
  S.Rk = C.K / Math.sqrt(S.F) * film + gauss() * 0.03;
  S.rul = rulOf(S.Rk);
  const Ij = jointI(), Tload = C.T0 + (C.TEND - C.T0) * S.h, Tss = C.TAMB + (Tload - C.TAMB) * Math.pow(Ij / C.I0, 2);
  S.Tt = lerpk(S.Tt, Tss, dt, Tss < S.Tt ? 9 : (S.scenario === 'heat' ? 0.8 : 2.2));
  S.P = Ij * Ij * S.Rk * 1e-6;
  /* ИК-датчик + помеха пурги */
  const sigma = plugOn('LWIR-BLIZZARD-FILTER') ? 0.10 : 0.45;
  if (S.scenario === 'spoof') {
    if (now >= sp.next) {                                                  // новый всплеск: нефизичный скачок ИК при неизменном токе
      sp.off = sp.first ? 49.3 : 28 + rnd() * 24; sp.until = now + (sp.first ? 1500 : 500 + rnd() * 1100); sp.next = sp.until + 1100 + rnd() * 1700; sp.first = false;
    }
  }
  const spoof = now < sp.until ? sp.off : 0;
  if (!spoof) sp.off = 0;
  S.Traw = S.Tt + gauss() * sigma + spoof;
  const est = S.Tt + gauss() * 0.06, gp = plugP('PINN-KIRCHHOFF-GUARD'), hold = (+gp.hold_s || 6) * 1000, tol = cal().kirTol;                  // допуск невязки — из калибровки (по умолчанию 6 К)
  const gOn = plugOn('PINN-KIRCHHOFF-GUARD'), flagged = gOn && Math.abs(S.Traw - est) > tol;   // скачок ИК без изменения тока нефизичен
  S.guard.est = est;
  if (flagged) {
    S.guard.until = now + hold; S.guard.raw = Math.max(S.guard.raw, S.Traw);
    if (!S.spoofSeen && !quiet) { S.spoofSeen = true; emit('abai:spoof', { raw: S.Traw, filtered: est }); }
  }
  S.guard.active = gOn && now < S.guard.until;
  if (!S.guard.active) S.guard.raw = 0;
  S.T = flagged ? est : S.Traw;
  /* вибрация */
  S.freq = C.FREQ0 + wander(tSec, 0.06, 0.03, 2) + gauss() * 0.012;
  S.acc = Math.max(0.01, C.ACC0 + wander(tSec, 0.016, 0.008, 3) + gauss() * 0.004);
  /* LTO + ДГУ */
  if (blackout) {
    sinceBlackout += dt;
    const delay = +plugP('LTO-DGU-STARTER').start_delay_s || 3;
    if (plugOn('LTO-DGU-STARTER') && S.dgu === 'standby' && sinceBlackout > delay) { S.dgu = 'starting'; emit('abai:dgu', { state: 'starting', auto: true }); }
    if (S.dgu === 'starting' && sinceBlackout > delay + 3) { S.dgu = 'active'; S.dguAt = 0; emit('abai:dgu', { state: 'active', auto: true }); }
  }
  dguTick(now);
  const carrying = S.U < 5;
  S.soc = Math.max(1, Math.min(100, S.soc + (S.dgu === 'active' ? 0.03 : carrying ? -0.06 : (C.SOC0 - S.soc) * 0.05) * dt));
  S.vdc = 198 + 0.2286 * S.soc - (carrying ? 2.6 : 0) + gauss() * 0.05;
  S.ltoT = C.LTOT + wander(tSec, 0.25, 0.1, 1) + gauss() * 0.03;
  S.ltoState = carrying && S.dgu !== 'active' ? 'discharge' : S.dgu === 'active' ? 'charge' : 'standby';
  S.src = S.U < 5 ? (S.dgu === 'active' ? 'DGU' : 'LTO') : (S.in1 === 'closed' ? 'IN1' : 'IN2');
  S.vibState = S.acc >= thr.A_max ? 'err' : S.acc >= 0.75 * thr.A_max ? 'warn' : 'ok';

  /* тревоги и АВР */
  const rulMin = +plugP('ATS-AUTO-TRANSFER').rul_min || C.RULEND;
  const heat = S.T >= thr.T_max || (energized && S.rul <= rulMin + 0.001);
  if (S.alarm.active && S.alarm.acked && (S.alarm.kind === 'heat' || S.alarm.kind === 'false') && !heat && S.T < thr.T_max - 6) clearAlarm();   // защёлка: снимается после квитирования и устранения причины
  if (!S.alarm.active && heat && S.U > 5) {
    const real = S.Tt >= thr.T_max - 3 || S.rul <= rulMin + 0.001;
    raiseAlarm(real ? 'heat' : 'false', now);
    if (plugOn('ATS-AUTO-TRANSFER') && S.in1 === 'closed' && S.ats === 'open') transfer(true, real ? 'heat' : 'false');
  }
  if (blackout && !S.alarm.active) raiseAlarm('blackout', now);
  if (!blackout && S.alarm.active && S.alarm.kind === 'blackout') clearAlarm();

  /* статусы датчиков */
  const r = (v, lim) => (v >= lim ? 'err' : v >= 0.9 * lim ? 'warn' : 'ok');
  S.status = {
    'MLX90614-IR-01': S.alarm.active && (S.alarm.kind === 'heat' || S.alarm.kind === 'false') && S.T >= thr.T_max ? 'err' : (S.guard.active || S.Rk > 40 || r(S.T, thr.T_max) === 'warn' ? 'warn' : 'ok'),
    'INA219-CUR-01': !S.link.ina ? 'warn' : (blackout ? 'warn' : r(S.I, thr.I_max)),
    'MPU6050-VIB-01': S.vibState,
    'LTO-BAT-BUF': S.vdc < thr.U_min ? 'err' : (carrying || S.vdc < thr.U_min + 6 ? 'warn' : 'ok')
  };
  S.ts = now;

  publish(now, quiet);
}

/* история для спарклайнов, последние 5 пакетов, плагины, событие abai:sim, такт для остальных вкладок. */
function publish(now, quiet) {
  pushSeries(now);
  const H = S.have, n = (v, d) => +v.toFixed(d);
  const pk = { t: now, U: H.U ? n(S.mU, 2) : null, I: H.I ? n(S.mI, 1) : null, T: H.T ? n(S.T, 2) : null, Traw: H.T ? n(S.Traw, 2) : null, Rk: H.Rk ? n(S.Rk, 2) : null, F: H.F ? n(S.F, 2) : null, f: H.freq ? n(S.freq, 2) : null, a: H.acc ? n(S.acc, 3) : null, Vdc: H.vdc ? n(S.vdc, 2) : null, src: S.src, ats: S.ats, guard: S.guard.active };
  packets.push(pk); if (packets.length > 5) packets.shift();
  if (quiet) return;
  runPlugins({ temp: H.T ? S.T : null, cur: H.I ? S.mI : null, volt: H.U ? S.mU : null, vib: H.acc ? S.acc : null, vdc: H.vdc ? S.vdc : null });
  tickOut(pk); emitLocal('abai:sim', S);
}

function raiseAlarm(kind, at) { S.alarm = { active: true, kind, since: at || Date.now(), acked: false }; emit('abai:alarm', { kind, active: true, T: S.T, rul: S.rul }); }
function clearAlarm() { const k = S.alarm.kind; S.alarm = { active: false, kind: '', since: 0, acked: false }; emit('abai:alarm', { kind: k, active: false }); }
/* квитирование: на ведущей — сразу; на ведомой — команда ведущей (подпись токена), ответ «квитировано» дают состояние и событие, пришедшие следом */
function ack() {
  if (!S.alarm.active || S.alarm.acked) return false;
  if (!leader && SYNC() && !actor) return forward('ack', []);
  S.alarm.acked = true; emit('abai:alarm', { kind: S.alarm.kind, active: true, acked: true }); return true;
}

/* команда в сторону оборудования (режим hw): коммутации и ДГУ уходят в ESP32 / шлюз; сбой отправки — событие abai:cmdfail */
const HW_CMD = { transfer: { cmd: 'ats', to: 2 }, 'return': { cmd: 'ats', to: 1 }, 'dgu.start': { cmd: 'dgu', on: 1 }, 'dgu.stop': { cmd: 'dgu', on: 0 } };
function hwCmd(name) {
  if (S.source !== 'hw' || !HWL() || !HW_CMD[name]) return;
  HWL().send(HW_CMD[name]).then(ok => { if (!ok) emit('abai:cmdfail', { name }); }, () => emit('abai:cmdfail', { name }));
}
function transfer(auto, reason) {
  if (S.in1 !== 'closed' || S.ats !== 'open') return false;
  S.in1 = 'open'; S.ats = 'closed'; S.src = 'IN2'; S.cmdUntil = Date.now() + 3500; emit('abai:ats', { to: 'IN2', auto: !!auto, reason: reason || 'manual' }); hwCmd('transfer'); return true;
}
function endScenario() { const n = S.scenario; S.scenario = 'none'; S.scenT = 0; S.hT = 0; emit('abai:scenario', { name: n, phase: 'end' }); }
function ret() {
  if (S.in1 === 'closed' && S.ats === 'open') return false;
  S.in1 = 'closed'; S.ats = 'open'; S.src = 'IN1'; emit('abai:ats', { to: 'IN1', auto: false, reason: 'manual' }); hwCmd('return'); return true;
}
/* ручной пуск ДГУ завершается через 3 с (если оборудование не присылает состояние ДГУ само). Раньше это был setTimeout вкладки — теперь часть такта: переживает смену ведущей и догоняется при входе */
function dguTick(now) {
  if (S.dgu === 'starting' && S.dguAt && now >= S.dguAt + 3000 && !S.have.sw) { S.dgu = 'active'; S.dguAt = 0; emit('abai:dgu', { state: 'active', auto: false }); }
}

/* ---------- публичное управление ---------- */
function reset(silent) {
  const was = S.scenario;
  S.scenario = 'none'; S.scenT = 0; S.hT = 0; S.h = 0; S.in1 = 'closed'; S.ats = 'open'; S.dgu = 'standby'; S.dguAt = 0; S.src = 'IN1'; S.guard.until = 0; S.guard.active = false; S.spoofSeen = false;   // S.h = 0: стык «ремонтируется» сразу, без кратковременного перегрева после сброса
  sp = { next: 0, until: 0, off: 0, first: true }; sinceBlackout = 0; pluginAlarm = {};
  if (S.alarm.active) clearAlarm();
  if (!silent) emit('abai:scenario', { name: was === 'none' ? 'reset' : was, phase: 'reset' });
  if (silent) S.Tt = Math.max(S.Tt, C.TAMB);
  else { S.Tt = S.T = S.Traw = C.T0; S.guard.est = C.T0; }                  // явный «Сброс стенда»: тепловое состояние сразу штатное (без долгого остывания)
}
function execScenario(name) {
  if (!S.running || S.source !== 'sim') return false;                          // испытания стенда существуют только у симулятора (DEMO_MODE)
  if (name === 'reset') { reset(false); return true; }
  if (SCEN.indexOf(name) < 0) return false;
  reset(true); S.scenario = name; S.scenT = 0; S.spoofSeen = false; sp = { next: Date.now() + 900, until: 0, off: 0, first: true };
  emit('abai:scenario', { name, phase: 'start' }); return true;
}
function scenario(name) {
  if (!S.running || S.source !== 'sim') return false;
  if (name !== 'reset' && SCEN.indexOf(name) < 0) return false;
  if (!leader && SYNC()) return forward('scenario', [name]);                   // ведомая вкладка: команда ведущей (с токеном сессии)
  return execScenario(name);
}
/* план команды: проверка состояния без побочных эффектов (ведомая вкладка проверяет по копии состояния, ведущая — по оригиналу) */
function planAct(name) {
  if (name === 'transfer') return S.in1 === 'closed' && S.ats === 'open' ? { ok: true, to: 'IN2' } : { ok: false, reason: 'STATE' };
  if (name === 'return') return S.in1 === 'closed' && S.ats === 'open' ? { ok: false, reason: 'STATE' } : { ok: true, to: 'IN1' };
  if (name === 'dgu.start') return S.dgu === 'standby' ? { ok: true } : { ok: false, reason: 'STATE' };
  if (name === 'dgu.stop') return S.dgu !== 'standby' ? { ok: true } : { ok: false, reason: 'STATE' };
  return { ok: false, reason: 'NAME' };
}
function execAct(name) {
  if (name === 'transfer') transfer(false, 'manual');
  else if (name === 'return') ret();
  else if (name === 'dgu.start') { S.dgu = 'starting'; S.dguAt = Date.now(); emit('abai:dgu', { state: 'starting', auto: false }); hwCmd('dgu.start'); }
  else if (name === 'dgu.stop') { S.dgu = 'standby'; S.dguAt = 0; emit('abai:dgu', { state: 'standby', auto: false }); hwCmd('dgu.stop'); }
}
function act(name) {
  if (!S.running) return { ok: false, reason: 'OFF' };
  if (S.source === 'none') return { ok: false, reason: 'OFFLINE' };            // без связи с оборудованием команд нет
  const p = planAct(name); if (!p.ok) return p;
  if (!leader && SYNC()) { if (!forward('act', [name])) return { ok: false, reason: 'OFF' }; }
  else execAct(name);
  return p.to ? { ok: true, to: p.to } : { ok: true };
}
/* «Сброс демо-данных» (abai:restored, reason 'reset') возвращает подстанцию в штатный режим — вместе с остальными демо-данными */
function demoReset() { if (!S.running || S.source !== 'sim') return false; if (!leader && SYNC()) return forward('reset', []); reset(false); persist(true); return true; }

/* ---------- источник данных ---------- */
function setSource(src) {
  if (S.source === src) return;
  const prev = S.source; S.source = src; S.have = allHave(src === 'sim');
  freshSeries();                                                             // историю разных источников не смешиваем
  emit('abai:source', { source: src, prev });
}
function startSim(prev) {                                                     // новый прогон симулятора (с «прогретой» историей)
  fresh(); S.running = true; S.source = 'sim'; S.have = allHave(true);
  const n = 260, t0 = Date.now(); for (let i = n; i > 0; i--) step(0.25, t0 - i * 250, true);
  emit('abai:source', { source: 'sim', prev: prev || 'none' });
}
function toHw(now) {                                                          // первый живой пакет: симуляция и её тревоги отбрасываются
  if (S.source === 'sim') { reset(true); dropAnchor(); }
  S.in1 = 'closed'; S.ats = 'open'; S.dgu = 'standby'; S.dguAt = 0; S.src = 'IN1'; S.scenario = 'none'; S.v = 0;
  hw = { last: now, lastEmit: 0, est: null, lastT: null, lastI: null, rk: null };
  setSource('hw'); S.have.sw = false;
}
function lostHw() {
  if (S.source !== 'hw' || !S.running || !leader) return;
  if (DEMO()) { startSim('hw'); persist(true); emitLocal('abai:sim', S); tickOut(null); return; }              // демо продолжается на симуляторе
  setSource('none'); S.guard.active = false; S.guard.until = 0; S.spoofSeen = false; emitLocal('abai:sim', S); tickOut(null);
}
const isLive = () => (S.source === 'sim' ? S.U > 5 : S.source === 'hw' ? (S.have.U ? S.U > 5 : (S.have.I ? S.I > 5 : false)) : false);

/* Один пакет от оборудования (HardwareLink.sample) → состояние. Вызывается из abai:hw; не чаще tele Гц обновляет экран. Только ведущая вкладка (у вкладки с живым оборудованием приоритет выше). */
function ingest(sm) {
  if (!S.running || !sm || typeof sm !== 'object') return false;
  if (!leader) { if (lead) lead.beat(); if (!leader) return false; }
  const now = sm.ts || Date.now();
  if (S.source !== 'hw') toHw(now);
  const thr = ST().thr.all(), H = S.have, dt = Math.min(Math.max((now - hw.last) / 1000, 0.01), 2); hw.last = now;
  if (sm.Ta !== undefined) { S.Ta = sm.Ta; H.Ta = true; }
  if (sm.v !== undefined) { S.v = sm.v; H.v = true; }
  if (sm.I !== undefined) { S.I = S.mI = sm.I; H.I = true; }
  if (sm.U !== undefined) { S.U = S.mU = sm.U; H.U = true; }
  if (sm.acc !== undefined) { S.acc = sm.acc; H.acc = true; }
  if (sm.vdc !== undefined) { S.vdc = sm.vdc; H.vdc = true; }
  if (sm.soc !== undefined) { S.soc = sm.soc; H.soc = true; }
  H.S = H.U && H.I; S.S = S.mS = H.S ? SQ3 * S.U * S.I / 1000 : 0;
  if (sm.ats === 1 || sm.ats === 2) { S.in1 = sm.ats === 1 ? 'closed' : 'open'; S.ats = sm.ats === 2 ? 'closed' : 'open'; H.sw = true; }
  if (typeof sm.in1 === 'boolean') { S.in1 = sm.in1 ? 'closed' : 'open'; H.sw = true; }
  if (typeof sm.dgu === 'boolean') { S.dgu = sm.dgu ? 'active' : 'standby'; H.sw = true; }
  S.live = isLive(); S.link.ina = H.I;
  /* температура + фильтр Кирхгофа: одиночный скачок ИК при неизменном токе нефизичен → держим оценку hold_s секунд */
  if (sm.T !== undefined) {
    const raw = sm.T, gOn = plugOn('PINN-KIRCHHOFF-GUARD'), gp = plugP('PINN-KIRCHHOFF-GUARD'), hold = (+gp.hold_s || 6) * 1000;
    H.T = true; S.Traw = raw;
    const gr = core.guardStep(hw, S.guard, raw, S.I, H.I, dt, now, cal(), hold, gOn);                  // допуск — Store.cal.kirTol (по умолчанию 6 К)
    if (gr.flagged && !S.spoofSeen) { S.spoofSeen = true; emit('abai:spoof', { raw, filtered: gr.filtered }); }
    if (!gr.active && now - S.guard.until > 30000) S.spoofSeen = false;
    S.Tt = hw.est; S.T = gr.out;
  }
  /* R_k и RUL — из измерений: ΔP = (T − T_возд) / R_тепл,  R_k = ΔP / I² */
  H.Rk = H.rul = false;
  if (H.T && H.I && S.I >= 150) {
    const wind = H.v ? S.v : (H.acc && boundRoles().has('vib') ? core.windFromVib(S.acc) : 0);        // ветер: измерение, иначе (только при привязанном MPU6050) эвристика по вибрации
    const rk = core.rkFromIR(S.T, H.Ta ? S.Ta : C.TAMB, S.I, wind, cal());
    hw.rk = hw.rk === null ? rk : lerpk(hw.rk, rk, dt, 20); S.Rk = hw.rk; S.rul = rulOf(S.Rk); S.P = S.I * S.I * S.Rk * 1e-6; H.Rk = H.rul = true;
  }
  /* тревоги и АВР — те же правила, что у симулятора, но только по реальным данным */
  const energized = S.live, rulMin = +plugP('ATS-AUTO-TRANSFER').rul_min || C.RULEND;
  const heat = H.T && (S.T >= thr.T_max || (energized && H.Rk && S.rul <= rulMin + 0.001));
  if (S.alarm.active && S.alarm.acked && (S.alarm.kind === 'heat' || S.alarm.kind === 'false') && !heat && (!H.T || S.T < thr.T_max - 6)) clearAlarm();
  if (!S.alarm.active && heat && energized) {
    raiseAlarm('heat', now);                                                   // скачки ИК отсеял фильтр (S.T = оценка), значит устойчивое превышение — настоящее
    if (plugOn('ATS-AUTO-TRANSFER') && S.in1 === 'closed' && S.ats === 'open') transfer(true, 'heat');
  }
  const blackout = H.U && S.U < 5, carrying = blackout;
  if (blackout && !S.alarm.active) raiseAlarm('blackout', now);
  if (!blackout && S.alarm.active && S.alarm.kind === 'blackout') clearAlarm();
  S.src = blackout ? (S.dgu === 'active' ? 'DGU' : 'LTO') : (S.in1 === 'closed' ? 'IN1' : 'IN2');
  S.vibState = !H.acc ? 'off' : S.acc >= thr.A_max ? 'err' : S.acc >= 0.75 * thr.A_max ? 'warn' : 'ok';
  S.ltoState = carrying && S.dgu !== 'active' ? 'discharge' : S.dgu === 'active' ? 'charge' : 'standby';
  const r = (v, lim) => (v >= lim ? 'err' : v >= 0.9 * lim ? 'warn' : 'ok');
  S.status = {
    'MLX90614-IR-01': !H.T ? 'off' : (S.alarm.active && (S.alarm.kind === 'heat' || S.alarm.kind === 'false') && S.T >= thr.T_max ? 'err' : (S.guard.active || (H.Rk && S.Rk > 40) || r(S.T, thr.T_max) === 'warn' ? 'warn' : 'ok')),
    'INA219-CUR-01': !H.I ? 'off' : (blackout ? 'warn' : r(S.I, thr.I_max)),
    'MPU6050-VIB-01': S.vibState,
    'LTO-BAT-BUF': !H.vdc ? 'off' : (S.vdc < thr.U_min ? 'err' : (carrying || S.vdc < thr.U_min + 6 ? 'warn' : 'ok'))
  };
  S.ts = now; dguTick(now);
  const gap = 1000 / (ST().get('tele') || 4) - 8;
  if (now - hw.lastEmit < gap) return true;                                    // экран обновляем с частотой tele, пакеты могут идти чаще
  hw.lastEmit = now; publish(now, false); return true;
}

/* Физика от S.ts до to: мелкими шагами (≤ 0.5 с, не более 480 шагов — при длинном простое шаг крупнее; экспоненциальные релаксации устойчивы при любом dt).
   loud — последний шаг «громкий» (рассылает такт и abai:sim); остальные тихие: ни плагинов, ни потока событий abai:sim. События подстанции (авария, АВР, ДГУ) идут в любом случае. */
function advance(to, loud) {
  if (S.source !== 'sim') { if (to > S.ts) S.ts = to; return; }
  const from = S.ts, gap = (to - from) / 1000;
  if (gap < 0) { S.ts = to; return; }
  if (gap < 0.001) return;
  const n = Math.min(480, Math.max(1, Math.ceil(gap / 0.5))), dt = gap / n;
  for (let i = 1; i <= n; i++) step(dt, from + Math.round(i * dt * 1000), !(loud && i === n));
}
function loop() {
  if (!leader || !S.running) return;
  const now = Date.now();
  if (S.source === 'sim') advance(now, true);
  else if (S.source === 'none' && now - hbAt >= 1000) { hbAt = now; S.ts = now; emitLocal('abai:sim', S); tickOut(null); }     // OFFLINE: раз в секунду подтверждаем «нет данных»
  else if (S.source === 'hw') { dguTick(now); }
  persist(false);
}
function restartTimer() { clearInterval(timer); timer = 0; if (S.running && leader) timer = setInterval(loop, Math.round(1000 / (ST().get('tele') || 4))); }

/* вход в систему: подхватить существующее состояние подстанции, а не создавать новое */
function adoptAnchor(a) {
  adoptSnap(a.s, a.x); unpackSeries(a.h, a.ts); S.ts = a.ts;
}
function initLeaderState(now, live) {
  if (live) { fresh(); S.running = true; S.source = 'hw'; S.have = allHave(false); haveState = true; return; }         // живое оборудование: подхватывать нечего
  if (!DEMO()) { fresh(); S.running = true; S.source = 'none'; S.have = allHave(false); haveState = true; return; }
  const a = readAnchor(), mem = haveState && S.source === 'sim' && S.ts > 0 && now - S.ts <= MAX_AGE_MS && S.ts - now < 60000 ? S.ts : 0;   // память вкладки тоже не старше 12 часов
  if (a && a.s.source === 'sim' && a.ts > mem) adoptAnchor(a);                                                        // другая вкладка / прошлая загрузка страницы продвинули подстанцию дальше
  else if (!mem) { startSim('none'); haveState = true; return; }                                                      // ни памяти, ни якоря: штатная подстанция
  S.running = true; haveState = true; advance(now, false);                                                            // догнать прошедшее время dt: сценарий идёт, ДГУ запускается, LTO разряжается
}
function initFollowerState() {
  const a = readAnchor(); if (a && a.s.source === 'sim' && a.ts >= (haveState ? S.ts : 0)) adoptAnchor(a);
  S.running = true; haveState = true;
}
function start() {
  if (S.running) return;
  booting = true; S.running = true;
  const y = SYNC();
  if (y && !unsub) unsub = y.on('plant', onWire);
  lead = y ? y.lead('plant', { pr: prio, on: onRole }) : null;
  leader = lead ? lead.is() : true;
  if (leader) {
    initLeaderState(Date.now(), !!(HWL() && HWL().isFresh && HWL().isFresh()));
    syncPlugins();
  } else { initFollowerState(); awaitFull = true; wire('hello', {}); }
  booting = false;
  emit('abai:source', { source: S.source, prev: 'none' });
  restartTimer(); persist(true);
}
function stop() {
  clearInterval(timer); timer = 0;
  if (S.running && leader && S.source === 'sim') persist(true);               // последнее состояние — в якорь: следующий вход (эта или другая вкладка) продолжит с него
  S.running = false;                                                          // раньше, чем lead.stop(): смена роли не должна запускать onRole-логику
  if (lead) { lead.stop(); lead = null; }
  leader = false; awaitFull = false;
  const H = PH(); if (H) H.stop(); pluginErr = {}; pluginAlarm = {};
  haveState = true;                                                           // состояние подстанции НЕ сбрасывается: fresh() только при явном сбросе / первом запуске
}

/* ---------- потоки энергии / данных по рёбрам графа (0…1, знак = направление a→b) ---------- */
function flows() {
  const f = {};
  if (S.source === 'none') { TOPO.edges.forEach(e => { f[e.id] = 0; }); return f; }                     // OFFLINE: по линиям ничего не течёт
  const live = isLive(), via2 = live && S.in1 === 'open' && S.ats === 'closed', p1 = live && S.in1 === 'closed', dgu = S.dgu === 'active', blk = S.have.U ? S.U < 5 : false, ina = S.link.ina;
  f.e_in1_joint = p1 ? 1 : 0; f.e_joint_bus1 = p1 ? 1 : 0;
  f.e_in2_bus2 = live ? (via2 ? 1 : 0.14) : 0; f.e_bus2_ats = via2 ? 1 : 0; f.e_ats_bus1 = via2 ? 1 : 0;
  f.e_ir_joint = S.have.T ? 0.4 : 0; f.e_cur_bus1 = ina ? 0.4 : 0; f.e_vib_bus1 = S.have.acc ? 0.35 : 0;
  f.e_ir_core = S.have.T ? 0.55 : 0; f.e_cur_core = ina ? 0.55 : 0; f.e_vib_core = S.have.acc ? 0.5 : 0;
  f.e_core_ats = Date.now() < S.cmdUntil ? 1 : 0.05;
  f.e_lto_core = blk ? 1 : 0.12; f.e_lto_ats = blk ? 0.6 : 0; f.e_dgu_lto = dgu ? 1 : (S.dgu === 'starting' ? 0.4 : 0); f.e_dgu_bus1 = dgu ? 0.8 : 0;
  return f;
}
const alarmNode = () => (S.alarm.active ? (S.alarm.kind === 'blackout' ? 'bus1' : 'joint') : '');
const wipe = () => { S.guard.until = 0; };
fresh();

g.addEventListener('abai:auth', e => { if (e.detail && e.detail.type === 'login') start(); else if (e.detail && e.detail.type === 'logout') stop(); });
g.addEventListener('abai:settings', e => { if (e.detail && e.detail.key === 'tele') restartTimer(); });
g.addEventListener('abai:plugins', () => { if (S.running && leader) syncPlugins(); });
g.addEventListener('abai:restored', e => { boundCache = null; if (e.detail && e.detail.reason === 'reset') demoReset(); });
g.addEventListener('abai:sensors', () => { boundCache = null; });
g.addEventListener('abai:pinncal', () => { hw.rk = null; });                                                    // новые коэффициенты: оценка R_пер пересчитывается заново, без «хвоста» старой калибровки
g.addEventListener('pagehide', () => { try { if (leader && S.running) persist(true); } catch (err) { /* ok */ } });
g.addEventListener('abai:hw', e => {
  const d = e.detail || {}; if (!S.running) return;
  if (d.type === 'sample') ingest(d.sample);
  else if (d.type === 'stale') lostHw();
  else if (d.type === 'state' && (d.state === 'idle' || d.state === 'error')) lostHw();
});
if (PH()) PH().onResult(onPluginResult);
g.PINN = { C, TOPO, state: () => S, series: k => series[k] || { t: [], v: [], r: [] }, packets: () => packets.slice(), flows, alarmNode, pluginErrors: () => pluginErr,
  start, stop, ack, reset: () => scenario('reset'), scenario, act, transfer: () => act('transfer'), rulOf, wipe, isRunning: () => S.running, source: () => S.source, ingest, isLive,
  core, cal, bindings, isBound: role => boundRoles().has(role), isLeader: () => leader, info: () => ({ leader, awaitFull, id: ME(), anchorKey: KEY_PLANT, haveState, stats: Object.assign({}, stats) }) };
})(window);
