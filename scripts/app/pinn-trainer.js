/* ARCTIC BUSBAR AI v2.4.0-prod: scripts/app/pinn-trainer.js  (ЭТАП 5: обучение PINN на архиве и краш-тесты, БЕЗ DOM)
   PINNTrainer — логика модуля «Обучение PINN и краш-тесты» (интерфейс — trainer-ui.js). Две части:
   (А) ОБУЧЕНИЕ: берёт архив наблюдений (T, T_возд, I, v, R_пер + метки аварий), по шагам калибрует физическое ядро PINN.core и сохраняет коэффициенты в Store.cal (сразу общие для всех вкладок).
   (Б) КРАШ-ТЕСТЫ: шесть испытаний в ПЕСОЧНИЦЕ (чистое ядро + изолированный приёмник HardwareLink.createRx): живой стенд, его плагины и состояние подстанции не затрагиваются.

   ═══ (А) МОДЕЛЬ И ОБУЧЕНИЕ ═══
   ΔT = I²·R_пер·R_тепл(v),  R_тепл(v) = R_тепл(0)/(1 + β·v),  β = h₁/h₀,  h(v) = h₀ + h₁·v.  Калибруются: R_тепл (Rth), h₁ (ветровое охлаждение), допуск невязки Кирхгофа (kirTol).
   КЛАССИФИКАТОР (по каждой записи; тот же физический критерий, что у фильтра Кирхгофа):  ожидаемая T = T_уст(I, R_пер, T_возд, v);  невязка r = T_измеренная − T_ожидаемая;  допуск = kirTol + 3 % · ΔT_ожидаемого
        r >  допуск → 1 «ложная тревога» (скачок ИК, метель)      r < −допуск → 3 «ИК слепнет» (оптика забита снегом)
        иначе R_пер > 45 мкОм → 2 «релаксация болтов»              иначе → 0 «норма».
   Точность = доля записей, у которых класс модели совпал с меткой архива. Выборка делится ХРОНОЛОГИЧЕСКИ: первые 80 % — обучение, последние 20 % (≈ год) — КОНТРОЛЬ, который калибровка не видит.
   ШАГИ ОБУЧЕНИЯ (после каждого пересчитывается точность — на всём архиве и на контрольной выборке):
     1. чтение и проверка записей (диапазоны, NaN);   2. базовая точность — с действующими коэффициентами;   3. R_тепл — робастный (Huber) МНК по штилевым записям без аварий;
     4. h(v) — робастный метод Гаусса–Ньютона по ветру;   5. совместное уточнение (R_тепл, h₁);   6. допуск Кирхгофа — перебор по обучающей выборке, берётся середина плато максимума;
     7. контроль на отложенной выборке и запись в Store.cal (право CAN_EDIT_PINN) + журнал PINN_TRAIN.
   Если в файле нет меток — калибруются R_тепл и h₁, допуск берётся из разброса невязок (5σ), а точность честно не считается (null).
   ЭТАЛОННЫЙ АРХИВ «НТЭК 2021–2026» — СИНТЕТИЧЕСКИЙ: настоящего архива у проекта нет. Его детерминированно (seed) строит генератор genArchive: 1 826 суток × 24 ч = 43 824 записи, T_возд −52…+32 °C
   (годовой ход + синоптика + волны холода/тепла), 42 чёрные метели (ветер 24–40 м/с, ИК-всплески +14…+55 К), 14 релаксаций болтов (R_пер растёт по экспоненте от 15 мкОм до отказа при T = 130 °C),
   38 случаев снега на оптике (ослабление ИК 55–95 %, только при штиле — ветер сдувает снег). «Истинные» Rth и h₁ генератора отличаются от заводских, поэтому видно, как калибровка находит их по данным
   (тест проверяет, что найденные коэффициенты близки к «истинным»). Рост точности «до → после» — на синтетических данных, метки в которых построены по той же физике; на реальных данных он будет другим.
   Загрузка эталонного архива и его выгрузка в .csv существуют только в DEMO_MODE (в боевой сборке loadReference возвращает DEMO_ONLY, referenceCsv — null, кнопки удалены из DOM); сам генератор genArchive — чистая функция, ничего никуда не загружает.
   ФАЙЛ ПОЛЬЗОВАТЕЛЯ .csv / .json: разделитель , ; или табуляция, десятичная запятая допустима; колонки ищутся по синонимам (T | temp, Ta | t_air, I | current, v | wind, R | R_per | R_пер, label | class | метка, время ts | time);
   обязательны T, Ta, I, R; v по умолчанию 0; метки 0–3 или слова (normal / blizzard / relaxation / clog); без колонки времени записи считаются почасовыми. Битые строки пропускаются и считаются; больше 20 % битых — отказ.
   ПРАВА: запуск обучения и сброс калибровки — CAN_EDIT_PINN (Store.cal.set проверяет по иммутабельной сессии, кнопка в интерфейсе — только удобство). Откат записи PINN_TRAIN из журнала возвращает прежние коэффициенты (CAN_ROLLBACK_LOGS).
   События window: abai:archive {summary}, abai:train {stage, pct, rows, acc, vals, steps, accidents}, abai:crash {id, phase, result}.

   ═══ (Б) КРАШ-ТЕСТЫ (песочница) ═══
   «Истинная» установка отличается от модели ПИНН (R_тепл ×1,02, h₁ ×0,97, постоянная времени ×1,1): тест проверяет устойчивость к ошибке модели, а не повторяет её. Генератор шума — детерминированный (seed), результаты воспроизводимы.
   Конфигурация, которая участвует в испытании, берётся из действующих настроек (плагины PINN-KIRCHHOFF-GUARD / LWIR-BLIZZARD-FILTER / LTO-DGU-STARTER, уставка U_min): выключили фильтр — тест №1 это покажет.
   Протокол каждого прогона: ΔT, К (наибольшее температурное возмущение испытания) · реакция (время от начала события до решения системы, модельное время; для №6 — реальное время разбора) · точность, % · PASS/FAIL.
     №1 «Чёрная метель»: −55 °C, ветер 35 м/с, ИК-всплески +30…+55 К при неизменном токе → все всплески гасит Kirchhoff Guard, на выходе нет «тревоги ΔT > 25 К», ошибка выхода ≤ 2 К.
     №2 «Лавинная релаксация»: R_пер 15 → 350 мкОм (12 суток), ИК раз в час → экспоненциальная подгонка по окну 72 ч даёт RUL; предупреждение за 5–7 суток до отказа (T = 130 °C), ошибка RUL ≤ 5 % горизонта.
     №3 «Слепая оптика LWIR»: ИК видит воздух (полная слепота) → после 2 выбросов подряд по критерию невязки расширенный фильтр Калмана (виртуальный датчик по I(t)) ведёт температуру без скачка; возврат ИК — тоже без скачка.
     №4 «Глубокий блэкаут 0 В, −55 °C»: шина LTO держит контроллер (V_dc ≥ U_min), ДГУ запускается автоматически (модель стенда: те же формулы, что у живого симулятора), шкаф LTO не ниже −40 °C.
     №5 «Спуфинг»: поддельные пакеты (нарушение закона Кирхгофа по токам узла; скачок температуры быстрее тепловой инерции) отвергает physGate, а настоящий скачок нагрузки (420 → 700 А) принимается.
     №6 «Шторм телеметрии»: 50 пакетов/с (лимит приёмника) вперемешку с битыми кадрами (обрыв JSON, мусор, строки > 4 КБ, __proto__, NaN, не-объекты), кадры режутся на куски случайной длины → парсер стабилен,
        буфер ограничен, ни один аварийный пакет не потерян; затем 3 с перегрузки ×2 — приёмник сбрасывает лишнее и не копит память.
   ЧЕСТНО: модель блэкаута не учитывает падение ёмкости LTO на морозе; шторм выше 50 пакетов/с приёмник режет без приоритета аварийных пакетов (лимит задокументирован); «точность» №4 — доля времени с запитанным контроллером.
   Журнал: CRASH_TEST / ev.pinn.crashtest — p {id, name, dt, react, ru, acc, res}, nw 'PASS' | 'FAIL'; результаты после перезагрузки страницы восстанавливаются из журнала (crash.fromAudit).
   API: window.PINNTrainer = { REF, R_WARN, REL, rng, genArchive, archiveCsv, referenceCsv, parseArchive, episodes, summary, classify, evaluate, calibrate, train, resetCal, loadReference, loadText, clear, archive, last, busy, fmtPct, crash } */
