/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage1-extra.js
   Дополнительный набор (27 проверок): окна кода ±30 с, камера (fake device; с BarcodeDetector и без него), file://, мобильный #app без переполнения, клавиатура.
   Запуск (из корня проекта):
     python3 -m http.server 8765 --bind 127.0.0.1 &            # сервер статики
     NODE_PATH=$(npm root -g) node tests/e2e-stage1-extra.js                  # нужен playwright (npm i -g playwright) и Chromium
   Переменная ABAI_URL переопределяет адрес страницы. Скриншоты кладутся в tests/out/. Код выхода 0 = всё зелёное. */
const { chromium } = require('playwright');
let pass = 0, fail = 0; const fails = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; fails.push(n + (x ? ' :: ' + x : '')); console.log('  ✗ ' + n + (x ? ' → ' + x : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const URL = process.env.ABAI_URL || 'http://127.0.0.1:8765/index.html';
/* этап 6: аккаунт жюри при первом входе видит обучающий тур «1 взгляда» (окно поверх экрана). Старые наборы проверяют другое, поэтому «нажимают» пропуск сами; сам тур проверяет tests/e2e-stage6.js */
const SKIP_TOUR = () => { const go = () => new MutationObserver(() => { const b = document.querySelector('.tour [data-t=skip]'); if (b) b.click(); }).observe(document.documentElement, { childList: true, subtree: true }); if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go); };
async function mk(browser, opts) { const ctx = await browser.newContext(opts); await ctx.addInitScript(() => { window.ABAI_CONFIG = Object.assign({}, window.ABAI_CONFIG || {}, { API_BASE: 'none' }); }); await ctx.addInitScript(SKIP_TOUR); const page = await ctx.newPage(); const logs = [];   // без пробы /api/v1/health: статический тест-сервер ответил бы 404 в консоль
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); }); page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => logs.push('REQFAILED: ' + r.url())); page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); }); return { ctx, page, logs }; }
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

  console.log('\n[A] Окна кода: ротация каждые 30 с, соседние окна, чужие коды');
  let { ctx, page, logs } = await mk(browser, { viewport: { width: 1440, height: 900 } });
  await page.goto(URL); await sleep(1000); await page.click('#qrBtn'); await sleep(1000);
  const w = await page.evaluate(() => {
    const real = Date.now.bind(Date), J = UsersDB.jury, at = off => { Date.now = () => real() + off; const c = J.code(); Date.now = real; return c; };
    const c0 = at(0), cN = at(30000), cP = at(-30000), c2 = at(60000), cM2 = at(-60000);
    return { c0, cN, cP, c2, cM2, vCur: J.verify(c0), vNext: J.verify(cN), vPrev: J.verify(cP), vFar: J.verify(c2) || J.verify(cM2), vUni: J.verify('261126'), vBad: J.verify('12345'), vTxt: J.verify('abc123') };
  });
  ok(w.c0 !== w.cN && w.c0 !== w.cP, 'код меняется от окна к окну', JSON.stringify([w.c0, w.cN, w.cP]));
  ok(w.vCur && w.vNext && w.vPrev, 'verify принимает текущее, предыдущее и следующее окна (допуск расхождения часов ±30 с)');
  ok(!w.vFar, 'verify отклоняет код на 2 окна дальше (±60 с)', String(w.vFar));
  ok(w.vUni, 'универсальный PIN 261126 принимается'); ok(!w.vBad && !w.vTxt, 'короткие/нецифровые строки отклоняются');
  const before = await page.evaluate(() => Array.from(document.querySelectorAll('#drawer .code b')).map(b => b.textContent).join(''));
  w.url0 = await page.evaluate(() => QRJury.state().url);
  await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 31000; });
  await sleep(450);
  const after = await page.evaluate(() => [Array.from(document.querySelectorAll('#drawer .code b')).map(b => b.textContent).join(''), UsersDB.jury.code(), QRJury.state().url]);
  ok(after[0] !== before && after[0] === after[1], 'ячейки PIN обновились при смене окна без перезагрузки', before + ' → ' + after[0]);
  ok(/#abai-qr=/.test(after[2]) && after[2] !== w.url0 && after[2].indexOf(after[1]) < 0, 'ссылка QR выпущена заново (новый токен) и не содержит кода', after[2].slice(0, 60));
  await ctx.close();

  /* этап 4: оверлей камеры открывается только там, где код можно распознать (есть BarcodeDetector); в headless Chromium его нет — подменяем */
  console.log('\n[B] Камера: оверлей сканера (fake device, BarcodeDetector подменён)');
  ({ ctx, page, logs } = await mk(browser, { viewport: { width: 1440, height: 900 }, permissions: ['camera'] }));
  await ctx.addInitScript(() => { window.BarcodeDetector = class { static async getSupportedFormats() { return ['qr_code']; } async detect() { return []; } }; });
  await page.goto(URL); await sleep(1000); await page.click('#qrBtn'); await sleep(900); await page.click('#drawer .tabs [data-tab="phone"]'); await sleep(400);
  await page.click('#camBtn'); await sleep(1500);
  const cam = await page.evaluate(() => ({ vis: !document.getElementById('cam').hidden, msg: document.getElementById('camMsg').textContent, hasStream: !!document.getElementById('camVideo').srcObject }));
  ok(cam.vis && cam.msg.length > 5, 'оверлей камеры открыт и показывает статус', JSON.stringify(cam));
  ok(cam.hasStream || /не поддерж|недоступн|запрещ/.test(cam.msg), 'поток получен (fake) либо понятное сообщение', JSON.stringify(cam));
  await page.click('#camClose'); await sleep(400);
  ok(await page.evaluate(() => document.getElementById('cam').hidden && !document.getElementById('camVideo').srcObject), 'закрытие останавливает камеру и скрывает оверлей');
  ok(logs.length === 0, 'консоль чистая (камера)', logs.join(' | ')); await ctx.close();

  console.log('\n[B2] Камера без BarcodeDetector (Firefox / Safari): вместо пустого видео — подсказка');
  ({ ctx, page, logs } = await mk(browser, { viewport: { width: 1440, height: 900 }, permissions: ['camera'] }));
  await page.goto(URL); await sleep(1000); await page.click('#qrBtn'); await sleep(900); await page.click('#drawer .tabs [data-tab="phone"]'); await sleep(400);
  await page.click('#camBtn'); await sleep(600);
  const cam2 = await page.evaluate(() => { const m = document.getElementById('qrMsg'); return { ov: !document.getElementById('cam').hidden, stream: !!document.getElementById('camVideo').srcObject, msg: m.hidden ? '' : m.textContent.trim(), want: I18N.t('cam.nodet') }; });
  ok(!cam2.ov && !cam2.stream, 'оверлей не открывается и камера не включается: распознать код всё равно нечем', JSON.stringify(cam2));
  ok(cam2.msg === cam2.want && cam2.msg.length > 20, 'сразу показана подсказка: штатная камера телефона или ввод 6 цифр', cam2.msg.slice(0, 60));
  ok(logs.length === 0, 'консоль чистая (камера без детектора)', logs.join(' | ')); await ctx.close();

  console.log('\n[C] Открытие файла напрямую (file://)');
  ({ ctx, page, logs } = await mk(browser, { viewport: { width: 1440, height: 900 } }));
  await page.goto('file://' + require('path').resolve(__dirname, '../index.html')); await sleep(1500);
  ok(await page.evaluate(() => document.body.classList.contains('locked') && FrostCanvas.ok && document.getElementById('bgCanvas').width > 100), 'экран входа и фон работают с file://');
  const lk = await page.evaluate(() => UsersDB.jury.link());
  ok(/^http:\/\/192\.168\.4\.1:8000\/#abai-qr=[A-Za-z0-9_.-]+$/.test(lk), 'ссылка QR при file:// — адрес стенда http://192.168.4.1:8000/ + токен в #', lk.slice(0, 70));
  await page.click('#qrBtn'); await sleep(900); await page.click('#qrJury'); await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 5000 }); ok(true, 'тестовый вход жюри работает с file://');
  ok(logs.length === 0, 'консоль чистая (file://)', logs.join(' | ')); await ctx.close();

  console.log('\n[D] Мобильный #app после входа: нет горизонтального переполнения');
  ({ ctx, page, logs } = await mk(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }));
  await page.goto(URL); await sleep(1000); await page.fill('#loginUser', 'eng.rza'); await page.fill('#loginPass', 'admin123'); await page.tap('#loginBtn');
  await page.waitForFunction(() => !document.body.classList.contains('locked')); await sleep(800);
  const sw = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(sw[0] === sw[1] && sw[1] === 390, 'ширина страницы = 390 (без раздувания viewport)', JSON.stringify(sw));
  await page.tap('#btnProfileM'); await sleep(600); await page.tap('#btnLogout'); await sleep(700); ok(await page.evaluate(() => document.body.classList.contains('locked')), 'выход с телефона возвращает экран входа');
  const sw2 = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(sw2[0] === sw2[1], 'после выхода ширина снова 390', JSON.stringify(sw2));
  ok(logs.length === 0, 'консоль чистая (мобильный #app)', logs.join(' | ')); await ctx.close();

  console.log('\n[E] Клавиатура и фокус');
  ({ ctx, page, logs } = await mk(browser, { viewport: { width: 1440, height: 900 } }));
  await page.goto(URL); await sleep(1000);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'loginUser'), 'автофокус на поле логина');
  await page.keyboard.type('eng.rza'); await page.keyboard.press('Enter'); await sleep(200);
  ok(await page.evaluate(() => document.activeElement.id === 'loginPass'), 'Enter в логине переводит фокус на пароль');
  await page.keyboard.type('admin123'); await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.body.classList.contains('locked'), null, { timeout: 6000 }); ok(true, 'Enter в пароле — вход с клавиатуры');
  await page.click('#btnProfile'); await sleep(600); await page.click('#btnLogout'); await sleep(600);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'loginUser'), 'после выхода фокус возвращается на логин');
  ok(logs.length === 0, 'консоль чистая (клавиатура)', logs.join(' | ')); await ctx.close();

  await browser.close();
  console.log('\n==== ИТОГ (extra): ' + pass + ' ✓ / ' + fail + ' ✗ ===='); if (fails.length) console.log('ПРОВАЛЫ:\n - ' + fails.join('\n - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
