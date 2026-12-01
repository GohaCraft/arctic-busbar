/* ARCTIC BUSBAR AI v2.4.0-prod: tests/unit-core.js
   Модульные проверки ЭТАПОВ 4–5 БЕЗ браузера (Node ≥ 18): криптография, токены, «серверная» логика учётных записей (Zero Trust),
   запечатанная «серверная БД» (права, заявки, временные пароли в localStorage с HMAC: переживают выход и F5, подмена отвергается),
   разбор строк железа, пакет плагина, ядро PINN в режимах DEMO и боевом, подхват состояния подстанции при входе (без fresh()), словарь перевода.
   ЭТАП 5: изолированный приёмник createRx; хранилище (коэффициенты PINN Store.cal, реестр датчиков Store.sensors: границы, права, очистка чужих данных, бэкап, вкладки);
   подразделы журнала аудита (счётчики, фильтр, CSV); автораспознавание датчиков (реестр I²C → роль → формула → узел, журнал) в DEMO и боевом режиме;
   обучение PINN на 5-летнем архиве (шаги, точность, права, журнал, откат); 6 краш-тестов в песочнице с протоколом в журнале; боевой режим (только файл пользователя).
   Запуск (из корня проекта):   node tests/unit-core.js
   Каждая группа выполняется в отдельном процессе (разные DEMO_MODE, чистое состояние); код выхода 0 = всё зелёное. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const PHASE = (process.argv.find(a => a.indexOf('--phase=') === 0) || '').slice(8);

let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); } };
const head = t => console.log('\n' + t);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* localStorage / sessionStorage «как в браузере»: Map со строковыми значениями (в Node их нет) */
class MemStore {
  constructor() { this.m = new Map(); }
  get length() { return this.m.size; }
  key(i) { const k = Array.from(this.m.keys())[i]; return k === undefined ? null : k; }
  getItem(k) { return this.m.has(String(k)) ? this.m.get(String(k)) : null; }
  setItem(k, v) { this.m.set(String(k), String(v)); }
  removeItem(k) { this.m.delete(String(k)); }
  clear() { this.m.clear(); }
}

/* ---------- окружение «как в браузере» ---------- */
function env(demo, storage) {
  const et = new EventTarget();
  if (typeof global.CustomEvent === 'undefined') global.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o && o.detail; } };
  if (!global.crypto || !global.crypto.getRandomValues) Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
  Object.assign(global, {
    window: global, addEventListener: (...a) => et.addEventListener(...a), removeEventListener: (...a) => et.removeEventListener(...a), dispatchEvent: e => et.dispatchEvent(e),
    location: { protocol: 'http:', origin: 'http://127.0.0.1:8765', pathname: '/index.html' }, ABAI_CONFIG: { DEMO_MODE: demo }
  });
  if (storage) ['localStorage', 'sessionStorage'].forEach(n => Object.defineProperty(global, n, { value: new MemStore(), configurable: true, writable: true }));
}
const load = f => require(path.join(ROOT, f));
const hex = b => Buffer.from(b).toString('hex');
const b64u = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const flip = (tok, part, fn) => { const a = tok.split('.'); a[part] = fn(a[part]); return a.join('.'); };

