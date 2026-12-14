/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/archive-io.js  (ЭТАП 6: форматы файлов архива наблюдений — вынесено из pinn-trainer.js)
   Здесь всё, что превращает архив {n, ts, T, Ta, I, v, R, y} в файл и обратно. Обучение, классификатор и краш-тесты остались в pinn-trainer.js и вызывают этот модуль.
   Почему три формата выгрузки (архив NTEK-2021-2026: 43 824 строки + заголовок = 43 825 строк, столбцы A–G: время, T, Ta, I, v, R_per, label):
     • csv(a)        — «машинный»: «,» и десятичная точка, LF, ISO-время. Для скриптов и Python/pandas.
     • csvExcel(a)   — «для Excel»: UTF-8 BOM, разделитель «;», десятичная ЗАПЯТАЯ, CRLF, время «2021-07-01 00:00:00» (UTC). Именно так русский Excel раскладывает файл по столбцам
                       без мастера импорта; прежний файл с «,» склеивался в один столбец, а «1.5» превращался в дату.
     • xlsx(a)       — книга .xlsx с типизированными ячейками (XlsxLite): одинаково открывается в Excel, LibreOffice, Google Таблицах при любых региональных настройках.
   Разбор parse(text, name) понимает и свои файлы, и чужие: JSON (массив объектов / объект с колонками), CSV с разделителем «,» «;» Tab, десятичную запятую, строку «sep=;»,
   время в формате ISO, «2021-07-01 00:00:00» (без пояса = UTC), «01.07.2021 0:00» (так Excel пересохраняет даты), Unix-секунды и миллисекунды; метки словами (blizzard, relax, clog…).
   API: window.ArchiveIO = { csv, csvExcel, xlsx, parse, tsParse, COLS }. Зависит от xlsx-lite.js только для xlsx(). */
(function (g) {
'use strict';

/* колонки выгрузки: [заголовок, тип ячейки в .xlsx, ширина]. Заголовки латиницей: так их читает и сам разбор (единицы в скобках отбрасываются) */
const COLS = Object.freeze([['ts (UTC)', 'date', 22], ['T (°C)', 'f2', 11], ['Ta (°C)', 'f2', 11], ['I (A)', 'f1', 11], ['v (m/s)', 'f2', 11], ['R_per (µΩ)', 'f2', 13], ['label', 'int', 9]]);
const iso = ms => new Date(ms).toISOString();
const stamp = ms => iso(ms).slice(0, 19).replace('T', ' ');
const comma = x => x.replace('.', ',');

/* ---------- выгрузка ---------- */
function csv(a) {
  const out = ['ts,T,Ta,I,v,R_per,label'];
  for (let i = 0; i < a.n; i++) out.push(iso(a.ts[i]) + ',' + a.T[i].toFixed(2) + ',' + a.Ta[i].toFixed(2) + ',' + a.I[i].toFixed(1) + ',' + a.v[i].toFixed(2) + ',' + a.R[i].toFixed(2) + ',' + (a.y ? a.y[i] : ''));
  return out.join('\n') + '\n';
}
function csvExcel(a) {
  const out = ['﻿' + COLS.map(c => c[0]).join(';')];
  for (let i = 0; i < a.n; i++) out.push([stamp(a.ts[i]), comma(a.T[i].toFixed(2)), comma(a.Ta[i].toFixed(2)), comma(a.I[i].toFixed(1)), comma(a.v[i].toFixed(2)), comma(a.R[i].toFixed(2)), a.y ? a.y[i] : ''].join(';'));
  return out.join('\r\n') + '\r\n';
}
function xlsx(a) {
  if (!g.XlsxLite) return Promise.reject(new Error('XlsxLite is not loaded'));
  const r = x => +x.toFixed(2);
  return g.XlsxLite.build({ sheet: (a.meta && a.meta.name) || 'archive', n: a.n, cols: COLS.map(c => ({ title: c[0], kind: c[1], width: c[2] })),
    rows: i => [a.ts[i], r(a.T[i]), r(a.Ta[i]), +a.I[i].toFixed(1), r(a.v[i]), r(a.R[i]), a.y ? a.y[i] : null] });
}

/* ---------- разбор ---------- */
const SYN = {
  ts: ['ts', 'time', 'timestamp', 'date', 'datetime', 'dt'], T: ['t', 'temp', 'temperature', 't_ir', 'tj', 't_joint', 'tir'], Ta: ['ta', 't_a', 't_air', 'tair', 'tamb', 't_amb', 'ambient', 't_ambient'],
  I: ['i', 'i_a', 'current', 'cur', 'amps', 'ia'], v: ['v', 'wind', 'ws', 'wind_ms', 'wind_speed', 'windspeed'], R: ['r', 'r_per', 'r_пер', 'rper', 'rk', 'r_k', 'r_contact', 'resistance', 'r_uohm', 'ruohm'],
  y: ['label', 'class', 'y', 'accident', 'event', 'авария', 'метка']
};
const hnorm = s => String(s).replace(/^﻿/, '').trim().replace(/\s*[\[(].*[\])]\s*$/, '').toLowerCase().replace(/[\s.\-]+/g, '_');
const LAB = { normal: 0, ok: 0, none: 0, norm: 0, blizzard: 1, storm: 1, spike: 1, spoof: 1, false: 1, relaxation: 2, relax: 2, bolt: 2, loose: 2, clog: 3, clogged: 3, snow: 3, optics: 3, blind: 3 };
const RNG = { T: [-90, 500], Ta: [-90, 90], I: [0, 50000], v: [0, 100], R: [0.01, 10000] };
const RE_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?)?$/, RE_RU = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/* время из ячейки → число: Unix-секунды/миллисекунды остаются числом, даты без пояса («2021-07-01 00:00:00», «01.07.2021 0:00») — это UTC, остальное — Date.parse */
function tsParse(raw) {
  if (typeof raw === 'number') return raw;
  const s = String(raw == null ? '' : raw).trim(); let m;
  if (/^-?\d+(\.\d+)?$/.test(s)) return +s;
  if ((m = RE_ISO.exec(s))) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if ((m = RE_RU.exec(s))) return Date.UTC(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return Date.parse(s);
}

function parse(text, name) {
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
      const lines = t0.split(/\r?\n/).filter(l => l.trim() && l.trim().charAt(0) !== '#' && !/^sep=.$/i.test(l.trim())); if (lines.length < 2) return { ok: false, reason: 'FORMAT' };      // «sep=;» — служебная строка Excel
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
    if (hasT) { const n = tsParse(row[idx.ts]); if (!isFinite(n)) { bad++; continue; } tm = n < 1e11 ? n * 1000 : n; }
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

g.ArchiveIO = Object.freeze({ csv, csvExcel, xlsx, parse, tsParse, COLS });
})(typeof window !== 'undefined' ? window : globalThis);
