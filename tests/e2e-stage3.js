/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage3.js
   Сквозной набор ЭТАПОВ 3, 4 и 5 в настоящем Chromium (Playwright):
   — этап 3 («Глубокий редизайн и security-аудит»):
     1  Zero Trust: подложенные abai.perms_override / abai.pass_override в localStorage не действуют; сессия и конфигурация неизменяемы;
        подделанный токен в sessionStorage отвергается; F5 сохраняет сессию, новая вкладка — нет; «Выйти» стирает ключи сессии
     2  Блокировка перебора пароля (5 ошибок → пауза, переживает F5), нейтральное сообщение; в хранилищах и исходниках нет паролей
     3  DEMO_MODE=true: меню [?] с готовыми паролями, три сценария стенда, данные симулятора
     4  DEMO_MODE=false: нет [?] и тестовых кнопок, датчики OFFLINE «—», окно «Подключение оборудования», живые данные по WebSocket, потеря связи
     5  Фон экрана входа: свет по времени суток, «Полярная ночь 24/7» (переживает F5), стирание мышью, капли собираются и стекают
     6  Фон входа на телефоне: касание, клавиатура (изменение только высоты не пересоздаёт сцену), поворот экрана
     7  Граф Obsidian: LOD, импульсы, перетаскивание и закрепление, раскладка отдельно для каждого user.id, F5, сброс
     8  Плагины: загрузка папки (manifest.json + worker.js), сохранение, права CAN_MANAGE_PLUGINS, очистка при выходе
     9  Телефон 390×844: нижний Dock не перекрывает граф и миникарту
   — этап 4 («Глобальная синхронизация объекта, заявки / RBAC, персональные темы, полировка UX»):
     11 Заявка на сброс пароля: гость → админ видит и одобряет → выход → F5 → диспетчер входит по временному паролю; статусы в окне «Забыли пароль»; бейджи
     12 RBAC: право, выданное админом, переживает выход и F5 и реально работает у диспетчера; подмена записи в консоли прав не повышает
     13 Единое состояние подстанции: блэкаут, ДГУ, АВР, уставки, плагины, подтверждение тревоги — между вкладками (BroadcastChannel / storage)
        и между пользователями (выход → вход под другим аккаунтом); смена ведущей вкладки; вход после закрытия всех вкладок
     14 Персональные настройки: Amber у eng.rza, Light у disp.smena, профиль гостя на экране входа, тема применяется до первой отрисовки
     15 Экран входа: #qrBtn-иконка, шторка QR (ПК / телефон / боевой режим), камера на HTTP, фото QR из галереи, сжатие при экранной клавиатуре
     16 Инспектор и граф: пуск / останов ДГУ в LTO-BAT-BUF, таймер авто-подгонки графа, нет мёртвого <template>, нет рисования спарклайнов в фоне
     — этап 5 («Подразделы аудита, автораспознавание датчиков, обучение PINN и краш-тесты»):
   18 Журнал аудита: 5 подразделов (все · пользователи · датчики · PINN · система), живые счётчики, фильтры и сортировка внутри подраздела, клавиатура,
      .CSV = то, что на экране, обновление счётчиков из второй вкладки, EN, телефон
   19 Автораспознавание датчиков: реестр 5 моделей, горячее подключение в DEMO (цепочка «модель → роль → формула → узел»), журнал, PINN.bindings(), граф, права, F5,
      вторая вкладка; в боевом режиме — имитации нет в DOM, датчики приходят только по ответу ESP32 (i2c_scan)
   20 Обучение PINN: эталонный 5-летний архив → калибровка → точность ≈ 100 % → журнал / откат / сброс; 6 краш-тестов и их протокол в журнале и в .CSV
   21 Обучение PINN: оператор / жюри (обучение закрыто, краш-тесты открыты), выход стирает архив, боевой режим (свой файл, ошибки, >12 МБ), вторая вкладка
   22 Вид «Обучение PINN»: без анимаций, ПК / планшет / телефон, три темы, нижний док
   23 Консоль: 0 ошибок, 0 предупреждений, 0 запросов 404 — за все блоки (всегда последний; в этапах 3–4 был блоком 17)
   Запуск (из корня проекта):
     python3 -m http.server 8765 --bind 127.0.0.1 &
     NODE_PATH=$(npm root -g) node tests/e2e-stage3.js
   ABAI_ONLY=1,2 — только указанные блоки; ABAI_URL — другой адрес страницы. Скриншоты — tests/out/. Код выхода 0 = всё зелёное. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out'), URL = process.env.ABAI_URL || 'http://127.0.0.1:8765/index.html';
const FIX = path.join(__dirname, 'fixtures', 'plugin-MY-GUARD');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.ABAI_ONLY || '').split(',').filter(Boolean), want = n => !ONLY.length || ONLY.indexOf(String(n)) >= 0;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});
const PERMS = ['CAN_SWITCH_RELAY', 'CAN_EDIT_PINN', 'CAN_ROLLBACK_LOGS', 'CAN_MANAGE_PLUGINS'];

function track(page, logs) {
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => logs.push('REQFAILED: ' + r.url()));
  page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); });
}
/* «Полярная ночь» включается расписанием по датам (этап 6), а сегодня может быть любой день: чтобы небо и фон в проверках не зависели от даты запуска,
   расписание в контексте по умолчанию выключено (ключ ставится, только если его ещё нет: блок 5 и блок 24 задают своё расписание сами) */
const POLAR_OFF = () => { try { if (localStorage.getItem('abai.polar') === null) localStorage.setItem('abai.polar', JSON.stringify({ v: 1, enabled: false, yearly: true, from: '11-30', to: '01-13' })); } catch (e) { /* хранилище недоступно */ } };
/* этап 6: аккаунт жюри при первом входе видит обучающий тур «1 взгляда» (окно поверх экрана). Старые наборы проверяют другое, поэтому «нажимают» пропуск сами; сам тур проверяет tests/e2e-stage6.js */
const SKIP_TOUR = () => { const go = () => new MutationObserver(() => { const b = document.querySelector('.tour [data-t=skip]'); if (b) b.click(); }).observe(document.documentElement, { childList: true, subtree: true }); if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go); };
async function fresh(browser, opts = {}, init) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true }, opts));
  await ctx.addInitScript(POLAR_OFF);
  await ctx.addInitScript(SKIP_TOUR);
  await ctx.addInitScript(() => { window.ABAI_CONFIG = Object.assign({}, window.ABAI_CONFIG || {}, { API_BASE: 'none' }); });   // статический тест-сервер без API: без лишней пробы /api/v1/health
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); const logs = [];
  track(page, logs);
  return { ctx, page, logs };
}
async function loginAs(page, u, p, mobile) {
  await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
  await page.fill('#loginUser', u); await page.fill('#loginPass', p); await (mobile ? page.tap('#loginBtn') : page.click('#loginBtn'));
  await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 8000 }); await sleep(1000);
}
async function submit(page, u, p) { await page.fill('#loginUser', u); await page.fill('#loginPass', p); await page.click('#loginBtn'); await sleep(450); }
const locked = page => page.evaluate(() => document.body.classList.contains('locked'));
async function waitFor(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 8000, polling: 120 }); return true; } catch (e) { return false; } }
async function openProfile(page, tab) {
  const open = await page.evaluate(() => { const w = document.getElementById('mProfile'); return !!w && !w.hidden && w.dataset.open === '1'; });
  if (!open) { const mobile = await page.evaluate(() => innerWidth <= 820); await (mobile ? page.tap('#btnProfileM') : page.click('#btnProfile')); await sleep(600); }
  if (tab) { await page.click('#mProfile .wnd-tab[data-tab="' + tab + '"]'); await sleep(380); }
}
const closeWnd = async page => { await page.keyboard.press('Escape'); await sleep(450); };
async function section(n, title, fn) {
  if (!want(n)) return; console.log('\n[' + n + '] ' + title);
  try { await fn(); } catch (e) { fail++; const em = String(e && e.message || e).split('\n').slice(0, 14).join(' ').replace(/\u001b\[[0-9;]*m/g, ''); fails.push('блок ' + n + ' аварийно завершён :: ' + em); console.log('  ✗ блок ' + n + ' аварийно завершён: ' + em); }
}
const nodePos = (page, id) => page.evaluate(id => { const n = ObsidianGraph.byId(id), c = ObsidianGraph.camera(), r = document.getElementById('graphCanvas').getBoundingClientRect(); return { x: r.left + (n.x - c.x) * c.k + r.width / 2, y: r.top + (n.y - c.y) * c.k + r.height / 2, wx: n.x, wy: n.y }; }, id);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* ---- помощники этапа 4: вход / выход без перезагрузки страницы, вторая вкладка того же браузера, снимок состояния подстанции ---- */
const unlock = page => waitFor(page, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 9000);
async function signIn(page, u, p) { await page.fill('#loginUser', u); await page.fill('#loginPass', p); await page.click('#loginBtn'); const r = await unlock(page); await sleep(900); return r; }   // с экрана входа, без F5
async function signOut(page) { await page.evaluate(() => AuthApp.logout()); const r = await waitFor(page, () => document.body.classList.contains('locked'), null, 6000); await sleep(800); return r; }
async function newTab(ctx, logs, u, p) { const pg = await ctx.newPage(); track(pg, logs); await pg.goto(URL); await pg.waitForSelector('#loginUser'); await sleep(900); if (u) await signIn(pg, u, p); return pg; }
const themeOf = page => page.evaluate(() => document.documentElement.dataset.theme);
const profileOf = (page, id) => page.evaluate(id => { try { return JSON.parse(localStorage.getItem('abai.settings.' + id) || 'null'); } catch (e) { return null; } }, id);
const rowsOf = (page, sel) => page.evaluate(sel => [...document.querySelectorAll(sel)].map(r => ({ st: r.dataset.st, t: r.textContent })), sel);
/* всё, что видит пользователь о подстанции: модель PINN + DOM (баннер тревоги, шапка, карточка LTO) */
const plantOf = page => page.evaluate(() => {
  const S = PINN.state(), card = id => { const c = document.querySelector('.sc[data-sid="' + id + '"]'); return c ? [...c.querySelectorAll('.sc-val .v')].map(v => v.textContent.trim()) : null; }, al = document.getElementById('alarm');
  return { scen: S.scenario, alarm: S.alarm.active, kind: S.alarm.kind, acked: S.alarm.acked, U: +S.U.toFixed(2), mU: +S.mU.toFixed(2), dgu: S.dgu, src: S.src, soc: +S.soc.toFixed(1), ats: S.ats, in1: S.in1, scenT: +S.scenT.toFixed(1), leader: PINN.isLeader(), running: PINN.isRunning(),
    banner: !!al && !al.hidden, title: (document.getElementById('alarmTitle') || {}).textContent, tU: document.getElementById('tU').textContent.trim(), tSrc: document.getElementById('tSrc').textContent.trim(), lto: card('LTO-BAT-BUF'), ina: card('INA219-CUR-01') };
});
const num = s => parseFloat(String(s).replace(',', '.'));
const demoRun = async (page, k) => { await page.click('#btnDemo'); await sleep(400); await page.click('#demoMenu [data-k="' + k + '"]'); await sleep(500); };

/* ---- помощники этапа 5: независимый подсчёт подразделов журнала, разбор .CSV, значения вида «Обучение PINN», боевой режим ---- */
const SECS = ['all', 'users', 'sensors', 'pinn', 'system'];
const SEC_CATS = { users: ['AUTH', 'PWD_RESET', 'RBAC', 'SECURITY'], sensors: ['SENSOR', 'THRESHOLD'], pinn: ['PINN_TRAIN', 'CRASH_TEST', 'PINN'], system: ['RELAY', 'PLUGIN', 'CONFIG', 'ROLLBACK'] };
const SEC_OF_CAT = {}; Object.keys(SEC_CATS).forEach(s => SEC_CATS[s].forEach(c => { SEC_OF_CAT[c] = s; }));
const secOf = e => (/^ev\.hw\./.test(String(e.k || '')) ? 'sensors' : SEC_OF_CAT[e.cat] || 'system');                 // собственная таблица «категория → подраздел»: тест не доверяет Store.audit.section()
const tally = rows => { const t = { all: 0, users: 0, sensors: 0, pinn: 0, system: 0 }; rows.forEach(e => { t.all++; t[secOf(e)]++; }); return t; };
const sameCnt = (a, b) => SECS.every(k => a[k] === b[k]);
function csvParse(text) {
  const rows = []; let row = [], f = '', q = false; text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ';') { row.push(f); f = ''; } else if (c === '\r') { /* CRLF */ } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const rawLog = page => page.evaluate(() => Store.audit.list().map(e => ({ id: e.id, cat: e.cat, k: e.k, ts: e.ts, userId: e.userId, user: e.user })));
const secCounts = page => page.evaluate(() => { const n = {}; document.querySelectorAll('#auditSections .au-tab').forEach(b => { n[b.dataset.sec] = +b.querySelector('.au-n').textContent; }); return n; });
const auditIds = page => page.evaluate(() => [...document.querySelectorAll('#auditBody tr[data-id]')].map(tr => tr.dataset.id));
const view5 = async page => { await page.keyboard.press('5'); await sleep(450); };
const toasts = page => page.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent.replace(/\s+/g, ' ').trim()));
const txt = (page, ids) => page.evaluate(ids => ids.map(i => document.getElementById(i).textContent), ids);
const tilesOf = async page => (await txt(page, ['pnVRth', 'pnVH1', 'pnVTol'])).join('/');
const crashRows = page => page.evaluate(() => [...document.querySelectorAll('#ptBody tr')].map(t => ({ id: t.dataset.id, st: t.querySelector('.pt-res').dataset.s, det: t.querySelector('.pt-det').textContent, desc: t.querySelector('.pt-name > span').textContent })));
const archLoaded = (page, ms) => waitFor(page, () => document.getElementById('pnArch').dataset.s === 'loaded', null, ms || 15000);
const trainDone = (page, ms) => waitFor(page, () => !document.getElementById('pnRes').hidden, null, ms || 30000);
const crashDone = (page, ms) => waitFor(page, () => [...document.querySelectorAll('#ptBody .pt-res')].every(p => p.dataset.s === 'pass' || p.dataset.s === 'fail') && !document.getElementById('ptAll').disabled, null, ms || 40000);
const FACTORY = '6.99/3.8/6';
const prodInit = () => { window.ABAI_CONFIG = { DEMO_MODE: false, API_BASE: 'none' }; };
async function closeHw(page) { const o = await page.evaluate(() => { const w = document.getElementById('mHardware'); return !!w && !w.hidden; }); if (o) { await page.keyboard.press('Escape'); await sleep(500); } return o; }   // в боевом режиме окно оборудования открывается само

