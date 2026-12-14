/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/hardware-ui.js  (ЭТАП 3: окно «Подключение оборудования»)
   Интерфейс поверх HardwareLink (транспорт) и PINN (источник данных). Открывается кнопками [data-open="hardware"]: чип «PINN Core» в статус-баре, плашка OFFLINE
   в матрице датчиков, раздел «Оборудование» в настройках. В боевой сборке (DEMO_MODE=false) при первом входе в сессию окно появляется само.
   Окно: статус канала · «Поиск устройств COM / I²C» (Web Serial: выбор порта ESP32) · список портов с кнопкой «Подключить» · найденные на шине I²C MLX90614 / INA219 / MPU6050 ·
   шлюз FastAPI (WebSocket) · последний пакет и журнал обмена · вкладка «Инструкция для инженеров» (статическая разметка в index.html).
   После F5 канал восстанавливается из sessionStorage ('abai.s.hwlast', стирается при выходе): WebSocket и ранее разрешённый COM-порт открываются без жеста.
   При выходе из системы канал закрывается. Все тексты — через I18N (ключи hw.*, core.*); коды ошибок транспорта переводятся здесь.
   ЭТАП 5: блок «Автораспознавание датчиков (Plug-and-Play)»: карточка на каждый распознанный датчик (Store.sensors) с цепочкой «модель и шина → роль → формула PINN → узел топологии»,
   точностью / диапазоном / единицами и признаком «данные идут». В DEMO_MODE — кнопка «Подключить и распознать датчик» (имитация горячего подключения, шаги цепочки загораются по очереди);
   в боевой сборке кнопки нет. Кнопка «Забыть» — только с правом CAN_EDIT_PINN. Логика распознавания — sensor-autodetect.js (здесь только отрисовка).
   ЭТАП 6: вход в режим «Живой стенд НТПИС» — третья вкладка этого окна (разметка в index.html, крупный экран и разбор фаз эксперимента — scripts/app/stand-live.js) и подключение стенда ОДНОЙ
   кнопкой connectOne(): уже разрешённый браузером порт открывается сразу, без окна выбора; если разрешённых портов нет — системное окно выбора порта (его требует сам браузер, обойти нельзя),
   затем автоопределение датчиков I²C. open('stand') открывает окно сразу на этой вкладке (так же работает [data-open="stand"]).
   API: window.HardwareUI = { open, refresh, devices, renderPnp, connectOne, disconnect, errText, busy } */
