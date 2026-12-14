/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/profile-ui.js  (окно «Профиль» — ЭТАП 6, вынесено из app-shell.js)
   Слева карточка сотрудника и разделы, справа содержимое выбранного раздела:
   • «Профиль»      — данные сессии (таймеры), мои права, «Подключить телефон»: личный QR + 6-значный PIN на 90 с (выпускает сервер, одноразовый, можно отозвать);
   • «Устройства»   — браузеры и телефоны, где открыт аккаунт: название, активность, способ входа; переименовать, отключить устройство или сессию, отключить все,
                      кроме этого. Список лежит на сервере и обновляется событием «sessions» (вход жюри с телефона виден на ПК сразу). Администратор может посмотреть и
                      отключить сессии всех сотрудников. Без сервера (автономный режим) честно показывается только этот браузер;
   • «Права доступа» (RBAC) — переключатели → UsersDB.setPerm (сервер проверяет право администратора при каждом запросе) + журнал аудита;
   • «Заявки»       — сброс пароля: одобрить (временный пароль видит только администратор, пока сотрудник не вошёл) / отклонить;
   • «Станция»      — расписание полярной ночи по датам («с» … «по»), общее для всех устройств станции; меняет только администратор.
   В серверном режиме все изменяющие вызовы UsersDB возвращают Promise — кнопки блокируются на время запроса, устаревшие ответы отбрасываются (номер перерисовки).
   API: window.ProfileUI = { open, refresh, fill, renderRbac, renderRequests, refreshBadges, tick, updateCfg, revokePhone, via, tab }. Зависит от ui-kit.js; окна и тосты — из AppShell. */