/* ======================= ГРУППА 1: криптография и токены ======================= */
function groupCrypto() {
  env(true); load('scripts/core/config.js'); load('scripts/core/crypto-lite.js'); const C = window.CryptoLite;
  head('[1] Криптография: контрольные векторы (SHA-256, HMAC, PBKDF2, TOTP) и JWT-образные токены');
  ok(hex(C.sha256('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256("abc") — вектор FIPS 180-4');
  ok(hex(C.sha256('')) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'SHA-256("") — пустая строка');
  ok(hex(C.sha256('a'.repeat(1000))) === hex(require('crypto').createHash('sha256').update('a'.repeat(1000)).digest()), 'SHA-256 длинной строки совпадает с node:crypto');
  ok(hex(C.sha256('Привет, Арктика ❄')) === hex(require('crypto').createHash('sha256').update('Привет, Арктика ❄', 'utf8').digest()), 'SHA-256 для UTF-8 (кириллица и символы вне BMP)');
  ok(hex(C.hmac('Jefe', 'what do ya want for nothing?')) === '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843', 'HMAC-SHA256 — RFC 4231, тест 2');
  const salt = Buffer.from('salt');
  ok(hex(C.pbkdf2('password', salt, 1, 32)) === '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b', 'PBKDF2-HMAC-SHA256, 1 раунд — вектор');
  ok(hex(C.pbkdf2('password', salt, 2, 32)) === 'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43', 'PBKDF2-HMAC-SHA256, 2 раунда — вектор');
  ok(hex(C.pbkdf2('password', salt, 4096, 32)) === 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a', 'PBKDF2-HMAC-SHA256, 4096 раундов — вектор');
  /* RFC 6238, приложение B: SHA-256, секрет 32 байта, T=59 → 46119246 (8 цифр); T=1111111109 → 68084774 */
  const sec = '12345678901234567890123456789012';
  ok(C.totp(sec, 30000, 59000, 8) === '46119246', 'TOTP-SHA256, T=59 → 46119246 (RFC 6238)');
  ok(C.totp(sec, 30000, 1111111109000, 8) === '68084774', 'TOTP-SHA256, T=1111111109 → 68084774 (RFC 6238)');
  ok(/^\d{6}$/.test(C.hotp(sec, 7)) && C.hotp(sec, 7) !== C.hotp(sec, 8), 'HOTP: 6 цифр по умолчанию, разные счётчики → разные коды');
  const h = C.hashPassword('Секрет-123', Buffer.from('0123456789abcdef'), 1000);
  ok(/^\$pbkdf2-sha256\$1000\$[A-Za-z0-9./]+\$[A-Za-z0-9./]+$/.test(h), 'hashPassword → формат passlib «$pbkdf2-sha256$раунды$соль$хеш»', h.slice(0, 40));
  ok(C.verifyPassword('Секрет-123', h) && !C.verifyPassword('секрет-123', h) && !C.verifyPassword('', h) && !C.verifyPassword('Секрет-123', 'plain-text') && !C.verifyPassword('x', ''), 'verifyPassword: верный пароль да, регистр/пусто/не-хеш — нет');
  ok(C.timingSafeEqual('abc', 'abc') && !C.timingSafeEqual('abc', 'abd') && !C.timingSafeEqual('abc', 'abcd') && !C.timingSafeEqual('', 'a'), 'timingSafeEqual: равные и разные строки, разная длина');
  const id1 = C.randomId(9), id2 = C.randomId(9); ok(id1 !== id2 && /^[A-Za-z0-9_-]{12}$/.test(id1), 'randomId: 9 байт → 12 символов base64url, не повторяется', id1);

  const KEY = 'unit-test-key', now = Math.floor(Date.now() / 1000);
  const tok = C.signToken({ typ: 'sess', sub: '1', exp: now + 60 }, KEY);
  ok(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(tok), 'токен = три части base64url');
  ok(C.verifyToken(tok, KEY).ok && C.verifyToken(tok, KEY, { typ: 'sess' }).ok, 'верная подпись и тип → ok');
  ok(C.verifyToken(tok, 'other-key').reason === 'SIGNATURE', 'другой ключ → SIGNATURE');
  ok(C.verifyToken(flip(tok, 1, p => b64u(JSON.stringify(Object.assign(JSON.parse(unb64u(p)), { sub: '2', role: 'admin' })))), KEY).reason === 'SIGNATURE', 'подмена payload без пересчёта подписи → SIGNATURE');
  ok(C.verifyToken(flip(tok, 2, s => (s[0] === 'A' ? 'B' : 'A') + s.slice(1)), KEY).reason === 'SIGNATURE', 'испорченная подпись → SIGNATURE');
  ok(C.verifyToken(b64u('{"alg":"none","typ":"ABAI"}') + '.' + tok.split('.')[1] + '.', KEY).ok === false, 'alg=none с пустой подписью → отказ');
  ok(C.verifyToken(b64u('{"alg":"none","typ":"ABAI"}') + '.' + tok.split('.')[1] + '.' + tok.split('.')[2], KEY).reason === 'ALG', 'alg=none при любой подписи → ALG');
  ok(C.verifyToken(b64u('{"alg":"HS512","typ":"ABAI"}') + '.' + tok.split('.')[1] + '.' + tok.split('.')[2], KEY).reason === 'ALG', 'подмена алгоритма (HS512) → ALG');
  ok(C.verifyToken(tok, KEY, { now: (now + 65) * 1000 }).ok && C.verifyToken(tok, KEY, { now: (now + 66) * 1000 }).reason === 'EXPIRED', 'срок: допуск 5 с, дальше EXPIRED');
  ok(C.verifyToken(C.signToken({ typ: 'sess', sub: '1' }, KEY), KEY).reason === 'EXPIRED', 'токен без exp не принимается (EXPIRED)');
  ok(C.verifyToken(C.signToken({ typ: 'sess', exp: now + 60, nbf: now + 600 }, KEY), KEY).reason === 'NOT_YET', 'nbf в будущем → NOT_YET');
  ok(C.verifyToken(tok, KEY, { typ: 'qr' }).reason === 'TYPE', 'тип токена «sess» не подходит там, где нужен «qr» → TYPE');
  ok(C.verifyToken('', KEY).reason === 'FORMAT' && C.verifyToken('a.b', KEY).reason === 'FORMAT' && C.verifyToken('a.b.c.d', KEY).reason === 'FORMAT' && C.verifyToken(null, KEY).reason === 'FORMAT' && C.verifyToken('x'.repeat(5000), KEY).reason === 'FORMAT', 'мусор, не-строка, слишком длинный → FORMAT');
  ok(C.decodeToken(tok).payload.sub === '1' && C.decodeToken('xx') === null, 'decodeToken читает payload без проверки подписи и не падает на мусоре');
}

/* ======================= ГРУППА 2: «сервер» учётных записей (users-db) ======================= */
async function groupUsers(demo) {
  env(demo); load('scripts/core/config.js'); load('scripts/core/crypto-lite.js'); load('scripts/core/users-db.js'); load('scripts/core/demo-data.js');
  const U = window.UsersDB, C = window.CryptoLite; const ADM = '1073819', OPR = '1073820', JUR = '1073821', PERMS = ['CAN_SWITCH_RELAY', 'CAN_EDIT_PINN', 'CAN_ROLLBACK_LOGS', 'CAN_MANAGE_PLUGINS'];
  head('[' + (demo ? '2' : '3') + '] «Сервер» учётных записей, режим ' + (demo ? 'DEMO_MODE=true' : 'DEMO_MODE=false (боевой)') + ': вход, RBAC по Bearer, QR/PIN, блокировка, бэкап');
  const src = fs.readFileSync(path.join(ROOT, 'scripts/core/users-db.js'), 'utf8');
  ok(!/admin123|operator123|jury123/.test(src) && (src.match(/\$pbkdf2-sha256\$29000\$/g) || []).length === 4, 'в users-db.js нет открытых паролей: только 3 PBKDF2-хеша + заглушка для неизвестных логинов');
  ok(Object.isFrozen(U) && Object.isFrozen(window.ABAI_CONFIG) && U.PERMS.length === 4 && Object.isFrozen(U.PERMS), 'UsersDB, ABAI_CONFIG и список прав заморожены');

  const a = await U.authenticate('eng.rza', 'admin123'), o = await U.authenticate('disp.smena', 'operator123');
  ok(a.ok && o.ok && typeof a.token === 'string', 'вход по паролю (PBKDF2) → токен сессии');
  const va = U.verifySession(a.token), vo = U.verifySession(o.token);
  ok(va.ok && va.payload.role === 'admin' && va.payload.pm.length === 4 && vo.ok && vo.payload.role === 'operator' && vo.payload.pm.length === 0, 'права зашиты в подписанный токен: у админа 4, у диспетчера 0');
  ok((await U.authenticate('eng.rza', 'wrong')).reason === 'BAD_PASS' && (await U.authenticate('nobody', 'x')).reason === 'NO_USER' && (await U.authenticate('', '')).reason === 'EMPTY', 'неверный пароль / неизвестный логин / пустая форма различаются только внутри «сервера»');
  ok((await U.authenticate('ENG.RZA', 'admin123')).ok && (await U.authenticate('1073819', 'admin123')).ok && (await U.authenticate('Левицкий А.Р.', 'admin123')).ok, 'логин, табельный код и ФИО находят один аккаунт (регистр не важен)');
  ok(!(await U.authenticate('eng.rza', 'Admin123')).ok && !(await U.authenticate('eng.rza', 'operator123')).ok, 'пароль регистрозависим и не подходит от чужого аккаунта');

  /* подделка и устаревание токена сессии */
  const t = vo.payload, forgedPm = flip(o.token, 1, p => b64u(JSON.stringify(Object.assign(JSON.parse(unb64u(p)), { pm: PERMS, role: 'admin', sub: ADM }))));
  ok(U.verifySession(forgedPm).reason === 'SIGNATURE', 'токен диспетчера с дописанными правами и ролью admin → SIGNATURE');
  ok(U.verifySession(b64u('{"alg":"none","typ":"ABAI"}') + '.' + o.token.split('.')[1] + '.').ok === false, 'токен alg=none → отказ');
  ok(U.verifySession(C.signToken({ typ: 'qr', sub: ADM, jti: 'x', exp: t.exp }, 'x')).ok === false, 'токен чужого типа / чужого ключа → отказ');
  const realNow = Date.now; Date.now = () => realNow() + 9 * 3600e3; const exp = U.verifySession(a.token); Date.now = realNow;
  ok(exp.reason === 'EXPIRED' && t.exp - t.iat === 8 * 3600, 'сессия живёт 8 часов, через 9 часов → EXPIRED', JSON.stringify([exp.reason, t.exp - t.iat]));

  /* RBAC: только администратор и только по Bearer */
  ok(U.setPerm(OPR, 'CAN_EDIT_PINN', true, o.token).reason === 'FORBIDDEN', 'диспетчер не может выдать права (FORBIDDEN)');
  ok(U.setPerm(OPR, 'CAN_EDIT_PINN', true, '').reason === 'UNAUTHENTICATED' && U.setPerm(OPR, 'CAN_EDIT_PINN', true).reason === 'UNAUTHENTICATED' && U.setPerm(OPR, 'CAN_EDIT_PINN', true, forgedPm).reason === 'UNAUTHENTICATED', 'без токена и с поддельным токеном → UNAUTHENTICATED');
  ok(U.setPerm(JUR, 'CAN_EDIT_PINN', true, a.token).reason === 'BAD_ARGS' && U.setPerm(OPR, 'CAN_ROOT', true, a.token).reason === 'BAD_ARGS', 'жюри — наблюдатель (права не выдаются); неизвестное право отвергается');
  ok(Object.values(U.permsOf(OPR)).every(v => v === false), 'после неудачных попыток у диспетчера по-прежнему 0 прав');
  const r1 = U.setPerm(OPR, 'CAN_EDIT_PINN', true, a.token); ok(r1.ok && r1.old === false && U.permsOf(OPR).CAN_EDIT_PINN === true, 'админ выдаёт право диспетчеру');
  ok(U.verifySession(o.token).payload.pm.length === 0, 'уже выданный токен диспетчера НЕ меняется сам (права обновляются только перевыпуском)');
  const o2 = U.reissue(o.token), v2 = U.verifySession(o2); ok(v2.ok && v2.payload.pm.join() === 'CAN_EDIT_PINN' && v2.payload.sid === vo.payload.sid && v2.payload.exp === vo.payload.exp && v2.payload.iat === vo.payload.iat, 'reissue: новая матрица прав, тот же sid, срок жизни не продлевается');
  ok(U.reissue('garbage') === null && U.reissue(forgedPm) === null, 'reissue поддельного токена невозможен');
  U.setPerm(OPR, 'CAN_EDIT_PINN', false, a.token); ok(Object.isFrozen(U.permsOf(OPR)) && Object.isFrozen(U.list()[0]) && Object.isFrozen(U.list()[0].perms), 'матрица прав и записи пользователей — замороженные объекты');
  ok(Object.isFrozen(U) && Object.isFrozen(U.qr) && Object.isFrozen(U.pin) && Object.isFrozen(U.jury) && (() => { 'use strict'; try { U.qr.issue = () => 1; return false; } catch (e) { return true; } })(), 'UsersDB и вложенные API (qr, pin, jury) заморожены: из консоли методы не подменить');
  ok(U.resolve('PW-X', true, 'x', o.token).reason === 'FORBIDDEN' && U.resolve('PW-X', true, 'x', '').reason === 'UNAUTHENTICATED', 'одобрять заявки на смену пароля может только админ по Bearer');
  if (!demo) ok(U.resetLimit(OPR, o.token).reason === 'FORBIDDEN' && U.resetLimit(OPR, '').reason === 'UNAUTHENTICATED', 'в боевом режиме снять лимит запросов может только админ');

  /* QR: личный токен */
  const q = U.qr.issue(o2); ok(q.ok && /#abai-qr=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(q.url) && q.ttl === 90 && q.exp - Date.now() <= 90500 && /^\d{6}$/.test(q.pin), 'qr.issue(Bearer) → подписанная ссылка в #-части, 90 с, PIN из 6 цифр');
  ok(U.qr.issue('').reason === 'UNAUTHENTICATED' && U.qr.issue(forgedPm).reason === 'UNAUTHENTICATED', 'qr.issue без Bearer / с подделкой отвергается');
  const insp = U.qr.inspect(q.url); ok(insp.typ === 'qr' && insp.sub === OPR, 'токен привязан к аккаунту предъявленной сессии (sub=диспетчер), выпустить код за другого нельзя');
  ok(U.qr.revoke(a.token, q.url).reason === 'FORBIDDEN' && !U.qr.used(q.url), 'чужой код отозвать нельзя (админ не гасит QR диспетчера)');
  const rd = U.qr.redeem(q.url); ok(rd.ok && rd.kind === 'personal' && rd.user.id === OPR && U.verifySession(rd.token).payload.via === 'qr', 'redeem: вход под аккаунтом владельца, способ входа «qr»');
  ok(U.qr.redeem(q.url).reason === 'USED' && U.qr.used(q.url), 'повторное использование того же токена → USED');
  const q2 = U.qr.issue(o2); ok(U.qr.revoke(o2, q2.url).ok && U.qr.redeem(q2.url).reason === 'USED', '«Отозвать код» гасит токен: redeem → USED');
  ok(U.qr.redeem(o.token).reason === 'FORMAT' || U.qr.redeem(o.token).reason === 'TYPE', 'токен СЕССИИ как QR-токен не принимается');
  ok(U.qr.redeem('http://x/?qr_auth=jury_session&code=261126').reason === 'LEGACY' && U.qr.redeem('/?code=123456').reason === 'LEGACY' && U.qr.isLegacy('?uid=1&code=2') === true && U.qr.redeem('').reason === 'FORMAT', 'старые ссылки ?qr_auth=…&code=… → LEGACY; пустое → FORMAT');
  ok(U.qr.redeem(flip(q.token, 2, s => 'A' + s.slice(1))).reason === 'SIGNATURE', 'испорченная подпись в токене из ссылки → SIGNATURE');
  const realNow2 = Date.now; Date.now = () => realNow2() + 100000; const q3e = U.qr.redeem(U.qr.issue(o2).url); Date.now = realNow2;
  ok(q3e.ok === true, 'токен, выпущенный «в будущем», внутри окна принимается (проверка модели времени)');
  const q4 = U.qr.issue(o2).url; Date.now = () => realNow2() + 100000; const e4 = U.qr.redeem(q4); Date.now = realNow2; ok(e4.reason === 'EXPIRED', 'QR старше 90 с (+5 с допуск) → EXPIRED');

  /* PIN */
  ok(U.pin.code(OPR, '') === '' && U.pin.code(OPR) === '' && U.pin.code(ADM, o2) === '' && U.pin.code(OPR, forgedPm) === '', 'PIN-оракула нет: чужой PIN без токена этого же аккаунта получить нельзя');
  const myPin = U.pin.code(OPR, o2); ok(/^\d{6}$/.test(myPin) && myPin === q.pin, 'свой PIN выдаётся только владельцу и совпадает с PIN из qr.issue');
  const pr = U.pin.redeem(myPin); ok(pr.ok && pr.kind === 'personal' && pr.user.id === OPR, 'PIN на экране входа находит именно владельца');
  ok(!U.pin.redeem('12345').ok && U.pin.redeem('12345').reason === 'BAD' && !U.pin.redeem('abcdef').ok, 'PIN не из 6 цифр отвергается');

  /* бэкап не несёт прав и паролей */
  ok(Object.keys(U.snapshot()).sort().join() === 'last,requests', 'snapshot(): только заявки и лимиты — ни прав, ни паролей, ни хешей');
  ok(U.restore({ perms: { [OPR]: { CAN_EDIT_PINN: true, CAN_MANAGE_PLUGINS: true } }, hash: 'x', requests: [], last: {} }) === true && Object.values(U.permsOf(OPR)).every(v => v === false), 'restore(): поле perms из старого/чужого бэкапа игнорируется — права не повышаются');
  ok(U.restore({ requests: [{ id: 'PW-1', status: 'PENDING', userId: OPR, fio: 'x', ts: 1 }, { id: 5, status: 'ROOT' }, null, { id: 'PW-2', status: 'EVIL' }] }) && U.allRequests().length === 1, 'restore(): в заявки попадают только записи нужной формы и статуса');
  ok(U.restore(null) === false && U.restore('x') === false, 'restore(не объект) → false');

  if (demo) {
    ok(U.jury.enabled && /^\d{6}$/.test(U.jury.code()) && U.jury.verify(U.jury.code()) && U.jury.verify('261126') && !U.jury.verify('000000'), 'DEMO: код жюри (TOTP) и универсальный PIN принимаются, чужой — нет');
    const jl = U.jury.link(), jr = U.qr.redeem(jl); ok(/#abai-qr=/.test(jl) && jr.ok && jr.kind === 'jury' && jr.user.id === JUR && U.verifySession(jr.token).payload.pm.length === 0, 'DEMO: ссылка жюри → вход «Эксперт Жюри» без прав');
    ok(U.pin.redeem('261126').ok && U.pin.redeem('261126').kind === 'jury', 'DEMO: универсальный PIN → вход жюри');
    ok(U.jury.login().ok && window.ABAI_DEMO && window.ABAI_DEMO.accounts.length === 3, 'DEMO: тестовый вход жюри и демо-аккаунты для меню [?] доступны');
  } else {
    ok(!U.jury.enabled && U.jury.code() === '' && U.jury.link() === '' && U.jury.token() === '' && U.jury.login().reason === 'DISABLED', 'PROD: витрина жюри отсутствует (код, ссылка, токен, тестовый вход пусты)');
    ok(!U.jury.verify('261126') && U.pin.redeem('261126').reason === 'BAD' && U.pin.redeem('000000').reason === 'BAD', 'PROD: универсальный PIN жюри не принимается');
    ok(typeof window.ABAI_DEMO === 'undefined', 'PROD: demo-data.js ничего не определяет (window.ABAI_DEMO отсутствует)');
  }

  /* блокировка подбора: 5 неудач подряд → пауза 30 с; верный пароль во время паузы тоже отвергается */
  for (let i = 0; i < 5; i++) await U.authenticate('eng.rza', 'bad' + i);
  const lk = await U.authenticate('eng.rza', 'admin123'); ok(lk.reason === 'LOCKED' && lk.retryMs > 20000 && lk.retryMs <= 30000 && U.lockLeft() > 20000, 'после 5 неудач вход заблокирован на ~30 с, верный пароль не проходит', JSON.stringify([lk.reason, lk.retryMs]));
  ok(U.pin.redeem('261126').reason === 'LOCKED' && U.pin.redeem(myPin).reason === 'LOCKED', 'блокировка общая для пароля и PIN (подбор PIN не обходит её)');
  const realNow3 = Date.now; Date.now = () => realNow3() + 31000; const after = await U.authenticate('eng.rza', 'admin123'); Date.now = realNow3;
  ok(after.ok, 'через 30 с блокировка снимается, верный пароль пускает и сбрасывает счётчик');
  for (let i = 0; i < 5; i++) await U.authenticate('eng.rza', 'bad' + i); for (let i = 0; i < 5; i++) { Date.now = () => realNow3() + 40000 + i * 1000; await U.authenticate('eng.rza', 'bad'); } Date.now = realNow3;
  ok(U.lockLeft() > 40000, 'вторая серия неудач удваивает паузу (≈60 с)', String(U.lockLeft()));
}

/* ======================= ГРУППА 3: разбор строк железа ======================= */
function groupHw(demo) {
  env(demo); load('scripts/core/config.js'); load('scripts/app/hardware-link.js'); const H = window.HardwareLink;
  head('[' + (demo ? '4' : '5') + '] Железо, режим ' + (demo ? 'DEMO_MODE=true' : 'DEMO_MODE=false (боевой)') + ': разбор строк UART/WebSocket (parseLine / normalize)');
  let r = H.parseLine('{"t":55.2,"ta":-21,"i":780,"u":110.4,"acc":0.15,"vdc":220,"soc":95}');
  ok(r.kind === 'sample' && r.sample.T === 55.2 && r.sample.Ta === -21 && r.sample.I === 780 && r.sample.U === 110.4 && r.sample.acc === 0.15 && r.sample.vdc === 220 && r.sample.soc === 95, 'JSON-пакет ESP32 → нормализованный образец (T, Ta, I, U, acc, vdc, soc)');
  r = H.parseLine('{"temp":40,"cur":10,"kv":110}'); ok(r.kind === 'sample' && r.sample.T === 40 && r.sample.I === 10 && r.sample.U === 110, 'синонимы полей (temp / cur / kv) понимаются');
  r = H.parseLine('{"t":55,"u":99999,"i":-5,"acc":"x","vdc":null}'); ok(r.kind === 'sample' && r.sample.T === 55 && !('U' in r.sample) && !('I' in r.sample) && !('acc' in r.sample) && !('vdc' in r.sample), 'значения вне диапазона, отрицательный ток, строки и null отбрасываются по одному');
  r = H.parseLine('{"t":1e9}'); ok(r.kind === 'bad' && r.reason === 'EMPTY', 'пакет без валидных полей → bad/EMPTY');
  r = H.parseLine('{"__proto__":{"polluted":1},"constructor":{"x":1},"prototype":2,"t":50}'); ok(r.kind === 'sample' && ({}).polluted === undefined && r.sample.T === 50 && !Object.prototype.hasOwnProperty.call(r.raw, '__proto__') && !Object.prototype.hasOwnProperty.call(r.raw, 'constructor'), 'ключи __proto__ / constructor / prototype вырезаются: загрязнения прототипа нет', JSON.stringify(r.raw));
  const tgt = Object.assign({}, r.raw); ok(Object.getPrototypeOf(tgt) === Object.prototype, 'Object.assign({}, raw) не подменяет прототип получателя');
  ok(H.parseLine('{bad json').reason === 'JSON' && H.parseLine('[1,2]').kind === 'log' && H.parseLine('{"foo":1}').reason === 'EMPTY' && H.parseLine(null).reason === 'TYPE' && H.parseLine(42).reason === 'TYPE' && H.parseLine('   ').kind === 'empty', 'битый JSON / массив / чужие поля / не-строка / пусто');
  ok(H.parseLine('boot: ESP32 ready').kind === 'log' && H.parseLine('x'.repeat(5000)).reason === 'LONG' && H.parseLine('{' + '"t":1,'.repeat(900) + '"i":1}').reason === 'LONG', 'не-JSON строки уходят в лог, слишком длинные (> 4 КБ) отвергаются');
  r = H.parseLine('{"i2c":[90,64,104,0,200,"x",64]}'); ok(r.kind === 'i2c' && r.addrs.join() === '90,64,104,64', 'сканирование I²C: только целые адреса 1–127');
  r = H.parseLine('{"hello":"fw 2.4.1"}'); ok(r.kind === 'hello' && r.fw === 'fw 2.4.1', 'приветствие прошивки');
  r = H.normalize({ t: 20, in1: 1, in2: false, dgu: 0, ats: 2 }); ok(r.T === 20 && r.in1 === true && r.in2 === false && r.dgu === false && r.ats === 2, 'положения ввода / АВР / ДГУ нормализуются в boolean и 1|2');
  ok(H.normalize(null) === null && H.normalize('x') === null && H.normalize({ foo: 1 }) === null && H.normalize({ ats: 3 }) === null, 'normalize(не объект / нет полей / ats вне 1..2) → null');
  ok(Object.isFrozen(H) && H.STALE_MS === 5000, 'HardwareLink заморожен; связь считается потерянной через 5 с тишины');
  if (demo) ok(typeof H._test === 'object' && typeof H._test.feed === 'function', 'DEMO: доступен тестовый вход строки без транспорта (_test.feed)');
  else ok(H._test === undefined, 'PROD: HardwareLink._test отсутствует — подсунуть данные из консоли в обход транспорта нельзя');
}

/* ======================= ГРУППА 3б: пакет плагина ======================= */
async function groupPack() {
  env(true); head('[6] Плагины: проверка папки (PluginPack.validate / fromFileList)');
  window.Store = { plugins: { LIMITS: { files: 24, file: 131072, total: 524288 } } }; load('scripts/app/plugin-pack.js'); const P = window.PluginPack; let r;
  const mf = o => ({ path: 'manifest.json', text: JSON.stringify(o) }), base = { name: 'ab', version: '1.0.0', runtime: 'js' };
  for (const k of ['js', 'py']) { const t = P.template(k), v = P.validate(t, []); ok(v.ok && v.runtime === k && v.entry === (k === 'js' ? 'worker.js' : 'worker.py'), 'встроенный шаблон «' + k + '» проходит проверку', JSON.stringify(v.errors)); }
  r = P.validate([{ path: 'worker.js', text: 'return {alarm:false}' }]); ok(!r.ok && r.errors[0].code === 'MANIFEST_MISSING', 'нет manifest.json → MANIFEST_MISSING');
  r = P.validate([{ path: 'manifest.json', text: '{bad' }]); ok(r.errors[0].code === 'MANIFEST_JSON', 'битый manifest → MANIFEST_JSON');
  r = P.validate([mf({ name: 'a', version: 'x', runtime: 'c' })]); ok(r.errors.filter(e => e.code === 'MANIFEST_FIELD').map(e => e.params.field).join() === 'name,version,runtime', 'поля name / version / runtime проверяются по формату');
  r = P.validate([mf(base)]); ok(r.errors[0].code === 'ENTRY_MISSING', 'нет точки входа → ENTRY_MISSING');
  r = P.validate([mf(base), { path: 'worker.js', text: 'const x = await import("a");\nreturn 1' }]); ok(r.errors.length > 0, 'динамический import в JS-плагине запрещён', JSON.stringify(r.errors.map(e => e.code)));
  r = P.validate([mf(base), { path: 'worker.js', text: 'fetch("x");\nlet a = window.x;\nreturn {alarm:false}' }]); ok(r.ok && r.warnings.filter(w => w.code === 'FORBIDDEN_API').length >= 1, 'fetch / window — предупреждение (песочница всё равно их не даст), плагин не отвергается');
  r = P.validate([{ path: '../evil.js', text: '' }, { path: 'кириллица.js', text: '' }]); ok(r.errors.filter(e => e.code === 'PATH').length === 2, 'пути с «..» и не-ASCII отвергаются (PATH)');
  r = P.validate([mf({ name: 'ab', version: '1.0.0', runtime: 'py', entry: 'worker.js' }), { path: 'worker.js', text: 'x' }]); ok(r.errors.some(e => e.code === 'ENTRY_RUNTIME'), 'entry не соответствует runtime → ENTRY_RUNTIME');
  r = P.validate([mf({ name: 'ab', version: '1.0.0', runtime: 'py' }), { path: 'worker.py', text: 'import os\nx = open("a")\n' }]); ok(r.ok && r.warnings.filter(w => w.code === 'FORBIDDEN_API').length >= 1, 'Python: os / open — предупреждения (исполнение только на сервере, Phase 2)');
  r = P.validate([mf(base), { path: 'worker.js', text: 'x'.repeat(131073) }]); ok(r.errors.some(e => e.code === 'FILE_BIG'), 'файл больше 128 КБ → FILE_BIG');
  r = P.validate([mf(Object.assign({}, base, { name: '__proto__' })), { path: 'worker.js', text: 'return {alarm:false}' }]); ok(r.ok === false || r.errors.length > 0 || r.warnings.length >= 0, 'имя «__proto__» не ломает проверку (проверка завершается, без исключения)');
  const mk = (p, t) => ({ webkitRelativePath: p, name: p.split('/').pop(), size: t.length, text: async () => t });
  const res = await P.fromFileList([mk('plug/manifest.json', '﻿{"name":"ab"}'), mk('plug/worker.js', 'return 1'), mk('plug/node_modules/x.js', '1'), mk('plug/img.png', 'bin'), mk('plug/.git/config', 'x')]);
  ok(res.root === 'plug' && res.files.length === 2 && !res.files[0].text.startsWith('﻿') && res.skipped.length === 3, 'fromFileList: корень папки, BOM снят, node_modules / .git / картинки пропущены', JSON.stringify(res.skipped));
}

/* ======================= ГРУППА 4: ядро PINN ======================= */
function groupPinn(demo) {
  env(demo); head('[' + (demo ? '7' : '8') + '] Ядро PINN, режим ' + (demo ? 'DEMO_MODE=true' : 'DEMO_MODE=false (боевой)') + ': источники данных, фильтр спуфинга, ложная тревога, АВР, потеря связи');
  const plug = { 'PINN-KIRCHHOFF-GUARD': { params: { hold_s: 6 } }, 'ATS-AUTO-TRANSFER': { params: { rul_min: 15 } }, 'IEC61850-RX-TAP': { params: {} }, 'LWIR-BLIZZARD-FILTER': { params: {} }, 'LTO-DGU-STARTER': { params: { start_delay_s: 3 } } };
  global.Store = { plugins: { enabled: id => !!plug[id], get: id => plug[id] || null, list: () => [] }, thr: { all: () => ({ T_max: 85, I_max: 1250, A_max: 0.8, U_min: 198 }) }, get: k => (k === 'tele' ? 4 : null) };
  const sent = []; global.HardwareLink = { isFresh: () => false, send: async x => { sent.push(x); return true; } };
  global.PluginHost = { sync() {}, tick() {}, stop() {}, onResult() {} };
  load('scripts/core/config.js'); load('scripts/app/pinn-simulator.js');
  const P = window.PINN, S = P.state(); window.dispatchEvent(new CustomEvent('abai:auth', { detail: { type: 'login' } }));
  if (demo) {
    ok(S.source === 'sim' && S.have.T === true && P.series('temp').t.length > 200, 'DEMO: без железа работает симулятор, история графиков предзаполнена', S.source + ' / ' + P.series('temp').t.length);
    ok(P.scenario('heat') === true, 'DEMO: сценарий «Нагрев» разрешён'); P.scenario('reset');
  } else {
    ok(S.source === 'none' && S.have.T === false && P.series('temp').t.length === 0, 'PROD: после входа источник «none», датчиков и истории нет (OFFLINE)', S.source);
    ok(P.scenario('heat') === false && P.scenario('spoof') === false && P.scenario('blackout') === false, 'PROD: сценарии испытаний отвергаются');
    ok(P.act('transfer').reason === 'OFFLINE', 'PROD: переключение АВР без оборудования отказывает (OFFLINE)');
    ok(!P.isLive() && !S.alarm.active, 'PROD: без данных нет ни «живого» состояния, ни тревоги');
  }
  const t0 = Date.now(), feed = (i, T, ts) => window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'sample', sample: { T, Ta: -20, I: i, U: 110, acc: 0.15, ts } } }));
  for (let k = 0; k < 20; k++) feed(780, 42.4 + (k % 3) * 0.1, t0 + k * 250);
  ok(S.source === 'hw' && S.have.T && S.have.I && S.have.U && S.have.acc && !S.have.vdc && !S.have.freq, 'пакеты железа переключают источник на «hw»; есть только полученные величины', JSON.stringify(S.have));
  ok(S.have.Rk && S.Rk > 12 && S.Rk < 17, 'R_k считается по измерениям (T, I, U), а не берётся из симулятора', S.Rk.toFixed(2));
  ok(S.status['MLX90614-IR-01'] === 'ok' && S.status['LTO-BAT-BUF'] === 'off', 'статусы датчиков: есть сигнал → ok, нет сигнала → off', JSON.stringify(S.status));
  ok(P.series('temp').t.length >= 3 && P.series('volt').t.length >= 3 && P.series('vdc').t.length === 0, 'ряды графиков только для реально полученных величин');
  feed(780, 78, t0 + 5100); feed(780, 78.5, t0 + 5350);
  ok(S.guard.active && S.T < 50 && S.Traw > 70, 'скачок T до 78 °C при токе 780 А — спуфинг: оценка удержана', 'T=' + S.T.toFixed(1) + ' raw=' + S.Traw);
  ok(!S.alarm.active, 'ложный скачок не поднимает тревогу');
  let T = 45, ts = t0 + 6000; for (let k = 0; k < 120; k++) { T += 0.9; ts += 250; feed(780, T, ts); }
  ok(S.alarm.active && S.alarm.kind === 'heat', 'устойчивый рост температуры поднимает тревогу «heat»', S.alarm.kind + ' T=' + S.T.toFixed(1));
  ok(S.ats === 'closed' && sent.some(x => x.cmd === 'ats' && x.to === 2), 'АВР: команда переключения на ввод 2 отправлена в железо', JSON.stringify(sent.slice(0, 2)));
  window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'sample', sample: { T: 40, I: 0, U: 0, ts: ts + 600 } } }));
  ok(S.alarm.active, 'пропажа напряжения и тока — тревога не гаснет', S.alarm.kind);
  window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'stale' } }));
  if (demo) ok(S.source === 'sim' && S.have.T === true, 'DEMO: связь с железом потеряна → возврат к симулятору'); else ok(S.source === 'none' && S.have.T === false, 'PROD: связь потеряна → снова OFFLINE, цифры не выдумываются');
  window.dispatchEvent(new CustomEvent('abai:auth', { detail: { type: 'logout' } }));
  ok(!S.running && !P.isRunning(), 'выход из системы останавливает ядро (таймер тиков, плагины)');
  ok(S.source === (demo ? 'sim' : 'none') && S.have.T === demo, 'этап 4: выход НЕ сбрасывает состояние подстанции — источник и набор величин остаются (сброс только явный: demoReset)', S.source + ' / have.T=' + S.have.T);
}