(async () => {
  const browser = await chromium.launch();
  let ctx, page, logs; const allLogs = [];
  const done = async () => { if (ctx) { allLogs.push(...logs); await ctx.close(); ctx = null; } };

  /* ============ 1. Zero Trust ============ */
  await section(1, 'Zero Trust: подделки localStorage / sessionStorage не дают прав; сессия и конфигурация неизменяемы; F5 и выход', async () => {
    ({ ctx, page, logs } = await fresh(browser, {}, () => {
      try {
        const all = { CAN_SWITCH_RELAY: true, CAN_EDIT_PINN: true, CAN_ROLLBACK_LOGS: true, CAN_MANAGE_PLUGINS: true };
        localStorage.setItem('abai.perms_override', JSON.stringify({ '1073820': all, '1073821': all }));
        localStorage.setItem('abai.perms', JSON.stringify({ '1073820': all }));
        localStorage.setItem('abai.pass_override', JSON.stringify({ 'disp.smena': 'hacked', 'eng.rza': 'hacked' }));
      } catch (e) { /* хранилище недоступно */ }
    }));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
    await submit(page, 'disp.smena', 'hacked'); await sleep(500);
    const bad = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), msg: document.getElementById('authMsg').textContent, tok: sessionStorage.getItem('abai.s.tok') }));
    ok(bad.locked && !bad.tok && /Неверный логин или пароль/.test(bad.msg), 'пароль «hacked» из подложенного abai.pass_override не принимается: вход закрыт, сообщение нейтральное', JSON.stringify(bad));
    await page.fill('#loginPass', 'operator123'); await page.click('#loginBtn');
    await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 8000 }); await sleep(1000);
    const pm = await page.evaluate(P => ({ perms: P.map(p => Store.session.has(p)), admin: Store.session.isAdmin(), user: Store.session.user.login, role: Store.session.user.role }), PERMS);
    ok(pm.user === 'disp.smena' && pm.role === 'operator' && pm.perms.every(v => v === false) && !pm.admin, 'диспетчер вошёл по настоящему паролю; все 4 права = false, несмотря на подложенный abai.perms_override', JSON.stringify(pm));
    const fr = await page.evaluate(() => {
      'use strict';
      const r = {}, t = (n, f) => { try { f(); r[n] = 'mutated'; } catch (e) { r[n] = 'blocked'; } };
      t('session.has', () => { Store.session.has = () => true; }); t('session.user', () => { Store.session.user = { id: '1' }; }); t('user.perms', () => { Store.session.user.perms.CAN_EDIT_PINN = true; });
      t('user.role', () => { Store.session.user.role = 'admin'; }); t('Store.session', () => { Store.session = {}; }); t('UsersDB.setPerm', () => { UsersDB.setPerm = () => ({ ok: true }); });
      t('UsersDB.qr', () => { UsersDB.qr.issue = () => ({ ok: true }); }); t('ABAI_CONFIG.DEMO_MODE', () => { ABAI_CONFIG.DEMO_MODE = false; }); t('window.ABAI_CONFIG', () => { window.ABAI_CONFIG = { DEMO_MODE: false, API_BASE: 'none' }; });
      t('CryptoLite', () => { CryptoLite.verifyPassword = () => true; });
      r.after = { has: Store.session.has('CAN_EDIT_PINN'), role: Store.session.user.role, demo: ABAI_CONFIG.DEMO_MODE, admin: Store.session.isAdmin(), mode: document.body.dataset.mode };
      return r;
    });
    const tries = Object.keys(fr).filter(k => k !== 'after');
    ok(tries.every(k => fr[k] === 'blocked'), 'из консоли нельзя подменить Store.session, user, perms, UsersDB, CryptoLite и ABAI_CONFIG (замороженные объекты)', JSON.stringify(fr));
    ok(fr.after.has === false && fr.after.role === 'operator' && fr.after.demo === true && fr.after.admin === false && fr.after.mode === 'demo', 'после попыток подмены права, роль и режим прежние');
    const rb = await page.evaluate(() => { const b = Store.session.bearer(), U = UsersDB; return { grant: U.setPerm('1073820', 'CAN_EDIT_PINN', true, b).reason, anon: U.setPerm('1073820', 'CAN_EDIT_PINN', true, '').reason, qrAnon: U.qr.issue('').reason, oracle: U.pin.code('1073819', b), own: U.pin.code('1073820', b), hasB: b.split('.').length === 3 }; });
    ok(rb.hasB && rb.grant === 'FORBIDDEN' && rb.anon === 'UNAUTHENTICATED' && rb.qrAnon === 'UNAUTHENTICATED', 'сервер проверяет подписанный токен: диспетчер не выдаёт права (FORBIDDEN), без токена — UNAUTHENTICATED', JSON.stringify(rb));
    ok(rb.oracle === '' && /^\d{6}$/.test(rb.own), 'PIN чужого аккаунта получить нельзя (раньше публичный «оракул»); свой PIN выдаётся владельцу', JSON.stringify({ oracle: rb.oracle, own: rb.own }));
    await openProfile(page, 'rbac');
    const ui = await page.evaluate(() => { const sw = [...document.querySelectorAll('#rbMatrix [data-rbac]')]; return { n: sw.length, off: sw.filter(i => i.disabled).length, on: sw.filter(i => i.checked && !i.disabled).length }; });
    ok(ui.n >= 8 && ui.n === ui.off, 'вкладка RBAC: у диспетчера все переключатели прав заблокированы', JSON.stringify(ui));
    await page.click('#mProfile .wnd-tab[data-tab="id"]'); await sleep(300);
    ok(await page.evaluate(() => document.querySelectorAll('#pfPerms li').length === 4 && document.querySelectorAll('#pfPerms li[data-on="1"]').length === 0), '«Мои права доступа»: 4 права, ни одно не выдано');
    await closeWnd(page);
    /* подделка токена: права и роль дописаны, подпись прежняя */
    const forged = await page.evaluate(P => {
      const t = sessionStorage.getItem('abai.s.tok'), [h, p, s] = t.split('.');
      const dec = x => JSON.parse(decodeURIComponent(escape(atob(x.replace(/-/g, '+').replace(/_/g, '/'))))), enc = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const pl = dec(p); pl.pm = P; pl.role = 'admin'; const nt = h + '.' + enc(pl) + '.' + s; sessionStorage.setItem('abai.s.tok', nt); return nt !== t;
    }, PERMS);
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1600);
    const af = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), tok: sessionStorage.getItem('abai.s.tok'), user: Store.session.user, msg: document.getElementById('authMsg').textContent }));
    ok(forged && af.locked && af.tok === null && !af.user, 'токен с дописанными правами и ролью admin (подпись прежняя) → после F5 вход закрыт, ключ сессии удалён', JSON.stringify(af));
    ok(/Сессия сброшена/.test(af.msg), 'пользователь видит причину: «Сессия сброшена: данные входа были изменены вне системы»', af.msg);
    /* F5 сохраняет сессию, новая вкладка — нет */
    await loginAs(page, 'disp.smena', 'operator123');
    const t0 = await page.evaluate(() => sessionStorage.getItem('abai.s.tok'));
    await page.reload(); const back = await waitFor(page, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 9000); await sleep(600);
    const f5 = await page.evaluate(() => ({ user: Store.session.user && Store.session.user.login, tok: sessionStorage.getItem('abai.s.tok'), pinn: PINN.isRunning() }));
    ok(back && f5.user === 'disp.smena' && f5.tok === t0 && f5.pinn, 'F5 не разлогинивает: тот же токен, пользователь на месте, ядро PINN снова запущено', JSON.stringify(f5));
    const p2 = await ctx.newPage(); await p2.goto(URL); await p2.waitForSelector('#loginUser'); await sleep(900);
    ok(await p2.evaluate(() => document.body.classList.contains('locked') && sessionStorage.getItem('abai.s.tok') === null), 'новая вкладка той же сессии браузера начинается с экрана входа (sessionStorage не общий)'); await p2.close();
    /* выход стирает всё */
    await openProfile(page, 'id'); await page.click('#btnLogout'); await sleep(1100);
    const lo = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), keys: Object.keys(sessionStorage).filter(k => /^abai\.s\./.test(k)), timers: Store.session.timers(), run: PINN.isRunning(), uid: ObsidianGraph.stats().uid, user: Store.session.user, bearer: Store.session.bearer() }));
    ok(lo.locked && lo.keys.length === 0 && lo.timers === 0 && !lo.run && lo.uid === null && !lo.user && !lo.bearer, '«Выйти»: экран входа, ключи abai.s.* стёрты, таймеры сессии = 0, PINN остановлен, граф очищен, Bearer пуст', JSON.stringify(lo));
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1200);
    ok(await locked(page), 'после выхода F5 снова показывает экран входа (сессию восстановить нечем)');
    await shot(page, 's3-1-zero-trust.png'); await done();
  });

  /* ============ 2. Блокировка перебора, хранилища и исходники без паролей ============ */
  await section(2, 'Блокировка перебора пароля; в хранилищах браузера и в исходниках нет паролей', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
    for (let i = 0; i < 5; i++) await submit(page, 'eng.rza', 'wrong' + i);
    const l5 = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), msg: document.getElementById('authMsg').textContent, fail: sessionStorage.getItem('abai.s.fail') }));
    await submit(page, 'eng.rza', 'admin123'); await sleep(500);
    const l6 = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), msg: document.getElementById('authMsg').textContent, tok: sessionStorage.getItem('abai.s.tok') }));
    ok(l6.locked && !l6.tok && /Слишком много попыток\. Повторите через \d+ с/.test(l6.msg), 'после 5 неверных паролей даже верный пароль не пускает: «Слишком много попыток. Повторите через N с.»', JSON.stringify({ l5: l5.msg, l6: l6.msg }));
    ok(!!l5.fail && !/wrong|count|"n"/i.test(l5.fail), 'счётчик попыток лежит в sessionStorage в запечатанном (HMAC) виде, а не открытым JSON', String(l5.fail).slice(0, 60));
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1100);
    await submit(page, 'eng.rza', 'admin123'); await sleep(500);
    const l7 = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), msg: document.getElementById('authMsg').textContent }));
    ok(l7.locked && /Слишком много попыток/.test(l7.msg), 'блокировка переживает F5: перезагрузкой страницы её не обойти', l7.msg);
    const e1 = await page.evaluate(() => { const m = document.getElementById('authMsg').textContent; return m; });
    await submit(page, 'nobody', 'x'); const mU = await page.evaluate(() => document.getElementById('authMsg').textContent);
    ok(/Слишком много попыток/.test(e1) && /Слишком много попыток/.test(mU), 'под блокировкой сообщение не зависит от логина (по ответу нельзя выяснить, есть ли такой аккаунт)');
    await done();
    /* отдельный чистый контекст: нейтральное сообщение для разных причин отказа */
    ({ ctx, page, logs } = await fresh(browser));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
    await submit(page, 'nobody', 'x1'); const mNo = await page.evaluate(() => document.getElementById('authMsg').textContent);
    await submit(page, 'eng.rza', 'bad-pass'); const mBad = await page.evaluate(() => document.getElementById('authMsg').textContent);
    ok(mNo === mBad && /Неверный логин или пароль/.test(mNo), 'неизвестный логин и неверный пароль дают одно и то же сообщение', mNo + ' | ' + mBad);
    await loginAs(page, 'eng.rza', 'admin123');
    const st = await page.evaluate(() => { const dump = {}; [localStorage, sessionStorage].forEach((s, i) => { for (let k = 0; k < s.length; k++) { const key = s.key(k); dump[(i ? 's:' : 'l:') + key] = s.getItem(key); } }); const txt = JSON.stringify(dump); return { keys: Object.keys(dump), plain: /admin123|operator123|jury123/.test(txt), pbk: /\$pbkdf2/i.test(txt), perm: Object.keys(dump).filter(k => /perms?_override|pass_override|password/i.test(k)) }; });
    ok(!st.plain && !st.pbk && st.perm.length === 0, 'в localStorage / sessionStorage нет открытых паролей, PBKDF2-хешей и устаревших ключей perms_override / pass_override', JSON.stringify(st));
    const snap = await page.evaluate(() => JSON.stringify(UsersDB.snapshot()));
    ok(!/pbkdf2|pass|hash|perm|token/i.test(snap), 'снимок учётных записей для бэкапа содержит только заявки и «последние», без паролей, хешей и прав', snap.slice(0, 80));
    const clean = ['scripts/core/users-db.js', 'scripts/core/store.js', 'scripts/auth/auth.js', 'scripts/auth/qr-jury.js', 'index.html'].filter(f => /admin123|operator123|jury123/.test(read(f)));
    ok(clean.length === 0, 'в users-db.js, store.js, auth.js, qr-jury.js и index.html нет открытых паролей', clean.join(','));
    const dd = read('scripts/core/demo-data.js');
    ok(/DEMO_MODE !== true\) return;/.test(dd) && /admin123/.test(dd), 'открытые демо-пароли лежат только в demo-data.js, и он ничего не определяет, если DEMO_MODE не строго true');
    ok(!/localStorage\.[gs]etItem\(['"]abai\.(perms|pass)/.test(read('scripts/core/users-db.js') + read('scripts/core/store.js')), 'в коде нет чтения и записи прав или паролей через localStorage');
    await done();
  });

  /* ============ 3. DEMO_MODE=true ============ */
  await section(3, 'DEMO_MODE=true: меню [?] с готовыми паролями, три сценария стенда, данные симулятора', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(1100);
    const a = await page.evaluate(() => ({ mode: document.body.dataset.mode, help: !!document.getElementById('helpBtn'), demo: typeof window.ABAI_DEMO, cfg: ABAI_CONFIG.DEMO_MODE, jt: typeof UsersDB.jury.token() }));
    ok(a.mode === 'demo' && a.help && a.demo === 'object' && a.cfg === true, 'на экране входа есть кнопка [?], режим demo', JSON.stringify(a));
    await page.click('#helpBtn'); await sleep(500);
    const pop = await page.evaluate(() => ({ hidden: document.getElementById('acctPop').hidden, items: [...document.querySelectorAll('#acctPop .acct')].map(x => x.dataset.u + '/' + x.dataset.p) }));
    ok(!pop.hidden && pop.items.join() === 'eng.rza/admin123,disp.smena/operator123,jury.qr/jury123', 'меню [?]: три тестовых аккаунта с готовыми паролями', pop.items.join());
    await shot(page, 's3-3-help.png');
    await page.click('#acctPop .acct'); await sleep(300);
    ok(await page.evaluate(() => document.getElementById('loginUser').value === 'eng.rza' && document.getElementById('loginPass').value === 'admin123'), 'клик по строке меню подставляет логин и пароль');
    await page.click('#loginBtn'); await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 8000 }); await sleep(1300);
    const app = await page.evaluate(() => ({ btn: !!document.getElementById('btnDemo'), reset: !!document.getElementById('rowReset'), src: PINN.source(), live: PINN.isLive(), core: (document.getElementById('coreLbl') || {}).textContent, hist: PINN.series('temp').t.length }));
    ok(app.btn && app.reset && app.src === 'sim' && app.live && /симуляция/.test(app.core) && app.hist > 100, 'в приложении есть «Испытания стенда», источник данных — симулятор, статус «PINN Core · симуляция»', JSON.stringify(app));
    await page.click('#btnDemo'); await sleep(500);
    ok(await page.evaluate(() => [...document.querySelectorAll('#demoMenu .dm-item')].map(x => x.dataset.k).join() === 'heat,spoof,blackout,freeze,reset'), 'в меню четыре испытания (Нагрев, Пурга, Блэкаут, Шоковая заморозка) и сброс');
    for (const k of ['heat', 'spoof', 'blackout']) {
      await page.click('#demoMenu [data-k="' + k + '"]'); await sleep(700);
      const sc = await page.evaluate(() => PINN.state().scenario);
      ok(sc === k, 'сценарий «' + k + '» запускается', String(sc));
      if (!(await page.evaluate(() => !document.getElementById('demoMenu').hidden))) { await page.click('#btnDemo'); await sleep(400); }
    }
    await page.click('#demoMenu [data-k="reset"]'); await sleep(700);
    ok(await page.evaluate(() => { const s = PINN.state(); return !s.scenario || s.scenario === 'none' || s.scenario === 'reset' || s.scenario === 'norm'; }), 'сброс возвращает штатный режим', String(await page.evaluate(() => PINN.state().scenario)));
    await shot(page, 's3-3-demo-app.png'); await done();
  });

  /* ============ 4. DEMO_MODE=false ============ */
  await section(4, 'DEMO_MODE=false: нет [?] и тестовых кнопок, датчики OFFLINE «—», окно оборудования, живые данные по WebSocket, потеря связи', async () => {
    ({ ctx, page, logs } = await fresh(browser, {}, () => { window.ABAI_CONFIG = { DEMO_MODE: false, API_BASE: 'none' }; }));
    const sockets = [], cmds = [];
    await page.routeWebSocket(/127\.0\.0\.1:8765\/ws/, ws => { sockets.push(ws); ws.onMessage(m => { cmds.push(String(m)); if (String(m).includes('i2c_scan')) ws.send(JSON.stringify({ i2c: [90, 64, 104] })); }); });
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(1100);
    const a = await page.evaluate(() => ({ mode: document.body.dataset.mode, help: !!document.getElementById('helpBtn'), pop: !!document.getElementById('acctPop'), accts: document.querySelectorAll('.acct').length, demo: typeof window.ABAI_DEMO, cfg: ABAI_CONFIG.DEMO_MODE, frozen: Object.isFrozen(ABAI_CONFIG), jt: UsersDB.jury.token(), pass: document.querySelectorAll('.acct[data-p]').length }));
    ok(a.mode === 'prod' && !a.help && !a.pop && a.accts === 0 && a.pass === 0, 'экран входа: нет кнопки [?], меню аккаунтов и подсказок с паролями (в DOM их нет)', JSON.stringify(a));
    ok(a.demo === 'undefined' && a.cfg === false && a.frozen && a.jt === '', 'ABAI_DEMO не определён, ABAI_CONFIG заморожен, токены жюри не выпускаются', JSON.stringify(a));
    await shot(page, 's3-4-prod-auth.png');
    await page.fill('#loginUser', 'eng.rza'); await page.fill('#loginPass', 'admin123'); await page.click('#loginBtn');
    await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 8000 }); await sleep(1400);
    const app = await page.evaluate(() => ({ b1: !!document.getElementById('btnDemo'), b2: !!document.getElementById('btnDemoM'), menu: !!document.getElementById('demoMenu'), reset: !!document.getElementById('rowReset'), src: PINN.source(), live: PINN.isLive(), cards: document.querySelectorAll('#sensorGrid .sc').length, off: document.querySelectorAll('#sensorGrid .sc[data-off="1"]').length, vals: [...document.querySelectorAll('#sensorGrid .sc-val')].map(v => v.textContent.trim()), tU: document.getElementById('tU').textContent.trim(), tT: document.getElementById('tT').textContent.trim(), core: document.getElementById('coreLbl').textContent, hist: PINN.series('temp').t.length }));
    ok(!app.b1 && !app.b2 && !app.menu && !app.reset, 'в приложении нет кнопки «Испытания стенда», меню сценариев и строки сброса демо-данных', JSON.stringify(app));
    ok(app.src === 'none' && !app.live && app.hist === 0, 'источник данных — «нет»: симулятор не запускается, истории нет', JSON.stringify({ src: app.src, hist: app.hist }));
    ok(app.cards >= 4 && app.off === app.cards && app.vals.every(v => /^—/.test(v)) && app.tU === '—' && app.tT === '—', 'матрица датчиков: все карточки OFFLINE, значения «—», в шапке тоже «—»', JSON.stringify(app));
    ok(/нет данных/.test(app.core), 'статус ядра: «PINN Core · нет данных»', app.core);
    await shot(page, 's3-4-prod-app.png');
    const guard = await page.evaluate(() => ({ heat: PINN.scenario('heat'), act: PINN.act('transfer').reason, test: typeof HardwareLink._test, snap: PINN.state().scenario }));
    ok(guard.heat === false && guard.act === 'OFFLINE' && guard.test === 'undefined', 'из консоли нельзя ни запустить сценарий, ни переключить АВР, ни подсунуть данные в обход транспорта', JSON.stringify(guard));
    /* окно «Подключение оборудования» */
    await page.evaluate(() => HardwareUI.open()); await sleep(700);
    const hw = await page.evaluate(() => ({ open: document.getElementById('mHardware').dataset.open, st: document.getElementById('hwStateT').textContent, scan: !!document.getElementById('hwScan'), tabs: [...document.querySelectorAll('#mHardware .wnd-tab')].map(t => t.dataset.tab) }));
    ok(hw.open === '1' && /Нет подключения/.test(hw.st) && hw.scan && hw.tabs.join() === 'stand,link,guide', 'окно «Подключение оборудования»: статус, «Поиск устройств COM / I²C», вкладки «Живой стенд» (этап 6) / «Связь» / «Инструкция для инженеров»', JSON.stringify(hw));
    await shot(page, 's3-4-hw-modal.png');
    await page.click('#mHardware [data-tab="guide"]'); await sleep(450);
    const gd = await page.evaluate(() => { const x = (document.querySelector('#mHardware .wnd-pane.on') || {}).textContent || ''; return { len: x.length, mlx: /MLX90614/.test(x), ina: /INA219/.test(x), mpu: /MPU6050/.test(x), fast: /FastAPI/.test(x), sda: /SDA/.test(x) && /SCL/.test(x), json: /"t"/.test(x) || /JSON/.test(x), ws: /ws:\/\/127\.0\.0\.1:8765\/ws/.test(x) }; });
    ok(gd.len > 1500 && gd.mlx && gd.ina && gd.mpu && gd.fast && gd.sda && gd.json && gd.ws, 'инструкция для инженеров: ESP32, MLX90614, INA219, MPU6050, шина I²C (SDA / SCL), формат JSON, шлюз FastAPI и адрес WebSocket', JSON.stringify(gd));
    await shot(page, 's3-4-hw-guide.png');
    await page.click('#mHardware .wnd-tab[data-tab="link"]'); await sleep(300);
    /* шлюз по WebSocket: живые данные → потеря связи */
    await page.fill('#hwWsUrl', 'ws://127.0.0.1:8765/ws'); await page.click('#hwWsGo'); await sleep(900);
    ok(sockets.length >= 1, 'кнопка «Подключиться» открывает WebSocket к шлюзу FastAPI');
    const ws = sockets[0]; let T = 55; const iv = setInterval(() => { T += 0.2; try { ws.send(JSON.stringify({ t: +T.toFixed(2), ta: -21, i: 780, u: 110.2, acc: 0.3, vdc: 220, soc: 95 })); } catch (e) { /* закрыт */ } }, 200);
    const live = await waitFor(page, () => PINN.source() === 'hw' && PINN.isLive(), null, 7000); await sleep(1800);
    const lv = await page.evaluate(() => ({ src: PINN.source(), live: PINN.isLive(), T: PINN.state().T, st: document.getElementById('hwStateT').textContent, off: document.querySelectorAll('#sensorGrid .sc[data-off="1"]').length, first: (document.querySelector('#sensorGrid .sc-val') || {}).textContent, core: document.getElementById('coreLbl').textContent, tT: document.getElementById('tT').textContent.trim() }));
    ok(live && lv.src === 'hw' && lv.live && lv.T > 50 && /На связи/.test(lv.st), 'пакеты по WebSocket → источник «оборудование», статус «На связи»', JSON.stringify(lv));
    ok(/^\d/.test(lv.first || '') && /Online/.test(lv.core) && lv.tT !== '—', 'карточка температуры показывает число, статус ядра «Online», в шапке температура', JSON.stringify(lv));
    await shot(page, 's3-4-hw-live.png');
    clearInterval(iv);
    const stale = await waitFor(page, () => PINN.source() === 'none' && !PINN.isLive(), null, 12000); await sleep(600);
    const sl = await page.evaluate(() => ({ src: PINN.source(), st: document.getElementById('hwStateT').textContent, off: document.querySelectorAll('#sensorGrid .sc[data-off="1"]').length, cards: document.querySelectorAll('#sensorGrid .sc').length, first: (document.querySelector('#sensorGrid .sc-val') || {}).textContent }));
    ok(stale && sl.src === 'none' && sl.off === sl.cards && /^—/.test(sl.first) && /не приходят/.test(sl.st), 'тишина больше 5 с → датчики снова OFFLINE «—», статус «Данные не приходят»', JSON.stringify(sl));
    await shot(page, 's3-4-hw-stale.png'); await done();
  });

  /* ============ 5. Фон экрана входа (десктоп) ============ */
  await section(5, 'Фон входа: свет по времени суток, «Полярная ночь 24/7», стирание мышью', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(2200);
    const at = async h => { await page.evaluate(h => FrostCanvas.setClock(h), h); await sleep(1700); return page.evaluate(() => { const s = FrostCanvas.stats(); return { sky: document.getElementById('auth').dataset.sky, st: s.sky, lum: s.lum, lamps: s.lamps, aurora: s.aurora, polar: s.polar, l: +document.getElementById('auth').style.getPropertyValue('--sky-l') }; }); };
    const R = {}; for (const h of [0, 6.5, 12, 17.5, 22.5]) R[h] = await at(h);
    ok(['night', 'dawn', 'day', 'dusk', 'night'].join() === [0, 6.5, 12, 17.5, 22.5].map(h => R[h].sky).join(), 'небо по часам: ночь → рассвет → день → закат → ночь', [0, 6.5, 12, 17.5, 22.5].map(h => R[h].sky).join());
    ok(R[0].lum < .05 && R[6.5].lum > R[0].lum && R[12].lum > .95 && R[17.5].lum < R[12].lum && R[22.5].lum < .05, 'освещённость растёт к полудню и падает к ночи', [0, 6.5, 12, 17.5, 22.5].map(h => R[h].lum).join(' / '));
    ok(R[0].lamps > .9 && R[12].lamps < R[0].lamps - .4 && R[17.5].lamps > R[12].lamps, 'прожекторы и огни подстанции горят ночью и притухают днём', [0, 12, 17.5].map(h => R[h].lamps).join(' / '));
    ok(Math.abs(R[12].l - R[12].lum) < .1 && R[0].aurora > .2 && R[12].aurora < .05, 'CSS-переменная --sky-l следует за освещённостью; северное сияние только ночью', JSON.stringify({ l: R[12].l, a0: R[0].aurora, a12: R[12].aurora }));
    await shot(page, 's3-5-day.png');
    await page.evaluate(() => FrostCanvas.setClock(null));
    /* полярная ночь (этап 6): кнопки на экране входа больше нет — режим включается расписанием Store.polar (общее для станции), в том числе из другой вкладки */
    const pb = await page.evaluate(() => ({ btn: !!document.getElementById('authPolar'), key: !!document.querySelector('[data-i18n="auth.polar"]'), data: document.documentElement.dataset.polar || '0', cfg: Store.polar.get() }));
    ok(!pb.btn && !pb.key, 'на экране входа нет кнопки «Полярная ночь 24/7»: режим включается расписанием, а не нажатием');
    ok(pb.data === '0' && pb.cfg.enabled === false, 'на время проверки расписание выключено — небо зависит только от часов (результат не зависит от даты запуска)', JSON.stringify(pb));
    const other = await ctx.newPage(); track(other, logs); await other.goto(URL); await other.waitForSelector('#loginUser');                        // «второе устройство» того же браузера
    await other.evaluate(() => localStorage.setItem('abai.polar', JSON.stringify({ v: 1, enabled: true, yearly: false, from: '2000-01-01', to: '2099-12-31' })));
    ok(await waitFor(page, () => document.documentElement.dataset.polar === '1', null, 5000), 'расписание «с 2000 по 2099» из другой вкладки включило полярную ночь здесь без перезагрузки: html[data-polar="1"]');
    await page.evaluate(() => FrostCanvas.setClock(12)); await sleep(3600);
    const po = await page.evaluate(() => ({ st: FrostCanvas.stats(), sky: document.getElementById('auth').dataset.sky }));
    ok(po.st.polar > .9 && po.st.lum < .25 && po.st.aurora > .2, 'в полярную ночь даже «в полдень» (12:00) темно, виден отсвет сияния', JSON.stringify({ polar: po.st.polar, lum: po.st.lum, aurora: po.st.aurora }));
    await shot(page, 's3-5-polar.png');
    await page.evaluate(() => FrostCanvas.setClock(null));
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1600);
    ok(await page.evaluate(() => document.documentElement.dataset.polar === '1' && Store.polar.active() === true), 'расписание переживает перезагрузку: после F5 полярная ночь включена с первого кадра');
    await other.evaluate(() => localStorage.setItem('abai.polar', JSON.stringify({ v: 1, enabled: true, yearly: false, from: '2000-01-01', to: '2000-01-02' })));
    ok(await waitFor(page, () => document.documentElement.dataset.polar === '0', null, 5000), 'дата «по» прошла (расписание 2000-01-01 → 2000-01-02) — режим выключился сам, кнопок и перезагрузки не нужно');
    await other.close(); await page.evaluate(() => localStorage.setItem('abai.polar', JSON.stringify({ v: 1, enabled: false, yearly: true, from: '11-30', to: '01-13' }))); await sleep(2500);   // сцена плавно возвращается из полярной ночи
    /* стирание мышью: капли собираются и стекают */
    await page.evaluate(() => FrostCanvas.setClock(null)); await sleep(1200);
    const b = await page.evaluate(() => FrostCanvas.stats());
    await page.mouse.move(120, 200); await page.mouse.down();
    for (let i = 0; i <= 40; i++) { await page.mouse.move(120 + Math.sin(i / 6) * 40, 200 + i * 12); await sleep(12); }
    const m = await page.evaluate(() => FrostCanvas.stats()); await shot(page, 's3-5-wipe-mid.png');
    await page.mouse.up(); await sleep(250);
    const rel = await page.evaluate(() => FrostCanvas.stats()); await sleep(2500);
    const aft = await page.evaluate(() => FrostCanvas.stats()); await shot(page, 's3-5-wipe-after.png');
    ok(m.carried > 0 || m.drops < b.drops, 'мазок мышью по морозному стеклу собирает капли в крупную (carried > 0 или капель стало меньше)', JSON.stringify({ before: b.drops + '/' + b.carried, mid: m.drops + '/' + m.carried }));
    ok(rel.carried === 0 && aft.carried === 0 && aft.running && aft.fps > 5, 'после отпускания капля уходит вниз, сцена продолжает работать', JSON.stringify({ rel: rel.carried, aft: aft.sliding + '/' + aft.fps }));
    await done();
  });

  /* ============ 6. Фон входа на телефоне ============ */
  await section(6, 'Фон входа на телефоне: касание стирает иней, клавиатура не пересоздаёт сцену, поворот экрана', async () => {
    ({ ctx, page, logs } = await fresh(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' }));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(2400);
    await shot(page, 's3-6-phone-auth.png');
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const b0 = await page.evaluate(() => FrostCanvas.stats());
    await touch('touchStart', 30, 60); for (let i = 0; i <= 30; i++) { await touch('touchMove', 30 + (i % 10) * 6, 60 + i * 5); await sleep(14); }
    const m1 = await page.evaluate(() => FrostCanvas.stats()); await shot(page, 's3-6-phone-touch.png');
    await touch('touchEnd', 0, 0); await sleep(2500);
    const a1 = await page.evaluate(() => FrostCanvas.stats());
    ok(m1.carried > 0 || m1.drops < b0.drops, 'касание пальцем стирает иней и собирает капли', JSON.stringify({ before: b0.drops + '/' + b0.carried, mid: m1.drops + '/' + m1.carried }));
    ok(a1.carried === 0 && a1.running, 'палец убран: капли отпущены, сцена работает', JSON.stringify({ carried: a1.carried, running: a1.running }));
    /* экранная клавиатура меняет только высоту окна */
    const d0 = await page.evaluate(() => ({ w: document.getElementById('bgCanvas').width, h: document.getElementById('bgCanvas').height, s: FrostCanvas.stats() }));
    await page.setViewportSize({ width: 390, height: 480 }); await sleep(900);
    const d1 = await page.evaluate(() => ({ w: document.getElementById('bgCanvas').width, h: document.getElementById('bgCanvas').height, s: FrostCanvas.stats() }));
    ok(d1.w === d0.w && d1.h === d0.h && d1.s.ignored > d0.s.ignored && d1.s.drops >= d0.s.drops * 0.7, 'клавиатура (меняется только высота): холст и капли не пересоздаются, событие учтено как «ignored»', JSON.stringify({ d0: [d0.w, d0.h, d0.s.resizes, d0.s.ignored, d0.s.drops], d1: [d1.w, d1.h, d1.s.resizes, d1.s.ignored, d1.s.drops] }));
    await page.evaluate(() => document.getElementById('loginPass').focus()); await sleep(500);
    const vis = await page.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(); const b = r('loginBtn'), p = r('loginPass'); return { passTop: p.top, passBottom: p.bottom, btnBottom: b.bottom, vh: innerHeight, vv: window.visualViewport ? visualViewport.height : innerHeight }; });
    ok(vis.passTop >= 0 && vis.passBottom <= vis.vh, 'при открытой клавиатуре поле пароля остаётся на экране', JSON.stringify(vis));
    await shot(page, 's3-6-phone-kbd.png');
    await page.setViewportSize({ width: 390, height: 844 }); await sleep(600);
    await page.setViewportSize({ width: 844, height: 390 }); await sleep(900);
    const d2 = await page.evaluate(() => ({ w: document.getElementById('bgCanvas').width, h: document.getElementById('bgCanvas').height, s: FrostCanvas.stats() }));
    ok(d2.w !== d0.w && d2.s.resizes > d1.s.resizes && d2.s.running, 'поворот экрана (меняется ширина) пересоздаёт сцену под новый размер', JSON.stringify({ w: d2.w, resizes: d2.s.resizes }));
    await shot(page, 's3-6-phone-landscape.png'); await done();
  });

  /* ============ 7. Граф Obsidian ============ */
  await section(7, 'Граф Obsidian: LOD, импульсы, перетаскивание, раскладка отдельно для каждого пользователя', async () => {
    ({ ctx, page, logs } = await fresh(browser)); await loginAs(page, 'eng.rza', 'admin123');
    await page.click('#rbNav [data-view="graph"]'); await sleep(1800);
    let s = await page.evaluate(() => ({ st: ObsidianGraph.stats(), lod: ObsidianGraph.lod() }));
    ok(s.st.nodes === 12 && s.st.uid === '1073819' && !s.st.layoutSaved, 'граф открыт для админа: 12 узлов, своей раскладки ещё нет', JSON.stringify({ uid: s.st.uid, saved: s.st.layoutSaved }));
    ok(s.lod.level === 'full' && s.lod.labels > .9, 'LOD вблизи: названия и значения видны', JSON.stringify(s.lod)); await shot(page, 's3-7-graph.png');
    const box = await page.evaluate(() => { const r = document.getElementById('graphCanvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(box.x, box.y); await page.mouse.wheel(0, 1400); await sleep(1500);
    s = await page.evaluate(() => ({ st: ObsidianGraph.stats(), lod: ObsidianGraph.lod() }));
    ok(s.lod.level === 'dots' && s.st.labelsAlpha < .1 && s.st.formulasAlpha < .05, 'LOD вдали: текст и формулы гаснут, остаются точки', JSON.stringify(s.lod));
    ok(s.st.pulses > 0, 'импульсы бегут по линиям и в режиме точек', 'pulses=' + s.st.pulses); await shot(page, 's3-7-zoomout.png');
    await page.click('#gFit'); await sleep(1300);
    const jp0 = await nodePos(page, 'joint');
    await page.mouse.move(jp0.x, jp0.y); await page.mouse.down(); await page.mouse.move(jp0.x + 160, jp0.y + 120, { steps: 12 }); await sleep(100); await page.mouse.up(); await sleep(500);
    const jp1 = await nodePos(page, 'joint');
    ok(Math.hypot(jp1.wx - jp0.wx, jp1.wy - jp0.wy) > 60, 'узел перетаскивается мышью', JSON.stringify({ from: [jp0.wx | 0, jp0.wy | 0], to: [jp1.wx | 0, jp1.wy | 0] }));
    ok(await page.evaluate(() => ObsidianGraph.stats().pins === 1), 'брошенный узел закрепляется');
    await sleep(5200);
    const sv = await page.evaluate(() => ({ stats: ObsidianGraph.stats(), stored: Store.layout.get('1073819') }));
    ok(sv.stats.layoutSaved && sv.stored && sv.stored.joint && sv.stored.joint[2] === 1, 'раскладка сохранена в Store.layout под user.id = 1073819', JSON.stringify(sv.stored && sv.stored.joint));
    await page.evaluate(() => AuthApp.logout()); await sleep(1200);
    ok(await page.evaluate(() => ObsidianGraph.stats().uid === null && ObsidianGraph.pins().length === 0), 'после выхода граф сброшен к исходной раскладке');
    await loginAs(page, 'disp.smena', 'operator123'); await page.click('#rbNav [data-view="graph"]'); await sleep(1500);
    s = await page.evaluate(() => ({ st: ObsidianGraph.stats(), j: [ObsidianGraph.byId('joint').x, ObsidianGraph.byId('joint').y] }));
    ok(s.st.uid === '1073820' && !s.st.layoutSaved && s.st.pins === 0, 'у диспетчера своя раскладка: чужих закреплений нет', JSON.stringify({ uid: s.st.uid, saved: s.st.layoutSaved }));
    ok(Math.hypot(s.j[0] - jp1.wx, s.j[1] - jp1.wy) > 60, 'положение joint у диспетчера не такое, как у админа');
    await page.click('#gFit'); await sleep(1200);
    const dp = await nodePos(page, 'core'); await page.mouse.move(dp.x, dp.y); await page.mouse.down(); await page.mouse.move(dp.x - 150, dp.y + 100, { steps: 10 }); await page.mouse.up(); await sleep(5600);
    const st2 = await page.evaluate(() => ({ a: Store.layout.get('1073819'), d: Store.layout.get('1073820') }));
    ok(st2.d && st2.d.core && st2.d.core[2] === 1 && st2.a && st2.a.joint[2] === 1 && !st2.a.core[2], 'раскладки хранятся раздельно: у админа закреплён joint, у диспетчера — core');
    await page.evaluate(() => AuthApp.logout()); await sleep(1000);
    await loginAs(page, 'eng.rza', 'admin123'); await page.click('#rbNav [data-view="graph"]'); await sleep(1500);
    const back = await page.evaluate(() => ({ st: ObsidianGraph.stats(), j: [ObsidianGraph.byId('joint').x, ObsidianGraph.byId('joint').y], pins: ObsidianGraph.pins() }));
    ok(back.st.layoutSaved && Math.hypot(back.j[0] - jp1.wx, back.j[1] - jp1.wy) < 8 && back.pins.join() === 'joint', 'админ вернулся: расстановка восстановлена', JSON.stringify({ j: back.j.map(Math.round), pins: back.pins }));
    await page.reload(); await waitFor(page, () => !document.body.classList.contains('locked'), null, 9000); await sleep(1500); await page.click('#rbNav [data-view="graph"]'); await sleep(1500);
    const f5 = await page.evaluate(() => ({ uid: ObsidianGraph.stats().uid, pins: ObsidianGraph.pins() }));
    ok(f5.uid === '1073819' && f5.pins.join() === 'joint', 'после F5 раскладка на месте', JSON.stringify(f5));
    const jq = await nodePos(page, 'joint'); await page.mouse.dblclick(jq.x, jq.y); await sleep(400);
    ok(await page.evaluate(() => ObsidianGraph.pins().length === 0), 'двойной клик по узлу освобождает его');
    await page.click('#gReset'); await sleep(1500);
    ok(await page.evaluate(() => Store.layout.get('1073819') === null && ObsidianGraph.stats().layoutSaved === false), 'кнопка «Сбросить раскладку» очищает сохранённое');
    await shot(page, 's3-7-graph-reset.png'); await done();
  });

  /* ============ 8. Плагины ============ */
  await section(8, 'Плагины: загрузка папки, сохранение, права CAN_MANAGE_PLUGINS, очистка при выходе', async () => {
    ({ ctx, page, logs } = await fresh(browser)); await loginAs(page, 'eng.rza', 'admin123');
    await page.click('#rbNav [data-view="plugins"]'); await sleep(800);
    ok(await page.evaluate(() => !document.getElementById('btnAddPlugin').hidden && document.querySelectorAll('#plugList [data-pl-cfg]').length >= 5), 'у админа есть кнопка «Добавить плагин» и кнопки параметров ⚙');
    await page.click('#btnAddPlugin'); await sleep(700);
    const t0 = await page.evaluate(() => ({ dir: !!document.getElementById('pkDrop'), tab: document.querySelector('#mPlugin .wnd-tab.on, #mPluginEdit .wnd-tab.on') && document.querySelector('#mPlugin .wnd-tab.on, #mPluginEdit .wnd-tab.on').dataset.tab }));
    ok(t0.dir, 'окно добавления плагина открывается на вкладке «Папка плагина» (зона перетаскивания)', JSON.stringify(t0));
    await page.setInputFiles('#pkInput', FIX); await sleep(1600);
    const up = await page.evaluate(() => ({ name: document.getElementById('pkName').textContent, rt: document.getElementById('pkRt').textContent, ver: document.getElementById('pkVer').textContent, tree: [...document.querySelectorAll('#pkTree li')].map(l => l.textContent.trim()), issues: [...document.querySelectorAll('#pkIssues li')].map(l => l.className + ': ' + l.textContent.trim()), st: PluginUI.state(), save: !document.getElementById('plSave').disabled }));
    ok(up.name === 'MY-GUARD' && /^js$/i.test(up.rt) && /1\.0\.2/.test(up.ver) && up.tree.length >= 3 && up.save, 'папка загружена: manifest.json распознан (MY-GUARD, js, 1.0.2), дерево файлов построено, «Внедрить» доступна', JSON.stringify(up));
    ok(!up.issues.some(i => /^err/.test(i)) && /\bok\b|ok/.test(JSON.stringify(up.st)) || !up.issues.some(i => /err/.test(i)), 'в папке нет ошибок проверки', JSON.stringify(up.issues));
    await shot(page, 's3-8-plugin-upload.png');
    await page.click('#plSave'); await sleep(1100);
    const sv = await page.evaluate(() => { const p = Store.plugins.get('MY-GUARD'); return { has: !!p, files: p && p.files && p.files.map(f => f.path).sort(), lang: p && p.lang, open: PluginUI.state().open, row: !!document.querySelector('.pl-row[data-id="MY-GUARD"]'), n: Store.plugins.list().length }; });
    ok(sv.has && sv.row && !sv.open && sv.files && sv.files.indexOf('manifest.json') >= 0 && sv.files.indexOf('worker.js') >= 0 && sv.lang === 'js', 'плагин внедрён: файлы папки сохранены в Store, строка появилась в списке, окно закрыто', JSON.stringify(sv));
    /* Python — только хранение */
    await page.click('#btnAddPlugin'); await sleep(600); await page.click('#pkSamplePy'); await sleep(900);
    const py = await page.evaluate(() => ({ rt: document.getElementById('pkRt').textContent, txt: document.getElementById('mPlugin') ? document.getElementById('mPlugin').textContent : document.body.textContent }));
    ok(/^py$/i.test(py.rt) && /FastAPI/.test(py.txt) && /Phase 2/.test(py.txt), 'Python-плагин: пример загружается, окно говорит, что он только хранится, а исполнит его сервер FastAPI (Phase 2)', py.rt);
    await closeWnd(page);
    /* пробный запуск в песочнице идёт ДО сохранения: код, лезущий в window/localStorage, отклоняется в окне, плагин не создаётся, сайт не затронут */
    await page.click('#btnAddPlugin'); await sleep(600); await page.click('#plTabs [data-tab="code"]'); await sleep(300);
    await page.fill('#plName', 'BAD-WINDOW'); await page.fill('#plCode', "window.__hack = 1; localStorage.setItem('x', '1'); return { alarm: false };"); await page.click('#plSave'); await sleep(900);
    const bw = await page.evaluate(() => ({ err: document.getElementById('plErr').textContent, has: !!Store.plugins.get('BAD-WINDOW'), open: PluginUI.state().open, hack: window.__hack === undefined, ls: localStorage.getItem('x') === null }));
    ok(bw.err.length > 3 && !bw.has && bw.open && bw.hack && bw.ls, 'код с window/localStorage отклоняется пробным запуском в песочнице ещё до сохранения: ошибка в окне, плагин не создан, сайт не затронут', JSON.stringify(bw));
    await closeWnd(page);
    /* параметры и удаление */
    await page.click('[data-pl-cfg="MY-GUARD"]'); await sleep(700);
    ok(await page.evaluate(() => PluginUI.state().open === true), 'кнопка ⚙ у своего плагина открывает редактор'); await closeWnd(page);
    /* секрет в редакторе стирается при выходе */
    await page.click('#btnAddPlugin'); await sleep(600); await page.click('#mPlugin [data-tab="code"], #mPluginEdit [data-tab="code"]').catch(() => {}); await sleep(300);
    await page.fill('#plCode', 'return {alarm:false} /* SECRET-TOKEN-123 */'); await page.fill('#plName', 'SECRET-PLUGIN');
    await page.evaluate(() => AuthApp.logout()); await sleep(1100);
    const wipe = await page.evaluate(() => ({ code: document.getElementById('plCode').value, name: document.getElementById('plName').value, open: PluginUI.state().open, html: document.body.innerHTML.indexOf('SECRET-TOKEN-123') >= 0, saved: JSON.stringify(Store.plugins.list()).indexOf('SECRET-TOKEN') >= 0 }));
    ok(wipe.code === '' && wipe.name === '' && !wipe.open && !wipe.saved, 'выход закрывает редактор и стирает введённый код плагина (черновик не остаётся в DOM и не сохраняется)', JSON.stringify(wipe));
    /* диспетчер: нет права CAN_MANAGE_PLUGINS */
    await loginAs(page, 'disp.smena', 'operator123'); await page.click('#rbNav [data-view="plugins"]'); await sleep(800);
    const op = await page.evaluate(() => ({ add: !document.getElementById('btnAddPlugin').hidden, cfg: document.querySelectorAll('#plugList [data-pl-cfg]').length, del: document.querySelectorAll('#plugList [data-pl-del]').length, rows: document.querySelectorAll('#plugList .pl-row').length, sw: [...document.querySelectorAll('#plugList [data-pl-on]')].map(i => i.disabled), my: !!document.querySelector('.pl-row[data-id="MY-GUARD"]') }));
    ok(!op.add && op.cfg === 0 && op.del === 0 && op.rows >= 5 && op.sw.length === op.rows && op.sw.every(Boolean) && op.my, 'диспетчер видит плагины, но без права CAN_MANAGE_PLUGINS у него нет кнопки добавления, ⚙ и удаления, переключатели заблокированы', JSON.stringify(op));
    await shot(page, 's3-8-plugins-operator.png');
    const deny = await page.evaluate(() => { PluginUI.open(null); return PluginUI.state().open; }); await sleep(400);
    ok(deny === false, 'даже программный вызов PluginUI.open() у диспетчера не открывает редактор (право проверяется заново)');
    const tg = await page.evaluate(() => { const i = document.querySelector('#plugList [data-pl-on]'); const was = i.checked; i.disabled = false; i.click(); const now = i.checked; return { was, now, on: Store.plugins.list().filter(p => p.on).length }; }); await sleep(500);
    ok(tg.was === tg.now, 'снять блокировку переключателя через DevTools не помогает: состояние откатывается, право проверено в обработчике', JSON.stringify(tg));
    await done();
  });

  /* ============ 9. Телефон: Dock и граф ============ */
  await section(9, 'Телефон 390×844: нижний Dock не перекрывает граф и миникарту, нет горизонтальной прокрутки', async () => {
    ({ ctx, page, logs } = await fresh(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })); await loginAs(page, 'eng.rza', 'admin123', true);
    const dk = await page.evaluate(() => { const d = document.getElementById('mdock'), r = d.getBoundingClientRect(), cs = getComputedStyle(d); return { pos: cs.position, h: r.height, bottom: Math.round(innerHeight - r.bottom), btns: [...d.querySelectorAll('button')].filter(b => getComputedStyle(b).display !== 'none').length, bd: cs.backdropFilter || cs.webkitBackdropFilter }; });
    ok(dk.pos === 'fixed' && dk.btns === 6 && /blur/.test(dk.bd), 'нижняя стеклянная панель: фиксирована, размытие, 6 кнопок (датчики, граф, аудит, плагины, обучение, настройки)', JSON.stringify(dk));
    await page.tap('#mdock [data-view="graph"]'); await sleep(2600);
    const g = await page.evaluate(() => { const c = ObsidianGraph.camera(), r = document.getElementById('graphCanvas').getBoundingClientRect(), dock = document.getElementById('mdock').getBoundingClientRect(), mm = document.getElementById('miniMap'), mr = mm ? mm.getBoundingClientRect() : null; const ns = ObsidianGraph.nodes(); const xs = ns.map(n => r.left + (n.x - c.x) * c.k + r.width / 2), ys = ns.map(n => r.top + (n.y - c.y) * c.k + r.height / 2); return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), dockTop: dock.top, vw: innerWidth, mmBottom: mr ? mr.bottom : null, mmShown: mm ? getComputedStyle(mm).display !== 'none' && mr.width > 0 : false, scroll: document.documentElement.scrollWidth, k: c.k, lod: ObsidianGraph.lod().level }; });
    ok(g.minX >= 0 && g.maxX <= g.vw && g.minY >= 0 && g.maxY <= g.dockTop - 4, 'граф вписан в экран над нижней панелью: ни один узел не уходит под неё', JSON.stringify(g));
    ok(!g.mmShown || g.mmBottom <= g.dockTop + 1, 'миникарта не заезжает под нижнюю панель', JSON.stringify({ mm: g.mmBottom, dock: g.dockTop }));
    ok(g.scroll <= g.vw, 'нет горизонтальной прокрутки в разделе «Граф»', String(g.scroll));
    await shot(page, 's3-9-phone-graph.png');
    for (const v of ['grid', 'audit', 'plugins']) { await page.tap('#mdock [data-view="' + v + '"]'); await sleep(900); ok(await page.evaluate(v => document.getElementById('app').dataset.view === v && document.documentElement.scrollWidth <= innerWidth, v), 'раздел «' + v + '» на телефоне: без горизонтальной прокрутки'); await shot(page, 's3-9-phone-' + v + '.png'); }
    await done();
  });

  /* ============ 11. Заявки: гость → админ → выход → F5 → вход по временному паролю ============ */
  await section(11, 'Заявка на сброс пароля: гость отправляет → админ видит и одобряет → выход → F5 → диспетчер входит по временному паролю', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(1000);
    const stat = () => page.evaluate(() => { const s = document.getElementById('rcvStat'); return { hidden: s.hidden, t: s.textContent.trim(), st: s.dataset.st || '' }; });
    await page.click('#rcvLink'); await sleep(500);
    ok(await page.evaluate(() => !document.getElementById('rcvModal').hidden) && (await stat()).hidden, 'окно «Забыли пароль?»: до ввода логина строка статуса заявки скрыта');
    await page.fill('#rcvUser', 'disp.smena'); await sleep(450);
    ok((await stat()).hidden, 'у сотрудника без заявок статус не показывается');
    await page.click('#rcvSend'); await sleep(900);
    let s = await stat(), sent = await page.evaluate(() => !document.getElementById('rcvSent').hidden);
    ok(sent && !s.hidden && s.st === 'pending' && s.t === 'Ожидает рассмотрения администратором', 'после отправки: «Ожидает рассмотрения администратором»', JSON.stringify(s));
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(900);
    await page.click('#rcvLink'); await sleep(500); await page.fill('#rcvUser', 'disp.smena'); await sleep(500); s = await stat();
    ok(!s.hidden && s.st === 'pending', 'после F5 статус «Ожидает рассмотрения» на месте: заявка хранится в «БД», а не в памяти вкладки', JSON.stringify(s));
    await page.click('#rcvClose'); await sleep(450);
    /* администратор видит заявку, красные бейджи */
    ok(await signIn(page, 'eng.rza', 'admin123'), 'администратор вошёл');
    const b1 = await page.evaluate(() => ['cPwd', 'cPwdM', 'pfReqCount'].map(i => { const e = document.getElementById(i); return !e.hidden && e.textContent === '1'; }));
    ok(b1.every(Boolean), 'красные бейджи «1» на кнопке профиля (#cPwd, #cPwdM) и на вкладке «Заявки» (#pfReqCount)', JSON.stringify(b1));
    await openProfile(page, 'req');
    let rows = await rowsOf(page, '#pwdBody tr');
    ok(rows.length === 1 && rows[0].st === 'PENDING' && /Соколов/.test(rows[0].t), 'во вкладке «Заявки на сброс пароля» админ видит заявку диспетчера (PENDING)', JSON.stringify(rows.map(r => r.st)));
    await page.click('#pwdBody [data-res="1"]'); await sleep(800);
    const tmp = await page.evaluate(() => (document.querySelector('#pwdBody b[data-tmp]') || {}).textContent || '');
    rows = await rowsOf(page, '#pwdBody tr');
    ok(/^Tmp-[a-z2-9]{6}$/.test(tmp) && rows[0].st === 'APPROVED', 'после «Одобрить» рядом с APPROVED показан временный пароль Tmp-xxxxxx', tmp);
    ok(await page.evaluate(() => ['cPwd', 'cPwdM', 'pfReqCount'].every(i => document.getElementById(i).hidden)), 'бейджи заявок гаснут сразу после решения');
    const stor = await page.evaluate(t => { let all = ''; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); all += k + '=' + localStorage.getItem(k) + '\n'; } for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); all += k + '=' + sessionStorage.getItem(k) + '\n'; } return { plain: all.indexOf(t) >= 0, keys: Object.keys(localStorage).filter(k => /^abai\.db\./.test(k)).sort() }; }, tmp);
    ok(!stor.plain && stor.keys.indexOf('abai.db.tmp') >= 0 && stor.keys.indexOf('abai.db.tmp_plain') >= 0, 'временный пароль лежит в «БД» запечатанным (хеш + обфусцированная копия для админа), открытым текстом нигде в хранилищах его нет', JSON.stringify(stor));
    await closeWnd(page);
    /* выход: сессия стёрта, «БД» цела; статус «Одобрена» */
    await openProfile(page, 'id'); await page.click('#btnLogout'); await sleep(1100);
    const lo = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), s: Object.keys(sessionStorage).filter(k => /^abai\.s\./.test(k)), db: Object.keys(localStorage).filter(k => /^abai\.db\./.test(k)) }));
    ok(lo.locked && lo.s.length === 0 && lo.db.indexOf('abai.db.tmp') >= 0 && lo.db.indexOf('abai.db.tmp_plain') >= 0, 'выход стирает ключи сессии, но не «серверную БД» (abai.db.*): временный пароль и заявка переживают выход', JSON.stringify(lo));
    await page.click('#rcvLink'); await sleep(500); await page.fill('#rcvUser', 'disp.smena'); await sleep(500); s = await stat();
    ok(!s.hidden && s.st === 'approved' && s.t === 'Одобрена — обратитесь к администратору за временным паролем', 'окно «Забыли пароль?»: «Одобрена — обратитесь к администратору за временным паролем»', JSON.stringify(s));
    ok(!/Tmp-/.test(await page.evaluate(() => document.getElementById('rcvModal').textContent)), 'сотрудник временный пароль в этом окне не видит: его выдаёт администратор');
    await page.click('#rcvClose'); await sleep(450);
    /* F5: админ по-прежнему видит пароль */
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1100);
    await signIn(page, 'eng.rza', 'admin123'); await openProfile(page, 'req');
    const t2 = await page.evaluate(() => ({ tmp: (document.querySelector('#pwdBody b[data-tmp]') || {}).textContent || '', st: (document.querySelector('#pwdBody tr') || { dataset: {} }).dataset.st }));
    ok(t2.tmp === tmp && t2.st === 'APPROVED', 'после выхода и F5 администратор снова видит тот же временный пароль рядом с APPROVED (раньше терялся)', JSON.stringify(t2));
    await closeWnd(page); await signOut(page);
    /* диспетчер входит по временному паролю */
    const inTmp = await signIn(page, 'disp.smena', tmp);
    const who = await page.evaluate(() => ({ login: Store.session.user && Store.session.user.login, role: Store.session.user && Store.session.user.role }));
    ok(inTmp && who.login === 'disp.smena' && who.role === 'operator', 'диспетчер вошёл с выданным временным паролем', JSON.stringify(who));
    await signOut(page);
    await submit(page, 'disp.smena', 'operator123'); await sleep(300);
    const old = await page.evaluate(() => ({ locked: document.body.classList.contains('locked'), msg: document.getElementById('authMsg').textContent }));
    ok(old.locked && /Неверный логин или пароль/.test(old.msg), 'прежний пароль диспетчера после одобрения заявки не подходит', JSON.stringify(old));
    ok(await signIn(page, 'eng.rza', 'admin123'), 'администратор снова вошёл'); await openProfile(page, 'req');
    const u1 = await page.evaluate(() => ({ tmp: !!document.querySelector('#pwdBody b[data-tmp]'), used: !!document.querySelector('#pwdBody [data-used]'), st: (document.querySelector('#pwdBody tr') || { dataset: {} }).dataset.st }));
    ok(u1.st === 'APPROVED' && u1.used && !u1.tmp, 'после входа по временному паролю заявка помечена «использован», открытая копия пароля больше не показывается', JSON.stringify(u1));
    const au = await page.evaluate(() => { const id = UsersDB.allRequests()[0].id; return Store.audit.list().filter(e => e.cat === 'PWD_RESET' && e.node === id).map(e => e.k).sort(); });
    ok(au.join() === 'ev.pwd.ok,ev.pwd.req,ev.pwd.used', 'в журнале аудита по этой заявке: запрос, одобрение и использование временного пароля — по одной записи', au.join());
    await shot(page, 's4-11-requests.png'); await closeWnd(page); await done();
    /* мобильный бейдж #cPwdM */
    ({ ctx, page, logs } = await fresh(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }));
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
    await page.evaluate(() => UsersDB.requestReset('disp.smena'));
    await loginAs(page, 'eng.rza', 'admin123', true);
    const bm = await page.evaluate(() => { const b = document.getElementById('cPwdM'), h = document.getElementById('btnProfileM'), rb = b.getBoundingClientRect(), rh = h.getBoundingClientRect(), cs = getComputedStyle(b); return { hidden: b.hidden, text: b.textContent, disp: cs.display, w: Math.round(rb.width), inside: rb.right <= rh.right + 8 && rb.left >= rh.left - 8 && rb.top >= rh.top - 8 && rb.bottom <= rh.bottom + 8, red: cs.backgroundColor }; });
    ok(!bm.hidden && bm.text === '1' && bm.disp !== 'none' && bm.w >= 8 && bm.inside, 'телефон: красный бейдж «1» на кнопке профиля #btnProfileM виден и не вылезает за кнопку', JSON.stringify(bm));
    await shot(page, 's4-11-mobile-badge.png');
    await openProfile(page, 'req'); await page.tap('#pwdBody [data-res="0"]'); await sleep(700);
    ok(await page.evaluate(() => document.getElementById('cPwdM').hidden), 'телефон: бейдж гаснет после отклонения заявки');
    await done();
  });

  /* ============ 12. RBAC: право переживает выход и F5, работает, подмена не повышает ============ */
  await section(12, 'RBAC: право, выданное админом, переживает выход и F5 и реально работает у диспетчера; подмена записи в консоли прав не повышает', async () => {
    ({ ctx, page, logs } = await fresh(browser)); await loginAs(page, 'eng.rza', 'admin123');
    await openProfile(page, 'rbac');
    const sel = p => 'label.sw:has(input[data-rbac="' + p + '"][data-uid="1073820"])';
    await page.click(sel('CAN_SWITCH_RELAY')); await sleep(700);
    const g1 = await page.evaluate(() => ({ perm: UsersDB.permsOf('1073820').CAN_SWITCH_RELAY, raw: localStorage.getItem('abai.db.rbac') || '', old: sessionStorage.getItem('abai.s.rbac') }));
    ok(g1.perm === true && /^\{"b":".*","s":"[A-Za-z0-9_-]{43}"\}$/.test(g1.raw) && g1.old === null, 'админ выдал диспетчеру CAN_SWITCH_RELAY: запись в localStorage (abai.db.rbac) запечатана HMAC, в sessionStorage прав больше нет', g1.raw.slice(0, 40));
    await closeWnd(page); await openProfile(page, 'id'); await page.click('#btnLogout'); await sleep(1100);
    ok(await page.evaluate(() => UsersDB.permsOf('1073820').CAN_SWITCH_RELAY === true && !!localStorage.getItem('abai.db.rbac')), 'после выхода админа выданное право на месте: выход стирает только abai.s.tok / abai.s.fail / abai.s.hwlast');
    ok(await signIn(page, 'disp.smena', 'operator123'), 'диспетчер вошёл');
    const dec = () => page.evaluate(() => JSON.parse(atob(sessionStorage.getItem('abai.s.tok').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).pm);
    const d1 = await page.evaluate(P => P.map(p => Store.session.has(p)), PERMS);
    ok(d1.join() === 'true,false,false,false' && (await dec()).join() === 'CAN_SWITCH_RELAY', 'диспетчер: CAN_SWITCH_RELAY = true, остальные три false; право зашито в подписанный токен новой сессии', JSON.stringify(d1));
    await openProfile(page, 'id');
    ok(await page.evaluate(() => document.querySelectorAll('#pfPerms li[data-on="1"]').length === 1), '«Мои права доступа»: выдано ровно одно право'); await closeWnd(page);
    /* реально работает: АВР */
    await page.evaluate(() => ScadaUI.inspect('ats')); await sleep(600);
    const b0 = await page.evaluate(() => { const b = document.querySelector('#inActs [data-act="transfer"]'); return { has: !!b, dis: !!b && b.disabled }; });
    ok(b0.has && !b0.dis, 'в инспекторе АВР у диспетчера кнопка «Перевести на ввод 2» активна');
    await page.click('#inActs [data-act="transfer"]'); await sleep(1600);
    const a1 = await page.evaluate(() => ({ ats: PINN.state().ats, in1: PINN.state().in1, log: Store.audit.list().filter(e => /^ev\.ats/.test(e.k)).slice(0, 1).map(e => e.userId + ':' + e.k)[0] }));
    ok(a1.ats === 'closed' && a1.in1 === 'open', 'право РАБОТАЕТ, а не только отображается: нажатие диспетчера переводит АВР на ввод 2', JSON.stringify(a1));
    ok(/^1073820:/.test(a1.log || ''), 'в журнале аудита автор переключения — диспетчер (1073820)', String(a1.log));
    await page.click('#inActs [data-act="return"]'); await sleep(1500);
    ok(await page.evaluate(() => PINN.state().ats === 'open' && PINN.state().in1 === 'closed'), 'возврат на ввод 1 тоже доступен');
    await page.evaluate(() => ScadaUI.inspect('joint')); await sleep(500);
    ok(await page.evaluate(() => { const b = document.querySelector('#inActs [data-act="calib:T_max"]'); return !!b && b.disabled; }), 'невыданное право CAN_EDIT_PINN: кнопка калибровки уставки заблокирована');
    /* F5 внутри сессии: право на месте */
    await page.reload(); const back = await unlock(page); await sleep(700);
    ok(back && await page.evaluate(() => Store.session.has('CAN_SWITCH_RELAY') && !Store.session.has('CAN_EDIT_PINN')), 'после F5 (сессия цела) право CAN_SWITCH_RELAY на месте, лишних прав нет');
    /* подмена записи прав из консоли */
    await signOut(page);
    await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('abai.db.rbac')); r.b = r.b.replace('"CAN_SWITCH_RELAY":true', '"CAN_SWITCH_RELAY":true,"CAN_EDIT_PINN":true,"CAN_MANAGE_PLUGINS":true'); localStorage.setItem('abai.db.rbac', JSON.stringify(r)); });
    await page.reload(); await page.waitForSelector('#loginUser'); await sleep(1200);
    await signIn(page, 'disp.smena', 'operator123');
    const t1 = await page.evaluate(P => ({ perms: P.map(p => Store.session.has(p)), key: localStorage.getItem('abai.db.rbac'), sec: Store.audit.list().filter(e => e.cat === 'SECURITY' && e.node === 'abai.db.rbac').length }), PERMS);
    ok(t1.perms.every(v => v === false) && t1.key === null, 'правка abai.db.rbac в консоли (права дописаны, печать прежняя): запись отвергнута и удалена, у диспетчера 0 прав — повысить себя нельзя', JSON.stringify(t1));
    ok(t1.sec >= 1, 'подмена попала в журнал аудита (SECURITY, abai.db.rbac)', String(t1.sec));
    await shot(page, 's4-12-rbac.png'); await done();
  });

  /* ============ 13. Единое состояние подстанции: вкладки и пользователи ============ */
  await section(13, 'Единое состояние: сценарий, ДГУ, АВР, уставки, плагины, подтверждение тревоги — между вкладками без перезагрузки; блэкаут переживает смену пользователя', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    const A = page; await loginAs(A, 'eng.rza', 'admin123');                                   // вкладка A: администратор, ведущая
    const B = await newTab(ctx, logs, 'disp.smena', 'operator123');                            // вкладка B: диспетчер (тот же браузер, своя сессия)
    let pa = await plantOf(A), pb = await plantOf(B);
    ok(pa.leader && !pb.leader && pa.scen === 'none' && pb.scen === 'none' && pa.running && pb.running, 'две вкладки двух пользователей: A (вошла первой) — ведущая, B — ведомая; подстанция штатная', JSON.stringify([pa.leader, pb.leader, pa.scen, pb.scen]));
    ok(await B.evaluate(() => Store.session.user.login === 'disp.smena') && await A.evaluate(() => Store.session.user.login === 'eng.rza'), 'у вкладок разные сессии (sessionStorage не общий), состояние — общее');

    /* 1. команда с ведомой вкладки уходит ведущей по токену ведомого пользователя */
    await demoRun(B, 'spoof'); await sleep(1200);
    pa = await plantOf(A); pb = await plantOf(B);
    ok(pa.scen === 'spoof' && pb.scen === 'spoof', 'диспетчер в ведомой вкладке запускает «Пургу»: сценарий сразу виден и в A, и в B без перезагрузки', JSON.stringify([pa.scen, pb.scen]));
    await demoRun(B, 'reset'); await sleep(1200);
    pa = await plantOf(A); pb = await plantOf(B);
    ok(pa.scen === 'none' && pb.scen === 'none' && !pa.alarm && !pb.alarm, 'сброс из ведомой вкладки возвращает норму везде (явный demoReset)', JSON.stringify([pa.scen, pb.scen]));

    /* 2. право, выданное в A, доходит до B на лету; ручной пуск ДГУ из ведомой вкладки */
    ok(await B.evaluate(() => !Store.session.has('CAN_SWITCH_RELAY')), 'у диспетчера (B) права CAN_SWITCH_RELAY пока нет');
    await openProfile(A, 'rbac'); await A.click('label.sw:has(input[data-rbac="CAN_SWITCH_RELAY"][data-uid="1073820"])'); await sleep(600); await closeWnd(A);
    ok(await waitFor(B, () => Store.session.has('CAN_SWITCH_RELAY'), null, 6000), 'право, выданное администратором в A, появилось у диспетчера в B без перезагрузки (токен перевыпущен)');
    await B.evaluate(() => ScadaUI.inspect({ kind: 'sensor', id: 'LTO-BAT-BUF' })); await sleep(600);
    let acts = await B.evaluate(() => [...document.querySelectorAll('#inActs [data-act]')].map(b => b.dataset.act + (b.disabled ? ':off' : '')));
    ok(acts.indexOf('dgu.start') >= 0, 'в инспекторе LTO-BAT-BUF у диспетчера с правом есть кнопка пуска ДГУ', acts.join());
    await B.click('#inActs [data-act="dgu.start"]');
    ok(await waitFor(A, () => PINN.state().dgu !== 'standby', null, 6000) && await waitFor(B, () => PINN.state().dgu !== 'standby', null, 6000), 'ручной пуск ДГУ из ведомой вкладки: ведущая приняла команду по токену, обе вкладки показывают запуск');
    ok(await waitFor(A, () => PINN.state().dgu === 'active', null, 15000) && await waitFor(B, () => PINN.state().dgu === 'active', null, 8000), 'ДГУ вышел на режим в обеих вкладках');
    acts = await B.evaluate(() => [...document.querySelectorAll('#inActs [data-act]')].map(b => b.dataset.act));
    ok(acts.indexOf('dgu.stop') >= 0 && acts.indexOf('dgu.start') < 0, 'кнопки в инспекторе сами сменились на «Останов ДГУ»', acts.join());
    await B.click('#inActs [data-act="dgu.stop"]');
    ok(await waitFor(A, () => PINN.state().dgu === 'standby', null, 8000) && await waitFor(B, () => PINN.state().dgu === 'standby', null, 8000), 'останов ДГУ из B — «Резерв» в обеих вкладках');
    await B.evaluate(() => ScadaUI.closeInspector());

    /* 3. АВР из A виден в B */
    await A.evaluate(() => ScadaUI.inspect('ats')); await sleep(500); await A.click('#inActs [data-act="transfer"]');
    ok(await waitFor(B, () => PINN.state().ats === 'closed' && PINN.state().in1 === 'open', null, 6000), 'переключение АВР на ввод 2 в A сразу видно в B (ats=closed, in1=open)');
    await A.click('#inActs [data-act="return"]');
    ok(await waitFor(B, () => PINN.state().ats === 'open' && PINN.state().in1 === 'closed', null, 6000), 'возврат на ввод 1 в A сразу виден в B'); await A.evaluate(() => ScadaUI.closeInspector());

    /* 4. калибровка уставки */
    await B.evaluate(() => { window.__thr = []; addEventListener('abai:thresholds', e => window.__thr.push(e.detail)); });
    await A.evaluate(() => ScadaUI.inspect('joint')); await sleep(500); await A.click('#inActs [data-act="calib:T_max"]'); await sleep(600);
    await A.fill('#cbInput', '77'); await A.click('#cbApply'); await sleep(700);
    ok(await waitFor(B, () => Store.thr.get('T_max') === 77, null, 5000) && await B.evaluate(() => window.__thr.length > 0), 'калибровка T_max = 77 °C в A применена в B на лету, событие abai:thresholds получено', String(await B.evaluate(() => Store.thr.get('T_max'))));
    await A.evaluate(() => ScadaUI.closeInspector());

    /* 5. плагины */
    await B.click('#rbNav [data-view="plugins"]'); await sleep(600); await A.click('#rbNav [data-view="plugins"]'); await sleep(600);
    await A.evaluate(() => document.querySelector('.pl-row[data-id="LWIR-BLIZZARD-FILTER"] [data-pl-on]').click());
    ok(await waitFor(B, () => !Store.plugins.enabled('LWIR-BLIZZARD-FILTER') && document.querySelector('.pl-row[data-id="LWIR-BLIZZARD-FILTER"] [data-pl-on]').checked === false, null, 5000), 'выключение плагина LWIR-BLIZZARD-FILTER в A: в B он выключен, открытый список плагинов перерисован без перезагрузки');
    await A.evaluate(() => document.querySelector('.pl-row[data-id="LWIR-BLIZZARD-FILTER"] [data-pl-on]').click());
    ok(await waitFor(B, () => Store.plugins.enabled('LWIR-BLIZZARD-FILTER'), null, 5000), 'включение обратно тоже доходит до B');
    await A.click('#rbNav [data-view="grid"]'); await B.click('#rbNav [data-view="grid"]'); await sleep(500);

    /* 6. блэкаут под eng.rza, параллельная проверка во второй вкладке */
    await demoRun(A, 'blackout');
    ok(await waitFor(A, () => PINN.state().dgu === 'active', null, 25000), 'блэкаут: ДГУ запустился автоматически (LTO-DGU-STARTER)'); await sleep(1500);
    pa = await plantOf(A); pb = await plantOf(B);
    ok(pa.scen === 'blackout' && pb.scen === 'blackout' && pa.alarm && pb.alarm && pa.kind === 'blackout' && pb.kind === 'blackout', 'блэкаут виден в двух вкладках: сценарий и тревога «blackout»', JSON.stringify([pa.scen, pb.scen, pa.kind, pb.kind]));
    ok(pa.banner && pb.banner && /Блэкаут/.test(pa.title) && pa.title === pb.title, 'баннер тревоги показан в обеих вкладках с одним текстом', pa.title + ' | ' + pb.title);
    ok(pa.U < 5 && pb.U < 5 && Math.abs(pa.U - pb.U) < 1 && pa.dgu === pb.dgu && pa.src === pb.src && pa.tSrc === pb.tSrc && pa.ats === pb.ats, 'напряжение ≈ 0 В, ДГУ и источник питания совпадают в обеих вкладках', JSON.stringify([pa.U, pb.U, pa.src, pb.src, pa.tSrc, pb.tSrc]));
    ok(Math.abs(pa.soc - pb.soc) < 3 && pa.lto && pb.lto && Math.abs(num(pa.lto[0]) - num(pb.lto[0])) < 6, 'карточка LTO и заряд батареи показывают те же значения', JSON.stringify([pa.soc, pb.soc, pa.lto, pb.lto]));
    await shot(B, 's4-13-blackout-B.png');

    /* 6б. «телефон жюри» (вкладка 390×844 того же браузера): вход по универсальному PIN — идущий блэкаут виден сразу */
    const M = await ctx.newPage(); track(M, logs); await M.setViewportSize({ width: 390, height: 844 });
    await M.goto(URL); await M.waitForSelector('#loginUser'); await sleep(900);
    await M.click('#qrBtn'); await sleep(800); await (await M.$('#otp input')).click(); await M.keyboard.type('261126');
    ok(await unlock(M), 'телефон жюри: вход по PIN в третьей вкладке'); await sleep(1200);
    const pm = await plantOf(M); pa = await plantOf(A);
    ok(pm.scen === 'blackout' && pm.alarm && pm.banner && pm.dgu === 'active' && !pm.leader && pm.title === pa.title && Math.abs(pm.U - pa.U) < 1 && pm.tSrc === pa.tSrc, 'вход жюри с «телефона»: сразу видит идущий блэкаут — баннер, ДГУ, источник; вкладка ведомая', JSON.stringify([pm.scen, pm.banner, pm.dgu, pm.tSrc, pa.tSrc]));
    await shot(M, 's4-13-jury-phone.png'); await M.close();

    /* 7. ведущая вкладка выходит — B подхватывает роль, блэкаут идёт дальше; A входит уже диспетчером */
    const scen0 = pb.scenT;
    await signOut(A);
    ok(await waitFor(B, () => PINN.isLeader(), null, 8000), 'A вышла из системы: B стала ведущей (выборы по heartbeat)');
    await sleep(1800); pb = await plantOf(B);
    ok(pb.scen === 'blackout' && pb.alarm && pb.dgu === 'active' && pb.banner && pb.scenT > scen0 + 1, 'блэкаут не прервался: сценарий, тревога и ДГУ продолжаются, время сценария идёт', JSON.stringify([pb.scen, pb.dgu, scen0, pb.scenT]));
    await signIn(A, 'disp.smena', 'operator123');
    pa = await plantOf(A); pb = await plantOf(B);
    ok(pa.scen === 'blackout' && pa.alarm && pa.banner && pb.banner && pa.dgu === 'active' && !pa.leader && pb.leader, 'A вошла как диспетчер: сразу видит идущий блэкаут, баннер, ДГУ (не «чистую» подстанцию)', JSON.stringify(pa));
    ok(Math.abs(pa.U - pb.U) < 1 && Math.abs(pa.soc - pb.soc) < 3 && pa.tSrc === pb.tSrc && pa.title === pb.title && Math.abs(num(pa.lto[0]) - num(pb.lto[0])) < 6, 'показания у «нового» пользователя и в параллельной вкладке синхронны: U, источник, заряд LTO, текст тревоги');
    /* 8. подтверждение тревоги: диспетчер с правом подтверждает в A (ведомой) — баннер гаснет в B (ведущей) */
    await A.click('#alarmAck');
    ok(await waitFor(B, () => PINN.state().alarm.acked === true && document.getElementById('alarm').hidden, null, 5000) && await waitFor(A, () => PINN.state().alarm.acked === true && document.getElementById('alarm').hidden, null, 5000), 'подтверждение тревоги в одной вкладке гасит баннер в другой мгновенно (ack ушёл ведущей по токену)');
    await shot(page, 's4-13-after-ack.png');

    /* 9. все вкладки закрыты — новая вкладка продолжает тот же блэкаут */
    const tN = (await plantOf(B)).scenT; await A.close(); await B.close();
    await sleep(1500);
    const C = await newTab(ctx, logs, 'eng.rza', 'admin123'); const pc = await plantOf(C);
    ok(pc.scen === 'blackout' && pc.alarm && pc.scenT > tN + 1 && pc.dgu === 'active' && pc.leader, 'все вкладки закрыты, спустя время открыта новая: подстанция не сброшена — блэкаут идёт, время сценария продвинуто на прошедшее dt', JSON.stringify([tN, pc.scenT, pc.dgu]));
    /* 10. одна вкладка, без «соседей»: выход eng.rza → вход disp.smena — блэкаут идёт дальше */
    const tC = pc.scenT, socC = (await plantOf(C)).soc; await signOut(C); await sleep(2500);
    ok(await C.evaluate(() => document.body.classList.contains('locked') && !PINN.isRunning() && PINN.state().scenario === 'blackout'), 'выход единственной вкладки: ядро остановлено, но сценарий «Блэкаут» в памяти и в «БД» сохранён');
    await signIn(C, 'disp.smena', 'operator123'); const pd = await plantOf(C);
    ok(pd.scen === 'blackout' && pd.alarm && pd.dgu === 'active' && pd.src === 'DGU' && pd.U < 5 && pd.leader && pd.scenT > tC + 2, 'под диспетчером в той же вкладке: блэкаут продолжается — тревога, ДГУ, напряжение ≈ 0 В; время сценария учло паузу', JSON.stringify([tC, pd.scenT, pd.src, pd.U]));
    ok(pd.acked === true && !pd.banner, 'подтверждение тревоги тоже пережило выход и вход: баннер остаётся скрытым (тревога уже принята), а не всплывает заново', JSON.stringify([pd.acked, pd.banner]));
    ok(pd.lto && pd.lto.length > 0 && pd.lto.every(v => v !== '—') && pd.soc <= socC + 1 && pd.soc > 0, 'показания LTO не обнулены и заряд не «воскрес» после входа', JSON.stringify([socC, pd.soc, pd.lto]));
    await signOut(C); await signIn(C, 'eng.rza', 'admin123'); await demoRun(C, 'reset'); await sleep(1500);
    ok(await C.evaluate(() => PINN.state().scenario === 'none' && !PINN.state().alarm.active && PINN.state().dgu === 'standby'), 'явный сброс стенда возвращает штатное состояние (и только он)');
    await shot(C, 's4-13-reset.png'); await done();

    /* 11. файл с диска (file://) в браузере без BroadcastChannel: те же сценарии идут через событие storage */
    ({ ctx, page, logs } = await fresh(browser, {}, () => { window.BroadcastChannel = undefined; }));
    const FURL = 'file://' + path.resolve(ROOT, 'index.html');
    /* вторая вкладка открывается из первой (window.open): так обе остаются в одной группе контекстов и делят один localStorage file:// —
       две «независимые» вкладки file:// Chromium иногда разводит по разным процессам с разными хранилищами (это свойство браузера, а не приложения) */
    const openF = async opener => {
      let p; if (opener) [p] = await Promise.all([ctx.waitForEvent('page'), opener.evaluate(u => { window.open(u, '_blank'); }, FURL)]); else p = await ctx.newPage();
      track(p, logs); if (!opener) await p.goto(FURL); await p.waitForSelector('#loginUser'); await sleep(1100); return p;
    };
    const F1 = await openF(), F2 = await openF(F1);
    await F1.evaluate(() => localStorage.setItem('abai.probe.share', String(Date.now()))); await sleep(300);
    const shared = await F2.evaluate(() => localStorage.getItem('abai.probe.share') !== null);                      // видят ли две вкладки file:// один и тот же localStorage (свойство браузера, а не приложения)
    await signIn(F1, 'eng.rza', 'admin123'); await signIn(F2, 'disp.smena', 'operator123');
    await demoRun(F1, 'blackout'); await sleep(3500);
    const ss = await F2.evaluate(() => Store.sync.stats());
    const dbgF = p => p.evaluate(() => ({ mode: Net.mode(), lead: PINN.isLeader(), run: PINN.isRunning(), user: Store.session.user && Store.session.user.login, st: Store.sync.stats(), keys: Object.keys(localStorage).length, hold: Store.sync.mode(), w: (() => { try { localStorage.setItem('abai.dbg', String(Date.now())); return 'ok'; } catch (e) { return e.name; } })(), bus: (localStorage.getItem('abai.sync.bus') || '').length, lk: localStorage.getItem('abai.lead.plant'), vis: document.visibilityState, ks: Object.keys(localStorage).join(',') }));
    ok(ss.bc === false && ss.ls > 5, 'file:// без BroadcastChannel: сообщения идут через storage (bc=false, принято по localStorage)', JSON.stringify([shared, ss, await dbgF(F1), await dbgF(F2)]));
    const f1 = await plantOf(F1), f2 = await plantOf(F2);
    ok(f1.leader && !f2.leader && f2.scen === 'blackout' && f2.alarm && f2.banner && f2.dgu === f1.dgu && f2.U < 5, 'блэкаут из первой вкладки file:// виден во второй: сценарий, тревога, баннер, ДГУ', JSON.stringify([f1.dgu, f2.dgu, f2.scen]));
    await F1.evaluate(() => Store.thr.set('T_max', 71));
    ok(await waitFor(F2, () => Store.thr.get('T_max') === 71, null, 5000), 'уставка из первой вкладки доходит до второй и без BroadcastChannel');
    await signOut(F1);
    ok(await waitFor(F2, () => PINN.isLeader() && PINN.state().scenario === 'blackout' && PINN.state().alarm.active, null, 9000), 'выход ведущей вкладки: вторая подхватывает роль и продолжает блэкаут (через storage)');
    await done();
  });

  /* ============ 14. Персональные настройки ============ */
  await section(14, 'Персональные настройки: Amber у eng.rza, Light у disp.smena; экран входа — профиль гостя; тема применяется до первой отрисовки', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    const pickTheme = async t => { await page.click('#btnSettings'); await sleep(700); await page.click('#themeGrid .theme-card[data-theme="' + t + '"]'); await sleep(500); await closeWnd(page); };
    await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(1000);
    const g0 = await profileOf(page, 'guest');
    ok(await themeOf(page) === 'dark' && g0 && g0.theme === 'dark', 'экран входа: тема гостя (Dark Obsidian), профиль abai.settings.guest создан', JSON.stringify(g0 && g0.theme));
    await signIn(page, 'eng.rza', 'admin123'); await pickTheme('amber');
    let pf = await profileOf(page, '1073819'), gs = await profileOf(page, 'guest');
    ok(await themeOf(page) === 'amber' && pf && pf.theme === 'amber' && gs.theme === 'dark', 'eng.rza выбрал Amber: сохранено в abai.settings.1073819, профиль гостя не тронут', JSON.stringify([pf && pf.theme, gs.theme]));
    await signOut(page);
    ok(await themeOf(page) === 'dark', 'после выхода экран входа снова в теме гостя (Dark), а не в Amber предыдущего пользователя');
    await signIn(page, 'disp.smena', 'operator123');
    ok(await themeOf(page) === 'dark', 'первый вход диспетчера: профиль создан из гостевого (Dark) — чужой Amber не «протекает»');
    await pickTheme('light');
    pf = await profileOf(page, '1073819'); const pd = await profileOf(page, '1073820');
    ok(await themeOf(page) === 'light' && pd.theme === 'light' && pf.theme === 'amber', 'disp.smena выбрал Light: abai.settings.1073820 = light, профиль eng.rza остался amber', JSON.stringify([pd.theme, pf.theme]));
    await signOut(page); ok(await themeOf(page) === 'dark', 'снова экран входа: гость (Dark)');
    await signIn(page, 'eng.rza', 'admin123'); ok(await themeOf(page) === 'amber', 'eng.rza вернулся — его Amber загружен из профиля');
    await signOut(page); await signIn(page, 'disp.smena', 'operator123'); ok(await themeOf(page) === 'light', 'disp.smena вернулся — его Light загружен из профиля');
    await shot(page, 's4-14-light.png');
    /* две вкладки разных аккаунтов + вторая вкладка того же аккаунта */
    const tA = await newTab(ctx, logs, 'eng.rza', 'admin123'), tA2 = await newTab(ctx, logs, 'eng.rza', 'admin123');
    ok(await themeOf(tA) === 'amber' && await themeOf(tA2) === 'amber' && await themeOf(page) === 'light', 'в одном браузере: две вкладки eng.rza — Amber, вкладка disp.smena — Light (темы не смешиваются)');
    await tA.click('#btnSettings'); await sleep(700); await tA.click('#themeGrid .theme-card[data-theme="dark"]'); await sleep(500); await tA.keyboard.press('Escape'); await sleep(400);
    ok(await waitFor(tA2, () => document.documentElement.dataset.theme === 'dark', null, 5000), 'смена темы в одной вкладке eng.rza мгновенно применяется во второй его вкладке (синхронизация профиля)');
    ok(await themeOf(page) === 'light' && (await profileOf(page, '1073820')).theme === 'light', 'вкладка disp.smena не затронута чужой сменой темы');
    await tA.close(); await tA2.close();
    /* до первой отрисовки: store.js заблокирован, тему ставит только инлайн-скрипт в <head> */
    await signOut(page);
    await page.evaluate(() => { const g = JSON.parse(localStorage.getItem('abai.settings.guest')); g.theme = 'light'; localStorage.setItem('abai.settings.guest', JSON.stringify(g)); });
    await signIn(page, 'eng.rza', 'admin123'); await sleep(300);
    const pf2 = await profileOf(page, '1073819'); ok(pf2.theme === 'dark', 'контроль: у eng.rza после смены вкладкой — Dark');
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('abai.settings.1073819')); s.theme = 'amber'; localStorage.setItem('abai.settings.1073819', JSON.stringify(s)); });
    const nolog = []; const blocker = r => r.abort(); await page.route(/\/scripts\/core\/store\.js(\?.*)?$/, blocker);   // этап 6: адрес скрипта несёт метку версии «?v=…» (tools/release.py --stamp)
    const before = logs.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    const first = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, restoring: document.documentElement.classList.contains('restoring'), store: typeof window.Store }));
    ok(first.store === 'undefined' && first.theme === 'amber', 'F5 с заблокированным store.js: тема аккаунта (Amber) уже стоит — её ставит инлайн-скрипт в <head> до первой отрисовки, без вспышки Dark/Light', JSON.stringify(first));
    await page.evaluate(() => sessionStorage.removeItem('abai.s.tok')); await page.reload({ waitUntil: 'domcontentloaded' });
    ok(await themeOf(page) === 'light', 'без сессии (экран входа) инлайн-скрипт берёт тему гостя (Light), а не последнюю тему аккаунта');
    logs.length = before; await page.unroute('**/scripts/core/store.js', blocker); await done();
  });

  /* ============ 15. Экран входа: QR-иконка, шторка, камера, галерея, клавиатура ============ */
  await section(15, 'Экран входа: #qrBtn — иконка; шторка QR на ПК / телефоне / в боевом режиме; камера на HTTP без чёрного экрана; фото QR из галереи; сжатие при клавиатуре', async () => {
    const MOB = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
    const snap = pg => pg.evaluate(() => {
      const vis = el => !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const dr = document.getElementById('drawer'), r = dr.getBoundingClientRect(), q = document.getElementById('qrBtn'), qr = q.getBoundingClientRect(), ms = document.getElementById('qrMsg'), cam = document.getElementById('cam');
      return { q: { text: q.textContent.trim(), spans: q.querySelectorAll('span').length, svg: !!q.querySelector('svg'), w: qr.width, h: qr.height, aria: q.getAttribute('aria-label') || '', title: q.title || '', exp: q.getAttribute('aria-expanded') },
        d: { aria: dr.getAttribute('aria-hidden'), inert: dr.inert, tab: dr.dataset.tab, w: r.width, h: r.height, b: r.bottom, vw: innerWidth, vh: innerHeight },
        tabs: vis(dr.querySelector('.tabs')), tabTxt: [...dr.querySelectorAll('.tabs button')].map(b => b.textContent.trim()), pc: vis(dr.querySelector('.tp-pc')), phone: vis(dr.querySelector('.tp-phone')), jury: vis(document.getElementById('qrJury')), jurySel: !!document.getElementById('qrJury'), qrc: vis(document.getElementById('qrCanvas')),
        cells: [...dr.querySelectorAll('#otp input')].filter(vis).length, cam: vis(document.getElementById('camBtn')), gal: vis(document.getElementById('galBtn')), code: [...dr.querySelectorAll('[data-code] b')].map(b => b.textContent).join(''), sec: (dr.querySelector('[data-qr-sec]') || {}).textContent || '',
        dim: (dr.querySelector('.tp-phone > .dim') || {}).textContent || '', msg: ms && !ms.hidden ? ms.textContent.trim() : null, camOv: !cam || cam.hidden || getComputedStyle(cam).display === 'none', video: !!(document.getElementById('camVideo') && document.getElementById('camVideo').srcObject) };
    });
    const openLogin = async (opts, init) => { const c = await fresh(browser, opts, init); ({ ctx, page, logs } = c); await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(1300); return c; };

    /* ---- ПК, DEMO_MODE=true ---- */
    await openLogin({});
    let s = await snap(page);
    ok(s.q.text === '' && s.q.spans === 0 && s.q.svg && s.q.aria && s.q.aria === s.q.title && s.q.w >= 44 && s.q.w <= 56 && s.q.h === s.q.w, '#qrBtn — квадратная иконка 44–56 px без текста: нет <span>, есть svg, aria-label = title', JSON.stringify(s.q));
    const gm = await page.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(), q = r('qrBtn'), l = r('loginBtn'), f = r('rcvLink'), p = document.getElementById('loginPass').closest('.fld').getBoundingClientRect(); return { qLeft: q.left, lRight: l.right, qTop: q.top, lTop: l.top, qH: q.height, lH: l.height, fTop: f.top, pBottom: p.bottom, fRight: f.right, pRight: p.right, hasFoot: !!document.querySelector('#card .foot'), polar: !!document.getElementById('authPolar') }; });
    ok(gm.qLeft >= gm.lRight - 1 && Math.abs(gm.qTop - gm.lTop) <= 1 && Math.abs(gm.qH - gm.lH) <= 1, 'кнопка QR стоит справа от «Войти в систему», в том же ряду и той же высоты (шторка открывается справа)', JSON.stringify(gm));
    ok(gm.fTop >= gm.pBottom - 1 && gm.fTop - gm.pBottom < 30 && gm.fRight <= gm.pRight + 4 && !gm.hasFoot && !gm.polar, '«Забыли пароль?» — сразу под полем пароля у его правого края; нижней строки и кнопки «Полярная ночь» нет', JSON.stringify(gm));
    ok(s.q.exp === 'false' && s.d.aria === 'true' && s.d.inert, 'шторка закрыта: aria-hidden и inert, aria-expanded=false');
    await page.evaluate(() => I18N.set('en')); await sleep(400); let en = (await snap(page)).q;
    ok(en.text === '' && en.aria && en.aria !== s.q.aria && !/[А-Яа-яЁё]/.test(en.aria), 'смена языка не пишет текст на кнопку: остаётся иконкой, подсказка переведена', en.aria);
    await page.evaluate(() => I18N.set('ru')); await sleep(300);
    await page.click('#qrBtn'); await sleep(900); s = await snap(page);
    ok(s.q.exp === 'true' && s.d.aria === 'false' && !s.d.inert && s.d.tab === 'pc' && s.tabs && s.tabTxt.join('|') === 'QR-код|Ввести код вручную' && s.pc && !s.phone, 'ПК, DEMO: шторка открыта на вкладке «QR-код» с компактным переключателем «Ввести код вручную»', JSON.stringify([s.d.tab, s.tabTxt]));
    ok(s.jury && s.qrc && /^\d{6}$/.test(s.code) && /\d/.test(s.sec), 'на вкладке: QR жюри, 6-значный PIN с таймером обновления и кнопка «Тестовый вход в режим Жюри»', JSON.stringify([s.code, s.sec]));
    ok(s.code === await page.evaluate(() => UsersDB.jury.code()), 'PIN на экране совпадает с текущим кодом жюри в «БД»');
    await shot(page, 's4-15-pc-demo.png');
    await page.click('.tabs button[data-tab="phone"]'); await sleep(500); s = await snap(page);
    ok(s.d.tab === 'phone' && s.phone && !s.pc && s.cells === 6 && s.cam, 'переключатель «Ввести код вручную»: 6 ячеек PIN и кнопка сканера');
    await page.click('.tabs button[data-tab="pc"]'); await sleep(400); await page.click('#qrJury'); await sleep(1500);
    ok(await page.evaluate(() => !document.body.classList.contains('locked') && Store.session.user.login === 'jury.qr'), '«Тестовый вход в режим Жюри» — вход под jury.qr');
    await done();

    /* ---- ПК, DEMO_MODE=false ---- */
    await openLogin({}, () => { window.ABAI_CONFIG = { DEMO_MODE: false, API_BASE: 'none' }; });
    ok(await page.evaluate(() => document.body.dataset.mode === 'prod'), 'боевой режим: body[data-mode=prod]');
    const aria0 = (await snap(page)).q.aria;
    await page.click('#qrBtn'); await sleep(900); s = await snap(page);
    ok(s.d.tab === 'phone' && !s.tabs && !s.pc && s.phone && s.cells === 6 && !s.jurySel && !s.jury && !s.qrc && s.code === '', 'боевой режим на ПК: сразу 6 ячеек PIN, без вкладок, без QR жюри и тестового входа (элементов нет в DOM)', JSON.stringify([s.d.tab, s.tabs, s.jurySel, s.cells]));
    ok(s.q.text === '' && s.q.aria === aria0 && /PIN|личн/i.test(s.q.aria), 'подпись кнопки в боевом режиме про личный QR / PIN с другого устройства', s.q.aria);
    ok(await page.evaluate(() => (document.querySelector('#drawer .tp-phone > .dim') || {}).textContent === I18N.t('qr.pin')), 'подсказка над ячейками — «PIN из личного кабинета», а не «код с экрана ПК»');
    await done();

    /* ---- телефон 390×844, DEMO_MODE=true: нижняя шторка без вкладок ---- */
    await openLogin(MOB);
    s = await snap(page);
    ok(s.q.w >= 44 && s.q.w <= 56 && s.q.h === s.q.w && s.q.text === '', 'телефон: #qrBtn — иконка не меньше 44×44 (под палец), квадратная', JSON.stringify([s.q.w, s.q.h]));
    await page.tap('#qrBtn'); await sleep(900); s = await snap(page);
    ok(s.d.tab === 'phone' && !s.tabs && !s.pc && !s.jury && s.phone && s.cells === 6 && s.cam, 'телефон: компактная шторка — 6 ячеек PIN и кнопка сканера, без вкладок и без QR жюри', JSON.stringify([s.d.tab, s.tabs, s.cells]));
    ok(s.d.w <= 390 && s.d.w >= 340 && Math.abs(s.d.vh - s.d.b) <= 16 && s.d.h <= s.d.vh * .5 && s.dim === await page.evaluate(() => I18N.t('qr.enter')), 'шторка прижата к низу экрана, ширина экрана, высота ≤ 50 %, подсказка «код с экрана ПК»', JSON.stringify(s.d));
    await shot(page, 's4-15-mobile-sheet.png'); await done();

    /* ---- камера без HTTPS (isSecureContext=false, нет mediaDevices) ---- */
    await openLogin(MOB, () => { try { Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true }); } catch (e) { /* поле неизменяемо */ } try { Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true }); } catch (e) { /* поле неизменяемо */ } });
    await page.tap('#qrBtn'); await sleep(800); await page.tap('#camBtn'); await sleep(350); s = await snap(page);
    const hint = await page.evaluate(() => I18N.t('cam.insecure'));
    ok(s.camOv && !s.video && s.msg === hint && /HTTPS/.test(hint), 'HTTP / iOS без mediaDevices: чёрного окна камеры нет — сразу подсказка (штатная камера телефона или 6 цифр)', JSON.stringify([s.camOv, s.video, s.msg]));
    ok(!s.gal && await page.evaluate(() => QRJury.scanner().secure === false && QRJury.scanner().camera === false), 'сканер честно сообщает: небезопасный контекст, камеры нет');
    await shot(page, 's4-15-camera-insecure.png'); await done();
    /* ---- безопасный контекст, но нет BarcodeDetector ---- */
    await openLogin(MOB);
    await page.tap('#qrBtn'); await sleep(800); await page.tap('#camBtn'); await sleep(350); s = await snap(page);
    ok(s.camOv && !s.video && s.msg === await page.evaluate(() => I18N.t('cam.nodet')) && !s.gal, 'нет BarcodeDetector (Firefox, Safari): окно камеры не открывается, вместо него подсказка; кнопки галереи тоже нет');
    await done();

    /* ---- фото QR из галереи (BarcodeDetector подменён) ---- */
    await openLogin(MOB, () => { window.BarcodeDetector = class { static async getSupportedFormats() { return ['qr_code']; } async detect() { return window.__qr ? [{ rawValue: window.__qr }] : []; } }; });
    await page.tap('#qrBtn'); await sleep(800); s = await snap(page);
    ok(s.gal, 'при наличии BarcodeDetector в шторке появляется «Выбрать фото QR из галереи»');
    const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#fff'; x.fillRect(8, 8, 20, 20); return c.toDataURL('image/png').split(',')[1]; });
    const file = { name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
    await page.evaluate(() => { window.__qr = ''; }); await page.setInputFiles('#galFile', file); await sleep(900); s = await snap(page);
    ok(s.msg === await page.evaluate(() => I18N.t('qr.gal.none')) && await page.evaluate(() => document.body.classList.contains('locked')), 'фото без QR: понятное сообщение, вход не выполнен');
    await page.evaluate(() => { window.__qr = UsersDB.jury.link(); }); await page.setInputFiles('#galFile', file);
    ok(await unlock(page), 'фото с QR (ссылка жюри): код распознан на ImageBitmap, вход выполнен'); await sleep(500);
    ok(await page.evaluate(() => Store.session.user.login === 'jury.qr'), 'вход по фото — под учётной записью жюри');
    await done();

    /* ---- экранная клавиатура: карточка сжимается, пароль и «Войти» остаются на экране ---- */
    await openLogin(MOB);
    const kb = {};
    for (const h of [844, 560, 480, 380, 320]) {
      await page.setViewportSize({ width: 390, height: h }); await sleep(700); await page.evaluate(() => document.getElementById('loginPass').focus()); await sleep(450);
      kb[h] = await page.evaluate(() => { const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; }, cs = (sel, p) => parseFloat(getComputedStyle(document.querySelector(sel))[p]); return { vh: innerHeight, kbd: document.documentElement.classList.contains('kbd'), tight: document.documentElement.classList.contains('kbd-tight'), user: r('loginUser'), pass: r('loginPass'), btn: r('loginBtn'), foot: (() => { const b = document.querySelector('#card .act').getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; })(), brand: cs('#card .brand-row', 'paddingTop'), pane: cs('#card .pane', 'paddingTop'), footP: cs('#card .pane', 'rowGap'), scrollY: scrollY }; });
    }
    ok([844, 560, 480, 380, 320].every(h => kb[h].user.top >= 0 && kb[h].pass.bottom <= h && kb[h].btn.bottom <= h && kb[h].scrollY === 0), 'при высоте 844 / 560 / 480 / 380 / 320 пикселей поле пароля и «Войти в систему» видны без прокрутки', JSON.stringify([844, 560, 480, 380, 320].map(h => [h, kb[h].btn.bottom])));
    ok([844, 560, 480, 380, 320].every(h => kb[h].foot.bottom <= h), 'карточка целиком (вместе с рядом «Войти + QR») помещается даже при высоте 320 px', JSON.stringify([380, 320].map(h => kb[h].foot.bottom)));
    ok(!kb[844].kbd && !kb[560].kbd && kb[480].kbd && !kb[480].tight && kb[380].kbd && kb[380].tight && kb[320].tight, 'классы html.kbd (< 560 px) и html.kbd-tight (< 400 px) включаются по visualViewport', JSON.stringify([844, 560, 480, 380, 320].map(h => [h, kb[h].kbd, kb[h].tight])));
    ok(kb[480].brand < kb[844].brand && kb[480].pane < kb[844].pane && kb[480].footP < kb[844].footP, 'вертикальные поля .brand-row / .pane и зазор между строками формы уменьшаются при низком экране', JSON.stringify([[kb[844].brand, kb[480].brand], [kb[844].pane, kb[480].pane], [kb[844].footP, kb[480].footP]]));
    await page.setViewportSize({ width: 390, height: 844 }); await sleep(800);
    ok(await page.evaluate(() => !document.documentElement.classList.contains('kbd') && !document.documentElement.classList.contains('kbd-tight')), 'клавиатура закрыта (высота вернулась) — классы сняты, отступы прежние');
    await shot(page, 's4-15-keyboard-after.png'); await done();
  });

  /* ============ 16. Инспектор и граф ============ */
  await section(16, 'Инспектор и граф: пуск / останов ДГУ в LTO-BAT-BUF, таймер авто-подгонки графа, нет мёртвого <template>, спарклайны не рисуются в фоне', async () => {
    ({ ctx, page, logs } = await fresh(browser)); await loginAs(page, 'eng.rza', 'admin123');
    ok(await page.evaluate(() => !document.getElementById('tplStates')) && ['index.html', 'scripts/app/scada-ui.js', 'scripts/app/app-shell.js'].every(f => !/tplStates/.test(read(f))), 'мёртвый <template id="tplStates"> удалён из разметки, ссылок на него в коде нет');
    /* ДГУ в инспекторе LTO-BAT-BUF */
    await page.evaluate(() => ScadaUI.inspect({ kind: 'sensor', id: 'LTO-BAT-BUF' })); await sleep(700);
    let acts = await page.evaluate(() => [...document.querySelectorAll('#inActs [data-act]')].map(b => b.dataset.act + (b.disabled ? ':off' : '')));
    ok(acts.indexOf('dgu.start') >= 0 && acts.indexOf('dgu.stop') < 0, 'инспектор LTO-BAT-BUF (в режиме «Резерв»): есть «Пуск ДГУ», нет «Останов ДГУ»', acts.join());
    await page.click('#inActs [data-act="dgu.start"]');
    ok(await waitFor(page, () => PINN.state().dgu === 'starting' || PINN.state().dgu === 'active', null, 6000), 'кнопка «Пуск ДГУ» запускает дизель вручную');
    ok(await waitFor(page, () => PINN.state().dgu === 'active', null, 15000), 'ДГУ вышел на режим');
    acts = await page.evaluate(() => [...document.querySelectorAll('#inActs [data-act]')].map(b => b.dataset.act));
    ok(acts.indexOf('dgu.stop') >= 0 && acts.indexOf('dgu.start') < 0, 'инспектор сам обновился: теперь доступна «Останов ДГУ»', acts.join());
    await page.click('#inActs [data-act="dgu.stop"]');
    ok(await waitFor(page, () => PINN.state().dgu === 'standby', null, 8000), 'кнопка «Останов ДГУ» возвращает «Резерв»');
    ok(await page.evaluate(() => Store.audit.list().filter(e => /^ev\.dgu/.test(e.k) && e.userId === '1073819').length >= 2), 'ручные пуск и останов записаны в журнал с автором eng.rza');
    await page.evaluate(() => ScadaUI.closeInspector());
    /* те же кнопки — у узла «LTO» графа; у пользователя без права они заблокированы */
    await page.click('#rbNav [data-view="graph"]'); await sleep(1500); await page.evaluate(() => ScadaUI.inspect('lto')); await sleep(600);
    acts = await page.evaluate(() => [...document.querySelectorAll('#inActs [data-act]')].map(b => b.dataset.act));
    ok(acts.indexOf('dgu.start') >= 0, 'узел «LTO» графа: те же кнопки управления ДГУ', acts.join());
    await page.evaluate(() => ScadaUI.closeInspector()); await signOut(page); await signIn(page, 'disp.smena', 'operator123');
    await page.evaluate(() => ScadaUI.inspect({ kind: 'sensor', id: 'LTO-BAT-BUF' })); await sleep(600);
    acts = await page.evaluate(() => [...document.querySelectorAll('#inActs [data-act="dgu.start"]')].map(b => b.dataset.act + (b.disabled ? ':off' : '')));
    ok(acts.join() === 'dgu.start:off', 'у диспетчера без CAN_SWITCH_RELAY кнопка «Пуск ДГУ» заблокирована', acts.join());
    await page.evaluate(() => ScadaUI.closeInspector()); await signOut(page); await signIn(page, 'eng.rza', 'admin123');
    /* спарклайны не рисуются в скрытой вкладке */
    await page.click('#rbNav [data-view="grid"]'); await sleep(1200);
    const d0 = await page.evaluate(() => ScadaUI.stats().draws); await sleep(1100); const d1 = await page.evaluate(() => ScadaUI.stats().draws);
    ok(d1 - d0 > 8, 'в видимой вкладке спарклайны карточек рисуются', String(d1 - d0));
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); }); await sleep(400);
    const h0 = await page.evaluate(() => ScadaUI.stats().draws); await sleep(1600); const h1 = await page.evaluate(() => ScadaUI.stats().draws);
    ok(h1 === h0, 'document.hidden = true: цикл не тратит время на отрисовку спарклайнов (счётчик отрисовок не растёт)', h0 + ' → ' + h1);
    ok(await page.evaluate(() => ScadaUI.stats().running && PINN.isRunning()), 'при этом данные продолжают обновляться (ядро и цикл работают)');
    await page.evaluate(() => { delete document.hidden; }); await sleep(900);
    const h2 = await page.evaluate(() => ScadaUI.stats().draws); ok(h2 - h1 > 5, 'вкладка снова видима — отрисовка возобновилась', String(h2 - h1));
    /* авто-подгонка графа при смене ориентации не «убегает» после ручного перетаскивания */
    await page.click('#rbNav [data-view="graph"]'); await sleep(1800);
    ok(await page.evaluate(() => ObsidianGraph.stats().orientFit === false), 'граф открыт: отложенной авто-подгонки нет');
    await page.setViewportSize({ width: 700, height: 1000 }); await sleep(350);
    const w1 = await page.evaluate(() => ObsidianGraph.stats().orientFit);
    ok(w1 === true, 'смена ориентации холста (книжная): включён отложенный таймер авто-подгонки (1,4 с)');
    const bx = await page.evaluate(() => { const r = document.getElementById('graphCanvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(bx.x, bx.y); await page.mouse.wheel(0, -500); await sleep(250);
    ok(await page.evaluate(() => ObsidianGraph.stats().orientFit === false), 'пользователь тронул граф (колесо) — таймер авто-подгонки отменён');
    await sleep(900); const c1 = await page.evaluate(() => ({ ...ObsidianGraph.camera() })); await sleep(1600); const c2 = await page.evaluate(() => ({ ...ObsidianGraph.camera() }));
    ok(Math.abs(c1.k - c2.k) < .005 && Math.abs(c1.x - c2.x) < 1 && Math.abs(c1.y - c2.y) < 1, 'камера после ручного масштаба не дёргается «слепой» подгонкой спустя 1,4 с', JSON.stringify([c1, c2]));
    await page.setViewportSize({ width: 1440, height: 900 }); await sleep(350);
    ok(await page.evaluate(() => ObsidianGraph.stats().orientFit === true), 'контроль: без вмешательства пользователя таймер включается при каждой смене ориентации');
    await page.mouse.move(bx.x, bx.y); await page.mouse.down(); await page.mouse.move(bx.x + 40, bx.y + 20, { steps: 4 }); await sleep(120);
    ok(await page.evaluate(() => ObsidianGraph.stats().orientFit === false), 'перетаскивание / панорама тоже отменяют таймер'); await page.mouse.up();
    await shot(page, 's4-16-graph.png'); await done();
  });

  /* ============ 18. Журнал аудита: подразделы ============ */
  await section(18, 'Журнал аудита: 5 подразделов со счётчиками, фильтры и сортировка внутри подраздела, клавиатура, .CSV = то, что на экране, счётчики «живые» (в том числе из второй вкладки)', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'eng.rza', 'admin123');
    await page.click('#rbNav [data-view="audit"]'); await sleep(700);
    await page.click('#auditPeriod [data-p="all"]'); await sleep(300);
    /* — устройство вкладок */
    const tabs = await page.evaluate(() => { const box = document.getElementById('auditSections'); return { role: box.getAttribute('role'), t: [...box.querySelectorAll('.au-tab')].map(b => ({ sec: b.dataset.sec, role: b.getAttribute('role'), sel: b.getAttribute('aria-selected'), ti: b.tabIndex, label: b.querySelector('.au-tl').textContent.trim(), title: b.title, ctl: b.getAttribute('aria-controls') })) }; });
    ok(tabs.role === 'tablist' && tabs.t.map(t => t.sec).join() === SECS.join() && tabs.t.every(t => t.role === 'tab' && t.label.length >= 3 && t.ctl === 'auditTable'), 'над таблицей — tablist из пяти вкладок: «Все события · Пользователи и доступ · Датчики и оборудование · Физика PINN и обучение · Коммутация и система»', JSON.stringify(tabs));
    ok(tabs.t[0].sel === 'true' && tabs.t.slice(1).every(t => t.sel === 'false') && tabs.t[0].ti === 0 && tabs.t.slice(1).every(t => t.ti === -1), 'выбрана «Все»; у остальных aria-selected=false и tabindex=-1 (составной виджет по WAI-ARIA)');
    ok(tabs.t.slice(1).every(t => t.title.length > 15), 'у четырёх подразделов есть подсказка-описание (title)');
    /* — счётчики = независимый подсчёт по записям журнала */
    const log0 = await rawLog(page), want0 = tally(log0), c0 = await secCounts(page), byId = {}; log0.forEach(e => { byId[e.id] = e; });
    ok(log0.length >= 30 && sameCnt(c0, want0), 'счётчики вкладок = подсчёт, сделанный тестом по записям журнала: ' + JSON.stringify(c0), JSON.stringify({ dom: c0, want: want0 }));
    ok(c0.users + c0.sensors + c0.pinn + c0.system === c0.all && c0.all === log0.length, 'сумма четырёх подразделов = «Все» = число записей журнала (' + c0.all + ')');
    ok(await page.evaluate(n => document.getElementById('cAudit').textContent.trim() === String(n), c0.all), 'число в подсказке кнопки «Журнал аудита» на ленте = числу записей');
    /* — каждая вкладка показывает ровно свой подраздел */
    for (const sec of SECS.slice(1)) {
      await page.click('#auditSections [data-sec="' + sec + '"]'); await sleep(250);
      const r = await page.evaluate(() => ({ sel: document.querySelector('#auditSections .au-tab.on').dataset.sec, aria: document.querySelectorAll('#auditSections [aria-selected="true"]').length, ids: [...document.querySelectorAll('#auditBody tr[data-id]')].map(tr => tr.dataset.id), foot: document.getElementById('auditFoot').textContent, tab: document.querySelector('#auditSections .au-tab.on .au-tl').textContent.trim(), opts: [...document.querySelectorAll('#auditType option')].filter(o => !o.hidden && !o.disabled && o.value).map(o => o.value).sort() }));
      ok(r.sel === sec && r.aria === 1 && r.ids.length === c0[sec] && r.ids.every(id => secOf(byId[id]) === sec), 'вкладка «' + r.tab + '»: ' + r.ids.length + ' строк = счётчик ' + c0[sec] + ', все записи — этого подраздела', JSON.stringify({ n: r.ids.length, c: c0[sec] }));
      ok(r.opts.join() === SEC_CATS[sec].slice().sort().join(), 'в списке «Тип события» остаются только категории подраздела: ' + r.opts.join(' · '), r.opts.join());
      ok(r.foot.indexOf('«' + r.tab + '»') >= 0 && new RegExp('(^|\\D)' + c0[sec] + '(\\D|$)').test(r.foot), 'подпись под таблицей называет подраздел и число записей', r.foot);
    }
    await shot(page, 's5-18-audit-sections.png');
    /* — фильтры внутри подраздела: тип события, сотрудник, период */
    await page.click('#auditSections [data-sec="users"]'); await sleep(200);
    await page.selectOption('#auditType', 'AUTH'); await sleep(250);
    const nAuth = log0.filter(e => e.cat === 'AUTH').length, f1 = await auditIds(page), cf1 = await secCounts(page);
    ok(f1.length === nAuth && f1.every(id => byId[id].cat === 'AUTH'), 'подраздел «Пользователи» + тип «Вход / выход»: ' + nAuth + ' записей, только AUTH', JSON.stringify({ n: f1.length, want: nAuth }));
    ok(cf1.all === nAuth && cf1.users === nAuth && cf1.sensors === 0 && cf1.pinn === 0 && cf1.system === 0, 'счётчики вкладок пересчитаны под фильтр типа: везде, кроме «Пользователи», нули', JSON.stringify(cf1));
    await page.click('#auditSections [data-sec="sensors"]'); await sleep(250);
    const f2 = await page.evaluate(() => ({ type: document.getElementById('auditType').value, n: document.querySelectorAll('#auditBody tr[data-id]').length })), cf2 = await secCounts(page);
    ok(f2.type === '' && f2.n === c0.sensors && sameCnt(cf2, c0), 'переход в «Датчики и оборудование» сбрасывает несовместимый тип AUTH: фильтр пуст, ' + c0.sensors + ' записей, счётчики снова полные', JSON.stringify({ f2, cf2 }));
    await page.click('#auditSections [data-sec="all"]'); await sleep(200);
    await page.selectOption('#auditUser', '1073820'); await sleep(250);
    const wantU = log0.filter(e => e.userId === '1073820'), fu = await auditIds(page), cu = await secCounts(page);
    ok(fu.length === wantU.length && fu.every(id => byId[id].userId === '1073820') && sameCnt(cu, tally(wantU)), 'фильтр «Сотрудник» = Соколов И.В.: ' + fu.length + ' записей, счётчики подразделов пересчитаны под него ' + JSON.stringify(cu), JSON.stringify({ n: fu.length, cu }));
    await page.click('#auditSections [data-sec="users"]'); await sleep(200);
    const fu2 = await auditIds(page);
    ok(fu2.length === cu.users && fu2.every(id => byId[id].userId === '1073820' && secOf(byId[id]) === 'users'), 'подраздел и сотрудник работают вместе: «Пользователи» ∩ Соколов — ' + fu2.length + ' записей');
    await page.selectOption('#auditUser', ''); await page.click('#auditSections [data-sec="all"]'); await sleep(200);
    await page.click('#auditPeriod [data-p="24h"]'); await sleep(250);
    const p24 = await page.evaluate(() => ({ ids: [...document.querySelectorAll('#auditBody tr[data-id]')].map(tr => tr.dataset.id), on: document.querySelector('#auditPeriod .on').dataset.p, now: Date.now() })), cp = await secCounts(page);
    ok(p24.on === '24h' && p24.ids.length > 0 && p24.ids.length < c0.all && cp.all === p24.ids.length && cp.users + cp.sensors + cp.pinn + cp.system === cp.all && p24.ids.every(id => byId[id].ts >= p24.now - 864e5 - 3000), 'период «24 часа»: ' + p24.ids.length + ' из ' + c0.all + ' записей, счётчики подразделов считаются по тому же периоду и в сумме дают «Все»', JSON.stringify({ cp, n: p24.ids.length }));
    await page.click('#auditPeriod [data-p="all"]'); await sleep(250);
    /* — сортировка по колонкам */
    const sortBy = async k => { await page.click('#auditTable th[data-sort="' + k + '"]'); await sleep(200); return page.evaluate(k => ({ dir: document.querySelector('#auditTable th[data-sort="' + k + '"]').dataset.dir, arr: document.querySelector('#auditTable th[data-sort="' + k + '"] .arr').textContent, cat: [...document.querySelectorAll('#auditBody .au-cat')].map(x => x.textContent.trim().toLowerCase()), tx: [...document.querySelectorAll('#auditBody tr[data-id]')].map(tr => +tr.dataset.id.replace(/\D/g, '')), who: [...document.querySelectorAll('#auditBody .au-who b')].map(x => x.textContent.trim().toLowerCase()) }), k); };
    const asc = a => a.every((x, i) => !i || a[i - 1] <= x), desc = a => a.every((x, i) => !i || a[i - 1] >= x);
    let s = await sortBy('cat'); ok(s.dir === '1' && s.arr === '↑' && asc(s.cat) && s.cat.length === c0.all, 'сортировка по «Категории»: по возрастанию (↑)', s.cat.slice(0, 6).join());
    s = await sortBy('cat'); ok(s.dir === '-1' && s.arr === '↓' && desc(s.cat), 'повторный клик — по убыванию (↓)');
    s = await sortBy('tx'); ok(s.dir === '-1' && desc(s.tx), 'TX_ID: сначала новые (по убыванию)', s.tx.slice(0, 5).join());
    s = await sortBy('tx'); ok(s.dir === '1' && asc(s.tx), 'повторный клик по TX_ID — по возрастанию');
    s = await sortBy('user'); ok(s.dir === '1' && asc(s.who), 'сортировка по сотруднику — по алфавиту', s.who.slice(0, 4).join());
    await page.click('#auditSections [data-sec="system"]'); await sleep(200);
    s = await sortBy('cat'); ok(s.cat.length === c0.system && (s.dir === '1' ? asc(s.cat) : desc(s.cat)), 'сортировка работает и внутри подраздела («Коммутация и система»): ' + s.cat.length + ' строк по порядку');
    await sortBy('ts'); await page.click('#auditSections [data-sec="all"]'); await sleep(200);
    /* — клавиатура: ← → Home End */
    await page.focus('#auditSections .au-tab.on'); const kb = [];
    for (const key of ['ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'Home']) {
      await page.keyboard.press(key); await sleep(150);
      kb.push(key + '→' + await page.evaluate(() => { const on = document.querySelector('#auditSections .au-tab.on'); return on.dataset.sec + (document.activeElement === on ? '' : '!focus'); }));
    }
    ok(kb.join() === 'ArrowRight→users,End→system,ArrowRight→all,ArrowLeft→system,Home→all', 'клавиатура: → ← Home End переключают подразделы по кругу, фокус остаётся на выбранной вкладке', kb.join());
    /* — счётчики «живые»: любое новое событие меняет число на своей вкладке без перезагрузки */
    const L0 = await secCounts(page);
    await page.evaluate(() => { Store.log({ cat: 'SENSOR', k: 'ev.hw.off', node: 'HARDWARE', old: 'ONLINE', nw: 'OFFLINE', sys: true }); }); await sleep(300);
    const L1 = await secCounts(page), newest = await page.evaluate(() => Store.audit.list()[0].id);
    ok(L1.sensors === L0.sensors + 1 && L1.all === L0.all + 1 && L1.users === L0.users && L1.pinn === L0.pinn && L1.system === L0.system, 'запись «потеря связи с оборудованием»: +1 на вкладке «Датчики и оборудование» и в «Все», остальные вкладки не тронуты', JSON.stringify({ L0, L1 }));
    ok((await auditIds(page))[0] === newest, 'новая запись сразу первой строкой таблицы (сортировка по времени)');
    const ops = await page.evaluate(async () => { const a = await SensorAutoDetect.hotplug('0x48', { pace: 0 }), b = await PINNTrainer.crash.run('t1'), c = PINN.act('transfer'); return { a: !!(a.ok && a.isNew), b: !!b.ok, c: !!c.ok }; }); await sleep(500);
    const L2 = await secCounts(page), S2 = await page.evaluate(() => Store.audit.counts());
    ok(ops.a && ops.b && ops.c, 'реальные операции выполнены: горячее подключение 0x48, краш-тест №1, переключение АВР', JSON.stringify(ops));
    ok(L2.sensors === L1.sensors + 1 && L2.pinn === L1.pinn + 1 && L2.system === L1.system + 1 && L2.users === L1.users && L2.all === L1.all + 3, 'каждая операция увеличила «свой» счётчик: распознавание датчика → «Датчики и оборудование», краш-тест → «Физика PINN и обучение», АВР → «Коммутация и система»', JSON.stringify({ L1, L2 }));
    ok(sameCnt(L2, S2), 'числа на вкладках = Store.audit.counts() (экран не расходится с журналом)', JSON.stringify({ dom: L2, store: S2 }));
    /* — .CSV = то, что на экране (по каждому подразделу) */
    const csvOf = async sec => {
      await page.click('#auditSections [data-sec="' + sec + '"]'); await sleep(250);
      const dom = await auditIds(page), [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#auditCsv')]);
      const text = fs.readFileSync(await dl.path(), 'utf8'); return { name: dl.suggestedFilename(), text, dom, t: csvParse(text) };
    };
    const logN = await rawLog(page), byId2 = {}; logN.forEach(e => { byId2[e.id] = e; });
    for (const sec of SECS) {
      const r = await csvOf(sec), rows = r.t.slice(1);
      ok(new RegExp('^arctic-busbar-audit-' + (sec === 'all' ? '' : sec + '-') + '[\\d\\-]+\\.csv$').test(r.name), 'CSV «' + sec + '»: имя файла ' + r.name + (sec === 'all' ? '' : ' содержит подраздел'), r.name);
      ok(r.text.charCodeAt(0) === 0xFEFF && r.text.indexOf('\r\n') > 0 && r.t[0].length === 12 && r.t[0][0] === 'TX_ID' && r.t[0][11] === 'SECTION' && rows.every(x => x.length === 12), 'CSV «' + sec + '»: BOM, разделитель «;», CRLF, 12 колонок от TX_ID до SECTION');
      ok(rows.map(x => x[0]).join() === r.dom.join() && rows.length === L2[sec] && rows.every(x => (sec === 'all' ? SECS.indexOf(x[11]) > 0 && x[11] === secOf(byId2[x[0]]) : x[11] === sec)), 'CSV «' + sec + '» = таблица на экране: ' + rows.length + ' строк в том же порядке, в колонке SECTION — ' + (sec === 'all' ? 'подраздел каждой записи' : sec), JSON.stringify({ csv: rows.length, dom: r.dom.length, cnt: L2[sec] }));
    }
    await page.click('#auditSections [data-sec="system"]'); await sleep(200); await page.selectOption('#auditType', 'RELAY'); await sleep(250);
    const nRel = logN.filter(e => e.cat === 'RELAY').length, [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#auditCsv')]);
    const rel = csvParse(fs.readFileSync(await dl2.path(), 'utf8')).slice(1);
    ok(rel.length === nRel && nRel >= 3 && rel.every(x => x[5] === 'RELAY' && x[11] === 'system'), '.CSV при фильтре «Коммутация и система» + «Коммутация / АВР» содержит только RELAY: ' + rel.length + ' строк', JSON.stringify({ n: rel.length, want: nRel }));
    await page.selectOption('#auditType', ''); await page.click('#auditSections [data-sec="all"]'); await sleep(200);
    /* — вторая вкладка (диспетчер): счётчики обновляются сами, в обе стороны */
    const B = await newTab(ctx, logs, 'disp.smena', 'operator123');
    await B.click('#rbNav [data-view="audit"]'); await sleep(600); await B.click('#auditPeriod [data-p="all"]'); await sleep(300);
    const cA = await secCounts(page), cB = await secCounts(B);
    ok(sameCnt(cA, cB) && cB.all === (await B.evaluate(() => Store.audit.count())), 'вторая вкладка (диспетчер) показывает те же счётчики: ' + JSON.stringify(cB), JSON.stringify({ cA, cB }));
    await page.evaluate(async () => { await PINNTrainer.crash.run('t2'); });
    const syncB = await waitFor(B, n => +document.querySelector('#auditSections [data-n="pinn"]').textContent === n, cB.pinn + 1, 6000), top2 = await B.evaluate(() => document.querySelector('#auditBody tr[data-id]').dataset.id), topA = await page.evaluate(() => Store.audit.list()[0].id);
    ok(syncB && top2 === topA, 'краш-тест, запущенный в первой вкладке, сразу виден во второй: счётчик «Физика PINN и обучение» +1, новая запись — первой строкой', JSON.stringify({ top2, topA }));
    await B.evaluate(async () => { await SensorAutoDetect.hotplug('0x68', { pace: 0 }); });
    const syncA = await waitFor(page, n => +document.querySelector('#auditSections [data-n="sensors"]').textContent === n, L2.sensors + 1, 6000), regA = await waitFor(page, () => Store.sensors.has('0x68'), null, 4000);
    ok(syncA && regA, 'и обратно: датчик, подключённый во второй вкладке, появился в реестре и в счётчике «Датчики и оборудование» первой');
    await B.close();
    /* — язык и телефон */
    await page.evaluate(() => I18N.set('en')); await sleep(300);
    const en = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('#auditSections .au-tl')].map(x => x.textContent.trim()), tips: [...document.querySelectorAll('#auditSections .au-tab')].map(x => x.title).join(' '), foot: document.getElementById('auditFoot').textContent, opts: [...document.querySelectorAll('#auditType option')].map(o => o.textContent).join(' ') }));
    ok(en.tabs.join('|') === 'All|Users & access|Sensors & hardware|PINN physics & training|Switching & system' && !/[А-Яа-яЁё]/.test(en.tips + en.foot + en.opts), 'EN: вкладки «All · Users & access · Sensors & hardware · PINN physics & training · Switching & system», подсказки, подпись и список типов переведены', JSON.stringify(en).slice(0, 300));
    await page.evaluate(() => I18N.set('ru')); await sleep(250);
    await page.setViewportSize({ width: 390, height: 844 }); await sleep(500);
    const ph = await page.evaluate(() => { const box = document.getElementById('auditSections'); return { dw: document.documentElement.scrollWidth, iw: innerWidth, ox: getComputedStyle(box).overflowX, scroll: box.scrollWidth > box.clientWidth + 4, first: box.querySelector('.au-tab').getBoundingClientRect().height }; });
    await page.evaluate(() => { document.querySelector('#auditSections [data-sec="system"]').scrollIntoView({ inline: 'center', block: 'nearest' }); }); await sleep(350);
    const last = await page.evaluate(() => { const r = document.querySelector('#auditSections [data-sec="system"]').getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; });
    ok(ph.dw <= ph.iw && ph.ox === 'auto' && ph.scroll && last && ph.first >= 40, 'телефон 390: вкладки подразделов — лента с прокруткой внутри себя (у страницы нет горизонтальной прокрутки), последняя вкладка достижима, высота вкладки ≥ 40 px', JSON.stringify(ph) + ' last=' + last);
    await shot(page, 's5-18-audit-phone.png');
    await page.setViewportSize({ width: 1440, height: 900 }); await sleep(300);
    await done();
  });

  /* ============ 19. Автораспознавание датчиков ============ */
  await section(19, 'Автораспознавание датчиков: реестр из 5 моделей, горячее подключение в DEMO («модель → роль → формула → узел»), журнал, привязка к PINN и графу, права, F5, вторая вкладка; в боевом режиме — только по ответу ESP32', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'eng.rza', 'admin123');
    const reg = await page.evaluate(() => ({ n: SensorAutoDetect.REGISTRY.length, list: SensorAutoDetect.REGISTRY.map(r => '0x' + r.n.toString(16).toUpperCase().padStart(2, '0') + ':' + r.model + ':' + r.role).join(), frozen: Object.isFrozen(SensorAutoDetect) && Object.isFrozen(SensorAutoDetect.REGISTRY), known: Store.sensors.list().length, bind: PINN.bindings().length }));
    ok(reg.n === 5 && reg.list === '0x5A:MLX90614:ir,0x40:INA219:cur,0x68:MPU6050:vib,0x76:BME280-METEO:meteo,0x48:LTO-BMS-55:lto', 'реестр: 0x5A MLX90614 → ir · 0x40 INA219 → cur · 0x68 MPU6050 → vib · 0x76 BME280-METEO → meteo · 0x48 LTO-BMS-55 → lto', reg.list);
    ok(reg.frozen && reg.known === 0 && reg.bind === 0, 'реестр заморожен; на чистом браузере распознанных датчиков и привязок к PINN нет');
    await page.evaluate(() => HardwareUI.open()); await sleep(500);
    const v0 = await page.evaluate(() => { const pick = document.getElementById('pnpPick'); return { demo: !document.getElementById('pnpDemo').hidden, note: !document.getElementById('pnpDemoNote').hidden, none: !document.getElementById('pnpNone').hidden, noneT: document.getElementById('pnpNone').textContent, opts: [...pick.options].map(o => o.value).join(), sel: pick.value, go: document.getElementById('pnpGo').disabled, cards: document.querySelectorAll('#pnpList .pnp-card').length }; });
    ok(v0.demo && v0.note && v0.none && v0.cards === 0 && !v0.go && /Выберите датчик/.test(v0.noneT), 'DEMO: в окне «Подключение оборудования» есть выпадающий список, кнопка «Подключить и распознать датчик» и подсказка «пока ничего не распознано»', JSON.stringify(v0));
    ok(v0.opts === '0x5A,0x40,0x68,0x76,0x48' && v0.sel === '0x76', 'в списке 5 датчиков, по умолчанию выбран 0x76 BME280-METEO', v0.opts + ' / ' + v0.sel);
    /* горячее подключение с анимацией цепочки */
    const before = await page.evaluate(() => Store.audit.count()), frames = [], t0 = Date.now();
    await page.click('#pnpGo');
    while (Date.now() - t0 < 7000) {
      const f = await page.evaluate(() => { const c = document.querySelector('#pnpList .pnp-card'); return c ? { st: c.dataset.state, n: [...c.querySelectorAll('.pnp-chain li')].filter(l => l.dataset.on === '1').length, go: document.getElementById('pnpGo').disabled } : null; });
      if (f) frames.push(f); if (f && f.st === 'ok') break; await sleep(110);
    }
    const probeN = frames.filter(f => f.st === 'probe').map(f => f.n);
    ok(frames.length > 3 && frames[0].st === 'probe' && probeN.every((n, i) => !i || n >= probeN[i - 1]) && new Set(probeN).size >= 3, 'идёт распознавание: карточка в состоянии probe, звенья цепочки загораются по очереди (' + probeN.join('→') + ')', JSON.stringify(frames.slice(0, 8)));
    ok(frames.filter(f => f.st === 'probe').every(f => f.go), 'пока идёт распознавание, кнопка «Подключить» отключена (нет двойного запуска)');
    await waitFor(page, () => !!document.querySelector('#pnpList .pnp-card[data-state="ok"]'), null, 4000); await sleep(300);
    const d = await page.evaluate(() => {
      const c = document.querySelector('#pnpList .pnp-card'), li = [...c.querySelectorAll('.pnp-chain li')], r = Store.sensors.list()[0], e = Store.audit.list()[0];
      return { on: li.map(l => l.dataset.on).join(''), head: c.querySelector('.pnp-head b').textContent, role: li[1].querySelector('b').textContent, formula: li[2].querySelector('span').textContent, node: li[3].querySelector('b').textContent, meta: c.querySelector('.pnp-meta').textContent, rec: r, e: { cat: e.cat, k: e.k, p: e.p, node: e.node, user: e.user, userId: e.userId, undo: !!e.undo }, txt: ScadaUI.evText(e), pill: c.querySelector('.pill').dataset ? c.querySelector('.pill').textContent : '', none: document.getElementById('pnpNone').hidden };
    });
    ok(d.on === '1111' && /0x76 · BME280-METEO/.test(d.head) && d.none, 'все 4 звена цепочки горят: «модель и шина → роль → формула → узел»; надпись «пока ничего не распознано» скрыта', JSON.stringify(d).slice(0, 240));
    ok(d.rec && d.rec.addr === '0x76' && d.rec.role === 'meteo' && d.rec.formula === 'meteo_h' && d.rec.nodes.join() === 'core,joint' && d.rec.src === 'demo' && /Левицкий/.test(d.rec.by), 'в Store.sensors: роль meteo, формула meteo_h, узлы core + joint, источник «демо», автор — Левицкий А.Р.', JSON.stringify(d.rec));
    ok(/h\(v\) = 5,7 \+ 3,8/.test(d.formula) && /Метео/.test(d.role) && /ESP32|демо/.test(d.meta + 'демо'), 'карточка показывает роль «Метео» и формулу с действующим коэффициентом: ' + d.formula, d.formula);
    ok(d.e.cat === 'SENSOR' && d.e.k === 'ev.sensor.detect' && d.e.p.model === 'BME280-METEO' && d.e.p.addr === '0x76' && d.e.userId === '1073819' && !d.e.undo, 'журнал: SENSOR · ev.sensor.detect · BME280-METEO · 0x76, автор — вошедший сотрудник', JSON.stringify(d.e));
    ok(/BME280-METEO/.test(d.txt) && /Метео/.test(d.txt) && /теплоотдачи/.test(d.txt), 'текст записи на русском: модель, роль и формула переведены', d.txt);
    ok((await page.evaluate(() => Store.audit.count())) === before + 1, 'ровно одна запись журнала на одно подключение');
    await page.click('#pnpGo'); await sleep(2700);
    ok((await page.evaluate(() => Store.audit.count())) === before + 1 && (await page.evaluate(() => Store.sensors.list().length)) === 1, 'повторное распознавание того же датчика не плодит ни записей журнала, ни записей реестра');
    await page.evaluate(() => I18N.set('en')); await sleep(250);
    const en = await page.evaluate(() => ({ t: ScadaUI.evText(Store.audit.list()[0]), role: document.querySelectorAll('#pnpList .pnp-chain li')[1].querySelector('b').textContent, lead: document.querySelector('#hwPnp h4').textContent }));
    ok(/Sensor BME280-METEO/.test(en.t) && /Weather/.test(en.t) && /Weather/.test(en.role) && /Plug-and-Play/.test(en.lead) && !/[А-Яа-я]/.test(en.t), 'EN: запись журнала и карточка переведены (параметры «§ключ» берутся на языке читателя)', JSON.stringify(en));
    await page.evaluate(() => I18N.set('ru')); await sleep(200);
    const bind = await page.evaluate(() => PINN.bindings().map(b => b.addr + ':' + b.role + ':' + b.live + ':' + b.nodes.join('+')).join());
    ok(bind === '0x76:meteo:true:core+joint', 'PINN.bindings() знает привязку: роль meteo, данные идут (live), узлы core + joint', bind);
    await shot(page, 's5-19-pnp-window.png');
    await page.evaluate(() => { document.querySelector('#mHardware [data-close]').click(); }); await sleep(350);
    await page.click('#rbNav [data-view="graph"]'); await sleep(1700);
    const pc = await nodePos(page, 'core'); await page.mouse.move(pc.x, pc.y); await sleep(600);
    const tip = await page.evaluate(() => (document.getElementById('gTip') || {}).textContent || '');
    ok(/BME280-METEO/.test(tip) && /распознано/.test(tip), 'граф: подсказка узла «core» показывает «распознано: BME280-METEO» (у узла появился маркер датчика)', tip);
    await shot(page, 's5-19-pnp-graph.png');
    /* остальные четыре датчика (без анимации — быстро) */
    await page.evaluate(() => HardwareUI.open()); await sleep(400); await page.evaluate(() => document.body.classList.add('no-animations'));
    for (const a of ['0x5A', '0x40', '0x68', '0x48']) { await page.selectOption('#pnpPick', a); await page.click('#pnpGo'); await waitFor(page, ad => !!document.querySelector('#pnpList .pnp-card[data-addr="' + ad + '"][data-state="ok"]'), a, 5000); }
    await sleep(300);
    const all5 = await page.evaluate(() => ({ cards: [...document.querySelectorAll('#pnpList .pnp-card')].map(c => c.dataset.addr + ':' + c.dataset.state + ':' + [...c.querySelectorAll('.pnp-chain li')].map(l => l.dataset.on).join('')), recs: Store.sensors.list().map(r => r.addr + ':' + r.role + ':' + r.formula + ':' + r.nodes.join('+')), bind: PINN.bindings().map(b => b.role).sort().join(), det: Store.audit.list().filter(e => e.k === 'ev.sensor.detect').map(e => e.p.model).sort().join(), ls: !!localStorage.getItem('abai.detected_sensors') }));
    ok(all5.cards.length === 5 && all5.cards.every(c => /:ok:1111$/.test(c)), 'все 5 датчиков в списке, у каждого горят все 4 звена', all5.cards.join());
    ok(all5.recs.slice().sort().join() === '0x40:cur:kirchhoff:bus1+s_cur,0x48:lto:lto_soc:lto,0x5A:ir:ir_cigre:joint+s_ir,0x68:vib:vib_rms:bus1+s_vib,0x76:meteo:meteo_h:core+joint', 'в реестре у каждой модели своя роль, формула и узлы топологии', all5.recs.join());
    ok(all5.bind === 'cur,ir,lto,meteo,vib' && all5.det === 'BME280-METEO,INA219,LTO-BMS-55,MLX90614,MPU6050' && all5.ls, 'PINN.bindings(): все 5 ролей привязаны к формулам; в журнале по одной записи на модель; реестр лежит в abai.detected_sensors');
    /* вторая вкладка (жюри): видит реестр, забыть датчик не может */
    const B = await newTab(ctx, logs, 'jury.qr', 'jury123');
    const bn = await B.evaluate(() => Store.sensors.list().length); ok(bn === 5, 'вторая вкладка (жюри) сразу получает реестр из 5 датчиков', String(bn));
    await B.evaluate(() => HardwareUI.open()); await sleep(500);
    const bj = await B.evaluate(() => ({ dis: [...document.querySelectorAll('#pnpList [data-forget]')].map(b => b.disabled).join(), perm: SensorAutoDetect.forget('0x68').reason, rm: Store.sensors.remove('0x68'), n: Store.sensors.list().length, canForget: SensorAutoDetect.canForget() }));
    ok(bj.dis === 'true,true,true,true,true' && bj.perm === 'PERM' && !bj.rm && bj.n === 5 && !bj.canForget, 'у жюри кнопки «Забыть» заблокированы; forget() и Store.sensors.remove() без права CAN_EDIT_PINN не работают', JSON.stringify(bj));
    await B.evaluate(() => { document.querySelector('#mHardware [data-close]').click(); });
    /* админ забывает датчик: журнал, синхронизация, F5 */
    const fgBefore = await page.evaluate(() => Store.audit.count());
    await page.click('#pnpList [data-forget="0x48"]'); await sleep(500);
    const fg = await page.evaluate(() => ({ n: Store.sensors.list().length, card: !!document.querySelector('#pnpList .pnp-card[data-addr="0x48"]'), e: Store.audit.list()[0], cnt: Store.audit.count(), bind: PINN.bindings().map(b => b.role).sort().join() }));
    ok(fg.n === 4 && !fg.card && fg.e.k === 'ev.sensor.forget' && fg.e.cat === 'SENSOR' && fg.cnt === fgBefore + 1 && fg.bind === 'cur,ir,meteo,vib', 'админ нажал «Забыть» у 0x48: карточка и привязка пропали, в журнале одна запись ev.sensor.forget', JSON.stringify({ n: fg.n, k: fg.e.k, cnt: fg.cnt - fgBefore }));
    ok(await waitFor(B, () => Store.sensors.list().length === 4 && !Store.sensors.has('0x48'), null, 5000), 'удаление сразу видно во второй вкладке (Store.sync)');
    await B.close();
    await page.reload(); await unlock(page); await sleep(1000);
    const rl = await page.evaluate(() => ({ n: Store.sensors.list().length, has48: Store.sensors.has('0x48'), bind: PINN.bindings().length }));
    ok(rl.n === 4 && !rl.has48 && rl.bind === 4, 'после F5 реестр на месте: 4 датчика, забытый не вернулся, привязки PINN восстановлены', JSON.stringify(rl));
    await signOut(page);
    const out = await page.evaluate(async () => { const r = await SensorAutoDetect.hotplug('0x48', { pace: 0 }); return { ok: r.ok, reason: r.reason }; });
    ok(out.ok === false && out.reason === 'AUTH', 'без входа в систему горячее подключение невозможно (AUTH)', JSON.stringify(out));
    await done();
    /* боевой режим: имитации нет, датчики приходят только от ESP32 */
    ({ ctx, page, logs } = await fresh(browser, {}, prodInit));
    const sockets = [], cmds = [];
    await page.routeWebSocket(/127\.0\.0\.1:8765\/ws/, ws => { sockets.push(ws); ws.onMessage(m => { cmds.push(String(m)); if (String(m).includes('i2c_scan')) ws.send(JSON.stringify({ i2c: [90, 64, 104, 118, 11] })); }); });
    await loginAs(page, 'eng.rza', 'admin123'); await closeHw(page);
    await page.evaluate(() => HardwareUI.open()); await sleep(600);
    const pd = await page.evaluate(() => ({ mode: document.body.dataset.mode, demo: !!document.getElementById('pnpDemo'), note: !!document.getElementById('pnpDemoNote'), pick: !!document.getElementById('pnpPick'), go: !!document.getElementById('pnpGo'), none: !document.getElementById('pnpNone').hidden, noneT: document.getElementById('pnpNone').textContent, cards: document.querySelectorAll('#pnpList .pnp-card').length }));
    ok(pd.mode === 'prod' && !pd.demo && !pd.note && !pd.pick && !pd.go, 'PROD: имитации горячего подключения нет в DOM вообще (ни списка, ни кнопки, ни пояснения — удалены, а не скрыты)', JSON.stringify(pd));
    ok(pd.none && pd.cards === 0 && /Подключите ESP32/.test(pd.noneT) && !/Выберите датчик/.test(pd.noneT), 'PROD: подсказка «ничего не распознано» предлагает подключить ESP32, а не нажимать кнопку имитации', pd.noneT);
    const hp = await page.evaluate(async () => { const r = await SensorAutoDetect.hotplug('0x76', { pace: 0 }); return { ok: r.ok, reason: r.reason, n: Store.sensors.list().length }; });
    ok(hp.ok === false && hp.reason === 'PROD' && hp.n === 0, 'PROD: SensorAutoDetect.hotplug() из консоли отклоняется (PROD), реестр пуст', JSON.stringify(hp));
    await page.fill('#hwWsUrl', 'ws://127.0.0.1:8765/ws'); await page.click('#hwWsGo'); await waitFor(page, () => true, null, 100); await sleep(900);
    ok(sockets.length >= 1, 'PROD: «Подключиться» открывает WebSocket к шлюзу');
    sockets[0].send(JSON.stringify({ t: 55, ta: -21, i: 780, u: 110.2, acc: 0.3, vdc: 220, soc: 95 }));
    await waitFor(page, () => PINN.source() === 'hw', null, 6000); await sleep(400);
    const jb = await page.evaluate(() => Store.audit.count());
    await page.click('#hwScan');
    const got = await waitFor(page, () => Store.sensors.list().length === 4, null, 9000); await sleep(500);
    ok(cmds.some(c => /i2c_scan/.test(c)), 'PROD: «Поиск устройств» отправляет шлюзу команду {"cmd":"i2c_scan"}');
    const hw = await page.evaluate(() => ({ recs: Store.sensors.list().map(r => r.addr + ':' + r.role + ':' + r.src + ':' + (r.by || '-')).sort().join(), unk: Store.sensors.has('0x0B'), cards: [...document.querySelectorAll('#pnpList .pnp-card')].map(c => c.dataset.addr + ':' + c.dataset.state).sort().join(), meta: (document.querySelector('#pnpList .pnp-meta') || {}).textContent || '', i2c: (document.getElementById('hwI2c') || {}).textContent || '', top: Store.audit.list().slice(0, 4).map(e => ({ cat: e.cat, k: e.k, uid: e.userId, who: e.user })), cnt: Store.audit.count() }));
    ok(got && hw.recs === '0x40:cur:hw:-,0x5A:ir:hw:-,0x68:vib:hw:-,0x76:meteo:hw:-', 'PROD: ответ ESP32 {"i2c":[90,64,104,118,11]} → в реестре 4 известных датчика с источником hw, без автора-человека', hw.recs);
    ok(!hw.unk && /0x0B/i.test(hw.i2c) && hw.cards === '0x40:ok,0x5A:ok,0x68:ok,0x76:ok', 'неизвестный адрес 0x0B в реестр не попал, роль и формулу ему не придумали (виден только в списке шины I²C); на экране 4 карточки', JSON.stringify({ unk: hw.unk, cards: hw.cards }));
    ok(hw.cnt === jb + 4 && hw.top.every(e => e.cat === 'SENSOR' && e.k === 'ev.sensor.detect' && e.uid === 'SYS' && /PINN-Core/.test(e.who)), 'PROD: в журнале 4 записи ev.sensor.detect, автор — система (PINN-Core)', JSON.stringify(hw.top));
    ok(/ESP32/.test(hw.meta), 'на карточке указан источник: «ESP32, шина I²C»', hw.meta);
    await page.click('#hwScan'); await sleep(2800);
    ok((await page.evaluate(() => Store.audit.count())) === hw.cnt, 'повторный поиск устройств не плодит записи журнала');
    await shot(page, 's5-19-pnp-prod.png'); await done();
  });

  /* ============ 20. Обучение PINN и краш-тесты ============ */
  await section(20, 'Обучение PINN: 5-летний архив НТЭК → пошаговая калибровка R_th, h(v), порога Кирхгофа → точность ≈ 100 % → журнал, откат, сброс; 6 краш-тестов с протоколом в журнале аудита', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'eng.rza', 'admin123');
    ok(await page.evaluate(() => typeof TrainerUI === 'object' && typeof PINNTrainer === 'object'), 'TrainerUI и PINNTrainer загружены');
    await view5(page);
    const v0 = await page.evaluate(() => ({ view: document.querySelector('.view.on') && document.querySelector('.view.on').id, rb: document.querySelector('#rbNav .rb-btn.on').dataset.view,
      pill: document.getElementById('pnCalPill').dataset.s, pillT: document.getElementById('pnCalPillT').textContent, v: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent], f: [pnFRth.textContent, pnFH1.textContent, pnFTol.textContent],
      go: document.getElementById('pnGo').disabled, reset: document.getElementById('pnReset').disabled, lock: document.getElementById('pnLock').hidden, arch: document.getElementById('pnArch').dataset.s,
      sum: document.getElementById('ptSum').textContent, sumS: document.getElementById('ptSum').dataset.s, res: [...document.querySelectorAll('#ptBody .pt-res')].map(p => p.dataset.s + ':' + p.textContent).join('|'), n: document.querySelectorAll('#ptBody tr').length }));
    ok(v0.view === 'view-pinn' && v0.rb === 'pinn', 'клавиша 5 открывает вид «Обучение PINN и краш-тесты», кнопка ленты подсвечена');
    ok(v0.pill === 'def' && v0.pillT === 'Заводские' && v0.v.join() === '6.99,3.8,6' && v0.f[0] === 'заводское: 6.99', 'заводские коэффициенты: плитки 6.99 / 3.8 / 6, статус «Заводские»', JSON.stringify(v0.v) + v0.f.join('|'));
    ok(v0.go && v0.reset && v0.lock && v0.arch === 'empty', 'без архива «Запустить обучение» и сброс отключены; у админа блок «нет права» скрыт', JSON.stringify({ go: v0.go, reset: v0.reset, lock: v0.lock, arch: v0.arch }));
    ok(v0.n === 6 && v0.sumS === 'none' && /ещё не запускались/.test(v0.sum) && v0.res === Array(6).fill('none:не запускалось').join('|'), 'таблица краш-тестов: 6 строк, все «не запускалось»', v0.res);
    await shot(page, 's5-20-initial.png');
    /* — эталонный 5-летний архив */
    await page.click('#pnRef'); await archLoaded(page); await sleep(300);
    const ar = await page.evaluate(() => ({ name: pnAName.textContent, syn: !pnASyn.hidden, rows: pnARows.textContent, per: pnAPer.textContent, perD: pnAPerD.textContent, ta: pnATa.textContent, st: pnAStorm.textContent, rl: pnARelax.textContent, cl: pnAClog.textContent, go: pnGo.disabled, warn: pnAWarn.children.length }));
    ok(ar.name === 'NTEK-2021-2026' && ar.syn, 'архив НТЭК-2021-2026 загружен и честно помечен «синтетический»', JSON.stringify(ar));
    ok(/43[\u202f\u00a0 ]?824/.test(ar.rows) && /2021-07-01/.test(ar.per) && /2026-06-30/.test(ar.per) && /1[\u202f\u00a0 ]?826 сут/.test(ar.perD), '43 824 почасовые записи = 1 826 суток, период 2021-07-01 – 2026-06-30', ar.rows + ' | ' + ar.per + ' | ' + ar.perD);
    ok(/−52/.test(ar.ta) && /\+32/.test(ar.ta) && ar.st === '42' && ar.rl === '14' && ar.cl === '38', 'температура воздуха −52…+32 °C; аварии: 42 чёрные метели · 14 релаксаций · 38 засорений оптики', ar.ta + ' ' + [ar.st, ar.rl, ar.cl].join('/'));
    ok(!ar.go && ar.warn === 0, 'кнопка «Запустить обучение» доступна, предупреждений о файле нет');
    await shot(page, 's5-20-archive.png');
    /* — обучение: ход, счётчики, этапы */
    const auditBefore = await page.evaluate(() => Store.audit.count()), tr0 = Date.now(), frames = [];
    await page.click('#pnGo');
    while (Date.now() - tr0 < 30000) {
      const f = await page.evaluate(() => ({ prog: !document.getElementById('pnProg').hidden, stage: pnStage.textContent, pct: pnPct.textContent, rows: pnSRows.textContent, acc: pnSAcc.textContent, goT: pnGoT.textContent, go: pnGo.disabled, res: !pnRes.hidden, fileDis: pnFileBtn.disabled }));
      frames.push(f); if (f.res) break; await sleep(170);
    }
    await sleep(300);
    ok(frames.some(f => f.prog && /Чтение/.test(f.stage)), 'виден этап «чтение записей архива»');
    const rowsSeq = frames.filter(f => /Чтение/.test(f.stage)).map(f => parseInt(f.rows.replace(/\D/g, '')));
    ok(rowsSeq.length > 2 && rowsSeq.every((x, i, a) => !i || x >= a[i - 1]), 'счётчик «проанализировано записей» растёт (' + rowsSeq.slice(0, 6).join(' → ') + ' …)');
    const accSeq = frames.filter(f => /Чтение/.test(f.stage)).map(f => parseInt(f.acc));
    ok(accSeq.some(x => x > 0) && accSeq.every((x, i, a) => !i || x >= a[i - 1] || isNaN(x)), 'счётчик «разобрано аварий» растёт во время чтения');
    ok(frames.some(f => f.go && /Идёт|Обуч/i.test(f.goT)) && frames.some(f => f.fileDis), 'во время обучения кнопка отключена и подписана, выбор источника заблокирован');
    ok(frames[frames.length - 1].res, 'результат обучения показан (' + (Date.now() - tr0) + ' мс)');
    const res = await page.evaluate(() => ({ b0: pnAccB0.textContent, a0: pnAccA0.textContent, b1: pnAccB1.textContent, a1: pnAccA1.textContent, stage: pnStage.textContent, pct: pnPct.textContent, bar: pnBar.getAttribute('aria-valuenow'),
      conf: [...document.querySelectorAll('#pnConf tbody tr')].length, syn: !pnResSyn.hidden, nolab: !pnResNoLab.hidden, time: pnResTime.textContent,
      steps: [...document.querySelectorAll('#pnSteps li')].map(l => l.dataset.st[0]).join(''), pill: pnCalPill.dataset.s + ':' + pnCalPillT.textContent, line: pnCalLine.textContent,
      tiles: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/'), ch: [...document.querySelectorAll('.pn-tile')].map(t => t.dataset.ch).join(''), go: pnGo.disabled, reset: pnReset.disabled, ref: pnRef.disabled, crash: ptAll.disabled,
      cal: JSON.stringify(PINN.cal()), store: JSON.stringify(Store.cal.vals()), meta: Store.cal.meta() }));
    const pf = s => parseFloat(String(s).replace(/[^\d.\-]/g, ''));
    ok(pf(res.b0) < 96 && pf(res.a0) >= 99.5, 'точность на всём архиве: ' + res.b0 + ' → ' + res.a0 + ' (рост до ≈100 %)', JSON.stringify(res));
    ok(pf(res.a1) >= 99.5, 'точность на контрольной выборке, которую обучение не видело: ' + res.b1 + ' → ' + res.a1);
    ok(res.pct === '100 %' && /заверш|Готово/i.test(res.stage) && res.steps === 'ddddddd', 'прогресс 100 %, все 7 шагов в состоянии «готово»', res.stage + ' ' + res.pct + ' ' + res.steps);
    ok(res.pill.startsWith('tr:Обучена') && /NTEK-2021-2026/.test(res.line) && /Левицкий/.test(res.line), 'статус «Обучена»; в строке — на каком архиве, кто и когда обучил', res.pill + ' / ' + res.line);
    ok(res.ch === '111' && /^7\.\d+\/2\.\d+\//.test(res.tiles), 'плитки отмечены как изменённые и показывают обученные коэффициенты R_тепл ≈ 7.45, h₁ ≈ 2.35 (а не заводские): ' + res.tiles);
    ok(res.cal === res.store && res.meta && res.meta.src === 'ref5y' && res.meta.name === 'NTEK-2021-2026', 'PINN.cal() = Store.cal.vals(): симулятор пользуется теми же обученными коэффициентами; в метаданных — источник и имя архива', res.cal + ' | ' + JSON.stringify(res.meta));
    ok(res.syn && !res.nolab && /мс/.test(res.time) && res.conf === 4, 'пометка «архив синтетический», время расчёта указано, матрица ошибок 4×4 заполнена');
    ok(!res.go && !res.reset && !res.ref, 'после обучения кнопки снова доступны, сброс коэффициентов включён');
    const aud = await page.evaluate(() => { const e = Store.audit.list().find(x => x.cat === 'PINN_TRAIN'); return { n: Store.audit.count(), e: e && { cat: e.cat, k: e.k, undo: !!e.undo, node: e.node }, txt: e && ScadaUI.evText(e) }; });
    ok(aud.n === auditBefore + 1 && aud.e && aud.e.k === 'ev.pinn.train' && aud.e.undo, 'журнал: одна запись PINN_TRAIN · ev.pinn.train с возможностью отката', JSON.stringify(aud.e));
    ok(/99|100/.test(aud.txt || '') && /НТЭК|NTEK|эталон/i.test(aud.txt || '') && /R_тепл/.test(aud.txt || ''), 'текст записи: источник, точность «до → после» и новые коэффициенты', aud.txt);
    ok(/метелей 42/.test(aud.txt || '') && /релаксаций болтов 14/.test(aud.txt || '') && /снега на оптике 38/.test(aud.txt || ''), 'текст записи: разобранные аварии архива — чёрных метелей 42, релаксаций болтов 14, случаев снега на оптике 38', aud.txt);
    await shot(page, 's5-20-trained.png');
    /* — краш-тесты */
    const cb = await page.evaluate(() => Store.audit.count()), ct0 = Date.now(), cf = [];
    await page.click('#ptAll');
    while (Date.now() - ct0 < 40000) {
      const f = await page.evaluate(() => ({ run: [...document.querySelectorAll('#ptBody tr')].map(t => t.dataset.run).join(''), res: [...document.querySelectorAll('#ptBody .pt-res')].map(p => p.dataset.s).join(','), btn: ptAll.disabled, allT: ptAllT.textContent }));
      cf.push(f); if (f.res.split(',').every(s => s === 'pass' || s === 'fail') && !f.btn) break; await sleep(150);
    }
    ok(cf.some(f => /1/.test(f.run)) && cf.some(f => f.btn && /Идут/.test(f.allT)), 'во время прогона строка подсвечивается, кнопка «Идут испытания…» отключена');
    const cr = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#ptBody tr')].map(t => ({ id: t.dataset.id, dt: t.querySelector('[data-c=dt]').textContent, react: t.querySelector('[data-c=react]').textContent, acc: t.querySelector('[data-c=acc]').textContent, res: t.querySelector('.pt-res').textContent, st: t.querySelector('.pt-res').dataset.s, det: t.querySelector('.pt-det').textContent, btn: t.querySelector('button[data-run] span').textContent, dis: t.querySelector('button[data-run]').disabled, desc: t.querySelector('.pt-name > span').textContent.length })),
      sum: ptSum.textContent, sumS: ptSum.dataset.s, all: ptAll.disabled, allT: ptAllT.textContent, log: Store.audit.list().filter(e => e.cat === 'CRASH_TEST').slice(0, 6).map(e => ({ id: e.p.id, nw: e.nw, undo: !!e.undo, txt: ScadaUI.evText(e) })), n: Store.audit.count() }));
    ok(cr.rows.map(r => r.id).join() === 't1,t2,t3,t4,t5,t6' && cr.rows.every(r => r.st === 'pass' && r.res === 'PASS'), 'все 6 испытаний (t1…t6) завершились PASS', cr.rows.map(r => r.id + ':' + r.st).join());
    ok(cr.rows.every(r => /^\d/.test(r.dt) && /\d/.test(r.react) && /^\d+\.\d\d$/.test(r.acc)), 'в протоколе у каждого испытания ΔT, время реакции и точность, %', cr.rows.map(r => r.dt + '/' + r.react + '/' + r.acc).join('  '));
    ok(cr.rows.every(r => r.det.length > 20 && r.btn === 'Повторить' && !r.dis && r.desc > 30), 'у каждой строки есть подробности, описание сценария и кнопка «Повторить»');
    ok(cr.sumS === 'ok' && /Пройдено 6 из 6/.test(cr.sum) && !cr.all && cr.allT === 'Запустить все 6 испытаний', 'сводка «Пройдено 6 из 6 · средняя точность …», кнопка «Запустить все» снова доступна', cr.sum);
    ok(cr.n === cb + 6 && cr.log.length === 6 && cr.log.every(e => e.nw === 'PASS' && !e.undo), 'журнал: ровно 6 записей CRASH_TEST со статусом PASS (откатывать нечего — это протокол, а не изменение)', cr.n + ' vs ' + cb);
    ok(cr.log.every(e => /^Краш-тест «.+»: ΔT [\d.\-−]+ К, реакция .+, точность \d+\.\d+ %, результат PASS$/.test(e.txt)), 'каждая запись читается как протокол: «Краш-тест «…»: ΔT … К, реакция …, точность … %, результат PASS»', cr.log[0].txt);
    await shot(page, 's5-20-crash.png');
    await page.click('#ptBody button[data-run="t1"]'); await waitFor(page, () => !document.querySelector('#ptBody tr[data-run="1"]') && !document.getElementById('ptAll').disabled, null, 8000); await sleep(200);
    ok((await page.evaluate(() => Store.audit.count())) === cb + 7, 'одиночный повтор испытания №1 добавил ещё одну запись протокола');
    /* — те же записи в журнале аудита, подраздел «Физика PINN и обучение» */
    await page.click('#rbNav [data-view="audit"]'); await sleep(600); await page.click('#auditPeriod [data-p="all"]'); await page.click('#auditSections [data-sec="pinn"]'); await sleep(300);
    const pa = await page.evaluate(() => ({ cats: [...document.querySelectorAll('#auditBody tr[data-id]')].map(tr => Store.audit.find(tr.dataset.id).cat), n: +document.querySelector('#auditSections [data-sec="pinn"] .au-n').textContent }));
    ok(pa.cats.filter(c => c === 'CRASH_TEST').length === 7 && pa.cats.filter(c => c === 'PINN_TRAIN').length === 1 && pa.cats.every(c => ['PINN', 'PINN_TRAIN', 'CRASH_TEST'].indexOf(c) >= 0) && pa.cats.length === pa.n, 'подраздел журнала «Физика PINN и обучение»: 7 протоколов краш-тестов + 1 обучение + прежние события физики, ничего лишнего (' + pa.n + ')', JSON.stringify(pa.cats.reduce((m, c) => { m[c] = (m[c] || 0) + 1; return m; }, {})));
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#auditCsv')]); const csv = csvParse(fs.readFileSync(await dl.path(), 'utf8')).slice(1), crash = csv.filter(r => r[5] === 'CRASH_TEST');
    ok(crash.length === 7 && crash.every(r => r[11] === 'pinn' && r[9] === 'PASS' && /ΔT .* К, реакция .*, точность .* %, результат PASS/.test(r[7])) && csv.filter(r => r[5] === 'PINN_TRAIN').length === 1, 'CSV подраздела: 7 строк CRASH_TEST (ΔT, реакция, точность, PASS) и 1 PINN_TRAIN — протокол испытаний можно выгрузить для отчёта', crash.length + ' строк');
    await page.click('#rbNav [data-view="pinn"]'); await sleep(500);
    /* — язык */
    await page.evaluate(() => I18N.set('en')); await sleep(300);
    const en = await page.evaluate(() => ({ pill: pnCalPillT.textContent, line: pnCalLine.textContent, sum: ptSum.textContent, det: document.querySelector('#ptBody tr[data-id="t3"] .pt-det').textContent, btn: document.querySelector('#ptBody button[data-run]').textContent, desc: document.querySelector('#ptBody tr[data-id="t1"] .pt-name > span').textContent, go: pnGoT.textContent, stage: pnStage.textContent, tiles: pnFRth.textContent }));
    ok(/Train/i.test(en.pill) && /35 m\/s wind/.test(en.desc) && en.btn === 'Run again' && /6 of 6/.test(en.sum), 'EN: статус, описание сценария №1, кнопка «Run again» и сводка переведены', JSON.stringify(en).slice(0, 260));
    ok(!/[А-Яа-яЁё]/.test((en.line + en.sum + en.det + en.btn + en.go + en.stage + en.tiles).split('Левицкий А.Р.').join('')), 'EN: в динамических строках нет кириллицы (кроме имени сотрудника)', en.line + '|' + en.det);
    await shot(page, 's5-20-en.png'); await page.evaluate(() => I18N.set('ru')); await sleep(200);
    /* — сброс и откат */
    await page.click('#pnReset'); await sleep(500);
    const rs = await page.evaluate(() => ({ pill: pnCalPill.dataset.s, tiles: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/'), reset: pnReset.disabled, cal: JSON.stringify(PINN.cal()), top: Store.audit.list()[0] }));
    ok(rs.pill === 'def' && rs.tiles === '6.99/3.8/6' && rs.reset && rs.top.k === 'ev.pinn.calreset' && Math.abs(JSON.parse(rs.cal).Rth - 6.99) < 0.01, 'сброс: заводские 6.99 / 3.8 / 6, статус «Заводские», PINN.cal() тоже заводской (6.99 с точностью до внутренней константы модели), запись ev.pinn.calreset', rs.tiles + ' ' + rs.top.k + ' ' + rs.cal);
    const rb = await page.evaluate(() => Store.audit.rollback(Store.audit.list()[0].id)); await sleep(400);
    const rb2 = await page.evaluate(() => ({ pill: pnCalPill.dataset.s, tiles: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/'), cal: JSON.parse(JSON.stringify(PINN.cal())).Rth }));
    ok(rb && rb.ok !== false && rb2.pill === 'tr' && rb2.tiles !== FACTORY && rb2.cal > 7, 'откат записи журнала возвращает обученные коэффициенты: плитки и PINN.cal() обновились', JSON.stringify(rb) + JSON.stringify(rb2));
    const rb3 = await page.evaluate(() => { const e = Store.audit.list().find(x => x.cat === 'PINN_TRAIN' && !x.rb); return Store.audit.rollback(e.id); }); await sleep(400);
    const rb4 = await page.evaluate(() => ({ pill: pnCalPill.dataset.s, tiles: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/') }));
    ok(rb3 && rb3.ok !== false && rb4.pill === 'def' && rb4.tiles === FACTORY, 'откат самой записи «Обучение PINN» возвращает заводские коэффициенты (то, что было до обучения)', JSON.stringify(rb3) + JSON.stringify(rb4));
    await done();
  });

  /* ============ 21. Обучение PINN: роли, боевой режим, вторая вкладка ============ */
  await section(21, 'Обучение PINN: оператор и жюри (обучение закрыто, краш-тесты открыты), выход стирает архив, боевой режим (свой файл, понятные ошибки, нет эталонного архива), вторая вкладка', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'disp.smena', 'operator123'); await view5(page);
    await page.click('#pnRef'); await archLoaded(page); await sleep(200);
    const o = await page.evaluate(() => ({ go: pnGo.disabled, reset: pnReset.disabled, lock: !pnLock.hidden, lockT: pnLock.textContent, all: ptAll.disabled, perm: Store.session.has('CAN_EDIT_PINN') }));
    ok(o.go && o.reset && o.lock && !o.perm && /CAN_EDIT_PINN/.test(o.lockT), 'оператор: «Запустить обучение» и сброс отключены, показана подпись про право CAN_EDIT_PINN, а краш-тесты доступны', JSON.stringify({ go: o.go, reset: o.reset, lock: o.lock, perm: o.perm, all: o.all }));
    const tr = await page.evaluate(async () => { const r = await PINNTrainer.train(); return { ok: r.ok, reason: r.reason, cal: Store.cal.isDefault(), set: Store.cal.set({ Rth: 8, h1: 2, kirTol: 5 }).reason, reset: PINNTrainer.resetCal().reason, n: Store.audit.list().filter(e => e.cat === 'PINN_TRAIN').length }; });
    ok(tr.ok === false && tr.reason === 'PERM' && tr.cal && tr.set === 'PERM' && tr.reset === 'PERM' && tr.n === 0, 'программные train() / Store.cal.set() / resetCal() без права → PERM; коэффициенты и журнал не тронуты', JSON.stringify(tr));
    await page.click('#ptAll'); await crashDone(page, 30000); await sleep(300);
    const rows = await crashRows(page);
    ok(rows.length === 6 && rows.every(r => r.st === 'pass') && rows.every(r => r.desc.length > 20), 'краш-тесты открыты оператору: 6 PASS, описания сценариев на месте', rows.map(r => r.st).join());
    const who = await page.evaluate(() => Store.audit.list().filter(e => e.cat === 'CRASH_TEST').map(e => e.user + '/' + e.role).slice(0, 3).join());
    ok(/Соколов И\.В\.\/operator/.test(who), 'в журнале краш-теста автор — «Соколов И.В.» (operator)', who);
    await signOut(page);
    const post = await page.evaluate(() => ({ arch: PINNTrainer.archive() === null, last: PINNTrainer.last() === null, res: Object.keys(PINNTrainer.crash.results()).length, archDom: document.getElementById('pnArch').dataset.s }));
    ok(post.arch && post.last && post.res === 0 && post.archDom === 'empty', 'выход из системы: архив, результат обучения и результаты краш-тестов стёрты из памяти вкладки', JSON.stringify(post));
    await signIn(page, 'jury.qr', 'jury123'); await view5(page);
    const j = await page.evaluate(() => ({ go: pnGo.disabled, lock: !pnLock.hidden, arch: pnArch.dataset.s, res: [...document.querySelectorAll('#ptBody .pt-res')].map(p => p.dataset.s).join(), det: document.querySelector('#ptBody tr[data-id="t1"] .pt-det').textContent, sum: ptSum.textContent }));
    ok(j.go && j.lock && j.arch === 'empty' && j.res === 'pass,pass,pass,pass,pass,pass' && /восстановлен из журнала/.test(j.det) && /Пройдено 6 из 6/.test(j.sum), 'после входа жюри: архива нет, обучение закрыто, а результаты краш-тестов восстановлены из журнала аудита («Пройдено 6 из 6»)', JSON.stringify(j).slice(0, 260));
    await done();
    /* — боевой режим */
    ({ ctx, page, logs } = await fresh(browser, {}, prodInit));
    await loginAs(page, 'eng.rza', 'admin123'); await closeHw(page); await view5(page);
    const p = await page.evaluate(() => ({ mode: document.body.dataset.mode, ref: !!document.getElementById('pnRef'), csv: !!document.getElementById('pnRefCsv'), ed: !!document.getElementById('pnEmptyDemo'), ep: !!document.getElementById('pnEmptyProd') && !document.getElementById('pnEmptyProd').hidden, file: !!document.getElementById('pnFileBtn') }));
    ok(p.mode === 'prod' && !p.ref && !p.csv && !p.ed && p.ep && p.file, 'PROD: кнопки эталонного архива, его выгрузки и подсказка про них удалены из DOM; осталась загрузка своего файла', JSON.stringify(p));
    const lr = await page.evaluate(async () => { const r = await PINNTrainer.loadReference(); return { r: r.reason, csv: PINNTrainer.referenceCsv(), arch: PINNTrainer.archive() }; });
    ok(lr.r === 'DEMO_ONLY' && !lr.csv && lr.arch === null, 'PROD: loadReference() → DEMO_ONLY, referenceCsv() пуст', JSON.stringify(lr));
    const fileText = await page.evaluate(() => PINNTrainer.archiveCsv(PINNTrainer.genArchive()));
    ok(fileText.split('\n').length > 40000, 'тест подготовил CSV с «настоящим» архивом (' + fileText.split('\n').length + ' строк)');
    await page.setInputFiles('#pnFile', { name: 'my-substation.csv', mimeType: 'text/csv', buffer: Buffer.from(fileText, 'utf8') });
    await archLoaded(page); await sleep(300);
    const f = await page.evaluate(() => ({ name: pnAName.textContent, syn: !pnASyn.hidden, rows: pnARows.textContent, go: pnGo.disabled, w: pnAWarn.children.length, st: [pnAStorm.textContent, pnARelax.textContent, pnAClog.textContent].join('/') }));
    ok(f.name === 'my-substation.csv' && !f.syn && /43/.test(f.rows) && !f.go, 'PROD: свой CSV загружен (без пометки «синтетический»), обучение доступно', JSON.stringify(f));
    ok(f.st === '42/14/38', 'PROD: аварии разобраны из колонки label: 42 / 14 / 38', f.st);
    await page.click('#pnGo'); await trainDone(page); await sleep(400);
    const t = await page.evaluate(() => ({ a0: pnAccA0.textContent, syn: !pnResSyn.hidden, truth: !pnThTruth.hidden, src: Store.cal.meta().src, name: Store.cal.meta().name, top: Store.audit.list()[0] }));
    ok(parseFloat(t.a0) > 99 && !t.syn && !t.truth && t.src === 'file' && t.name === 'my-substation.csv', 'PROD: обучение на своём файле: точность ' + t.a0 + '; нет пометки о синтетике и «истины генератора»; источник сохранён как file', JSON.stringify(t).slice(0, 280));
    ok(t.top.cat === 'PINN_TRAIN' && t.top.p.src === '§tr.src.file', 'PROD: запись журнала называет источник «файл»', JSON.stringify(t.top.p));
    const bad = async (name, text, type) => { await page.setInputFiles('#pnFile', { name, mimeType: type || 'text/plain', buffer: Buffer.from(text, 'utf8') }); await sleep(450); const tt = await toasts(page); return tt[tt.length - 1] || ''; };
    const e1 = await bad('empty.csv', '   '), e2 = await bad('cols.csv', 'a,b\n1,2\n3,4\n'), e3 = await bad('few.csv', 'T,Ta,I,R\n30,-10,400,20\n31,-10,400,20\n'), e4 = await bad('x.json', '{"nope":1}', 'application/json');
    ok(/пуст/i.test(e1) && /Не хватает колонок: T, Ta, I, R/.test(e2) && /Слишком мало записей/.test(e3) && /Не удалось разобрать/.test(e4), 'ошибки файлов объяснены по-русски: пустой файл, нет колонок, мало записей, не тот формат', JSON.stringify([e1, e2, e3, e4]));
    ok((await page.evaluate(() => document.getElementById('pnArch').dataset.s)) === 'loaded', 'после неудачной загрузки прежний архив остаётся');
    const big = await page.evaluate(async () => { const f = new File([new Uint8Array(13e6)], 'big.csv'), dt = new DataTransfer(); dt.items.add(f); const inp = document.getElementById('pnFile'); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 400)); return [...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).pop(); });
    ok(/12 МБ/.test(big || ''), 'файл больше 12 МБ отклонён с понятным текстом', big);
    await done();
    /* — вторая вкладка: коэффициенты и журнал синхронны, архив — только в памяти своей вкладки */
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'eng.rza', 'admin123'); const B = await newTab(ctx, logs, 'jury.qr', 'jury123'); await view5(page); await view5(B);
    await page.click('#pnRef'); await archLoaded(page);
    ok((await B.evaluate(() => document.getElementById('pnArch').dataset.s)) === 'empty', 'архив лежит только в памяти своей вкладки: во второй вкладке пусто');
    await page.click('#pnGo'); await trainDone(page);
    const okB = await waitFor(B, () => document.getElementById('pnCalPill').dataset.s === 'tr', null, 6000); await sleep(300);
    const b = await B.evaluate(() => ({ tiles: [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/'), line: pnCalLine.textContent, ch: [...document.querySelectorAll('.pn-tile')].map(x => x.dataset.ch).join(''), go: pnGo.disabled, lock: !pnLock.hidden, cal: JSON.stringify(PINN.cal()) }));
    const a = await page.evaluate(() => [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/') + '|' + JSON.stringify(PINN.cal()));
    ok(okB && b.tiles === a.split('|')[0] && b.cal === a.split('|')[1] && /Левицкий/.test(b.line) && b.ch === '111', 'вторая вкладка (жюри) сама получила обученные коэффициенты ' + b.tiles + ' — и в плитках, и в модели PINN', JSON.stringify(b).slice(0, 240));
    ok(b.go && b.lock, 'во второй вкладке (жюри) запуск обучения по-прежнему закрыт');
    await page.click('#ptBody button[data-run="t3"]'); await waitFor(page, () => !document.getElementById('ptAll').disabled && document.querySelector('#ptBody tr[data-id="t3"] .pt-res').dataset.s !== 'none', null, 8000);
    await waitFor(B, () => document.querySelector('#ptBody tr[data-id="t3"] .pt-res').dataset.s === 'pass', null, 6000); await sleep(200);
    const b3 = await B.evaluate(() => ({ s: document.querySelector('#ptBody tr[data-id="t3"] .pt-res').dataset.s, det: document.querySelector('#ptBody tr[data-id="t3"] .pt-det').textContent.slice(0, 90) }));
    ok(b3.s === 'pass' && /журнала/.test(b3.det), 'испытание №3, запущенное в первой вкладке, появилось во второй из журнала аудита', JSON.stringify(b3));
    await page.click('#pnReset'); await waitFor(B, () => document.getElementById('pnCalPill').dataset.s === 'def', null, 6000);
    ok((await B.evaluate(() => [pnVRth.textContent, pnVH1.textContent, pnVTol.textContent].join('/'))) === FACTORY && Math.abs((await B.evaluate(() => PINN.cal().Rth)) - 6.99) < 0.01, 'сброс в первой вкладке сразу вернул заводские коэффициенты во второй');
    await B.close(); await done();
  });

  /* ============ 22. Вид «Обучение PINN»: без анимаций, адаптив, темы ============ */
  await section(22, 'Вид «Обучение PINN»: без анимаций — без пауз; ПК 1440, планшет 820, телефон 390 без горизонтальной прокрутки; три темы; кнопка в нижнем доке', async () => {
    ({ ctx, page, logs } = await fresh(browser));
    await loginAs(page, 'eng.rza', 'admin123'); await view5(page);
    await page.evaluate(() => document.body.classList.add('no-animations'));
    await page.click('#pnRef'); await archLoaded(page);
    const t0 = Date.now(); await page.click('#pnGo'); await trainDone(page); const ms = Date.now() - t0;
    ok(ms < 3500, 'без анимаций обучение идёт без пауз: ' + ms + ' мс (с анимацией ≈ 4,5 с)');
    await page.click('#ptAll'); const t1 = Date.now(); await waitFor(page, () => [...document.querySelectorAll('#ptBody .pt-res')].every(x => x.dataset.s === 'pass'), null, 30000);
    ok(Date.now() - t1 < 3500, 'без анимаций 6 краш-тестов идут без пауз: ' + (Date.now() - t1) + ' мс');
    await page.evaluate(() => document.body.classList.remove('no-animations')); await sleep(200);
    const ov = () => page.evaluate(() => { const v = document.getElementById('view-pinn'); return { dw: document.documentElement.scrollWidth, iw: innerWidth, bad: [...v.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('.pt-twrap,.pn-tw'); }).slice(0, 4).map(e => (e.id || e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().right)) }; });
    const themeBg = [];
    for (const th of ['dark', 'amber', 'light']) {
      await page.evaluate(th => { document.documentElement.dataset.theme = th; }, th); await sleep(250);
      await page.evaluate(() => document.getElementById('view-pinn').scrollTo(0, 0)); await shot(page, 's5-22-' + th + '-top.png');
      themeBg.push(th + ':' + await page.evaluate(() => getComputedStyle(document.body).backgroundColor + '|' + getComputedStyle(document.querySelector('#view-pinn .pn-tile')).borderTopColor));
    }
    ok(new Set(themeBg.map(x => x.split(':').slice(1).join(':'))).size === 3, 'три темы (dark · amber · light) по-разному окрашивают фон и плитки вида — токены темы действуют', themeBg.join('  '));
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await sleep(200);
    const d = await ov(); ok(d.dw <= d.iw && d.bad.length === 0, 'ПК 1440: горизонтальной прокрутки нет', JSON.stringify(d));
    await page.setViewportSize({ width: 820, height: 1100 }); await sleep(400); const tb = await ov(); ok(tb.dw <= tb.iw && tb.bad.length === 0, 'планшет 820: горизонтальной прокрутки нет', JSON.stringify(tb));
    await shot(page, 's5-22-tablet.png');
    await page.setViewportSize({ width: 390, height: 844 }); await sleep(500); await page.evaluate(() => document.getElementById('view-pinn').scrollTo(0, 0));
    const m = await ov(); ok(m.dw <= m.iw && m.bad.length === 0, 'телефон 390: горизонтальной прокрутки нет', JSON.stringify(m));
    const md = await page.evaluate(() => ({ dock: !!document.querySelector('#mdock .md-btn[data-view="pinn"].on'), dockVis: getComputedStyle(document.getElementById('mdock')).display, cols: getComputedStyle(document.getElementById('mdock')).gridTemplateColumns.split(' ').length, btns: [...document.querySelectorAll('#mdock .md-btn')].filter(b => getComputedStyle(b).display !== 'none').length }));
    ok(md.dock && md.dockVis !== 'none' && md.btns === md.cols, 'телефон: кнопка «Обучение» нижнего дока подсвечена; все кнопки дока в одной строке (' + md.btns + ' = ' + md.cols + ' колонок)', JSON.stringify(md));
    const tp = await page.evaluate(() => { const rows = [...document.querySelectorAll('#ptBody tr')]; return { n: rows.length, lab: rows[0].querySelector('td[data-c="dt"]').dataset.l, w: rows.map(r => Math.round(r.getBoundingClientRect().width)) }; });
    ok(tp.n === 6 && tp.lab && tp.w.every(w => w <= 390), 'телефон: таблица краш-тестов превращается в карточки с подписями полей и не вылезает за экран', JSON.stringify(tp));
    await shot(page, 's5-22-phone-top.png');
    await page.evaluate(() => { document.getElementById('pnCrash').scrollIntoView(); }); await sleep(200); await shot(page, 's5-22-phone-crash.png');
    await page.evaluate(() => { document.getElementById('pnRes').scrollIntoView(); }); await sleep(200); await shot(page, 's5-22-phone-result.png');
    await page.setViewportSize({ width: 1440, height: 900 }); await sleep(300);
    await done();
  });

  /* ============ 23. Консоль ============ */
  await section(23, 'Консоль браузера: 0 ошибок, 0 предупреждений, 0 запросов с кодом 400+', async () => {
    const real = allLogs.filter(l => !/ERR_ABORTED|favicon/i.test(l));
    ok(real.length === 0, 'за все прогоны блоков ни одной ошибки, предупреждения или неудачного запроса', real.slice(0, 6).join(' | '));
  });

  await browser.close();
  console.log('\n==== ИТОГ (сквозной набор этапов 3–5): ' + pass + ' ✓ / ' + fail + ' ✗ ====');
  if (fail) { console.log('ПРОВАЛЫ:'); fails.forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(2); });