(function (g) {
'use strict';
const D = document, U = g.UI, $ = U.$, qa = U.qa, esc = U.esc, ico = U.ico, T = U.T, fioOf = U.fioOf, initials = U.initials, pad = U.pad;
const ST = () => g.Store, DB = () => g.UsersDB, SU = () => g.ScadaUI, AS = () => g.AppShell;
const me = () => ST().session.user, isAdmin = () => ST().session.isAdmin(), bearer = () => ST().session.bearer();
const toast = (k, a, b) => AS().toast(k, a, b), copy = (t, l) => AS().copy(t, l);
const thenable = v => !!v && typeof v.then === 'function';
const TABS = ['id', 'dev', 'rbac', 'req', 'stn'];
const P = { via: '', tab: 'id', ph: null, phT: 0, phKey: '', phBusy: false, usedAt: 0, usedBusy: false, pend: -1, rqSeq: 0, tmp: new Map(),
  dvSeq: 0, dvScope: 'me', dvList: null, dvErr: '', dvArm: '', dvArmT: 0, dvEdit: '', dvT: 0, dvBusy: false, stnDirty: false };

/* ======================= карточка сотрудника ======================= */
function setAva(el, text) { if (!el) return; if (el.firstChild && el.firstChild.nodeType === 3) el.firstChild.nodeValue = text; else el.insertBefore(D.createTextNode(text), el.firstChild); }
function fill() {
  const u = me(); if (!u) return; const ini = initials(u);
  setAva($('empAva'), ini); $('rbAva').textContent = ini; $('mAva').textContent = ini;
  $('empName').textContent = fioOf(u); $('empRole').textContent = T('role.' + u.role); $('empBadge').textContent = T('badge.' + u.role);
  $('empId').textContent = u.id; $('empLogin').textContent = u.login; $('empVia').textContent = P.via ? T('via.' + P.via) : '—';
  updateCfg(); renderMyPerms(u); tick();
}
/* «Мои права доступа»: берутся из иммутабельной сессии (токен), описание права — во всплывающей подсказке */
function renderMyPerms(u) {
  const box = $('pfPerms'); if (!box || !u) return; const mine = u.perms || {};
  box.innerHTML = DB().PERMS.map(p => '<li data-perm="' + p + '" data-on="' + (mine[p] ? 1 : 0) + '" title="' + esc(T('perm.' + p)) + '">' + ico(mine[p] ? 'check' : 'lock', 'pm') + '<b>' + p + '</b><em>' + esc(T(mine[p] ? 'pf.mine.on' : 'pf.mine.off')) + '</em></li>').join('');
}
function updateCfg() { const u = me(), el = $('cfgString'); if (el && u) { const s = g.AuthApp.profile(u); if (el.textContent !== s) el.textContent = s; } }
const fmtHMS = ms => { const t = Math.max(0, Math.floor(ms / 1e3)); return pad(Math.floor(t / 3600)) + ':' + pad(Math.floor(t / 60) % 60) + ':' + pad(t % 60); };
/* вызывается единственным таймером интерфейса (app-shell): «сессия идёт» и «до автовыхода» */
function tick() {
  const e = $('empSess'), l = $('empLeft'), se = ST().session; if (!e || !se.active()) return;
  const a = fmtHMS(se.age()), b = fmtHMS(se.expiresIn()); if (e.textContent !== a) e.textContent = a; if (l && l.textContent !== b) l.textContent = b;
}

/* ======================= «Подключить телефон» ======================= */
/* Токен выпускает сервер (UsersDB.qr.issue) только по Bearer-токену текущей сессии и только для этого аккаунта; в ссылке он лежит в #-части. */
function phoneShow(mode) {                                                       // 'idle' (только кнопка) | 'live' (QR + PIN) | 'done' (код использован / отозван)
  const b = $('pfPhone'); if (!b) return;
  $('pfQrWrap').hidden = mode !== 'live'; $('pfPhoneDone').hidden = mode !== 'done'; b.hidden = mode === 'live';
}
function phoneClear() {
  qa('#pfPin b').forEach(b => { b.textContent = ''; }); $('pfUrl').textContent = ''; $('pfLink').dataset.url = ''; $('pfPin').dataset.code = ''; P.phKey = '';
  const cv = $('pfQr'); if (cv) { const x = cv.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height); }
}
async function issuePhone() {
  if (!me() || P.phBusy) return; P.phBusy = true; const b = $('pfPhone'); b.disabled = true;
  try {
    await revokePhone(true);
    const r = await DB().qr.issue(bearer());
    if (!me()) return;                                                            // пока ждали ответ сервера, сессия закончилась
    if (!r || !r.ok) return toast('err', T('perm.t'), T(r && r.reason === 'NETWORK' ? 'net.offline' : 'pf.ph.fail'));
    P.ph = r; P.phKey = ''; P.usedAt = 0;
    ST().log({ cat: 'AUTH', k: 'ev.qr.issue', node: 'QR', old: '', nw: r.ttl + ' s' });
    phoneShow('live'); paintPhone(true); P.phT = ST().session.interval(tickPhone, 200);
  } finally { P.phBusy = false; b.disabled = false; }
}
function tickPhone() {
  const r = P.ph; if (!r) return;
  if (Date.now() >= r.exp) return endPhone('expired');
  pollUsed(r); paintPhone(false);
}
/* «код использован?»: локально — мгновенная проверка записи; на сервере — не чаще раза в 1,5 с (и сразу по событию «sessions»: телефон вошёл) */
function pollUsed(r) {
  if (!g.Net || g.Net.mode() !== 'remote') { if (DB().qr.used(r.token)) endPhone('used'); return; }
  const now = Date.now(); if (P.usedBusy || now - P.usedAt < 1500) return; P.usedBusy = true; P.usedAt = now;
  Promise.resolve(DB().qr.used(r.token)).then(used => { if (used && P.ph === r) endPhone('used'); }, () => {}).then(() => { P.usedBusy = false; });
}
function paintPhone(force) {
  const r = P.ph, cv = $('pfQr'); if (!r || !cv) return; const left = Math.max(0, r.exp - Date.now());
  $('pfTimerBar').style.transform = 'scaleX(' + (left / (r.ttl * 1000)).toFixed(4) + ')';
  const sec = Math.ceil(left / 1000) + ' ' + T('u.s'); if ($('pfSec').textContent !== sec) $('pfSec').textContent = sec;
  const key = r.url + '|' + (cv.clientWidth || 0) + '|' + (g.devicePixelRatio || 1) + '|' + ST().get('theme');
  if (P.phKey === key && !force) return; P.phKey = key;
  qa('#pfPin b').forEach((b, i) => { const d = r.pin[i]; if (b.textContent !== d) b.textContent = d; });
  $('pfUrl').textContent = r.url.replace(/^https?:\/\//, '').slice(0, 40) + '…'; $('pfLink').dataset.url = r.url; $('pfPin').dataset.code = r.pin;
  try { if (g.QRJury && cv.clientWidth) g.QRJury.drawQR(cv, g.QRJury.encodeBest(r.url)); } catch (e) { /* ссылка не поместилась — PIN остаётся */ }
}
function endPhone(why) {                                                          // 'expired' | 'used'
  if (P.phT) { ST().session.clear(P.phT); P.phT = 0; } P.ph = null; phoneClear(); phoneShow('done');
  if (why === 'used') toast('ok', T('pf.ph.ok'), T('pf.ph.ok.d'));
}
/* silent: окно закрыто / ушли с вкладки — кнопка снова «Подключить телефон», без сообщения «код отозван» */
async function revokePhone(silent) {
  const r = P.ph; if (P.phT) { ST().session.clear(P.phT); P.phT = 0; }
  if (r) { P.ph = null; phoneClear(); try { await DB().qr.revoke(bearer(), r.token); } catch (e) { /* сессия уже закрыта: токен и так умрёт по сроку */ } }
  if (!silent) phoneShow('done'); else if ($('pfPhone')) phoneShow('idle');
}

/* ======================= Права доступа (RBAC) ======================= */
function renderRbac() {
  const box = $('rbMatrix'); if (!box) return; const users = DB().list(), admin = isAdmin(), mine = me();
  const permsOf = u => u.perms || (mine && u.id === mine.id ? mine.perms : null);        // чужие права видит только администратор: сервер их не отдаёт
  /* каждая строка — обёртка .rr: на десктопе display:contents (общая сетка), на телефоне — отдельная карточка со строками «роль → переключатель» */
  let h = '<div class="rr rh"><div class="h f">' + esc(T('rb.perm')) + '</div>' + users.map(u => '<div class="h"><span class="mini">' + esc(initials(u)) + '</span><span>' + esc(T('badge.' + u.role)) + '</span></div>').join('') + '</div>';
  DB().PERMS.forEach(p => {
    h += '<div class="rr"><div class="p"><b>' + p + '</b><span>' + esc(T('perm.' + p)) + '</span></div>' + users.map(u => {
      const who = '<span class="who"><span class="mini">' + esc(initials(u)) + '</span><span>' + esc(fioOf(u)) + ' · ' + esc(T('badge.' + u.role)) + '</span></span>', pm = permsOf(u);
      if (u.role === 'jury') return '<div class="c" title="' + esc(T('rb.fixed')) + '">' + who + ico('lock', 'lock') + '</div>';
      if (!pm) return '<div class="c" title="' + esc(T('rb.note.ro')) + '">' + who + '<span class="na">—</span></div>';
      return '<div class="c">' + who + '<label class="sw"><input type="checkbox" data-rbac="' + p + '" data-uid="' + esc(u.id) + '"' + (pm[p] ? ' checked' : '') + (admin ? '' : ' disabled') + ' aria-label="' + p + ' · ' + esc(fioOf(u)) + '"><i></i></label></div>';
    }).join('') + '</div>';
  });
  box.innerHTML = h; $('rbNoteT').textContent = T(admin ? 'rb.note.admin' : 'rb.note.ro');
}
async function toggleRbac(input) {
  if (!isAdmin()) { input.checked = !input.checked; return toast('err', T('perm.t'), T('rb.note.ro')); }
  const uid = input.dataset.uid, perm = input.dataset.rbac, val = input.checked, u = DB().byId(uid), old = !!(DB().permsOf(uid) || {})[perm];
  input.disabled = true; let r;
  try { r = await DB().setPerm(uid, perm, val, bearer()); } finally { input.disabled = !isAdmin(); }
  if (!r || !r.ok) { input.checked = old; return toast('err', T('perm.t'), T(r && r.reason === 'NETWORK' ? 'net.offline' : 'rb.note.ro')); }
  ST().log({ cat: 'RBAC', k: val ? 'ev.rbac.on' : 'ev.rbac.off', p: { perm, who: u ? fioOf(u) : uid }, node: perm + ' · ' + uid, old: old ? 'ON' : 'OFF', nw: val ? 'ON' : 'OFF', undo: { kind: 'rbac', data: { userId: uid, perm, value: old } } });
  toast('ok', T(val ? 'rb.on' : 'rb.off', { perm }), u ? fioOf(u) : uid); ST().session.refresh(); AS().refreshAccess();     // сервер перевыпускает токен с актуальной матрицей прав
}

/* ======================= Заявки на сброс пароля ======================= */
/* Временный пароль не живёт в памяти вкладки: администратор получает его у сервера (UsersDB.tempFor по Bearer), пока сотрудник не вошёл с этим паролем. */
const TMP_TTL = 8000;
function tempOf(r) {
  if (r.status !== 'APPROVED' || r.used) return '';
  const hit = P.tmp.get(r.id); if (hit && Date.now() - hit.t < TMP_TTL) return hit.v;
  const v = DB().tempFor(r.id, bearer());
  if (thenable(v)) return v.then(x => { P.tmp.set(r.id, { v: x || '', t: Date.now() }); return x || ''; });
  return v;
}
function renderRequests() {
  const body = $('pwdBody'); if (!body) return; const admin = isAdmin(), seq = ++P.rqSeq;
  $('rqLock').hidden = admin; $('pwdTable').hidden = !admin;
  const L = admin ? DB().allRequests().slice().sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1) || b.ts - a.ts) : [];
  $('rqEmpty').hidden = !admin || L.length > 0; refreshBadges();
  const paint = tmps => {
    body.innerHTML = L.map((r, i) => {
      const tmp = tmps[i] || '', pill = r.status === 'APPROVED' ? 'pill-ok' : r.status === 'REJECTED' ? 'pill-err' : 'pill-warn';
      return '<tr data-id="' + esc(r.id) + '" data-st="' + esc(r.status) + '"><td class="rq-info"><b>' + esc(r.fio) + ' <span class="mono">ID ' + esc(r.code) + '</span></b><span>' + esc(r.text) + '</span><span class="mono">' + esc(r.id) + ' · ' + ST().fmtDT(r.ts) + '</span></td>' +
        '<td class="rq-acts">' + (r.status === 'PENDING' ? '<button type="button" class="btn btn-pri btn-sm" data-res="1" data-id="' + esc(r.id) + '">' + esc(T('rq.approve')) + '</button><button type="button" class="btn btn-sm" data-res="0" data-id="' + esc(r.id) + '">' + esc(T('rq.reject')) + '</button>' : '<span class="pill ' + pill + '">' + esc(T('st.' + r.status)) + '</span>' + (r.used ? '<span class="pill" data-used="1" title="' + esc(r.usedTs ? ST().fmtDT(r.usedTs) : '') + '">' + esc(T('rq.used')) + '</span>' : '')) + '</td>' +
        (tmp ? '<td class="rq-tmp"><span>' + esc(T('rq.tmp')) + '</span><b data-tmp="1">' + esc(tmp) + '</b><button type="button" class="btn btn-sm" data-copy="' + esc(tmp) + '">' + ico('copy') + '<span>' + esc(T('common.copy')) + '</span></button></td>' : '') + '</tr>';
    }).join('');
  };
  const tmps = L.map(tempOf);
  if (tmps.some(thenable)) Promise.all(tmps).then(v => { if (seq === P.rqSeq) paint(v); }); else paint(tmps);              // локально — сразу, на сервере — когда пришли пароли
}
async function resolveReq(id, approve) {
  const u = me(); if (!isAdmin()) return toast('err', T('perm.t'), T('rq.lock'));
  const r = await DB().resolve(id, approve, u && u.fio, bearer());
  if (!r || !r.ok) return toast('err', T('perm.t'), T(r && r.reason === 'NETWORK' ? 'net.offline' : 'rq.lock'));
  P.tmp.delete(id); renderRequests(); toast(approve ? 'ok' : 'info', T(approve ? 'rq.approved' : 'rq.rejected'), r.request.fio);
}
/* красные бейджи «заявок в ожидании»: на ленте (#cPwd), у раздела профиля (#pfReqCount) и на мобильной кнопке профиля (#cPwdM) */
function refreshBadges() {
  const n = isAdmin() ? DB().pending().length : 0;
  [['cPwd', n], ['cPwdM', n], ['pfReqCount', n]].forEach(a => { const b = $(a[0]); if (!b) return; const s = String(a[1]); b.hidden = !a[1]; if (b.textContent !== s) b.textContent = s; });
  const was = P.pend; P.pend = n; return was;
}

