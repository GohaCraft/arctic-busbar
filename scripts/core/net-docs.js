/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/net-docs.js  (репликация документов и журнала аудита через сервер, БЕЗ UI)

   Общее состояние хранится на сервере как версионируемые документы (rev растёт на 1 при каждом изменении):
     производственные: thr (уставки), plugins, sensors (обнаруженные датчики), pinncal (калибровка PINN), polar (расписание полярной ночи), plant (якорь подстанции);
     аккаунта:         settings (язык, тема, акцент, фон, анимации, пояс, частота, режим), layout (раскладка графа).
   Store остаётся «репликой»: его сеттеры меняют локальное значение мгновенно (отклик без задержки) и вызывают Store.sync.publish → tap() здесь.
   tap считает, ЧТО именно изменил пользователь (патч относительно последней копии сервера), и отправляет только это: чужие правки других
   полей не затираются, повторы сети безопасны. Событие сервера применяется поверх несохранённых локальных правок (они остаются видны и уйдут на сервер).
   Сервер перепроверяет права и границы значений: отказ (нет права, значение вне диапазона) возвращает локальную копию к серверной и даёт abai:net-reject.
   Журнал: запись создаётся локально сразу (provisional, с lid), сервер присваивает номер TX-n, время и автора по сессии; ответ заменяет временную запись. */