(function (g) {
'use strict';
const D = document, $ = id => D.getElementById(id), T = (k, p) => g.I18N.t(k, p);
const HL = () => g.HardwareLink, PN = () => g.PINN;
const DEMO = () => !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const SS = { get: k => { try { return g.sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { g.sessionStorage.setItem(k, v); } catch (e) { /* хранилище закрыто */ } }, del: k => { try { g.sessionStorage.removeItem(k); } catch (e) { /* ok */ } } };
const EXPECT = [{ n: 0x5A, name: 'MLX90614', k: 'hw.i2c.ir' }, { n: 0x40, name: 'INA219', k: 'hw.i2c.cur' }, { n: 0x68, name: 'MPU6050', k: 'hw.i2c.vib' }];
const ERR_KEYS = ['UNSUPPORTED', 'INSECURE', 'DENIED', 'BUSY', 'OPEN_FAIL', 'LOST', 'WS_URL', 'WS_FAIL', 'TIMEOUT', 'NO_LINK'];
const ESP_VID = [0x10C4, 0x1A86, 0x303A, 0x0403];                                                        // CP210x, CH340/CH9102, Espressif USB, FTDI — типичные USB-мосты плат ESP32
const SVGNS = 'http://www.w3.org/2000/svg';
let pnpAt = 0, devices = [], i2c = null, i2cBusy = false, scanBusy = false, oneBusy = false, logLines = [], logTimer = 0, liveAt = 0, stale = false, lastErr = null, i2cTimer = 0;

const el = (tag, cls, text) => { const e = D.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function icon(id) { const s = D.createElementNS(SVGNS, 'svg'), u = D.createElementNS(SVGNS, 'use'); s.setAttribute('class', 'ico'); u.setAttribute('href', '#' + id); s.appendChild(u); return s; }
const visible = () => { const m = $('mHardware'); return !!(m && !m.hidden); };

/* ---------- статус канала ---------- */
function errText(code) { return ERR_KEYS.indexOf(code) >= 0 ? T('hw.e.' + code) : T('hw.e.UNKNOWN'); }
function renderStatus() {
  const hl = HL(), inf = hl.info(), st = inf.state, box = $('hwStatus'); if (!box) return;
  let s = st, t = 'hw.s.' + st, d = 'hw.s.' + st + '.d';
  if (st === 'online') {
    if (stale) { s = 'error'; t = 'hw.s.stale'; d = 'hw.s.stale.d'; }
    else if (!inf.samples) { s = 'connecting'; t = 'hw.s.wait'; d = 'hw.s.wait.d'; }
  }
  const p = { src: inf.kind === 'ws' ? inf.url : inf.label, n: inf.samples, baud: inf.baud };
  $('hwStateT').textContent = T(t);
  $('hwStateD').textContent = st === 'error' && inf.error ? errText(inf.error.code) : T(d, p);
  box.dataset.s = s; $('hwOff').hidden = !(st === 'online' || st === 'connecting');
  $('hwErr').textContent = lastErr && st !== 'error' ? errText(lastErr) : '';
  const sp = hl.supported(); $('hwNoSerial').hidden = sp.serial; $('hwScan').disabled = scanBusy || (!sp.serial && st !== 'online');
}

/* ---------- списки ---------- */
function renderDevices() {
  const box = $('hwDevices'), inf = HL().info(); if (!box) return;
  box.textContent = '';
  devices.forEach(d => {
    const row = el('div', 'hw-dev'), txt = el('div');
    row.dataset.ok = d.granted ? '1' : '0'; row.appendChild(icon('i-chip'));
    txt.appendChild(el('b', '', d.label)); txt.appendChild(el('span', '', d.vid !== undefined ? 'USB ' + d.vid.toString(16).toUpperCase().padStart(4, '0') + ':' + d.pid.toString(16).toUpperCase().padStart(4, '0') : T('hw.dev.noid')));
    row.appendChild(txt);
    if (inf.state === 'online' && inf.kind === 'serial' && inf.label === d.label) row.appendChild(el('span', 'pill pill-ok', T('hw.dev.on')));
    else { const b = el('button', 'btn btn-sm btn-pri', T('hw.dev.use')); b.type = 'button'; b.dataset.dev = d.id; row.appendChild(b); }
    box.appendChild(row);
  });
  $('hwDevNone').hidden = devices.length > 0;
}
function renderI2c() {
  const sec = $('hwI2cSec'), box = $('hwI2c'); if (!sec) return;
  sec.hidden = !i2c; if (!i2c) return;
  box.textContent = '';
  const row = (addr, name, note, ok) => {
    const r = el('div', 'hw-dev'), tx = el('div'); r.dataset.ok = ok ? '1' : '0'; r.appendChild(icon('i-chip'));
    tx.appendChild(el('b', '', addr + ' · ' + name)); tx.appendChild(el('span', '', note)); r.appendChild(tx);
    r.appendChild(el('span', 'pill ' + (ok ? 'pill-ok' : 'pill-warn'), T(ok ? 'hw.i2c.found' : 'hw.i2c.miss'))); box.appendChild(r);
  };
  const hex = n => '0x' + n.toString(16).toUpperCase().padStart(2, '0');
  EXPECT.forEach(x => row(hex(x.n), x.name, T(x.k), i2c.some(d => d.n === x.n)));
  i2c.filter(d => !EXPECT.some(x => x.n === d.n)).forEach(d => row(d.addr, d.name === 'unknown' ? T('hw.i2c.unk') : d.name, T('hw.i2c.other'), true));
  if (!i2c.length) box.appendChild(el('p', 'hw-empty', T('hw.i2c.empty')));
}
function renderLive(sm) {
  const live = $('hwLive'); if (!live) return;
  const f = { T: [sm && sm.T, 1], Ta: [sm && sm.Ta, 1], I: [sm && sm.I, 0], U: [sm && sm.U, 1], acc: [sm && sm.acc, 2], v: [sm && sm.v, 1] };
  Object.keys(f).forEach(k => { const b = live.querySelector('[data-k="' + k + '"]'), v = f[k][0]; if (b) b.textContent = typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e6 ? v.toFixed(f[k][1]) : '—'; });   // NaN, ±Infinity и «космические» числа показываются прочерком
}
/* События abai:hw может послать и чужой код страницы, поэтому всё, что идёт на экран, приводится к безопасному виду здесь: список устройств — массив коротких записей,
   строка журнала канала — обычный текст ограниченной длины (а не объект и не мегабайтная строка), состояние канала — только известные поля. */
const cleanDev = d => {
  if (!d || typeof d !== 'object' || typeof d.label !== 'string') return null;
  const ok = n => Number.isInteger(n) && n >= 0 && n <= 0xFFFF, usb = ok(d.vid) && ok(d.pid);
  return { id: String(d.id == null ? '' : d.id).slice(0, 80), label: d.label.slice(0, 60), granted: d.granted === true, vid: usb ? d.vid : undefined, pid: usb ? d.pid : undefined };
};
const cleanDevs = v => (Array.isArray(v) ? v.slice(0, 16).map(cleanDev).filter(Boolean) : []);
const cleanLine = v => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160);
function renderLog() { logTimer = 0; const p = $('hwLog'); if (!p || !visible()) return; p.textContent = logLines.slice(-40).map(l => (l.dir === 'tx' ? '→ ' : '← ') + l.line).join('\n'); p.scrollTop = p.scrollHeight; }
function queueLog() { if (!logTimer) logTimer = setTimeout(renderLog, 200); }

/* ---------- источник данных: чип в статус-баре и раздел настроек ---------- */
function renderSource() {
  const src = PN() ? PN().source() : 'none', inf = HL().info(), chip = $('coreStatus'), lbl = $('coreLbl');
  if (chip) { chip.dataset.s = src === 'hw' ? 'ok' : src === 'sim' ? 'sim' : 'off'; if (lbl) { lbl.textContent = T(src === 'hw' ? 'core.online' : src === 'sim' ? 'core.sim' : 'core.off'); chip.title = lbl.textContent; chip.setAttribute('aria-label', lbl.textContent); } }   // на узком экране подпись схлопывается в точку: имя остаётся в title и aria-label
  const pill = $('hwSrcPill'), note = $('hwSrcNote');
  if (pill) { pill.className = 'pill ' + (src === 'hw' ? 'pill-ok' : src === 'sim' ? 'pill-acc' : 'pill-warn'); pill.textContent = T('hw.src.' + src); }
  if (note) note.textContent = T('hw.src.' + src + '.d', { src: inf.kind === 'ws' ? inf.url : inf.label });
}
/* ---------- ЭТАП 5: Plug-and-Play ---------- */
const SA = () => g.SensorAutoDetect, STO = () => g.Store;
let probe = null;                                                                                         // идущее распознавание: {addr, step 0…4}
const nodeName = id => (g.PINN && g.PINN.TOPO.nodes.some(n => n.id === id) ? T(g.PINN.TOPO.nodes.find(n => n.id === id).k) : id);
function pnpCard(reg, rec, live, st) {
  const card = el('div', 'pnp-card'), head = el('div', 'pnp-head'), step = st === 'probe' ? probe.step : 4;
  card.dataset.addr = reg.addr; card.dataset.state = st;
  head.appendChild(icon('i-chip')); head.appendChild(el('b', '', reg.addr + ' · ' + reg.model));
  head.appendChild(el('span', 'pill ' + (st === 'probe' ? 'pill-acc' : live ? 'pill-ok' : 'pill-warn'), T(st === 'probe' ? 'sa.probe' : live ? 'sa.live' : 'sa.nolive')));
  if (st === 'ok') { const b = el('button', 'btn btn-sm', T('sa.forget')); b.type = 'button'; b.dataset.forget = reg.addr; if (!SA().canForget()) { b.disabled = true; b.title = T('perm.denied', { perm: 'CAN_EDIT_PINN' }); } head.appendChild(b); }
  card.appendChild(head);
  const ol = el('ol', 'pnp-chain'), sa = SA();
  [['sa.c.model', reg.model, reg.iface + ' · ' + reg.spec], ['sa.c.role', T('sa.role.' + reg.role), T('sa.m.' + reg.role)], ['sa.c.formula', T('sa.f.' + reg.formula), sa.formulaText(reg.formula)],
    ['sa.c.node', reg.nodes.map(nodeName).join(' · '), reg.nodes.join(', ')]].forEach((c, i) => {
    const li = el('li'); li.dataset.on = i < step ? '1' : '0'; li.appendChild(el('small', '', T(c[0]))); li.appendChild(el('b', '', c[1])); li.appendChild(el('span', '', c[2])); ol.appendChild(li);
  });
  card.appendChild(ol);
  const meta = el('p', 'pnp-meta'), add = (k, v) => { const sp = el('span'); sp.appendChild(document.createTextNode(T(k) + ': ')); sp.appendChild(el('b', '', v)); meta.appendChild(sp); };
  add('sa.m.prec', reg.prec); add('sa.m.range', reg.range); add('sa.m.units', reg.units); add('sa.m.field', reg.field);
  if (rec) add('sa.m.src', T('sa.src.' + rec.src));
  if (reg.role === 'vib') meta.appendChild(el('span', 'pnp-heur', T('sa.heur')));
  card.appendChild(meta); return card;
}
function renderPnp() {
  const sa = SA(), list = $('pnpList'), S = STO(); if (!sa || !list || !S) return;
  const demo = DEMO(), authed = !!(S.session && S.session.user), pick = $('pnpPick');
  if (demo) { const d1 = $('pnpDemo'), d2 = $('pnpDemoNote'); if (d1) d1.hidden = false; if (d2) d2.hidden = false; }
  else ['pnpDemo', 'pnpDemoNote'].forEach(id => { const x = $(id); if (x) x.remove(); });                         // боевой режим: имитации горячего подключения нет в DOM вообще (не скрыта, а удалена)
  if (pick && !pick.options.length) { sa.REGISTRY.forEach(r => { const o = el('option', '', '0x' + r.n.toString(16).toUpperCase().padStart(2, '0') + ' · ' + r.model); o.value = '0x' + r.n.toString(16).toUpperCase().padStart(2, '0'); pick.appendChild(o); }); pick.value = '0x76'; }
  const go = $('pnpGo'); if (go) go.disabled = !authed || !!sa.busy();
  list.textContent = '';
  const live = {}; (g.PINN && g.PINN.bindings ? g.PINN.bindings() : []).forEach(b => { live[b.addr] = b.live; });
  const recs = S.sensors.list();
  recs.forEach(rec => { const reg = sa.byAddr(rec.addr); if (!reg || (probe && probe.addr === rec.addr)) return; list.appendChild(pnpCard(reg, rec, !!live[rec.addr], 'ok')); });
  if (probe) { const reg = sa.byAddr(probe.addr); if (reg) list.appendChild(pnpCard(reg, null, false, 'probe')); }
  $('pnpNone').hidden = recs.length > 0 || !!probe;
  $('pnpNone').textContent = T(demo ? 'sa.none.demo' : 'sa.none');
}
async function pnpGo() {
  const sa = SA(), pick = $('pnpPick'); if (!sa || !pick || sa.busy()) return;
  const r = await sa.hotplug(pick.value);
  if (!r.ok && r.reason !== 'BUSY' && g.AppShell && g.AppShell.toast) g.AppShell.toast('warn', T('sa.t.fail'), T('sa.t.fail.' + (r.reason === 'AUTH' ? 'auth' : r.reason === 'PROD' ? 'prod' : 'x')));
  renderPnp();
}
function refresh() { renderStatus(); renderDevices(); renderI2c(); renderSource(); renderLive(null); renderLog(); renderPnp(); }

/* ---------- действия ---------- */
async function runI2c() {
  if (i2cBusy) return; i2cBusy = true;
  try { i2c = await HL().i2cScan(); } finally { i2cBusy = false; }
  renderI2c();
}
async function doScan() {
  if (scanBusy) return; scanBusy = true; lastErr = null; renderStatus();
  try {
    if (HL().state() === 'online') await Promise.all([HL().scan({ interactive: false }), runI2c()]);
    else await HL().scan({ interactive: true });
  } finally { scanBusy = false; }
  devices = HL().devices(); renderDevices(); renderStatus();
}
async function connectDev(id) {
  const d = devices.find(x => x.id === id); if (!d) return false;
  lastErr = null; i2c = null; renderI2c();
  const ok = await HL().connect({ kind: 'serial', id, label: d.label, baud: +$('hwBaud').value });
  if (ok) { clearTimeout(i2cTimer); i2cTimer = setTimeout(runI2c, 1800); }                                   // ESP32 перезагружается при открытии порта — даём время
  renderDevices(); renderStatus(); return !!ok;
}
/* какой из уже разрешённых портов открыть без вопросов: тот, что был в этом сеансе, иначе USB-мост ESP32, иначе первый */
function pickPort(list) {
  let last = null; try { last = JSON.parse(SS.get('abai.s.hwlast') || 'null'); } catch (e) { last = null; }
  return list.find(d => last && last.label === d.label) || list.find(d => ESP_VID.indexOf(d.vid) >= 0) || list[0] || null;
}
/* стенд одной кнопкой: возвращает {ok} или {ok:false, reason}: UNSUPPORTED · BUSY · CANCEL (окно выбора закрыли) · код ошибки транспорта */
async function connectOne() {
  const hl = HL(); if (oneBusy) return { ok: false, reason: 'BUSY' };
  if (!hl.supported().serial) return { ok: false, reason: 'UNSUPPORTED' };
  if (hl.state() === 'online') return { ok: true };
  oneBusy = true; lastErr = null; renderStatus();
  try {
    let d = pickPort(await hl.scan({ interactive: false }));
    if (!d) d = pickPort(await hl.scan({ interactive: true }));                                              // окно выбора порта показывает сам браузер, только пока ни один порт не разрешён
    devices = hl.devices(); renderDevices();
    if (!d) return { ok: false, reason: 'CANCEL' };
    if (await connectDev(d.id)) return { ok: true };
    const inf = hl.info(); return { ok: false, reason: inf.error ? inf.error.code : 'OPEN_FAIL' };
  } finally { oneBusy = false; renderStatus(); }
}
function disconnect() { SS.del('abai.s.hwlast'); i2c = null; return HL().disconnect(false).then(refresh); }
function open(tab) {
  refresh(); if (g.AppShell) { g.AppShell.openWnd('mHardware'); if (tab) g.AppShell.setTab('mHardware', tab); }
  HL().scan({ interactive: false }).then(() => { devices = HL().devices(); renderDevices(); });
}
function remember(inf) {                                                                                    // запоминаем только то, что похоже на настоящий канал: строка адреса / названия умеренной длины
  const txt = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n;
  if (inf.kind === 'ws' && txt(inf.url, 200)) SS.set('abai.s.hwlast', JSON.stringify({ kind: 'ws', url: inf.url }));
  else if (inf.kind === 'serial' && txt(inf.label, 60)) SS.set('abai.s.hwlast', JSON.stringify({ kind: 'serial', label: inf.label, baud: Number.isInteger(inf.baud) && inf.baud > 0 && inf.baud <= 4000000 ? inf.baud : 115200 }));
}
async function autoReconnect() {                                                                              // после F5: возвращаем прежний канал без жеста пользователя
  let last = null; try { last = JSON.parse(SS.get('abai.s.hwlast') || 'null'); } catch (e) { last = null; }
  if (!last || HL().state() !== 'idle') return;
  if (last.kind === 'ws' && last.url) HL().connect({ kind: 'ws', url: last.url });
  else if (last.kind === 'serial') {
    const list = await HL().scan({ interactive: false }), d = list.find(x => x.label === last.label) || (list.length === 1 ? list[0] : null);
    devices = HL().devices(); if (d) HL().connect({ kind: 'serial', id: d.id, label: d.label, baud: last.baud });
  }
}

/* ---------- события ---------- */
g.addEventListener('abai:hw', e => {
  const d = e.detail || {};
  if (d.type === 'state') {
    if (d.state === 'online') { stale = false; lastErr = null; if (d.info && typeof d.info === 'object') remember(d.info); }
    if (d.state === 'scanning' || d.state === 'connecting') lastErr = null;
    renderStatus(); renderDevices(); renderSource();
  } else if (d.type === 'error') { lastErr = d.code; renderStatus(); }
  else if (d.type === 'stale') { stale = true; renderStatus(); }
  else if (d.type === 'fresh') { stale = false; renderStatus(); }
  else if (d.type === 'sample') { const now = Date.now(); if (now - liveAt > 220) { liveAt = now; if (visible()) { renderLive(d.sample); renderStatus(); } } }
  else if (d.type === 'log') { logLines.push({ dir: d.dir === 'tx' ? 'tx' : 'rx', line: cleanLine(d.line) }); if (logLines.length > 80) logLines.shift(); if (visible()) queueLog(); }
  else if (d.type === 'i2c') { /* ответ приходит и в промис i2cScan; отдельный рендер не нужен */ }
  else if (d.type === 'devices') { devices = cleanDevs(d.devices); renderDevices(); }
});
g.addEventListener('abai:source', () => { renderSource(); renderPnp(); });
g.addEventListener('abai:sensors', renderPnp);
g.addEventListener('abai:sensor-forget', renderPnp);
g.addEventListener('abai:sensor-probe', e => {
  const d = e.detail || {}; probe = d.step >= 5 ? null : { addr: d.addr, step: d.step }; renderPnp();
});
g.addEventListener('abai:sensor-detect', e => {
  const d = e.detail || {}, rec = d.rec; probe = null; renderPnp();
  if (rec && d.isNew && g.AppShell && g.AppShell.toast) g.AppShell.toast('ok', T('sa.t.new', { model: rec.model }), T('sa.t.new.d', { role: T('sa.role.' + rec.role) }));
});
g.addEventListener('abai:sim', () => { if (visible()) { const n = Date.now(); if (n - pnpAt > 1000) { pnpAt = n; renderPnp(); } } });
g.addEventListener('abai:lang', () => { refresh(); });
g.addEventListener('abai:auth', e => {
  const d = e.detail || {};
  if (d.type === 'login') {
    refresh();
    if (d.restored) autoReconnect();
    else if (!DEMO() && PN() && PN().source() === 'none' && !SS.get('abai.s.hwhint')) { SS.set('abai.s.hwhint', '1'); setTimeout(() => { if (!visible() && g.AuthApp && g.AuthApp.isAuthed()) open(); }, 900); }
  } else if (d.type === 'logout') {
    clearTimeout(i2cTimer); HL().disconnect(true); devices = []; i2c = null; logLines = []; stale = false; lastErr = null; refresh();
  }
});
D.addEventListener('click', e => {
  const o = e.target.closest('[data-open="hardware"],[data-open="stand"]'); if (o) { e.preventDefault(); open(o.dataset.open === 'stand' ? 'stand' : undefined); return; }
  const b = e.target.closest('[data-dev]'); if (b && b.closest('#hwDevices')) { connectDev(b.dataset.dev); return; }
  const fg = e.target.closest('[data-forget]');
  if (fg && fg.closest('#pnpList')) { const r = SA().forget(fg.dataset.forget); if (!r.ok && r.reason === 'PERM' && g.AppShell && g.AppShell.toast) g.AppShell.toast('warn', T('perm.denied', { perm: 'CAN_EDIT_PINN' }), ''); renderPnp(); }
});
function bind() {
  if (!$('mHardware')) return;
  $('hwScan').addEventListener('click', doScan);
  if ($('pnpGo')) $('pnpGo').addEventListener('click', pnpGo);
  $('hwOff').addEventListener('click', disconnect);
  $('hwWsForm').addEventListener('submit', ev => { ev.preventDefault(); lastErr = null; i2c = null; HL().connect({ kind: 'ws', url: $('hwWsUrl').value }); });
  refresh();
}
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', bind); else bind();
g.HardwareUI = Object.freeze({ open, refresh, devices: () => devices.slice(), renderPnp, connectOne, disconnect, errText, busy: () => oneBusy || scanBusy });
})(window);