(function (g) {
'use strict';
const PN = () => g.PINN, K = () => g.PINN.core, ST = () => g.Store, HW = () => g.HardwareLink || null;
const DEMO = () => !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const emit = (n, d) => { try { g.dispatchEvent(new g.CustomEvent(n, { detail: d })); } catch (e) { /* нет window */ } };
const R_WARN = 45, REL = 0.03, GAP_H = 12;
const REF = Object.freeze({ name: 'NTEK-2021-2026', days: 1826, start: Date.UTC(2021, 6, 1), seed: 20210701, storms: 42, relax: 14, clog: 38, truth: Object.freeze({ Rth: 7.45, h1: 2.35 }), Tmin: -52, Tmax: 32 });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, d) => { const m = Math.pow(10, d); return Math.round(v * m) / m; };
const fmtPct = v => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
const fix = (v, d) => (v == null || !isFinite(v) ? '—' : v.toFixed(d));
const nowMs = () => (g.performance && typeof g.performance.now === 'function' ? g.performance.now() : Date.now());
let busyKind = null;                                                                                          // 'train' | 'crash' | null — обучение и краш-тесты одновременно не идут
let epoch = 0;                                                                                                // растёт при clear() (выход из системы): идущие обучение / испытание прерываются и ничего не записывают

/* ======================= ДЕТЕРМИНИРОВАННЫЙ ГЕНЕРАТОР ПСЕВДОСЛУЧАЙНЫХ ЧИСЕЛ (mulberry32 + Бокс–Мюллер) ======================= */
function rng(seed) {
  let a = seed >>> 0, spare = null;
  const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let x, y, s; do { x = u() * 2 - 1; y = u() * 2 - 1; s = x * x + y * y; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s); spare = y * m; return x * m;
  };
  return { u, n, range: (lo, hi) => lo + (hi - lo) * u(), int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * u()) };
}

/* ======================= СИНТЕТИЧЕСКИЙ 5-ЛЕТНИЙ АРХИВ ======================= */
function genArchive(opts) {
  const o = Object.assign({}, REF, opts || {}), R0 = 15, N = o.days * 24, rg = rng(o.seed), H0 = K().H0, tr = o.truth;
  const ts = new Float64Array(N), Ta = new Float64Array(N), v = new Float64Array(N), I = new Float64Array(N), Rt = new Float64Array(N), win = new Float64Array(N);
  const T = new Float64Array(N), R = new Float64Array(N), Tt = new Float64Array(N), y = new Uint8Array(N), busy = new Uint8Array(N);
  const rthT = vv => tr.Rth * H0 / (H0 + tr.h1 * vv), ssT = (ta, vv, ii, rr) => ta + ii * ii * rr * 1e-6 * rthT(vv);
  /* 1. фон: климат, ветер, нагрузка, сопротивление контакта (отсчёт — с 1 июля) */
  const waves = [];
  for (let yr = 0; yr < Math.ceil(o.days / 365) + 1; yr++) {
    for (let k = 0; k < 5; k++) waves.push({ h: (yr * 365 + 123 + rg.range(0, 120)) * 24, d: rg.range(48, 120), a: -rg.range(10, 20) });          // волны холода: ноябрь–февраль
    for (let k = 0; k < 2; k++) waves.push({ h: (yr * 365 + 330 + rg.range(0, 60)) * 24, d: rg.range(48, 96), a: rg.range(7, 13) });             // волны тепла: июнь–август
  }
  let syn = 0, lv = 0, arI = 0;
  for (let i = 0; i < N; i++) {
    ts[i] = o.start + i * 3600e3;
    const doy = (182 + i / 24) % 365.25, hr = i % 24, wnt = 0.5 + 0.5 * Math.cos(2 * Math.PI * (doy - 15) / 365.25); win[i] = wnt;
    syn = 0.985 * syn + 0.9 * rg.n(); lv = 0.93 * lv + 0.22 * rg.n(); arI = 0.97 * arI + 0.006 * rg.n();
    let w = 0; for (let k = 0; k < waves.length; k++) { const q = waves[k], x = i - q.h; if (x >= 0 && x < q.d) w += q.a * Math.sin(Math.PI * x / q.d); }
    Ta[i] = clamp(-9.5 + 22 * Math.cos(2 * Math.PI * (doy - 196) / 365.25) + syn * (1 + 0.5 * wnt) + 2.2 * (1 - 0.5 * wnt) * Math.sin(2 * Math.PI * (hr - 9) / 24) + w, o.Tmin, o.Tmax);
    v[i] = clamp(Math.exp(Math.log(3.6 + 1.2 * wnt) + lv), 0, 22);
    I[i] = clamp(420 * (1 + 0.10 * wnt + 0.07 * Math.sin(2 * Math.PI * (hr - 17) / 24)) * (1 + arI), 150, 700);
    Rt[i] = R0 * (1 + 0.04 * wnt + 0.012 * i / 8760);
  }
  let mx = -Infinity; for (let i = 0; i < N; i++) if (Ta[i] > mx) mx = Ta[i];
  if (mx > 10 && mx < o.Tmax) { const f = (o.Tmax - 10) / (mx - 10); for (let i = 0; i < N; i++) if (Ta[i] > 10) Ta[i] = 10 + (Ta[i] - 10) * f; }     // самый тёплый час архива ровно Tmax (+32 °C)
  /* 2. размещение эпизодов без пересечений (запас ±60 ч) */
  const free = (s, len) => { if (s < 60 || s + len + 60 >= N) return false; for (let j = s - 60; j < s + len + 60; j++) if (busy[j]) return false; return true; };
  const mark = (s, len) => { for (let j = s; j < s + len; j++) busy[j] = 1; };
  const place = (len, ok) => { for (let t = 0; t < 6000; t++) { const s = rg.int(60, N - len - 61); if (free(s, len) && (!ok || ok(s))) { mark(s, len); return s; } } throw new Error('archive: no room for episode'); };
  const spike = new Float64Array(N), atten = new Float64Array(N);
  for (let e = 0; e < o.storms; e++) {                                                                        // чёрные метели: ветер 24–40 м/с, T_возд −52…−30, всплески ИК
    const len = 6 + Math.floor(24 * Math.pow(rg.u(), 1.3)), s = place(len, st => win[st] >= 0.55), L = rg.range(-48, -34);
    for (let j = 0; j < len; j++) { Ta[s + j] = clamp(L + 1.2 * rg.n(), o.Tmin, -30); v[s + j] = clamp(28 + 4 * rg.n(), 24, 40); }
    let last = -1;
    for (let j = 0; j < len; j++) { if (j === 0 || j === len - 1 || rg.u() < 0.28 || j - last >= 6) { spike[s + j] = rg.range(14, 55); y[s + j] = 1; last = j; } }
  }
  const relaxAt = [];
  for (let e = 0; e < o.relax; e++) {                                                                         // релаксация болтов: R растёт экспоненциально до отказа (T = 130 °C) или 350 мкОм
    const D = Math.floor(rg.range(8, 20)), len = D * 24 + 24, s = place(len + 24, null), lam = Math.log(350 / R0) / (D * 24); let end = D * 24;
    for (let j = 0; j < D * 24; j++) {
      const rr = R0 * Math.exp(lam * j) * (Rt[s + j] / R0);
      if (ssT(Ta[s + j], v[s + j], I[s + j], rr) >= 130 || rr >= 350) { end = j; break; }
      Rt[s + j] = rr;
    }
    relaxAt.push({ s, end });
    for (let j = end; j < end + 24 && s + j < N; j++) I[s + j] = 0;                                           // отказ → обесточивание на ремонт
    for (let j = end + 24; j < len + 24 && s + j < N; j++) Rt[s + j] = R0 * (1 + 0.04 * win[s + j]);          // после ремонта — штатное сопротивление
  }
  for (let e = 0; e < o.clog; e++) {                                                                          // снег на оптике: ослабление ИК, пока штиль (ветер сдувает снег)
    const k = rg.range(0.55, 0.95), want = rg.int(3, 40);
    const good = j => v[j] < 8 && I[j] >= 300 && !busy[j] && k * (ssT(Ta[j], v[j], I[j], Rt[j]) - Ta[j]) >= 5;
    let s = -1, len = 0;
    for (let t = 0; t < 8000 && s < 0; t++) {
      const c = rg.int(80, N - 120); if (!good(c) || !good(c + 1) || !good(c + 2)) continue;
      let l = 0; while (l < want && c + l < N - 70 && good(c + l)) l++;
      if (l >= 3 && free(c, l)) { s = c; len = l; }
    }
    if (s < 0) throw new Error('archive: no room for clog');
    mark(s, len); for (let j = 0; j < len; j++) { atten[s + j] = k; y[s + j] = 3; }
  }
  /* 3. температура с тепловой инерцией, измерения с шумом, метки релаксации по ИЗМЕРЕННОМУ R */
  const alpha = 1 - Math.exp(-1 / 0.4); let prev = ssT(Ta[0], v[0], I[0], Rt[0]);
  for (let i = 0; i < N; i++) {
    prev = prev + alpha * (ssT(Ta[i], v[i], I[i], Rt[i]) - prev); Tt[i] = prev;
    let m = prev + 0.35 * rg.n();
    if (atten[i] > 0) m = Ta[i] + (prev - Ta[i]) * (1 - atten[i]) + 0.35 * rg.n();
    if (spike[i] > 0) m += spike[i];
    T[i] = m; R[i] = Rt[i] * (1 + 0.02 * rg.n());
  }
  relaxAt.forEach(q => { for (let j = 0; j < q.end; j++) { const i = q.s + j; if (R[i] > R_WARN && !y[i]) y[i] = 2; } });
  return { n: N, ts, T, Ta, I, v, R, y, meta: { name: o.name, src: 'ref5y', synthetic: true, hasWind: true, hasTime: true, truth: { Rth: tr.Rth, h1: tr.h1 }, seed: o.seed } };
}

