/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage6-plugins.js
   БАЗОВЫЕ ПЛАГИНЫ РЕАЛЬНО ДЕЙСТВУЮТ (этап 6, Б16) — на настоящем сервере и в настоящем Chromium. Тест САМ поднимает server/abai_server.py (чистая база) и маленький приёмник
   «вебхука» на свободном порту (адрес приёмника с «секретом» в пути передаётся серверу ТОЛЬКО переменной окружения ABAI_WEBHOOK_URL), затем открывает три «устройства»:
   ПК (администратор), телефон 375×812 (администратор) и наблюдателя жюри (телефон) — у каждого свой контекст: свои cookie, localStorage и sessionStorage.
   Синтез речи в контексты подставляется заглушкой, записывающей, что и на каком языке «произнесено» (настоящий звук в тесте не нужен — проверяется, что приложение отдало браузеру).
   Блоки (ABAI_ONLY=1,2 — только указанные; код выхода 0 = всё зелёное):
     1  EXPORT-XLSX-PDF: кнопки «Экспорт .XLSX» и «PDF / печать» появляются и исчезают вместе с плагином на ВСЕХ устройствах; .xlsx и .csv скачиваются и читаются;
        печатный лист (PDF) собирается без разметки из данных, правила печати включаются только на время печати, настоящий PDF строится
     2  Паспорт узла: .xlsx (EXPORT) и «для nanoCAD» (NANOCAD-PASSPORT: .xlsx / .csv, формат меняется на ПК → кнопка на телефоне)
     3  VOICE-ALARM-TTS: тревога озвучивается у сотрудников на всех устройствах, у жюри — тишина; «Проверить голос»; язык и скорость из параметров
     4  TG-WEBHOOK-GATE: тревога в браузере → сервер → приёмник; выключенный плагин молчит; адрес и ключ не покидают сервер (интерфейс, /health, /state, журнал, хранилище)
     5  Телефон 375×812: журнал, список плагинов и инспектор без горизонтальной прокрутки, кнопки в пределах экрана
     99 Консоль: 0 ошибок (кроме ожидаемых отказов 401/403)
   Запуск (из корня проекта; нужен python3, статический сервер не нужен — клиент раздаёт сам сервер):
     NODE_PATH=$(npm root -g) node tests/e2e-stage6-plugins.js */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), net = require('net'), http = require('http'), path = require('path'), cp = require('child_process'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitUntil = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(200); } return false; };   // опрос условия, проверяемого из Node (например, ответа сервера)
const ONLY = (process.env.ABAI_ONLY || '').split(',').filter(Boolean), want = n => !ONLY.length || ONLY.indexOf(String(n)) >= 0;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const EXPECTED = /status of 40[13]|HTTP 40[13]:/;
const SECRET = 'SECRET-TOKEN-7f3a', CHAT = '-1001234';
const EX = 'EXPORT-XLSX-PDF', VO = 'VOICE-ALARM-TTS', TG = 'TG-WEBHOOK-GATE', CAD = 'NANOCAD-PASSPORT';