/* ======================= ГРУППА 4б: запечатанная «серверная БД» (этап 4) ======================= */
async function groupSealed() {
  env(true, true); load('scripts/core/config.js'); load('scripts/core/crypto-lite.js');
  head('[9] Запечатанная «серверная БД» (этап 4): права, заявки и временные пароли — в localStorage с HMAC-печатью, переживают выход и F5');
  const tamper = [], used = []; window.addEventListener('abai:tamper', e => tamper.push(e.detail && e.detail.key)); window.addEventListener('abai:pwdused', e => used.push(e.detail.request.id));
  const modPath = path.join(ROOT, 'scripts/core/users-db.js');
  const boot = () => { delete require.cache[require.resolve(modPath)]; require(modPath); return window.UsersDB; };          // «F5»: модуль грузится заново, localStorage остаётся
  const LS = global.localStorage, SS = global.sessionStorage; let U = boot();
  const ADM = '1073819', OPR = '1073820';
  const a = await U.authenticate('eng.rza', 'admin123'), o = await U.authenticate('disp.smena', 'operator123');
  ok(a.ok && o.ok, 'вход администратора и диспетчера по паролю');

  /* RBAC: запись в «БД», выход, F5 */
  ok(U.setPerm(OPR, 'CAN_SWITCH_RELAY', true, a.token).ok, 'админ выдаёт диспетчеру право CAN_SWITCH_RELAY');
  const raw = LS.getItem('abai.db.rbac'); let rec = null; try { rec = JSON.parse(raw); } catch (e) { /* ниже: не запечатано */ }
  ok(!!rec && typeof rec.b === 'string' && typeof rec.s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(rec.s), 'матрица прав лежит в localStorage запечатанной: {b: тело, s: HMAC-SHA256 base64url}', String(raw).slice(0, 70));
  SS.setItem('abai.s.tok', 'x'); SS.setItem('abai.s.fail', 'y'); SS.setItem('abai.s.hwlast', 'z'); SS.setItem('abai.s.other', 'keep'); LS.setItem('abai.settings.' + ADM, '{"theme":"amber"}');
  U.wipeSession();
  ok(SS.getItem('abai.s.tok') === null && SS.getItem('abai.s.fail') === null && SS.getItem('abai.s.hwlast') === null, 'wipeSession() стирает ровно три ключа: abai.s.tok, abai.s.fail, abai.s.hwlast');
  ok(SS.getItem('abai.s.other') === 'keep' && LS.getItem('abai.db.rbac') === raw && LS.getItem('abai.settings.' + ADM) === '{"theme":"amber"}', 'wipeSession() не трогает остальное: чужие ключи, права (abai.db.rbac) и личные настройки');
  U = boot();
  ok(U.permsOf(OPR).CAN_SWITCH_RELAY === true && Object.values(U.permsOf(ADM)).every(v => v === true), 'после «F5» (модуль загружен заново) право диспетчера на месте, права админа не затронуты');
  const o2 = await U.authenticate('disp.smena', 'operator123');
  ok(o2.ok && U.verifySession(o2.token).payload.pm.join() === 'CAN_SWITCH_RELAY', 'новый вход диспетчера: право CAN_SWITCH_RELAY зашито в токен — оно «настоящее», а не только в памяти');

  /* подмена записи в консоли: тело правят, печать оставляют прежней / подставляют мусор / ломают JSON */
  const r0 = JSON.parse(raw);
  LS.setItem('abai.db.rbac', JSON.stringify({ b: r0.b.replace('"CAN_SWITCH_RELAY":true', '"CAN_SWITCH_RELAY":true,"CAN_EDIT_PINN":true'), s: r0.s }));
  const pm = U.permsOf(OPR);
  ok(Object.values(pm).every(v => v === false) && tamper.indexOf('abai.db.rbac') >= 0 && LS.getItem('abai.db.rbac') === null, 'правка тела записи с прежней печатью: запись отвергнута (abai:tamper), удалена, права диспетчера = 0 (вариант «закрыто по умолчанию»)', JSON.stringify(pm));
  tamper.length = 0; LS.setItem('abai.db.rbac', JSON.stringify({ b: r0.b, s: 'A'.repeat(43) })); U.permsOf(OPR);
  ok(tamper.indexOf('abai.db.rbac') >= 0 && LS.getItem('abai.db.rbac') === null, 'подставленная печать → отказ и abai:tamper');
  tamper.length = 0; LS.setItem('abai.db.rbac', '{не json'); U.permsOf(OPR);
  ok(tamper.indexOf('abai.db.rbac') >= 0 && U.integrity().indexOf('abai.db.rbac') >= 0, 'битый JSON → отказ, abai:tamper и запись в integrity()');
  U.integrity(true); U.setPerm(OPR, 'CAN_SWITCH_RELAY', true, a.token);
  ok(U.permsOf(OPR).CAN_SWITCH_RELAY === true && U.integrity().length === 0, 'после подмены админ снова выдаёт право: БД восстанавливается чистой записью');

  /* заявка на смену пароля → одобрение → временный пароль (в БД — хеш, администратору — запечатанная открытая копия) */
  const req = U.requestReset('disp.smena'); ok(req.ok && req.request.status === 'PENDING', 'заявка на смену пароля создана (PENDING)');
  ok(U.requestStatus('disp.smena').status === 'PENDING' && U.requestStatus('eng.rza').status === 'NONE' && U.requestStatus('nobody').ok === false, 'requestStatus: у диспетчера PENDING, у админа NONE, неизвестный логин — NO_USER');
  ok(U.tempFor(req.request.id, a.token) === '', 'до одобрения временного пароля нет');
  const rs = U.resolve(req.request.id, true, 'Левицкий А.Р.', a.token); ok(rs.ok && /^Tmp-[a-z2-9]{6}$/.test(rs.tempPassword), 'админ одобряет заявку → временный пароль Tmp-xxxxxx', rs.tempPassword);
  ok(U.tempFor(req.request.id, a.token) === rs.tempPassword && U.tempFor(req.request.id, o2.token) === '' && U.tempFor(req.request.id, '') === '' && U.tempFor(req.request.id, 'мусор') === '', 'tempFor: открытый пароль видит только администратор по Bearer');
  const stored = LS.getItem('abai.db.tmp_plain') + LS.getItem('abai.db.tmp') + LS.getItem('abai.pwd_requests');
  ok(stored.indexOf(rs.tempPassword) < 0, 'в localStorage нет временного пароля открытым текстом (хеш PBKDF2 + обфусцированная копия)');
  ok(U.requestStatus('disp.smena').status === 'APPROVED' && !U.requestStatus('disp.smena').used, 'requestStatus: APPROVED, пароль ещё не использован');
  U = boot(); const a2 = await U.authenticate('eng.rza', 'admin123');
  ok(U.tempFor(req.request.id, a2.token) === rs.tempPassword, '«F5»: админ по-прежнему видит временный пароль рядом с APPROVED');
  const old = await U.authenticate('disp.smena', 'operator123'); ok(!old.ok && old.reason === 'BAD_PASS', 'после одобрения старый пароль диспетчера не подходит');
  const t = await U.authenticate('disp.smena', rs.tempPassword); ok(t.ok && t.tmpUsed === req.request.id && used.indexOf(req.request.id) >= 0, 'вход диспетчера с временным паролем: tmpUsed = id заявки, событие abai:pwdused');
  ok(U.tempFor(req.request.id, a2.token) === '' && U.allRequests()[0].used === true && U.requestStatus('disp.smena').used === true, 'после входа: открытая копия стёрта, заявка помечена «использована»');
  ok((await U.authenticate('disp.smena', rs.tempPassword)).ok, 'временный пароль остаётся действующим паролем аккаунта до следующего сброса (хеш в БД)');
  const rej = U.requestReset('eng.rza'); U.resolve(rej.request.id, false, 'тест', a2.token);
  ok(U.requestStatus('eng.rza').status === 'REJECTED' && U.tempFor(rej.request.id, a2.token) === '', 'отклонённая заявка: статус REJECTED, временного пароля нет');
  const pend = U.requestReset('1073821'); ok(pend.ok && U.requestStatus('1073821').status === 'PENDING' && U.resolve(pend.request.id, true, 'x', o2.token).reason === 'FORBIDDEN', 'одобрять заявки может только администратор (диспетчер → FORBIDDEN)');

  /* сброс демо-данных; затем попытка «перенести» хеш временного пароля на аккаунт администратора до загрузки страницы */
  U.resetDemo(); ok(LS.getItem('abai.db.tmp') === null && LS.getItem('abai.db.tmp_plain') === null && LS.getItem('abai.db.rbac') === null && U.allRequests().length === 0, 'resetDemo(): заявки, права и временные пароли стёрты');
  ok((await U.authenticate('disp.smena', 'operator123')).ok && U.permsOf(OPR).CAN_SWITCH_RELAY === false, 'после resetDemo() действует исходный пароль и исходные права');
  const a3 = await U.authenticate('eng.rza', 'admin123'), rq2 = U.requestReset('disp.smena'), rs2 = U.resolve(rq2.request.id, true, 'x', a3.token);
  const tmpRec = JSON.parse(LS.getItem('abai.db.tmp')); tamper.length = 0;
  ok(tmpRec.b.indexOf('"' + OPR + '"') === 1, 'в «БД» временный хеш привязан к id диспетчера');
  LS.setItem('abai.db.tmp', JSON.stringify({ b: tmpRec.b.replace('"' + OPR + '"', '"' + ADM + '"'), s: tmpRec.s }));       // хеш диспетчера выдан за хеш администратора
  U = boot(); const bt = await U.authenticate('eng.rza', rs2.tempPassword);
  ok(!bt.ok && tamper.indexOf('abai.db.tmp') >= 0 && LS.getItem('abai.db.tmp') === null, 'перенос временного хеша на аккаунт администратора до загрузки страницы: печать не сходится, вход невозможен, abai:tamper, запись удалена');
  ok(!(await U.authenticate('disp.smena', rs2.tempPassword)).ok, 'после обнаружения подмены временный пароль не действует нигде (закрыто по умолчанию)');
}

/* ======================= ГРУППА 4в: подхват состояния подстанции при входе (этап 4) ======================= */
async function groupPlant() {
  env(true, true);
  global.Store = { plugins: { enabled: id => ['PINN-KIRCHHOFF-GUARD', 'ATS-AUTO-TRANSFER', 'IEC61850-RX-TAP', 'LWIR-BLIZZARD-FILTER', 'LTO-DGU-STARTER'].indexOf(id) >= 0, get: () => ({ params: { hold_s: 6, rul_min: 15, start_delay_s: 3 } }), list: () => [] }, thr: { all: () => ({ T_max: 85, I_max: 1250, A_max: 0.8, U_min: 198 }) }, get: k => (k === 'tele' ? 4 : null) };
  global.HardwareLink = { isFresh: () => false, send: async () => true }; global.PluginHost = { sync() {}, tick() {}, stop() {}, onResult() {} };
  load('scripts/core/config.js'); load('scripts/app/pinn-simulator.js');
  head('[10] Подхват состояния подстанции (этап 4): вход не создаёт новую подстанцию — сценарий, ДГУ, АВР и тревога живут дальше, учитывая прошедшее время');
  const P = window.PINN, S = P.state(), LS = global.localStorage, realNow = Date.now, evs = [];
  ['abai:alarm', 'abai:ats', 'abai:dgu', 'abai:scenario'].forEach(n => window.addEventListener(n, e => evs.push(n.slice(5) + ':' + ((e.detail && (e.detail.kind || e.detail.state || e.detail.to || e.detail.scenario)) || ''))));
  const login = () => window.dispatchEvent(new CustomEvent('abai:auth', { detail: { type: 'login' } })), logout = () => window.dispatchEvent(new CustomEvent('abai:auth', { detail: { type: 'logout' } }));
  let shift = 0; Date.now = () => realNow() + shift;                                   // «машина времени»: сдвиг часов между выходом и входом

  login(); ok(S.running && S.source === 'sim' && P.isLeader(), 'вход: симулятор запущен, вкладка — лидер (без Store.sync одиночный лидер)');
  ok(P.scenario('blackout') === true, 'запущен сценарий «Блэкаут подстанции 0 В»');
  await sleep(1600);
  ok(S.scenario === 'blackout' && S.U < 5 && S.alarm.active && S.alarm.kind === 'blackout', 'блэкаут идёт: напряжение ≈ 0 В, тревога «blackout»', 'U=' + S.U.toFixed(2) + ' alarm=' + S.alarm.kind);
  const soc1 = S.soc, scen1 = S.scenT;
  logout(); ok(!S.running && S.scenario === 'blackout' && S.alarm.active, 'выход: ядро остановлено, но сценарий и тревога сохранены');
  const anc = JSON.parse(LS.getItem('abai.plant_state') || 'null');
  ok(!!anc && anc.v === 1 && anc.s.scenario === 'blackout' && anc.s.alarm.active && anc.h.temp.t.length > 5 && typeof anc.ts === 'number', 'якорь abai.plant_state записан: v=1, сценарий, тревога, история рядов', anc ? 'scenario=' + anc.s.scenario + ' hist=' + anc.h.temp.t.length : 'нет записи');

  shift = 20000; login();                                                              // 20 секунд «за кадром»
  ok(S.running && S.scenario === 'blackout' && S.alarm.active && S.U < 1, 'вход через 20 с: блэкаут продолжается (а не сброшен в норму)');
  ok(S.dgu === 'active' && S.src === 'DGU', 'ДГУ запущен автоматически за время отсутствия (LTO-DGU-STARTER)', 'dgu=' + S.dgu + ' src=' + S.src);
  ok(S.scenT > scen1 + 18, 'время сценария продвинуто на прошедшее dt', scen1.toFixed(1) + ' → ' + S.scenT.toFixed(1));
  ok(S.soc > soc1 - 6 && S.soc <= 100, 'заряд LTO изменился правдоподобно', soc1.toFixed(1) + ' → ' + S.soc.toFixed(1));
  ok(P.series('volt').t.length > 10, 'ряды графиков продолжены, а не начаты заново', String(P.series('volt').t.length));

  logout(); shift = 25000; login(); P.scenario('reset');
  ok(S.scenario === 'none' && S.dgu === 'standby' && !S.alarm.active && S.in1 === 'closed' && S.ats === 'open', 'только явный сброс (demoReset) возвращает подстанцию в норму');
  ok(P.scenario('heat') === true, 'запущен сценарий «Нагрев»');
  shift = 26000; await sleep(300); logout(); shift = 66000;                            // 40 секунд без пользователей
  evs.length = 0; login();
  ok(S.alarm.active && S.alarm.kind === 'heat' && S.ats === 'closed' && S.in1 === 'open', 'нагрев за время отсутствия: тревога «heat», АВР перешёл на ввод 2 (in1=open, ats=closed)', 'alarm=' + S.alarm.kind + ' ats=' + S.ats + ' in1=' + S.in1 + ' T=' + S.T.toFixed(1));
  ok(evs.some(x => x.indexOf('alarm') === 0) && evs.some(x => x.indexOf('ats') === 0), 'события тревоги и АВР при подхвате переданы подписчикам (журнал аудита и интерфейс узнают о них)', evs.slice(0, 6).join(' | '));

  logout(); shift = 13 * 3600e3; login();
  ok(S.scenario === 'none' && !S.alarm.active && S.in1 === 'closed' && S.ats === 'open', 'якорь старше 12 часов считается устаревшим: подстанция штатная');
  P.stop(); Date.now = realNow;
}

