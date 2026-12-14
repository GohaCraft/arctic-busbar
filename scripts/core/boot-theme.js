/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/boot-theme.js  (до первой отрисовки: тема, фон, «Полярная ночь», признак «сессия во вкладке есть»; БЕЗ UI)
   Подключается в <head> обычным блокирующим скриптом, чтобы экран входа не мигал: тема и фон берутся из настроек ТОЙ учётной записи, чья сессия открыта во вкладке, иначе — из гостевых.
   Откуда читаются настройки: серверный режим — кэш ЭТОЙ вкладки (sessionStorage; localStorage в нём не используется), локальный режим — localStorage. Подпись токена здесь не проверяется:
   читается только id аккаунта (выбор профиля темы); настоящую проверку делает Store.session.restore, а в серверном режиме — сам сервер.
   «Полярная ночь» — не настройка аккаунта, а расписание подстанции по датам (Store.polar): правило то же, что в Store (polarActive), его совпадение проверяет tests/unit-core.js.
   Расписание берётся из кэша вкладки, а пока его нет — штатное (с 30.11 по 13.01 ежегодно); точное придёт с сервера (/health) и при необходимости переключит фон. */
(function () {
'use strict';
const d = document.documentElement;
/* Защита от «кликджекинга»: поверх прозрачной страницы в чужом <iframe> злоумышленник рисует свои кнопки, а человек «жмёт» наши.
   GitHub Pages не умеет отдавать X-Frame-Options, поэтому внутри чужого фрейма страница скрывается целиком и дальше не загружается
   (наш сервер, кроме того, сам запрещает вложение: X-Frame-Options: DENY и CSP frame-ancestors 'none'). */
let framed = false; try { framed = window.top !== window.self; } catch (e) { framed = true; }
if (framed) {
  d.setAttribute('data-framed', '1');
  const st = document.createElement('style'); st.textContent = 'html[data-framed]{display:none!important}'; (document.head || d).appendChild(st);
  try { window.stop(); } catch (e) { /* уже остановлено */ }
  return;
}
const area = k => { try { return window[k]; } catch (e) { return null; } };
const SS = area('sessionStorage'), LS = area('localStorage');
const read = (s, k) => { try { return s ? s.getItem(k) : null; } catch (e) { return null; } };
const json = raw => { try { return JSON.parse(raw || 'null'); } catch (e) { return null; } };
let uid = 'guest';
try {
  const t = read(SS, 'abai.s.tok'); if (t) d.classList.add('restoring');
  let sub = read(SS, 'abai.s.sub');
  if (sub === null && t && !/^abt1\./.test(t)) sub = String(JSON.parse(window.atob(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub);
  if (/^[0-9A-Za-z_-]{1,24}$/.test(sub || '') && sub !== 'guest') uid = sub;
} catch (e) { /* токен не разобран — профиль гостя */ }
const key = 'abai.settings.' + uid;
const s = json(read(SS, key)) || json(read(LS, key)) || json(read(SS, 'abai.settings.guest')) || json(read(LS, 'abai.settings.guest')) || {};
if (/^(dark|amber|light)$/.test(s.theme)) d.setAttribute('data-theme', s.theme);
if (/^(waves|aurora|contour|mesh|plain)$/.test(s.bg)) d.setAttribute('data-bg', s.bg);

const c = Object.assign({ enabled: true, yearly: true, from: '11-30', to: '01-13' }, json(read(SS, 'abai.polar')) || json(read(LS, 'abai.polar')) || {});
const x = new Date(Date.now() + 7 * 36e5), p = n => String(n).padStart(2, '0'), md = p(x.getUTCMonth() + 1) + '-' + p(x.getUTCDate());      // «сегодня» — по поясу станции (UTC+7)
let on = false;
if (c.enabled !== false) on = c.yearly === false ? x.getUTCFullYear() + '-' + md >= c.from && x.getUTCFullYear() + '-' + md <= c.to : (c.from <= c.to ? md >= c.from && md <= c.to : md >= c.from || md <= c.to);
d.setAttribute('data-polar', on ? '1' : '0');
})();