(function (g) {
'use strict';
const N = g.Net; if (!N) return;
const emit = (name, detail) => { try { g.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* ok */ } };
const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const sortKeys = v => { if (Array.isArray(v)) return v.map(sortKeys); if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort().forEach(k => { o[k] = sortKeys(v[k]); }); return o; } return v; };
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const parse = raw => { try { return raw == null ? null : JSON.parse(raw); } catch (e) { return null; } };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const SETTINGS_KEYS = ['lang', 'theme', 'accent', 'bg', 'anim', 'fx', 'tz', 'tele', 'fps', 'mode', 'tour'];

/* ---------- описание документов: как локальное значение превращается в серверное и обратно ---------- */
const pick = (o, ks) => { const r = {}; ks.forEach(k => { if (o && o[k] !== undefined) r[k] = o[k]; }); return r; };
const plugOut = p => (p.builtin ? pick(p, ['id', 'on', 'params']) : pick(p, ['id', 'on', 'params', 'lang', 'ver', 'lat', 'entry', 'code', 'files']));
const plugNorm = p => (p.builtin ? pick(p, ['id', 'on', 'params']) : pick(p, ['id', 'on', 'params', 'lang', 'ver', 'entry', 'code', 'files']));
const SENSOR_KEYS = ['addr', 'model', 'role', 'nodes', 'sensor', 'formula', 'src', 'by', 'ts'];
const byKey = (arr, k, out) => { const m = {}; (Array.isArray(arr) ? arr : []).forEach(x => { if (x && x[k] != null) m[x[k]] = out(x); }); return m; };
const SPEC = {
  thr:     { key: 'abai.thresholds', path: '/docs/thr', merge: true, fixed: true, out: raw => pick(isObj(raw) ? raw : {}, ['T_max', 'I_max', 'A_max', 'U_min']), loc: v => v, dflt: k => (g.Store.THR[k] ? g.Store.THR[k].def : undefined) },
  plugins: { key: 'abai.plugins', path: '/docs/plugins', merge: true, out: raw => byKey(raw, 'id', plugOut), norm: plugNorm, loc: v => Object.keys(v || {}).map(k => v[k]), dflt: k => g.Store.plugins.defaultOf(k) || undefined },
  sensors: { key: 'abai.detected_sensors', path: '/docs/sensors', merge: true, out: raw => byKey(raw, 'addr', r => pick(r, SENSOR_KEYS)), norm: r => pick(r, SENSOR_KEYS), loc: v => Object.keys(v || {}).map(k => v[k]) },
  pinncal: { key: 'abai.pinn_cal', path: '/docs/pinncal', out: raw => (isObj(raw) ? raw : null), loc: v => v },
  polar:   { key: 'abai.polar', path: '/docs/polar', out: raw => (isObj(raw) ? pick(raw, ['v', 'enabled', 'yearly', 'from', 'to']) : null), loc: v => v },
  settings: { key: '', path: '/acct/settings', merge: true, fixed: true, acct: true, out: raw => pick(isObj(raw) ? raw : {}, SETTINGS_KEYS), loc: v => v },
  layout:  { key: 'abai.layouts', path: '/acct/layout', acct: true, out: raw => ({ map: isObj(raw) ? raw : {} }), loc: v => v }
};
const DOC_OF_KEY = {}; Object.keys(SPEC).forEach(n => { if (SPEC[n].key) DOC_OF_KEY[SPEC[n].key] = n; });

const shadow = {}, dirty = {}, busy = {}, rawNow = {};                                                       // последняя копия сервера, несохранённые правки, отправка идёт, последний локальный текст
let cap = null, uid = '';

/* значение документа, каким его видит пользователь: копия сервера + свои несохранённые правки */
function view(name) {
  const sh = shadow[name], spec = SPEC[name], d = dirty[name];
  if (!spec.merge) return d ? clone(d.val) : (sh && sh.val !== undefined ? clone(sh.val) : undefined);
  const v = isObj(sh && sh.val) ? clone(sh.val) : {};
  if (d) Object.keys(d).forEach(k => { if (d[k] === null) delete v[k]; else v[k] = clone(d[k]); });
  return v;
}
/* записать вид документа в локальный кэш Store (и разослать его подписчикам как remote:true) */
function show(name) {
  const spec = SPEC[name], v = view(name);
  if (name === 'settings') { if (v && Object.keys(v).length) cap.settings(v); return; }
  if (name === 'layout') {
    const all = parse(cap.read('abai.layouts')) || {}; if (!isObj(all)) return;
    if (v && isObj(v.map)) all[uid] = v.map; else delete all[uid];
    return cap.inject('abai.layouts', JSON.stringify(all));
  }
  cap.inject(spec.key, v === undefined ? null : JSON.stringify(spec.loc(v)));
}

/* ---------- сервер → клиент ---------- */
function applyRemote(name, rev, val) {
  const sh = shadow[name]; if (sh && rev <= sh.rev) return;
  shadow[name] = { rev, val: clone(val) };
  if (!busy[name]) show(name);                                                                                 // идёт отправка — показ обновит flush по её завершении
}
N.topic('doc', d => { if (SPEC[d.name] && !SPEC[d.name].acct) applyRemote(d.name, d.rev, d.val); });
N.topic('acct', d => { if (SPEC[d.name] && SPEC[d.name].acct) applyRemote(d.name, d.rev, d.val); });
N.topic('audit', d => { if (!cap || !d || !d.entry) return; if (d.op === 'add') cap.audit.add(d.entry); else if (d.op === 'upd') cap.audit.upd(d.entry); });
N.topic('reset', () => { N.resync().then(() => cap.restored('reset')).catch(() => { /* связь вернётся — опрос догонит */ }); });

N.topic('state', s => {
  const docs = s.docs || {}, acct = s.acct || {};
  uid = g.Store.profile();
  ['thr', 'plugins', 'sensors', 'pinncal', 'polar'].forEach(n => {
    const d = docs[n]; shadow[n] = { rev: d ? d.rev : 0, val: d ? clone(d.val) : undefined }; show(n);
  });
  if (docs.plant && docs.plant.val) cap.inject('abai.plant_state', JSON.stringify(docs.plant.val)); else cap.inject('abai.plant_state', null);   // якорь подстанции: холодный старт ведущего
  ['settings', 'layout'].forEach(n => { const d = acct[n]; shadow[n] = { rev: d ? d.rev : 0, val: d ? clone(d.val) : undefined }; });
  if (acct.settings) show('settings'); else seedSettings();
  show('layout');
  if (s.audit && Array.isArray(s.audit.items)) cap.audit.replace(s.audit.items, s.audit.total);
  Object.keys(dirty).forEach(n => { if (dirty[n]) N.enqueue('doc:' + n, () => flush(n)); });                  // правки, сделанные без связи, уходят после синхронизации
});
/* у аккаунта на сервере ещё нет настроек: первые — те, что выбраны сейчас (язык / тема с экрана входа) */
function seedSettings() {
  const cur = g.Store.get(), p = {}; SETTINGS_KEYS.forEach(k => { if (cur[k] !== undefined) p[k] = cur[k]; });
  dirty.settings = p; N.enqueue('doc:settings', () => flush('settings'));
}

/* ---------- клиент → сервер ---------- */
/* что отличает локальное значение от копии сервера: изменённые / новые элементы (и null для удалённых плагинов / датчиков) */
function patchOf(spec, local, base) {
  const nm = spec.norm || (x => x), p = {}; base = isObj(base) ? base : {};
  /* элемент, которого на сервере ещё нет, но он равен встроенному значению по умолчанию (уставка, встроенный плагин), правкой не считается:
     иначе первая же правка одной уставки записала бы на сервер все четыре и затёрла бы чужую одновременную правку соседней */
  Object.keys(local).forEach(k => { const ref = k in base ? nm(base[k]) : (spec.dflt && spec.dflt(k) !== undefined ? nm(spec.dflt(k)) : undefined); if (!same(nm(local[k]), ref)) p[k] = local[k]; });
  if (!spec.fixed) Object.keys(base).forEach(k => { if (!(k in local)) p[k] = null; });
  return p;
}
/* Store записал ключ: пересчитать «несохранённые правки» ЦЕЛИКОМ относительно копии сервера (правка, возвращённая назад до отправки, исчезает) и поставить отправку в очередь */
function tap(key, raw) {
  let name = DOC_OF_KEY[key];
  if (!name && g.Store.profile() !== 'guest' && key === 'abai.settings.' + g.Store.profile()) name = 'settings';
  if (!name || !N.opened()) return;
  const spec = SPEC[name], data = parse(raw), sh = shadow[name] || {};
  uid = g.Store.profile();
  if (spec.merge) {
    const patch = patchOf(spec, spec.out(data), sh.val);
    if (Object.keys(patch).length) dirty[name] = patch; else delete dirty[name];
  } else {
    const val = name === 'layout' ? spec.out(isObj(data) ? data[uid] : null) : spec.out(data);
    if (val === null || same(val, sh.val)) delete dirty[name]; else dirty[name] = { val };
  }
  if (dirty[name]) N.enqueue('doc:' + name, () => flush(name));
}
async function flush(name) {
  const spec = SPEC[name], d = dirty[name]; if (!d) return;
  const sent = clone(d); busy[name] = true;
  try {
    const r = await N.request('PUT', spec.path, spec.merge ? { patch: sent } : { val: sent.val });
    const sh = shadow[name]; if (!sh || r.rev >= sh.rev) shadow[name] = { rev: r.rev, val: clone(r.val) };
    const cur = dirty[name];
    if (cur && spec.merge) { Object.keys(sent).forEach(k => { if (same(cur[k], sent[k])) delete cur[k]; }); if (!Object.keys(cur).length) delete dirty[name]; }
    else if (cur && same(cur.val, sent.val)) delete dirty[name];
    busy[name] = false; show(name);                                                                           // локальный вид = ответ сервера (он мог нормализовать значение) + то, что пользователь успел поменять ещё
    if (dirty[name]) N.enqueue('doc:' + name, () => flush(name));
  } catch (e) {
    busy[name] = false;
    if (e.net) throw e;                                                                                       // нет связи: правка остаётся в очереди
    delete dirty[name]; show(name);                                                                           // сервер отказал: вернуть серверное значение, сообщить пользователю
    emit('abai:net-reject', { what: name, reason: e.reason || 'REJECTED', status: e.status || 0, body: e.body || null });
  }
}

/* ---------- журнал аудита ---------- */
function auditPost(draft) {
  N.enqueue('audit:' + draft.lid, async () => {
    try { const r = await N.request('POST', '/audit', draft); cap.audit.confirm(draft.lid, r.entry); }
    catch (e) { if (e.net) throw e; cap.audit.drop(draft.lid); emit('abai:net-reject', { what: 'audit', reason: e.reason || 'REJECTED', status: e.status || 0, k: draft.k }); }
  });
}
/* «Сброс демо-данных»: выполняет сервер (только DEMO и только администратор) и объявляет всем устройствам событием reset → N.topic('reset') выше */
async function resetDemo() { try { await N.request('POST', '/admin/reset-demo'); return true; } catch (e) { emit('abai:net-reject', { what: 'reset', reason: e.reason || 'REJECTED', status: e.status || 0 }); return false; } }
async function rollbackMark(id) { const r = await N.request('POST', '/audit/' + encodeURIComponent(id) + '/rollback'); return r.entry; }

N.onRemote((info, T, c) => { cap = c; T.tap = tap; T.audit = auditPost; T.rollback = rollbackMark; T.resetDemo = resetDemo; });
N.onClose(() => { Object.keys(dirty).forEach(k => delete dirty[k]); Object.keys(shadow).forEach(k => delete shadow[k]); Object.keys(busy).forEach(k => delete busy[k]); if (cap) cap.clear(); });
})(window);
