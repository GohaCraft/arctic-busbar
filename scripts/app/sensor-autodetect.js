/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/sensor-autodetect.js  (ЭТАП 5: Plug-and-Play датчиков, БЕЗ DOM-разметки)
   SensorAutoDetect: по адресу I²C определяет модель датчика, интерфейс, точность, единицы и диапазон; назначает РОЛЬ, привязывает к ней ФОРМУЛУ ядра PINN и активирует УЗЕЛ топологии.
   Цепочка в интерфейсе: «модель и шина → роль → формула PINN → узел топологии».

   РЕЕСТР МОДЕЛЕЙ (адрес I²C → описание):
     0x5A MLX90614      LWIR 8–14 мкм, ε = 0,94 · роль ir    · узлы joint, s_ir  · CIGRE TB 601: C·dT/dt = I²·R_k − q_conv − q_rad;  R_k = K/√F · k_film (Хольм)
     0x40 INA219        шунт ТТ              · роль cur   · узлы bus1, s_cur  · S = √3·U·I;  ΣI_in = ΣI_out (Кирхгоф)
     0x68 MPU6050       акселерометр         · роль vib   · узлы bus1, s_vib  · a_rms = √(1/N·Σa_i²) + конвективная поправка (ЭВРИСТИКА: ветер ≈ (a_rms − a₀)/0,02 g на м/с)
     0x76 BME280-METEO  воздух, давление, влажность + анемометр (поле протокола v) · роль meteo · узлы core, joint · h(v) = 5,7 + h₁·v
     0x48 LTO-BMS-55    BMS буфера LTO       · роль lto   · узел lto          · SoC(t) = SoC₀ − (1/Q₀)·∫I_dc dt
   Чего НЕТ в реестре, того система не знает: чужой адрес остаётся «неизвестным устройством» (его показывает окно оборудования), роль и формулу ему никто не придумывает.

   ОТКУДА БЕРУТСЯ ДАННЫЕ О ДАТЧИКЕ
     • настоящее оборудование: ответ ESP32 {"i2c":[90,64,104,118]} → событие abai:hw {type:'i2c'} → scan() → запись в реестр (src 'hw', автор — система);
     • DEMO_MODE = true: кнопка «Подключить и распознать датчик» (hotplug) — ИМИТАЦИЯ горячего подключения для демонстрации; запись помечена src 'demo' и автором-пользователем.
       В боевой сборке (DEMO_MODE = false) hotplug недоступен, элементов управления нет.
   Реестр — Store.sensors (abai.detected_sensors, общий для вкладок через Store.sync). Привязку к физике читает PINN.bindings(), маркеры рисует граф.
   Повторное распознавание того же датчика с теми же параметрами НЕ плодит записи журнала. Новая или изменившаяся запись → журнал: cat 'SENSOR', k 'ev.sensor.detect' {model, addr, role, formula}.

   СОБЫТИЯ (window): abai:sensor-probe {addr, step 0…4, src} — шаги распознавания для анимации цепочки; abai:sensor-detect {rec, isNew, src} — датчик распознан и записан;
                     abai:sensor-forget {addr} — запись удалена (право CAN_EDIT_PINN).
   API: window.SensorAutoDetect = { REGISTRY, ROLES, FORMULAS, byAddr, scan, apply, hotplug, forget, list, formulaText, canForget, busy } */
