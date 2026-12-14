/* ARCTIC BUSBAR AI v2.5.0-prod: tests/e2e-stage6.js
   Сквозной набор ЭТАПА 6 («Общий сервер, режим «1 взгляд», живой стенд, профиль и устройства, граф, архив для таблиц, версия») в настоящем Chromium (Playwright).
   Блоки (ABAI_ONLY=1,2 — только указанные; код выхода 0 = всё зелёное; скриншоты — tests/out/):
     1  Выпадающие списки журнала аудита: «Все сотрудники» (4 сотрудника + PINN-Core), скруглённые края, видно 4,5 строки, колесо мыши, тонкий ползунок, клавиатура, фильтр работает;
        на телефоне — нижняя шторка; короткие подписи «Все» / «Любой тип»; счётчики подразделов подписаны «Записей»
     2  Версия и обновления: version.json, штампы ресурсов, плашка «Доступна новая версия» (выше версия / другой отпечаток при той же версии), «Позже», «Настройки → О системе»
     3  Архив NTEK-2021-2026: .xlsx (43 825 строк × столбцы A–G, типизированные ячейки) и .csv для Excel скачиваются, читаются обратно, в боевом режиме кнопок нет
     4  Живой стенд НТПИС: вкладка, баннеры НОРМА / АВАРИЯ: РОСТ R_пер / ШОКОВАЯ ЗАМОРОЗКА → РЕЗЕРВ EKF, ход эксперимента, честный график «датчик против Edge-PINN»,
        журнал, 375×812 без прокрутки вбок, боевой режим без репетиции, браузер без Web Serial
     5  «1 взгляд для жюри» (вход по QR/роли, три показателя, один график, тур из 4 шагов, переключатель режимов), подсказки «?» (расстановка, 6 языков, ПК и телефон)
     6  Адаптация: шапка на ПК (15 ширин × 6 языков), телефон 375×812 — обход всех разделов, окон и вкладок (выход за экран, обрезка, наложения), тур закрывается при уходе из «1 взгляда»
     7  Плавная смена темы (занавес, анимации аккаунта, «Уменьшить анимацию», смена с другого устройства) и стеклянные панели во всех темах
     8  Граф: нет #gFlow, огоньки по данным (плагин RX-TAP, блэкаут, PROD без данных), выделение, нет пунктирных колец, перетаскивание и закрепление, зона касания уже мышиной
   Запуск (из корня проекта):
     python3 -m http.server 8765 --bind 127.0.0.1 &
     NODE_PATH=$(npm root -g) node tests/e2e-stage6.js */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out'), URL = process.env.ABAI_URL || 'http://127.0.0.1:8765/index.html';
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.ABAI_ONLY || '').split(',').filter(Boolean), want = n => !ONLY.length || ONLY.indexOf(String(n)) >= 0;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

function track(page, logs) {
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('requestfailed', r => { const f = (r.failure() || {}).errorText || ''; if (!/ERR_ABORTED/.test(f)) logs.push('REQFAILED: ' + r.url() + ' ' + f); });             // запрос, оборванный самой страницей (переход, перезагрузка, закрытие), — не сбой сети
  page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ': ' + r.url()); });
}
/* без сервера синхронизации (статический хостинг) и без расписания «полярной ночи», чтобы фон не зависел от сегодняшней даты */
const INIT = () => { window.ABAI_CONFIG = Object.assign({}, window.ABAI_CONFIG || {}, { API_BASE: 'none' }); try { if (localStorage.getItem('abai.polar') === null) localStorage.setItem('abai.polar', JSON.stringify({ v: 1, enabled: false, yearly: true, from: '11-30', to: '01-13' })); } catch (e) { /* ok */ } };
const PROD = () => { window.ABAI_CONFIG = Object.assign({}, window.ABAI_CONFIG || {}, { DEMO_MODE: false, API_BASE: 'none' }); };
async function fresh(browser, opts, init) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true }, opts || {}));
  await ctx.addInitScript(INIT); if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(), logs = []; track(page, logs); return { ctx, page, logs };
}
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
async function loginAs(page, u, p, mobile) {
  await page.goto(URL); await page.waitForSelector('#loginUser'); await sleep(900);
  await page.fill('#loginUser', u); await page.fill('#loginPass', p); await (mobile ? page.tap('#loginBtn') : page.click('#loginBtn'));
  await page.waitForFunction(() => !document.body.classList.contains('locked') && !!Store.session.user, null, { timeout: 9000 }); await sleep(900);
}
const dropLogs = (logs, from, re) => { for (let i = logs.length - 1; i >= from; i--) if (re.test(logs[i])) logs.splice(i, 1); };      // убрать из журнала консоли ожидаемые строки (только в указанном окне)
async function waitFor(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 8000, polling: 100 }); return true; } catch (e) { return false; } }
async function section(n, title, fn) {
  if (!want(n)) return; console.log('\n[' + n + '] ' + title);
  try { await fn(); } catch (e) { fail++; const em = String(e && e.message || e).split('\n').slice(0, 14).join(' ').replace(/\u001b\[[0-9;]*m/g, ''); fails.push('блок ' + n + ' аварийно завершён :: ' + em); console.log('  ✗ блок ' + n + ' аварийно завершён: ' + em); }
}
const hscroll = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/* считает, сколько раз на холсте нарисовали ПУНКТИРНУЮ ДУГУ (серое пунктирное кольцо вокруг шарика). Штрих допустим только у рёбер-линий; у узлов — нет */
const DASH_PROBE = () => {
  const P = CanvasRenderingContext2D.prototype, ar = P.arc, bp = P.beginPath, st = P.stroke; let hasArc = false; window.__dashArcs = 0;
  P.beginPath = function () { hasArc = false; return bp.call(this); };
  P.arc = function () { hasArc = true; return ar.apply(this, arguments); };
  P.stroke = function () { if (hasArc && this.getLineDash().length) window.__dashArcs++; return st.call(this); };
};
/* экранные координаты и радиус шарика (px страницы) */
const nodeXY = (page, id) => page.evaluate(i => { const n = ObsidianGraph.byId(i), c = ObsidianGraph.camera(), s = ObsidianGraph.stats(), b = document.getElementById('graphCanvas').getBoundingClientRect(); return { x: b.left + (n.x - c.x) * c.k + s.W / 2, y: b.top + (n.y - c.y) * c.k + s.H / 2, r: Math.max(2.2, n.r * Math.pow(c.k, 0.85)) }; }, id);
const flowOf = (page, id) => page.evaluate(i => { const e = ObsidianGraph.edges().find(x => x.id === i); return e ? +e.flow.toFixed(3) : -1; }, id);
/* ждём, пока камера и силовая раскладка успокоятся */
async function settle(page) { let prev = ''; for (let i = 0; i < 24; i++) { const c = await page.evaluate(() => { const k = ObsidianGraph.camera(); return [k.x, k.y, k.k].map(v => v.toFixed(2)).join() + '|' + (ObsidianGraph.stats().alpha < 0.03); }); if (c === prev && /true$/.test(c)) return true; prev = c; await sleep(450); } return false; }

/* шапка ПК: наложения, выход за правый край, горизонтальный перелив (выполняется в странице) */
const HDR = () => {
  const hdr = document.getElementById('top'), els = [...hdr.querySelectorAll('.sec-title, .mode-sw, .mt, .core-chip, #btnDemo, .tb-clock')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().width > 0);
  const rects = els.map(e => ({ n: e.id || String(e.className).split(' ')[0], r: e.getBoundingClientRect() })), bad = [];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i].r, b = rects[j].r; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(rects[i].n + '×' + rects[j].n); }
  return { n: els.length, bad, cut: rects.filter(x => x.r.right > innerWidth + 1).map(x => x.n), sw: hdr.scrollWidth - hdr.clientWidth };
};
/* геометрия экрана телефона: что выходит за экран, текст шире своей коробки, текстовые блоки поверх друг друга (выполняется в странице; root — селектор области) */
const GEO = rootSel => {
  const root = document.querySelector(rootSel); if (!root) return { hs: 0, oob: ['нет области ' + rootSel], over: [], ovl: [] };
  const vw = innerWidth, out = { hs: document.documentElement.scrollWidth - vw, oob: [], over: [], ovl: [] };
  const desc = e => (e.id ? '#' + e.id : '') + '.' + String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).trim().split(/\s+/).slice(0, 2).join('.') + ':' + (e.children.length ? e.tagName.toLowerCase() : (e.textContent || '').trim().slice(0, 22));
  const hidden = e => { for (let a = e; a && a !== document.documentElement; a = a.parentElement) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden' || a.hidden || (+c.opacity === 0 && !a.matches('.wnd-wrap,.wnd'))) return true; } return false; };
  const clip = e => { const r = e.getBoundingClientRect(); let L = r.left, T = r.top, R = r.right, B = r.bottom;
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) { const c = getComputedStyle(a), ar = a.getBoundingClientRect(); if (/(hidden|clip|auto|scroll)/.test(c.overflowX)) { L = Math.max(L, ar.left); R = Math.min(R, ar.right); } if (/(hidden|clip|auto|scroll)/.test(c.overflowY)) { T = Math.max(T, ar.top); B = Math.min(B, ar.bottom); } }
    return { L, T, R, B, w: R - L, h: B - T }; };
  const scrollable = e => { for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) if (/(auto|scroll)/.test(getComputedStyle(a).overflowX)) return true; return false; };
  const dockEl = document.getElementById('mdock'), dock = dockEl && getComputedStyle(dockEl).display !== 'none' ? dockEl.getBoundingClientRect() : null, leaves = [];
  root.querySelectorAll('*').forEach(e => {
    if ((e.closest('svg') && e.tagName.toLowerCase() !== 'svg') || e.closest('#toasts, canvas, .tour, #mdock') || hidden(e)) return;
    const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return; const v = clip(e); if (v.w < 1 || v.h < 1) return;
    const cs = getComputedStyle(e);
    if ((v.R > vw + 0.5 || v.L < -0.5) && !scrollable(e) && cs.position !== 'fixed') out.oob.push(desc(e) + ' [' + Math.round(v.L) + '…' + Math.round(v.R) + ']');
    if (/(hidden|clip)/.test(cs.overflowX) && cs.textOverflow !== 'ellipsis' && e.clientWidth > 2 && e.scrollWidth > e.clientWidth + 1 && !e.matches('canvas, svg, .wnd-wrap, .wnd, body, #app, #main, .tour')) out.over.push('ОБРЕЗАНО молча: ' + desc(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);   // overflow:hidden без многоточия — содержимое пропадает незаметно
    const txt = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (txt && !e.matches('.qh') && cs.overflowX === 'visible' && cs.display !== 'inline' && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) out.over.push(desc(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);
    if (txt && cs.position !== 'absolute' && cs.position !== 'fixed' && !e.closest('.qh, .badge-n, .presence') && !(dock && v.T >= dock.top - 1)) leaves.push({ e, v, d: desc(e) });
  });
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const a = leaves[i], b = leaves[j]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    if (Math.min(a.v.R, b.v.R) - Math.max(a.v.L, b.v.L) > 3 && Math.min(a.v.B, b.v.B) - Math.max(a.v.T, b.v.T) > 3) out.ovl.push(a.d + ' × ' + b.d);
  }
  return out;
};

