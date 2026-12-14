/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/config.js  (глобальный конфиг, БЕЗ UI)
   Подключается САМЫМ ПЕРВЫМ. Единственный «главный выключатель» комплекса:

       window.ABAI_CONFIG = { DEMO_MODE: true }

   DEMO_MODE === true   — показ для жюри: меню [?] с готовыми паролями, кнопки испытаний (Нагрев / Пурга / Блэкаут),
                          симулятор pinn-simulator.js генерирует данные, на экране входа доступен QR жюри.
   DEMO_MODE === false  — боевой режим: [?] и кнопки испытаний удалены из DOM, демо-пароли не загружаются,
                          датчики OFFLINE («—») до подключения железа (Web Serial / WebSocket-шлюз FastAPI).

   Fail-safe: боевым считается ЛЮБОЕ значение, кроме строгого true. Конфиг замораживается: из консоли (F12) после загрузки
   его уже не переключить. Это только UX-слой: настоящая граница доверия — сервер (Phase 2, FastAPI): он сам решает,
   отдавать ли демо-учётки и данные. Сервер может подставить значения ДО загрузки скриптов:
       <script>window.ABAI_CONFIG = { DEMO_MODE: false, API_BASE: '/api/v1' };</script>
   Для тестов тот же приём: page.addInitScript(() => { window.ABAI_CONFIG = { DEMO_MODE: false }; }). */
(function (g) {
'use strict';
const DEFAULTS = {
  VERSION: '2.5.0-prod',                    // ЕДИНСТВЕННОЕ место, где записана версия: Store.VERSION, подвал, журнал, экспорт читают отсюда (tools/release.py сверяет с version.json и сервером)
  DEMO_MODE: true,                          // ← ПЕРЕКЛЮЧАТЕЛЬ ДЕМО / БОЙ
  API_BASE: '',                             // сервер синхронизации (server/abai_server.py): '' = тот же адрес, откуда загружена страница (если там нет сервера — локальный режим),
                                            // 'none' = без сервера (локальный мок-режим), 'https://host:8443' = явный адрес
  OFFLINE_FALLBACK: null,                   // сервер не найден: true = работать локально (демо), false = вход закрыт, пока сервер не появится; null = как DEMO_MODE
  NET_PROBE_MS: 2500,                       // сколько ждать ответ сервера при запуске
  SERVER_ALLOW: [],                         // разрешённые адреса сервера (origin) для ссылок-QR вида #abai-srv=…: если список задан — решает единолично (чужой адрес отклоняется без вопросов, '*' = любой); пусто = молча принимаются только адрес страницы, явный API_BASE и localhost, любой другой — лишь после подтверждения человеком
  UPDATE_CHECK_S: 600,                      // как часто проверять, что на сайте вышла новая версия (version.json); 0 = не проверять
  PUBLIC_URL: '',                           // адрес, который попадает в QR (например 'http://192.168.4.1:8000/'); '' = адрес этой страницы
  GATEWAY_WS: 'ws://127.0.0.1:8765/ws',     // WebSocket Python-демона (шлюз железа)
  SERIAL_BAUD: 115200,                      // скорость UART ESP32
  SESSION_TTL_S: 8 * 3600,                  // срок жизни сессии (локальный режим; на сервере — server/config.json)
  QR_TTL_S: 90                              // срок жизни QR-токена «Подключить телефон» (локальный режим)
};
const given = g.ABAI_CONFIG && typeof g.ABAI_CONFIG === 'object' ? g.ABAI_CONFIG : {};
const cfg = {};
Object.keys(DEFAULTS).forEach(k => { cfg[k] = Object.prototype.hasOwnProperty.call(given, k) ? given[k] : DEFAULTS[k]; });
cfg.DEMO_MODE = cfg.DEMO_MODE === true;
['SERIAL_BAUD', 'SESSION_TTL_S', 'QR_TTL_S', 'NET_PROBE_MS'].forEach(k => { cfg[k] = +cfg[k] > 0 ? +cfg[k] : DEFAULTS[k]; });
cfg.UPDATE_CHECK_S = +cfg.UPDATE_CHECK_S >= 0 ? +cfg.UPDATE_CHECK_S : DEFAULTS.UPDATE_CHECK_S;
['API_BASE', 'GATEWAY_WS', 'PUBLIC_URL'].forEach(k => { cfg[k] = typeof cfg[k] === 'string' ? cfg[k] : DEFAULTS[k]; });
cfg.VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(String(cfg.VERSION)) ? String(cfg.VERSION) : DEFAULTS.VERSION;
cfg.OFFLINE_FALLBACK = cfg.OFFLINE_FALLBACK === true || cfg.OFFLINE_FALLBACK === false ? cfg.OFFLINE_FALLBACK : null;
cfg.SERVER_ALLOW = Object.freeze(Array.isArray(cfg.SERVER_ALLOW) ? cfg.SERVER_ALLOW.filter(x => typeof x === 'string').slice(0, 20) : []);
try { Object.defineProperty(g, 'ABAI_CONFIG', { value: Object.freeze(cfg), writable: false, configurable: false, enumerable: true }); }
catch (e) { g.ABAI_CONFIG = Object.freeze(cfg); }
})(window);