/* ======================= ЭКСПОРТ / РАЗБОР ФАЙЛА ======================= */
function archiveCsv(a) {
  const out = ['ts,T,Ta,I,v,R_per,label'];
  for (let i = 0; i < a.n; i++) out.push(new Date(a.ts[i]).toISOString() + ',' + a.T[i].toFixed(2) + ',' + a.Ta[i].toFixed(2) + ',' + a.I[i].toFixed(1) + ',' + a.v[i].toFixed(2) + ',' + a.R[i].toFixed(2) + ',' + (a.y ? a.y[i] : ''));
  return out.join('\n') + '\n';
}
const referenceCsv = () => (DEMO() ? archiveCsv(genArchive()) : null);                                         // выгрузка синтетического архива — только DEMO_MODE
const SYN = {
  ts: ['ts', 'time', 'timestamp', 'date', 'datetime', 'dt'], T: ['t', 'temp', 'temperature', 't_ir', 'tj', 't_joint', 'tir'], Ta: ['ta', 't_a', 't_air', 'tair', 'tamb', 't_amb', 'ambient', 't_ambient'],
  I: ['i', 'i_a', 'current', 'cur', 'amps', 'ia'], v: ['v', 'wind', 'ws', 'wind_ms', 'wind_speed', 'windspeed'], R: ['r', 'r_per', 'r_пер', 'rper', 'rk', 'r_k', 'r_contact', 'resistance', 'r_uohm', 'ruohm'],
  y: ['label', 'class', 'y', 'accident', 'event', 'авария', 'метка']
};
const hnorm = s => String(s).replace(/^﻿/, '').trim().replace(/\s*[\[(].*[\])]\s*$/, '').toLowerCase().replace(/[\s.\-]+/g, '_');
const LAB = { normal: 0, ok: 0, none: 0, norm: 0, blizzard: 1, storm: 1, spike: 1, spoof: 1, false: 1, relaxation: 2, relax: 2, bolt: 2, loose: 2, clog: 3, clogged: 3, snow: 3, optics: 3, blind: 3 };
const RNG = { T: [-90, 500], Ta: [-90, 90], I: [0, 50000], v: [0, 100], R: [0.01, 10000] };
function parseArchive(text, name) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'EMPTY' };
  if (text.length > 12e6) return { ok: false, reason: 'TOO_BIG' };
  const t0 = text.replace(/^﻿/, '').trimStart(); let heads = null, rows = [];
  try {
    if (t0.charAt(0) === '[' || t0.charAt(0) === '{') {
      const j = JSON.parse(t0), col = j && !Array.isArray(j) && typeof j === 'object' ? j : null;
      let arr = Array.isArray(j) ? j : (col && (col.rows || col.data || col.records)) || null;
      if (!arr && col) { const ks = Object.keys(col).filter(k => Array.isArray(col[k])); if (ks.length) { const n = Math.min.apply(null, ks.map(k => col[k].length)); arr = []; for (let i = 0; i < n; i++) { const o = {}; ks.forEach(k => { o[k] = col[k][i]; }); arr.push(o); } } }
      if (!Array.isArray(arr) || !arr.length || typeof arr[0] !== 'object' || arr[0] === null) return { ok: false, reason: 'FORMAT' };
      heads = Object.keys(arr[0]); rows = arr.map(o => heads.map(h => (o && typeof o === 'object' ? o[h] : undefined)));
    } else {
      const lines = t0.split(/\r?\n/).filter(l => l.trim() && l.trim().charAt(0) !== '#'); if (lines.length < 2) return { ok: false, reason: 'FORMAT' };
      const cnt = d => lines[0].split(d).length, delim = [',', ';', '\t'].reduce((b, d) => (cnt(d) > cnt(b) ? d : b), ',');
      const sp = l => l.split(delim).map(c => c.trim().replace(/^"|"$/g, ''));
      heads = sp(lines[0]); rows = lines.slice(1).map(l => { const c = sp(l); return delim !== ',' ? c.map(x => (/^-?\d+,\d+$/.test(x) ? x.replace(',', '.') : x)) : c; });
    }
  } catch (e) { return { ok: false, reason: 'FORMAT' }; }
  const idx = {}, hn = heads.map(hnorm);
  Object.keys(SYN).forEach(k => { const j = hn.findIndex(h => SYN[k].indexOf(h) >= 0); if (j >= 0) idx[k] = j; });
  const missing = ['T', 'Ta', 'I', 'R'].filter(k => idx[k] === undefined);
  if (missing.length) return { ok: false, reason: 'COLUMNS', missing };
  const n0 = rows.length, T = [], Ta = [], I = [], v = [], R = [], y = [], ts = []; let bad = 0; const hasY = idx.y !== undefined, hasT = idx.ts !== undefined;
  for (let r = 0; r < n0; r++) {
    const row = rows[r], num = k => (idx[k] === undefined ? NaN : (typeof row[idx[k]] === 'number' ? row[idx[k]] : parseFloat(String(row[idx[k]]).replace(',', '.'))));
    const a = num('T'), b = num('Ta'), c = num('I'), d = idx.v === undefined ? 0 : num('v'), e = num('R');
    const okv = (x, k) => isFinite(x) && x >= RNG[k][0] && x <= RNG[k][1];
    let lab = 0;
    if (hasY) { const raw = row[idx.y]; const n = typeof raw === 'number' ? raw : (String(raw == null ? '' : raw).trim() === '' ? 0 : (isFinite(+raw) ? +raw : LAB[String(raw).trim().toLowerCase()])); if (!(n === 0 || n === 1 || n === 2 || n === 3)) { bad++; continue; } lab = n; }
    if (!okv(a, 'T') || !okv(b, 'Ta') || !okv(c, 'I') || !okv(d, 'v') || !okv(e, 'R')) { bad++; continue; }
    let tm = r * 3600e3;
    if (hasT) { const raw = row[idx.ts], n = typeof raw === 'number' ? raw : (/^-?\d+(\.\d+)?$/.test(String(raw).trim()) ? +raw : Date.parse(String(raw))); if (!isFinite(n)) { bad++; continue; } tm = n < 1e11 ? n * 1000 : n; }
    T.push(a); Ta.push(b); I.push(c); v.push(d); R.push(e); y.push(lab); ts.push(tm);
  }
  const n = T.length;
  if (n < 200) return { ok: false, reason: 'TOO_FEW', rows: n, bad };
  if (bad / n0 > 0.2) return { ok: false, reason: 'TOO_MANY_BAD', rows: n, bad };
  let ord = null; for (let i = 1; i < n; i++) if (ts[i] < ts[i - 1]) { ord = Array.from({ length: n }, (_, k) => k).sort((p, q) => ts[p] - ts[q]); break; }
  const pick = (a, Cls) => { const o = new Cls(n); for (let i = 0; i < n; i++) o[i] = a[ord ? ord[i] : i]; return o; };
  const arch = { n, ts: pick(ts, Float64Array), T: pick(T, Float64Array), Ta: pick(Ta, Float64Array), I: pick(I, Float64Array), v: pick(v, Float64Array), R: pick(R, Float64Array), y: hasY ? pick(y, Uint8Array) : null,
    meta: { name: String(name || 'archive').slice(0, 60), src: 'file', synthetic: false, hasWind: idx.v !== undefined, hasTime: hasT } };
  return { ok: true, arch, bad };
}

/* ======================= АВАРИИ, КЛАССИФИКАТОР, ТОЧНОСТЬ ======================= */
function episodes(a, upTo) {                                                                                  // upTo — считать только первые upTo записей (живой счётчик «разобрано аварий» во время чтения архива)
  if (!a.y) return null;
  const out = { storm: 0, relax: 0, clog: 0 }, last = [0, -1e18, -1e18, -1e18], key = [null, 'storm', 'relax', 'clog'], gap = GAP_H * 3600e3, lim = upTo == null ? a.n : Math.max(0, Math.min(a.n, upTo | 0));
  for (let i = 0; i < lim; i++) { const c = a.y[i]; if (c < 1 || c > 3) continue; if (a.ts[i] - last[c] > gap) out[key[c]]++; last[c] = a.ts[i]; }
  return out;
}
function summary(a) {
  if (!a) return null;
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.n; i++) { if (a.Ta[i] < lo) lo = a.Ta[i]; if (a.Ta[i] > hi) hi = a.Ta[i]; }
  return { name: a.meta.name, src: a.meta.src, synthetic: !!a.meta.synthetic, rows: a.n, from: a.ts[0], to: a.ts[a.n - 1], minTa: lo, maxTa: hi, hasLabels: !!a.y, hasWind: !!a.meta.hasWind, hasTime: !!a.meta.hasTime, accidents: episodes(a) };
}
function classify(T, Ta, I, v, R, cal, k) {
  const tp = k.tempSS(I, R, Ta, v, cal), r = T - tp, tol = cal.kirTol + REL * Math.abs(tp - Ta);
  if (r > tol) return 1;
  if (r < -tol) return 3;
  return R > R_WARN ? 2 : 0;
}
function evaluate(a, from, to, cal) {
  const k = K(), n = to - from; if (!a.y || n <= 0) return { n: Math.max(0, n), ok: 0, acc: null, conf: null };
  const conf = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let ok = 0;
  for (let i = from; i < to; i++) { const c = classify(a.T[i], a.Ta[i], a.I[i], a.v[i], a.R[i], cal, k), t = a.y[i]; conf[t][c]++; if (c === t) ok++; }
  return { n, ok, acc: 100 * ok / n, conf };
}