(async () => {
  const browser = await chromium.launch(); const allLogs = [];

  /* ---------------------------------------------------------------- 1 */
  await section(1, 'Выпадающие списки журнала аудита (ПК и телефон 375×812)', async () => {
    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await p.evaluate(() => AppShell.show('audit')); await sleep(700);
    const users = await p.evaluate(() => [...document.querySelectorAll('#auditUser option')].map(o => o.textContent.trim()));
    ok(users[0] === 'Все сотрудники' && ['Левицкий А.Р.', 'Соколов И.В.', 'Эксперт Жюри', 'PINN-Core'].every(n => users.indexOf(n) > 0), 'список «Сотрудник»: «Все сотрудники», Левицкий А.Р., Соколов И.В., Эксперт Жюри, PINN-Core', users.join(' | '));
    const lbl = await p.evaluate(() => ({ type: document.querySelector('#auditType option[value=""]').textContent.trim(), all: document.querySelector('.au-tab[data-sec="all"] .au-tl').textContent.trim(), unit: [...document.querySelectorAll('.au-u')].map(e => e.textContent.trim()), note: document.querySelector('.au-c').title }));
    ok(lbl.type === 'Любой тип' && lbl.all === 'Все' && lbl.unit.length === 5 && lbl.unit.every(u => u === 'Записей') && /не количество/.test(lbl.note), 'подписи короче («Все», «Любой тип»), у каждого счётчика подраздела — «Записей», подсказка «не количество сотрудников или датчиков»', JSON.stringify(lbl));
    const nat = await p.evaluate(() => { const s = document.getElementById('auditUser'), r = s.getBoundingClientRect(); return { cls: s.className, w: r.width, h: r.height, op: getComputedStyle(s).opacity, pe: getComputedStyle(s).pointerEvents }; });
    ok(/dd-native/.test(nat.cls) && nat.op === '0' && nat.pe === 'none' && nat.w <= 2, 'системный <select> спрятан, но остаётся в DOM (значение и событие change читаются как раньше)', JSON.stringify(nat));
    await p.click('.dd:has(#auditUser) .dd-btn'); await sleep(450);
    const pop = await p.evaluate(() => { const e = document.querySelector('.dd-pop[data-open="1"]'); if (!e) return null; const l = e.querySelector('.dd-list'), cs = getComputedStyle(e), r = e.getBoundingClientRect(), o = e.querySelector('.dd-opt').getBoundingClientRect();
      return { radius: parseFloat(cs.borderTopLeftRadius), blur: cs.backdropFilter || cs.webkitBackdropFilter, rows: Math.round(l.clientHeight / o.height * 10) / 10, sh: l.scrollHeight, ch: l.clientHeight, ov: getComputedStyle(l).overflowY, sbw: getComputedStyle(l).scrollbarWidth, n: e.querySelectorAll('.dd-opt').length, w: r.width, sel: e.querySelector('.dd-opt[aria-selected="true"]').textContent.trim() }; });
    ok(pop && pop.radius >= 12 && /blur/.test(pop.blur) && pop.rows >= 4.4 && pop.rows <= 4.6 && pop.sh > pop.ch && pop.ov === 'auto' && pop.n >= 5 && pop.sel === 'Все сотрудники', 'открытый список: скруглённые края, стекло (blur), видно 4,5 строки из ' + (pop && pop.n) + ', включена прокрутка', JSON.stringify(pop));
    ok(pop && pop.sbw === 'thin', 'ползунок прокрутки тонкий (scrollbar-width: thin) и в цвет темы', pop && pop.sbw);
    const box = await p.locator('.dd-pop[data-open="1"] .dd-list').boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.wheel(0, 90); await sleep(300);
    const top = await p.evaluate(() => document.querySelector('.dd-pop[data-open="1"] .dd-list').scrollTop); ok(top > 20, 'колесо мыши прокручивает список (scrollTop ' + top + ')');
    await shot(p, 's6-audit-dd-desktop.png');
    await p.click('.dd-pop[data-open="1"] .dd-opt:has-text("Эксперт Жюри")'); await sleep(450);
    const sel = await p.evaluate(() => { const s = document.getElementById('auditUser'); return { v: s.value, btn: document.querySelector('.dd:has(#auditUser) .dd-val').textContent, who: [...new Set([...document.querySelectorAll('#auditBody .au-who b')].map(x => x.textContent.trim()))], open: !!document.querySelector('.dd-pop[data-open="1"]') }; });
    ok(sel.v && /Эксперт Жюри/.test(sel.btn) && sel.who.length >= 1 && sel.who.every(w => w === 'Эксперт Жюри') && !sel.open, 'выбор строки мышью: кнопка показывает «Эксперт Жюри», таблица фильтруется, список закрыт', JSON.stringify(sel));
    await p.focus('.dd:has(#auditUser) .dd-btn'); await p.keyboard.press('ArrowDown'); await sleep(250); await p.keyboard.press('Home'); await p.keyboard.press('Enter'); await sleep(400);
    ok(await p.evaluate(() => document.getElementById('auditUser').value === '' && /Все сотрудники/.test(document.querySelector('.dd:has(#auditUser) .dd-val').textContent)), 'клавиатура: ↓ открывает, Home — первая строка, Enter выбирает «Все сотрудники»');
    await p.click('.dd:has(#auditType) .dd-btn'); await sleep(350); await p.keyboard.press('Escape'); await sleep(300);
    ok(await p.evaluate(() => !document.querySelector('.dd-pop[data-open="1"]')), 'Esc закрывает список');
    await p.click('.dd:has(#auditUser) .dd-btn'); await sleep(300); await p.mouse.click(700, 500); await sleep(300);
    ok(await p.evaluate(() => !document.querySelector('.dd-pop[data-open="1"]')), 'клик снаружи закрывает список');
    const csvOk = await p.evaluate(() => { const L = Store.audit.list(); return L.length > 0 && typeof Store.audit.csv === 'function' && Store.audit.csv(L).split('\n').length > 2; }); ok(csvOk, 'выгрузка .CSV журнала по-прежнему работает');
    ok((await hscroll(p)) <= 0, 'ПК: нет горизонтальной прокрутки страницы');
    await A.ctx.close();

    const M = await fresh(browser, PHONE); allLogs.push(M.logs); const m = M.page;
    await loginAs(m, 'eng.rza', 'admin123', true); await m.evaluate(() => AppShell.show('audit')); await sleep(800);
    await m.tap('.dd:has(#auditUser) .dd-btn'); await sleep(500);
    const sheet = await m.evaluate(() => { const e = document.querySelector('.dd-pop[data-open="1"]'); if (!e) return null; const r = e.getBoundingClientRect(), l = e.querySelector('.dd-list'), o = e.querySelector('.dd-opt').getBoundingClientRect(); return { l: r.left, r: innerWidth - r.right, b: innerHeight - r.bottom, h: r.height, rowH: o.height, back: !document.querySelector('.dd-back').hidden, ov: l.scrollHeight > l.clientHeight }; });
    ok(sheet && sheet.l >= 4 && sheet.r >= 4 && sheet.b >= 4 && sheet.rowH >= 43 && sheet.back, 'телефон: список открывается нижней шторкой на ширину экрана с затемнением, строки ≥ 44 px', JSON.stringify(sheet));
    await shot(m, 's6-audit-dd-phone.png');
    await m.tap('.dd-pop[data-open="1"] .dd-opt:has-text("PINN-Core")'); await sleep(450);
    ok(await m.evaluate(() => /PINN-Core/.test(document.querySelector('.dd:has(#auditUser) .dd-val').textContent) && !document.querySelector('.dd-pop[data-open="1"]')), 'телефон: касание выбирает «PINN-Core» и закрывает шторку');
    ok((await hscroll(m)) <= 0, '375×812: нет горизонтальной прокрутки страницы');
    const tabs = await m.evaluate(() => [...document.querySelectorAll('.au-tab')].map(t => { const r = t.getBoundingClientRect(), s = t.querySelector('.au-u').getBoundingClientRect(), n = t.querySelector('.au-n').getBoundingClientRect(); return { w: r.width, over: s.right > r.right + 1 || n.right > r.right + 1 }; }));
    ok(tabs.length === 5 && tabs.every(t => !t.over), '375×812: подпись «Записей» и число умещаются в каждой вкладке подраздела', JSON.stringify(tabs));
    await M.ctx.close();
  });

  /* ---------------------------------------------------------------- 2 */
  await section(2, 'Версия и обновления: version.json, штампы, плашка, «О системе»', async () => {
    const vj = JSON.parse(read('version.json')), cfgV = /VERSION:\s*'([^']+)'/.exec(read('scripts/core/config.js'))[1], html = read('index.html'), meta = /<meta name="abai-build" content="([0-9a-f]+)">/.exec(html);
    ok(vj.version === cfgV && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(vj.version) && meta && vj.build === meta[1] && vj.notes.length > 5, 'version.json: версия = ABAI_CONFIG.VERSION (' + cfgV + '), отпечаток сборки = <meta name="abai-build">', JSON.stringify(vj));
    const chk = cp.spawnSync('python3', ['-I', path.join(ROOT, 'tools', 'release.py'), '--check'], { encoding: 'utf8' }); ok(chk.status === 0, 'tools/release.py --check: версия, штампы ?v=, заголовки файлов и server/abai/__init__.py согласованы', (chk.stdout || '').slice(0, 300));
    const stamped = (html.match(/(?:src|href)="(?:scripts|styles)\/[^"?]+\?v=[0-9a-f]{8}"/g) || []).length, bare = (html.match(/(?:src|href)="(?:scripts|styles)\/[^"?]+\.(?:js|css)"/g) || []).length; ok(stamped >= 45 && bare === 0, 'у каждого скрипта и стиля в index.html есть штамп ?v=<хеш> (' + stamped + ' шт., без штампа — ' + bare + ')');
    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page; let hits = 0, mode = 'same';
    await p.route('**/version.json*', r => { hits++; const j = Object.assign({}, vj); if (mode === 'newer') j.version = '9.9.9-prod'; if (mode === 'build') j.build = 'abcdef0123'; if (mode === 'bad') return r.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"x"}' }); if (mode === '404') return r.fulfill({ status: 404, body: '' }); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) }); });
    await loginAs(p, 'eng.rza', 'admin123');
    ok(await p.evaluate(v => document.title === 'ARCTIC BUSBAR AI v' + v && UpdateWatcher.current === v && Store.VERSION === v, cfgV), 'заголовок вкладки, Store.VERSION и UpdateWatcher.current показывают одну версию ' + cfgV);
    let s = await p.evaluate(() => UpdateWatcher.check(true)); ok(s.state === 'ok' && s.latest === cfgV && hits >= 1 && await p.evaluate(() => document.getElementById('updBar').hidden), 'версия на сайте та же → «ok», плашки нет');
    mode = 'newer'; s = await p.evaluate(() => UpdateWatcher.check(true)); await sleep(300);
    const bar = await p.evaluate(() => { const b = document.getElementById('updBar'), r = b.getBoundingClientRect(); return { hidden: b.hidden, txt: document.getElementById('updTxt').textContent, go: document.getElementById('updGo').textContent.trim(), l: r.left, rr: innerWidth - r.right, bottom: innerHeight - r.bottom }; });
    ok(s.state === 'new' && s.latest === '9.9.9-prod' && !bar.hidden && /9\.9\.9-prod/.test(bar.txt) && bar.go === 'Обновить' && bar.l >= 8 && bar.rr >= 8, 'на сайте версия выше → плашка «Доступна новая версия 9.9.9-prod» с кнопкой «Обновить»', JSON.stringify(bar));
    await shot(p, 's6-update-bar.png');
    await p.click('#updX'); await sleep(250); ok(await p.evaluate(() => document.getElementById('updBar').hidden), '«Позже» скрывает плашку');
    await p.evaluate(() => UpdateWatcher.check(true)); await sleep(250); ok(await p.evaluate(() => document.getElementById('updBar').hidden), 'повторная проверка той же версии плашку не возвращает');
    mode = 'build'; s = await p.evaluate(() => UpdateWatcher.check(true)); await sleep(250);
    ok(s.state === 'new' && s.latest === cfgV && await p.evaluate(() => !document.getElementById('updBar').hidden && /новая сборка той же версии/.test(document.getElementById('updTxt').textContent)), 'та же версия, другой отпечаток сборки → «новая сборка той же версии»');
    mode = 'bad'; s = await p.evaluate(() => UpdateWatcher.check(true)); ok(s.state === 'new' || s.state === 'error', 'неверный version.json не ломает состояние и не даёт ложного «ok» (' + s.state + ')');
    const n404 = A.logs.length; mode = '404'; await p.evaluate(() => UpdateWatcher.check(true)); await sleep(250); dropLogs(A.logs, n404, /HTTP 404: \S*version\.json|Failed to load resource: the server responded with a status of 404/);   // отказ 404 вызван самим тестом (имитация «файла нет»)
    mode = 'same'; s = await p.evaluate(() => UpdateWatcher.check(true)); await sleep(250);
    ok(s.state === 'ok' && await p.evaluate(() => document.getElementById('updBar').hidden), 'после возвращения актуального version.json плашка исчезает');
    await p.click('#btnSettings'); await sleep(500); await p.click('#mSettings .st-nav button[data-cat="sys"]'); await sleep(400);
    const sys = await p.evaluate(() => ({ ver: document.getElementById('sysVer').textContent, build: document.getElementById('sysBuild').textContent, mode: document.getElementById('sysMode').textContent, srv: document.getElementById('sysSrv').textContent, srvD: document.getElementById('sysSrvD').textContent, upd: document.getElementById('sysUpdD').textContent, btn: document.getElementById('sysChk').textContent.trim() }));
    ok(sys.ver === 'v' + cfgV && sys.build === meta[1] && sys.mode === 'Демонстрационный' && /не подключён/.test(sys.srvD) && /Установлена актуальная/.test(sys.upd) && sys.btn === 'Проверить сейчас', '«Настройки → О системе»: версия, отпечаток сборки, режим, «сервер не подключён», статус обновлений', JSON.stringify(sys));
    await shot(p, 's6-about.png');
    mode = 'newer'; await p.click('#sysChk'); await sleep(500);
    ok(await p.evaluate(() => /Доступна версия 9\.9\.9-prod/.test(document.getElementById('sysUpdD').textContent) && document.getElementById('sysChk').textContent.trim() === 'Обновить'), '«Проверить сейчас» находит новую версию, кнопка превращается в «Обновить»');
    const nav = p.waitForNavigation({ timeout: 8000 }).then(() => true).catch(() => false); await p.click('#sysChk'); ok(await nav, '«Обновить» перезагружает страницу');
    await A.ctx.close();
    const F = await fresh(browser); allLogs.push(F.logs); await F.page.goto(URL); await F.page.waitForSelector('#loginUser'); await sleep(800);
    ok(await F.page.evaluate(() => document.querySelector('.brand-t .ver').textContent) === 'v' + cfgV, 'экран входа показывает ту же версию v' + cfgV); await F.ctx.close();
  });

  /* ---------------------------------------------------------------- 3 */
  await section(3, 'Архив NTEK-2021-2026: .xlsx и .csv для Excel', async () => {
    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await p.evaluate(() => AppShell.show('pinn')); await sleep(800);
    ok(await p.evaluate(() => !!document.getElementById('pnRefXlsx') && !!document.getElementById('pnRefCsv') && /\.xlsx/.test(document.getElementById('pnRefXlsx').textContent) && /Excel/.test(document.getElementById('pnRefCsv').textContent)), 'в DEMO две кнопки: «(.xlsx)» и «(.csv для Excel)»');
    ok(await p.evaluate(() => /A–G/.test(document.querySelector('[data-i18n="pn.dl.note"]').textContent)), 'подпись объясняет, что файл раскладывается по столбцам A–G сразу');
    const [dx] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#pnRefXlsx')]); const fx = path.join(OUT, 'NTEK-2021-2026.xlsx'); await dx.saveAs(fx);
    ok(dx.suggestedFilename() === 'NTEK-2021-2026.xlsx' && fs.statSync(fx).size > 500000, 'скачан NTEK-2021-2026.xlsx (' + Math.round(fs.statSync(fx).size / 1024) + ' КБ)');
    const py = cp.spawnSync('python3', ['-I', '-c', 'import sys,json\ntry:\n import openpyxl\nexcept ImportError:\n print("NOOPENPYXL"); sys.exit(0)\nwb=openpyxl.load_workbook(sys.argv[1]); ws=wb.active\nprint(json.dumps({"rows":ws.max_row,"cols":ws.max_column,"title":ws.title,"head":[c.value for c in ws[1]],"r2":[str(c.value) for c in ws[2]],"types":[type(c.value).__name__ for c in ws[2]],"freeze":ws.freeze_panes,"filter":ws.auto_filter.ref}))', fx], { encoding: 'utf8', timeout: 120000 });
    if ((py.stdout || '').trim() === 'NOOPENPYXL') console.log('  · openpyxl не установлен — проверка книги пропущена');
    else { let j = null; try { j = JSON.parse(py.stdout); } catch (e) { /* ok */ } ok(j && j.rows === 43825 && j.cols === 7 && j.title === 'NTEK-2021-2026' && j.head[0] === 'ts (UTC)' && j.head[6] === 'label' && j.types.join() === 'datetime,float,float,float,float,float,int' && /^2021-07-01 00:00:00$/.test(j.r2[0]) && j.freeze === 'A2' && j.filter === 'A1:G43825', '.xlsx открывается (openpyxl): 43 825 строк, столбцы A–G, время — датой, числа — числами, шапка закреплена, автофильтр', py.stdout.slice(0, 300) + py.stderr.slice(0, 200)); }
    const [dc] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#pnRefCsv')]); const fc = path.join(OUT, 'NTEK-2021-2026.csv'); await dc.saveAs(fc);
    const raw = fs.readFileSync(fc), txt = raw.toString('utf8'), lines = txt.split('\r\n');
    ok(dc.suggestedFilename() === 'NTEK-2021-2026.csv' && raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF && lines.length === 43826 && lines[1].split(';').length === 7 && /^2021-07-01 00:00:00;/.test(lines[1]) && !/[^\r]\n/.test(txt), 'скачан .csv: BOM, «;», десятичная запятая, CRLF, 43 825 строк (заголовок + 43 824), 7 полей', lines[1]);
    await p.evaluate(() => AppShell.show('pinn')); const loaded = await p.evaluate(async t => { const r = PINNTrainer.parseArchive(t, 'NTEK-2021-2026.csv'); return { ok: r.ok, n: r.ok && r.arch.n, bad: r.bad }; }, txt); ok(loaded.ok && loaded.n === 43824 && loaded.bad === 0, 'скачанный .csv читается обратно тем же приложением: 43 824 записи без битых строк', JSON.stringify(loaded));
    await A.ctx.close();
    const P = await fresh(browser, {}, PROD); allLogs.push(P.logs); await loginAs(P.page, 'eng.rza', 'admin123');
    ok(await P.page.evaluate(() => !document.getElementById('pnRefXlsx') && !document.getElementById('pnRefCsv') && !document.getElementById('pnRef')), 'боевой режим: кнопок выгрузки эталонного архива нет в DOM'); await P.ctx.close();
  });

  /* ---------------------------------------------------------------- 4 */
  await section(4, 'Живой стенд НТПИС: фазы, баннеры, честный график, боевой режим, 375×812', async () => {
    const num = s => parseFloat(String(s).replace(/−/g, '-').replace(',', '.'));
    const skipTour = pg => pg.evaluate(() => { const t = document.querySelector('.tour [data-t=skip]'); if (t) t.click(); });
    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await skipTour(p); await sleep(300);
    await p.click('#coreStatus'); await sleep(600); await p.click('#mHardware .wnd-tab[data-tab="stand"]'); await sleep(800);
    const info = () => p.evaluate(() => ({ stand: document.querySelector('#mHardware .wnd.hw').dataset.stand, on: document.body.dataset.standOn, k: document.getElementById('sl').dataset.k, ph: StandLive.phase(), banner: document.getElementById('slBannerT').textContent.trim(), T: document.getElementById('slT').textContent, src: document.getElementById('slSrc').textContent, step: [...document.querySelectorAll('#slPh li')].map(li => li.dataset.s).join(), demo: !!document.getElementById('slDemo') && !document.getElementById('slDemo').hidden }));
    let s = await info();
    ok(s.stand === '1' && s.on === '1' && s.k === 'ok' && s.banner === 'НОРМА' && /^\d+,\d$/.test(s.T) && s.demo && s.step === 'now,wait,wait', 'вкладка «Живой стенд НТПИС» открывается из окна оборудования: баннер «НОРМА», крупная температура, ход эксперимента «1 идёт сейчас · 2, 3 ждём»', JSON.stringify(s));
    const big = await p.evaluate(() => ({ fs: parseFloat(getComputedStyle(document.getElementById('slT')).fontSize), fsBtn: document.getElementById('slFs').offsetParent !== null, hs: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    ok(big.fs >= 64 && big.fsBtn && big.hs <= 0, 'ПК: температура крупно (≥ 64 px), кнопка «На весь экран» есть, горизонтальной прокрутки нет', JSON.stringify(big));
    const dupe = await p.evaluate(() => { const a = AppShell.toast('warn', 'x1', 'y', 'state'), b = AppShell.toast('info', 'x2', 'y'); return { state: a === null, plain: !!b }; });
    ok(dupe.state && dupe.plain, 'пока открыт стенд, уведомление о состоянии узла не дублирует баннер, а обычные уведомления показываются', JSON.stringify(dupe));
    await p.click('[data-sim=heat]');
    ok(await waitFor(p, () => StandLive.phase() === 'heat', null, 70000), 'репетиция «Нагрев (демо)»: экран переходит в фазу «АВАРИЯ» (не позже чем через 70 с)');
    await sleep(1200); s = await info();
    ok(s.k === 'heat' && s.banner === 'АВАРИЯ: РОСТ R_пер' && num(s.T) > 50 && s.step === 'done,now,wait', 'нагрев: красный баннер «АВАРИЯ: РОСТ R_пер», температура > 50 °C, фаза 1 пройдена, фаза 2 «идёт сейчас»', JSON.stringify(s));
    ok(await p.evaluate(() => [...document.querySelectorAll('#toasts .toast b')].every(b => !/Перегрев/.test(b.textContent))), 'пока открыт стенд, всплывающее «Перегрев болтового стыка» не закрывает баннер (событие всё равно записано в журнал)');
    ok(await p.evaluate(() => Store.audit.list().some(r => r.k === 'ev.alarm.heat')), 'авария «рост R_пер» записана в журнал аудита');
    await shot(p, 's6-stand-heat.png');
    await p.click('[data-sim=freeze]');
    ok(await waitFor(p, () => StandLive.phase() === 'freeze', null, 60000), 'репетиция «Заморозка (демо)»: экран переходит в фазу «ШОКОВАЯ ЗАМОРОЗКА» (не позже чем через 60 с)');
    await sleep(2500); s = await info();
    const raw = num(s.src), est = num(s.T);
    ok(s.k === 'freeze' && /^ШОКОВАЯ ЗАМОРОЗКА/.test(s.banner) && /РЕЗЕРВ EKF/.test(s.banner) && raw <= -45 && est > 20 && s.step === 'done,done,now', 'заморозка: «ШОКОВАЯ ЗАМОРОЗКА → ПОДКЛЮЧЁН РЕЗЕРВ EKF»; датчик ≤ −45 °C, а Edge-PINN считает > 20 °C (два числа рядом, без подмены); фаза 3 «идёт сейчас»', JSON.stringify(s));
    const chart = await p.evaluate(() => ({ raw: document.getElementById('slRaw').getAttribute('points').trim().split(/\s+/).length, est: document.getElementById('slEstL').getAttribute('points').trim().split(/\s+/).length, fz: +document.getElementById('slFz').getAttribute('height') || document.getElementById('slFz').getBoundingClientRect().height }));
    ok(chart.raw > 20 && chart.est > 20 && chart.fz > 0, 'график: две линии (датчик и Edge-PINN) и полоса «зона заморозки −55…−60 °C»', JSON.stringify(chart));
    ok(await p.evaluate(() => Store.audit.list().some(r => r.k === 'ev.ekf.on')), 'включение резерва EKF записано в журнал аудита');
    await shot(p, 's6-stand-freeze.png');
    await p.click('[data-sim=reset]');
    ok(await waitFor(p, () => StandLive.phase() === 'ok', null, 40000), '«Сброс» возвращает экран в «НОРМА»'); await sleep(600);
    s = await info(); ok(s.step === 'now,wait,wait' && s.banner === 'НОРМА', 'после сброса ход эксперимента начинается заново', JSON.stringify(s));
    await A.ctx.close();

    const M = await fresh(browser, PHONE); allLogs.push(M.logs); const m = M.page;
    await loginAs(m, 'eng.rza', 'admin123', true); await skipTour(m); await sleep(300);
    await m.evaluate(() => { StandLive.open(); PINN.scenario('freeze'); }); await sleep(900);
    ok(await waitFor(m, () => StandLive.phase() === 'freeze', null, 60000), 'телефон: заморозка доходит до баннера «ШОКОВАЯ ЗАМОРОЗКА»'); await sleep(1800);
    const geo = await m.evaluate(() => { const vw = innerWidth, bad = [], body = document.querySelector('#mHardware .wnd-body');
      document.querySelectorAll('#sl button, #sl li, #sl .sl-banner, #sl .sl-big, #sl .sl-stats > div, #sl .sl-plot').forEach(e => { const r = e.getBoundingClientRect(); if (r.width > 0 && (r.left < -0.5 || r.right > vw + 0.5)) bad.push(e.id || e.className || e.tagName); });
      const small = [...document.querySelectorAll('#sl .btn')].filter(b => b.offsetParent !== null && b.getBoundingClientRect().height < 44).length;
      body.scrollTop = body.scrollHeight; return new Promise(res => setTimeout(() => { const r = document.getElementById('slBanner').getBoundingClientRect(), b = body.getBoundingClientRect(); res({ bad, small, hs: document.documentElement.scrollWidth - document.documentElement.clientWidth, slHs: document.getElementById('sl').scrollWidth - document.getElementById('sl').clientWidth, scrolled: body.scrollTop, bannerTop: Math.round(r.top - b.top), bannerBottom: Math.round(r.bottom), toasts: [...document.querySelectorAll('#toasts .toast')].filter(t => { const q = t.getBoundingClientRect(); return q.bottom > r.top && q.top < r.bottom; }).length }); }, 350)); });
    ok(geo.bad.length === 0 && geo.hs <= 0 && geo.slHs <= 0, '375×812: ничего не выходит за экран, горизонтальной прокрутки нет', JSON.stringify(geo));
    ok(geo.small === 0, '375×812: все кнопки стенда выше 44 px (попадает палец)', JSON.stringify(geo));
    ok(geo.scrolled > 50 && Math.abs(geo.bannerTop) <= 12 && geo.bannerBottom <= 812 && geo.toasts === 0, '375×812: при прокрутке вниз баннер остаётся наверху и ничем не закрыт', JSON.stringify(geo));
    await shot(m, 's6-stand-phone-freeze.png'); await M.ctx.close();

    const P = await fresh(browser, {}, PROD); allLogs.push(P.logs); const q = P.page;
    await loginAs(q, 'eng.rza', 'admin123'); await q.evaluate(() => StandLive.open()); await sleep(900);
    const pr = await q.evaluate(() => ({ demo: !!document.getElementById('slDemo'), sims: document.querySelectorAll('[data-sim]').length, k: document.getElementById('sl').dataset.k, ph: StandLive.phase(), menu: !!document.getElementById('btnDemo') }));
    ok(!pr.demo && pr.sims === 0 && pr.k === 'off' && pr.ph === 'off' && !pr.menu, 'боевой режим: «Репетиции» и кнопок «Нагрев/Заморозка (демо)» в DOM нет, экран честно показывает «нет данных от стенда»', JSON.stringify(pr));
    ok(await q.evaluate(() => !document.getElementById('slConnect').hidden), 'боевой режим: кнопка «Подключить стенд по USB» на месте'); await P.ctx.close();

    const U = await fresh(browser, {}, () => { try { Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true }); } catch (e) { /* ok */ } }); allLogs.push(U.logs);
    await loginAs(U.page, 'eng.rza', 'admin123'); await U.page.evaluate(() => StandLive.open()); await sleep(800);
    ok(await U.page.evaluate(() => document.getElementById('slConnect').hidden && !document.getElementById('slNo').hidden && /Chrome или Edge/.test(document.getElementById('slNo').textContent)), 'браузер без Web Serial: вместо кнопки подключения — понятная подсказка «откройте в Chrome или Edge»'); await U.ctx.close();
  });

  /* ---------------------------------------------------------------- 5 */
  await section(5, '«1 взгляд для жюри», переключатель режимов, тур и подсказки «?» (375×812 и ПК)', async () => {
    const M = await fresh(browser, PHONE); allLogs.push(M.logs); const m = M.page;
    await loginAs(m, 'jury.qr', 'jury123', true); await sleep(1600);
    const g1 = await m.evaluate(() => ({ view: AppShell.view(), mode: Store.mode(), attr: document.getElementById('app').dataset.mode, kpi: [...document.querySelectorAll('#glKpis h3')].map(h => h.textContent.trim()), dock: [...document.querySelectorAll('#mdock .md-btn')].filter(b => b.offsetParent !== null).length, ribbon: getComputedStyle(document.getElementById('ribbon')).display,
      chart: document.getElementById('glPinn').getAttribute('points').length > 50 && document.getElementById('glRaw').getAttribute('points').length > 50, leg: document.querySelector('.gl-leg').textContent, svg: document.getElementById('glSvg').getBoundingClientRect().width, hs: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    ok(g1.view === 'glance' && g1.mode === 'glance' && g1.attr === 'glance', 'вход жюри (QR / роль) открывает «1 взгляд», а не плотную SCADA-панель', JSON.stringify([g1.view, g1.mode, g1.attr]));
    ok(g1.kpi.join('|') === 'Температура|Состояние болта|Прогноз' && g1.svg > 300, 'три показателя «Температура», «Состояние болта», «Прогноз» и крупная схема стыка', JSON.stringify(g1.kpi) + ' svg=' + g1.svg);
    ok(g1.chart && /Обычный ИИ/.test(g1.leg) && /Edge-PINN/.test(g1.leg), 'один график «Обычный ИИ vs Edge-PINN»: обе линии нарисованы, легенда подписана');
    ok(g1.dock === 2 && g1.ribbon === 'none', 'инженерные разделы (граф, плагины, журналы) в «1 взгляде» спрятаны: внизу только переключатель режимов', JSON.stringify([g1.dock, g1.ribbon]));
    const t1 = await m.evaluate(() => { const t = document.querySelector('.tour'); return t ? { n: t.querySelector('.tour-n').textContent, h: t.querySelector('h3').textContent } : null; });
    ok(t1 && /1/.test(t1.n) && /4/.test(t1.n) && t1.h.length > 3, 'при первом открытии показывается короткий тур из 4 шагов', JSON.stringify(t1));
    const cardOk = await m.evaluate(() => { const c = document.querySelector('.tour-card').getBoundingClientRect(); return c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight; }); ok(cardOk, '375×812: карточка тура целиком на экране');
    await shot(m, 's6-glance-phone-tour.png');
    for (let i = 0; i < 4; i++) { await m.tap('.tour [data-t=next]'); await sleep(280); }
    ok(await m.evaluate(() => !document.querySelector('.tour') && sessionStorage.getItem('abai.s.tour') === '1'), 'тур закрывается на 4-м шаге и в этом сеансе больше не мешает');
    const geo = await m.evaluate(() => { const bad = []; document.querySelectorAll('#view-glance *').forEach(e => { const r = e.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5)) bad.push((e.id || e.className.baseVal || e.className || e.tagName) + ''); }); return { bad: bad.slice(0, 6), hs: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
    ok(geo.bad.length === 0 && geo.hs <= 0, '375×812: ничего не обрезано и не выходит за экран, горизонтальной прокрутки нет', JSON.stringify(geo));
    await shot(m, 's6-glance-phone.png');
    await m.tap('.qh[data-hk="bi"]'); await sleep(350);
    const pop = await m.evaluate(() => { const e = document.getElementById('hintPop'); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { t: e.textContent, l: r.left, r: innerWidth - r.right }; });
    ok(pop && /Био/.test(pop.t) && /0,00\d+/.test(pop.t) && !/[{}]/.test(pop.t) && pop.l >= 7 && pop.r >= 7, 'касание «?» у числа Био: «Число Био … 0,00… доказывает, что шина прогревается насквозь», подсказка целиком на экране', JSON.stringify(pop));
    await shot(m, 's6-hint-phone.png'); await m.tap('#glHero .gl-hhead h2'); await sleep(300);
    ok(await m.evaluate(() => document.getElementById('hintPop').hidden), 'касание в стороне закрывает подсказку');
    await m.tap('#glGoEng'); await sleep(700);
    ok(await m.evaluate(() => Store.mode() === 'engineer' && AppShell.view() === 'grid' && document.getElementById('app').dataset.mode === 'engineer'), 'кнопка «Открыть «Инженерный режим»» переводит на инженерные вкладки');
    ok(await m.evaluate(() => document.getElementById('btnModeM').dataset.mode === 'glance'), 'в инженерном режиме на телефоне есть кнопка возврата «1 взгляд»');
    await m.tap('#btnModeM'); await sleep(700);
    ok(await m.evaluate(() => Store.mode() === 'glance' && AppShell.view() === 'glance'), 'и она возвращает «1 взгляд»');
    await M.ctx.close();

    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await sleep(500);
    ok(await p.evaluate(() => Store.mode() === 'engineer' && AppShell.view() === 'grid' && !document.querySelector('.tour')), 'инженер по умолчанию попадает в «Инженерный режим» без тура');
    await p.click('#modeSw [data-mode="glance"]'); await sleep(500);
    ok(await p.evaluate(() => AppShell.view() === 'glance' && Store.mode() === 'glance'), 'ПК: переключатель режимов в шапке открывает «1 взгляд»');
    ok(await waitFor(p, () => !!document.querySelector('.tour'), null, 4000), 'сотрудник открыл «1 взгляд» впервые на своём аккаунте — через ~1 с показан короткий тур');
    await p.keyboard.press('Escape'); await sleep(300);
    ok(await p.evaluate(() => !document.querySelector('.tour')), 'Esc закрывает тур');
    await p.click('#modeSw [data-mode="engineer"]'); await sleep(600);
    await p.click('#modeSw [data-mode="glance"]'); await sleep(1600);
    ok(await p.evaluate(() => AppShell.view() === 'glance' && !document.querySelector('.tour')), 'повторное открытие «1 взгляда» тур не возвращает (для сотрудника — один раз на аккаунт)');
    await p.click('#modeSw [data-mode="engineer"]'); await sleep(600);
    await p.evaluate(() => AppShell.show('plugins')); await sleep(500);
    const marks = await p.evaluate(() => {
      const hosts = [...document.querySelectorAll('[data-hint]')], orphan = hosts.filter(h => !(h.nextElementSibling && h.nextElementSibling.classList.contains('qh'))).map(h => h.dataset.hint);
      return { n: hosts.length, orphan, plug: [...document.querySelectorAll('.pl-t .qh')].map(b => b.dataset.hk).sort().join(), guide: document.querySelectorAll('.hg-chips .qh').length, polar: document.querySelectorAll('.stn-card h3 .qh').length, calib: document.querySelectorAll('#calibForm h2 .qh').length, train: document.querySelectorAll('#pnTrain h2 .qh').length, rbac: document.querySelectorAll('#rbNote .qh').length };
    });
    ok(marks.orphan.length === 0 && marks.n >= 20, 'у каждого элемента с data-hint есть значок «?» (' + marks.n + ' шт.)', JSON.stringify(marks.orphan));
    ok(marks.plug === 'ats,dgu,kirch,rx' && marks.guide === 3 && marks.polar === 1 && marks.calib === 1 && marks.train === 1 && marks.rbac === 1, 'подсказки стоят у плагинов (АВР, ДГУ, Кирхгоф, RX-only), датчиков в инструкции, полярной ночи, прав RBAC, калибровки и обучения PINN', JSON.stringify(marks));
    await p.evaluate(() => AppShell.inspect('joint')); await sleep(500);
    const insp = await p.evaluate(() => { const b = document.querySelector('#inspBody .in-t .qh'); return b ? { k: b.dataset.hk, same: Math.abs(b.getBoundingClientRect().top - document.querySelector('#inspBody .in-t b').getBoundingClientRect().top) < 14 } : null; });
    ok(insp && insp.k === 'rper' && insp.same, 'в панели узла «?» стоит в одной строке с названием стыка', JSON.stringify(insp));
    await p.hover('#inspBody .in-t .qh'); await sleep(350);
    const hp = await p.evaluate(() => { const e = document.getElementById('hintPop'); return e && !e.hidden ? e.textContent : null; }); ok(hp && /сопротивлени/.test(hp), 'наведение на «?» показывает подсказку простым языком (ПК)', hp);
    await p.keyboard.press('Escape'); await sleep(250); ok(await p.evaluate(() => document.getElementById('hintPop').hidden), 'Esc закрывает подсказку');
    const langs = await p.evaluate(() => { const keys = [...new Set([...document.querySelectorAll('[data-hint]')].map(h => h.dataset.hint))], bad = [];
      I18N.langs.forEach(l => keys.forEach(k => { const t = I18N.t('h.' + k, { t: '85', bi: '0,00125' }, l); if (!t || t === 'h.' + k || /[{}]/.test(t) || t.length > 330) bad.push(l + ':' + k); })); return { keys: keys.length, langs: I18N.langs.length, bad }; });
    ok(langs.langs === 6 && langs.bad.length === 0, 'все ' + langs.keys + ' подсказок переведены на 6 языков, без «{}»-заглушек, не длиннее ~330 знаков', JSON.stringify(langs.bad));
    await shot(p, 's6-hint-desktop.png'); await A.ctx.close();

    const P = await fresh(browser, {}, PROD); allLogs.push(P.logs); await loginAs(P.page, 'jury.qr', 'jury123'); await sleep(1200);
    ok(await P.page.evaluate(() => AppShell.view() === 'glance' && !document.getElementById('glTry') && !document.getElementById('btnDemo') && !document.getElementById('slDemo')), 'боевой режим: «1 взгляд» работает, кнопок испытаний («Показать помеху пурги», демо-меню) в DOM нет'); await P.ctx.close();
  });

  /* ---------------------------------------------------------------- 6 */
  await section(6, 'Адаптация (А2): шапка на ПК при любой ширине и на всех языках; телефон 375×812 — все разделы, окна и вкладки без обрезки и наложений', async () => {
    const A = await fresh(browser, { viewport: { width: 1920, height: 800 } }); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await sleep(400);
    const widths = [1920, 1600, 1580, 1460, 1440, 1366, 1320, 1280, 1180, 1100, 1024, 960, 900, 840, 821], langs = await p.evaluate(() => I18N.langs.slice()), fails6 = [];
    ok(await p.evaluate(() => document.getElementById('modeSw').compareDocumentPosition(document.getElementById('secTitle')) & Node.DOCUMENT_POSITION_FOLLOWING), 'переключатель режимов стоит левее заголовка раздела, поэтому не «прыгает» при смене режима');
    for (const l of langs) {
      await p.evaluate(x => I18N.set(x), l);
      for (const w of widths) { await p.setViewportSize({ width: w, height: 800 }); await sleep(120); const r = await p.evaluate(HDR); if (r.bad.length || r.cut.length || r.sw > 0) fails6.push(l + ' ' + w + ': ' + JSON.stringify(r)); }
    }
    ok(fails6.length === 0, 'шапка ПК: ' + langs.length + ' языков × ' + widths.length + ' ширин (821…1920 px) — без наложений, без выхода за край, без горизонтального перелива', fails6.slice(0, 3).join(' | '));
    await p.setViewportSize({ width: 1440, height: 900 }); await p.evaluate(() => I18N.set('ru'));
    ok(await p.evaluate(() => { const b = document.getElementById('coreStatus'); return !!b.title && b.getAttribute('aria-label') === b.title; }), 'чип «PINN Core» при схлопывании в точку сохраняет имя (title + aria-label)');
    await A.ctx.close();

    const M = await fresh(browser, PHONE); allLogs.push(M.logs); const m = M.page;
    await m.addInitScript(() => { try { sessionStorage.setItem('abai.s.tour', '1'); } catch (e) { /* ok */ } });
    await loginAs(m, 'eng.rza', 'admin123', true); await sleep(600);
    await m.evaluate(() => PINN.scenario('blackout')); await sleep(4500);
    ok(await m.evaluate(() => { const st = document.getElementById('mStatus'); return st.scrollWidth <= st.clientWidth + 1 && st.scrollHeight <= st.clientHeight + 1 && /LTO|ДГУ/.test(document.getElementById('mSrc').textContent); }), 'шапка телефона при блэкауте («БУФЕР LTO»/«ДГУ»): источник питания виден целиком, не обрезан');
    await m.evaluate(() => PINN.scenario('reset')); await sleep(600);
    const sweep = async (lang) => {
      await m.evaluate(l => I18N.set(l), lang); const rows = [], note = (name, r) => rows.push({ name: lang + ' · ' + name, r });
      for (const v of ['grid', 'graph', 'audit', 'plugins', 'pinn']) { await m.evaluate(x => AppShell.show(x), v); await sleep(650); note('раздел ' + v, await m.evaluate(GEO, 'body')); }
      await m.evaluate(() => AppShell.show('audit')); await sleep(400);
      const nSec = await m.evaluate(() => document.querySelectorAll('#auditSections button').length);
      for (let i = 0; i < nSec; i++) { await m.evaluate(k => document.querySelectorAll('#auditSections button')[k].click(), i); await sleep(380); note('журнал, подраздел ' + (i + 1), await m.evaluate(GEO, 'body')); }
      await m.evaluate(() => AppShell.show('grid'));
      for (const w of ['mProfile', 'mSettings', 'mHardware', 'mCalib', 'mPlugin', 'mCrash']) {
        await m.evaluate(id => AppShell.openWnd(id), w); await sleep(550); note('окно ' + w, await m.evaluate(GEO, '#' + w));
        const n = await m.evaluate(id => [...document.querySelectorAll('#' + id + ' [role=tab]')].filter(b => b.offsetParent !== null).length, w);
        for (let i = 0; i < n; i++) { await m.evaluate(([id, k]) => [...document.querySelectorAll('#' + id + ' [role=tab]')].filter(b => b.offsetParent !== null)[k].click(), [w, i]); await sleep(420); note(w + ', вкладка ' + (i + 1), await m.evaluate(GEO, '#' + w)); }
        await m.evaluate(id => AppShell.closeWnd(id, true), w); await sleep(250);
      }
      await m.evaluate(() => { AppShell.show('grid'); AppShell.inspect('joint'); }); await sleep(700); note('панель узла (шторка)', await m.evaluate(GEO, '#insp'));
      await m.evaluate(() => ScadaUI.closeInspector()); await sleep(400);
      return rows;
    };
    for (const lang of ['ru', 'kk']) {
      const rows = await sweep(lang), bad = rows.filter(x => x.r.hs > 0 || x.r.oob.length || x.r.over.length || x.r.ovl.length);
      ok(rows.length >= 30 && bad.length === 0, '375×812, ' + lang + ': ' + rows.length + ' экранов (разделы, подразделы журнала, 6 окон со всеми вкладками, шторка узла) — ничего не выходит за экран, текст не шире блока, блоки не налезают', bad.slice(0, 3).map(x => x.name + ' ' + JSON.stringify(x.r).slice(0, 260)).join(' | '));
    }
    ok(await hscroll(m) <= 0, '375×812: горизонтальной прокрутки страницы нет');
    ok(await m.evaluate(() => [...document.querySelectorAll('#mdock .md-btn')].filter(b => b.offsetParent !== null).every(b => b.getBoundingClientRect().height >= 44)), 'кнопки нижней навигации ≥ 44 px по высоте (касание пальцем)');
    await m.evaluate(() => { sessionStorage.removeItem('abai.s.tour'); AppShell.show('glance'); }); await sleep(300);
    await m.evaluate(() => GlanceUI.tour()); await sleep(500);
    ok(await m.evaluate(() => !!document.querySelector('.tour')), 'обучающий тур открыт');
    await m.evaluate(() => AppShell.show('grid')); await sleep(400);
    ok(await m.evaluate(() => !document.querySelector('.tour')), 'уход из «1 взгляда» закрывает обучающий тур (подсветка привязана к его элементам)');
    await shot(m, 's6-phone-grid.png'); await M.ctx.close();
  });

  /* ---------------------------------------------------------------- 7 */
  await section(7, 'Плавная смена темы (Б14) и стеклянные панели (Б9)', async () => {
    const A = await fresh(browser); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await sleep(900);
    const veil = () => p.evaluate(() => { const v = document.getElementById('themeVeil'); return v ? { hidden: v.getAttribute('aria-hidden'), pe: getComputedStyle(v).pointerEvents } : null; });
    ok(!(await veil()), 'после входа «занавеса» смены темы нет');
    await p.evaluate(() => AppShell.openWnd('mSettings')); await sleep(500);
    const bg0 = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--background').trim());
    await p.click('#themeGrid .theme-card[data-theme="light"]');
    const v1 = await veil();
    ok(v1 && v1.hidden === 'true' && v1.pe === 'none', 'смена темы по клику: поверх экрана встаёт «занавес»; он скрыт от скринридеров и не перехватывает касания', JSON.stringify(v1));
    ok(await p.evaluate(b => { const v = document.getElementById('themeVeil'), t = document.createElement('i'); t.style.background = b; return !!v && v.style.background === t.style.background; }, bg0), '«занавес» — цвета фона ПРЕЖНЕЙ темы (поэтому глаз видит плавный переход, а не вспышку)');
    ok(await p.evaluate(() => document.documentElement.dataset.theme === 'light' && Store.palette(true).light === true), 'тема и палитра холстов переключаются сразу (граф и графики не остаются на старых цветах)');
    ok(await waitFor(p, () => !document.getElementById('themeVeil'), null, 5000), '«занавес» убирается сам (не остаётся в DOM)');
    await p.evaluate(() => Store.set('anim', false)); await p.click('#themeGrid .theme-card[data-theme="amber"]'); await sleep(120);
    ok(!(await veil()) && await p.evaluate(() => document.documentElement.dataset.theme === 'amber'), 'при выключенных анимациях аккаунта тема меняется сразу, без «занавеса»');
    await p.evaluate(() => Store.set('anim', true));
    await p.emulateMedia({ reducedMotion: 'reduce' }); await p.click('#themeGrid .theme-card[data-theme="dark"]'); await sleep(120);
    ok(!(await veil()) && await p.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'при системной настройке «Уменьшить анимацию» переход не показывается');
    await p.emulateMedia({ reducedMotion: 'no-preference' }); await sleep(100);
    await p.evaluate(() => Store.set('theme', 'light'));
    ok(!!(await veil()), 'тема, изменённая НЕ кликом (так приходит смена с другого устройства аккаунта), тоже меняется плавно');
    await waitFor(p, () => !document.getElementById('themeVeil'), null, 5000);
    const glass = await p.evaluate(async () => {
      const sels = ['#top', '#ribbon', '#insp', '.gl-card', '.wnd', '#drawer', '#miniMap'], out = [];
      const alphaOf = c => { let m = /\/\s*([\d.]+)(%?)\s*\)/.exec(c); if (m) return parseFloat(m[1]) / (m[2] ? 100 : 1); m = /^rgba?\(([^)]+)\)$/.exec(c); if (!m) return 1; const v = m[1].split(/[,\s/]+/).filter(Boolean); return v.length > 3 ? parseFloat(v[3]) : 1; };   // rgba(…, a) и color(srgb … / a)
      for (const th of ['dark', 'amber', 'light']) {
        Store.set('theme', th); await new Promise(r => setTimeout(r, 800));
        sels.forEach(sel => { const e = document.querySelector(sel); if (!e) { out.push(th + ' ' + sel + ': нет элемента'); return; } const cs = getComputedStyle(e), b = /blur\(([\d.]+)px\)/.exec(cs.backdropFilter || cs.webkitBackdropFilter || ''), a = alphaOf(cs.backgroundColor); if (!b || parseFloat(b[1]) < 12 || a > 0.92) out.push(th + ' ' + sel + ': blur=' + (b ? b[1] : 'нет') + ' alpha=' + a); });
      }
      return out;
    });
    ok(glass.length === 0, 'стекло: шапка, лента, инспектор, карточки «1 взгляда», окна, шторка QR и мини-карта — размытие ≥ 12 px и полупрозрачный фон во всех трёх темах', glass.slice(0, 4).join(' | '));
    await shot(p, 's6-theme-light-settings.png'); await A.ctx.close();

    const M = await fresh(browser, PHONE); allLogs.push(M.logs); await loginAs(M.page, 'eng.rza', 'admin123', true); await sleep(500);
    ok(await M.page.evaluate(() => { const cs = getComputedStyle(document.getElementById('mdock')), b = /blur\(([\d.]+)px\)/.exec(cs.backdropFilter || cs.webkitBackdropFilter || ''); return !!b && parseFloat(b[1]) >= 12; }), 'нижняя навигация телефона — стеклянная (размытие фона под ней)');
    await M.ctx.close();
  });

  /* ---------------------------------------------------------------- 8 */
  await section(8, 'Граф (Б4, Б5, Б6, Б16, Б19): огоньки живут по данным, нет ползунка потока и пунктирных колец, выделение, зона касания уже мышиной', async () => {
    const A = await fresh(browser, { hasTouch: true }, DASH_PROBE); allLogs.push(A.logs); const p = A.page;
    await loginAs(p, 'eng.rza', 'admin123'); await p.evaluate(() => AppShell.show('graph')); await sleep(2500);
    ok(await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.setLineDash([4, 4]); c.beginPath(); c.arc(20, 20, 8, 0, 6.3); const before = window.__dashArcs; c.stroke(); return window.__dashArcs === before + 1; }), 'контроль датчика: пунктирная дуга на холсте действительно засчитывается');
    await p.evaluate(() => { window.__dashArcs = 0; });
    ok(await p.evaluate(() => !document.getElementById('gFlow')), 'ползунка «скорость потока» (#gFlow) нет: скорость огоньков не задаётся руками');
    ok(await p.evaluate(() => !!document.querySelector('.glegend .qh')), 'у легенды графа есть «?» с пояснением, что означают огоньки');
    ok(await waitFor(p, () => ObsidianGraph.stats().pulses > 0, null, 6000), 'в штатном режиме по линиям бегут огоньки (pulses > 0)');
    ok(await waitFor(p, () => ObsidianGraph.edges().find(e => e.id === 'e_in1_joint').flow > 0.8, null, 6000) && (await flowOf(p, 'e_lto_core')) < 0.05, 'штатно: магистраль «Ввод 1 → стык» несёт ток, резервная линия LTO молчит');
    await p.evaluate(() => Store.plugins.setOn('IEC61850-RX-TAP', false));
    ok(await waitFor(p, () => ObsidianGraph.edges().find(e => e.id === 'e_cur_core').flow < 0.1, null, 8000) && (await flowOf(p, 'e_ir_core')) > 0.8, 'плагин «шлюз МЭК 61850» выключен → у датчика тока огоньки гаснут (связи нет), у ИК-датчика продолжаются');
    await p.evaluate(() => Store.plugins.setOn('IEC61850-RX-TAP', true));
    ok(await waitFor(p, () => ObsidianGraph.edges().find(e => e.id === 'e_cur_core').flow > 0.8, null, 8000), 'плагин включён обратно → огоньки датчика тока возвращаются');
    await p.evaluate(() => PINN.scenario('blackout'));
    ok(await waitFor(p, () => { const E = id => ObsidianGraph.edges().find(e => e.id === id).flow; return E('e_in1_joint') < 0.05 && E('e_lto_core') > 0.8; }, null, 10000), 'блэкаут: магистраль гаснет, а линия резерва LTO загорается — поток зависит от состояния сети, а не от ручки');
    ok(await p.evaluate(() => ObsidianGraph.stats().pulses > 0), 'при блэкауте огоньки не исчезли совсем: идёт питание от LTO и телеметрия');
    await p.evaluate(() => PINN.scenario('reset'));
    ok(await waitFor(p, () => { const E = id => ObsidianGraph.edges().find(e => e.id === id).flow; return E('e_in1_joint') > 0.8 && E('e_lto_core') < 0.05; }, null, 12000), 'сброс сценария возвращает картину потоков к штатной');

    ok(await settle(p), 'раскладка графа успокоилась');
    const J = await nodeXY(p, 'joint'), over = await p.evaluate(([x, y]) => (document.elementFromPoint(x, y) || {}).id, [J.x, J.y]);
    ok(over === 'graphCanvas', 'шарик «стык» открыт для нажатия (его не перекрывает панель)', over);
    await p.mouse.move(J.x, J.y); await sleep(300);
    ok(await p.evaluate(() => { const h = ObsidianGraph.hover(); return !!h && h.id === 'joint' && document.getElementById('graphCanvas').classList.contains('node'); }), 'наведение на шарик: он подсвечен, курсор — «рука»');
    await p.mouse.down(); await p.mouse.move(J.x + 3, J.y + 1); await p.mouse.up(); await sleep(900);
    ok(await p.evaluate(() => ObsidianGraph.selected() && ObsidianGraph.selected().id === 'joint' && ObsidianGraph.pins().length === 0 && !!ScadaUI.inspectorTarget()), 'лёгкое дрожание руки (3 px) — это клик: шарик выбран, инспектор открыт, шарик НЕ «закреплён» и не перетащен');
    ok(await p.evaluate(() => ObsidianGraph.byId('joint').sel > 0.8), 'у выбранного шарика появляется тонкое кольцо выделения (плавно, без грубого синего круга)');
    ok(await p.evaluate(() => window.__dashArcs === 0), 'после нажатия на шарик серого пунктирного кольца нет');
    const B = await nodeXY(p, 'bus1'); await p.mouse.move(B.x, B.y); await p.mouse.down(); await p.mouse.move(B.x + 30, B.y + 20, { steps: 4 });
    ok(await p.evaluate(() => window.__dashArcs === 0 && document.getElementById('graphCanvas').classList.contains('drag')), 'во время перетаскивания шарика пунктирных колец тоже нет, курсор — «схватил»');
    await p.mouse.move(B.x + 60, B.y + 40, { steps: 4 }); await p.mouse.up(); await sleep(500);
    ok(await p.evaluate(() => ObsidianGraph.pins().indexOf('bus1') >= 0 && !document.getElementById('graphCanvas').classList.contains('drag')), 'брошенный шарик остаётся там, куда его положили (закреплён)');
    const B2 = await nodeXY(p, 'bus1'); await p.mouse.dblclick(B2.x, B2.y); await sleep(500);
    ok(await p.evaluate(() => { const t = document.getElementById('gTip'); return t.classList.contains('on') && t.textContent.indexOf(I18N.t('g.freed')) >= 0 && ObsidianGraph.pins().indexOf('bus1') < 0; }), 'двойной клик освобождает шарик и показывает короткое подтверждение «… · освобождён» (на телефоне наведения нет)');
    await waitFor(p, () => !document.getElementById('gTip').classList.contains('on'), null, 4000);

    await p.evaluate(() => { ObsidianGraph.select(null); ScadaUI.closeInspector(); }); await sleep(300);
    const J2 = await nodeXY(p, 'joint'), mouseR = Math.max(11, J2.r + 6), touchR = Math.max(12, J2.r + 3), d = (mouseR + touchR) / 2;
    await p.touchscreen.tap(J2.x, J2.y + d); await sleep(450);
    const missed = await p.evaluate(() => !ObsidianGraph.selected());
    await p.mouse.click(J2.x, J2.y + d); await sleep(450);
    const hitMouse = await p.evaluate(() => !!ObsidianGraph.selected() && ObsidianGraph.selected().id === 'joint');
    ok(missed && hitMouse, 'зона касания пальцем уже мышиной: на расстоянии ' + d.toFixed(1) + ' px от центра палец промахивается, мышь попадает', 'палец промахнулся=' + missed + ', мышь попала=' + hitMouse + ', радиусы мышь/палец=' + mouseR.toFixed(1) + '/' + touchR.toFixed(1));
    await p.evaluate(() => { ObsidianGraph.select(null); ScadaUI.closeInspector(); }); await sleep(250);
    const J3 = await nodeXY(p, 'joint'); await p.touchscreen.tap(J3.x, J3.y); await sleep(500);
    ok(await p.evaluate(() => !!ObsidianGraph.selected() && ObsidianGraph.selected().id === 'joint'), 'тап пальцем точно по шарику выбирает его');
    ok(await p.evaluate(() => window.__dashArcs === 0 && ObsidianGraph.stats().frames > 60), 'за весь сеанс графа (выделение, перетаскивание, тапы) пунктирных колец не рисовалось ни разу');
    await shot(p, 's6-graph-desktop.png'); await p.evaluate(() => ObsidianGraph.resetLayout()); await A.ctx.close();

    const P = await fresh(browser, {}, PROD); allLogs.push(P.logs); const q = P.page;
    await loginAs(q, 'eng.rza', 'admin123'); await q.evaluate(() => AppShell.show('graph')); await sleep(3500);
    ok(await q.evaluate(() => Object.keys(PINN.flows()).every(k => PINN.flows()[k] === 0) && ObsidianGraph.edges().every(e => e.flow < 0.02) && ObsidianGraph.stats().pulses === 0), 'PROD без оборудования: данных нет → по линиям ничего не течёт и огоньков нет (граф не рисует «картинку работы»)');
    await P.ctx.close();
  });

  /* ---------------------------------------------------------------- итог */
  const errs = allLogs.reduce((a, l) => a.concat(l), []).filter(l => !/favicon/.test(l));
  if (want(99) || !ONLY.length) { console.log('\n[99] Консоль: 0 ошибок, 0 предупреждений, 0 запросов 404'); ok(errs.length === 0, 'консоль чиста за все блоки', errs.slice(0, 5).join(' || ')); }
  await browser.close();
  console.log('\n==== ИТОГ (этап 6): ' + pass + ' ✓ / ' + fail + ' ✗ ===='); if (fail) { console.log(fails.map(f => ' ✗ ' + f).join('\n')); process.exit(1); }
})();