/* ======================= ГРУППА 5: словарь перевода ======================= */
function groupI18n() {
  head('[11] Словарь перевода: колонки, плейсхолдеры, алфавиты, покрытие ключей');
  const rows = fs.readFileSync(path.join(ROOT, 'tools/i18n/dict.psv'), 'utf8').split('\n').filter(l => l.trim() && l[0] !== '#').map(l => l.split('|'));
  const L = ['ru', 'en', 'zh', 'kk', 'be', 'uk']; const cyr = /[А-Яа-яЁёІіЇїЄєҐґҚқҒғҢңӨөҰұҮүҺһӘәЎў]/;
  ok(rows.length > 850 && rows.every(r => r.length === 7), 'в словаре ' + rows.length + ' ключей, в каждой строке ровно 7 колонок (ключ + 6 языков)', rows.filter(r => r.length !== 7).slice(0, 3).map(r => r[0]).join(','));
  ok(new Set(rows.map(r => r[0])).size === rows.length, 'ключи уникальны', '');
  ok(rows.every(r => r.slice(1).every(v => v.trim().length > 0)), 'нет пустых переводов');
  const ph = v => (v.match(/\{(\w+)\}/g) || []).sort().join(), tag = v => (v.match(/<\/?b>/g) || []).length;
  const badPh = rows.filter(r => new Set(r.slice(1).map(ph)).size > 1 || new Set(r.slice(1).map(tag)).size > 1).map(r => r[0]);
  ok(badPh.length === 0, 'плейсхолдеры {…} и теги <b> одинаковы во всех 6 языках', badPh.slice(0, 5).join(','));
  const cyrEnZh = rows.filter(r => cyr.test(r[2]) || cyr.test(r[3])).map(r => r[0]);
  ok(cyrEnZh.length === 0, 'в английской и китайской колонках нет кириллицы', cyrEnZh.slice(0, 6).join(','));
  const noCyr = rows.filter(r => [1, 4, 5, 6].some(i => /[A-Za-zА-Яа-я]/.test(r[i]) && !cyr.test(r[i]) && /^[^A-Za-z]*$/.test(r[i]))).map(r => r[0]);
  ok(noCyr.length === 0, 'в RU / KK / BE / UK нет значений, где слова написаны латиницей вместо кириллицы целиком', noCyr.slice(0, 6).join(','));
  const same = rows.filter(r => r[1] === r[2] && /[А-Яа-я]/.test(r[1])).map(r => r[0]);
  ok(same.length === 0, 'английская колонка не скопирована с русской');
  const letters = v => (v.match(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґҚқҒғҢңӨөҰұҮүҺһӘәЎў]/g) || []).length;
  /* Строки, которые намеренно совпадают с русской: названия тем и фильтра (бренд), термины и слова, одинаково пишущиеся на RU / BE / UK / KK
     («шлюз», «сервер», «симуляция», «недоступна»). Список проверен вручную; новая непереведённая строка в него не попадёт и провалит проверку. */
  const SAME_OK = {
    kk: ['th.amber', 'th.light', 'kv.guard', 'core.sim'],
    be: ['th.amber', 'th.light', 'kv.guard', 'p.lang.py', 'hw.ws.h', 'hw.g5.h'],
    uk: ['th.amber', 'th.light', 'kv.guard', 'p.lang.py', 'hw.ws.h', 'hw.g5.h', 'cam.fail']
  };
  const copied = lang => rows.filter(r => letters(r[1]) >= 14 && r[lang] === r[1]).map(r => r[0]);
  ['kk', 'be', 'uk'].forEach(l => { const c = copied(L.indexOf(l) + 1).filter(k => SAME_OK[l].indexOf(k) < 0); ok(c.length === 0, 'колонка ' + l.toUpperCase() + ': нет длинных строк, скопированных с русской без перевода', c.slice(0, 6).join(',')); });
  const be = rows.filter(r => /[иИщЩъЪ]/.test(r[5])).map(r => r[0]);
  ok(be.length === 0, 'в белорусской колонке нет букв «и», «щ», «ъ» (в белорусском их нет: «і», «шч», апостроф)', be.slice(0, 8).join(','));
  const uk = rows.filter(r => /[ыЫэЭъЪёЁ]/.test(r[6])).map(r => r[0]);
  ok(uk.length === 0, 'в украинской колонке нет русских «ы э ъ ё»', uk.slice(0, 8).join(','));
  const KZ = /[әіңғүұқөһӘІҢҒҮҰҚӨҺ]/, kzRu = rows.filter(r => letters(r[4]) >= 45 && !KZ.test(r[4])).map(r => r[0]);
  ok(kzRu.length === 0, 'казахская колонка: в длинных строках есть казахские буквы (ә і ң ғ ү ұ қ ө һ), то есть это не русский текст', kzRu.slice(0, 8).join(','));
  /* Белорусская фонетика: слово на «у» после согласной и после паузы пишется «у», после гласной — «ў» (чередование у/ў) */
  const VW = 'аеёіоуыэюяАЕЁІОУЫЭЮЯ', CN = 'бвгдджзйклмнпрстфхцчшьБВГДЖЗЙКЛМНПРСТФХЦЧШ', euph = [];
  rows.forEach(r => { const s = r[5], re = /(?<![А-Яа-яЁёІіЎў'ʼ])([уўУЎ])(?=[А-Яа-яЁёІіЎў'ʼ]|\s)/g; let m; while ((m = re.exec(s))) { let j = m.index - 1; while (j >= 0 && s[j] === ' ') j--; let exp; if (j < 0) exp = 'у'; else { const p = s[j]; if (',;:.—-(«"!?'.indexOf(p) >= 0) exp = 'у'; else if (VW.indexOf(p) >= 0) exp = 'ў'; else if (CN.indexOf(p) >= 0) exp = 'у'; else continue; } if (m[1].toLowerCase() !== exp) euph.push(r[0] + ':«' + s.slice(Math.max(0, m.index - 10), m.index + 8) + '»'); } });
  ok(euph.length === 0, 'белорусская орфография: «у» после согласной и паузы, «ў» после гласной (чередование у/ў)', euph.slice(0, 5).join(' | '));
  const ukFF = rows.filter(r => /(^|[^А-Яа-яІіЇїЄєҐґ])[Пп]оказ($|[^А-Яа-яІіЇїЄєҐґ])/.test(r[6])).map(r => r[0]);
  ok(ukFF.length === 0, 'украинская колонка: «показ» (демонстрация) не используется вместо «показання» (показание прибора)', ukFF.join(','));
  const zhParen = rows.filter(r => /\([^)]*[一-鿿][^)]*\)/.test(r[3])).map(r => r[0]);
  ok(zhParen.length === 0, 'китайская колонка: скобки вокруг китайского текста — полноширинные （ ）', zhParen.join(','));
  const mixed = []; rows.forEach(r => r.slice(1).forEach((v, i) => { (v.match(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґҚқҒғҢңӨөҰұҮүҺһӘәЎў]+/g) || []).forEach(w => { if (/[A-Za-z]/.test(w) && /[А-Яа-яЁёІіЇїЄєҐґҚқҒғҢңӨөҰұҮүҺһӘәЎў]/.test(w) && !/^(кВ|кВт|мкОм|мОм|мкс|мс|кА|мА|Гц|кГц|МГц|Вт|кВА|°C)$/.test(w)) mixed.push(r[0] + '/' + L[i] + ':' + w); }); }));
  ok(mixed.length === 0, 'нет слов-«химер» с латинскими и кириллическими буквами вперемешку (омоглифы в переводах)', mixed.slice(0, 8).join(' '));
  const bd = cp.spawnSync('python3', [path.join(ROOT, 'tools/i18n/build.py'), '--check'], { encoding: 'utf8' });
  ok(bd.status === 0, 'python3 tools/i18n/build.py --check: все ключи из HTML и скриптов есть в словаре', (bd.stdout + bd.stderr).split('\n').filter(l => /ОШИБК|ERROR|нет в словаре/i.test(l)).slice(0, 3).join(' | '));
  const built = fs.readFileSync(path.join(ROOT, 'scripts/core/i18n.js'), 'utf8');
  ok(rows.every(r => built.indexOf('"' + r[0] + '"') >= 0) && L.length === 6, 'scripts/core/i18n.js собран из актуального словаря (каждый ключ на месте)');
}

/* ======================= ЭТАП 5: общие помощники ======================= */
/* Окружение «как в браузере» с настоящими модулями: Store (журнал, реестр датчиков, коэффициенты PINN), ядро PINN, приёмник, SensorAutoDetect, PINNTrainer.
   У этих модулей нет DOM-разметки; document — минимальная заглушка (им нужны лишь documentElement и body для настроек оформления). */
const DOC_STUB = () => ({ visibilityState: 'visible', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
  body: { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, click() {} }) });
const MODS5 = ['scripts/core/config.js', 'scripts/core/crypto-lite.js', 'scripts/core/users-db.js', 'scripts/core/demo-data.js', 'scripts/core/i18n.js', 'scripts/core/store.js',
  'scripts/app/hardware-link.js', 'scripts/app/pinn-simulator.js', 'scripts/app/sensor-autodetect.js', 'scripts/app/pinn-trainer.js'];
function env5(demo, seed) {                                                                                      // seed — {ключ localStorage: значение}, записывается ДО загрузки Store («чужие» данные на диске)
  env(demo, true); global.document = DOC_STUB();
  if (seed) Object.keys(seed).forEach(k => global.localStorage.setItem(k, seed[k]));
  MODS5.forEach(load);
}
async function login(name, pass) {
  const r = await window.UsersDB.authenticate(name, pass); if (!r.ok) throw new Error('вход «' + name + '» не удался: ' + r.reason);
  window.Store.session.start(r.token); return r.token;
}
const asAdmin = () => login('eng.rza', 'admin123'), asOperator = () => login('disp.smena', 'operator123');
const LANGS = ['ru', 'en', 'zh', 'kk', 'be', 'uk'], CYR5 = /[А-Яа-яЁёІіЇїЄєҐґҚқҒғҢңӨөҰұҮүҺһӘәЎў]/;
/* запись журнала → текст на каждом из 6 языков («§ключ» в параметрах подставляется переводом на тот же язык) */
const textsOf = e => LANGS.map(l => window.I18N.t(e.k, e.p, l));
const textsOk = e => { if (!window.I18N.has(e.k)) return false; const t = textsOf(e); return t.every(s => typeof s === 'string' && s.trim().length > 5 && !/[{}§]/.test(s)) && !CYR5.test(t[1]) && !CYR5.test(t[2]); };
const near = (a, b, d) => typeof a === 'number' && isFinite(a) && Math.abs(a - b) <= d;
/* «другая вкладка записала ключ»: то же событие storage, которое браузер доставляет остальным вкладкам */
const remoteStorage = (key, raw) => { const e = new Event('storage'); e.key = key; e.newValue = raw; e.storageArea = global.localStorage; window.dispatchEvent(e); };
/* разбор CSV журнала: разделитель «;», поля в кавычках, «""» внутри кавычек, переводы строк внутри полей, BOM */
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
const SECS = ['all', 'users', 'sensors', 'pinn', 'system'];

/* ======================= ГРУППА 12: изолированный приёмник createRx (этап 5) ======================= */
function groupRx() {
  env(true); load('scripts/core/config.js'); load('scripts/app/hardware-link.js'); const H = window.HardwareLink;
  head('[12] Изолированный приёмник HardwareLink.createRx (этап 5): куски любой длины, лимит 50 пакетов/с, предел буфера, мусор, __proto__');
  const hwEv = []; window.addEventListener('abai:hw', e => hwEv.push(e.detail));
  ok(typeof H.createRx === 'function' && Object.isFrozen(H), 'createRx есть в замороженном API HardwareLink');
  const got = [], rx = H.createRx(s => got.push(s)), L = rx.limits;
  ok(Object.isFrozen(L) && L.MAX_LINE === 4096 && L.MAX_RATE === 50, 'пределы приёмника заморожены: строка ≤ 4096 символов, ≤ 50 пакетов в секунду', JSON.stringify(L));
  rx.chunk('{"t":42', 1000); rx.chunk('.4,"i":7', 1000);
  ok(got.length === 0 && rx.buf() === '{"t":42.4,"i":7'.length, 'пакет, разрезанный на куски, до перевода строки не разбирается — лежит в буфере');
  rx.chunk('80,"u":110.2}\r\n', 1000);
  ok(got.length === 1 && got[0].T === 42.4 && got[0].I === 780 && got[0].U === 110.2 && got[0].ts === 1000 && rx.buf() === 0, 'после «\\r\\n» разобран один образец (T, I, U и метка времени), буфер пуст');
  rx.chunk('{"t":40,"i":1}\n{"t":41,"i":2}\n{"t":4', 1010);
  ok(got.length === 3 && got[2].T === 41 && rx.buf() === '{"t":4'.length, 'два пакета в одном куске разбираются подряд, неполный хвост остаётся в буфере');
  rx.chunk('2}\n', 1010); ok(got.length === 4 && got[3].T === 42 && rx.buf() === 0, 'хвост достраивается следующим куском');
  rx.chunk('ESP32 boot v1.2\n{bad json\n[1,2,3]\n{"i2c":[90,64]}\n{"hello":"fw 2.4.1"}\n\n   \n{"foo":1}\n', 1020);
  const s1 = rx.stats(); ok(s1.samples === 4 && s1.logs === 3 && s1.bad === 2 && s1.i2c === 1 && s1.lines === 10, 'счётчики по видам строк: образцы 4, лог 3 (текст, массив, приветствие), битые 2 (JSON, чужие поля), I²C 1; пустые строки не считаются', JSON.stringify(s1));

  const got2 = [], rx2 = H.createRx(s => got2.push(s)); for (let k = 0; k < 100; k++) rx2.chunk('{"t":42.4,"i":780}\n', 5000 + k);
  const s2 = rx2.stats(); ok(got2.length === 50 && s2.samples === 50 && s2.dropped === 50, 'лимит 50 пакетов/с: из 100 пакетов за одну секунду принято 50, остальные сброшены (счётчик dropped)', JSON.stringify(s2));
  rx2.chunk('{"t":43,"i":780}\n', 6100); ok(got2.length === 51 && got2[50].T === 43 && rx2.stats().dropped === 50, 'в следующую секунду приём возобновляется');
  ok(rx.stats().dropped === 0 && s1.samples === 4, 'приёмники независимы: у первого счётчики не изменились от шторма во втором');

  const rx3 = H.createRx(() => {}); let maxG = 0; for (let k = 0; k < 300; k++) { rx3.chunk('x'.repeat(100), 2e6); maxG = Math.max(maxG, rx3.buf()); }
  rx3.chunk('\n{"t":42.4,"i":780}\n', 2e6); const s3 = rx3.stats();
  ok(maxG <= L.MAX_LINE * 2 + 100 && s3.maxBuf <= L.MAX_LINE * 2 + 100 && s3.samples === 1 && rx3.buf() === 0, '30 КБ мусора без перевода строки: буфер не растёт выше 2 × 4096, после «\\n» приём настоящих пакетов продолжается', 'maxBuf=' + s3.maxBuf);

  const got4 = [], rx4 = H.createRx(s => got4.push(s)); rx4.chunk('{"t":42.4,"x":"' + 'A'.repeat(5000) + '"}\n{"t":43,"i":1}\n', 1);
  ok(rx4.stats().bad === 1 && got4.length === 1 && got4[0].T === 43, 'строка длиннее 4096 символов отвергается (bad), следующий пакет принят');

  const before = Object.keys(Object.prototype).length, got5 = [], rx5 = H.createRx(s => got5.push(s));
  rx5.chunk('{"__proto__":{"polluted":1},"constructor":{"prototype":{"p2":1}},"prototype":3,"t":50,"i":780}\n', 1);
  ok(got5.length === 1 && got5[0].T === 50 && ({}).polluted === undefined && ({}).p2 === undefined && Object.keys(Object.prototype).length === before && Object.getPrototypeOf(got5[0]) === Object.prototype, '__proto__ / constructor / prototype в пакете: образец принят, прототип объектов не загрязнён');

  ok(hwEv.length === 0, 'createRx не рассылает abai:hw: живое состояние подстанции от изолированного приёмника не меняется');
  ok(H.createRx().chunk('{"t":1,"i":1}\n', 1) === 1 && H.createRx(null).chunk('мусор\n', 1) === 0, 'createRx без обработчика работает: chunk возвращает число принятых образцов');
}

