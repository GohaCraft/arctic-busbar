/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/net-plant.js  (подстанция между устройствами: «ведущий», такты, события, команды, якорь; БЕЗ UI)

   Физику подстанции (PINN-симулятор) считает ОДНА вкладка на всех устройствах — «ведущий». Роль выдаёт сервер (аренда с подтверждением раз в ~1 с;
   сотрудники смены важнее зрителей, вкладка с живым оборудованием и видимая вкладка — важнее скрытой, подробности — pinn-simulator.js prio()).
   Остальные вкладки — ведомые: получают такты, события и полный снимок через сервер и показывают то же самое. Поэтому нагрев, подмена данных,
   блэкаут и ДГУ, запущенные на одном устройстве, происходят на всех, а счётчики и статусы («Внимание» / «Норма») не расходятся.
   Команды ведомых (переключение ввода, ДГУ, квитирование, сценарии) идут ведущему ЧЕРЕЗ СЕРВЕР: он проверяет право по сессии отправителя и сам проставляет автора
   (подделать «by» нельзя) и одноразовый номер команды, по которому ведущий записывает событие в журнал от имени автора.
   Store.sync в режиме remote направляет сюда тему 'plant': post / lead / anchor; локальные каналы между вкладками для неё отключены (всё идёт через сервер). */
(function (g) {
'use strict';
const N = g.Net; if (!N) return;
const emit = (name, detail) => { try { g.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* ok */ } };
const TICK_MS = 450, ANCHOR_MS = 1900;
let cap = null, active = null, lastTick = 0, tickBusy = false, chain = Promise.resolve(), lastAnchor = 0, anchorBusy = false, leadTtl = 3000;

const round = v => { if (typeof v === 'number') return Math.round(v * 1e4) / 1e4; if (Array.isArray(v)) return v.map(round); if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { o[k] = round(v[k]); }); return o; } return v; };
const strip = d => { const m = Object.assign({}, d); delete m.tok; return round(m); };            // токен сессии в сообщение не попадает: сервер знает отправителя по заголовку

function failed(d, e) {
  if (e && e.status === 403 && e.reason === 'NOT_LEADER' && active) active.demote();                    // сервер считает ведущим другую вкладку
  if (d && d.k === 'cmd') emit('abai:cmdfail', { name: (d.a && d.a[0]) || d.c, reason: (e && e.reason) || 'NETWORK' });
}
function post(topic, d) {
  if (topic !== 'plant' || !d || !N.opened()) return false;
  if (d.k === 'tick') {
    const now = Date.now(); if (tickBusy || now - lastTick < TICK_MS) return true;                       // такты «последний побеждает»: пропущенный не нужен, следующий придёт через полсекунды
    lastTick = now; tickBusy = true;
    N.request('POST', '/relay', { topic, msg: strip(d) }, { quiet: true, timeout: 5000 }).catch(e => failed(d, e)).then(() => { tickBusy = false; });
    return true;
  }
  const send = () => N.request('POST', '/relay', { topic, msg: strip(d) }, { quiet: true, timeout: 8000 });
  chain = chain.then(send).catch(e => failed(d, e));                                                     // события и команды — по порядку
  return true;
}

/* аренда роли ведущего: тот же интерфейс, что у локального Store.sync.lead — { is, beat, stop, id, name }, плюс settled: обещание, которое выполняется, когда сервер ответил на ПЕРВЫЙ запрос роли
   (успешно или нет) либо аренда остановлена. По нему PINN выбирает, строить ли первое состояние как ведущий или как ведомый. */
function lead(name, o) {
  o = o || {}; let is = false, dead = false, lastOk = 0, busy = false, done = null;
  const settled = new Promise(r => { done = r; });
  const prio = () => { try { return typeof o.pr === 'function' ? (+o.pr() || 0) : 0; } catch (e) { return 0; } };
  const role = next => { if (next !== is) { is = next; if (o.on) { try { o.on(is); } catch (e) { setTimeout(() => { throw e; }); } } } };
  async function beat() {
    if (dead) { done(); return is; }
    if (busy || !N.opened()) return is;
    busy = true;
    try { const r = await N.request('POST', '/lead/' + name, { pr: prio() }, { quiet: true, timeout: 4000 }); lastOk = Date.now(); leadTtl = (+r.ttl || 3) * 1000; role(!!r.you); }
    catch (e) { if (is && (e.status === 403 || (e.net && Date.now() - lastOk > leadTtl))) role(false); }      // связь потеряна дольше срока аренды — сервер уже отдал роль другому
    finally { busy = false; done(); }
    return is;
  }
  const h = { is: () => is, beat, id: N.cid, name, settled, demote: () => { lastOk = 0; role(false); },
    stop() { if (dead) return; dead = true; clearInterval(timer); if (active === h) active = null; if (is && N.opened()) N.request('DELETE', '/lead/' + name, null, { quiet: true, keepalive: true }).catch(() => {}); role(false); done(); } };
  const timer = setInterval(beat, Math.max(500, Math.round(leadTtl / 3)));
  active = h; beat();
  return Object.freeze(h);
}

/* якорь подстанции для холодного старта (leader-only на сервере; события не рассылает). force — сброс якоря: идёт без паузы между записями и после текущей отправки */
let pendAnchor = null;
function anchor(raw, force) {
  if (!N.opened()) return false;
  const now = Date.now();
  if (anchorBusy) { if (force) pendAnchor = raw; return false; }
  if (!force && now - lastAnchor < ANCHOR_MS) return false;
  let val; try { val = JSON.parse(raw); } catch (e) { return false; }
  lastAnchor = now; anchorBusy = true;
  N.request('PUT', '/docs/plant', { val }, { quiet: true, timeout: 8000 }).catch(() => {}).then(() => { anchorBusy = false; if (pendAnchor) { const r = pendAnchor; pendAnchor = null; anchor(r, true); } });
  return true;
}

N.topic('plant', (msg, ev) => { if (cap && msg && typeof msg === 'object') cap.fire('plant', { topic: 'plant', key: '', raw: null, data: msg, from: ev.dev || '', via: 'net', remote: true }); });
N.topic('lead', d => { if (active && active.is() && d && d.cid !== N.cid) active.demote(); });          // другая вкладка получила роль: не ждать следующего подтверждения
N.onRemote((info, T, c) => { cap = c; T.post = post; T.lead = lead; T.anchor = anchor; if (info && info.leadTtlS) leadTtl = info.leadTtlS * 1000; });
N.onOpen(() => { if (active) active.beat(); });                                                            // сеть открылась после запроса роли (вход → загрузка состояния): запросить роль сразу
})(window);
