/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/trainer-ui.js
   Пятый вид «Обучение PINN и краш-тесты» (#view-pinn). Здесь только интерфейс: вся логика — в pinn-trainer.js (обучение, архив, шесть краш-тестов),
   коэффициенты и журнал — в Store (Store.cal, Store.log). Модуль ничего не считает сам и ничего не пишет в Store напрямую.

   ЧТО ДЕЛАЕТ
   • Плитки действующих коэффициентов R_тепл / h₁ / допуск невязки Кирхгофа (заводские → обученные), статус «Заводские / Обучена / Изменены» и строка «кто и когда
     обучил»; плитки обновляются по abai:pinncal, в том числе когда коэффициенты обучили в другой вкладке (Store.sync).
   • Источники архива: эталонный 5-летний архив НТЭК и его выгрузка в .csv (кнопки существуют только при DEMO_MODE: в боевой сборке удаляются из DOM, а не прячутся)
     и свой файл .csv / .json (чтение в браузере, сервер не нужен; больше 12 МБ не принимается).
   • Ход обучения по событию abai:train: полоса прогресса, проанализировано записей, разобрано аварий (счётчик растёт вместе с чтением архива), точность сейчас,
     точность на контроле и список из семи шагов со снимком точности. Результат: до → после на всём архиве и на контрольной выборке, таблица коэффициентов
     (для синтетического архива — рядом с «истиной генератора»), матрица ошибок 4×4, честная пометка о синтетике.
   • Краш-тесты: таблица из шести испытаний с ΔT, реакцией, точностью и PASS / FAIL, кнопка каждого испытания и «запустить все». Результаты прогонов лежат в памяти
     вкладки (PINNTrainer.crash.results) и в журнале аудита (CRASH_TEST); после перезагрузки страницы строки заполняются из журнала.
   • Права: запуск обучения и сброс коэффициентов — только с CAN_EDIT_PINN (кнопка отключена и подписана; сама проверка — в PINNTrainer / Store.cal.set по
     иммутабельной сессии). Краш-тесты доступны любому вошедшему.
   • Выход из системы: архив, результаты и идущая операция сбрасываются (PINNTrainer.clear), интерфейс возвращается в пустое состояние.

   DEMO_MODE=false: кнопки «Загрузить эталонный архив» и «Скачать эталонный архив» удалены из DOM, подсказка пустого состояния — про свой файл.
   События window (слушает): abai:archive, abai:train, abai:crash, abai:pinncal, abai:audit, abai:restored, abai:lang, abai:auth.
   API: window.TrainerUI = { setView, render } */
(function (g) {
'use strict';
const D = document, $ = id => D.getElementById(id), T = (k, p) => g.I18N.t(k, p);
const PT = () => g.PINNTrainer, ST = () => g.Store;
const DEMO = () => !!(g.ABAI_CONFIG && g.ABAI_CONFIG.DEMO_MODE === true);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IDS = ['t1', 't2', 't3', 't4', 't5', 't6'];
const STEPS = ['scan', 'base', 'rth', 'wind', 'joint', 'kir', 'check'];

/* ---------- форматирование ---------- */
const S = v => (v == null || (typeof v === 'number' && !isFinite(v)) ? '—' : String(v));
const num = (v, d) => (v == null || !isFinite(v) ? '—' : String(+(+v).toFixed(d == null ? 3 : d)).replace('-', '\u2212'));
const pct = v => (v == null || !isFinite(v) ? '—' : (+v).toFixed(2) + ' %');
const int = v => (v == null || !isFinite(v) ? '—' : String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
const temp = v => (v < 0 ? '−' : '+') + Math.abs(Math.round(v));
const day = ts => (isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '—');
const later = fn => Promise.resolve().then(fn);                                                              // после finally в PINNTrainer: busy() к этому моменту уже сброшен
const userName = () => { const S0 = ST(); return S0 && S0.session && S0.session.user ? S0.session.user.fio : ''; };
const hasPerm = () => { const s = ST() && ST().session; return !!(s && s.active() && s.has('CAN_EDIT_PINN')); };
const toast = (kind, title, msg) => { if (g.AppShell && g.AppShell.toast) g.AppShell.toast(kind, title, msg || ''); };

/* ---------- состояние интерфейса ---------- */
let loading = false;                                                                                          // идёт чтение или разбор архива
let fromLog = {};                                                                                             // результаты краш-тестов из журнала аудита (после перезагрузки / из другой вкладки)
let running = null;                                                                                           // id идущего краш-теста
let prog = null;                                                                                              // последнее событие abai:train (для перерисовки при смене языка)
let flashT = 0;

/* ======================= КОЭФФИЦИЕНТЫ ЯДРА ======================= */
function renderCal(flash) {
  const S0 = ST(); if (!S0 || !S0.cal) return;
  const v = S0.cal.vals(), meta = S0.cal.meta(), def = S0.cal.DEF, isDef = S0.cal.isDefault();
  const set = (id, key, d, unitFmt) => {
    const el = $(id), fe = $(id.replace('pnV', 'pnF')), tile = el && el.closest('.pn-tile'); if (!el) return;
    const before = el.textContent; el.textContent = num(v[key], d);
    const changed = Math.abs(v[key] - def[key]) > 1e-9;
    if (tile) { tile.dataset.ch = changed ? '1' : '0'; if (flash && before !== '—' && before !== el.textContent) { tile.dataset.flash = '1'; } }
    if (fe) fe.textContent = T('pn.k.factory', { v: num(def[key], d) });
  };
  set('pnVRth', 'Rth', 3); set('pnVH1', 'h1', 3); set('pnVTol', 'kirTol', 2);
  const pill = $('pnCalPill'), pt = $('pnCalPillT'), line = $('pnCalLine');
  if (isDef) { pill.className = 'pill'; pill.dataset.s = 'def'; pt.textContent = T('pn.cal.pill.def'); line.textContent = T('pn.cal.line.def'); }
  else if (meta && meta.src) {
    pill.className = 'pill pill-ok'; pill.dataset.s = 'tr'; pt.textContent = T('pn.cal.pill.tr');
    line.textContent = T('pn.cal.line.tr', { name: S(meta.name), n: int(meta.records), ctrl: pct(meta.accCtrl).replace(' %', ''), by: S(meta.by || '—'), when: S0.fmtDT ? S0.fmtDT(meta.ts) : new Date(meta.ts).toLocaleString() });
  } else { pill.className = 'pill pill-warn'; pill.dataset.s = 'custom'; pt.textContent = T('pn.cal.pill.custom'); line.textContent = T('pn.cal.line.custom'); }
  if (flash) { clearTimeout(flashT); flashT = setTimeout(() => D.querySelectorAll('.pn-tile[data-flash]').forEach(t => { delete t.dataset.flash; }), 1100); }
}

/* ======================= АРХИВ ======================= */
function renderArch() {
  const P = PT(), a = P && P.archive(), box = $('pnArch'); if (!box) return;
  const loaded = !!a; box.dataset.s = loaded ? 'loaded' : 'empty';
  const e1 = $('pnEmptyDemo'), e2 = $('pnEmptyProd'); if (e1) e1.hidden = loaded; if (e2) e2.hidden = loaded;
  $('pnLoaded').hidden = !loaded; if (!loaded) return;
  const s = P.summary(a), acc = s.accidents;
  $('pnAName').textContent = s.name; $('pnASyn').hidden = !s.synthetic;
  $('pnARows').textContent = int(s.rows); $('pnAPer').textContent = day(s.from) + ' – ' + day(s.to); $('pnAPerD').textContent = int(Math.max(1, Math.round((s.to - s.from) / 864e5))) + ' ' + T('u.d');
  $('pnATa').textContent = temp(s.minTa) + '…' + temp(s.maxTa) + ' °C';
  $('pnAStorm').textContent = acc ? int(acc.storm) : '—'; $('pnARelax').textContent = acc ? int(acc.relax) : '—'; $('pnAClog').textContent = acc ? int(acc.clog) : '—';
  const w = []; if (!s.hasLabels) w.push(T('pn.a.nolab')); if (!s.hasWind) w.push(T('pn.a.nowind')); if (!s.hasTime) w.push(T('pn.a.notime'));
  $('pnAWarn').innerHTML = w.map(t => '<li>' + esc(t) + '</li>').join('');
}

/* ======================= КНОПКИ И ПРАВА ======================= */
function busyKind() { const P = PT(); return loading ? 'load' : (P && P.busy()) || null; }
function renderButtons() {
  const P = PT(), b = busyKind(), a = P && P.archive(), perm = hasPerm(), S0 = ST();
  const dis = (id, v) => { const el = $(id); if (el) el.disabled = !!v; };
  dis('pnRef', b); dis('pnFileBtn', b); dis('pnRefCsv', b); dis('pnRefXlsx', b);
  dis('pnGo', b || !a || !perm);
  dis('pnReset', b || !perm || !S0 || !S0.cal || (S0.cal.isDefault() && !S0.cal.meta()));
  $('pnGoT').textContent = b === 'train' ? T('pn.go.busy') : T('pn.go');
  $('pnLock').hidden = perm;
  dis('ptAll', b); $('ptAllT').textContent = b === 'crash' ? T('pt.all.busy') : T('pt.all');
  D.querySelectorAll('#ptBody button[data-run]').forEach(x => { x.disabled = !!b; });
}

/* ======================= ХОД ОБУЧЕНИЯ ======================= */
function showProg(on) { $('pnProg').hidden = !on; }
function renderProg(d) {
  if (!d) return; const P = PT(), a = P && P.archive();
  showProg(true);
  const done = d.stage === 'done', total = a ? a.n : d.rows, pc = Math.max(0, Math.min(100, d.pct || 0));
  $('pnStage').textContent = T('pn.st.' + d.stage); $('pnPct').textContent = Math.round(pc) + ' %';
  $('pnBarFill').style.transform = 'scaleX(' + (pc / 100) + ')';
  const bar = $('pnBar'); bar.setAttribute('aria-valuenow', String(Math.round(pc))); bar.dataset.done = done ? '1' : '0';
  $('pnSRows').textContent = int(d.rows) + ' / ' + int(total);
  /* «разобрано аварий»: пока идёт чтение — по прочитанной части архива, дальше — итог по всему архиву */
  const ac = d.stage === 'scan' && a ? P.episodes(a, d.rows) : d.accidents;
  $('pnSAcc').textContent = ac ? int(ac.storm + ac.relax + ac.clog) : '—';
  $('pnSAccD').textContent = ac ? T('pn.p.accid.d', { s: int(ac.storm), r: int(ac.relax), c: int(ac.clog) }) : '';
  $('pnSNow').textContent = pct(d.acc); $('pnSCtrl').textContent = pct(d.accCtrl);
  /* событие приходит, когда шаг уже посчитан: всё до него включительно — «готово», следующий шаг — «идёт» */
  const last = d.stage === 'scan' ? (d.rows >= total ? 0 : -1) : (d.stage === 'check' || done ? STEPS.length - 1 : STEPS.indexOf(d.stage));
  const lab = !!(a && a.y);
  D.querySelectorAll('#pnSteps li').forEach(li => {
    const id = li.dataset.step, i = STEPS.indexOf(id), em = li.querySelector('em');
    const st = i <= last ? 'done' : (i === last + 1 && !done ? 'run' : 'wait');
    let txt = '', tip = '';
    if (st === 'done') {
      if (id === 'scan') txt = int(Math.min(d.rows, total));
      else if (id === 'check') txt = lab ? pct(d.accCtrl) : '';
      else {
        const sn = (d.steps || []).find(x => x.id === id);
        if (sn) { txt = lab ? pct(sn.acc) : ''; tip = [T('pn.k.rth') + ' ' + num(sn.vals.Rth, 3), T('pn.k.h1') + ' ' + num(sn.vals.h1, 3), T('pn.k.tol') + ' ' + num(sn.vals.kirTol, 2)].join(' · '); }
      }
    }
    li.dataset.st = st; em.textContent = txt; if (tip) li.title = tip; else li.removeAttribute('title');
  });
}
function onTrain(d) {
  prog = d; renderProg(d);
  if (d.stage === 'done' && d.result) renderResult(d.result);
  renderButtons(); if (d.stage === 'done') later(renderButtons);
}

/* ======================= РЕЗУЛЬТАТ ОБУЧЕНИЯ ======================= */
function renderResult(res) {
  const box = $('pnRes'); if (!res) { box.hidden = true; return; }
  box.hidden = false; const lab = !!res.hasLabels;
  $('pnAccB0').textContent = lab ? pct(res.accBefore) : '—'; $('pnAccA0').textContent = lab ? pct(res.accAfter) : '—';
  $('pnAccB1').textContent = lab ? pct(res.accCtrlBefore) : '—'; $('pnAccA1').textContent = lab ? pct(res.accCtrl) : '—';
  $('pnCtrlD').textContent = lab && res.rows ? T('pn.r.ctrl.d', { pct: Math.round(100 * res.ctrl / res.rows) }) : '';
  const truth = res.truth || null, dec = { Rth: 3, h1: 3, kirTol: 2 };
  D.querySelectorAll('#pnCoef tbody tr').forEach(tr => {
    const k = tr.dataset.k, c = tr.querySelectorAll('td');
    c[0].textContent = num(res.cal0[k], dec[k]); c[1].textContent = num(res.vals[k], dec[k]); c[2].textContent = truth && truth[k] != null ? num(truth[k], dec[k]) : '—'; c[2].hidden = !truth;
  });
  $('pnThTruth').hidden = !truth;
  const cb = $('pnConfBox'); cb.hidden = !res.conf;
  if (res.conf) D.querySelectorAll('#pnConf tbody tr').forEach(tr => { const t = +tr.dataset.t; tr.querySelectorAll('td').forEach((td, c) => { const v = res.conf[t][c]; td.textContent = int(v); td.dataset.d = t === c ? '1' : '0'; td.dataset.e = t !== c && v > 0 ? '1' : '0'; }); });
  $('pnResSyn').hidden = res.src !== 'ref5y'; $('pnResNoLab').hidden = lab;
  $('pnResTime').textContent = T('pn.r.time', { ms: int(res.ms) });
}

/* ======================= ЗАГРУЗКА АРХИВА ======================= */
function errText(r) {
  const k = 'pn.e.' + (r && r.reason);
  const known = ['EMPTY', 'TOO_BIG', 'FORMAT', 'COLUMNS', 'TOO_FEW', 'TOO_MANY_BAD', 'BUSY', 'DEMO_ONLY', 'NO_DATA', 'BAD_DATA', 'READ'].indexOf(r && r.reason) >= 0;
  if (!known) return T('pn.e.UNKNOWN');
  return T(k, { cols: r.missing ? r.missing.join(', ') : '', n: S(r.rows != null ? (r.reason === 'TOO_MANY_BAD' ? r.rows + (r.bad || 0) : r.rows) : ''), bad: S(r.bad) });
}
function fail(r) {
  if (!r || r.reason === 'ABORT') return;
  if (r.reason === 'PERM') toast('warn', T('perm.denied', { perm: 'CAN_EDIT_PINN' })); else toast('warn', errText(r));
}
const tick = ms => new Promise(r => setTimeout(r, ms || 0));
function loaded(r) { toast('ok', T('pn.t.loaded'), T('pn.t.loaded.d', { name: r.summary.name, n: int(r.summary.rows) })); }
async function loadRef() {
  if (busyKind()) return; loading = true; renderButtons(); await tick(30);
  try { const r = await PT().loadReference({ pace: 0 }); if (r.ok) loaded(r); else fail(r); } finally { loading = false; renderButtons(); }
}
async function loadFile(file) {
  if (!file || busyKind()) return;
  if (file.size > 12e6) { fail({ reason: 'TOO_BIG' }); return; }
  loading = true; renderButtons();
  try {
    let text; try { text = await (file.text ? file.text() : new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsText(file); })); } catch (e) { fail({ reason: 'READ' }); return; }
    await tick(20); const r = PT().loadText(text, file.name); if (r.ok) loaded(r); else fail(r);
  } finally { loading = false; renderButtons(); }
}
/* выгрузка эталонного архива: .xlsx (типизированные ячейки) или .csv «для Excel» (BOM, «;», десятичная запятая) — раскладка по столбцам A–G без мастера импорта */
function saveFile(name, blob) {
  const url = URL.createObjectURL(blob), a = D.createElement('a');
  a.href = url; a.download = name; D.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function downloadRef(kind) {
  if (!DEMO() || busyKind()) return;
  try {
    if (kind === 'xlsx') { const u8 = await PT().referenceXlsx(); if (!u8) { fail({ reason: 'DEMO_ONLY' }); return; } saveFile('NTEK-2021-2026.xlsx', new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); return; }
    const csv = PT().referenceCsv('excel'); if (!csv) { fail({ reason: 'DEMO_ONLY' }); return; }
    saveFile('NTEK-2021-2026.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  } catch (e) { fail({ reason: 'BUILD' }); }
}

/* ======================= ЗАПУСК ОБУЧЕНИЯ / СБРОС ======================= */
async function startTrain() {
  const P = PT(); if (busyKind()) return;
  if (!hasPerm()) { fail({ reason: 'PERM' }); return; }
  if (!P.archive()) { fail({ reason: 'NO_DATA' }); return; }
  $('pnRes').hidden = true; prog = null; renderButtons();
  const r = await P.train(null, {});
  if (!r.ok) { fail(r); showProg(false); } else toast('ok', T('pn.t.done'), T('pn.t.done.d', { before: r.hasLabels ? pct(r.accBefore).replace(' %', '') : '—', after: r.hasLabels ? pct(r.accAfter).replace(' %', '') : '—' }));
  renderButtons();
}
function resetCal() {
  const r = PT().resetCal();
  if (!r.ok) { fail(r); return; }
  toast(r.same ? 'info' : 'ok', T(r.same ? 'pn.t.reset.same' : 'pn.t.reset'));
}

/* ======================= КРАШ-ТЕСТЫ ======================= */
function detail(id, r) {
  if (!r) return '';
  if (r.fromLog) return T('pt.d.log', { tx: S(r.tx) });
  if (r.err) return T('pt.d.err', { err: S(r.err) });
  const m = r.m || {};
  switch (id) {
    case 't1': return T('pt.d.t1', { spikes: S(m.spikes), amp: num(m.amp, 0), filtered: S(m.filtered), pct: num(m.pct, 1), naive: S(m.naive), kept: S(m.kept) });
    case 't2': return m.failD == null || m.warnD == null ? '' : T('pt.d.t2', { fail: num(m.failD, 1), warn: num(m.warnD, 1), lead: num(m.lead, 1), mae: num(m.mae, 1), err: num(m.rulErr, 1) });
    case 't3': return T('pt.d.t3', { err: num(m.maxErr, 2), step: num(m.step, 2), back: m.back == null ? '—' : num(m.back, 1) + ' ' + T('u.s') });
    case 't4': return (m.dgu === 0 ? T('pt.d.t4.off') + ' ' : '') + T('pt.d.t4', { minv: num(m.minV, 1), umin: num(m.umin, 0), mint: num(m.minT, 1), soc: num(m.soc, 1) });
    case 't5': return T('pt.d.t5', { spoofs: S(m.spoofs), rej: S(m.rejected), missed: S(m.missed), genuine: S(m.genuine), falserej: S(m.falseRej) });
    case 't6': return T('pt.d.t6', { valid: S(m.valid), got: S(m.got), alarms: S(m.alarms), alarmgot: S(m.alarmGot), loss: num(m.loss, 2), bad: S(m.bad), badgot: S(m.badGot), maxbuf: S(m.maxBuf) });
  }
  return '';
}
function resultOf(id) {
  const P = PT(), live = P && P.crash.results()[id], log = fromLog[id];
  /* живой результат этой вкладки богаче (в нём есть метрики); запись журнала новее — только если испытание после этого прогнали в другой вкладке */
  if (live && (!log || log.tx === live.tx || (live.ts || 0) >= (log.ts || 0))) return live;
  return log || live || null;
}
function renderRow(id) {
  const tr = D.querySelector('#ptBody tr[data-id="' + id + '"]'); if (!tr) return;
  const r = resultOf(id), isRun = running === id, cell = c => tr.querySelector('[data-c="' + c + '"]');
  tr.dataset.run = isRun ? '1' : '0';
  cell('dt').dataset.l = T('pt.c.dt'); cell('react').dataset.l = T('pt.c.react'); cell('acc').dataset.l = T('pt.c.acc');
  cell('dt').textContent = r && isFinite(r.dT) ? num(r.dT, 1) : '—';
  cell('react').textContent = r && r.react ? num(r.react.v, r.react.v < 10 ? 2 : 1) + ' ' + T('u.' + r.react.u) : '—';
  cell('acc').textContent = r && isFinite(r.acc) ? (+r.acc).toFixed(2) : '—';
  const pill = cell('res').querySelector('.pill');
  if (isRun) { pill.className = 'pill pt-res pill-acc'; pill.dataset.s = 'run'; pill.textContent = T('pt.running'); pill.removeAttribute('title'); }
  else if (!r) { pill.className = 'pill pt-res'; pill.dataset.s = 'none'; pill.textContent = T('pt.none'); pill.removeAttribute('title'); }
  else { pill.className = 'pill pt-res ' + (r.pass ? 'pill-ok' : 'pill-err'); pill.dataset.s = r.pass ? 'pass' : 'fail'; pill.textContent = T(r.pass ? 'pt.pass' : 'pt.fail'); pill.title = T(r.pass ? 'pt.pass.d' : 'pt.fail.d'); }
  const who = r ? (r.by || (r.fromLog ? '' : userName())) : '';
  const det = cell('name').querySelector('.pt-det'), when = r && r.ts ? T('pt.last', { when: ST().fmtDT ? ST().fmtDT(r.ts) : new Date(r.ts).toLocaleString() }) + (who ? ' · ' + who : '') : '';
  det.innerHTML = [detail(id, r), when].filter(Boolean).map(esc).join('<br>');
  tr.querySelector('button[data-run] span').textContent = T(r ? 'pt.rerun' : 'pt.run');
}
function renderCrash() {
  IDS.forEach(renderRow);
  const P = PT(), have = IDS.map(resultOf).filter(Boolean), sum = P.crash.summaryOf(have), el = $('ptSum');
  if (!have.length) { el.dataset.s = 'none'; el.textContent = T('pt.sum.none'); return; }
  el.dataset.s = sum.fail ? 'err' : (have.length < IDS.length ? 'warn' : 'ok');
  el.textContent = T('pt.sum', { pass: sum.pass, total: IDS.length, acc: (+sum.acc).toFixed(2) });
}
function refreshLog() { const P = PT(); fromLog = P && ST() && ST().session.active() ? P.crash.fromAudit() : {}; }
async function runOne(id) {
  if (busyKind()) return; const r = await PT().crash.run(id, {});
  running = null; renderButtons();
  if (!r.ok) fail(r);
}
async function runAll() {
  if (busyKind()) return; const r = await PT().crash.runAll({});
  running = null; renderCrash(); renderButtons();
  if (!r.ok) { fail(r); return; }
  toast(r.allPass ? 'ok' : 'warn', T('pt.t.crash'), T('pt.t.crash.d', { pass: r.pass, total: IDS.length }));
}
function onCrash(d) {
  if (d.phase === 'start') { running = d.id; renderRow(d.id); renderButtons(); }
  else { running = null; renderCrash(); renderButtons(); later(renderButtons); }
}

/* ======================= ОБЩАЯ ПЕРЕРИСОВКА ======================= */
function render() {
  if (!$('view-pinn')) return;
  renderCal(false); renderArch(); renderCrash(); renderButtons();
  if (prog) renderProg(prog);
  const P = PT(); renderResult(P && P.last());
}
function setView(v) { if (v === 'pinn') { refreshLog(); render(); } }

/* ======================= ПОДКЛЮЧЕНИЕ ======================= */
function bind() {
  if (!$('view-pinn')) return;
  /* боевая сборка: элементов демонстрационного архива в DOM нет вообще */
  if (!DEMO()) { ['pnRef', 'pnRefCsv', 'pnRefXlsx', 'pnEmptyDemo'].forEach(id => { const el = $(id); if (el) el.remove(); }); }
  else { const e = $('pnEmptyProd'); if (e) e.remove(); }
  $('pnStage').setAttribute('aria-live', 'polite');
  $('view-pinn').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.id === 'pnRef') loadRef(); else if (b.id === 'pnFileBtn') $('pnFile').click(); else if (b.id === 'pnRefCsv') downloadRef('csv'); else if (b.id === 'pnRefXlsx') downloadRef('xlsx');
    else if (b.id === 'pnGo') startTrain(); else if (b.id === 'pnReset') resetCal(); else if (b.id === 'ptAll') runAll();
    else if (b.dataset.run) runOne(b.dataset.run);
  });
  $('pnFile').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; loadFile(f); });
  $('pnCal').addEventListener('animationend', e => { if (e.target.dataset && e.target.dataset.flash) delete e.target.dataset.flash; });
  g.addEventListener('abai:archive', () => { prog = null; showProg(false); $('pnRes').hidden = true; renderArch(); renderButtons(); });
  g.addEventListener('abai:train', e => onTrain(e.detail));
  g.addEventListener('abai:crash', e => onCrash(e.detail || {}));
  g.addEventListener('abai:pinncal', () => { renderCal(true); renderButtons(); });
  g.addEventListener('abai:restored', () => { renderCal(false); renderButtons(); refreshLog(); renderCrash(); });
  let tm = 0; g.addEventListener('abai:audit', () => { clearTimeout(tm); tm = setTimeout(() => { refreshLog(); renderCrash(); }, 60); });
  g.addEventListener('abai:lang', () => render());
  g.addEventListener('abai:auth', e => {
    const d = e.detail || {};
    if (d.type === 'logout') { if (PT()) PT().clear(); loading = false; running = null; prog = null; fromLog = {}; showProg(false); $('pnRes').hidden = true; render(); }
    else if (d.type === 'login') { refreshLog(); render(); }
  });
  render();
}
bind();
g.TrainerUI = Object.freeze({ setView, render });
})(window);