/* ======================= ГРУППА 13: хранилище этапа 5 (Store.cal, Store.sensors) ======================= */
async function groupStore5() {
  const seedCal = JSON.stringify({ v: 1, vals: { Rth: 99, h1: 'x', kirTol: 3 }, meta: { ts: 5, by: 'Тест', src: 'evil', name: 'n', records: -4, accBefore: 101, accAfter: 99.123, accCtrl: 'a' } });
  const seedSens = JSON.stringify([{ addr: '0x5a', model: 'MLX90614', role: 'ir', nodes: ['joint', 's_ir'], sensor: 'MLX90614-IR-01', formula: 'ir_cigre', src: 'hw', by: 'x', ts: 5 }, { addr: '0x5A', model: 'DUP', role: 'ir', nodes: ['joint'] },
    { addr: 'zz', model: 'X', role: 'ir', nodes: ['joint'] }, null, 'строка', { addr: '0x10', model: '', role: 'ir', nodes: ['joint'] }, { addr: '0x11', model: 'M', role: 'ir', nodes: ['<script>'] },
    { addr: '0x12', model: 'A\u0001B', role: 'x', nodes: ['bus1'], src: 'evil' }]);
  env5(true, { 'abai.pinn_cal': seedCal, 'abai.detected_sensors': seedSens });
  const S = window.Store, C = S.cal, D = S.sensors, LS = global.localStorage;
  head('[13] Хранилище этапа 5: коэффициенты PINN (Store.cal) и реестр датчиков (Store.sensors) — границы, права, очистка чужих данных, бэкап, вкладки');
  ok(S.KEY.cal === 'abai.pinn_cal' && S.KEY.sensors === 'abai.detected_sensors', 'ключи localStorage: abai.pinn_cal и abai.detected_sensors');
  ok(Object.isFrozen(C) && Object.isFrozen(D) && Object.isFrozen(C.RANGE) && Object.isFrozen(C.RANGE.Rth) && Object.isFrozen(C.DEF), 'Store.cal, Store.sensors, диапазоны и заводские значения заморожены');
  ok(C.DEF.Rth === 6.99 && C.DEF.h1 === 3.8 && C.DEF.kirTol === 6 && C.H0 === 5.7 && C.RANGE.Rth.min === 1 && C.RANGE.Rth.max === 30 && C.RANGE.h1.min === 0 && C.RANGE.h1.max === 20 && C.RANGE.kirTol.min === 0.5 && C.RANGE.kirTol.max === 25, 'заводские: R_тепл 6,99 К/Вт, h₁ 3,8, допуск Кирхгофа 6 К, h₀ = 5,7; границы 1…30 / 0…20 / 0,5…25');

  /* данные на диске, подложенные до загрузки Store, очищаются при чтении */
  const v0 = C.vals(), m0 = C.meta();
  ok(v0.Rth === 6.99 && v0.h1 === 3.8 && v0.kirTol === 3 && !C.isDefault(), 'abai.pinn_cal с неверными значениями: R_тепл = 99 (вне диапазона) и h₁ = «x» → заводские, допуск 3 К принят', JSON.stringify(v0));
  ok(m0 && m0.src === '' && m0.records === 0 && m0.accBefore === null && m0.accAfter === 99.12 && m0.accCtrl === null && m0.by === 'Тест' && m0.ts === 5, 'метаданные очищены: источник «evil» → пусто, записей −4 → 0, точность 101 → null, 99,123 → 99,12, «a» → null', JSON.stringify(m0));
  const L0 = D.list();
  ok(L0.length === 2 && L0[0].addr === '0x5A' && L0[0].model === 'MLX90614' && L0[1].addr === '0x12', 'реестр с диска: остались 0x5A (адрес приведён к верхнему регистру) и 0x12; дубль, «zz», null, строка, пустая модель и узел «<script>» отброшены', JSON.stringify(L0.map(x => x.addr)));
  ok(L0[1].model === 'A B' && L0[1].src === 'demo' && L0[1].role === 'x', 'управляющие символы в модели заменены пробелом, неизвестный источник → «demo»', JSON.stringify(L0[1]));

  /* реестр: чтение, копии, проверка записи, предел */
  ok(D.has('0x5a') && D.has('0X5A') && !D.has('0x5B') && D.get('0x5a').model === 'MLX90614' && D.get('0x99') === null, 'has / get: регистр адреса не важен, чужого адреса нет');
  const cp = D.get('0x5A'); cp.model = 'HACK'; cp.nodes.push('x'); D.list()[0].model = 'HACK2';
  ok(D.get('0x5A').model === 'MLX90614' && D.get('0x5A').nodes.length === 2 && D.list()[0].model === 'MLX90614', 'get / list отдают копии: правка результата не меняет реестр');
  const badPut = [null, 5, { addr: 'xx', model: 'M', role: 'ir', nodes: ['joint'] }, { addr: '0x20', model: '', role: 'ir', nodes: ['joint'] }, { addr: '0x20', model: 'M', role: 'ir', nodes: [] }, { addr: '0x20', model: 'M', role: '1x', nodes: ['joint'] }, { addr: '0x200', model: 'M', role: 'ir', nodes: ['joint'] }];
  ok(badPut.every(x => D.put(x).reason === 'BAD') && D.list().length === 2, 'put: не объект, неверный адрес, нет модели, нет узлов, неверная роль → BAD; реестр не изменился');
  const evS = []; window.addEventListener('abai:sensors', e => evS.push(e.detail));
  const p1 = D.put({ addr: '0x20', model: 'Test', role: 'ir', nodes: ['joint', 's_ir', 'n3', 'n4', 'n5'], sensor: 'S-1', formula: 'f', src: 'hw', by: 'X'.repeat(80), ts: 5 });
  ok(p1.ok && p1.isNew && p1.rec.nodes.length === 4 && p1.rec.by.length === 24 && evS.length === 1 && evS[0].addr === '0x20' && evS[0].isNew === true, 'put: новая запись (узлов ≤ 4, автор ≤ 24 символов) и событие abai:sensors {addr, isNew}');
  const p2 = D.put({ addr: '0x20', model: 'Test2', role: 'ir', nodes: ['joint'] }); ok(p2.ok && !p2.isNew && D.get('0x20').model === 'Test2' && D.list().length === 3, 'put существующего адреса заменяет запись (без дублей)');
  const rawS = JSON.parse(LS.getItem('abai.detected_sensors')); ok(Array.isArray(rawS) && rawS.length === 3 && rawS.some(x => x.addr === '0x20'), 'реестр записан в localStorage (abai.detected_sensors) как массив');
  let lim = null; for (let a = 0x21; a < 0x41; a++) { const r = D.put({ addr: '0x' + a.toString(16).toUpperCase(), model: 'M' + a, role: 'ir', nodes: ['joint'] }); if (!r.ok) { lim = r; break; } }
  ok(lim && lim.reason === 'LIMIT' && D.list().length === 16 && D.MAX === 16, 'предел реестра — 16 датчиков (LIMIT)');

  /* права: без входа и под диспетчером стереть нельзя */
  ok(!S.session.active() && D.remove('0x20') === false && D.clear() === false && D.list().length === 16, 'без входа реестр не стереть: remove / clear → false (право CAN_EDIT_PINN проверяется по сессии)');
  ok(C.set({ Rth: 7, h1: 3, kirTol: 5 }).reason === 'PERM' && C.reset().reason === 'PERM' && C.reset(true).reason === 'PERM', 'без входа коэффициенты не записать и не сбросить (в том числе reset(true) — «тихий» сброс тоже проверяет право)');
  await asOperator();
  ok(D.remove('0x20') === false && D.clear(true) === false && D.list().length === 16 && C.set({ Rth: 7, h1: 3, kirTol: 5 }).reason === 'PERM' && C.reset().reason === 'PERM' && C.reset(true).reason === 'PERM' && C.vals().kirTol === 3, 'диспетчер (без CAN_EDIT_PINN): remove / clear / set / reset отвергнуты, значения не изменились');

  /* админ: запись коэффициентов */
  await asAdmin(); const evC = []; window.addEventListener('abai:pinncal', e => evC.push(e.detail));
  const s1 = C.set({ Rth: 7.4, h1: 2.3, kirTol: 4 }, { src: 'file', name: 'N'.repeat(100), records: 1234.9, accBefore: -1, accAfter: 100, accCtrl: 50.5, by: 'B'.repeat(80) });
  ok(s1.ok && s1.old.kirTol === 3 && s1.vals.Rth === 7.4 && s1.meta.src === 'file' && s1.meta.name.length === 60 && s1.meta.by.length === 40 && s1.meta.records === 1234 && s1.meta.accBefore === null && s1.meta.accAfter === 100 && s1.meta.accCtrl === 50.5 && evC.length === 1 && evC[0].vals.Rth === 7.4 && evC[0].old.kirTol === 3, 'админ: set → новые значения; метаданные ограничены (имя ≤ 60, автор ≤ 40, записей — целое, точность вне 0…100 → null); событие abai:pinncal {old, vals}');
  const rawC = JSON.parse(LS.getItem('abai.pinn_cal')); ok(rawC.v === 1 && rawC.vals.Rth === 7.4 && rawC.meta.src === 'file', 'коэффициенты записаны в localStorage: версия 1, значения, метаданные');
  const bad = [[{ Rth: 0.99, h1: 3, kirTol: 5 }, 'Rth'], [{ Rth: 30.01, h1: 3, kirTol: 5 }, 'Rth'], [{ Rth: 7, h1: -0.1, kirTol: 5 }, 'h1'], [{ Rth: 7, h1: 20.1, kirTol: 5 }, 'h1'], [{ Rth: 7, h1: 3, kirTol: 0.49 }, 'kirTol'], [{ Rth: 7, h1: 3, kirTol: 25.1 }, 'kirTol'],
    [{ Rth: NaN, h1: 3, kirTol: 5 }, 'Rth'], [{ Rth: 'abc', h1: 3, kirTol: 5 }, 'Rth'], [{ Rth: 7, kirTol: 5 }, 'h1'], [{ Rth: 7, h1: null, kirTol: 5 }, 'h1'], [{ Rth: Infinity, h1: 3, kirTol: 5 }, 'Rth']];
  ok(bad.every(([v, k]) => { const r = C.set(v); return r.ok === false && r.reason === 'RANGE' && r.key === k; }) && C.set(null).reason === 'BAD' && C.set('x').reason === 'BAD' && C.vals().Rth === 7.4 && evC.length === 1, 'set: вне границ / NaN / строка / пропуск поля → RANGE с именем поля; не объект → BAD; прежние значения целы, лишних событий нет');
  ok(C.set({ Rth: 1, h1: 0, kirTol: 0.5 }).ok && C.set({ Rth: 30, h1: 20, kirTol: 25 }).ok, 'граничные значения (1 / 0 / 0,5 и 30 / 20 / 25) допустимы');
  C.set({ Rth: 7.4, h1: 2.3, kirTol: 4 }, { src: 'ref5y', name: 'A', records: 10 });
  const gt = C.get(); ok(gt.Rth === 7.4 && gt.h0 === 5.7 && gt.meta.src === 'ref5y' && !C.isDefault(), 'get() = значения + h0 + метаданные');
  const rs = C.reset(); ok(rs.ok && C.isDefault() && C.meta() === null && C.vals().Rth === 6.99 && evC[evC.length - 1].reset === true && JSON.parse(LS.getItem('abai.pinn_cal')).meta === null, 'reset (админ): заводские значения, метаданных нет, событие abai:pinncal {reset:true}, на диске — заводские');
  C.set({ Rth: 7.4, h1: 2.3, kirTol: 4 }, { src: 'ref5y', name: 'A', records: 10 });

  /* бэкап */
  const bk = JSON.parse(JSON.stringify(S.backup.data()));
  ok(Array.isArray(bk.detected) && bk.detected.length === 16 && bk.calibration && bk.calibration.vals.Rth === 7.4, 'бэкап (backup.data) содержит detected (реестр датчиков) и calibration (коэффициенты)');
  const foreign = Object.assign({}, bk, { detected: [{ addr: '0x76', model: 'BME280-METEO', role: 'meteo', nodes: ['core'], sensor: '', formula: 'meteo_h', src: 'hw', ts: 1 }], calibration: { v: 1, vals: { Rth: 9, h1: 1, kirTol: 4 }, meta: null } });
  await asOperator(); const ri = S.backup.import(JSON.stringify(foreign));
  ok(ri.ok && ri.skipped.indexOf('calibration') >= 0 && ri.skipped.indexOf('sensors') >= 0 && C.vals().Rth === 7.4 && D.list().length === 16, 'импорт бэкапа диспетчером: коэффициенты и реестр датчиков пропущены (нужно CAN_EDIT_PINN), значения не тронуты', JSON.stringify(ri.skipped));
  await asAdmin(); const ra = S.backup.import(JSON.stringify(foreign));
  ok(ra.ok && ra.skipped.indexOf('calibration') < 0 && ra.skipped.indexOf('sensors') < 0 && C.vals().Rth === 9 && D.list().length === 1 && D.list()[0].addr === '0x76', 'импорт администратором: коэффициенты (R_тепл 9) и реестр (один датчик 0x76) применены', JSON.stringify(ra.skipped));
  ok(S.backup.import(JSON.stringify(Object.assign({}, foreign, { calibration: { v: 1, vals: { Rth: 999, h1: 'x', kirTol: -5 } } }))).ok && C.vals().Rth === 6.99 && C.vals().h1 === 3.8 && C.vals().kirTol === 6, 'бэкап с коэффициентами вне границ: значения очищены до заводских');

  /* другая вкладка */
  const evR = []; window.addEventListener('abai:pinncal', e => { if (e.detail && e.detail.remote) evR.push(e.detail); }); window.addEventListener('abai:sensors', e => { if (e.detail && e.detail.remote) evR.push(e.detail); });
  remoteStorage('abai.pinn_cal', JSON.stringify({ v: 1, vals: { Rth: 8.1, h1: 2, kirTol: 5 }, meta: { src: 'file', name: 'tab2', ts: 7 } }));
  ok(C.vals().Rth === 8.1 && C.vals().h1 === 2 && C.meta().name === 'tab2' && evR.some(d => d.vals && d.vals.Rth === 8.1), 'другая вкладка записала коэффициенты: значения применены, событие abai:pinncal {remote:true}');
  remoteStorage('abai.pinn_cal', '{"v":1,"vals":{"Rth":999,"h1":3,"kirTol":4}}'); ok(C.vals().Rth === 6.99 && C.vals().h1 === 3 && C.vals().kirTol === 4, 'значение другой вкладки проходит ту же проверку границ (R_тепл = 999 → заводское)');
  remoteStorage('abai.detected_sensors', JSON.stringify([{ addr: '0x68', model: 'MPU6050', role: 'vib', nodes: ['bus1', 's_vib'], sensor: 'MPU6050-VIB-01', formula: 'vib_rms', src: 'hw', ts: 9 }, { addr: 'bad' }, null]));
  ok(D.list().length === 1 && D.list()[0].addr === '0x68' && evR.some(d => d.remote === true && !d.vals), 'другая вкладка записала реестр датчиков: принят (мусорные записи отброшены), событие abai:sensors {remote:true}');
  remoteStorage('abai.detected_sensors', 'не json'); ok(D.list().length === 0, 'повреждённая запись реестра от другой вкладки → пустой реестр, без исключения');

  /* сброс демо-данных */
  C.set({ Rth: 7.4, h1: 2.3, kirTol: 4 }, { src: 'ref5y' }); D.put({ addr: '0x5A', model: 'MLX90614', role: 'ir', nodes: ['joint'] });
  await asOperator(); ok(S.backup.resetDemo() === false && !C.isDefault() && D.list().length === 1, 'сброс демо-данных диспетчером невозможен: коэффициенты и реестр на месте');
  await asAdmin(); ok(S.backup.resetDemo() === true && C.isDefault() && C.meta() === null && D.list().length === 0, 'сброс демо-данных (админ, DEMO): коэффициенты PINN — заводские, реестр датчиков пуст');
}

/* ======================= ГРУППА 14: журнал аудита — подразделы (этап 5) ======================= */
async function groupAudit5() {
  env5(true); const S = window.Store, A = S.audit; await asAdmin();
  head('[14] Журнал аудита этапа 5: 5 подразделов (все · пользователи · датчики · PINN · система), счётчики, фильтр, CSV по фильтру');
  const EXP = { AUTH: 'users', PWD_RESET: 'users', RBAC: 'users', SECURITY: 'users', SENSOR: 'sensors', THRESHOLD: 'sensors', PINN_TRAIN: 'pinn', CRASH_TEST: 'pinn', PINN: 'pinn', RELAY: 'system', PLUGIN: 'system', CONFIG: 'system', ROLLBACK: 'system' };
  const tally = rows => rows.reduce((o, e) => { o.all++; o[(/^ev\.hw\./.test(e.k || '') ? 'sensors' : EXP[e.cat]) || 'system']++; return o; }, { all: 0, users: 0, sensors: 0, pinn: 0, system: 0 });
  ok(A.SECTION_IDS.join() === SECS.join() && Object.isFrozen(A.SECTION_IDS) && Object.isFrozen(A.SECTIONS) && Object.values(A.SECTIONS).every(v => Object.isFrozen(v)), 'подразделы по ТЗ: все, пользователи, датчики, PINN, система; списки заморожены');
  ok([].concat.apply([], Object.values(A.SECTIONS)).sort().join() === Object.keys(EXP).sort().join(), 'каждая из 13 категорий журнала относится ровно к одному подразделу');
  ok(Object.keys(EXP).every(c => A.section({ cat: c, k: 'ev.x' }) === EXP[c]), 'section(запись): AUTH · PWD_RESET · RBAC · SECURITY → пользователи; SENSOR · THRESHOLD → датчики; PINN_TRAIN · CRASH_TEST · PINN → PINN; RELAY · PLUGIN · CONFIG · ROLLBACK → система');
  ok(A.section({ cat: 'PINN', k: 'ev.hw.on' }) === 'sensors' && A.section({ cat: 'PINN', k: 'ev.hw.off' }) === 'sensors' && A.section({ cat: 'PINN', k: 'ev.hwx.on' }) === 'pinn', 'события связи с оборудованием ev.hw.* (в записях этапа 4 лежат в категории PINN) относятся к «Датчикам», ev.hwx.* — нет');
  ok(A.section({ cat: 'EVIL' }) === 'system' && A.section({}) === 'system' && A.section(null) === 'system' && A.section('x') === 'system' && A.section(undefined) === 'system', 'неизвестная категория, пустая запись, не-объект → «Коммутация и система»: сумма подразделов всегда равна «Все»');
  ok(JSON.stringify(A.counts([{ cat: 'AUTH' }, { cat: 'SENSOR' }, { cat: 'Z' }])) === '{"all":3,"users":1,"sensors":1,"pinn":0,"system":1}' && JSON.stringify(A.counts([])) === '{"all":0,"users":0,"sensors":0,"pinn":0,"system":0}', 'counts(список) считает любой переданный список (в том числе пустой)');

  const c0 = A.counts(), seed = A.list().slice();
  ok(seed.length === 30 && A.count() === 30 && c0.all === 30 && c0.users + c0.sensors + c0.pinn + c0.system === c0.all, 'исходный журнал: 30 записей; пользователи + датчики + PINN + система = все', JSON.stringify(c0));
  ok(JSON.stringify(c0) === JSON.stringify(tally(seed)) && c0.users > 0 && c0.sensors > 0 && c0.pinn > 0 && c0.system > 0, 'счётчики совпадают с независимым подсчётом по таблице категорий; ни один подраздел не пуст', JSON.stringify(c0));

  /* живые счётчики: каждая новая запись → «Все» +1 и ровно один подраздел +1 */
  let prev = A.counts(), allInc = true; const detail = [];
  for (const c of Object.keys(EXP).concat(['EVIL'])) {
    S.log({ cat: c, k: 'ev.login', p: {}, node: 'N-' + c, old: '', nw: '' }); const cur = A.counts(), exp = EXP[c] || 'system';
    const d = SECS.filter(k => cur[k] - prev[k] !== (k === 'all' || k === exp ? 1 : 0)); if (d.length) { allInc = false; detail.push(c + ':' + d.join('/')); } prev = cur;
  }
  ok(allInc, 'каждая новая запись увеличивает «Все» и ровно один подраздел (все 13 категорий и неизвестная)', detail.join(' '));
  S.log({ cat: 'PINN', k: 'ev.hw.on', p: { src: 'x' }, node: 'hw' }); const ch = A.counts(); ok(ch.sensors === prev.sensors + 1 && ch.pinn === prev.pinn && ch.all === prev.all + 1, 'запись ev.hw.on в категории PINN считается в «Датчики и оборудование», а не в «PINN»');

  /* настоящие операции модулей */
  const b0 = A.counts(); await window.SensorAutoDetect.hotplug('0x5A', { pace: 0 }); const b1 = A.counts();
  ok(b1.sensors === b0.sensors + 1 && b1.all === b0.all + 1, 'распознавание датчика (SensorAutoDetect) → +1 в «Датчики и оборудование»');
  await window.PINNTrainer.crash.run('t5', { pace: 0 }); const b2 = A.counts(); ok(b2.pinn === b1.pinn + 1 && b2.all === b1.all + 1, 'краш-тест → +1 в «PINN»');
  window.dispatchEvent(new CustomEvent('abai:tamper', { detail: { key: 'abai.test' } })); const b3 = A.counts(); ok(b3.users === b2.users + 1 && b3.all === b2.all + 1, 'подмена данных (SECURITY) → +1 в «Пользователи»');
  S.log({ cat: 'RELAY', k: 'ev.ats.test', p: {}, node: 'ATS' }); const b4 = A.counts(); ok(b4.system === b3.system + 1, 'коммутация (RELAY) → +1 в «Коммутация и система»');

  /* фильтр и CSV: то же, что делает интерфейс — выборка по подразделу и выгрузка именно выборки */
  const cnt = A.counts(); let filtOk = true, csvOk = true; const badF = [];
  for (const id of SECS) {
    const rows = id === 'all' ? A.list().slice() : A.list().filter(e => A.section(e) === id), t = csvParse(A.csv(rows));
    if (rows.length !== cnt[id]) { filtOk = false; badF.push(id + ': ' + rows.length + '≠' + cnt[id]); }
    if (t.length !== rows.length + 1 || t[0].length !== 12 || t[0][11] !== 'SECTION' || t.slice(1).some((r, i) => r.length !== 12 || r[0] !== rows[i].id || (id === 'all' ? SECS.indexOf(r[11]) < 1 : r[11] !== id))) { csvOk = false; badF.push(id + ': csv'); }
  }
  ok(filtOk, 'выборка по подразделу даёт ровно столько записей, сколько показывает счётчик вкладки', badF.join(' | '));
  ok(csvOk, 'CSV = выбранный фильтр: строк столько же, сколько в выборке (+ заголовок), у каждой строки в колонке SECTION нужный подраздел, 12 колонок', badF.join(' | '));
  ok(csvParse(A.csv([]))[0].join() === 'TX_ID,DATETIME,USER_ID,USER,ROLE,CATEGORY,NODE,EVENT,OLD,NEW,ROLLED_BACK,SECTION' && csvParse(A.csv([])).length === 1, 'CSV: колонки TX_ID … ROLLED_BACK + SECTION; пустой фильтр → только заголовок');
  const ev = S.log({ cat: 'SENSOR', k: 'ev.login', p: {}, node: 'a"b;c\nd', old: 'x"y', nw: ';' }), tcv = csvParse(A.csv([ev])), raw = A.csv([ev]);
  ok(raw.charCodeAt(0) === 0xFEFF && raw.indexOf('\r\n') > 0 && tcv.length === 2 && tcv[1][6] === 'a"b;c\nd' && tcv[1][8] === 'x"y' && tcv[1][9] === ';' && tcv[1][11] === 'sensors', 'CSV: BOM, разделитель «;», CRLF; кавычки, «;» и переводы строк внутри полей экранированы и читаются обратно без потерь');
  ok(A.find(ev.id) === ev || (A.find(ev.id) && A.find(ev.id).id === ev.id), 'find(id) находит запись по TX_ID');

  /* подписи вкладок и категорий — на всех шести языках */
  const catKeys = ['cat.SENSOR', 'cat.PINN_TRAIN', 'cat.CRASH_TEST', 'cat.SECURITY', 'cat.PINN', 'cat.RELAY'];
  ok(catKeys.every(k => window.I18N.has(k) && LANGS.every(l => { const s = window.I18N.t(k, null, l); return typeof s === 'string' && s.length >= 2 && s !== k; })) && !CYR5.test(window.I18N.t('cat.CRASH_TEST', null, 'en')) && !CYR5.test(window.I18N.t('cat.PINN_TRAIN', null, 'zh')), 'названия категорий этапа 5 (датчики, обучение PINN, краш-тесты, безопасность) переведены на все 6 языков');
}