/* ======================= КАЛИБРОВКА ======================= */
function design(a, from, to, useLabels, vmax) {
  const P = [], d = [], vv = [];
  for (let i = from; i < to; i++) {
    if (useLabels && a.y[i] !== 0) continue; if (a.v[i] > vmax) continue;
    const p = a.I[i] * a.I[i] * a.R[i] * 1e-6, dd = a.T[i] - a.Ta[i]; if (p < 0.3 || !isFinite(dd)) continue;
    P.push(p); d.push(dd); vv.push(a.v[i]);
  }
  return { P, d, v: vv, n: P.length };
}
const median = x => { const s = x.slice().sort((p, q) => p - q), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m])) : 0; };
/* Робастный (Huber) метод Гаусса–Ньютона для d = P·Rth/(1 + β·v);  free = [Rth свободен, β свободен]. Возвращает {Rth, beta, sigma, n}. */
function gn(D, th, free, iters) {
  let Rth = th[0], be = th[1], sigma = 1; const n = D.n;
  for (let it = 0; it < iters; it++) {
    const res = new Array(n); for (let i = 0; i < n; i++) res[i] = D.d[i] - D.P[i] * Rth / (1 + be * D.v[i]);
    const med = median(res); sigma = Math.max(0.15, 1.4826 * median(res.map(r => Math.abs(r - med))));
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const r = res[i], w = Math.abs(r) <= 1.345 * sigma ? 1 : 1.345 * sigma / Math.abs(r), q = 1 + be * D.v[i], j1 = D.P[i] / q, j2 = -D.P[i] * Rth * D.v[i] / (q * q);
      a11 += w * j1 * j1; a12 += w * j1 * j2; a22 += w * j2 * j2; b1 += w * r * j1; b2 += w * r * j2;
    }
    let d1 = 0, d2 = 0;
    if (free[0] && free[1]) { const l = 1e-9; a11 *= 1 + l; a22 *= 1 + l; const det = a11 * a22 - a12 * a12; if (Math.abs(det) > 1e-30) { d1 = (b1 * a22 - b2 * a12) / det; d2 = (a11 * b2 - a12 * b1) / det; } }
    else if (free[0]) { if (a11 > 0) d1 = b1 / a11; } else if (free[1]) { if (a22 > 0) d2 = b2 / a22; }
    const nRth = clamp(Rth + d1, 1, 30), nBe = clamp(be + d2, 0, 3.4);
    const done = Math.abs(nRth - Rth) < 1e-7 * Rth && Math.abs(nBe - be) < 1e-8; Rth = nRth; be = nBe; if (done) break;
  }
  return { Rth, beta: be, sigma, n };
}
/* Допуск Кирхгофа: перебор по обучающей выборке; берётся середина плато максимальной точности. */
function fitTol(a, from, to, cal) {
  const k = K(), N = to - from, r = new Float64Array(N), rel = new Float64Array(N), base = new Uint8Array(N), lab = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const j = from + i, tp = k.tempSS(a.I[j], a.R[j], a.Ta[j], a.v[j], cal); r[i] = a.T[j] - tp; rel[i] = REL * Math.abs(tp - a.Ta[j]); base[i] = a.R[j] > R_WARN ? 2 : 0; lab[i] = a.y[j]; }
  let best = -1; const good = [];
  for (let kt = 0.5; kt <= 12.0001; kt += 0.1) {
    let ok = 0; for (let i = 0; i < N; i++) { const tol = kt + rel[i], c = r[i] > tol ? 1 : (r[i] < -tol ? 3 : base[i]); if (c === lab[i]) ok++; }
    if (ok > best) { best = ok; good.length = 0; } if (ok === best) good.push(round(kt, 2));
  }
  return { kirTol: good[good.length >> 1], acc: 100 * best / N };
}
function robustSigma(a, from, to, cal, useLabels) {
  const k = K(), r = []; for (let i = from; i < to; i++) { if (useLabels && a.y[i] !== 0) continue; r.push(a.T[i] - k.tempSS(a.I[i], a.R[i], a.Ta[i], a.v[i], cal)); }
  const med = median(r); return 1.4826 * median(r.map(x => Math.abs(x - med)));
}
const RANGE = () => (ST() && ST().cal ? ST().cal.RANGE : { Rth: { min: 1, max: 30, dec: 3 }, h1: { min: 0, max: 20, dec: 3 }, kirTol: { min: 0.5, max: 25, dec: 2 } });
const fit3 = (v, R) => ({ Rth: round(clamp(v.Rth, R.Rth.min, R.Rth.max), R.Rth.dec), h1: round(clamp(v.h1, R.h1.min, R.h1.max), R.h1.dec), kirTol: round(clamp(v.kirTol, R.kirTol.min, R.kirTol.max), R.kirTol.dec) });
const calOf = v => K().mk(v);

/* План калибровки: массив шагов, каждый run() выполняет СВОЮ часть вычисления и возвращает снимок {id, vals, acc, accTrain, accCtrl, …}.
   acc — точность на всём архиве, accTrain / accCtrl — на обучающей и контрольной выборке (контроль калибровка не видит). train() исполняет шаги по одному с паузами для интерфейса, calibrate() — подряд. */
function calibPlan(a, cal0, o) {
  o = o || {}; const n = a.n, split = o.split != null ? o.split : (n >= 400 ? Math.floor(n * 0.8) : Math.floor(n * 0.75)), lab = !!a.y, R = RANGE(), H0 = K().H0, st = { vals: null, A: null, B: null, J: null, DB: null };
  const ev = (from, to, vals) => (lab ? evaluate(a, from, to, calOf(vals)) : null);
  const snap = (id, extra) => {
    const tr = ev(0, split, st.vals), ct = ev(split, n, st.vals);
    return Object.assign({ id, vals: Object.assign({}, st.vals), acc: lab ? 100 * (tr.ok + ct.ok) / n : null, accTrain: lab ? tr.acc : null, accCtrl: lab ? ct.acc : null }, extra || {});
  };
  const th0 = [cal0.Rth, cal0.h1 / H0], steps = [
    { id: 'base', run() { st.vals = fit3({ Rth: cal0.Rth, h1: cal0.h1, kirTol: cal0.kirTol }, R); return snap('base'); } },
    { id: 'rth', run() {
      let D = design(a, 0, split, lab, 1.5);
      if (D.n < 150) { const vs = []; for (let i = 0; i < split; i++) vs.push(a.v[i]); D = design(a, 0, split, lab, Math.max(0.5, median(vs) * 0.5)); }
      st.A = gn(D, th0, [true, false], 12); st.vals = fit3({ Rth: st.A.Rth, h1: st.vals.h1, kirTol: st.vals.kirTol }, R); return snap('rth', { n: D.n });
    } },
    { id: 'wind', run() {
      st.DB = design(a, 0, split, lab, 1e9); st.B = gn(st.DB, [st.A.Rth, th0[1]], [false, true], 25);
      st.vals = fit3({ Rth: st.vals.Rth, h1: st.B.beta * H0, kirTol: st.vals.kirTol }, R); return snap('wind', { n: st.DB.n });
    } },
    { id: 'joint', run() {
      st.J = gn(st.DB, [st.A.Rth, st.B.beta], [true, true], 30); st.vals = fit3({ Rth: st.J.Rth, h1: st.J.beta * H0, kirTol: st.vals.kirTol }, R); return snap('joint', { n: st.DB.n, sigma: st.J.sigma });
    } },
    { id: 'kir', run() {
      let tolAcc = null;
      if (lab) { const f = fitTol(a, 0, split, calOf(st.vals)); tolAcc = f.acc; st.vals = fit3({ Rth: st.vals.Rth, h1: st.vals.h1, kirTol: f.kirTol }, R); }
      else { const sg = robustSigma(a, 0, split, calOf(st.vals), false); st.vals = fit3({ Rth: st.vals.Rth, h1: st.vals.h1, kirTol: Math.max(1, 5 * sg) }, R); }
      return snap('kir', { tolAcc });
    } }
  ];
  return { split, steps, state: st, lab };
}
/* Итог по снимкам шагов: до/после на всём архиве и на контроле, матрица ошибок контрольной выборки с итоговыми коэффициентами. */
function calibFinish(a, plan, snaps) {
  const f = snaps[snaps.length - 1], b = snaps[0], ct = plan.lab ? evaluate(a, plan.split, a.n, calOf(f.vals)) : null;
  return { vals: f.vals, steps: snaps, split: plan.split, accBefore: b.acc, accAfter: f.acc, accCtrlBefore: b.accCtrl, accCtrl: f.accCtrl, accTrainBefore: b.accTrain, accTrain: f.accTrain, conf: ct ? ct.conf : null,
    sigma: plan.state.J ? plan.state.J.sigma : null };
}
/* Чистая синхронная калибровка (для тестов и расчётов без интерфейса). */
function calibrate(a, cal0, o) { const plan = calibPlan(a, cal0, o), snaps = plan.steps.map(s => s.run()); return calibFinish(a, plan, snaps); }

