/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/plugin-effects.js  (ЭТАП 6, Б16: что базовые плагины РЕАЛЬНО делают в приложении)
   Было: четыре встроенных плагина (EXPORT-XLSX-PDF, VOICE-ALARM-TTS, TG-WEBHOOK-GATE, NANOCAD-PASSPORT) были выключателями без действия — включение меняло только
   значок в списке. Теперь у каждого есть настоящий эффект, и он исчезает вместе с выключением плагина (включение и параметры общие для всех устройств: Store.plugins → сервер).
   • EXPORT-XLSX-PDF — журнал аудита в .xlsx (даты — датами в поясе аккаунта, текст — текстом: формулой ячейка стать не может) и печатный лист «PDF / печать» (в окне печати
     выбирается «Сохранить как PDF»; свой PDF-файл без встроенного кириллического шрифта собрать нельзя); паспорт узла в .xlsx. Кнопки «Экспорт .XLSX» и «PDF / печать»
     в журнале и «Паспорт узла .xlsx» в инспекторе видны, ТОЛЬКО пока плагин включён и параметры xlsx / pdf не false. Параметр bom: false убирает метку UTF-8 из .csv
     (сам .csv работает всегда: плагин отвечает лишь за его метку). Параметры: { xlsx: true, pdf: true, bom: true }.
   • NANOCAD-PASSPORT — «Паспорт для nanoCAD» выбранного узла или датчика: таблица «Раздел · Параметр · Значение» (проект, чертёж, узел, показания, уставка, формулы PINN)
     в .xlsx или .csv (параметр format; .csv — «;», UTF-8 с меткой). Имя файла <project>_<узел>_passport.<ext>. Параметры: { project, dwg, format: 'xlsx' | 'csv' } проверяются:
     только буквы, цифры и . _ - (в dwg ещё пробел), без путей. Импорт файла в nanoCAD не проверялся (нужна лицензия nanoCAD) — см. STAGE6-NOTES.md.
   • VOICE-ALARM-TTS — голосовое оповещение синтезом речи браузера (speechSynthesis): авария перегрева, потеря питания, шоковая заморозка → резервный фильтр EKF.
     Язык фразы и голоса — параметр lang (ru-RU, en-US, zh-CN, kk-KZ, be-BY, uk-UA; иной код → язык интерфейса), скорость rate 0.5–2. Звучит ТОЛЬКО у сотрудников
     (роль «жюри» не озвучивается: телефоны в зале молчат), одно и то же событие — не чаще раза в 15 с, новое событие прерывает прежнюю фразу. Параметры: { lang: 'ru-RU', rate: 1 }.
   • TG-WEBHOOK-GATE — рассылает СЕРВЕР (server/abai/notify.py): адрес и ключ лежат только в config.json / переменной окружения ABAI_WEBHOOK_URL. Здесь — лишь состояние для
     строки плагина (Net.info().webhook — булево «адрес задан»); сам адрес до браузера не доходит.
   Зависимости (загружаются раньше): Store, I18N, XlsxLite; Net, ScadaUI — только во время работы (необязательны).
   API: window.PluginEffects = { ID, params(id), on(id), exportOpts(), fileName(kind, sec, ext), auditXlsx(rows, {sec, dry}), auditPrint(rows, {sec}), passportTable(snap, kind),
     passport(kind, snap, {dry}), passportActs(), pill(плагин), voice: { supported, hasVoice, langOf, text, speak, stats, reset } }. Все методы выгрузки возвращают {ok, …} | {ok:false, reason}. */