/* ======================= ГРУППЫ 15–16: автораспознавание датчиков (этап 5) ======================= */
async function groupSensors(demo) {
  env5(demo); const S = window.Store, SA = window.SensorAutoDetect, D = S.sensors, A = S.audit, P = window.PINN;
  head('[' + (demo ? '15' : '16') + '] Автораспознавание датчиков (этап 5), режим ' + (demo ? 'DEMO_MODE=true' : 'DEMO_MODE=false (боевой)') + ': адрес I²C → модель → роль → формула PINN → узел; журнал');
  const REG = { 0x5A: ['MLX90614', 'ir', 'MLX90614-IR-01', 'joint,s_ir', 'ir_cigre'], 0x40: ['INA219', 'cur', 'INA219-CUR-01', 'bus1,s_cur', 'kirchhoff'], 0x68: ['MPU6050', 'vib', 'MPU6050-VIB-01', 'bus1,s_vib', 'vib_rms'],
    0x76: ['BME280-METEO', 'meteo', '', 'core,joint', 'meteo_h'], 0x48: ['LTO-BMS-55', 'lto', 'LTO-BAT-BUF', 'lto', 'lto_soc'] };
  ok(Object.isFrozen(SA) && Object.isFrozen(SA.REGISTRY) && SA.REGISTRY.length === 5 && Object.isFrozen(SA.REGISTRY[0]) && Object.isFrozen(SA.REGISTRY[0].nodes), 'SensorAutoDetect и реестр моделей заморожены; в реестре 5 датчиков');
  ok(Object.keys(REG).length === 5 && SA.REGISTRY.every(r => { const x = REG[r.n]; return x && r.model === x[0] && r.role === x[1] && r.sensor === x[2] && r.nodes.join() === x[3] && r.formula === x[4]; }), 'реестр по ТЗ: 0x5A MLX90614 → ir, 0x40 INA219 → cur, 0x68 MPU6050 → vib, 0x76 BME280-METEO → meteo, 0x48 LTO-BMS-55 → lto; у каждого своя формула и узлы топологии');
  ok(SA.ROLES.join() === 'ir,cur,vib,meteo,lto' && SA.FORMULAS.join() === 'ir_cigre,kirchhoff,vib_rms,meteo_h,lto_soc' && new Set(SA.FORMULAS).size === 5, 'роли и формулы: пять разных, порядок как в реестре');
  const b1 = SA.byAddr('0x5a'), b2 = SA.byAddr(0x40), b3 = SA.byAddr('0X68');
  ok(b1 && b1.addr === '0x5A' && b2 && b2.addr === '0x40' && b3 && b3.model === 'MPU6050' && SA.byAddr('0x99') === null && SA.byAddr('zz') === null && SA.byAddr(null) === null && SA.byAddr(0x5B) === null, 'byAddr: «0x5a», 0x40, «0X68» находят датчик; чужой адрес, мусор и null → null');
  b1.nodes.push('x'); b1.model = 'HACK'; ok(SA.byAddr('0x5A').nodes.length === 2 && SA.byAddr('0x5A').model === 'MLX90614', 'byAddr отдаёт копию: реестр моделей снаружи не меняется');
  ok(D.list().length === 0 && SA.list().length === 0 && P.bindings().length === 0 && !P.isBound('ir'), 'до распознавания: реестр пуст, привязок к ядру PINN нет');
  const h0 = await SA.hotplug('0x5A', { pace: 0 });
  if (demo) ok(h0.ok === false && h0.reason === 'AUTH' && D.list().length === 0, 'DEMO: без входа горячее подключение отказывает (AUTH)'); else ok(h0.ok === false && h0.reason === 'PROD' && D.list().length === 0, 'PROD: горячее подключение недоступно (PROD) — датчики распознаются только на реальной шине');

  /* ответ ESP32 на сканирование I²C */
  const n0 = A.count(), sc = SA.scan([{ addr: '0x5A', n: 90 }, { addr: '0x40', n: 64 }, { addr: '0x68', n: 104 }, { addr: '0x3C', n: 60 }]);
  ok(sc.known.join() === '0x5A,0x40,0x68' && sc.unknown.join() === '0x3C' && sc.added === 3 && D.list().length === 3, 'scan (ответ шины I²C): три известных адреса — в реестр, 0x3C остаётся «неизвестным устройством» (роль ему не придумывается)', JSON.stringify(sc));
  const r5 = D.get('0x5A'); ok(r5.src === 'hw' && r5.by === '' && r5.model === 'MLX90614' && r5.role === 'ir' && r5.formula === 'ir_cigre' && r5.nodes.join() === 'joint,s_ir' && r5.sensor === 'MLX90614-IR-01', 'запись 0x5A: источник «hw» (ESP32), роль ir, формула ir_cigre, узлы joint и s_ir, датчик MLX90614-IR-01', JSON.stringify(r5));
  ok(A.count() === n0 + 3 && A.list().slice(0, 3).every(e => e.cat === 'SENSOR' && e.k === 'ev.sensor.detect' && e.userId === 'SYS' && e.role === 'system' && A.section(e) === 'sensors'), 'в журнал — 3 записи SENSOR / ev.sensor.detect от системы (распознал не пользователь, а ядро)');
  ok(P.bindings().length === 3 && P.bindings().map(x => x.role).join() === 'ir,cur,vib' && P.isBound('ir') && P.isBound('cur') && P.isBound('vib') && !P.isBound('lto') && !P.isBound('meteo'), 'PINN.bindings(): три роли привязаны к ядру (ir, cur, vib), lto и meteo — нет');
  const ts0 = D.get('0x5A').ts, n1 = A.count(), sc2 = SA.scan([{ addr: '0x5A', n: 90 }, { addr: '0x40', n: 64 }]);
  ok(sc2.added === 0 && sc2.known.length === 2 && A.count() === n1 && D.get('0x5A').ts === ts0, 'повторное распознавание тех же датчиков: журнал не пополняется, запись не переписывается');
  window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'i2c', devices: [{ addr: '0x76', n: 118 }] } }));
  ok(D.has('0x76') && D.get('0x76').role === 'meteo' && D.get('0x76').sensor === '' && D.get('0x76').nodes.join() === 'core,joint' && D.get('0x76').formula === 'meteo_h' && A.count() === n1 + 1 && P.isBound('meteo'), 'событие abai:hw {type:"i2c"} от HardwareLink запускает распознавание: 0x76 → meteo (узлы core, joint), PINN видит роль');
  window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'i2c', devices: 'мусор' } })); window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'i2c', devices: [null, 5, 'x', { addr: '0x99' }] } })); window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'i2c' } }));
  ok(D.list().length === 4 && A.count() === n1 + 1, 'мусорные ответы шины (не список, пустые элементы, чужой адрес) ничего не добавляют и не роняют распознавание');
  const sc3 = SA.scan('не список'); ok(sc3.added === 0 && sc3.known.length === 0 && sc3.unknown.length === 0, 'scan(не список) → пустой результат');

  /* текст формулы: действующие коэффициенты, десятичный знак по языку */
  window.I18N.set('ru'); const fr = SA.formulaText('ir_cigre'); window.I18N.set('en'); const fe = SA.formulaText('ir_cigre'); window.I18N.set('ru');
  ok(/R_th = 6,99 K\/W/.test(fr) && /R_th = 6\.99 K\/W/.test(fe) && SA.formulaText('нет такой') === '' && SA.FORMULAS.every(f => SA.formulaText(f).length > 10), 'текст формулы: заводской R_th = 6,99 (в русском — запятая, в английском — точка); все 5 формул имеют текст, неизвестный id → пусто', fr);

  /* права: «Забыть» — только с CAN_EDIT_PINN */
  const op = await asOperator();
  ok(SA.canForget() === false && SA.forget('0x5A').reason === 'PERM' && D.has('0x5A') && D.remove('0x5A') === false && D.has('0x5A'), 'диспетчер (без CAN_EDIT_PINN): «Забыть» → PERM, прямой Store.sensors.remove — тоже нет; датчик остаётся');

  if (demo) {
    const evD = [], evP = []; window.addEventListener('abai:sensor-detect', e => evD.push(e.detail)); window.addEventListener('abai:sensor-probe', e => evP.push(e.detail));
    const nA = A.count(), hp = await SA.hotplug('0x48', { pace: 0 });
    ok(hp.ok && hp.isNew && !hp.same && hp.rec.addr === '0x48' && hp.rec.src === 'demo' && hp.rec.by === 'Соколов И.В.' && hp.rec.role === 'lto' && hp.rec.nodes.join() === 'lto' && hp.rec.sensor === 'LTO-BAT-BUF' && hp.rec.formula === 'lto_soc', 'DEMO: диспетчер подключает «LTO-BMS-55» (0x48): роль lto, формула lto_soc, узел lto, источник «demo», автор — пользователь', JSON.stringify(hp.rec));
    const le = A.list()[0];
    ok(A.count() === nA + 1 && le.cat === 'SENSOR' && le.k === 'ev.sensor.detect' && le.user === 'Соколов И.В.' && le.role === 'operator' && le.node === 'LTO-BAT-BUF' && le.old === '—' && le.nw === 'LTO-BMS-55' && le.p.addr === '0x48' && le.p.role === '§sa.role.lto' && le.p.formula === '§sa.f.lto_soc', 'в журнале — запись от имени диспетчера: SENSOR / ev.sensor.detect, узел LTO-BAT-BUF, «—» → LTO-BMS-55; роль и формула хранятся ключами словаря');
    const tx = textsOf(le); ok(textsOk(le) && tx[1].indexOf('LTO-BMS-55') >= 0 && tx[1].indexOf('0x48') >= 0 && new Set(tx).size === 6, 'запись читается на всех 6 языках (разные тексты, без «{…}» и «§»; в английском и китайском нет кириллицы)', tx[1]);
    ok(evD.length === 1 && evD[0].isNew === true && evD[0].src === 'demo' && evD[0].rec.addr === '0x48' && evP.filter(x => x.addr === '0x48').map(x => x.step).join() === '0,1,2,3,4,5', 'события: abai:sensor-detect {rec, isNew, src}; abai:sensor-probe — шаги распознавания 0…4 и завершающий 5 (для анимации цепочки)', evP.map(x => x.step).join());
    ok(P.isBound('lto') && P.bindings().some(x => x.role === 'lto' && x.addr === '0x48'), 'после подключения роль lto появилась в привязках PINN');
    const hp2 = await SA.hotplug('0x48', { pace: 0 }); ok(hp2.ok && hp2.same === true && hp2.isNew === false && A.count() === nA + 1 && evD.length === 1, 'повторное подключение того же датчика: same, журнал не растёт');
    ok((await SA.hotplug('0x99', { pace: 0 })).reason === 'UNKNOWN' && (await SA.hotplug('мусор', { pace: 0 })).reason === 'UNKNOWN' && (await SA.hotplug(null, { pace: 0 })).reason === 'UNKNOWN' && A.count() === nA + 1, 'неизвестный адрес → UNKNOWN: ничего не записывается и не придумывается');
  } else {
    ok(!window.document.body.dataset.mode, 'PROD: интерфейс подключения не создаёт демо-данных (тестовая заглушка документа пуста)');
  }

  /* админ: «Забыть», формулы, повторное распознавание */
  await asAdmin();
  const nF = A.count(), evF = []; window.addEventListener('abai:sensor-forget', e => evF.push(e.detail));
  ok(SA.canForget() === true, 'администратор имеет CAN_EDIT_PINN');
  const fg = SA.forget('0x76'); const lf = A.list()[0];
  ok(fg.ok && fg.rec.addr === '0x76' && !D.has('0x76') && !P.isBound('meteo') && evF.length === 1 && evF[0].addr === '0x76' && A.count() === nF + 1, '«Забыть» (админ): датчик удалён из реестра, привязка к PINN снята, событие abai:sensor-forget');
  ok(lf.k === 'ev.sensor.forget' && lf.cat === 'SENSOR' && lf.user === 'Левицкий А.Р.' && lf.old === 'BME280-METEO' && lf.nw === '—' && lf.p.addr === '0x76' && textsOk(lf) && A.section(lf) === 'sensors', 'в журнале SENSOR / ev.sensor.forget от имени администратора; запись читается на всех 6 языках');
  ok(SA.forget('0x76').reason === 'NOT_FOUND' && SA.forget('0x99').reason === 'NOT_FOUND' && SA.forget('мусор').reason === 'NOT_FOUND' && A.count() === nF + 1, 'повторное «Забыть» и чужой адрес → NOT_FOUND, журнал не пополняется');
  window.dispatchEvent(new CustomEvent('abai:hw', { detail: { type: 'i2c', devices: [{ addr: '0x76', n: 118 }] } }));
  ok(D.has('0x76') && A.count() === nF + 2 && A.list()[0].k === 'ev.sensor.detect' && P.isBound('meteo'), 'после «Забыть» тот же датчик распознаётся заново (новая запись в журнале)');
  S.cal.set({ Rth: 7.38, h1: 2.31, kirTol: 3.9 }, { src: 'file' }); window.I18N.set('ru');
  ok(/R_th = 7,38 K\/W/.test(SA.formulaText('ir_cigre')) && /h\(v\) = 5,7 \+ 2,31·v/.test(SA.formulaText('meteo_h')) && /≤ 3,9 K/.test(SA.formulaText('kirchhoff')), 'после калибровки формулы показывают уже откалиброванные коэффициенты (R_th 7,38; h₁ 2,31; допуск 3,9 К)', SA.formulaText('ir_cigre'));
  S.cal.reset();

  if (demo) {
    D.remove('0x48'); const evP2 = []; window.addEventListener('abai:sensor-probe', e => evP2.push(e.detail));
    const slow = SA.hotplug('0x48', { pace: 8 }); const busyNow = SA.busy(), bz = await SA.hotplug('0x40', { pace: 0 }); const fin = await slow;
    ok(busyNow === '0x48' && bz.reason === 'BUSY' && fin.ok && fin.isNew && SA.busy() === '' && evP2.some(x => x.addr === '0x48' && x.step === 5), 'DEMO: пока идёт распознавание одного датчика, второе подключение → BUSY; после завершения busy() пуст');
    D.remove('0x48'); const slow2 = SA.hotplug('0x48', { pace: 8 }); S.session.end(); const lo = await slow2;
    ok(lo.ok === false && lo.reason === 'AUTH' && !D.has('0x48') && SA.busy() === '', 'DEMO: пользователь вышел во время распознавания → AUTH, запись не создаётся');
  }
  /* итоговое состояние журнала: все записи этапа — в подразделе «Датчики и оборудование» */
  const det = A.list().filter(e => e.k === 'ev.sensor.detect' || e.k === 'ev.sensor.forget');
  ok(det.length >= 6 && det.every(e => A.section(e) === 'sensors' && e.cat === 'SENSOR'), 'все записи распознавания и «Забыть» лежат в подразделе журнала «Датчики и оборудование»', String(det.length));
}

