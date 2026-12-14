/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage6-live.js
   ЖИВАЯ СИНХРОНИЗАЦИЯ ЭТАПА 6 на настоящем сервере. Тест САМ поднимает server/abai_server.py на свободном порту (чистая база, автокопия раз в ~11 с, хранить 3),
   открывает в настоящем Chromium несколько «устройств» (у каждого свой контекст: свои cookie, localStorage и sessionStorage — как у разных браузеров) и проверяет,
   что изменение на одном устройстве доезжает до другого БЕЗ перезагрузки страницы, БЕЗ очистки cookie и БЕЗ повторного входа.
   Блоки (ABAI_ONLY=1,2 — только указанные; код выхода 0 = всё зелёное):
     1  Режим «сервер», cookie нет совсем, токен только во вкладке, в localStorage нет настроек / уставок / плагинов / раскладки / журнала
     2  Настройки аккаунта (тема, язык, акцент, фон, анимации, частота, телеметрия): ПК → телефон без перезагрузки, новый вход на чистом устройстве, чужой аккаунт не затронут
     3  Калибровка уставки 198 → 199 В с ПК: карточка и журнал на телефоне и у наблюдателя жюри, автор записи, обратное направление, отказ наблюдателю
     4  Плагины: включение / выключение на одном устройстве → ряд на другом, журнал, права
     5  Подстанция: блэкаут с телефона → ПК и жюри, сброс с ПК → везде; полярная ночь по датам (администратор) → все устройства; оператору — отказ
     6  Раскладка графа аккаунта: перетащил на ПК → шарики плавно переезжают на телефоне (граф открыт), новый вход видит ту же раскладку; сброс доезжает
     7  Сессии: список устройств, отключение одного устройства, «выйти везде, кроме этого»; отключённое устройство возвращается на экран входа само
     8  Автобэкап на сервере: файлы в папке, лимит хранения, запись в журнале аудита; в интерфейсе нет кнопки автобэкапа (ручной «Экспорт бэкапа» остаётся)
     9  Б7: счётчики подразделов журнала и статусы карточек датчиков на ПК и телефоне совпадают после блэкаута, калибровки и сброса (раньше: 33 события / «Внимание» на телефоне, 30 / «Норма» на ПК)
     99 Консоль: 0 ошибок (кроме ожидаемых отказов 401/403 у отключённых устройств)
   Запуск (из корня проекта; нужен python3, статический сервер не нужен — клиент раздаёт сам сервер синхронизации):
     NODE_PATH=$(npm root -g) node tests/e2e-stage6-live.js */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), net = require('net'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.ABAI_ONLY || '').split(',').filter(Boolean), want = n => !ONLY.length || ONLY.indexOf(String(n)) >= 0;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const EXPECTED = /status of 40[13]|HTTP 40[13]:/;                                                         // отказы сервера отключённому устройству / наблюдателю — ожидаемы

/* ---------------------------------------------------------------- сервер */
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abai-live-')), port = await freePort();
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'config.json'), 'utf8')), backups = path.join(dir, 'backups'), data = path.join(dir, 'data');
  cfg.demo = true; cfg.backup = Object.assign({}, cfg.backup, { enabled: true, interval_h: 0.003, keep: 3, dir: backups });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  const log = [], proc = cp.spawn(process.env.ABAI_PY || 'python3', [path.join(ROOT, 'server', 'abai_server.py'), '--config', path.join(dir, 'config.json'), '--host', '127.0.0.1', '--port', String(port), '--data', data, '--static', ROOT, '--demo', '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log.push(String(d))); proc.stderr.on('data', d => log.push(String(d)));
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; ; i++) {
    if (proc.exitCode !== null) throw new Error('сервер не запустился: ' + log.join('').slice(-400));
    if (i > 80) { proc.kill('SIGKILL'); throw new Error('сервер не ответил за 20 с: ' + log.join('').slice(-400)); }
    try { const r = await fetch(url + '/api/v1/health'); if (r.ok) break; } catch (e) { /* ещё запускается */ }
    await sleep(250);
  }
  return { url, dir, data, backups, log, stop() { try { proc.kill('SIGTERM'); } catch (e) { /* уже закрыт */ } setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ok */ } }, 600); } };
}

