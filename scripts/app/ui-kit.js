/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/ui-kit.js  (общие мелкие функции интерфейса — ЭТАП 6)
   Раньше одни и те же esc / ico / initials / fioOf жили копиями в app-shell.js и других файлах. Теперь новые модули (profile-ui, settings-ui, glance, hints, stand-live)
   берут их отсюда. Здесь нет состояния, нет обращений к Store и нет разметки окон: только чистые функции + проверка «серверный ли сейчас режим».
   API: window.UI = { $, qa, esc, ico, pad, T, fioOf, initials, remote, ago, mmss, lock, num, sgn, rul }. Зависит от i18n.js (I18N) и, по необходимости, net.js (Net). */
(function (g) {
'use strict';
const D = document;
const $ = id => D.getElementById(id), qa = (s, r) => Array.prototype.slice.call((r || D).querySelectorAll(s));
const T = (k, p) => g.I18N.t(k, p);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (n, c) => '<svg class="ico' + (c ? ' ' + c : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
const pad = n => String(n).padStart(2, '0');
/* число в виде строки с запятой/точкой по языку интерфейса: num(0.00125, 5) → «0,00125» (ru/kk/be/uk) или «0.00125» (en/zh) */
const num = (v, digits) => { const s = (+v).toFixed(digits == null ? 1 : digits); return g.I18N.get() === 'en' || g.I18N.get() === 'zh' ? s : s.replace('.', ','); };
/* то же число, но с настоящим знаком минус (U+2212): sgn(-58, 1) → «−58,0». Так температуры выглядят на крупных экранах */
const sgn = (v, digits) => num(v, digits).replace('-', '\u2212');
/* остаточный ресурс (минуты) крупнейшей подходящей единицей: «3 сут», «70 ч», «45 мин»; одно и то же в шапке, «1 взгляде» и «Живом стенде» */
const rul = m => (m >= 7200 ? Math.round(m / 1440) + ' ' + T('u.d') : m >= 120 ? Math.round(m / 60) + ' ' + T('u.h') : Math.max(1, Math.round(m)) + ' ' + T('u.min'));

/* ФИО: у жюри имя скрыто («Эксперт жюри»), остальные — как в учётной записи */
const fioOf = u => (u && u.role === 'jury' ? T('name.jury') : (u && u.fio) || '—');
/* инициалы аватара: в интерфейсе на латинице (EN/ZH) кириллические инициалы переводятся в латиницу по первой букве; само ФИО — данные учётной записи и не меняется */
const TR = { 'А': 'A', 'Б': 'B', 'В': 'V', 'Г': 'G', 'Д': 'D', 'Е': 'E', 'Ё': 'E', 'Ж': 'Z', 'З': 'Z', 'И': 'I', 'Й': 'Y', 'К': 'K', 'Л': 'L', 'М': 'M', 'Н': 'N', 'О': 'O', 'П': 'P', 'Р': 'R', 'С': 'S', 'Т': 'T', 'У': 'U', 'Ф': 'F', 'Х': 'K', 'Ц': 'T', 'Ч': 'C', 'Ш': 'S', 'Щ': 'S', 'Ы': 'Y', 'Э': 'E', 'Ю': 'Y', 'Я': 'Y' };
const latinUi = () => { const l = g.I18N.get(); return l === 'en' || l === 'zh'; };
const initials = u => fioOf(u).split(/[\s.]+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase().replace(/[А-ЯЁ]/g, c => (latinUi() ? TR[c] : c) || c) || '—';

/* работает ли приложение с сервером синхронизации (устройства, сессии и общие настройки — только тогда) */
const remote = () => !!(g.Net && g.Net.mode() === 'remote');

/* «5 мин назад» / «только что» для списка устройств; ts — миллисекунды, now — текущее время (для тестов можно подставить) */
function ago(ts, now) {
  const s = Math.max(0, Math.round(((now == null ? Date.now() : now) - ts) / 1000));
  if (s < 45) return T('ago.now');
  if (s < 3600) return T('ago.m', { n: Math.max(1, Math.round(s / 60)) });
  if (s < 86400) return T('ago.h', { n: Math.round(s / 3600) });
  return T('ago.d', { n: Math.round(s / 86400) });
}
/* «01:30» из миллисекунд (таймеры QR и сессий) */
const mmss = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return pad(Math.floor(t / 60)) + ':' + pad(t % 60); };

/* блокировка кнопки на время запроса к серверу: повторное нажатие ничего не делает, пока предыдущий запрос не закончился. fn — async; результат возвращается как есть */
async function lock(btn, fn) {
  if (!btn || btn.dataset.busy === '1') return null;
  btn.dataset.busy = '1'; btn.disabled = true;
  try { return await fn(); } finally { delete btn.dataset.busy; btn.disabled = false; }
}

g.UI = Object.freeze({ $, qa, esc, ico, pad, T, fioOf, initials, remote, ago, mmss, lock, num, sgn, rul });
})(window);