(function (g) {
'use strict';
const D = typeof document !== 'undefined' ? document : null;
const ST = () => g.Store, T = (k, p, l) => g.I18N.t(k, p, l);
const ID = Object.freeze({ EXPORT: 'EXPORT-XLSX-PDF', VOICE: 'VOICE-ALARM-TTS', TG: 'TG-WEBHOOK-GATE', CAD: 'NANOCAD-PASSPORT' });
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* ======================= ПАРАМЕТРЫ: в окне ⚙ можно ввести что угодно, поэтому тип и границы проверяются при каждом чтении ======================= */
const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
const PROJECT_RE = /^[A-Za-z0-9А-Яа-яЁё][A-Za-z0-9А-Яа-яЁё._-]{0,39}$/, DWG_RE = /^[A-Za-z0-9А-Яа-яЁё][A-Za-z0-9А-Яа-яЁё._ -]{0,59}$/;
const DEF = Object.freeze({ voice: { lang: 'ru-RU', rate: 1 }, cad: { project: 'PS-110-NORILSK', dwg: 'passport.dwg', format: 'xlsx' } });
const raw = id => { const p = ST().plugins.get(id), v = p && p.params; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
const on = id => ST().plugins.enabled(id);
function params(id) {
  const s = raw(id);
  if (id === ID.EXPORT) return { xlsx: s.xlsx !== false, pdf: s.pdf !== false, bom: s.bom !== false };                       // нет ключа = включено
  if (id === ID.VOICE) { const r = +s.rate; return { lang: typeof s.lang === 'string' && LANG_RE.test(s.lang) ? s.lang : DEF.voice.lang, rate: isFinite(r) && r > 0 ? Math.min(2, Math.max(0.5, r)) : DEF.voice.rate }; }
  if (id === ID.CAD) return { project: typeof s.project === 'string' && PROJECT_RE.test(s.project) ? s.project : DEF.cad.project, dwg: typeof s.dwg === 'string' && DWG_RE.test(s.dwg) && s.dwg.indexOf('..') < 0 ? s.dwg : DEF.cad.dwg, format: s.format === 'csv' ? 'csv' : 'xlsx' };
  if (id === ID.TG) return { events: s.events === 'all' ? 'all' : 'alarm', lang: s.lang === 'en' ? 'en' : 'ru' };
  return {};
}
/* что из выгрузок доступно СЕЙЧАС: плагин выключен — кнопок нет, а .csv продолжает работать (bom по умолчанию есть) */
function exportOpts() { const e = on(ID.EXPORT), p = params(ID.EXPORT); return { on: e, xlsx: e && p.xlsx, pdf: e && p.pdf, bom: !(e && !p.bom) }; }

/* ======================= ИМЕНА ФАЙЛОВ ======================= */
const stampName = () => ST().fmtDT(Date.now()).replace(/[: ]/g, '-');
const safeName = s => String(s == null ? '' : s).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 40);
/* arctic-busbar-<вид>[-<подраздел>]-<гггг-мм-дд-чч-мм-сс>.<расширение>: так же называется .csv журнала */
function fileName(kind, sec, ext) { const part = sec && sec !== 'all' ? safeName(sec) : ''; return 'arctic-busbar-' + safeName(kind) + '-' + (part ? part + '-' : '') + stampName() + '.' + ext; }

/* ======================= ЖУРНАЛ → .xlsx ======================= */
const AUDIT_W = [12, 20, 12, 22, 12, 14, 24, 56, 26, 26, 12, 10];
/* rows — выборка журнала (то, что видит человек после фильтров); столбцы те же 12, что в .csv. Время — настоящая дата Excel в поясе аккаунта */
async function auditXlsx(rows, o) {
  o = o || {}; if (!exportOpts().xlsx) return { ok: false, reason: 'OFF' };
  const t = ST().audit.table(rows), off = ST().tzOffset() * 36e5;
  const cols = t.head.map((h, i) => ({ title: h, width: AUDIT_W[i] || 14, kind: i === 1 ? 'date' : 'text' }));
  let bytes; try { bytes = await g.XlsxLite.build({ sheet: 'AUDIT', cols, n: t.rows.length, rows: i => { const r = t.rows[i].slice(); r[1] = t.ts[i] + off; return r; } }); } catch (e) { return { ok: false, reason: 'BUILD' }; }
  const name = fileName('audit', o.sec, 'xlsx'); if (!o.dry) ST().backup.download(name, bytes, XLSX_MIME);
  return { ok: true, name, bytes, n: t.rows.length };
}

/* ======================= ЖУРНАЛ → печатный лист (PDF) ======================= */
/* Лист строится ТОЛЬКО через textContent: узел, «было» и «стало» набирают люди, разметке из них взяться неоткуда. Правила печати (styles/app/print.css) действуют лишь пока на <html>
   стоит data-printing: обычная печать страницы (Ctrl+P) не меняется. Снимается по afterprint, а если браузер событие не прислал — через минуту. */
const mk = (tag, o, kids) => { const n = D.createElement(tag); if (o) Object.keys(o).forEach(k => { if (k === 'text') n.textContent = o[k]; else n.setAttribute(k, o[k]); }); (kids || []).forEach(c => n.appendChild(c)); return n; };
let printTimer = 0;
function printDone() {
  clearTimeout(printTimer); printTimer = 0; if (!D) return;
  D.documentElement.removeAttribute('data-printing'); const sh = D.getElementById('printSheet'); if (sh) { sh.textContent = ''; sh.hidden = true; }
}
const nameOf = (role, fio) => (role === 'jury' ? T('name.jury') : fio);
const roleOf = role => (g.I18N.has('role.' + role) ? T('role.' + role) : role);
const catOf = cat => (g.I18N.has('cat.' + cat) ? T('cat.' + cat) : cat);
function auditPrint(rows, o) {
  o = o || {}; if (!exportOpts().pdf) return { ok: false, reason: 'OFF' };
  const sh = D && D.getElementById('printSheet'); if (!sh) return { ok: false, reason: 'NO_SHEET' };
  const A = ST().audit, t = A.table(rows), me = ST().session.user, sec = o.sec && o.sec !== 'all' ? T('a.sec.' + o.sec) : '';
  sh.textContent = '';
  sh.appendChild(mk('header', null, [mk('h1', { text: T('px.pdf.title') }),
    mk('p', { text: T('px.pdf.meta', { n: t.rows.length, t: ST().fmtDT(Date.now()) + ' ' + ST().tzLabel(), u: me ? nameOf(me.role, me.fio) : '—' }) + (sec ? ' · ' + sec : '') })]));
  const cols = ['TX_ID', T('a.time'), T('a.user'), T('a.cat'), T('a.ev'), T('a.chg')];
  const list = Array.isArray(rows) ? rows : A.list();
  const body = mk('tbody', null, t.rows.map((r, i) => {
    const e = list[i], chg = r[8] && r[9] ? A.tok(r[8]) + ' → ' + A.tok(r[9]) : A.tok(r[9] || r[8]) || '—';
    const cells = [r[0], r[1], nameOf(r[4], r[3]) + ' · ' + roleOf(r[4]), catOf(r[5]), r[7] + (r[6] ? ' [' + A.tok(r[6]) + ']' : ''), chg + (e && e.rb ? ' · ' + T('a.rolled') : '')];
    return mk('tr', e && e.rb ? { class: 'rb' } : null, cells.map(s => mk('td', { text: s })));
  }));
  sh.appendChild(mk('table', null, [mk('thead', null, [mk('tr', null, cols.map(c => mk('th', { text: c })))]), body]));
  sh.hidden = false; D.documentElement.setAttribute('data-printing', 'audit');
  g.addEventListener('afterprint', printDone, { once: true }); clearTimeout(printTimer); printTimer = setTimeout(printDone, 60000);
  try { g.print(); } catch (e) { printDone(); return { ok: false, reason: 'PRINT' }; }
  return { ok: true, n: t.rows.length };
}

/* ======================= ПАСПОРТ УЗЛА (EXPORT → .xlsx, NANOCAD → .xlsx / .csv) ======================= */
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
/* снимок инспектора {id, title, desc, rows: [[подпись, значение]], fx: [формулы]} → безопасный вид (длины ограничены, управляющие символы убраны) или null */
function cleanSnap(s) {
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) return null;
  return { id: clip(s.id, 60), title: clip(s.title, 120), desc: clip(s.desc, 400), rows: (Array.isArray(s.rows) ? s.rows : []).slice(0, 40).map(r => [clip(r && r[0], 80), clip(r && r[1], 200)]), fx: (Array.isArray(s.fx) ? s.fx : []).slice(0, 10).map(f => clip(f, 200)) };
}
/* → { head, rows } — те же данные идут в .xlsx и .csv. kind 'cad' добавляет строку «Чертёж» */
function passportTable(snap, kind) {
  const s = cleanSnap(snap), c = params(ID.CAD), me = ST().session.user, pass = T('px.sec.pass'), live = T('px.sec.live'), fx = T('px.sec.fx'); if (!s) return null;
  const rows = [[pass, T('px.project'), c.project]]; if (kind === 'cad') rows.push([pass, T('px.dwg'), c.dwg]);
  rows.push([pass, T('px.node'), s.id], [pass, T('px.name'), s.title], [pass, T('px.desc'), s.desc], [pass, T('px.when'), ST().fmtDT(Date.now()) + ' ' + ST().tzLabel()], [pass, T('px.ver'), ST().VERSION], [pass, T('px.by'), me ? nameOf(me.role, me.fio) + ' (' + roleOf(me.role) + ')' : '—']);
  s.rows.forEach(r => rows.push([live, r[0], r[1]])); s.fx.forEach((f, i) => rows.push([fx, T('px.fx') + ' ' + (i + 1), f]));
  return { head: [T('px.col.sec'), T('px.col.par'), T('px.col.val')], rows };
}
/* kind: 'xlsx' — общий паспорт (плагин EXPORT), 'cad' — паспорт для nanoCAD (плагин NANOCAD, формат из параметра format) */
async function passport(kind, snap, o) {
  o = o || {}; const cad = kind === 'cad';
  if (cad ? !on(ID.CAD) : !exportOpts().xlsx) return { ok: false, reason: 'OFF' };
  const t = passportTable(snap, cad ? 'cad' : 'xlsx'); if (!t) return { ok: false, reason: 'NO_NODE' };
  const c = params(ID.CAD), id = safeName(cleanSnap(snap).id) || 'node', fmt = cad ? c.format : 'xlsx';
  const name = cad ? safeName(c.project) + '_' + id + '_passport.' + fmt : fileName('passport-' + id, '', 'xlsx');
  let data, mime;
  if (fmt === 'csv') { data = ST().csv(t, { bom: exportOpts().bom }); mime = 'text/csv;charset=utf-8'; }
  else {
    try { data = await g.XlsxLite.build({ sheet: 'PASSPORT', cols: [{ title: t.head[0], width: 14, kind: 'text' }, { title: t.head[1], width: 34, kind: 'text' }, { title: t.head[2], width: 64, kind: 'text' }], n: t.rows.length, rows: t.rows }); } catch (e) { return { ok: false, reason: 'BUILD' }; }
    mime = XLSX_MIME;
  }
  if (!o.dry) ST().backup.download(name, data, mime);
  return { ok: true, name, format: fmt, n: t.rows.length, data };
}
/* кнопки паспорта в инспекторе: [действие, ключ подписи] — только для включённых плагинов */
function passportActs() {
  const a = []; if (exportOpts().xlsx) a.push(['pass:xlsx', 'px.btn.xlsx']); if (on(ID.CAD)) a.push(['pass:cad', params(ID.CAD).format === 'csv' ? 'px.btn.cad.csv' : 'px.btn.cad.xlsx']);
  return a;
}

/* ======================= ГОЛОС ======================= */
const VOICE_KEY = Object.freeze({ heat: 'vo.heat', blackout: 'vo.blackout', ekf: 'vo.ekf', test: 'vo.test' });
const VOICE_GAP_MS = 15000;
const lastAt = {}, vstat = { spoken: 0, skipped: {} };
let cur = null;                                                                                                   // ссылка на произносимую фразу: без неё Chrome может «потерять» её до конца речи
const skip = why => { vstat.skipped[why] = (vstat.skipped[why] || 0) + 1; return { ok: false, reason: why }; };
const voice = {
  supported: () => !!(g.speechSynthesis && typeof g.SpeechSynthesisUtterance === 'function'),
  /* есть ли в браузере голос для языка: true / false, null — список голосов ещё не загружен (Chrome отдаёт его не сразу) */
  hasVoice(lang) {
    if (!voice.supported() || typeof g.speechSynthesis.getVoices !== 'function') return null;
    const vs = g.speechSynthesis.getVoices() || []; if (!vs.length) return null; const pre = String(lang || '').slice(0, 2).toLowerCase();
    return vs.some(v => String(v.lang || '').slice(0, 2).toLowerCase() === pre);
  },
  langOf(bcp) { const c = String(bcp || '').slice(0, 2).toLowerCase(); return g.I18N.langs.indexOf(c) >= 0 ? c : g.I18N.get(); },       // ru-RU → ru; незнакомый код → язык интерфейса
  /* текст фразы на языке плагина; температуру в фразу о перегреве подставляем, только если она пришла числом (иначе — фраза без температуры, а не выдуманные «0 градусов») */
  text(kind, d) {
    const l = voice.langOf(params(ID.VOICE).lang), t = d && typeof d.T === 'number' && isFinite(d.T) ? Math.round(d.T) : null;
    if (kind === 'heat') return T(t === null ? 'vo.heat0' : VOICE_KEY.heat, { t }, l);
    return VOICE_KEY[kind] ? T(VOICE_KEY[kind], {}, l) : '';
  },
  /* kind: heat | blackout | ekf | test → {ok, text, lang, rate} | {ok:false, reason: OFF | NO_SESSION | ROLE | NO_TTS | DUP | NO_TEXT | ERROR} */
  speak(kind, d, now) {
    if (!on(ID.VOICE)) return skip('OFF');
    const me = ST().session.user; if (!me) return skip('NO_SESSION'); if (me.role === 'jury') return skip('ROLE');
    if (!voice.supported()) return skip('NO_TTS');
    const t = now == null ? Date.now() : now; if (kind !== 'test' && lastAt[kind] && t - lastAt[kind] < VOICE_GAP_MS) return skip('DUP');
    const text = voice.text(kind, d); if (!text) return skip('NO_TEXT');
    const p = params(ID.VOICE); lastAt[kind] = t;
    try {
      const sy = g.speechSynthesis; if (sy.speaking || sy.pending) sy.cancel();
      const u = new g.SpeechSynthesisUtterance(text); u.lang = p.lang; u.rate = p.rate; cur = u; sy.speak(u);
    } catch (e) { return skip('ERROR'); }
    vstat.spoken++; return { ok: true, text, lang: p.lang, rate: p.rate };
  },
  stats: () => ({ spoken: vstat.spoken, skipped: Object.assign({}, vstat.skipped), speaking: !!cur }),
  reset() { Object.keys(lastAt).forEach(k => { delete lastAt[k]; }); vstat.spoken = 0; vstat.skipped = {}; cur = null; }
};
/* события подстанции приходят в каждое устройство (в том числе по каналу сервера, detail.remote) — у каждого сотрудника звучит своя копия */
g.addEventListener('abai:alarm', e => { const d = e.detail || {}; if (d.active && !d.acked && (d.kind === 'heat' || d.kind === 'blackout')) voice.speak(d.kind, d); });
g.addEventListener('abai:ekf', e => { const d = e.detail || {}; if (d.active) voice.speak('ekf', d); });

/* ======================= СОСТОЯНИЕ В СТРОКЕ ПЛАГИНА ======================= */
/* → { c: 'ok' | 'warn' | 'acc', t: текст } | null; только для включённых плагинов — выключенный ничего не обещает */
function pill(p) {
  if (!p || !p.on) return null;
  if (p.id === ID.EXPORT) { const o = params(ID.EXPORT); return { c: 'acc', t: ['.csv'].concat(o.xlsx ? ['.xlsx'] : [], o.pdf ? ['PDF'] : []).join(' · ') }; }
  if (p.id === ID.CAD) { const o = params(ID.CAD); return { c: 'acc', t: o.project + ' · .' + o.format }; }
  if (p.id === ID.VOICE) {
    const l = params(ID.VOICE).lang; if (!voice.supported()) return { c: 'warn', t: T('px.pill.novoice') };
    return voice.hasVoice(l) === false ? { c: 'warn', t: T('px.pill.novl', { lang: l }) } : { c: 'ok', t: T('px.pill.voice', { lang: l }) };
  }
  if (p.id === ID.TG) {
    const N = g.Net, info = N && N.info && N.info();
    if (!N || N.mode() !== 'remote') return { c: 'warn', t: T('px.pill.tg.local') };
    return info && info.webhook === true ? { c: 'ok', t: T('px.pill.tg.ok') } : { c: 'warn', t: T('px.pill.tg.no') };
  }
  return null;
}

g.PluginEffects = Object.freeze({ ID, params, on, exportOpts, fileName, auditXlsx, auditPrint, passportTable, passport, passportActs, pill, voice: Object.freeze(voice) });
})(typeof window !== 'undefined' ? window : globalThis);