/* ======================= Устройства и сессии ======================= */
const VIA_NAME = { password: 'password', qr: 'session-link', code: 'session-code', 'qr-jury': 'jury-link', 'code-jury': 'jury-code', 'test-jury': 'jury-test' };      // сервер → ключ словаря
const viaText = v => T('via.' + (VIA_NAME[v] || v || 'password'));
const scopeAll = () => P.dvScope === 'all' && isAdmin() && U.remote();
const isPhone = s => /android|iphone|ipad|mobile/i.test((s.ua || '') + ' ' + (s.name || ''));
/* «Chrome · Windows» из User-Agent: название устройства до того, как пользователь переименует его (сервер делает то же самое для списка) */
function uaName(ua) {
  ua = String(ua || ''); const br = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['YaBrowser', 'Яндекс'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(a => ua.indexOf(a[0]) >= 0);
  const os = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac OS X', 'macOS'], ['Linux', 'Linux']].find(a => ua.indexOf(a[0]) >= 0);
  return (br ? br[1] : 'Browser') + (os ? ' · ' + os[1] : '');
}
async function loadDevices() {
  if (!U.remote() || !DB().sessions) { paintDevices(); return; }
  const seq = ++P.dvSeq;
  try { const l = await DB().sessions.list(scopeAll()); if (seq !== P.dvSeq) return; P.dvList = l; P.dvErr = ''; }
  catch (e) { if (seq !== P.dvSeq) return; P.dvErr = e && e.net ? 'net' : 'err'; }
  paintDevices();
}
/* сессии одного устройства (браузера) собираются в одну карточку; «это устройство» — то, где открыта текущая вкладка */
function groupDevices(list) {
  const mine = me(), m = new Map();
  list.forEach(s => {
    const k = s.uid + '|' + s.dev; let d = m.get(k);
    if (!d) { d = { key: k, dev: s.dev, uid: s.uid, fio: s.fio, name: s.name, ss: [], seen: 0, online: false, current: false, here: !!(mine && s.uid === mine.id && g.Net && s.dev === g.Net.dev) }; m.set(k, d); }
    d.ss.push(s); d.seen = Math.max(d.seen, s.seen); d.online = d.online || s.online; if (s.current) { d.current = true; d.here = true; }
  });
  return Array.from(m.values()).sort((a, b) => (b.current - a.current) || (b.here - a.here) || b.seen - a.seen);
}
const armed = key => P.dvArm === key;
function sessRow(s) {
  const key = 's:' + s.sid;
  return '<li class="dv-sess" data-sid="' + esc(s.sid) + '"><div><b>' + esc(viaText(s.via)) + '</b><span>' + esc(T('dv.since', { t: ST().fmtDT(s.created) })) + ' · ' + esc(s.online ? T('dv.online') : T('dv.seen', { t: U.ago(s.seen) })) + '</span></div>' +
    (s.current ? '<span class="pill pill-acc">' + esc(T('dv.this')) + '</span>' : '<button type="button" class="btn btn-sm' + (armed(key) ? ' btn-err' : '') + '" data-dv="kick" data-sid="' + esc(s.sid) + '">' + esc(T(armed(key) ? 'dv.kick.sure' : 'dv.kick')) + '</button>') + '</li>';
}
function devCard(d) {
  const kickable = d.ss.filter(s => !s.current), key = 'd:' + d.key, own = !!me() && d.uid === me().id, editing = P.dvEdit === d.key, multi = d.ss.length > 1;
  const name = editing
    ? '<form class="dv-edit" data-dv="save" data-key="' + esc(d.key) + '"><input class="inp" maxlength="40" value="' + esc(d.name) + '" aria-label="' + esc(T('dv.rename.ph')) + '" placeholder="' + esc(T('dv.rename.ph')) + '"><button type="submit" class="btn btn-pri btn-sm">' + esc(T('dv.save')) + '</button><button type="button" class="btn btn-ghost btn-sm" data-dv="cancel">' + esc(T('common.cancel')) + '</button></form>'
    : '<b class="dv-name">' + esc(d.name || '—') + '</b>' + (own ? '<button type="button" class="btn btn-ghost btn-sm btn-ic" data-dv="rename" data-key="' + esc(d.key) + '" aria-label="' + esc(T('dv.rename')) + '" title="' + esc(T('dv.rename')) + '">' + ico('edit') + '</button>' : '');
  const one = d.ss[0];
  return '<li class="dv-card surf" data-dev="' + esc(d.dev) + '" data-uid="' + esc(d.uid) + '" data-here="' + (d.here ? 1 : 0) + '" data-online="' + (d.online ? 1 : 0) + '">' +
    '<div class="dv-ico">' + ico(isPhone(one) ? 'phone' : 'chip') + '<i class="presence" data-on="' + (d.online ? 1 : 0) + '"></i></div>' +
    '<div class="dv-body"><div class="dv-top">' + name + '</div>' +
    '<div class="dv-meta">' + (scopeAll() && !own ? '<span class="pill">' + esc(d.fio) + '</span>' : '') + (d.here ? '<span class="pill pill-acc">' + esc(T('dv.this')) + '</span>' : '') +
    '<span>' + esc(d.online ? T('dv.online') : T('dv.seen', { t: U.ago(d.seen) })) + '</span>' + (multi ? '<span>' + esc(T('dv.sessions', { n: d.ss.length })) + '</span>' : '<span>' + esc(viaText(one.via)) + '</span>') + '</div>' +
    (multi ? '<ul class="dv-ss">' + d.ss.map(sessRow).join('') + '</ul>' : '') + '</div>' +
    '<div class="dv-act">' + (kickable.length ? '<button type="button" class="btn btn-sm' + (armed(key) ? ' btn-err' : '') + '" data-dv="kick-dev" data-key="' + esc(d.key) + '">' + esc(T(armed(key) ? 'dv.kick.sure' : d.here ? 'dv.kick.rest' : 'dv.kick')) + '</button>' : '') + '</div></li>';
}
function localDevice() {
  const inf = ST().session.info, u = me(); if (!inf || !u) return [];
  return [{ sid: inf.sid, dev: 'local', name: uaName(g.navigator.userAgent), via: P.via || inf.via || 'password', ua: g.navigator.userAgent || '', created: inf.iat, seen: Date.now(), exp: inf.exp, current: true, online: true, uid: u.id, fio: u.fio }];
}
function paintDevices() {
  const box = $('dvList'); if (!box) return; const loc = !U.remote(), all = scopeAll(), mine = me();
  $('dvScope').hidden = loc || !isAdmin(); qa('#dvScope button').forEach(b => b.classList.toggle('on', b.dataset.v === (all ? 'all' : 'me')));
  $('dvLocal').hidden = !loc; const st = $('dvState'); st.hidden = true; st.textContent = '';
  const list = loc ? localDevice() : P.dvList;
  if (!list) { box.innerHTML = ''; st.hidden = false; st.textContent = T(P.dvErr === 'net' ? 'dv.err.net' : P.dvErr ? 'dv.err' : 'dv.load'); $('dvFoot').hidden = true; return; }
  const devs = groupDevices(list); box.innerHTML = devs.map(devCard).join('');
  if (P.dvErr) { st.hidden = false; st.textContent = T(P.dvErr === 'net' ? 'dv.err.net' : 'dv.err'); }
  const others = !loc && !all && mine && list.some(s => !s.current && s.uid === mine.id);
  $('dvFoot').hidden = loc || all; $('dvCount').textContent = T('dv.count', { n: devs.length });
  const b = $('dvKickOthers'); b.hidden = !others; b.disabled = P.dvBusy;
  b.classList.toggle('btn-err', armed('others')); b.querySelector('span').textContent = T(armed('others') ? 'dv.kick.sure' : 'dv.kick.others');
  $('dvNone').hidden = others || loc || all;
}
function arm(key) { P.dvArm = key; clearTimeout(P.dvArmT); P.dvArmT = setTimeout(() => { P.dvArm = ''; if (P.tab === 'dev') paintDevices(); }, 3500); paintDevices(); }
function disarm() { P.dvArm = ''; clearTimeout(P.dvArmT); }
/* отключение: первое нажатие «взводит» кнопку («Нажмите ещё раз»), второе — выполняет; список после этого перечитывается с сервера */
async function runKick(sids, others) {
  if (P.dvBusy || (!others && !sids.length)) return; P.dvBusy = true; let ok = 0;
  try {
    if (others) { const r = await DB().sessions.kickOthers(); ok = (r && r.count) | 0; }
    else for (const sid of sids) { try { await DB().sessions.kick(sid); ok++; } catch (e) { if (e && e.net) throw e; } }       // чужая / уже закрытая сессия (404) не мешает остальным
    if (ok) toast('ok', T('dv.kicked'), T('dv.kicked.n', { n: ok }));
  } catch (e) { toast('err', T('dv.fail'), T('dv.err.net')); }
  finally { P.dvBusy = false; disarm(); await loadDevices(); }
}
async function renameDev(key, name) {
  const d = groupDevices(P.dvList || []).find(x => x.key === key); name = String(name || '').trim(); P.dvEdit = '';
  if (!d || !name || name === d.name) return paintDevices();
  try { await DB().sessions.rename(d.ss[0].sid, name, true); toast('ok', T('dv.renamed'), name); } catch (e) { toast('err', T('dv.fail'), T(e && e.net ? 'dv.err.net' : 'dv.err')); }
  await loadDevices();
}
function onDevClick(e) {
  const b = e.target.closest('[data-dv]'); if (!b || b.tagName === 'FORM') return; const a = b.dataset.dv, key = b.dataset.key;
  const dev = () => groupDevices(P.dvList || []).find(x => x.key === key);
  if (a === 'rename') { P.dvEdit = key; paintDevices(); const i = $('dvList').querySelector('.dv-edit input'); if (i) { i.focus(); i.select(); } }
  else if (a === 'cancel') { P.dvEdit = ''; paintDevices(); }
  else if (a === 'kick') { const k = 's:' + b.dataset.sid; if (!armed(k)) return arm(k); runKick([b.dataset.sid]); }
  else if (a === 'kick-dev') { const k = 'd:' + key, d = dev(); if (!d) return; if (!armed(k)) return arm(k); runKick(d.ss.filter(s => !s.current).map(s => s.sid)); }
}
function onDevSubmit(e) {
  const f = e.target.closest('form[data-dv="save"]'); if (!f) return; e.preventDefault();
  renameDev(f.dataset.key, f.querySelector('input').value);
}

/* ======================= Станция: полярная ночь по датам ======================= */
const fmtDate = (s, yearly) => { const m = (yearly ? /^(\d\d)-(\d\d)$/ : /^(\d{4})-(\d\d)-(\d\d)$/).exec(s || ''); return !m ? '' : yearly ? m[2] + '.' + m[1] : m[3] + '.' + m[2] + '.' + m[1]; };
const parseDate = (s, yearly) => {
  const m = (yearly ? /^\s*(\d{1,2})[.\-/ ](\d{1,2})\s*$/ : /^\s*(\d{1,2})[.\-/ ](\d{1,2})[.\-/ ](\d{4})\s*$/).exec(s || ''); if (!m) return '';
  return yearly ? pad(+m[2]) + '-' + pad(+m[1]) : m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]);
};
function stnErr(code) { const e = $('stnErr'); e.textContent = code ? T('stn.err.' + code) : ''; e.hidden = !code; }                   // code: date | perm | order
function paintStation(force) {
  if (!$('stnForm')) return; const c = ST().polar.get(), on = ST().polar.active(), admin = isAdmin();
  $('stnNow').dataset.on = on ? '1' : '0'; $('stnNowT').textContent = T('stn.now.' + (on ? 'on' : 'off'));
  $('stnNowD').textContent = c.enabled ? T('stn.range', { a: fmtDate(c.from, c.yearly), b: fmtDate(c.to, c.yearly) }) + (c.yearly ? ' · ' + T('stn.every') : '') : T('stn.disabled');
  $('stnRo').hidden = admin; $('stnAct').hidden = !admin;
  if (P.stnDirty && !force) return;                                                // администратор сейчас правит поля: чужое обновление их не затирает
  const y = c.yearly; $('stnEn').checked = c.enabled; $('stnYear').checked = y; $('stnFrom').value = fmtDate(c.from, y); $('stnTo').value = fmtDate(c.to, y);
  qa('#stnForm input').forEach(i => { i.disabled = !admin; }); stnPlace(); stnErr('');
}
function stnPlace() { const ph = T('stn.ph.' + ($('stnYear').checked ? 'y' : 'd')); $('stnFrom').placeholder = ph; $('stnTo').placeholder = ph; }
/* переключили «каждый год»: введённые числа переводятся в другой вид (без года ↔ с годом станции) */
function stnConvert() {
  const y = $('stnYear').checked, was = !y, yr = new Date(Date.now() + ST().polar.STATION_TZ * 36e5).getUTCFullYear();
  const f = parseDate($('stnFrom').value, was), t = parseDate($('stnTo').value, was);
  const conv = (s, add) => !s ? '' : y ? fmtDate(s.slice(5), true) : fmtDate((yr + add) + '-' + s, false);
  const wrap = !y && f && t && t < f;                                               // «30.11 → 13.01»: конец уже в следующем году
  $('stnFrom').value = conv(f, 0); $('stnTo').value = conv(t, wrap ? 1 : 0); stnPlace();
}
function saveStation() {
  const y = $('stnYear').checked, c = { enabled: $('stnEn').checked, yearly: y, from: parseDate($('stnFrom').value, y), to: parseDate($('stnTo').value, y) };
  if (!c.from || !c.to) return stnErr('date');
  const r = ST().polar.set(c);
  if (!r.ok) return stnErr(r.reason === 'PERM' ? 'perm' : r.reason === 'ORDER' ? 'order' : 'date');
  P.stnDirty = false; paintStation(true); toast('ok', T('stn.saved'), T('stn.saved.d'));
}
function resetStation() {
  const r = ST().polar.set(ST().polar.DEF);
  if (!r.ok) return stnErr(r.reason === 'PERM' ? 'perm' : 'date');
  P.stnDirty = false; paintStation(true); toast('ok', T('stn.saved'), T('stn.saved.d'));
}