/* ---------------------------------------------------------------- приёмник вебхука */
function startReceiver() {
  const got = []; const srv = http.createServer((q, r) => { const b = []; q.on('data', d => b.push(d)); q.on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(b).toString('utf8')); } catch (e) { /* не JSON */ } got.push({ at: Date.now(), method: q.method, url: q.url, ua: q.headers['user-agent'] || '', ct: q.headers['content-type'] || '', json }); r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"ok":true}'); }); });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res({ got, port: srv.address().port, stop: () => srv.close() })));
}
/* ---------------------------------------------------------------- сервер */
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function startServer(rx) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abai-plug-')), port = await freePort();
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'config.json'), 'utf8')), data = path.join(dir, 'data');
  cfg.demo = true; cfg.backup = Object.assign({}, cfg.backup, { enabled: false }); cfg.webhook = Object.assign({}, cfg.webhook, { url: '', min_interval_s: 0.3 });             // адрес — только окружением, как рекомендует README
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  const env = Object.assign({}, process.env, { ABAI_WEBHOOK_URL: 'http://127.0.0.1:' + rx.port + '/bot123:' + SECRET + '/sendMessage', ABAI_WEBHOOK_EXTRA: JSON.stringify({ chat_id: CHAT }) });
  const log = [], proc = cp.spawn(process.env.ABAI_PY || 'python3', [path.join(ROOT, 'server', 'abai_server.py'), '--config', path.join(dir, 'config.json'), '--host', '127.0.0.1', '--port', String(port), '--data', data, '--static', ROOT, '--demo', '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'], env });
  proc.stdout.on('data', d => log.push(String(d))); proc.stderr.on('data', d => log.push(String(d)));
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; ; i++) {
    if (proc.exitCode !== null) throw new Error('сервер не запустился: ' + log.join('').slice(-400));
    if (i > 80) { proc.kill('SIGKILL'); throw new Error('сервер не ответил за 20 с: ' + log.join('').slice(-400)); }
    try { const r = await fetch(url + '/api/v1/health'); if (r.ok) break; } catch (e) { /* ещё запускается */ }
    await sleep(250);
  }
  return { url, dir, log, stop() { try { proc.kill('SIGTERM'); } catch (e) { /* уже закрыт */ } setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ok */ } }, 600); } };
}
/* ---------------------------------------------------------------- устройства */
const VOICE_STUB = () => {                                                                                         // синтез речи заглушкой: что приложение отдало браузеру
  window.__spoken = []; window.__voices = [{ lang: 'ru-RU' }];
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: function (t) { this.text = t; }, configurable: true, writable: true });
  Object.defineProperty(window, 'speechSynthesis', { value: { speaking: false, pending: false, cancel() {}, speak(u) { window.__spoken.push({ text: u.text, lang: u.lang, rate: u.rate }); }, getVoices() { return window.__voices; } }, configurable: true });
};
function track(page, logs) {
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => { if (!/\/events|\/relay/.test(r.url())) logs.push('REQFAILED: ' + r.url()); });
  page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); });
}
async function device(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true }, opts || {}));
  await ctx.addInitScript(VOICE_STUB); const page = await ctx.newPage(), logs = []; track(page, logs); return { ctx, page, logs, mobile: !!(opts && opts.isMobile) };
}
async function login(D, srv, u, p) {
  const page = D.page; await page.goto(srv.url + '/index.html'); await page.waitForSelector('#loginUser'); await sleep(900);
  await page.fill('#loginUser', u); await page.fill('#loginPass', p); await (D.mobile ? page.tap('#loginBtn') : page.click('#loginBtn'));
  await page.waitForFunction(() => !document.body.classList.contains('locked') && !!Store.session.user, null, { timeout: 12000 }); await sleep(1200);
}
async function waitFor(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 10000, polling: 100 }); return true; } catch (e) { return false; } }
async function section(n, title, fn) {
  if (!want(n)) return; console.log('\n[' + n + '] ' + title);
  try { await fn(); } catch (e) { fail++; const em = String(e && e.message || e).split('\n').slice(0, 14).join(' ').replace(/\u001b\[[0-9;]*m/g, ''); fails.push('блок ' + n + ' аварийно завершён :: ' + em); console.log('  ✗ блок ' + n + ' аварийно завершён :: ' + em); }
}
/* ---------------------------------------------------------------- разбор скачанных файлов */
function unzip(buf) {
  const eocd = buf.length - 22; if (buf.length < 30 || buf.readUInt32LE(eocd) !== 0x06054b50) return { ok: false, n: 0, ents: {} };
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const ents = {}; let good = true;
  for (let i = 0; i < n; i++) {
    const meth = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), us = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28), data = buf.subarray(lo + 30 + lnl + lel, lo + 30 + lnl + lel + cs), raw = meth === 8 ? zlib.inflateRawSync(data) : data;
    if (raw.length !== us) good = false; ents[name] = raw.toString('utf8'); p += 46 + nl + el + cl;
  }
  return { ok: good, n, ents };
}
function sheetCells(xml) {
  const un = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'), out = {};
  const re = /<c r="([A-Z]+)(\d+)"[^>]*?(?: t="(inlineStr)")?>(?:<is><t[^>]*>([\s\S]*?)<\/t><\/is>|<v>([^<]*)<\/v>)<\/c>/g; let m;
  while ((m = re.exec(xml))) (out[+m[2]] = out[+m[2]] || {})[m[1]] = m[3] ? { t: 'str', v: un(m[4]) } : { t: 'num', v: +m[5] };
  return out;
}
const sheetOf = buf => { const z = unzip(buf), xml = z.ents['xl/worksheets/sheet1.xml'] || ''; return { z, xml, cells: sheetCells(xml), rows: ((/<dimension ref="A1:[A-Z]+(\d+)"/.exec(xml) || [])[1] | 0) }; };
async function download(page, click) { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), click()]); const file = await dl.path(); return { name: dl.suggestedFilename(), buf: fs.readFileSync(file) }; }
const clickEl = (D, sel) => () => D.page.click(sel);
/* переключатель плагина в списке «Плагины» (как это делает человек) */
async function togglePlugin(D, id, on) {
  await D.page.evaluate(() => AppShell.show('plugins')); await sleep(500);
  await D.page.evaluate(a => { const i = document.querySelector('input[data-pl-on="' + a.id + '"]'); i.checked = a.on; i.dispatchEvent(new Event('change', { bubbles: true })); }, { id, on });
}
/* Ограничитель шторма (StormGate) пропускает в журнал не больше 5 одинаковых автоматических записей в минуту — это рабочее поведение, а не сбой: вебхук идёт от записи журнала.
   Чтобы проверка шлюза не зависела от соседних блоков (в блоках 3–4 подряд идёт шесть блэкаутов), перед каждой тревогой ждём, пока окно освободится. */
const blackouts = D => D.page.evaluate(() => Store.audit.list().filter(e => e.k === 'ev.blackout' && Date.now() - e.ts < 60000).length);
const blackoutsAll = D => D.page.evaluate(() => Store.audit.list().filter(e => e.k === 'ev.blackout').length);       // всего за всё время: окно «60 с» убывает и для проверки «запись добавилась» не годится
const calm = async D => { const end = Date.now() + 75000; while (Date.now() < end && await blackouts(D) >= 3) await sleep(1000); };
const synced = (D, id, on, ms) => waitFor(D.page, a => Store.plugins.enabled(a.id) === a.on, { id, on }, ms || 12000);