(function (g) {
'use strict';
const ST = () => g.Store;
const DEMO = () => !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const emit = (n, d) => { try { g.dispatchEvent(new g.CustomEvent(n, { detail: d })); } catch (e) { /* нет window */ } };
const hex = n => '0x' + n.toString(16).toUpperCase().padStart(2, '0');

const fr = o => Object.freeze(Object.assign({}, o, { nodes: Object.freeze((o.nodes || []).slice()) }));
const REGISTRY = Object.freeze([
  fr({ n: 0x5A, model: 'MLX90614', role: 'ir', sensor: 'MLX90614-IR-01', nodes: ['joint', 's_ir'], formula: 'ir_cigre', iface: 'I²C 0x5A · SMBus', prec: '±0.5 °C', range: '−70…+380 °C', units: '°C', field: 't', spec: 'LWIR 8–14 µm · ε = 0.94' }),
  fr({ n: 0x40, model: 'INA219', role: 'cur', sensor: 'INA219-CUR-01', nodes: ['bus1', 's_cur'], formula: 'kirchhoff', iface: 'I²C 0x40', prec: '±0.5 % FS', range: '0…32 V · ±320 mV', units: 'A · V · MVA', field: 'i', spec: '12 bit · 0.1 Ω' }),
  fr({ n: 0x68, model: 'MPU6050', role: 'vib', sensor: 'MPU6050-VIB-01', nodes: ['bus1', 's_vib'], formula: 'vib_rms', iface: 'I²C 0x68', prec: '±3 %', range: '±2…±16 g', units: 'g', field: 'acc', spec: '3-axis · 16 bit' }),
  fr({ n: 0x76, model: 'BME280-METEO', role: 'meteo', sensor: '', nodes: ['core', 'joint'], formula: 'meteo_h', iface: 'I²C 0x76', prec: '±0.5 °C · ±3 % RH · ±1 hPa', range: '−40…+85 °C · 300…1100 hPa', units: '°C · hPa · % · m/s', field: 'ta, v', spec: 'T · P · RH + anemometer' }),
  fr({ n: 0x48, model: 'LTO-BMS-55', role: 'lto', sensor: 'LTO-BAT-BUF', nodes: ['lto'], formula: 'lto_soc', iface: 'I²C 0x48', prec: '±1 % SoC', range: '0…100 % · 150…280 V DC', units: '% · V · A', field: 'soc, vdc', spec: 'Q₀ = 55 A·h' })
]);
const ROLES = Object.freeze(REGISTRY.map(r => r.role));
const FORMULAS = Object.freeze(REGISTRY.map(r => r.formula));
const byAddr = a => {
  const n = typeof a === 'number' ? a : (/^0x/i.test(String(a)) ? parseInt(String(a), 16) : NaN);
  const r = REGISTRY.find(x => x.n === n); return r ? Object.assign({}, r, { nodes: r.nodes.slice(), addr: hex(r.n) }) : null;
};
const num = (x, d) => (isFinite(+x) && x != null ? (+x).toFixed(d).replace(/\.?0+$/, '') : '—');
const dec = s => (g.I18N && ['ru', 'kk', 'be', 'uk'].indexOf(g.I18N.get()) >= 0 ? String(s).replace(/(\d)\.(\d)/g, '$1,$2') : String(s));

/* Текст формулы (математическая запись — язык-нейтральная, десятичный знак по языку). Числа — действующие коэффициенты калибровки (Store.cal), поэтому после обучения формула показывает уже откалиброванные значения. */
function formulaText(id) {
  const S = ST(), c = S && S.cal ? S.cal.vals() : { Rth: 6.99, h1: 3.8, kirTol: 6 };
  switch (id) {
    case 'ir_cigre': return dec('C·dT/dt = I²·R_k − q_conv − q_rad;  R_k = K/√F · k_film;  R_th = ' + num(c.Rth, 2) + ' K/W');
    case 'kirchhoff': return dec('S = √3·U·I;  ΣI_in = ΣI_out;  |ΔT| ≤ ' + num(c.kirTol, 2) + ' K');
    case 'vib_rms': return dec('a_rms = √(1/N·Σa_i²);  v ≈ (a_rms − a₀) / 0.02');
    case 'meteo_h': return dec('h(v) = 5.7 + ' + num(c.h1, 2) + '·v;  R_th(v) = R_th(0) / (1 + β·v)');
    case 'lto_soc': return dec('SoC(t) = SoC₀ − (1/Q₀)·∫I_dc dt;  Q₀ = 55 A·h');
    default: return '';
  }
}

/* ---------- журнал ---------- */
function logDetect(rec, prev, o) {
  const S = ST(); if (!S || !S.log) return;
  S.log({ sys: !!o.sys, cat: 'SENSOR', k: 'ev.sensor.detect', node: rec.sensor || rec.nodes[0] || rec.addr,
    p: { model: rec.model, addr: rec.addr, role: '§sa.role.' + rec.role, formula: '§sa.f.' + rec.formula }, old: prev ? prev.model : '—', nw: rec.model });
}

/* Записать распознанный датчик в реестр. same — уже есть точно такая запись (журнал не пишется). */
function apply(e, o) {
  o = o || {}; const S = ST();
  if (!e || !S || !S.sensors) return { ok: false, reason: 'NO_STORE' };
  const prev = S.sensors.get(e.addr);
  const rec = { addr: e.addr, model: e.model, role: e.role, nodes: e.nodes.slice(), sensor: e.sensor, formula: e.formula, src: o.src === 'hw' ? 'hw' : 'demo', by: String(o.by || ''), ts: Date.now() };
  if (prev && prev.model === rec.model && prev.role === rec.role && prev.formula === rec.formula && prev.src === rec.src && prev.nodes.join() === rec.nodes.join()) return { ok: true, isNew: false, same: true, rec: prev };
  const r = S.sensors.put(rec); if (!r.ok) return r;
  logDetect(r.rec, prev, o);
  emit('abai:sensor-detect', { rec: r.rec, isNew: r.isNew, src: rec.src });
  return { ok: true, isNew: r.isNew, same: false, rec: r.rec };
}

/* Ответ шины I²C (список {addr:'0x5A', n:90, name}): известные адреса — в реестр, остальные возвращаются как неизвестные. */
function scan(devs, o) {
  o = o || {}; const out = { known: [], unknown: [], added: 0 };
  (Array.isArray(devs) ? devs : []).forEach(d => {
    const e = d && typeof d === 'object' ? byAddr(d.n != null ? d.n : d.addr) : null;
    if (!e) { if (d && d.addr) out.unknown.push(String(d.addr)); return; }
    const r = apply(e, { src: 'hw', sys: true, by: o.by }); if (!r.ok) return;
    out.known.push(e.addr); if (r.isNew) out.added++;
  });
  return out;
}

/* ДЕМО: имитация горячего подключения. Любой вошедший пользователь; только при DEMO_MODE = true. pace — пауза между шагами (мс), в тестах 0. */
let busyAddr = '';
const sleep = ms => new Promise(res => setTimeout(res, ms));
async function hotplug(addr, o) {
  o = o || {};
  if (!DEMO()) return { ok: false, reason: 'PROD' };
  const S = ST(), u = S && S.session ? S.session.user : null;
  if (!u) return { ok: false, reason: 'AUTH' };
  const e = byAddr(addr); if (!e) return { ok: false, reason: 'UNKNOWN' };
  if (busyAddr) return { ok: false, reason: 'BUSY' };
  busyAddr = e.addr;
  const pace = o.pace == null ? (g.document && g.document.body && g.document.body.classList.contains('no-animations') ? 0 : 420) : Math.max(0, +o.pace || 0);
  try {
    for (let step = 0; step <= 4; step++) { emit('abai:sensor-probe', { addr: e.addr, step, src: 'demo' }); if (pace && step < 4) await sleep(pace); }
    const cur = S.session.user; if (!cur || cur.id !== u.id) return { ok: false, reason: 'AUTH' };                     // пользователь вышел во время распознавания
    return apply(e, { src: 'demo', by: u.fio });
  } finally { busyAddr = ''; emit('abai:sensor-probe', { addr: e.addr, step: 5, src: 'demo' }); }
}

const canForget = () => { const S = ST(); return !!(S && S.session && S.session.has('CAN_EDIT_PINN')); };
function forget(addr) {
  const S = ST(); if (!S || !S.sensors) return { ok: false, reason: 'NO_STORE' };
  if (!canForget()) return { ok: false, reason: 'PERM' };                                                       // право — только из иммутабельной сессии
  const rec = S.sensors.get(addr); if (!rec) return { ok: false, reason: 'NOT_FOUND' };
  if (!S.sensors.remove(rec.addr)) return { ok: false, reason: 'NOT_FOUND' };
  S.log({ cat: 'SENSOR', k: 'ev.sensor.forget', node: rec.sensor || rec.nodes[0] || rec.addr, p: { model: rec.model, addr: rec.addr }, old: rec.model, nw: '—' });
  emit('abai:sensor-forget', { addr: rec.addr }); return { ok: true, rec };
}

g.addEventListener('abai:hw', e => {
  const d = e.detail || {};
  if (d.type === 'i2c' && Array.isArray(d.devices)) { try { scan(d.devices); } catch (err) { /* реестр недоступен: распознавание пропущено */ } }
});

g.SensorAutoDetect = Object.freeze({ REGISTRY, ROLES, FORMULAS, byAddr, scan, apply, hotplug, forget, list: () => { const S = ST(); return S && S.sensors ? S.sensors.list() : []; }, formulaText, canForget, busy: () => busyAddr });
})(window);