/* ======================= вход в окно, разделы ======================= */
function refresh() {
  if (!me()) return; fill(); renderRbac(); renderRequests(); paintStation(false);
  if (P.tab === 'dev' && !$('mProfile').hidden) loadDevices();
}
function open(tab) {
  if (!me()) return; P.dvList = null; P.dvErr = ''; P.dvEdit = ''; disarm(); P.stnDirty = false; fill(); renderRbac(); renderRequests();
  AS().setTab('mProfile', TABS.indexOf(tab) >= 0 ? tab : 'id'); phoneShow('idle'); AS().openWnd('mProfile');
}
function onTab(tab) {
  P.tab = tab; if (tab !== 'id') revokePhone(true);
  if (tab === 'dev') { loadDevices(); if (!P.dvT) P.dvT = ST().session.interval(() => { if (P.tab === 'dev' && !$('mProfile').hidden && !P.dvEdit && !D.hidden) loadDevices(); }, 15000); }
  if (tab === 'stn') paintStation(true);
}
function onLogin(d) {
  P.via = d.via || 'password'; P.pend = -1; P.dvT = 0; fill(); renderRequests();
  const n = isAdmin() ? DB().pending().length : 0; if (n) setTimeout(() => toast('warn', T('rq.new', { n }), T('rq.new.d')), 900);
}
function onLogout() {
  P.ph = null; P.phT = 0; phoneClear(); phoneShow('idle'); P.via = ''; P.pend = -1; P.dvList = null; P.dvErr = ''; P.dvT = 0; P.dvEdit = ''; disarm(); P.tmp.clear(); P.rqSeq++; P.dvSeq++;
  const b = $('pwdBody'); if (b) b.innerHTML = ''; const l = $('dvList'); if (l) l.innerHTML = ''; refreshBadges(); P.pend = -1;
}
function init() {
  $('pfPhone').addEventListener('click', issuePhone); $('pfPhoneOff').addEventListener('click', () => revokePhone(false));
  $('btnLogout').addEventListener('click', () => { AS().closeWnd('mProfile'); setTimeout(() => g.AuthApp.logout(), 240); });
  $('cfgCopy').addEventListener('click', () => copy($('cfgString').textContent, T('pf.cfg')));
  $('pfLink').addEventListener('click', () => copy($('pfLink').dataset.url || '', T('qr.url')));
  $('rbMatrix').addEventListener('change', e => { const i = e.target.closest('[data-rbac]'); if (i) toggleRbac(i); });
  $('pwdBody').addEventListener('click', e => { const c = e.target.closest('[data-copy]'); if (c) return copy(c.dataset.copy, T('rq.tmp')); const a = e.target.closest('[data-res]'); if (a) resolveReq(a.dataset.id, a.dataset.res === '1'); });
  $('dvList').addEventListener('click', onDevClick); $('dvList').addEventListener('submit', onDevSubmit);
  $('dvList').addEventListener('keydown', e => { if (e.key === 'Escape' && P.dvEdit) { e.stopPropagation(); P.dvEdit = ''; paintDevices(); } });
  $('dvScope').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (!b || b.dataset.v === P.dvScope) return; P.dvScope = b.dataset.v; P.dvList = null; disarm(); paintDevices(); loadDevices(); });
  $('dvKickOthers').addEventListener('click', () => { if (!armed('others')) return arm('others'); runKick([], true); });
  $('stnForm').addEventListener('input', () => { P.stnDirty = true; stnErr(''); });
  $('stnYear').addEventListener('change', stnConvert);
  $('stnForm').addEventListener('submit', e => { e.preventDefault(); if (isAdmin()) saveStation(); });
  $('stnDef').addEventListener('click', resetStation);
  g.addEventListener('abai:auth', e => { const d = e.detail || {}; if (d.type === 'login') onLogin(d); else if (d.type === 'logout') onLogout(); });
  g.addEventListener('abai:wnd', e => { const d = e.detail || {}; if (d.id === 'mProfile' && !d.open) { revokePhone(true); P.dvEdit = ''; disarm(); } });
  g.addEventListener('abai:wtab', e => { const d = e.detail || {}; if (d.id === 'mProfile') onTab(d.tab); });
  g.addEventListener('abai:lang', () => { if (!me()) return; P.phKey = ''; refresh(); if (P.tab === 'dev') paintDevices(); paintStation(true); });
  g.addEventListener('abai:settings', e => { const k = e.detail && e.detail.key; updateCfg(); if (k === 'theme' || k === 'accent') P.phKey = ''; });
  g.addEventListener('abai:restored', () => { if (me()) { fill(); renderRbac(); renderRequests(); paintStation(true); } });
  g.addEventListener('abai:pwdrequest', () => { renderRequests(); if (isAdmin()) toast('warn', T('rq.new', { n: DB().pending().length }), T('rq.new.d')); });
  g.addEventListener('abai:pwdresolved', () => renderRequests());
  g.addEventListener('abai:pwdused', () => { P.tmp.clear(); renderRequests(); });     // сотрудник вошёл с временным паролем: у администратора пароль исчезает, заявка получает отметку «использован»
  /* изменения «серверной БД» из другой вкладки / с другого устройства: заявки, временные пароли и матрица прав обновляются без перезагрузки */
  g.addEventListener('abai:pwdsync', () => { const was = P.pend; renderRequests(); if (me() && isAdmin() && was >= 0 && P.pend > was) toast('warn', T('rq.new', { n: P.pend }), T('rq.new.d')); });
  g.addEventListener('abai:rbac', e => { if (e.detail && e.detail.remote && me()) AS().refreshAccess(); });
  g.addEventListener('abai:sessions', () => { if (P.ph) { P.usedAt = 0; pollUsed(P.ph); } if (P.tab === 'dev' && me() && !$('mProfile').hidden) loadDevices(); });
  g.addEventListener('abai:net', () => { if (P.tab === 'dev' && me() && !$('mProfile').hidden) { if (g.Net.online()) loadDevices(); else paintDevices(); } });
  g.addEventListener('abai:polar', () => { if (me()) paintStation(false); });
}
g.ProfileUI = Object.freeze({ open, refresh, fill, renderRbac, renderRequests, refreshBadges, tick, updateCfg, revokePhone, via: () => P.via, tab: () => P.tab });
init();
})(window);