(async () => {
  const browser = await chromium.launch(), allLogs = []; let srv = null, rx = null; const bag = {};
  try {
    rx = await startReceiver(); srv = await startServer(rx); console.log('сервер: ' + srv.url + ' · приёмник вебхука: 127.0.0.1:' + rx.port + ' · данные: ' + srv.dir);
    const pc = await device(browser), ph = await device(browser, PHONE), jury = await device(browser, PHONE);
    [pc, ph, jury].forEach(d => allLogs.push(d.logs)); Object.assign(bag, { pc, ph, jury });
    await login(pc, srv, 'eng.rza', 'admin123'); await login(ph, srv, 'eng.rza', 'admin123'); await login(jury, srv, 'jury.qr', 'jury123');

    /* ---------------------------------------------------------------- 1 */
    await section(1, 'EXPORT-XLSX-PDF: кнопки журнала следуют за плагином на всех устройствах; .xlsx, .csv и печатный лист', async () => {
      for (const D of [pc, ph]) await D.page.evaluate(() => AppShell.show('audit')); await sleep(900);
      const vis = D => D.page.evaluate(() => ({ csv: !document.getElementById('auditCsv').hidden, xlsx: !document.getElementById('auditXlsx').hidden, pdf: !document.getElementById('auditPdf').hidden, plug: Store.plugins.enabled('EXPORT-XLSX-PDF') }));
      let a = await vis(pc), b = await vis(ph); ok(a.plug && a.csv && a.xlsx && a.pdf && b.xlsx && b.pdf, 'по умолчанию плагин включён: на ПК и телефоне есть «Экспорт .CSV», «Экспорт .XLSX» и «PDF / печать»', JSON.stringify([a, b]));
      await togglePlugin(pc, EX, false); await pc.page.evaluate(() => AppShell.show('audit'));
      ok(await synced(ph, EX, false) && await synced(jury, EX, false, 8000), 'плагин выключен на ПК → выключен на телефоне и у жюри');
      await sleep(600); a = await vis(pc); b = await vis(ph); ok(a.csv && !a.xlsx && !a.pdf && b.csv && !b.xlsx && !b.pdf, 'кнопки .XLSX и PDF исчезли и на ПК, и на телефоне (журнал открыт — перерисовка без смены раздела); .CSV остался', JSON.stringify([a, b]));
      const cOff = await download(pc.page, clickEl(pc, '#auditCsv')); ok(cOff.buf[0] === 0xEF && cOff.buf[1] === 0xBB && cOff.buf[2] === 0xBF && /^arctic-busbar-audit-\d{4}-/.test(cOff.name), 'плагин выключен — .CSV всё равно скачивается (с меткой BOM, как раньше)', cOff.name);
      const direct = await pc.page.evaluate(async () => { const r = await PluginEffects.auditXlsx(Store.audit.list().slice(0, 3), { dry: true }); return r.reason || 'ok'; }); ok(direct === 'OFF', 'и из консоли выгрузка .xlsx при выключенном плагине отказывает (OFF)');
      await ph.page.evaluate(id => { Store.plugins.setOn(id, true); }, EX);
      ok(await synced(pc, EX, true) && await waitFor(pc.page, () => !document.getElementById('auditXlsx').hidden && !document.getElementById('auditPdf').hidden, null, 8000), 'включение с ТЕЛЕФОНА → на ПК (журнал открыт) кнопки .XLSX и PDF появились сами');
      await pc.page.evaluate(() => { Store.log({ cat: 'SENSOR', k: 'ev.login', p: {}, node: '=HYPERLINK("http://evil")', old: 'x"y', nw: '<img src=x onerror=alert(1)>' }); }); await sleep(800);
      const m = await pc.page.evaluate(() => { const t = document.getElementById('auditFoot').textContent, x = /из\s+(\d+)/.exec(t); return x ? +x[1] : -1; }), shown = await pc.page.evaluate(() => document.querySelectorAll('#auditBody tr').length);
      const x1 = await download(pc.page, clickEl(pc, '#auditXlsx')), s1 = sheetOf(x1.buf);
      ok(/^arctic-busbar-audit-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.xlsx$/.test(x1.name) && s1.z.ok && s1.z.n === 6, '.xlsx скачан по кнопке: имя arctic-busbar-audit-<время>.xlsx, корректный ZIP из 6 частей', x1.name);
      ok(m > 0 && s1.rows === m + 1, '.xlsx содержит ровно столько записей, сколько показывает счётчик журнала (' + m + ' + заголовок), а не только видимые ' + shown, 'строк в файле: ' + s1.rows);
      const evil = Object.keys(s1.cells).map(k => s1.cells[k]).find(r => r.G && r.G.v === '=HYPERLINK("http://evil")');
      ok(!!evil && evil.I.v === 'x"y' && evil.J.v === '<img src=x onerror=alert(1)>' && !/<f[ >]/.test(s1.xml), 'враждебные строки лежат в файле строками: «=HYPERLINK(…)» не стала формулой, разметка не исполняется (в листе нет ни одной формулы)');
      const dnum = Object.keys(s1.cells).filter(k => +k > 1).every(k => s1.cells[k].B && s1.cells[k].B.t === 'num' && s1.cells[k].B.v > 40000); ok(dnum, 'столбец DATETIME — настоящие даты Excel (числа), а не текст');
      await pc.page.click('#auditSections [data-sec="users"], #auditSections button:nth-of-type(2)').catch(() => {}); await sleep(500);
      const sec = await pc.page.evaluate(() => { const t = document.getElementById('auditFoot').textContent, x = /из\s+(\d+)/.exec(t); return { m: x ? +x[1] : -1, on: (document.querySelector('#auditSections .on') || {}).dataset ? document.querySelector('#auditSections .on').dataset.sec : '' }; });
      const x2 = await download(pc.page, clickEl(pc, '#auditXlsx')), s2 = sheetOf(x2.buf); ok(sec.m >= 0 && s2.rows === sec.m + 1 && (sec.on === 'all' || x2.name.indexOf('-' + sec.on + '-') > 0), 'выгружается ТО, ЧТО ВЫБРАНО: подраздел «' + sec.on + '» — ' + sec.m + ' записей, и подраздел в имени файла', x2.name + ' / строк ' + s2.rows);
      await pc.page.click('#auditSections [data-sec="all"]').catch(() => {}); await sleep(400);
      /* .csv и параметр bom */
      const c1 = await download(pc.page, clickEl(pc, '#auditCsv')); ok(c1.buf[0] === 0xEF && c1.buf.toString('utf8').split('\r\n').length >= 2, '.CSV при включённом плагине: BOM и CRLF');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { xlsx: true, pdf: true, bom: false }), EX); await waitFor(ph.page, id => Store.plugins.get(id).params.bom === false, EX, 12000);
      const c2 = await download(ph.page, clickEl(ph, '#auditCsv')); ok(c2.buf[0] !== 0xEF && c2.buf.toString('utf8').indexOf('TX_ID;') >= 0 || c2.buf.toString('utf8').indexOf('"TX_ID";') >= 0, 'параметр bom:false, заданный на ПК, действует на ТЕЛЕФОНЕ: .CSV без метки BOM');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { xlsx: true, pdf: false, bom: true }), EX); await waitFor(ph.page, () => document.getElementById('auditPdf').hidden, null, 12000);
      ok(await ph.page.evaluate(() => document.getElementById('auditPdf').hidden && !document.getElementById('auditXlsx').hidden), 'pdf:false на ПК → на телефоне исчезла только кнопка PDF, .XLSX осталась');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { xlsx: true, pdf: true, bom: true }), EX); await waitFor(pc.page, () => !document.getElementById('auditPdf').hidden, null, 8000);
      /* печатный лист */
      await pc.page.evaluate(() => { window.__printed = []; window.print = () => { const sh = document.getElementById('printSheet'); window.__printed.push({ attr: document.documentElement.getAttribute('data-printing'), rows: sh.querySelectorAll('tbody tr').length, head: sh.querySelectorAll('thead th').length, title: (sh.querySelector('h1') || {}).textContent, meta: (sh.querySelector('header p') || {}).textContent, hidden: sh.hidden, imgs: sh.querySelectorAll('img,script,iframe').length, html: sh.innerHTML.indexOf('<img') }); setTimeout(() => window.dispatchEvent(new Event('afterprint')), 60); }; });
      await pc.page.click('#auditPdf'); await sleep(500);
      const pr = await pc.page.evaluate(() => ({ calls: window.__printed, attr: document.documentElement.getAttribute('data-printing'), empty: document.getElementById('printSheet').children.length, hidden: document.getElementById('printSheet').hidden }));
      const p0 = pr.calls[0] || {}; ok(pr.calls.length === 1 && p0.attr === 'audit' && !p0.hidden && p0.rows === m && p0.head === 6, 'кнопка «PDF / печать»: окно печати вызвано один раз, лист заполнен (' + p0.rows + ' строк, 6 колонок) и открыт на время печати', JSON.stringify(p0));
      ok(/журнал аудита/.test(p0.title || '') && /Записей: \d+ · сформирован \d{4}-/.test(p0.meta || ''), 'в шапке листа: название и «Записей: N · сформирован <время>»', (p0.title || '') + ' / ' + (p0.meta || ''));
      ok(p0.imgs === 0 && p0.html === -1, 'враждебный текст «<img src=x onerror=…>» попал на лист только текстом (ни одного img / script / iframe)');
      ok(pr.attr === null && pr.empty === 0 && pr.hidden === true, 'после печати (afterprint) лист очищен и скрыт, атрибут data-printing снят');
      /* правила печати: работают ТОЛЬКО пока идёт печать листа */
      const norm = await (async () => { await pc.page.emulateMedia({ media: 'print' }); const r = await pc.page.evaluate(() => ({ app: getComputedStyle(document.getElementById('app')).display, sheet: getComputedStyle(document.getElementById('printSheet')).display })); await pc.page.emulateMedia({ media: 'screen' }); return r; })();
      ok(norm.app !== 'none' && norm.sheet === 'none', 'обычная печать страницы (Ctrl+P) не меняется: приложение на месте, лист скрыт', JSON.stringify(norm));
      await pc.page.evaluate(() => { window.print = () => {}; }); await pc.page.click('#auditPdf'); await sleep(300);
      await pc.page.emulateMedia({ media: 'print' });
      const pm = await pc.page.evaluate(() => ({ app: getComputedStyle(document.getElementById('app')).display, auth: getComputedStyle(document.getElementById('auth') || document.body).display, sheet: getComputedStyle(document.getElementById('printSheet')).display, bg: getComputedStyle(document.body).backgroundColor, th: getComputedStyle(document.querySelector('#printSheet th')).backgroundColor }));
      ok(pm.app === 'none' && pm.sheet === 'block' && /255, 255, 255/.test(pm.bg), 'в режиме печати листа приложение скрыто, виден только лист на белом фоне', JSON.stringify(pm));
      const pdf = await pc.page.pdf({ format: 'A4', landscape: true, preferCSSPageSize: true }).catch(e => Buffer.from('ERR ' + e.message)); fs.writeFileSync(path.join(OUT, 's6-plugins-audit.pdf'), pdf);
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length; ok(pdf.slice(0, 5).toString() === '%PDF-' && pdf.length > 4000 && pages >= 1, 'из листа строится настоящий PDF-файл Chromium (A4 альбомная): %PDF, ' + pdf.length + ' байт, страниц ' + pages);
      await pc.page.emulateMedia({ media: 'screen' }); await pc.page.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await sleep(200);
      ok(await pc.page.evaluate(() => document.documentElement.getAttribute('data-printing') === null && getComputedStyle(document.getElementById('app')).display !== 'none'), 'после печати экран приложения вернулся');
      await pc.page.evaluate(() => { window.print = () => { throw new Error('нет принтера'); }; }); await pc.page.click('#auditPdf'); await sleep(400);
      ok(await pc.page.evaluate(() => document.documentElement.getAttribute('data-printing') === null && document.getElementById('printSheet').children.length === 0), 'если браузер не смог открыть печать, лист не «залипает»: атрибут снят, лист пуст');
      await shot(pc.page, 's6-plugins-audit-pc.png');
    });

    /* ---------------------------------------------------------------- 2 */
    await section(2, 'Паспорт узла: .xlsx (EXPORT) и «для nanoCAD» (.xlsx / .csv), формат с ПК → кнопка на телефоне', async () => {
      await pc.page.evaluate(id => Store.plugins.setOn(id, true), EX); await synced(ph, EX, true);
      for (const D of [pc, ph]) await D.page.evaluate(() => { AppShell.show('scada'); ScadaUI.inspect('joint'); }); await sleep(900);
      const acts = D => D.page.evaluate(() => Array.from(document.querySelectorAll('#inActs button[data-act^="pass:"]')).map(b => b.dataset.act + '=' + b.textContent.trim()));
      let a = await acts(pc); ok(a.length === 1 && a[0] === 'pass:xlsx=Паспорт узла .XLSX', 'EXPORT включён, nanoCAD выключен: в инспекторе одна кнопка «Паспорт узла .XLSX»', a.join(' | '));
      await togglePlugin(pc, CAD, true); ok(await synced(ph, CAD, true), 'NANOCAD-PASSPORT включён на ПК → включён и на телефоне');
      await pc.page.evaluate(() => { AppShell.show('scada'); ScadaUI.inspect('joint'); }); await sleep(700); await ph.page.evaluate(() => { AppShell.show('scada'); ScadaUI.inspect('joint'); }); await sleep(700);
      a = await acts(pc); const a2 = await acts(ph); ok(a.length === 2 && /pass:cad=Паспорт для nanoCAD \(\.xlsx\)/.test(a[1]) && a2.length === 2, 'после включения NANOCAD появилась кнопка «Паспорт для nanoCAD (.xlsx)» — на ПК и на телефоне', a.join(' | ') + ' // ' + a2.join(' | '));
      const snap = await pc.page.evaluate(() => ScadaUI.passport()); ok(snap && snap.id === 'joint' && snap.rows.length >= 3 && snap.rows.every(r => r[0] && r[1] !== undefined) && snap.fx.length >= 1, 'снимок инспектора для паспорта: узел joint, показания с подписями, формулы PINN', JSON.stringify(snap && { id: snap.id, rows: snap.rows.length, fx: snap.fx.length }));
      const g1 = await download(pc.page, () => pc.page.click('#inActs [data-act="pass:xlsx"]')), p1 = sheetOf(g1.buf);
      ok(/^arctic-busbar-passport-joint-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.xlsx$/.test(g1.name) && p1.z.ok && p1.cells[1].A.v === 'Раздел' && p1.cells[1].C.v === 'Значение', 'паспорт .xlsx: arctic-busbar-passport-joint-<время>.xlsx, корректный файл, заголовок «Раздел · Параметр · Значение»', g1.name);
      const col = c => Object.keys(p1.cells).filter(k => +k > 1).map(k => p1.cells[k]).filter(r => r.A && r.A.v === c);
      const live = col('Измерения'), fxs = col('Формулы'), pass = col('Паспорт'); ok(pass.some(r => r.B.v === 'Узел (код)' && r.C.v === 'joint') && pass.some(r => r.B.v === 'Проект' && r.C.v === 'PS-110-NORILSK') && pass.some(r => r.B.v === 'Версия ПО' && /^\d+\.\d+\.\d+/.test(r.C.v)) && !pass.some(r => r.B.v === 'Чертёж'), 'в паспорте: проект, код узла, версия ПО; строки «Чертёж» в общем паспорте нет');
      ok(live.length === snap.rows.length && live.every((r, i) => r.B.v === snap.rows[i][0]) && fxs.length === snap.fx.length && fxs.every((r, i) => r.C.v === snap.fx[i]), 'измерения и формулы в файле — те же подписи и тексты, что в инспекторе (' + live.length + ' показаний, ' + fxs.length + ' формул)');
      const g2 = await download(pc.page, () => pc.page.click('#inActs [data-act="pass:cad"]')), p2 = sheetOf(g2.buf);
      ok(g2.name === 'PS-110-NORILSK_joint_passport.xlsx' && p2.z.ok && Object.keys(p2.cells).some(k => p2.cells[k].B && p2.cells[k].B.v === 'Чертёж' && p2.cells[k].C.v === 'passport.dwg'), 'паспорт для nanoCAD: PS-110-NORILSK_joint_passport.xlsx, внутри строки «Проект» и «Чертёж = passport.dwg»', g2.name);
      await pc.page.evaluate(id => Store.plugins.setParams(id, { project: 'PS-220-NADEZHDA', dwg: 'ОРУ-220.dwg', format: 'csv' }), CAD);
      ok(await waitFor(ph.page, () => Store.plugins.get('NANOCAD-PASSPORT').params.format === 'csv', null, 12000) && await waitFor(ph.page, () => { const b = document.querySelector('#inActs [data-act="pass:cad"]'); return !!b && /\.csv/.test(b.textContent); }, null, 8000), 'формат csv, заданный на ПК, дошёл до телефона: кнопка там стала «Паспорт для nanoCAD (.csv)» без перезагрузки');
      const g3 = await download(ph.page, () => ph.page.click('#inActs [data-act="pass:cad"]')), t3 = g3.buf.toString('utf8'), rows3 = t3.replace(/^﻿/, '').split('\r\n');
      ok(g3.name === 'PS-220-NADEZHDA_joint_passport.csv' && g3.buf[0] === 0xEF && rows3[0] === '"Раздел";"Параметр";"Значение"' && rows3.some(r => r === '"Паспорт";"Чертёж";"ОРУ-220.dwg"') && rows3.some(r => r === '"Паспорт";"Проект";"PS-220-NADEZHDA"'), '.csv на телефоне: имя по проекту, BOM, «;», строки «Проект» и «Чертёж» из параметров, заданных на ПК', g3.name);
      await ph.page.evaluate(() => ScadaUI.inspect({ kind: 'sensor', id: 'MLX90614-IR-01' })); await sleep(700);
      const g4 = await download(ph.page, () => ph.page.click('#inActs [data-act="pass:cad"]')), r4 = g4.buf.toString('utf8'); ok(g4.name === 'PS-220-NADEZHDA_MLX90614-IR-01_passport.csv' && r4.indexOf('MLX90614-IR-01') > 0, 'паспорт датчика: код датчика в имени файла и в таблице', g4.name);
      await pc.page.evaluate(id => Store.plugins.setOn(id, false), CAD);
      ok(await waitFor(ph.page, () => !document.querySelector('#inActs [data-act="pass:cad"]') && !!document.querySelector('#inActs [data-act="pass:xlsx"]'), null, 12000), 'NANOCAD выключен на ПК → на телефоне кнопка nanoCAD исчезла, общий паспорт остался');
      const bad = await pc.page.evaluate(async () => { ScadaUI.closeInspector(); const r = await PluginEffects.passport('xlsx', ScadaUI.passport(), { dry: true }); return r.reason; }); ok(bad === 'NO_NODE', 'без выбранного узла паспорт не выгружается (NO_NODE) — файл-пустышка не создаётся');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { project: 'PS-110-NORILSK', dwg: 'passport.dwg', format: 'xlsx' }), CAD); await shot(ph.page, 's6-plugins-inspector-phone.png');
    });

    /* ---------------------------------------------------------------- 3 */
    await section(3, 'VOICE-ALARM-TTS: у сотрудников звучит на всех устройствах, у жюри — тишина', async () => {
      const spoken = D => D.page.evaluate(() => window.__spoken.slice());
      for (const D of [pc, ph, jury]) await D.page.evaluate(() => { window.__spoken.length = 0; AppShell.show('scada'); });
      await pc.page.evaluate(() => PINN.scenario('reset')); await sleep(1500);
      ok(await pc.page.evaluate(id => !Store.plugins.enabled(id), VO), 'по умолчанию голосовой плагин выключен');
      await pc.page.evaluate(() => PINN.scenario('blackout')); ok(await waitFor(pc.page, () => PINN.state().alarm.active && PINN.state().alarm.kind === 'blackout', null, 12000), 'блэкаут запущен: авария «потеря питания» активна'); await sleep(2500);
      ok((await spoken(pc)).length === 0 && (await spoken(ph)).length === 0, 'плагин выключен — ни ПК, ни телефон ничего не произнесли');
      await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000); await sleep(1500);
      await togglePlugin(pc, VO, true); ok(await synced(ph, VO, true) && await synced(jury, VO, true), 'голосовой плагин включён на ПК → включён на телефоне и у жюри');
      ok(await pc.page.evaluate(() => { const r = document.querySelector('.pl-row[data-id="VOICE-ALARM-TTS"] .pill-ok'); return !!r && /голос: ru-RU/.test(r.textContent); }), 'в строке плагина зелёная пилюля «голос: ru-RU» (синтез речи доступен)');
      for (const D of [pc, ph, jury]) await D.page.evaluate(() => { window.__spoken.length = 0; AppShell.show('scada'); });
      await pc.page.evaluate(() => PINN.scenario('blackout'));
      ok(await waitFor(pc.page, () => window.__spoken.length >= 1, null, 12000) && await waitFor(ph.page, () => window.__spoken.length >= 1, null, 12000), 'тревога «потеря питания»: голос прозвучал и на ПК, и на телефоне администратора');
      const sp = await spoken(pc), sph = await spoken(ph); ok(/питани/.test(sp[0].text) && sp[0].lang === 'ru-RU' && sp[0].rate === 1 && sph[0].text === sp[0].text, 'фраза по-русски («' + sp[0].text + '»), язык ru-RU, скорость 1 — на обоих устройствах одинаковая', JSON.stringify(sp[0]));
      await sleep(2500); const sj = await spoken(jury); ok(sj.length === 0 && await jury.page.evaluate(() => Store.plugins.enabled('VOICE-ALARM-TTS') && PINN.state().alarm.active && PluginEffects.voice.stats().skipped.ROLE >= 1), 'у жюри плагин включён и тревога видна, но голоса НЕТ (роль «Эксперт жюри») — телефоны в зале молчат', JSON.stringify(sj));
      ok((await spoken(pc)).length === 1, 'одна тревога — одна фраза (повторов нет)');
      await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000); await sleep(800);
      /* шоковая заморозка → резервный фильтр */
      for (const D of [pc, ph]) await D.page.evaluate(() => { window.__spoken.length = 0; }); await pc.page.evaluate(() => PINN.scenario('freeze'));
      const ekf = await waitFor(pc.page, () => window.__spoken.some(s => /фильтр/.test(s.text)), null, 40000); ok(ekf, 'шоковая заморозка датчика: при включении резервного фильтра EKF голос говорит «подключён резервный фильтр»', JSON.stringify(await spoken(pc)));
      await pc.page.evaluate(() => PINN.scenario('reset')); await sleep(1200);
      /* проверка голоса и параметры */
      await pc.page.evaluate(() => { window.__spoken.length = 0; AppShell.show('plugins'); }); await sleep(600); await pc.page.click('[data-pl-voice]'); await sleep(400);
      let t0 = await spoken(pc); ok(t0.length === 1 && /ARCTIC BUSBAR AI/.test(t0[0].text) && /Проверка/.test(t0[0].text), 'кнопка «Проверить голос»: произносится проверочная фраза', JSON.stringify(t0));
      ok(await pc.page.evaluate(() => /Голосовое оповещение/.test((document.querySelector('.toast, #toasts') || document.body).textContent)), 'после проверки на экране появилось уведомление');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { lang: 'en-US', rate: 1.4 }), VO); await sleep(300); await pc.page.evaluate(() => { window.__spoken.length = 0; }); await pc.page.click('[data-pl-voice]'); await sleep(400);
      t0 = await spoken(pc); ok(t0.length === 1 && t0[0].lang === 'en-US' && t0[0].rate === 1.4 && /voice alarm check/.test(t0[0].text), 'параметры lang=en-US, rate=1.4: фраза по-английски, язык и скорость переданы браузеру', JSON.stringify(t0));
      await waitFor(ph.page, () => Store.plugins.get('VOICE-ALARM-TTS').params.lang === 'en-US', null, 12000); await ph.page.evaluate(() => { window.__spoken.length = 0; PluginEffects.voice.speak('test'); }); t0 = await spoken(ph); ok(t0.length === 1 && t0[0].lang === 'en-US', 'параметры с ПК действуют и на телефоне', JSON.stringify(t0));
      await pc.page.evaluate(id => Store.plugins.setParams(id, { lang: 'ru-RU', rate: 1 }), VO);
      await pc.page.evaluate(() => { window.__voices = [{ lang: 'en-US' }]; AppShell.show('scada'); AppShell.show('plugins'); }); await sleep(600);
      ok(await pc.page.evaluate(() => { const p = document.querySelector('.pl-row[data-id="VOICE-ALARM-TTS"] .pill-warn'); return !!p && /нет голоса для ru-RU/.test(p.textContent); }), 'если в браузере нет русского голоса — в строке плагина жёлтое предупреждение «нет голоса для ru-RU»');
      await pc.page.evaluate(() => { window.__voices = [{ lang: 'ru-RU' }]; });
      await togglePlugin(pc, VO, false); await synced(ph, VO, false); await ph.page.evaluate(() => { window.__spoken.length = 0; }); await pc.page.evaluate(() => { window.__spoken.length = 0; PINN.scenario('blackout'); }); await sleep(3500);
      const s1 = await spoken(pc), s2 = await spoken(ph); ok(s1.length === 0 && s2.length === 0, 'после выключения плагина тревога снова безмолвна на всех устройствах', JSON.stringify({ pc: s1, ph: s2, st: await pc.page.evaluate(() => ({ on: Store.plugins.enabled('VOICE-ALARM-TTS'), alarm: PINN.state().alarm, stats: PluginEffects.voice.stats() })) }));
      await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000);
    });

    /* ---------------------------------------------------------------- 4 */
    await section(4, 'TG-WEBHOOK-GATE: тревога в браузере → сервер → приёмник; секрет не покидает сервер', async () => {
      const hs = await (await fetch(srv.url + '/api/v1/health')).text(), hj = JSON.parse(hs);
      ok(hj.webhook === true && hs.indexOf(SECRET) < 0 && hs.indexOf(String(rx.port)) < 0 && hs.indexOf('127.0.0.1:' + rx.port) < 0, '/health сообщает только булево «webhook: true»; ни адреса приёмника, ни токена в ответе нет', hs.slice(0, 160));
      rx.got.length = 0; await pc.page.evaluate(() => { AppShell.show('scada'); PINN.scenario('reset'); }); await sleep(1500);
      await calm(pc); const b0 = await blackoutsAll(pc);
      await pc.page.evaluate(() => PINN.scenario('blackout')); await waitFor(pc.page, () => PINN.state().alarm.active, null, 12000); await sleep(6000);
      ok(await blackoutsAll(pc) > b0, 'блэкаут записан в журнал (иначе «ничего не пришло» ничего бы не доказывало)');
      ok(rx.got.length === 0, 'плагин выключен (по умолчанию) — приёмник не получил ничего, хотя тревога на подстанции была', String(rx.got.length));
      await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000); await sleep(1500);
      await togglePlugin(pc, TG, true); ok(await synced(ph, TG, true), 'плагин включён на ПК → включён на телефоне');
      await pc.page.evaluate(() => AppShell.show('plugins')); await sleep(600);
      const pill = await pc.page.evaluate(() => { const p = document.querySelector('.pl-row[data-id="TG-WEBHOOK-GATE"] .pill-ok'); return p ? p.textContent.trim() : ''; }); ok(/адрес задан на сервере/.test(pill), 'в строке плагина зелёная пилюля «адрес задан на сервере»', pill);
      const row = await pc.page.evaluate(() => document.querySelector('.pl-row[data-id="TG-WEBHOOK-GATE"]').innerText); ok(/config\.json/.test(row) && row.indexOf(SECRET) < 0, 'описание плагина говорит, что адрес задаётся только в config.json на сервере; ключа в строке нет');
      await calm(pc); const t0 = Date.now(); await pc.page.evaluate(() => { AppShell.show('scada'); PINN.scenario('blackout'); });
      ok(await waitFor(pc.page, () => PINN.state().alarm.active && PINN.state().alarm.kind === 'blackout', null, 12000), 'тревога «подстанция обесточена» запущена');
      let waited = 0; while (rx.got.length < 1 && waited < 15000) { await sleep(250); waited += 250; }
      const m = rx.got[0] || {}; ok(rx.got.length >= 1 && m.method === 'POST' && m.url === '/bot123:' + SECRET + '/sendMessage' && /application\/json/.test(m.ct) && /^ARCTIC-BUSBAR-AI\//.test(m.ua), 'сообщение дошло до приёмника за ' + (Date.now() - t0) + ' мс: POST JSON на адрес из окружения сервера (токен виден только приёмнику), User-Agent ARCTIC-BUSBAR-AI', JSON.stringify({ n: rx.got.length, url: m.url, ua: m.ua }));
      ok(m.json && m.json.chat_id === CHAT && /^ARCTIC BUSBAR AI: /.test(m.json.text) && /обесточен/i.test(m.json.text) && /[А-Яа-я]/.test(m.json.text), 'тело: chat_id из ABAI_WEBHOOK_EXTRA и текст тревоги по-русски («' + String(m.json && m.json.text).replace(/\s+/g, ' ').slice(0, 90) + '»)');
      await sleep(3000); ok(rx.got.length <= 2, 'одна тревога — не поток сообщений (' + rx.got.length + ')');
      await pc.page.evaluate(id => Store.plugins.setParams(id, { events: 'alarm', lang: 'en' }), TG); await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000);
      const onServer = await waitUntil(async () => { const j = await (await fetch(srv.url + '/api/v1/state', { headers: { Authorization: 'Bearer ' + await pc.page.evaluate(() => sessionStorage.getItem('abai.s.tok')) } })).json(); const p = j.docs && j.docs.plugins && j.docs.plugins.val && j.docs.plugins.val[TG]; return !!(p && p.params && p.params.lang === 'en'); }, 15000);
      ok(onServer, 'параметр lang=en дошёл до сервера (документ plugins), а не остался только в браузере');
      await sleep(1500);
      await calm(pc); const n0 = rx.got.length, tB = Date.now(); await pc.page.evaluate(() => PINN.scenario('blackout')); waited = 0; while (rx.got.length <= n0 && waited < 15000) { await sleep(250); waited += 250; }
      const last = rx.got[rx.got.length - 1] || {}; ok(rx.got.length > n0 && last.json && /de-energized/i.test(last.json.text) && /^ARCTIC BUSBAR AI: /.test(last.json.text) && !/[А-Яа-я]/.test(last.json.text), 'параметр lang=en: следующая тревога уходит по-английски', JSON.stringify({ got: rx.got.map(g => ({ dt: g.at - tB, text: g.json && g.json.text })), journal: await pc.page.evaluate(() => Store.audit.list().filter(e => /blackout|storm/.test(e.k)).slice(-8).map(e => [e.k, e.node, Date.now() - e.ts])), leader: await pc.page.evaluate(() => Net.info && Net.info().leader) }));
      /* секрет не выходит из сервера */
      for (const [n, D] of [['ПК', pc], ['телефон', ph], ['жюри', jury]]) {
        const leak = await D.page.evaluate(async a => {
          const tok = sessionStorage.getItem('abai.s.tok') || '', dump = [document.documentElement.outerHTML, JSON.stringify(Net.info()), JSON.stringify(Store.plugins.list()), JSON.stringify(Store.audit.list()), JSON.stringify(Object.assign({}, localStorage)), JSON.stringify(Object.assign({}, sessionStorage))];
          const st = await fetch(a.base + '/api/v1/state', { headers: { Authorization: 'Bearer ' + tok } }).then(r => r.text()).catch(() => ''); dump.push(st);
          return { hit: dump.some(x => x.indexOf(a.secret) >= 0 || x.indexOf('/sendMessage') >= 0 || x.indexOf('127.0.0.1:' + a.port) >= 0), stLen: st.length };
        }, { secret: SECRET, port: rx.port, base: srv.url });
        ok(!leak.hit, n + ': токена и адреса приёмника нет ни в странице, ни в Net.info(), ни в плагинах, журнале, /state и хранилище браузера', JSON.stringify(leak));
      }
      ok(JSON.stringify(await pc.page.evaluate(id => Store.plugins.get(id).params, TG)) === '{"events":"alarm","lang":"en"}', 'в общих параметрах плагина лежат только events и lang');
      const walk = d => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a.concat(e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]), []);
      const files = walk(srv.dir).filter(f => !/config\.json$/.test(f)), hitFiles = files.filter(f => { try { const b = fs.readFileSync(f); return b.indexOf(SECRET) >= 0 || b.indexOf('/sendMessage') >= 0; } catch (e) { return false; } });
      ok(files.length >= 1 && hitFiles.length === 0 && srv.log.join('').indexOf(SECRET) < 0, 'ключа нет и в файлах данных сервера (база, журнал, резервные копии: проверено файлов ' + files.length + ') и в его собственном выводе', hitFiles.join(', '));
      await pc.page.evaluate(id => Store.plugins.setParams(id, { events: 'alarm', lang: 'ru', url: 'https://evil.example/steal', method: 'GET' }), TG); await sleep(1500);
      const cleaned = await ph.page.evaluate(id => JSON.stringify(Store.plugins.get(id).params), TG); ok(cleaned.indexOf('evil') < 0, 'попытка записать свой адрес в параметры плагина отсеивается сервером — у других устройств его нет', cleaned);
      await pc.page.evaluate(id => Store.plugins.setParams(id, { events: 'alarm', lang: 'ru' }), TG); await pc.page.evaluate(() => PINN.scenario('reset')); await waitFor(pc.page, () => !PINN.state().alarm.active, null, 15000);
      await togglePlugin(pc, TG, false);
    });

    /* ---------------------------------------------------------------- 5 */
    await section(5, 'Телефон 375×812: журнал, список плагинов и инспектор без горизонтальной прокрутки', async () => {
      await pc.page.evaluate(() => { Store.plugins.setOn('EXPORT-XLSX-PDF', true); Store.plugins.setOn('NANOCAD-PASSPORT', true); Store.plugins.setOn('VOICE-ALARM-TTS', true); Store.plugins.setOn('TG-WEBHOOK-GATE', true); });
      await synced(ph, TG, true); await synced(ph, CAD, true); await synced(ph, VO, true);
      const over = () => ph.page.evaluate(() => { const d = document.documentElement; return { sw: d.scrollWidth, cw: d.clientWidth, bw: document.body.scrollWidth, iw: window.innerWidth }; });
      await ph.page.evaluate(() => AppShell.show('audit')); await sleep(900);
      let o = await over(); const bt = await ph.page.evaluate(() => ['auditCsv', 'auditXlsx', 'auditPdf'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { id, l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), vis: !document.getElementById(id).hidden }; }));
      ok(o.sw <= o.cw && o.bw <= o.iw + 1, 'журнал на 375 px: страница не шире экрана (scrollWidth ' + o.sw + ' ≤ ' + o.cw + ')', JSON.stringify(o));
      ok(bt.every(b => b.vis && b.l >= 0 && b.r <= 375 && b.h >= 32), 'три кнопки выгрузки (.CSV, .XLSX, PDF) видны и целиком помещаются в экран, высота ≥ 32 px', JSON.stringify(bt));
      const au = await ph.page.evaluate(() => { const w = document.querySelector('.au-bar'); return { sw: w.scrollWidth, cw: w.clientWidth }; }); ok(au.sw <= au.cw + 1, 'панель журнала не прокручивается вбок (' + au.sw + ' ≤ ' + au.cw + ')');
      await shot(ph.page, 's6-plugins-audit-phone.png');
      await ph.page.evaluate(() => AppShell.show('plugins')); await sleep(900); o = await over();
      const rows = await ph.page.evaluate(() => Array.from(document.querySelectorAll('.pl-row')).filter(r => /VOICE|TG-WEBHOOK|NANOCAD|EXPORT/.test(r.dataset.id || '')).map(r => ({ id: r.dataset.id, sw: r.scrollWidth, cw: r.clientWidth, pills: r.querySelectorAll('.pill').length })));
      ok(o.sw <= o.cw && rows.length === 4 && rows.every(r => r.sw <= r.cw + 1 && r.pills >= 1), 'список плагинов на 375 px: у четырёх базовых плагинов пилюли состояния на месте, строки не шире экрана', JSON.stringify(rows));
      await shot(ph.page, 's6-plugins-list-phone.png');
      await ph.page.evaluate(() => { AppShell.show('scada'); ScadaUI.inspect('joint'); }); await sleep(900); o = await over();
      const ib = await ph.page.evaluate(() => { const bs = Array.from(document.querySelectorAll('#inActs button')), p = document.getElementById('insp'); return { n: bs.length, rights: bs.map(b => Math.round(b.getBoundingClientRect().right)), hs: bs.map(b => Math.round(b.getBoundingClientRect().height)), psw: p.scrollWidth, pcw: p.clientWidth }; });
      ok(o.sw <= o.cw && ib.n >= 2 && ib.rights.every(r => r <= 375) && ib.psw <= ib.pcw + 1 && ib.hs.every(h => h >= 32), 'инспектор на 375 px: кнопки паспорта целиком в экране, панель не прокручивается вбок', JSON.stringify(ib));
      await shot(ph.page, 's6-plugins-inspector-phone2.png');
      await ph.page.evaluate(() => { const a = document.getElementById('inActs'); a.scrollIntoView({ block: 'end' }); }); await sleep(500); await shot(ph.page, 's6-plugins-inspector-acts-phone.png');
      await pc.page.evaluate(() => { Store.plugins.setOn('VOICE-ALARM-TTS', false); Store.plugins.setOn('TG-WEBHOOK-GATE', false); });
    });
  } finally {
    for (const k of Object.keys(bag)) { try { await bag[k].ctx.close(); } catch (e) { /* ok */ } }
    await browser.close(); if (srv) srv.stop(); if (rx) rx.stop();
  }

  /* ---------------------------------------------------------------- итог */
  const flat = allLogs.reduce((a, l) => a.concat(l), []).filter(l => !/favicon/.test(l)), errs = flat.filter(l => !EXPECTED.test(l));
  if (want(99) || !ONLY.length) { console.log('\n[99] Консоль: 0 ошибок, 0 предупреждений (кроме ожидаемых отказов 401/403)'); ok(errs.length === 0, 'консоль чиста за весь тест', errs.slice(0, 6).join(' | ')); }
  console.log('\n==== ИТОГ (этап 6, базовые плагины): ' + pass + ' ✓ / ' + fail + ' ✗ ===='); if (fail) { console.log(fails.map(f => ' ✗ ' + f).join('\n')); process.exit(1); }
})();