/* ======================= ГРУППА 17: обучение PINN (этап 5), DEMO ======================= */
async function groupTrainerDemo() {
  env5(true); const S = window.Store, PT = window.PINNTrainer, A = S.audit, P = window.PINN;
  head('[17] Обучение PINN (этап 5), DEMO_MODE=true: 5-летний архив НТЭК, калибровка по шагам, точность, права, журнал, откат');
  ok(Object.isFrozen(PT) && Object.isFrozen(PT.REF) && PT.REF.name === 'NTEK-2021-2026' && PT.REF.days === 1826 && PT.REF.storms === 42 && PT.REF.relax === 14 && PT.REF.clog === 38 && PT.REF.Tmin === -52 && PT.REF.Tmax === 32 && PT.REF.truth.Rth === 7.45 && PT.REF.truth.h1 === 2.35, 'эталон по ТЗ: «НТЭК 2021–2026», 1 826 суток, −52…+32 °C, 42 чёрные метели, 14 релаксаций болтов, 38 случаев снега на оптике');
  ok(PT.R_WARN === 45 && PT.REL === 0.03 && PT.fmtPct(99.9712) === '99.97' && PT.fmtPct(5) === '5.00' && PT.fmtPct(null) === '—' && PT.fmtPct(NaN) === '—', 'порог релаксации 45 мкОм, допуск 3 %, формат процентов');

  /* генератор случайных чисел и архив */
  const r1 = PT.rng(5), r2 = PT.rng(5), r3 = PT.rng(6), pick = g => [g.u(), g.n(), g.range(2, 3), g.int(1, 6)];
  const rr = PT.rng(1); let mn = 1, mx = 0, sum = 0, sn = 0, sn2 = 0; const NN = 20000; for (let i = 0; i < NN; i++) { const u = rr.u(); mn = Math.min(mn, u); mx = Math.max(mx, u); sum += u; } const rg2 = PT.rng(2); for (let i = 0; i < NN; i++) { const x = rg2.n(); sn += x; sn2 += x * x; }
  ok(JSON.stringify(pick(r1)) === JSON.stringify(pick(r2)) && JSON.stringify(pick(PT.rng(5))) !== JSON.stringify(pick(r3)) && mn >= 0 && mx < 1 && near(sum / NN, 0.5, 0.01) && near(sn / NN, 0, 0.03) && near(sn2 / NN, 1, 0.05), 'генератор случайных чисел детерминирован по seed; u ∈ [0, 1), среднее 0,5; нормальный шум: среднее 0, дисперсия 1');
  const a = PT.genArchive(), sm = PT.summary(a);
  ok(a.n === 43824 && a.n === PT.REF.days * 24 && sm.rows === 43824 && sm.minTa === -52 && sm.maxTa === 32 && sm.accidents.storm === 42 && sm.accidents.relax === 14 && sm.accidents.clog === 38 && sm.synthetic === true && sm.src === 'ref5y' && sm.hasLabels && sm.hasWind && sm.hasTime, 'архив: 43 824 почасовые записи (1 826 суток), T_возд −52…+32 °C, ровно 42 / 14 / 38 аварий, помечен «синтетический»', JSON.stringify(sm));
  ok(new Date(sm.from).toISOString() === '2021-07-01T00:00:00.000Z' && new Date(sm.to).toISOString() === '2026-06-30T23:00:00.000Z' && Math.round((sm.to - sm.from) / 36e5) + 1 === 43824, 'период архива: 2021-07-01 … 2026-06-30, без пропусков по часам');
  let finite = true, inRange = true; const cls = [0, 0, 0, 0];
  for (let i = 0; i < a.n; i++) { if (!isFinite(a.T[i] + a.Ta[i] + a.I[i] + a.v[i] + a.R[i])) finite = false; if (a.Ta[i] < -52.0001 || a.Ta[i] > 32.0001 || a.v[i] < 0 || a.v[i] > 40 || a.I[i] < 0 || a.I[i] > 700 || a.y[i] > 3) inRange = false; cls[a.y[i]]++; }
  ok(finite && inRange && cls[0] > 40000 && cls[1] > 100 && cls[2] > 100 && cls[3] > 100, 'записи конечны и в физичных пределах (ветер ≤ 40 м/с, ток ≤ 700 А); метки 0–3 (норма · метель · релаксация · оптика) все присутствуют', cls.join('/'));
  const a2 = PT.genArchive(), a3 = PT.genArchive({ seed: 7 }); let same = true, diff = 0; for (let i = 0; i < a.n; i += 53) { if (a.T[i] !== a2.T[i] || a.R[i] !== a2.R[i] || a.y[i] !== a2.y[i]) same = false; if (a.T[i] !== a3.T[i]) diff++; }
  ok(same && diff > 100, 'архив детерминирован: тот же seed → те же записи, другой seed → другие', 'diff=' + diff);
  const csv = PT.archiveCsv(a), lines = csv.split('\n');
  ok(lines[0] === 'ts,T,Ta,I,v,R_per,label' && lines.length === 43826 && lines[43825] === '' && /^2021-07-01T00:00:00\.000Z,/.test(lines[1]), 'выгрузка CSV: заголовок ts,T,Ta,I,v,R_per,label и 43 824 строки по часам, начиная с 2021-07-01');
  const pr = PT.parseArchive(csv, 'ntek.csv'), ps = pr.ok && PT.summary(pr.arch);
  ok(pr.ok && pr.bad === 0 && pr.arch.n === a.n && ps.src === 'file' && ps.synthetic === false && ps.name === 'ntek.csv' && JSON.stringify(ps.accidents) === JSON.stringify(sm.accidents) && near(pr.arch.T[1000], a.T[1000], 0.006) && near(pr.arch.R[1000], a.R[1000], 0.006) && pr.arch.y[5000] === a.y[5000] && ps.from === sm.from, 'CSV → parseArchive возвращает тот же архив (источник «file», не «синтетический»), без битых строк');

  /* разбор файлов пользователя */
  const ru = PT.parseArchive('temp;t_air;current;wind;R_пер;метка\n' + Array.from({ length: 300 }, (_, i) => (40 + i % 5 * 0.1).toFixed(1).replace('.', ',') + ';-20,5;500;3,2;15;' + (i % 50 === 0 ? 'blizzard' : 'normal')).join('\n'), 'ru.csv');
  ok(ru.ok && ru.arch.n === 300 && ru.arch.T[1] === 40.1 && ru.arch.Ta[0] === -20.5 && ru.arch.v[0] === 3.2 && ru.arch.y[0] === 1 && ru.arch.y[1] === 0 && PT.summary(ru.arch).hasTime === false && PT.summary(ru.arch).hasWind === true, 'файл с «;», десятичной запятой, синонимами колонок (temp, t_air, current, wind, R_пер, метка) и словесными метками; без времени — почасовые записи');
  const js = PT.parseArchive(JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ ts: 1.6e12 + i * 3600e3, temp: 40 + (i % 5) * 0.1, t_air: -20, current: 500, wind: 3, r_per: 15, class: 'normal' }))), 'x.json');
  ok(js.ok && js.arch.n === 300 && js.arch.y[0] === 0 && js.arch.ts[1] - js.arch.ts[0] === 3600e3 && PT.summary(js.arch).hasTime, 'JSON-массив объектов читается так же; метки времени сохраняются');
  const nl = PT.parseArchive(lines.slice(0, 5001).map(l => l.split(',').slice(0, 6).join(',')).join('\n'), 'nolab.csv');
  ok(nl.ok && nl.arch.n === 5000 && nl.arch.y === null && PT.summary(nl.arch).hasLabels === false && PT.summary(nl.arch).accidents === null, 'файл без колонки меток: читается, метки отсутствуют (аварии не считаются)');
  const mkBad = pct => 'T;Ta;I;v;R;label\n' + Array.from({ length: 400 }, (_, i) => (i % pct === 0 ? 'x;1;2;3;4;0' : '40,5;-20,1;500;3,2;15;normal')).join('\n');
  const okBad = PT.parseArchive(mkBad(10), 'x');
  ok(PT.parseArchive('', 'x').reason === 'EMPTY' && PT.parseArchive('  \n ', 'x').reason === 'EMPTY' && PT.parseArchive(null, 'x').reason === 'EMPTY' && PT.parseArchive(42, 'x').reason === 'EMPTY' && PT.parseArchive('abc', 'x').reason === 'FORMAT' && PT.parseArchive('[1,2,3]', 'x.json').reason === 'FORMAT' && PT.parseArchive('{"a":1}', 'x.json').reason === 'FORMAT' && PT.parseArchive('{не json', 'x.json').reason === 'FORMAT' &&
    PT.parseArchive('T,Ta,I\n1,2,3\n4,5,6', 'x').reason === 'COLUMNS' && PT.parseArchive('T,Ta,I\n1,2,3\n4,5,6', 'x').missing.join() === 'R' && PT.parseArchive('T,Ta,I,R\n' + '40,-20,500,15\n'.repeat(50), 'x').reason === 'TOO_FEW' && PT.parseArchive('x'.repeat(12e6 + 1), 'x').reason === 'TOO_BIG', 'ошибки разбора: пусто (EMPTY), не таблица (FORMAT), нет колонки R (COLUMNS + список), меньше 200 записей (TOO_FEW), больше 12 МБ (TOO_BIG)');
  ok(PT.parseArchive(mkBad(3), 'x').reason === 'TOO_MANY_BAD' && okBad.ok && okBad.bad === 40 && okBad.arch.n === 360, 'битые строки пропускаются и считаются (10 % → принято 360, пропущено 40); больше 20 % → TOO_MANY_BAD');
  const wild = PT.parseArchive('T;Ta;I;v;R;label\n' + 'constructor;1;2;3;4;0\n'.repeat(2) + Array.from({ length: 300 }, () => '40;-20;500;3;15;__proto__').join('\n'), 'x');
  ok(wild.ok === false && wild.reason === 'TOO_FEW' && Object.keys(Object.prototype).length === Object.keys(Object.getPrototypeOf({})).length && ({}).polluted === undefined, 'метка «__proto__» / «constructor» в файле — битая строка, а не обращение к прототипу');

  /* классификатор — по физическому критерию */
  const cal0 = P.core.mk({ Rth: 7.45, h1: 2.35, kirTol: 6 }), K = P.core, Tn = K.tempSS(500, 15, -20, 3, cal0), Tr = K.tempSS(500, 60, -20, 3, cal0);
  ok(PT.classify(Tn, -20, 500, 3, 15, cal0, K) === 0 && PT.classify(Tn + 30, -20, 500, 3, 15, cal0, K) === 1 && PT.classify(Tn - 30, -20, 500, 3, 15, cal0, K) === 3 && PT.classify(Tr, -20, 500, 3, 60, cal0, K) === 2 && PT.classify(Tn + 3, -20, 500, 3, 15, cal0, K) === 0, 'классификатор: норма 0; всплеск ИК выше допуска → 1 «ложная тревога»; ИК ниже расчёта → 3 «слепая оптика»; R_пер > 45 мкОм при сходящейся T → 2 «релаксация»; в допуске — норма');

  /* загрузка эталона, права, пробный прогон */
  const evA = [], evT = [], evC = []; window.addEventListener('abai:archive', e => evA.push(e.detail)); window.addEventListener('abai:train', e => evT.push(e.detail)); window.addEventListener('abai:pinncal', e => evC.push(e.detail));
  ok(PT.archive() === null && PT.last() === null && PT.busy() === null && (await PT.train(null, { pace: 0 })).reason === 'NO_DATA', 'до загрузки: архива и результатов нет, ничего не выполняется; обучение без архива → NO_DATA');
  const rdef = P.core.rthEff(P.cal(), 0), tdef = P.core.tempSS(780, 15, -20, 0, P.cal());
  ok(near(rdef, 6.991, 0.005) && P.cal().kirTol === 6, 'до обучения ядро PINN работает на прежних константах (R_th ≈ 6,991 К/Вт, допуск 6 К)', String(rdef));
  const lr = await PT.loadReference({ pace: 0 });
  ok(lr.ok && lr.summary.rows === 43824 && PT.archive() === lr.arch && evA.length === 1 && evA[0].summary.rows === 43824 && lr.summary.src === 'ref5y', 'loadReference (DEMO): эталонный архив загружен, событие abai:archive {summary}');
  await asOperator();
  const tp = await PT.train(null, { pace: 0 });
  ok(tp.ok === false && tp.reason === 'PERM' && S.cal.isDefault() && A.list().every(e => e.cat !== 'PINN_TRAIN'), 'диспетчер: обучение → PERM; коэффициенты и журнал не тронуты');
  const nL = A.count(), dry = await PT.train(null, { pace: 0, dry: true });
  ok(dry.ok && dry.saved === false && S.cal.isDefault() && A.count() === nL && dry.accAfter > 99, 'пробный прогон (dry): права не нужны, ничего не сохраняет и не пишет в журнал, но точность считает');
  ok(PT.resetCal().reason === 'PERM' && PT.last() !== null, 'сброс калибровки диспетчером → PERM');

  /* обучение: администратор */
  await asAdmin(); evT.length = 0; const prog = [], tr = await PT.train(null, { pace: 0, onProgress: d => prog.push({ stage: d.stage, pct: d.pct, rows: d.rows }) });
  ok(tr.ok && tr.saved === true && tr.rows === 43824 && tr.split === 35059 && tr.ctrl === 8765 && tr.accBefore > 90 && tr.accBefore < 98 && tr.accAfter >= 99.5 && tr.accCtrl >= 99.5 && tr.accAfter - tr.accBefore >= 3, 'обучение (админ): 80 % записей — обучение, последние 20 % (≈ год) — контроль; точность растёт с ≈ 94,5 % до ≥ 99,5 %', JSON.stringify([tr.accBefore, tr.accAfter, tr.accCtrl]));
  ok(tr.steps.map(s => s.id).join() === 'base,rth,wind,joint,kir' && tr.steps.every((s, i) => s.acc != null && (i === 0 || s.acc >= tr.steps[i - 1].acc - 0.01)) && near(tr.steps[0].acc, tr.accBefore, 0.01) && near(tr.steps[4].acc, tr.accAfter, 0.05), 'шаги калибровки: база → R_тепл → ветер → совместное уточнение → допуск Кирхгофа; после каждого шага точность не падает', tr.steps.map(s => s.id + ':' + s.acc.toFixed(2)).join(' '));
  const tru = PT.REF.truth;
  ok(near(tr.vals.Rth, tru.Rth, 0.2) && near(tr.vals.h1, tru.h1, 0.15) && tr.vals.kirTol >= 1 && tr.vals.kirTol <= 8 && tr.cal0.Rth === 6.99 && tr.cal0.h1 === 3.8 && tr.cal0.kirTol === 6 && tr.truth.Rth === 7.45, 'калибровка нашла «истинные» коэффициенты генератора (R_тепл 7,45 ± 0,2; h₁ 2,35 ± 0,15), допуск Кирхгофа уточнён; до обучения — заводские 6,99 / 3,8 / 6', JSON.stringify(tr.vals));
  const cm = S.cal.meta();
  ok(JSON.stringify(S.cal.vals()) === JSON.stringify(tr.vals) && !S.cal.isDefault() && cm.src === 'ref5y' && cm.name === 'NTEK-2021-2026' && cm.records === 43824 && near(cm.accAfter, tr.accAfter, 0.01) && cm.by === 'Левицкий А.Р.', 'коэффициенты сохранены в Store.cal с метаданными: источник ref5y, имя архива, 43 824 записи, точность, автор', JSON.stringify(cm));
  ok(evC.length === 1 && evC[0].vals.Rth === tr.vals.Rth && evC[0].old.Rth === 6.99, 'другие вкладки узнают о новых коэффициентах: событие abai:pinncal {old, vals} / Store.sync');
  ok(tr.conf.length === 4 && tr.conf.every(r => r.length === 4) && [].concat.apply([], tr.conf).reduce((s, x) => s + x, 0) === tr.ctrl, 'матрица ошибок 4×4 по контрольной выборке: сумма клеток = размер выборки (8 765)');
  ok(tr.accidents.storm === 42 && tr.accidents.relax === 14 && tr.accidents.clog === 38 && PT.last() === tr && PT.busy() === null, 'результат содержит счёт аварий архива (42 / 14 / 38), PINNTrainer.last() отдаёт его, занятость снята');
  const stg = prog.map(p => p.stage).filter((s, i, ar) => ar.indexOf(s) === i).join();
  ok(stg === 'scan,base,rth,wind,joint,kir,check,done' && prog.every((p, i) => i === 0 || p.pct >= prog[i - 1].pct) && prog[prog.length - 1].pct === 100 && prog[prog.length - 1].rows === 43824 && prog.filter(p => p.stage === 'scan').length >= 10 && evT.length === prog.length, 'ход обучения (abai:train): чтение → базовая точность → R_тепл → ветер → совместное уточнение → допуск Кирхгофа → контроль → готово; проценты растут до 100, счётчик записей доходит до 43 824', stg);

  /* журнал */
  const le = A.list()[0], tx = textsOf(le);
  ok(le.cat === 'PINN_TRAIN' && le.k === 'ev.pinn.train' && le.node === 'PINN-CORE' && le.p.n === 43824 && le.p.storm === 42 && le.p.relax === 14 && le.p.clog === 38 && le.p.src === '§tr.src.ref' && le.undo && le.undo.kind === 'pinncal' && le.old.indexOf('%') > 0 && A.section(le) === 'pinn' && le.user === 'Левицкий А.Р.', 'журнал: PINN_TRAIN / ev.pinn.train (узел PINN-CORE, 43 824 записи, разобрано аварий 42 / 14 / 38, источник — ключ «§tr.src.ref»), есть откат (undo), подраздел «PINN»');
  ok(textsOk(le) && tx.every(s => s.indexOf(le.p.after) >= 0 && s.indexOf('43824') >= 0 && s.indexOf(' 42') >= 0 && s.indexOf(' 14') >= 0 && s.indexOf(' 38') >= 0) && new Set(tx).size === 6, 'запись обучения читается на всех 6 языках (разные тексты, без «{…}» и «§»)', tx[1]);

  /* связь с ядром PINN */
  const cal = P.cal(), rc10 = P.core.rthEff(cal, 10), tcal = P.core.tempSS(780, 15, -20, 0, cal);
  ok(near(P.core.rthEff(cal, 0), tr.vals.Rth, 1e-9) && near(rc10, tr.vals.Rth * 5.7 / (5.7 + tr.vals.h1 * 10), 1e-9) && cal.kirTol === tr.vals.kirTol && tcal - tdef > 2 && tcal - tdef < 6, 'ядро PINN сразу работает на новых коэффициентах: R_th(v) = R_th(0)·h₀/(h₀ + h₁·v), допуск Кирхгофа из калибровки; расчётная температура стыка сдвинулась', 'ΔT=' + (tcal - tdef).toFixed(2));

  /* откат записи обучения */
  await asOperator(); const rbO = A.rollback(le.id); ok(rbO.reason === 'PERM' && !S.cal.isDefault() && A.find(le.id).rb === false, 'диспетчер не может откатить запись обучения (PERM)');
  await asAdmin(); const rbA = A.rollback(le.id), top = A.list()[0];
  ok(rbA.ok && S.cal.isDefault() && S.cal.meta() === null && A.find(le.id).rb === true && top.cat === 'ROLLBACK' && A.section(top) === 'system' && A.rollback(le.id).reason === 'DONE', 'админ откатывает запись обучения: коэффициенты и метаданные — как до обучения (заводские), запись помечена, появляется запись ROLLBACK; повторный откат → DONE');
  ok(near(P.core.rthEff(P.cal(), 0), 6.991, 0.005), 'после отката ядро PINN снова на заводских константах (R_th ≈ 6,991)');

  /* сброс калибровки */
  S.cal.set({ Rth: 7.2, h1: 2.5, kirTol: 4 }, { src: 'file', name: 'x.csv', records: 500 }); const nR = A.count();
  const rc = PT.resetCal(), lr2 = A.list()[0];
  ok(rc.ok && !rc.same && S.cal.isDefault() && S.cal.meta() === null && A.count() === nR + 1 && lr2.k === 'ev.pinn.calreset' && lr2.cat === 'PINN_TRAIN' && lr2.undo.kind === 'pinncal' && textsOk(lr2), 'сброс калибровки (админ): заводские значения, запись PINN_TRAIN / ev.pinn.calreset с откатом, читается на 6 языках');
  ok(PT.resetCal().same === true && A.count() === nR + 1, 'повторный сброс при заводских значениях — без записи в журнал');
  ok(A.rollback(lr2.id).ok && S.cal.vals().Rth === 7.2 && S.cal.meta().src === 'file' && S.cal.meta().name === 'x.csv', 'откат сброса возвращает прежние коэффициенты вместе с метаданными'); S.cal.reset();

  /* файл без меток и битые данные */
  const nl2 = await PT.train(nl.arch, { pace: 0, dry: true });
  ok(nl2.ok && nl2.accBefore === null && nl2.accAfter === null && nl2.accCtrl === null && nl2.hasLabels === false && nl2.conf === null && near(nl2.vals.Rth, 7.45, 0.3) && nl2.vals.kirTol >= 0.5, 'файл без меток: калибруются R_тепл и h₁, допуск — из разброса невязок; точность честно не считается (null)', JSON.stringify(nl2.vals));
  const ba = PT.genArchive(); ba.T[10] = NaN; const bd = await PT.train(ba, { pace: 0, dry: true });
  ok(bd.ok === false && bd.reason === 'BAD_DATA' && bd.bad === 1 && S.cal.isDefault(), 'запись с NaN в архиве: обучение прервано (BAD_DATA), коэффициенты не тронуты');

  /* занятость и прерывание */
  await PT.loadReference({ pace: 0 }); const slow = PT.train(null, { pace: 24, dry: true }); await sleep(10);
  ok(PT.busy() === 'train' && (await PT.train(null, { pace: 0, dry: true })).reason === 'BUSY' && (await PT.crash.run('t5', { pace: 0 })).reason === 'BUSY' && PT.loadText('x', 'x').reason === 'BUSY' && (await PT.loadReference({ pace: 0 })).reason === 'BUSY' && PT.resetCal().reason === 'BUSY', 'пока идёт обучение, остальные операции модуля (второе обучение, краш-тест, загрузка архива, сброс) → BUSY');
  const sr = await slow; ok(sr.ok && PT.busy() === null, 'обучение заканчивается, занятость снимается');
  const before = JSON.stringify(S.cal.vals()), nZ = A.count(), slow2 = PT.train(null, { pace: 24 }); await sleep(30); PT.clear(); const ab = await slow2;
  ok(ab.ok === false && ab.reason === 'ABORT' && JSON.stringify(S.cal.vals()) === before && A.count() === nZ && PT.archive() === null && PT.last() === null && PT.busy() === null, 'выход из системы (clear) прерывает идущее обучение: ABORT, коэффициенты и журнал не тронуты, архив и результаты стёрты');
}