/* ---------------------------------------------------------------- устройства */
function track(page, logs) {
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => { if (!/\/events|\/relay/.test(r.url())) logs.push('REQFAILED: ' + r.url()); });                // длинный опрос обрывается при закрытии вкладки — это норма
  page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); });
}
async function device(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, opts || {}));
  const page = await ctx.newPage(), logs = []; track(page, logs); return { ctx, page, logs, mobile: !!(opts && opts.isMobile) };
}
async function login(D, srv, u, p) {
  const page = D.page; await page.goto(srv.url + '/index.html'); await page.waitForSelector('#loginUser'); await sleep(900);
  await page.fill('#loginUser', u); await page.fill('#loginPass', p); await (D.mobile ? page.tap('#loginBtn') : page.click('#loginBtn'));
  await page.waitForFunction(() => !document.body.classList.contains('locked') && !!Store.session.user, null, { timeout: 12000 }); await sleep(1200);
  await page.evaluate(() => { window.__alive = 'same-page'; });                                           // метка: страницу не перезагружали
}
async function waitFor(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 10000, polling: 100 }); return true; } catch (e) { return false; } }
async function section(n, title, fn) {
  if (!want(n)) return; console.log('\n[' + n + '] ' + title);
  try { await fn(); } catch (e) { fail++; const em = String(e && e.message || e).split('\n').slice(0, 14).join(' ').replace(/\u001b\[[0-9;]*m/g, ''); fails.push('блок ' + n + ' аварийно завершён :: ' + em); console.log('  ✗ блок ' + n + ' аварийно завершён: ' + em); }
}
const alive = page => page.evaluate(() => window.__alive === 'same-page');
const lastAudit = (page, k) => page.evaluate(key => { const e = Store.audit.list().find(x => x.k === key); return e ? { k: e.k, old: e.old, nw: e.nw, node: e.node, user: e.user || e.by || '', id: e.id } : null; }, k);

(async () => {
  const browser = await chromium.launch(), allLogs = []; let srv = null;
  const bag = {};
  try {
    srv = await startServer(); console.log('сервер синхронизации: ' + srv.url + '  (данные: ' + srv.dir + ')');
    const pc = await device(browser), ph = await device(browser, PHONE), jury = await device(browser, PHONE);
    [pc, ph, jury].forEach(d => allLogs.push(d.logs));
    await login(pc, srv, 'eng.rza', 'admin123'); await login(ph, srv, 'eng.rza', 'admin123'); await login(jury, srv, 'jury.qr', 'jury123');
    Object.assign(bag, { pc, ph, jury });

    /* ---------------------------------------------------------------- 1 */
    await section(1, 'Режим «сервер», без cookie, токен только во вкладке', async () => {
      for (const [n, D] of [['ПК', pc], ['телефон', ph], ['жюри', jury]]) {
        const s = await D.page.evaluate(() => {
          const keys = Object.keys(localStorage), tok = sessionStorage.getItem('abai.s.tok') || '';
          return { mode: Store.sync.mode(), cookie: document.cookie, keys, tokLen: tok.length, tokInLocal: tok ? JSON.stringify(localStorage).indexOf(tok) >= 0 : false, session: sessionStorage.length, remote: Net.mode() };
        });
        ok(s.mode === 'remote' && s.remote === 'remote', n + ': режим «сервер» (Store.sync.mode() и Net.mode() = remote): данные берутся с сервера', JSON.stringify({ mode: s.mode, net: s.remote }));
        ok(s.cookie === '' && (await D.ctx.cookies()).length === 0, n + ': cookie нет совсем (ни document.cookie, ни cookie контекста браузера)', JSON.stringify({ cookie: s.cookie }));
        ok(s.tokLen > 20 && !s.tokInLocal, n + ': токен сессии лежит только в sessionStorage вкладки (' + s.tokLen + ' симв.), в localStorage его нет');
        const bad = s.keys.filter(k => /^abai\.(settings|thresholds|plugins|layouts|audit|plant_state|detected_sensors|pinn_cal|polar|users|session|s\.)/.test(k));
        ok(bad.length === 0, n + ': в localStorage нет настроек, уставок, плагинов, раскладки, журнала и сессии (есть только: ' + s.keys.join(', ') + ')', bad.join(', '));
      }
      ok(await pc.page.evaluate(() => Store.session.user && Store.session.user.id) === await ph.page.evaluate(() => Store.session.user && Store.session.user.id), 'ПК и телефон вошли под одним аккаунтом (один user.id), но это РАЗНЫЕ устройства');
    });

    /* ---------------------------------------------------------------- 2 */
    await section(2, 'Настройки аккаунта: ПК → телефон без перезагрузки, новый вход, чужой аккаунт', async () => {
      const t0 = Date.now();
      await pc.page.evaluate(() => { Store.set('theme', 'light'); Store.set('lang', 'en'); Store.set('accent', '#e8590c'); Store.set('bg', 'mesh'); Store.set('anim', false); Store.set('fps', 30); Store.set('tele', 10); });
      const got = await waitFor(ph.page, () => Store.get('theme') === 'light' && Store.get('lang') === 'en' && Store.get('tele') === 10 && Store.get('fps') === 30, null, 12000);
      ok(got, 'на телефон дошли тема, язык, частота кадров и телеметрия (за ' + (Date.now() - t0) + ' мс)');
      const dom = await ph.page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: document.documentElement.dataset.bg, acc: document.documentElement.style.getPropertyValue('--acc'), noAnim: document.body.classList.contains('no-animations'), lang: I18N.get(), htmlLang: document.documentElement.lang, anim: Store.get('anim'), accent: Store.get('accent'), cookie: document.cookie }));
      ok(dom.theme === 'light' && dom.bg === 'mesh' && dom.acc === '#e8590c' && dom.noAnim && dom.lang === 'en' && /^en/.test(dom.htmlLang), 'на телефоне это видно сразу: светлая тема, фон «mesh», свой акцент, без анимаций, английский язык', JSON.stringify(dom));
      ok(dom.cookie === '' && await alive(ph.page), 'страница телефона не перезагружалась, cookie не появились');
      const txt = await ph.page.evaluate(() => (document.getElementById('btnLogout') || document.body).textContent.replace(/\s+/g, ' ').trim().slice(0, 60));
      ok(await ph.page.evaluate(() => !!document.querySelector('[data-i18n]') && I18N.t('set.exp') === 'Backup export'), 'тексты интерфейса на телефоне переведены на английский без перезагрузки', txt);
      const jr = await jury.page.evaluate(() => ({ theme: Store.get('theme'), lang: Store.get('lang'), anim: Store.get('anim') }));
      ok(jr.theme === 'dark' && jr.lang === 'ru' && jr.anim === true, 'у другого аккаунта (жюри) настройки НЕ изменились — они привязаны к аккаунту, а не к браузеру', JSON.stringify(jr));

      const back = await device(browser, PHONE); allLogs.push(back.logs); bag.back = back;
      await login(back, srv, 'eng.rza', 'admin123');
      const fresh = await back.page.evaluate(() => ({ theme: document.documentElement.dataset.theme, lang: I18N.get(), bg: Store.get('bg'), anim: Store.get('anim'), fps: Store.get('fps'), tele: Store.get('tele'), accent: Store.get('accent') }));
      ok(fresh.theme === 'light' && fresh.lang === 'en' && fresh.bg === 'mesh' && fresh.anim === false && fresh.fps === 30 && fresh.tele === 10 && fresh.accent === '#e8590c', 'новое устройство (чистый браузер) после входа получает ВСЕ настройки аккаунта с сервера', JSON.stringify(fresh));

      await ph.page.evaluate(() => { Store.set('theme', 'amber'); });
      ok(await waitFor(pc.page, () => document.documentElement.dataset.theme === 'amber', null, 10000) && await waitFor(back.page, () => document.documentElement.dataset.theme === 'amber', null, 10000), 'обратное направление: тема, сменённая на телефоне, приходит на ПК и на третье устройство');
      await pc.page.evaluate(() => { Store.set('theme', 'dark'); Store.set('lang', 'ru'); Store.set('accent', null); Store.set('bg', 'waves'); Store.set('anim', true); Store.set('fps', 60); Store.set('tele', 4); });
      ok(await waitFor(ph.page, () => Store.get('lang') === 'ru' && Store.get('theme') === 'dark' && Store.get('anim') === true, null, 12000), 'возврат к исходным настройкам с ПК доезжает так же');
      await back.ctx.close(); delete bag.back;
    });

    /* ---------------------------------------------------------------- 3 */
    await section(3, 'Калибровка уставки U_min 198 → 199 В: ПК → телефон и жюри (журнал, карточка, автор)', async () => {
      for (const D of [pc, ph]) await D.page.evaluate(() => AppShell.show('scada'));
      await sleep(900);
      const before = await ph.page.evaluate(() => Store.thr.get('U_min'));
      ok(before === 198, 'исходная уставка U_min = 198 В (на телефоне)', String(before));
      const t0 = Date.now();
      await pc.page.evaluate(() => ScadaUI.openCalibration('U_min')); await sleep(600);
      await pc.page.fill('#cbInput', '199'); await pc.page.click('#cbApply');
      const got = await waitFor(ph.page, () => Store.thr.get('U_min') === 199, null, 12000), dt = Date.now() - t0;
      ok(got && dt < 6000, 'телефон получил 199 В за ' + dt + ' мс — без «очистить cookie» и без повторного входа');
      ok(await waitFor(jury.page, () => Store.thr.get('U_min') === 199, null, 8000), 'наблюдатель жюри (третье устройство) видит 199 В');
      await waitFor(ph.page, () => Store.audit.list().some(e => e.k === 'ev.setpoint' && /199/.test(String(e.nw))), null, 8000);
      const a = await lastAudit(ph.page, 'ev.setpoint');
      ok(a && /198/.test(String(a.old)) && /199/.test(String(a.nw)) && /LTO-BAT-BUF|U_min/.test(String(a.node)), 'журнал на телефоне: «198 В → 199 В», узел уставки', JSON.stringify(a));
      const tj = Date.now(); await waitFor(jury.page, () => Store.audit.list().some(e => e.k === 'ev.setpoint' && /199/.test(String(e.nw))), null, 10000);
      const aj = await lastAudit(jury.page, 'ev.setpoint'); ok(aj && /199/.test(String(aj.nw)) && aj.id === a.id, 'и у жюри: та же запись журнала (номер ' + (aj && aj.id) + ' = ' + (a && a.id) + ', дошла за ' + (Date.now() - tj) + ' мс после телефона)');
      const card = await ph.page.evaluate(() => { const c = document.querySelector('[data-calib="U_min"]'); return c ? c.closest('.sc').textContent.replace(/\s+/g, ' ') : ''; });
      ok(/199/.test(card), 'карточка уставки на телефоне показывает 199', card.slice(0, 120));
      ok(await alive(ph.page) && await alive(jury.page) && await ph.page.evaluate(() => document.cookie === ''), 'страницы не перезагружались, cookie не появились');
      /* обратно: телефон → ПК (нажатия пальцем) */
      await ph.page.evaluate(() => ScadaUI.openCalibration('U_min')); await sleep(600);
      await ph.page.fill('#cbInput', '198'); await ph.page.tap('#cbApply');
      ok(await waitFor(pc.page, () => Store.thr.get('U_min') === 198, null, 12000), 'возврат 198 В с телефона приходит на ПК');
      /* наблюдатель не может менять уставки */
      const deny = await jury.page.evaluate(() => { const before = Store.thr.get('U_min'); let r = null; try { r = Store.thr.set('U_min', 190); } catch (e) { r = 'throw'; } return { before, r: typeof r === 'object' ? JSON.stringify(r) : String(r), after: Store.thr.get('U_min') }; });
      await sleep(1500);
      ok(await pc.page.evaluate(() => Store.thr.get('U_min')) === 198 && await jury.page.evaluate(() => Store.thr.get('U_min')) === 198, 'жюри (только просмотр) не смогло изменить уставку: у всех осталось 198 В', JSON.stringify(deny));
    });

    /* ---------------------------------------------------------------- 4 */
    await section(4, 'Плагины: включение на одном устройстве → ряд на другом, журнал, права', async () => {
      for (const D of [pc, ph]) await D.page.evaluate(() => AppShell.show('plugins'));
      await sleep(900);
      const ID = 'IEC61850-RX-TAP';
      const st = D => D.page.evaluate(id => { const i = document.querySelector('input[data-pl-on="' + id + '"]'); return i ? { checked: i.checked, on: i.closest('.pl-row').dataset.on, store: Store.plugins.enabled(id) } : null; }, ID);
      const s0 = await st(ph); ok(s0 && s0.checked === (s0.on === '1') && s0.store === s0.checked, 'плагин ' + ID + ' есть в списке на телефоне (сейчас ' + (s0 && s0.checked ? 'включён' : 'выключен') + ')', JSON.stringify(s0));
      const want1 = !s0.checked;
      await pc.page.evaluate(a => { const i = document.querySelector('input[data-pl-on="' + a.id + '"]'); i.checked = a.on; i.dispatchEvent(new Event('change', { bubbles: true })); }, { id: ID, on: want1 });
      ok(await waitFor(ph.page, (a) => { const i = document.querySelector('input[data-pl-on="' + a.id + '"]'); return !!i && i.checked === a.on && i.closest('.pl-row').dataset.on === (a.on ? '1' : '0'); }, { id: ID, on: want1 }, 12000), 'переключатель на ПК → ряд плагина на телефоне сам переключился (' + (want1 ? 'включён' : 'выключен') + ')');
      ok(await ph.page.evaluate(a => Store.plugins.enabled(a.id) === a.on, { id: ID, on: want1 }), 'и в хранилище телефона состояние то же');
      ok(await waitFor(jury.page, (a) => Store.plugins.enabled(a.id) === a.on, { id: ID, on: want1 }, 8000), 'у наблюдателя жюри — тоже');
      await waitFor(ph.page, (k) => Store.audit.list().some(e => e.k === k && e.node === 'IEC61850-RX-TAP'), want1 ? 'ev.plugin.on' : 'ev.plugin.off', 8000);
      const a = await lastAudit(ph.page, want1 ? 'ev.plugin.on' : 'ev.plugin.off'); ok(a && a.node === ID, 'журнал на телефоне: запись «' + (want1 ? 'плагин включён' : 'плагин выключен') + '» — ' + ID, JSON.stringify(a));
      await ph.page.evaluate(a => { const i = document.querySelector('input[data-pl-on="' + a.id + '"]'); i.checked = !a.on; i.dispatchEvent(new Event('change', { bubbles: true })); }, { id: ID, on: want1 });
      ok(await waitFor(pc.page, (a) => { const i = document.querySelector('input[data-pl-on="' + a.id + '"]'); return !!i && i.checked === a.on; }, { id: ID, on: !want1 }, 12000), 'обратно: переключатель на телефоне → ряд на ПК');
      const hostile = await jury.page.evaluate(() => { try { return JSON.stringify(Store.plugins.setOn('IEC61850-RX-TAP', false)); } catch (e) { return 'throw'; } });
      await sleep(1200);
      ok(await pc.page.evaluate(a => Store.plugins.enabled(a.id) === a.on, { id: ID, on: !want1 }), 'наблюдатель жюри не может переключить плагин: состояние на ПК не изменилось', hostile);
      await shot(ph.page, 's6-live-plugins-phone.png');
    });

    /* ---------------------------------------------------------------- 5 */
    await section(5, 'Подстанция и полярная ночь: блэкаут, сброс, расписание по датам', async () => {
      await pc.page.evaluate(() => AppShell.show('scada')); await ph.page.evaluate(() => AppShell.show('scada')); await sleep(1500);
      ok(await waitFor(pc.page, () => PINN.state().scenario === 'none', null, 8000) && await ph.page.evaluate(() => PINN.state().scenario === 'none'), 'исходно подстанция в штатном режиме на всех устройствах');
      const t0 = Date.now();
      await ph.page.evaluate(() => PINN.scenario('blackout'));
      const pcSees = await waitFor(pc.page, () => PINN.state().scenario === 'blackout' && PINN.state().U < 5, null, 14000), juSees = await waitFor(jury.page, () => PINN.state().scenario === 'blackout', null, 14000);
      ok(pcSees && juSees, 'блэкаут, запущенный на ТЕЛЕФОНЕ, идёт на ПК и у жюри (за ' + (Date.now() - t0) + ' мс): напряжение упало, сценарий «blackout»');
      ok(await waitFor(pc.page, () => PINN.state().alarm.active && PINN.state().alarm.kind === 'blackout', null, 8000) && await waitFor(ph.page, () => PINN.state().alarm.active, null, 8000), 'авария «потеря питания» одна и та же на обоих устройствах');
      await waitFor(pc.page, () => Store.audit.list().some(e => /scenario|alarm/.test(e.k)), null, 8000);
      const ev = await pc.page.evaluate(() => Store.audit.list().filter(e => /scenario|alarm|blackout/.test(e.k)).slice(0, 3).map(e => e.k + ' / ' + (e.user || e.by || '')));
      ok(ev.length >= 1, 'в журнале аудита есть записи о сценарии / аварии (' + ev.join('; ') + ')');
      await pc.page.evaluate(() => PINN.scenario('reset'));
      ok(await waitFor(ph.page, () => PINN.state().scenario === 'none' && PINN.state().U > 100, null, 14000) && await waitFor(jury.page, () => PINN.state().scenario === 'none', null, 14000), 'сброс в штатный режим с ПК возвращает питание на телефоне и у жюри');

      const pol0 = await ph.page.evaluate(() => Store.polar.get());
      await pc.page.evaluate(() => Store.polar.set({ enabled: true, yearly: true, from: '12-01', to: '12-31' }));
      ok(await waitFor(ph.page, () => Store.polar.get().from === '12-01' && document.documentElement.dataset.polar === '1', null, 12000) && await waitFor(jury.page, () => document.documentElement.dataset.polar === '1', null, 12000), 'полярная ночь 01.12 → 31.12, включённая администратором на ПК, наступила на телефоне и у жюри (даты станции UTC+7)');
      await waitFor(ph.page, () => Store.audit.list().some(e => e.k === 'ev.cfg.polar'), null, 8000);
      const pa = await lastAudit(ph.page, 'ev.cfg.polar'); ok(pa && /12-01/.test(String(pa.nw)), 'запись журнала «изменено расписание полярной ночи» на телефоне', JSON.stringify(pa));
      await pc.page.evaluate(() => Store.polar.set({ enabled: true, yearly: true, from: '06-01', to: '06-30' }));
      ok(await waitFor(ph.page, () => document.documentElement.dataset.polar === '0', null, 12000), 'расписание на июнь → на телефоне полярная ночь сама выключилась (сегодня декабрь)');
      const op = await device(browser, PHONE); allLogs.push(op.logs); bag.op = op;
      await login(op, srv, 'disp.smena', 'operator123');
      const opRes = await op.page.evaluate(() => Store.polar.set({ enabled: true, yearly: true, from: '01-01', to: '12-31' }));
      await sleep(1200);
      ok(opRes && opRes.ok === false && opRes.reason === 'PERM' && await pc.page.evaluate(() => Store.polar.get().from) === '06-01', 'диспетчер (не администратор) не может менять полярную ночь: отказ PERM, расписание не изменилось', JSON.stringify(opRes));
      await pc.page.evaluate((p) => Store.polar.set({ enabled: p.enabled, yearly: p.yearly !== false, from: p.from, to: p.to }), pol0);
      ok(await waitFor(op.page, (p) => Store.polar.get().from === p.from, pol0, 12000), 'расписание вернули — доехало даже до диспетчера, который его менять не может');
      await op.ctx.close(); delete bag.op;
    });

    /* ---------------------------------------------------------------- 6 */
    await section(6, 'Раскладка графа аккаунта: ПК → телефон (граф открыт), новый вход, сброс', async () => {
      await pc.page.evaluate(() => AppShell.show('graph')); await ph.page.evaluate(() => AppShell.show('graph')); await sleep(3500);
      const pos0 = await ph.page.evaluate(() => ObsidianGraph.layout());
      const wasPhone = await ph.page.evaluate(() => ObsidianGraph.stats().portrait), wasPc = await pc.page.evaluate(() => ObsidianGraph.stats().portrait);
      ok(wasPhone === true && wasPc === false, 'на ПК граф «широкий», на телефоне повёрнут (портрет) — раскладка хранится в общей «широкой» системе координат', 'pc=' + wasPc + ' phone=' + wasPhone);
      await pc.page.evaluate(() => { const n = ObsidianGraph.byId('bus1'); n.x += 90; n.y -= 60; n.pin = true; n.fx = n.x; n.fy = n.y; });
      const want = await pc.page.evaluate(() => { const l = ObsidianGraph.layout(); return l.bus1; });
      await pc.page.evaluate(() => ObsidianGraph.saveLayout());
      const t0 = Date.now();
      const moved = await waitFor(ph.page, (w) => { const l = ObsidianGraph.layout().bus1; return Math.abs(l[0] - w[0]) < 1 && Math.abs(l[1] - w[1]) < 1 && l[2] === 1; }, want, 14000);
      ok(moved, 'шарик «bus1», передвинутый и закреплённый на ПК, на ТЕЛЕФОНЕ (граф уже открыт) сам переехал на то же место (' + (Date.now() - t0) + ' мс)', JSON.stringify({ want, got: await ph.page.evaluate(() => ObsidianGraph.layout().bus1) }));
      ok(await ph.page.evaluate(() => ObsidianGraph.pins().indexOf('bus1') >= 0) && await alive(ph.page), 'на телефоне он закреплён, страница не перезагружалась');
      ok(await waitFor(ph.page, () => !ObsidianGraph.stats().gliding, null, 4000), 'переезд плавный и завершается (не зависает)');
      const echo = await ph.page.evaluate(() => ({ dirty: ObsidianGraph.stats().layoutSaved, moved: JSON.stringify(ObsidianGraph.layout().bus1) }));
      await sleep(1500);
      ok(await pc.page.evaluate(() => JSON.stringify(ObsidianGraph.layout().bus1)) === echo.moved, 'раскладка не «гуляет» между устройствами: эхо собственной записи ничего не меняет', JSON.stringify(echo));
      await shot(ph.page, 's6-live-graph-phone.png');

      const back = await device(browser, PHONE); allLogs.push(back.logs); bag.back = back;
      await login(back, srv, 'eng.rza', 'admin123'); await back.page.evaluate(() => AppShell.show('graph')); await sleep(3000);
      ok(await back.page.evaluate((w) => { const l = ObsidianGraph.layout().bus1; return Math.abs(l[0] - w[0]) < 1 && Math.abs(l[1] - w[1]) < 1 && ObsidianGraph.pins().indexOf('bus1') >= 0; }, want), 'новое устройство после входа открывает граф сразу с этой же раскладкой аккаунта');
      const jl = await jury.page.evaluate(() => { AppShell.show('graph'); return 1; }); await sleep(3000);
      ok(await jury.page.evaluate((w) => { const l = ObsidianGraph.layout().bus1; return Math.abs(l[0] - w[0]) > 1 || Math.abs(l[1] - w[1]) > 1; }, want) && jl === 1, 'у другого аккаунта (жюри) раскладка своя: шарик стоит на исходном месте');

      await pc.page.evaluate(() => ObsidianGraph.resetLayout());
      ok(await waitFor(ph.page, (p) => { const l = ObsidianGraph.layout().bus1; return Math.abs(l[0] - p[0]) < 12 && Math.abs(l[1] - p[1]) < 12 && ObsidianGraph.pins().indexOf('bus1') < 0 && !ObsidianGraph.stats().gliding; }, pos0.bus1, 14000), '«Сбросить раскладку» на ПК возвращает шарики на исходные места и на телефоне; закрепление снято');
      await back.ctx.close(); delete bag.back;
    });

    /* ---------------------------------------------------------------- 7 */
    await section(7, 'Сессии: список устройств, отключить устройство, выйти везде кроме этого', async () => {
      await pc.page.evaluate(() => ProfileUI.open('dev')); await sleep(1500);
      const rows = await pc.page.evaluate(() => [...document.querySelectorAll('#dvList .dv-card')].map(c => ({ here: c.dataset.here, online: c.dataset.online, kick: !!c.querySelector('[data-dv="kick-dev"]'), name: (c.querySelector('.dv-name') || {}).textContent })));
      ok(rows.length >= 2 && rows.filter(r => r.here === '1').length === 1 && rows.some(r => r.kick), 'в «Профиле → Устройства» на ПК видны ПК («это устройство») и телефон с кнопкой отключения', JSON.stringify(rows));
      const phoneKey = await pc.page.evaluate(async () => { const l = await UsersDB.sessions.list(false); const me = l.find(s => s.current); const other = l.find(s => !s.current && s.dev !== me.dev); return other ? other.uid + '|' + other.dev : ''; });
      ok(!!phoneKey, 'сервер отдаёт список сессий аккаунта (устройство телефона найдено)');
      await pc.page.click('#dvList [data-dv="kick-dev"][data-key="' + phoneKey + '"]'); await sleep(500);
      ok(await pc.page.evaluate(k => /btn-err/.test(document.querySelector('#dvList [data-dv="kick-dev"][data-key="' + k + '"]').className), phoneKey), 'первое нажатие только «взводит» кнопку (красная, нужно подтвердить)');
      await pc.page.click('#dvList [data-dv="kick-dev"][data-key="' + phoneKey + '"]');
      const t0 = Date.now(), out = await waitFor(ph.page, () => document.body.classList.contains('locked') && !Store.session.user, null, 15000);
      ok(out, 'телефон сам вернулся на экран входа (за ' + (Date.now() - t0) + ' мс), без обновления страницы и без «очистить cookie»');
      ok(await alive(ph.page) && await pc.page.evaluate(() => !document.body.classList.contains('locked') && !!Store.session.user), 'страница телефона не перезагружалась; ПК остался в системе');
      await login(ph, srv, 'eng.rza', 'admin123');
      ok(await ph.page.evaluate(() => !!Store.session.user), 'после нового входа телефон снова в системе (новая сессия)');
      /* выйти везде, кроме этого — ПК остаётся, телефон и жюри-устройство (другой аккаунт) не затрагиваются кроме телефона */
      await pc.page.evaluate(() => ProfileUI.open('dev')); await sleep(1500);
      await pc.page.click('#dvKickOthers'); await sleep(400); await pc.page.click('#dvKickOthers');
      ok(await waitFor(ph.page, () => document.body.classList.contains('locked') && !Store.session.user, null, 15000), '«Выйти на всех устройствах, кроме этого»: телефон отключён');
      ok(await pc.page.evaluate(() => !document.body.classList.contains('locked') && !!Store.session.user) && await jury.page.evaluate(() => !document.body.classList.contains('locked') && !!Store.session.user), 'ПК остался в системе, и чужой аккаунт (жюри) не затронут');
      await login(ph, srv, 'eng.rza', 'admin123');
    });

    /* ---------------------------------------------------------------- 8 */
    await section(8, 'Автобэкап на сервере: файлы, лимит, журнал; в интерфейсе кнопки нет', async () => {
      const list = () => (fs.existsSync(srv.backups) ? fs.readdirSync(srv.backups).filter(f => /^abai-.*\.db$/.test(f)).sort() : []);
      await sleep(1500); const f0 = list();
      ok(f0.length >= 1, 'сервер сам сделал копию базы без нажатия на кнопку (' + f0.length + ' файл(ов) в папке backups)', f0.join(', '));
      await sleep(26000); const f1 = list();
      ok(f1.length >= 2 && f1.length <= 3 && f1[f1.length - 1] > f0[f0.length - 1], 'раз в ~11 с появляются новые копии, старые удаляются: хранится не больше 3 (' + f1.length + '), последняя новее первой', f1.join(', '));
      ok(f1.every(f => fs.statSync(path.join(srv.backups, f)).size > 4096), 'файлы копий не пустые (SQLite-база)');
      ok(await waitFor(pc.page, () => Store.audit.list().some(e => e.k === 'ev.cfg.autobackup'), null, 12000), 'в журнале аудита (у администратора на ПК) есть запись «Автоматическая копия данных создана»');
      const ui = await pc.page.evaluate(() => {
        const w = document.getElementById('mSettings') || document.getElementById('view-settings') || document.body;
        const hits = [...w.querySelectorAll('[id],[data-i18n],button,label')].filter(e => /auto-?back|автобэкап|автокопи|автоматическ\w+ (бэкап|копи|резерв)/i.test((e.id || '') + ' ' + (e.getAttribute('data-i18n') || '') + ' ' + (e.textContent || ''))).map(e => (e.id || e.className || e.tagName) + ':' + (e.textContent || '').trim().slice(0, 40));
        return { hits, manual: !!document.getElementById('btnBackup') };
      });
      ok(ui.hits.length === 0 && ui.manual, 'в настройках НЕТ кнопки / переключателя автобэкапа (он настраивается в config.json сервера), а ручной «Экспорт бэкапа» остался', JSON.stringify(ui));
    });

    /* ---------------------------------------------------------------- 9 */
    await section(9, 'Б7: счётчики журнала и статусы датчиков на ПК и телефоне совпадают (блэкаут, калибровка, сброс)', async () => {
      const tabs = D => D.page.evaluate(() => [...document.querySelectorAll('#auditSections .au-tab')].map(t => t.dataset.sec + '=' + ((t.querySelector('.au-n') || {}).textContent || '').trim()).join(' '));
      const foot = D => D.page.evaluate(() => ((document.getElementById('auditFoot') || {}).textContent || '').replace(/\s+/g, ' ').trim());
      const cards = D => D.page.evaluate(() => [...document.querySelectorAll('#sensorGrid .sc')].map(c => c.dataset.sid + ':' + c.dataset.st).sort().join(' '));
      const converge = async (get, ms) => { let a = '', b = '', same = 0; const t0 = Date.now(); while (Date.now() - t0 < ms) { a = await get(pc); b = await get(ph); same = a === b && a ? same + 1 : 0; if (same >= 3) break; await sleep(400); } return { a, b, same: same >= 3 }; };
      const num = (t, id) => +((new RegExp('(?:^| )' + id + '=(\\d+)').exec(t) || [])[1] || -1);
      for (const D of [pc, ph]) await D.page.evaluate(() => { PINN.scenario('reset'); AppShell.show('audit'); }); await sleep(2500);
      const ids = D => D.page.evaluate(() => Store.audit.list().map(e => e.id + ' ' + e.k + ' ' + (e.user || e.by || '') + ' ' + (e.node || '')));
      const diff = async () => { const A = await ids(pc), B = await ids(ph), sa = new Set(A), sb = new Set(B); return { onlyPc: A.filter(x => !sb.has(x)).slice(0, 8), onlyPhone: B.filter(x => !sa.has(x)).slice(0, 8) }; };
      const c0 = await converge(tabs, 12000); ok(c0.same && /all=\d+/.test(c0.a), 'исходно на ПК и телефоне одни и те же счётчики подразделов журнала (' + c0.a + ')', JSON.stringify(c0) + ' ' + JSON.stringify(await diff()));
      await ph.page.evaluate(() => PINN.scenario('blackout')); await waitFor(pc.page, () => PINN.state().scenario === 'blackout' && PINN.state().alarm.active, null, 14000); await sleep(2500);
      await pc.page.evaluate(() => ScadaUI.openCalibration('U_min')); await sleep(600); await pc.page.fill('#cbInput', '197'); await pc.page.click('#cbApply'); await sleep(1500);
      const c1 = await converge(tabs, 14000), f1 = { a: await foot(pc), b: await foot(ph) };
      ok(c1.same, 'после блэкаута (запущен на телефоне) и калибровки (на ПК) счётчики подразделов совпали (' + c1.a + ')', JSON.stringify(c1));
      ok(num(c1.a, 'all') >= num(c0.a, 'all') + 3 && num(c1.a, 'sensors') >= num(c0.a, 'sensors') + 1, 'счётчик «Все события» вырос минимум на 3 (аварии, сценарий, калибровка), «Датчики и оборудование» — минимум на 1 (калибровка)', c0.a + ' → ' + c1.a);
      ok(f1.a === f1.b && /\d+/.test(f1.a), 'подпись под таблицей («Записей: N») одинакова на обоих устройствах: «' + f1.a + '»', JSON.stringify(f1));
      const sum = x => ['users', 'sensors', 'pinn', 'system'].reduce((n, k) => n + num(x, k), 0); ok(sum(c1.a) === num(c1.a, 'all') && sum(c1.b) === num(c1.b, 'all'), 'сумма четырёх подразделов равна «Все событий» на каждом устройстве', c1.a);
      for (const D of [pc, ph]) await D.page.evaluate(() => AppShell.show('scada')); await sleep(1200);
      const s1 = await converge(cards, 12000); ok(s1.same && s1.a.split(' ').length >= 3, 'во время блэкаута статусы карточек датчиков совпадают на ПК и телефоне (' + s1.a.split(' ').length + ' карточек)', JSON.stringify(s1));
      const bad1 = await ph.page.evaluate(() => [...document.querySelectorAll('#sensorGrid .sc')].filter(c => c.dataset.st && c.dataset.st !== 'ok').length); ok(bad1 >= 1, 'во время блэкаута хотя бы одна карточка не «Норма» — то же, что видно на ПК (' + bad1 + ')');
      await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(ph.page, () => PINN.state().scenario === 'none' && !PINN.state().alarm.active, null, 15000); await sleep(1500);
      await pc.page.evaluate(() => ScadaUI.openCalibration('U_min')); await sleep(600); await pc.page.fill('#cbInput', '198'); await pc.page.click('#cbApply');
      await waitFor(ph.page, () => Store.thr.get('U_min') === 198, null, 12000); await sleep(1500);
      const s2 = await converge(cards, 12000); ok(s2.same, 'после сброса статусы датчиков снова совпадают, «мигающего Внимания» на одном устройстве без другого нет (' + s2.a.split(' ').length + ' карточек)', JSON.stringify(s2));
      const bad2 = await Promise.all([pc, ph].map(D => D.page.evaluate(() => [...document.querySelectorAll('#sensorGrid .sc')].filter(c => c.dataset.st && c.dataset.st !== 'ok').length))); ok(bad2[0] === bad2[1], 'число карточек не в «Норме» одинаково на ПК и телефоне (' + bad2.join(' = ') + ')');
      for (const D of [pc, ph]) await D.page.evaluate(() => AppShell.show('audit')); await sleep(900);
      const c2 = await converge(tabs, 14000); ok(c2.same, 'в конце счётчики журнала всё ещё одинаковы (' + c2.a + ')', JSON.stringify(c2));
    });
  } finally {
    for (const k of Object.keys(bag)) { try { await bag[k].ctx.close(); } catch (e) { /* ok */ } }
    await browser.close(); if (srv) srv.stop();
  }

  /* ---------------------------------------------------------------- итог */
  const flat = allLogs.reduce((a, l) => a.concat(l), []).filter(l => !/favicon/.test(l)), errs = flat.filter(l => !EXPECTED.test(l));
  if (want(99) || !ONLY.length) { console.log('\n[99] Консоль: 0 ошибок, 0 предупреждений (кроме ожидаемых отказов 401/403 отключённым устройствам и наблюдателю)'); ok(errs.length === 0, 'консоль чиста за все блоки', errs.slice(0, 6).join(' || ')); }
  console.log('\n==== ИТОГ (этап 6, живая синхронизация): ' + pass + ' ✓ / ' + fail + ' ✗ ===='); if (fail) { console.log(fails.map(f => ' ✗ ' + f).join('\n')); process.exit(1); }
})();