/* ======================= СОСТОЯНИЕ И ЗАПУСК ОБУЧЕНИЯ ======================= */
let cur = null, lastRun = null;
const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms || 0)));                                       // всегда отдаёт управление интерфейсу (в том числе при pace = 0)
const defPace = () => (g.document && g.document.body && g.document.body.classList.contains('no-animations') ? 0 : 520);
const STAGE_PCT = { base: 24, rth: 42, wind: 60, joint: 74, kir: 88 };

function setArchive(a) { cur = a; lastRun = null; const s = summary(a); emit('abai:archive', { summary: s }); return s; }
async function loadReference(o) {
  o = o || {};
  if (!DEMO()) return { ok: false, reason: 'DEMO_ONLY' };                                                      // синтетический архив — демонстрационный элемент
  if (busyKind) return { ok: false, reason: 'BUSY' };
  await wait(o.pace == null ? 0 : o.pace); const a = genArchive(o.opts); return { ok: true, summary: setArchive(a), arch: a };
}
function loadText(text, name) {
  if (busyKind) return { ok: false, reason: 'BUSY' };
  const r = parseArchive(text, name); if (!r.ok) return r;
  return { ok: true, summary: setArchive(r.arch), bad: r.bad, arch: r.arch };
}
/* проход по записям: настоящая проверка (конечные числа и диапазоны), а не «картинка» — счётчик в интерфейсе растёт по мере фактической проверки */
function scanChunk(a, from, to) {
  let bad = 0; for (let i = from; i < to; i++) { const vals = [a.T[i], a.Ta[i], a.I[i], a.v[i], a.R[i]]; for (let q = 0; q < 5; q++) if (!isFinite(vals[q])) { bad++; break; } }
  return bad;
}

async function train(a, o) {
  o = o || {}; a = a || cur;
  if (!a) return { ok: false, reason: 'NO_DATA' };
  if (busyKind) return { ok: false, reason: 'BUSY' };
  const S = ST(), dry = !!o.dry;
  if (!dry && !(S && S.session && S.session.has('CAN_EDIT_PINN'))) return { ok: false, reason: 'PERM' };
  busyKind = 'train'; const ep = epoch, gone = () => ep !== epoch, pace = o.pace == null ? defPace() : o.pace, t0 = Date.now(), cb = typeof o.onProgress === 'function' ? o.onProgress : null, acc = summary(a).accidents;
  const rep = (stage, pct, extra) => { const d = Object.assign({ stage, pct, rows: 0, acc: null, accCtrl: null, vals: null, steps: [], accidents: acc }, extra || {}); emit('abai:train', d); if (cb) cb(d); return d; };
  try {
    const cal0 = PN().cal(), snaps = [];
    /* 1. чтение и проверка записей кусками */
    const chunk = Math.max(500, Math.ceil(a.n / 24)); let done = 0, badRows = 0;
    while (done < a.n) { const to = Math.min(a.n, done + chunk); badRows += scanChunk(a, done, to); done = to; rep('scan', Math.round(done / a.n * 14), { rows: done }); await wait(pace > 0 ? Math.max(20, pace / 12) : 0); if (gone()) return { ok: false, reason: 'ABORT' }; }
    if (badRows) return { ok: false, reason: 'BAD_DATA', bad: badRows };
    const plan = calibPlan(a, cal0, o);
    /* 2–6. шаги калибровки: каждый реально считается перед тем, как о нём отчитались */
    for (const s of plan.steps) { await wait(0); if (gone()) return { ok: false, reason: 'ABORT' }; const sn = s.run(); snaps.push(sn); rep(sn.id, STAGE_PCT[sn.id], { rows: a.n, acc: sn.acc, accCtrl: sn.accCtrl, vals: sn.vals, steps: snaps.slice() }); await wait(pace); if (gone()) return { ok: false, reason: 'ABORT' }; }
    /* 7. контроль на отложенной выборке (итоговая матрица ошибок) */
    const res = calibFinish(a, plan, snaps), ctrlN = a.n - res.split;
    rep('check', 96, { rows: a.n, acc: res.accAfter, accCtrl: res.accCtrl, vals: res.vals, steps: snaps.slice() }); await wait(Math.round(pace / 2)); if (gone()) return { ok: false, reason: 'ABORT' };
    const out = { ok: true, vals: res.vals, steps: snaps, rows: a.n, split: res.split, ctrl: ctrlN, accBefore: res.accBefore, accAfter: res.accAfter, accCtrlBefore: res.accCtrlBefore, accCtrl: res.accCtrl, accTrain: res.accTrain, conf: res.conf,
      accidents: acc, ms: Date.now() - t0, saved: false, cal0: S && S.cal ? S.cal.vals() : { Rth: cal0.Rth, h1: cal0.h1, kirTol: cal0.kirTol }, truth: a.meta.truth || null, name: a.meta.name, src: a.meta.src, hasLabels: !!a.y };
    if (!dry) {
      const old = S.cal.vals(), oldMeta = S.cal.meta(), r = S.cal.set(out.vals, { src: a.meta.src === 'ref5y' ? 'ref5y' : 'file', name: a.meta.name, records: a.n, accBefore: out.accBefore, accAfter: out.accAfter, accCtrl: out.accCtrl, by: S.session.user ? S.session.user.fio : '' });
      if (!r.ok) return { ok: false, reason: r.reason || 'FAILED', key: r.key };
      out.saved = true;
      S.log({ cat: 'PINN_TRAIN', k: 'ev.pinn.train', node: 'PINN-CORE', p: { n: a.n, src: '§tr.src.' + (a.meta.src === 'ref5y' ? 'ref' : 'file'), before: fmtPct(out.accBefore), after: fmtPct(out.accAfter), ctrl: fmtPct(out.accCtrl), storm: acc ? acc.storm : '—', relax: acc ? acc.relax : '—', clog: acc ? acc.clog : '—', rth: out.vals.Rth, h1: out.vals.h1, tol: out.vals.kirTol },
        old: fmtPct(out.accBefore) + ' %', nw: fmtPct(out.accAfter) + ' %', undo: { kind: 'pinncal', data: { vals: old, meta: oldMeta } } });
    }
    lastRun = out; rep('done', 100, { rows: a.n, acc: out.accAfter, accCtrl: out.accCtrl, vals: out.vals, steps: snaps.slice(), result: out });
    return out;
  } finally { busyKind = null; }
}

/* выход из системы: архив, результаты обучения и испытаний этой вкладки стираются, идущая операция прерывается (в Store ничего не пишет) */
function clear() { epoch++; cur = null; lastRun = null; CT.clear(); }

function resetCal() {
  const S = ST(); if (!S || !S.cal) return { ok: false, reason: 'NO_STORE' };
  if (!(S.session && S.session.has('CAN_EDIT_PINN'))) return { ok: false, reason: 'PERM' };
  if (busyKind) return { ok: false, reason: 'BUSY' };
  const old = S.cal.vals(), oldMeta = S.cal.meta(); if (S.cal.isDefault() && !oldMeta) return { ok: true, same: true };
  const r = S.cal.reset(); if (!r.ok) return r;
  S.log({ cat: 'PINN_TRAIN', k: 'ev.pinn.calreset', node: 'PINN-CORE', p: { rth: S.cal.DEF.Rth, h1: S.cal.DEF.h1, tol: S.cal.DEF.kirTol }, old: String(old.Rth), nw: String(S.cal.DEF.Rth), undo: { kind: 'pinncal', data: { vals: old, meta: oldMeta } } });
  lastRun = null; return { ok: true, old };
}
/* откат записи журнала: вернуть прежние коэффициенты (права на запись коэффициентов проверяет Store.cal.set) */
if (ST() && ST().audit && ST().audit.registerUndo) {
  ST().audit.registerUndo('pinncal', d => {
    const S = ST(); if (!d || !d.vals) return null; const cur0 = S.cal.vals();
    const factory = !d.meta && Object.keys(S.cal.DEF).every(k => +d.vals[k] === S.cal.DEF[k]);                // до записи были заводские значения без метаданных → вернуть именно это состояние
    const r = factory ? S.cal.reset() : S.cal.set(d.vals, d.meta ? Object.assign({}, d.meta, { ts: Date.now() }) : { src: '' }); if (!r.ok) return null;
    return { node: 'PINN-CORE', old: String(cur0.Rth) + ' / ' + cur0.h1 + ' / ' + cur0.kirTol, nw: String(r.vals.Rth) + ' / ' + r.vals.h1 + ' / ' + r.vals.kirTol };
  });
}