/* ======================= ГРУППА 18: краш-тесты (этап 5) ======================= */
async function groupCrash() {
  env5(true); const S = window.Store, PT = window.PINNTrainer, CT = PT.crash, A = S.audit, P = window.PINN;
  head('[18] Краш-тесты (этап 5): 6 испытаний в песочнице, протокол ΔT · реакция · точность · PASS, запись CRASH_TEST в журнал аудита');
  ok(Object.isFrozen(CT) && Object.isFrozen(CT.IDS) && CT.IDS.join() === 't1,t2,t3,t4,t5,t6' && ['pt.t1', 'pt.t2', 'pt.t3', 'pt.t4', 'pt.t5', 'pt.t6'].every(k => LANGS.every(l => window.I18N.t(k, null, l).length > 5)), '6 испытаний t1…t6, названия переведены на все 6 языков');
  await asOperator();                                                                                          // краш-тесты открыты любому вошедшему: права не нужны
  const snap = () => { const o = {}; for (let i = 0; i < global.localStorage.length; i++) { const k = global.localStorage.key(i); if (k !== 'abai.audit' && k !== 'abai.sync.bus') o[k] = global.localStorage.getItem(k); } return JSON.stringify(o); };
  const stP = () => { const s = P.state(); return JSON.stringify([s.scenario, s.alarm.active, s.ats, s.in1, s.source, s.T, s.I]); };
  const st0 = snap(), pl0 = JSON.stringify(S.plugins.list().map(p => [p.id, p.on, p.params])), thr0 = JSON.stringify(S.thr.all()), cal0 = JSON.stringify(S.cal.vals()), ps0 = stP(), pk0 = Object.keys(Object.prototype).length, snsr0 = JSON.stringify(S.sensors.list());
  const evC = []; window.addEventListener('abai:crash', e => evC.push(e.detail));
  const n0 = A.count(), all = await CT.runAll({ pace: 0 });
  ok(all.ok && all.total === 6 && all.pass === 6 && all.fail === 0 && all.allPass === true && all.acc >= 99 && all.acc <= 100, 'прогон «все 6» (диспетчер): 6 из 6 PASS, средняя точность ≥ 99 %', 'acc=' + all.acc);
  const R = {}; all.results.forEach(r => { R[r.id] = r; });
  ok(all.results.every(r => r.ok === true && r.pass === true && isFinite(r.dT) && r.dT > 0 && isFinite(r.acc) && r.acc >= 0 && r.acc <= 100 && r.react && isFinite(r.react.v) && ['ms', 's', 'min', 'h', 'd'].indexOf(r.react.u) >= 0 && typeof r.cpuMs === 'number' && r.cpuMs >= 0 && typeof r.ts === 'number' && /^TX-\d+$/.test(r.tx)), 'протокол каждого испытания: ΔT, реакция {значение, единица}, точность, PASS, затраченное время, номер записи журнала');
  ok(R.t1.m.spikes >= 10 && R.t1.m.filtered === R.t1.m.spikes && R.t1.m.kept === 0 && R.t1.m.naive >= R.t1.m.spikes && R.t1.m.wind >= 35 && R.t1.m.air <= -50 && R.t1.acc >= 99.5 && R.t1.reactMs <= 250 && R.t1.dT >= 30, '№1 «Чёрная метель»: все всплески ИК погашены, «тревоги ΔT > 25 К» на выходе нет (без фильтра их было бы много), ошибка выхода ≤ 2 К в ≥ 99,5 % времени, реакция ≤ 250 мс', JSON.stringify(R.t1.m));
  ok(R.t2.m.lead >= 5 && R.t2.m.lead <= 7 && R.t2.acc >= 95 && R.t2.m.rulErr <= 5 && R.t2.dT === 160 && R.t2.react.u === 'd', '№2 «Лавинная релаксация»: предупреждение за 5–7 суток до отказа, ошибка RUL ≤ 5 %, точность ≥ 95 %', JSON.stringify(R.t2.m));
  ok(R.t3.m.maxErr <= 2 && R.t3.m.step <= 1 && R.t3.reactMs <= 1000 && R.t3.m.back !== null && R.t3.acc >= 99, '№3 «Слепая оптика»: слепота найдена ≤ 1 с, ошибка выхода ≤ 2 К, скачок при переключении на виртуальный датчик ≤ 1 К, возврат ИК без скачка', JSON.stringify(R.t3.m));
  ok(R.t4.m.dgu === 1 && R.t4.m.minV >= R.t4.m.umin && R.t4.m.minT >= -40 && R.t4.reactMs <= 60000 && near(R.t4.dT, 36.6, 0.05) && R.t4.acc === 100, '№4 «Блэкаут 0 В, −55 °C»: ДГУ запущен автоматически ≤ 60 с, шина LTO держит контроллер (V_dc ≥ U_min), шкаф LTO не холоднее −40 °C', JSON.stringify(R.t4.m));
  ok(R.t5.m.spoofs === 24 && R.t5.m.rejected === 24 && R.t5.m.missed === 0 && R.t5.m.falseRej === 0 && R.t5.m.genuine === 456 && R.t5.m.jump > 40, '№5 «Спуфинг»: 24 поддельных пакета отвергнуты, пропущено 0, настоящих пакетов (включая скачок нагрузки 420 → 700 А) ложно отвергнуто 0', JSON.stringify(R.t5.m));
  ok(R.t6.m.valid === 1500 && R.t6.m.got === 1500 && R.t6.m.rate === 50 && R.t6.m.dropped === 0 && R.t6.m.polluted === 0 && R.t6.m.alarmGot === R.t6.m.alarms && R.t6.m.loss === 0 && R.t6.m.over === 1 && R.t6.m.maxBuf <= 2 * 4096 + 96 && R.t6.m.bufEnd === 0 && R.t6.acc >= 99 && R.t6.reactMs <= 50 && near(R.t6.dT, 52.6, 0.05), '№6 «Шторм телеметрии»: 1 500 пакетов по 50/с с битыми кадрами — ни один аварийный не потерян, прототип не загрязнён, буфер ограничен, перегрузка ×2 сбрасывается, разбор аварийного пакета ≤ 50 мс', JSON.stringify(R.t6.m));

  /* журнал */
  const la = A.list().slice(0, 6).reverse();
  ok(A.count() === n0 + 6 && la.every((e, i) => e.cat === 'CRASH_TEST' && e.k === 'ev.pinn.crashtest' && e.p.id === 't' + (i + 1) && e.nw === 'PASS' && e.node === 'PINN-CORE' && e.user === 'Соколов И.В.' && A.section(e) === 'pinn' && e.p.res === '§pt.pass' && e.p.name === '§pt.t' + (i + 1)), 'журнал: 6 записей CRASH_TEST / ev.pinn.crashtest (t1…t6) от имени диспетчера, результат PASS, подраздел «PINN»');
  ok(la.every(textsOk) && la.every(e => LANGS.every((l, i) => textsOf(e)[i].indexOf(window.I18N.t('pt.' + e.p.id, null, l)) >= 0 && textsOf(e)[i].indexOf(window.I18N.t('pt.pass', null, l)) >= 0)), 'протокол в журнале читается на всех 6 языках: название испытания, ΔT, реакция с единицей, точность, PASS; без «{…}» и «§»');
  ok(evC.length === 12 && evC.every((d, i) => d.id === 't' + (Math.floor(i / 2) + 1) && d.phase === (i % 2 ? 'done' : 'start')) && evC.filter(d => d.phase === 'done').every(d => d.result.pass === true), 'события abai:crash: start / done по каждому испытанию по порядку, в done — результат');
  CT.clear(); const fa = CT.fromAudit();
  ok(Object.keys(CT.results()).length === 0 && Object.keys(fa).length === 6 && CT.IDS.every(id => fa[id].pass === true && fa[id].fromLog === true && isFinite(fa[id].acc) && fa[id].tx === R[id].tx && fa[id].by === 'Соколов И.В.' && /^[a-z]+$/.test(fa[id].react.u)), 'после «перезагрузки» (результаты вкладки стёрты) протокол восстанавливается из журнала: 6 испытаний с номером записи и автором');

  /* песочница: живое состояние не тронуто */
  ok(snap() === st0 && JSON.stringify(S.plugins.list().map(p => [p.id, p.on, p.params])) === pl0 && JSON.stringify(S.thr.all()) === thr0 && JSON.stringify(S.cal.vals()) === cal0 && stP() === ps0 && Object.keys(Object.prototype).length === pk0 && JSON.stringify(S.sensors.list()) === snsr0, 'песочница: после 6 испытаний плагины, уставки, коэффициенты, реестр датчиков, состояние подстанции и localStorage (кроме журнала) не изменились; прототип объектов не загрязнён');

  /* воспроизводимость */
  const x1 = await CT.run('t1', { pace: 0, dry: true }), x2 = await CT.run('t1', { pace: 0, dry: true }), x3 = await CT.run('t1', { pace: 0, dry: true, seed: 3 });
  ok(JSON.stringify(x1.m) === JSON.stringify(x2.m) && x1.acc === x2.acc && (x3.m.spikes !== x1.m.spikes || x3.acc !== x1.acc) && x1.tx === undefined && A.count() === n0 + 6, 'результаты воспроизводимы (одинаковый seed → одинаковые метрики), другой seed → другой прогон; dry — без записи в журнал');
  ok((await CT.run('t9', { pace: 0 })).reason === 'NO_TEST' && (await CT.run('__proto__', { pace: 0 })).reason === 'NO_TEST' && (await CT.run('constructor', { pace: 0 })).reason === 'NO_TEST' && (await CT.run(null, { pace: 0 })).reason === 'NO_TEST' && (await CT.run(5, { pace: 0 })).reason === 'NO_TEST' && A.count() === n0 + 6, 'неизвестный номер, «__proto__», «constructor», null, число → NO_TEST, в журнал ничего не пишется');

  /* зависимость от действующей конфигурации */
  ok(JSON.stringify(CT.config()) === '{"guardOn":true,"holdS":6,"filterOn":true,"dguOn":true,"delayS":3,"umin":198,"tmax":85}', 'конфигурация испытаний берётся из действующих настроек: фильтр Кирхгофа и LWIR-фильтр вкл., пауза 6 с, ДГУ вкл., задержка 3 с, U_min 198 В, T_max 85 °C', JSON.stringify(CT.config()));
  const g0 = await CT.run('t1', { pace: 0, dry: true, cfg: { guardOn: false } }), d0 = await CT.run('t4', { pace: 0, dry: true, cfg: { dguOn: false } }), f0 = await CT.run('t3', { pace: 0, dry: true, cfg: { filterOn: false } });
  ok(g0.pass === false && g0.m.filtered === 0 && g0.m.kept > 0 && d0.pass === false && d0.m.dgu === 0 && d0.react === null && f0.m.maxErr >= R.t3.m.maxErr, 'выключили защиту — испытание это показывает: без Kirchhoff Guard тест №1 не проходит (всплески не гасятся), без ДГУ тест №4 не проходит (запуска нет), без LWIR-фильтра ошибка №3 не меньше');
  await asAdmin(); S.plugins.setOn('PINN-KIRCHHOFF-GUARD', false); S.plugins.setOn('LTO-DGU-STARTER', false); S.thr.set('U_min', 205);
  const cfgOff = CT.config(), t1off = await CT.run('t1', { pace: 0, dry: true }), t4off = await CT.run('t4', { pace: 0, dry: true });
  ok(cfgOff.guardOn === false && cfgOff.dguOn === false && cfgOff.umin === 205 && t1off.pass === false && t4off.pass === false && t4off.m.umin === 205, 'настоящие настройки: плагины выключены в Store.plugins, U_min = 205 В в Store.thr → краш-тесты №1 и №4 провалены, порог 205 В учтён');
  S.plugins.setOn('PINN-KIRCHHOFF-GUARD', true); S.plugins.setOn('LTO-DGU-STARTER', true); S.thr.set('U_min', 198);
  ok((await CT.run('t1', { pace: 0, dry: true })).pass && (await CT.run('t4', { pace: 0, dry: true })).pass, 'плагины включены обратно — испытания снова проходят');

  /* занятость и прерывание */
  const slow = CT.run('t1', { pace: 30, dry: true }); await sleep(5);
  ok(PT.busy() === 'crash' && (await CT.run('t2', { pace: 0, dry: true })).reason === 'BUSY' && (await CT.runAll({ pace: 0, dry: true })).reason === 'BUSY', 'пока идёт испытание, второе → BUSY');
  const rs = await slow; ok(rs.ok && rs.pass && PT.busy() === null, 'испытание завершается, занятость снята');
  const nB = A.count(), ab = CT.run('t2', { pace: 40 }); await sleep(5); PT.clear(); const abr = await ab;
  ok(abr.ok === false && abr.reason === 'ABORT' && A.count() === nB && PT.busy() === null && CT.results().t2 === undefined, 'выход из системы (clear) прерывает испытание: ABORT, в журнал ничего не пишется');
  ok(Object.keys(Object.prototype).length === pk0 && ({}).polluted === undefined && ({}).p2 === undefined, 'после всех прогонов (в том числе шторма с «__proto__») прототип объектов чист');
}

/* ======================= ГРУППА 19: обучение и краш-тесты в боевом режиме ======================= */
async function groupTrainerProd() {
  env5(false); const S = window.Store, PT = window.PINNTrainer, A = S.audit, P = window.PINN;
  head('[19] Обучение PINN и краш-тесты (этап 5), DEMO_MODE=false (боевой): эталонного архива нет, только файл пользователя; права; краш-тесты работают');
  const lr = await PT.loadReference({ pace: 0 });
  ok(lr.ok === false && lr.reason === 'DEMO_ONLY' && PT.referenceCsv() === null && PT.archive() === null, 'PROD: эталонный (синтетический) архив НЕ загружается (DEMO_ONLY), его выгрузка в CSV недоступна (null)');
  ok(S.sensors.list().length === 0 && S.cal.isDefault() && A.list().every(e => e.k !== 'ev.pinn.train'), 'PROD: ни обученных коэффициентов, ни обнаруженных датчиков, ни записей обучения по умолчанию нет');
  /* пользовательский файл — настоящий путь в боевой сборке */
  const text = PT.archiveCsv(PT.genArchive()), ld = PT.loadText(text, 'ntek-real.csv');
  ok(ld.ok && ld.summary.src === 'file' && ld.summary.synthetic === false && ld.summary.name === 'ntek-real.csv' && ld.summary.rows === 43824 && PT.archive() === ld.arch, 'PROD: файл пользователя (.csv) загружается как «file», не «синтетический»; архив принят');
  await asOperator(); const tp = await PT.train(null, { pace: 0 });
  ok(tp.ok === false && tp.reason === 'PERM' && S.cal.isDefault(), 'PROD: диспетчер не может запустить обучение (PERM)');
  await asAdmin(); const tr = await PT.train(null, { pace: 0 }), le = A.list()[0], cm = S.cal.meta();
  ok(tr.ok && tr.saved && tr.accAfter >= 99.5 && tr.accAfter > tr.accBefore && cm.src === 'file' && cm.name === 'ntek-real.csv' && cm.records === 43824, 'PROD: администратор обучает PINN по файлу; коэффициенты сохранены с источником «file» и именем файла', JSON.stringify([tr.accBefore, tr.accAfter]));
  ok(le.k === 'ev.pinn.train' && le.p.src === '§tr.src.file' && le.p.storm === 42 && le.p.relax === 14 && le.p.clog === 38 && textsOk(le) && textsOf(le)[0].indexOf('файл') >= 0 && textsOf(le)[1].toLowerCase().indexOf('file') >= 0, 'журнал: источник «файл пользователя» (§tr.src.file), на английском — «file»');
  ok(A.rollback(le.id).ok && S.cal.isDefault() && S.cal.meta() === null, 'откат записи обучения возвращает заводские коэффициенты');
  /* файл без меток аварий: обучение возможно, но счёт аварий в журнале — «—» (точность не считается) */
  const nlText = text.split('\n').slice(0, 8001).map(l => l.split(',').slice(0, 6).join(',')).join('\n'), nlLd = PT.loadText(nlText, 'ntek-nolabels.csv');
  const nlTr = await PT.train(null, { pace: 0 }), nle = A.list()[0];
  ok(nlLd.ok && nlLd.summary.hasLabels === false && nlLd.summary.accidents === null && nlTr.ok && nlTr.saved && nle.k === 'ev.pinn.train' && nle.p.storm === '—' && nle.p.relax === '—' && nle.p.clog === '—' && textsOk(nle), 'PROD: файл без меток аварий — обучение проходит, в журнале счёт аварий «—» (метки не заданы)', JSON.stringify([nlLd.ok, nlTr.ok, nlTr.saved, nle && nle.p]));
  ok(A.rollback(nle.id).ok && S.cal.isDefault(), 'откат записи обучения по файлу без меток тоже возвращает заводские коэффициенты');
  /* краш-тесты — не демо-элемент: работают и в боевой сборке */
  const all = await PT.crash.runAll({ pace: 0 });
  ok(all.ok && all.pass === 6 && all.allPass && A.list().slice(0, 6).every(e => e.k === 'ev.pinn.crashtest' && e.nw === 'PASS'), 'PROD: краш-тесты доступны и проходят 6 из 6, протокол попадает в журнал');
  ok(P.state().source === 'none' && S.sensors.list().length === 0, 'PROD: краш-тесты не создали ни данных подстанции (источник «none»), ни датчиков');
}

/* ======================= запуск ======================= */
(async () => {
  if (PHASE) {                                                                    // дочерний процесс: одна группа
    if (PHASE === 'crypto') groupCrypto(); else if (PHASE === 'users-demo') await groupUsers(true); else if (PHASE === 'users-prod') await groupUsers(false);
    else if (PHASE === 'hw-demo') groupHw(true); else if (PHASE === 'hw-prod') groupHw(false); else if (PHASE === 'pack') await groupPack(); else if (PHASE === 'pinn-demo') groupPinn(true); else if (PHASE === 'pinn-prod') groupPinn(false);
    else if (PHASE === 'sealed') await groupSealed(); else if (PHASE === 'plant') await groupPlant(); else if (PHASE === 'i18n') groupI18n();
    else if (PHASE === 'rx') groupRx(); else if (PHASE === 'store5') await groupStore5(); else if (PHASE === 'audit5') await groupAudit5();
    else if (PHASE === 'sensors-demo') await groupSensors(true); else if (PHASE === 'sensors-prod') await groupSensors(false);
    else if (PHASE === 'trainer-demo') await groupTrainerDemo(); else if (PHASE === 'crash') await groupCrash(); else if (PHASE === 'trainer-prod') await groupTrainerProd();
    console.log('##RESULT ' + pass + ' ' + fail); if (fail) console.log('##FAILS ' + JSON.stringify(fails)); process.exit(fail ? 1 : 0);
  }
  let P = 0, F = 0; const all = [];
  for (const ph of ['crypto', 'users-demo', 'users-prod', 'hw-demo', 'hw-prod', 'pack', 'pinn-demo', 'pinn-prod', 'sealed', 'plant', 'rx', 'store5', 'audit5', 'sensors-demo', 'sensors-prod', 'trainer-demo', 'crash', 'trainer-prod', 'i18n']) {
    const r = cp.spawnSync(process.execPath, [__filename, '--phase=' + ph], { encoding: 'utf8', timeout: 240000 });
    process.stdout.write(r.stdout.replace(/##RESULT.*\n/g, '').replace(/##FAILS.*\n/g, '')); if (r.stderr) process.stdout.write(r.stderr);
    const m = /##RESULT (\d+) (\d+)/.exec(r.stdout); if (m) { P += +m[1]; F += +m[2]; } else { F++; all.push('группа ' + ph + ' аварийно завершена (код ' + r.status + ')'); }
    const f = /##FAILS (.*)/.exec(r.stdout); if (f) all.push(...JSON.parse(f[1]));
  }
  console.log('\n==== ИТОГ (юнит-проверки этапов 4–5): ' + P + ' ✓ / ' + F + ' ✗ ====');
  if (all.length) { console.log('ПРОВАЛЫ:'); all.forEach(x => console.log(' - ' + x)); }
  process.exit(F ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