/* ======================= (Б) КРАШ-ТЕСТЫ: ПЕСОЧНИЦА ======================= */
const CT = (() => {
  const IDS = Object.freeze(['t1', 't2', 't3', 't4', 't5', 't6']);
  const SEED = { t1: 5101, t2: 5102, t3: 5103, t4: 5104, t5: 5105, t6: 5106 };
  const results = {};                                                                                         // последние результаты этой вкладки (после перезагрузки — из журнала)
  /* настройки, которые участвуют в испытании (из действующей конфигурации; без Store — заводские) */
  const plugOn = id => { const s = ST(); return s && s.plugins ? !!s.plugins.enabled(id) : true; };
  const plugP = id => { const s = ST(), p = s && s.plugins && s.plugins.get(id); return (p && p.params) || {}; };
  const cfg = () => ({ guardOn: plugOn('PINN-KIRCHHOFF-GUARD'), holdS: +plugP('PINN-KIRCHHOFF-GUARD').hold_s || 6, filterOn: plugOn('LWIR-BLIZZARD-FILTER'), dguOn: plugOn('LTO-DGU-STARTER'),
    delayS: Math.max(0, +plugP('LTO-DGU-STARTER').start_delay_s || 3), umin: ST() && ST().thr ? +ST().thr.get('U_min') || 198 : 198, tmax: ST() && ST().thr ? +ST().thr.get('T_max') || 85 : 85 });
  /* время реакции → {v, u}: мс / с / мин / ч / сут */
  const dur = ms => {
    const a = Math.abs(ms);
    if (a < 1000) return { v: a < 10 ? round(ms, 2) : round(ms, 0), u: 'ms' };
    if (a < 6e4) return { v: round(ms / 1e3, 1), u: 's' };
    if (a < 36e5) return { v: round(ms / 6e4, 1), u: 'min' };
    if (a < 48 * 36e5) return { v: round(ms / 36e5, 1), u: 'h' };
    return { v: round(ms / 864e5, 1), u: 'd' };
  };
  const fin = (id, pass, dT, reactMs, acc, m) => ({ id, pass: !!pass, dT: dT, react: reactMs == null ? null : dur(reactMs), reactMs, acc, m });

  /* №1 Чёрная метель: ветер 35 м/с, −55 °C, всплески ИК при неизменном токе. Фильтр — тот же guardStep, что и в живом тракте. */
  function t1(c) {
    const k = c.k, rg = c.rg, cal = c.cal, tc = c.tc, f = c.cfg, dt = 0.1, N = 6000, I = 420, Rk = 15, tauT = 6.6, hold = f.holdS * 1000, ALARM = 25, TOL = 2, sig = f.filterOn ? 0.10 : 0.45;
    const aLo = Math.max(30, 1.5 * cal.kirTol), aHi = Math.max(55, aLo + 10), a = { est: null, lastT: null, lastI: null }, gd = { until: 0, raw: 0, active: false, est: 0 };
    let Tt = null, gust = 0, sp = null, next = rg.range(6, 14), nOk = 0, naive = 0, kept = 0, ampMax = 0, vMax = 0, taMin = 0;
    const spikes = [];
    for (let i = 0; i < N; i++) {
      const t = i * dt; gust = 0.97 * gust + 0.9 * rg.n();
      const v = clamp(35 + gust, 24, 40), Ta = -55 + 5 * t / (N * dt) + 0.4 * Math.sin(t / 37); vMax = Math.max(vMax, v); taMin = Math.min(taMin, Ta);
      const Tss = k.tempSS(I, Rk, Ta, v, tc); Tt = Tt === null ? Tss : Tt + (Tss - Tt) * (1 - Math.exp(-dt / tauT));
      if (!sp && t >= next) { sp = { i0: i, i1: i + Math.max(1, Math.round(rg.range(0.8, 2.8) / dt)), amp: rg.range(aLo, aHi), flag: -1 }; spikes.push(sp); ampMax = Math.max(ampMax, sp.amp); }
      const on = !!sp && i < sp.i1, raw = Tt + sig * rg.n() + (on ? sp.amp : 0);
      const gr = k.guardStep(a, gd, raw, I, true, dt, t * 1000, cal, hold, f.guardOn);
      if (on && gr.flagged && sp.flag < 0) sp.flag = i;
      if (Math.abs(gr.out - Tt) <= TOL) nOk++;
      if (on && raw - Ta > ALARM) naive++;
      if (gr.out - Ta > ALARM) kept++;
      if (sp && i + 1 >= sp.i1) { sp = null; next = t + rg.range(14, 40); }
    }
    const nSp = spikes.length, nFlag = spikes.filter(s => s.flag >= 0).length, lat = spikes.filter(s => s.flag >= 0).map(s => (s.flag - s.i0 + 1) * dt * 1000), react = lat.length ? Math.max.apply(null, lat) : null;
    const acc = 100 * nOk / N, pct = nSp ? 100 * nFlag / nSp : 0;
    return fin('t1', nSp >= 10 && nFlag === nSp && kept === 0 && acc >= 99.5 && react !== null && react <= 250 && naive >= nSp, ampMax, react, acc, { spikes: nSp, filtered: nFlag, pct, naive, kept, wind: round(vMax, 0), air: round(taMin, 0), amp: round(ampMax, 1) });
  }
  /* №2 Лавинная релаксация: R_пер 15 → 350 мкОм за 12 суток; ИК раз в час; RUL по экспоненциальной подгонке окна 72 ч до критической температуры 130 °C. */
  function t2(c) {
    const k = c.k, rg = c.rg, cal = c.cal, tc = c.tc, D = 12, N = D * 24, R0 = 15, RF = 350, TC = 130, Ta0 = -30, HOR = 168, WIN = 72, PERS = 6;
    const Inom = Math.sqrt((TC - Ta0) / (RF * 1e-6 * tc.Rth)), lam = Math.log(RF / R0) / N;
    const Tm = [], Tam = [], Im = [];
    let hFail = -1;
    for (let h = 0; h <= N + 48; h++) {
      const Ta = Ta0 + 3 * Math.sin(2 * Math.PI * (h - 15) / 24), I = Inom * (1 + 0.02 * Math.sin(2 * Math.PI * (h - 17) / 24)), R = R0 * Math.exp(lam * h), T = k.tempSS(I, R, Ta, 0, tc);
      if (T >= TC) { hFail = h; break; }
      Tm.push(T + 0.35 * rg.n()); Tam.push(Ta + 0.2 * rg.n()); Im.push(I * (1 + 0.003 * rg.n()));
    }
    if (hFail < 0) return fin('t2', false, TC - Ta0, null, 0, { failH: null });
    const lnR = Tm.map((T, i) => Math.log(Math.max(0.5, k.rkFromIR(T, Tam[i], Im[i], 0, cal))));
    let streak = 0, hw = -1, rulW = null; const err = [];
    for (let h = 24; h < hFail; h++) {
      const lo = Math.max(0, h - WIN + 1), n = h - lo + 1; let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = lo; i <= h; i++) { sx += i; sy += lnR[i]; sxx += i * i; sxy += i * lnR[i]; }
      const den = n * sxx - sx * sx, b = (n * sxy - sx * sy) / den, a0 = (sy - b * sx) / n;
      let ss = 0; for (let i = lo; i <= h; i++) { const e = lnR[i] - (a0 + b * i); ss += e * e; }
      const sb = Math.sqrt(ss / Math.max(1, n - 2) / (sxx - sx * sx / n)), sig = b > 0 && sb > 0 ? b / sb : (b > 0 ? 99 : 0);
      let rul = Infinity;
      if (b > 1e-5 && sig >= 5) {
        let rc = Infinity; for (let i = Math.max(0, h - 23); i <= h; i++) rc = Math.min(rc, (TC - Tam[i]) / (Im[i] * Im[i] * 1e-6 * k.rthEff(cal, 0)));            // самый «тяжёлый» час суток: именно в него и сработает защита
        rul = Math.max(0, (Math.log(rc) - (a0 + b * h)) / b);
      }
      if (hw < 0) { streak = rul <= HOR ? streak + 1 : 0; if (streak >= PERS) { hw = h; rulW = rul; } }
      if (hw >= 0 && hFail - h >= 12) err.push(Math.abs(rul - (hFail - h)));
    }
    if (hw < 0) return fin('t2', false, TC - Ta0, null, 0, { failH: hFail, warnH: null });
    const lead = (hFail - hw) / 24, mae = err.length ? err.reduce((s, x) => s + x, 0) / err.length : HOR, acc = clamp(100 - 100 * mae / HOR, 0, 100), rulErr = 100 * Math.abs(rulW - (hFail - hw)) / (hFail - hw);
    return fin('t2', lead >= 5 && lead <= 7 && acc >= 95 && rulErr <= 5, TC - Ta0, hw * 3600e3, acc, { failD: round(hFail / 24, 1), warnD: round(hw / 24, 1), lead: round(lead, 1), mae: round(mae, 1), rulErr: round(rulErr, 1), r0: R0, rf: RF });
  }

  /* №3 Слепая оптика LWIR: ИК видит воздух. Критерий невязки + расширенный фильтр Калмана (виртуальный датчик по I(t)). */
  function t3(c) {
    const k = c.k, rg = c.rg, cal = c.cal, tc = c.tc, dt = 0.25, N = 1200, tau = 6, tauT = 6.6, R = 20, Ta0 = -40, sig = c.cfg.filterOn ? 0.10 : 0.45, tB = 60, tClr = 200, MAXE = 2.0;
    const I1 = Math.sqrt(20 / (R * 1e-6 * tc.Rth)), I2 = Math.sqrt(50 / (R * 1e-6 * tc.Rth)), Iof = t => (t < 90 ? I1 : t < 150 ? I1 + (I2 - I1) * (t - 90) / 60 : I2);
    let Tt = k.tempSS(I1, R, Ta0, 0, tc), f = null, blind = false, nOut = 0, back = 0, detAt = -1, backAt = -1, nOk = 0, maxErr = 0, maxIR = 0, swStep = 0, prevOut = null, outSwitch = 0;
    for (let i = 0; i < N; i++) {
      const t = i * dt, Ta = Ta0 + 1.5 * Math.sin(t / 50), I = Iof(t); Tt += (k.tempSS(I, R, Ta, 0, tc) - Tt) * (1 - Math.exp(-dt / tauT));
      const dark = t >= tB && t < tClr, z = (dark ? Ta : Tt) + sig * rg.n(), Im = I * (1 + 0.003 * rg.n()), Tam = Ta + 0.2 * rg.n(), u = { I: Im, Ta: Tam, v: 0, dt, tau };
      if (!f) f = k.ekfNew(z, k.rkFromIR(z, Tam, Im, 0, cal));
      const fp = k.ekfPredict(f, u, cal), y = z - fp.T, S = fp.p00 + sig * sig, G = Math.max(4 * Math.sqrt(S), 0.5 * cal.kirTol);
      let sw = false;
      if (!blind) { if (Math.abs(y) > G) { nOut++; f = fp; if (nOut >= 2) { blind = true; detAt = t; back = 0; sw = true; } } else { nOut = 0; f = k.ekfUpdate(fp, z, sig); } }
      else { f = fp; back = Math.abs(y) <= G ? back + 1 : 0; if (back >= 8) { blind = false; nOut = 0; back = 0; backAt = t; f = k.ekfUpdate(fp, z, sig); sw = true; } }
      const out = f.T, err = Math.abs(out - Tt); maxErr = Math.max(maxErr, err); if (err <= MAXE) nOk++;
      if (dark) maxIR = Math.max(maxIR, Math.abs(z - Tt));
      if (prevOut !== null && sw) { swStep = Math.max(swStep, Math.abs(out - prevOut)); outSwitch++; }
      prevOut = out;
    }
    const acc = 100 * nOk / N, react = detAt >= 0 ? (detAt - tB + dt) * 1000 : null;
    return fin('t3', detAt >= 0 && react <= 1000 && backAt >= 0 && maxErr <= MAXE && swStep <= 1.0 && acc >= 99, maxIR, react, acc, { maxErr: round(maxErr, 2), step: round(swStep, 2), back: backAt >= 0 ? round(backAt - tClr + dt, 1) : null, load1: round(I1, 0), load2: round(I2, 0) });
  }

  /* №4 Глубокий блэкаут 0 В при −55 °C: те же формулы шины LTO / ДГУ, что у живого симулятора. */
  function t4(c) {
    const f = c.cfg, dt = 0.1, N = 900, tLoss = 5, TAIR = -55, TL0 = -18.4, TAU = 10800, TMIN = -40, SOC0 = 98, LIM = 60;
    let soc = SOC0, dgu = 'standby', since = 0, tAct = -1, n = 0, ok = 0, minV = Infinity, minL = Infinity;
    for (let i = 0; i < N; i++) {
      const t = i * dt, black = t >= tLoss, U = black ? 0 : 110.2;
      if (black) { since += dt; if (f.dguOn && dgu === 'standby' && since > f.delayS) dgu = 'starting'; if (dgu === 'starting' && since > f.delayS + 3) { dgu = 'active'; tAct = t; } }
      const carry = U < 5; soc = clamp(soc + (dgu === 'active' ? 0.03 : carry ? -0.06 : (SOC0 - soc) * 0.05) * dt, 1, 100);
      const vdc = 198 + 0.2286 * soc - (carry ? 2.6 : 0), tl = black ? TAIR + (TL0 - TAIR) * Math.exp(-(t - tLoss) / TAU) : TL0;
      if (black) { n++; if (vdc >= f.umin && tl >= TMIN) ok++; minV = Math.min(minV, vdc); minL = Math.min(minL, tl); }
    }
    const acc = 100 * ok / n, react = tAct >= 0 ? (tAct - tLoss) * 1000 : null;
    return fin('t4', f.dguOn && tAct >= 0 && react <= LIM * 1000 && ok === n, TL0 - TAIR, react, acc, { minV: round(minV, 1), umin: f.umin, minT: round(minL, 1), delay: f.delayS, soc: round(soc, 1), dgu: f.dguOn ? 1 : 0 });
  }

  /* №5 Спуфинг: нарушение закона Кирхгофа и скачок температуры быстрее тепловой инерции. Настоящий скачок нагрузки должен проходить. */
  function t5(c) {
    const k = c.k, rg = c.rg, cal = c.cal, tc = c.tc, dt = 0.25, N = 480, tau = 6, tauT = 6.6, Rk = 18, Ta = -35, KF = 0.05, sig = c.cfg.filterOn ? 0.10 : 0.45;
    const I1 = Math.sqrt(20 / (Rk * 1e-6 * tc.Rth)), I2 = Math.sqrt(50 / (Rk * 1e-6 * tc.Rth)), Iof = t => (t < 40 ? I1 : I2), aLo = Math.max(25, 2.5 * cal.kirTol), kinds = new Array(N).fill(0);
    let placed = 0, tries = 0;                                                                                // 12 пакетов с нарушением Кирхгофа (1) и 12 со скачком температуры (2); не рядом друг с другом и не во время настоящего скачка нагрузки
    while (placed < 24 && tries++ < 5000) {
      const i = rg.int(12, N - 12), t = i * dt; if (t > 36 && t < 52) continue;
      let clash = false; for (let j = i - 8; j <= i + 8; j++) if (kinds[j]) { clash = true; break; }
      if (!clash) { kinds[i] = placed % 2 === 0 ? 1 : 2; placed++; }
    }
    let Tt = k.tempSS(I1, Rk, Ta, 0, tc), prev = null, ekf = null, tp = 0, fn = 0, fp = 0, tn = 0, genuine = 0, rej = 0, ampMax = 0, jumpOk = 0;
    for (let i = 0; i < N; i++) {
      const t = i * dt, I = Iof(t); Tt += (k.tempSS(I, Rk, Ta, 0, tc) - Tt) * (1 - Math.exp(-dt / tauT));
      let raw = Tt + sig * rg.n(), Iin = I * (1 + 0.01 * rg.n()), o1 = 0.6 * I * (1 + 0.005 * rg.n()), o2 = 0.4 * I * (1 + 0.005 * rg.n());
      if (kinds[i] === 1) { const kf = (rg.u() < 0.5 ? -1 : 1) * rg.range(0.25, 0.6); Iin = I * (1 + kf); }                  // ток входа не сходится с токами выходов
      if (kinds[i] === 2) { const amp = rg.range(aLo, aLo + 25) * (rg.u() < 0.5 ? -1 : 1); raw += amp; ampMax = Math.max(ampMax, Math.abs(amp)); }
      if (prev === null) { prev = raw; ekf = k.ekfNew(raw, k.rkFromIR(raw, Ta, I, 0, cal)); }
      const fp1 = k.ekfPredict(ekf, { I, Ta, v: 0, dt, tau }, cal);                                            // R_пер — из EKF (он знает про скачок тока), а не из «сырой» пары T, I
      const g1 = k.physGate({ Iin, outs: [o1, o2], kirFrac: KF, I, Rk: fp1.Rk, Ta, v: 0, raw, prev, dt, tau }, cal);
      if (kinds[i]) { if (!g1.ok) { tp++; rej++; } else fn++; } else { genuine++; if (g1.ok) { tn++; if (t > 36 && t < 52) jumpOk++; } else fp++; }
      if (g1.ok) { prev = raw; ekf = k.ekfUpdate(fp1, raw, Math.max(sig, 0.1)); } else ekf = fp1;                            // отвергнутый пакет фильтр не обучает
    }
    const acc = 100 * (tp + tn) / N, spoofs = tp + fn;
    return fin('t5', fn === 0 && fp === 0 && spoofs === 24, ampMax, dt * 1000, acc, { spoofs, rejected: tp, missed: fn, falseRej: fp, genuine, jump: jumpOk, load1: round(I1, 0), load2: round(I2, 0) });
  }

  /* №6 Шторм телеметрии: 50 пакетов/с + битые кадры; затем перегрузка ×2. Приёмник — изолированный HardwareLink.createRx. */
  function t6(c) {
    const H = HW(); if (!H || typeof H.createRx !== 'function') return Object.assign(fin('t6', false, 0, null, 0, { err: 'NO_HW' }), { err: 'NO_HW' });
    const rg = c.rg, lim = H.createRx(() => {}).limits, TA = c.cfg.tmax + 10, TN = 42.4, SLOT = 1000 / lim.MAX_RATE, SEC = 30, NV = SEC * lim.MAX_RATE, polluted0 = Object.keys(Object.prototype).length;
    const got = []; let rx = H.createRx(s => { got.push(s); });
    const frames = [], bads = [['{"t":42.4,"ta":-2', 'bad'], ['{"t":NaN,"i":780}', 'bad'], ['[1,2,3]', 'log'], ['{"t":[40],"i":"x"}', 'bad'], ['{"t":1e9,"i":-5}', 'bad'], ['\u0001\u0002\u007fÿþ{{{', 'log'], ['ESP32 boot v1.2 ok', 'log'], ['{"i2c":[90,64]}', 'i2c'], ['', 'empty']];
    let nBad = 0, nLog = 0, nI2c = 0, nAlarm = 0, nLong = 0;
    for (let k = 0; k < NV; k++) {
      const ts = k * SLOT;
      for (let q = rg.int(0, 2); q > 0; q--) {                                                                // между пакетами — битые кадры (на бюджет пакетов они не влияют)
        const r = rg.u();
        if (r < 0.06) { frames.push({ ts: ts + 1, s: '{"t":42.4,"x":"' + 'A'.repeat(rg.int(4100, 8000)) + '"}', kind: 'bad' }); nBad++; nLong++; continue; }
        const b = bads[rg.int(0, bads.length - 1)]; frames.push({ ts: ts + 1, s: b[0], kind: b[1] }); if (b[1] === 'bad') nBad++; else if (b[1] === 'log') nLog++; else if (b[1] === 'i2c') nI2c++;
      }
      const proto = k % 61 === 7, alarm = !proto && k % 37 === 5;
      const s = proto ? '{"__proto__":{"polluted":1},"constructor":{"prototype":{"p2":1}},"t":' + TN + ',"i":780}' : '{"t":' + (alarm ? TA : TN) + ',"ta":-24.1,"i":780,"u":110.2,"acc":0.12,"k":' + k + '}';
      frames.push({ ts, s, kind: 'ok', alarm }); if (alarm) nAlarm++;
    }
    let worst = 0, thrown = 0, maxB = 0;
    for (const fr of frames) {
      const text = fr.s + '\n'; let off = 0;
      const t0 = nowMs();
      try { while (off < text.length) { const len = rg.int(1, 96); rx.chunk(text.slice(off, off + len), fr.ts); off += len; } } catch (e) { thrown++; }
      const dtc = nowMs() - t0; if (fr.alarm) worst = Math.max(worst, dtc); maxB = Math.max(maxB, rx.buf());
    }
    const st = rx.stats(); maxB = Math.max(maxB, st.maxBuf);
    const alarmGot = got.filter(s => s.T >= c.cfg.tmax).length, validGot = got.length, polluted = ({}).polluted !== undefined || ({}).p2 !== undefined || Object.keys(Object.prototype).length !== polluted0;
    /* перегрузка ×2: 3 с по 100 пакетов/с — лимит 50/с, остальное сбрасывается, память не растёт */
    const rx2 = H.createRx(() => {}); let t2e = 0;
    try { for (let k = 0; k < 300; k++) rx2.chunk('{"t":42.4,"i":780}\n', 1e6 + k * 10); } catch (e) { t2e++; }
    /* мусор без перевода строки (30 КБ): буфер не растёт выше предела, после первого же '\n' приёмник снова принимает настоящие пакеты */
    const rx3 = H.createRx(() => {}); let maxG = 0, t3e = 0;
    try { for (let k = 0; k < 300; k++) { rx3.chunk('x'.repeat(100), 2e6); maxG = Math.max(maxG, rx3.buf()); } rx3.chunk('\n{"t":42.4,"i":780}\n', 2e6); } catch (e) { t3e++; }
    const s2 = rx2.stats(), s3 = rx3.stats(), overOk = t2e === 0 && s2.samples === 150 && s2.dropped === 150 && rx2.buf() === 0 && t3e === 0 && maxG <= lim.MAX_LINE * 2 + 100 && s3.samples === 1 && rx3.buf() === 0;
    const okCount = st.samples === NV && validGot === NV, kinds = st.bad === nBad && st.logs === nLog && st.i2c === nI2c;
    const total = NV + nBad + nLog + nI2c, right = Math.min(NV, st.samples) + Math.min(nBad, st.bad) + Math.min(nLog, st.logs) + Math.min(nI2c, st.i2c), acc = 100 * right / total;
    const pass = thrown === 0 && okCount && kinds && st.dropped === 0 && alarmGot === nAlarm && !polluted && rx.buf() === 0 && maxB <= lim.MAX_LINE * 2 + 96 && overOk && worst <= 50;
    return fin('t6', pass, TA - TN, worst, acc, { valid: NV, got: validGot, alarms: nAlarm, alarmGot, loss: nAlarm ? round(100 * (nAlarm - alarmGot) / nAlarm, 2) : 0, bad: nBad, badGot: st.bad, long: nLong, dropped: st.dropped, maxBuf: maxB, bufEnd: rx.buf(), polluted: polluted ? 1 : 0, over: overOk ? 1 : 0, rate: lim.MAX_RATE });
  }
  const DEFS = { t1, t2, t3, t4, t5, t6 };

  function ctx(id, o) {
    const k = K(), cal = k.mk(o && o.cal ? o.cal : PN().cal());
    return { k, cal, tc: k.mk({ Rth: cal.Rth * 1.02, h1: cal.h1 * 0.97, kirTol: cal.kirTol }), rg: rng(SEED[id] + ((o && o.seed) | 0)), cfg: Object.assign(cfg(), (o && o.cfg) || {}) };
  }
  /* ΔT — «температурное возмущение» испытания; react — {v, u}; всё это попадает и в таблицу протокола, и в журнал */
  function logRun(r) {
    const S = ST(); if (!S || !S.log) return null;
    return S.log({ cat: 'CRASH_TEST', k: 'ev.pinn.crashtest', node: 'PINN-CORE', p: { id: r.id, name: '§pt.' + r.id, dt: fix(r.dT, 1), react: r.react ? String(r.react.v) : '—', ru: r.react ? '§u.' + r.react.u : '', acc: fix(r.acc, 2), res: '§pt.' + (r.pass ? 'pass' : 'fail') }, old: '', nw: r.pass ? 'PASS' : 'FAIL' });
  }
  async function run(id, o) {
    o = o || {}; if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(DEFS, id)) return { ok: false, reason: 'NO_TEST' };                  // «__proto__», «constructor» и т. п. — не испытания
    if (busyKind) return { ok: false, reason: 'BUSY' };
    busyKind = 'crash';
    try {
      const ep = epoch; emit('abai:crash', { id, phase: 'start' }); await wait(o.pace == null ? defPace() : o.pace);
      if (ep !== epoch) return { ok: false, reason: 'ABORT' };
      const t0 = nowMs(); let r;
      try { r = DEFS[id](ctx(id, o)); } catch (e) { r = Object.assign(fin(id, false, 0, null, 0, { err: 'EXC' }), { err: String(e && e.message || e).slice(0, 120) }); }
      r.cpuMs = round(nowMs() - t0, 1); r.ts = Date.now(); r.ok = true;
      if (!o.dry) { const e = logRun(r); if (e) r.tx = e.id; }
      results[id] = r; emit('abai:crash', { id, phase: 'done', result: r }); return r;
    } finally { busyKind = null; }
  }
  async function runAll(o) {
    o = o || {}; const out = [];
    for (const id of IDS) { const r = await run(id, o); if (!r.ok) return { ok: false, reason: r.reason, results: out }; out.push(r); }
    return summaryOf(out);
  }
  function summaryOf(list) {
    const have = list.filter(Boolean), pass = have.filter(r => r.pass).length, acc = have.length ? have.reduce((s, r) => s + r.acc, 0) / have.length : null;
    return { ok: true, results: have, total: have.length, pass, fail: have.length - pass, acc, allPass: have.length === IDS.length && pass === IDS.length };
  }
  /* результаты после перезагрузки страницы — из журнала (последняя запись по каждому испытанию; журнал хранит ключи, а не фразы) */
  function fromAudit() {
    const S = ST(), out = {}; if (!S || !S.audit) return out;
    S.audit.list().forEach(e => {
      if (e.k !== 'ev.pinn.crashtest' || !e.p || !/^t[1-6]$/.test(e.p.id) || out[e.p.id]) return;
      const u = String(e.p.ru || '').replace('§u.', '');
      out[e.p.id] = { id: e.p.id, pass: e.nw === 'PASS', dT: parseFloat(e.p.dt), react: isFinite(parseFloat(e.p.react)) ? { v: parseFloat(e.p.react), u } : null, acc: parseFloat(e.p.acc), ts: e.ts, by: e.user, tx: e.id, fromLog: true };
    });
    return out;
  }
  return Object.freeze({ IDS, run, runAll, summaryOf, fromAudit, results: () => Object.assign({}, results), clear: () => { Object.keys(results).forEach(k => { delete results[k]; }); }, config: cfg, dur });
})();

g.PINNTrainer = Object.freeze({ REF, R_WARN, REL, rng, genArchive, archiveCsv, referenceCsv, parseArchive, episodes, summary, classify, evaluate, calibrate, train, resetCal, loadReference, loadText, clear,
  archive: () => cur, last: () => lastRun, busy: () => busyKind, fmtPct, crash: CT });
})(window);
