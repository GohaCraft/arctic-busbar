/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/auth/auth-recover.js  (окно «Восстановление корпоративного доступа» на экране входа)
   Сотрудник вводит логин / табельный код / ФИО → заявка уходит администратору безопасности РЗА (лимит: 1 запрос в 24 часа на аккаунт, точный таймер).
   Статус ПОСЛЕДНЕЙ заявки показывается в окне: «Ожидает рассмотрения» / «Одобрена — обратитесь к администратору за временным паролем» / «Отклонена» / «использован».
   Серверный режим: заявки лежат на сервере (UsersDB.requestReset / requestStatus — асинхронные); статус перечитывается при открытии, при вводе (с паузой 0,35 с),
   каждые 6 с, пока окно открыто, при смене языка и при возврате на вкладку. Локальный режим: ещё и по abai:pwdsync из соседней вкладки.
   Слушает: abai:auth-close (закрыть окно), abai:pwdsync / abai:pwdused, abai:lang. Зависит от auth.js (AuthApp), qr-jury.js (QRJury.toggle). */
(function (g) {
'use strict';
const $ = id => document.getElementById(id), qa = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
const DB = () => g.UsersDB, T = (k, p) => g.I18N.t(k, p);
const rcv = $('rcvModal');
const S = { timer: 0, next: 0, fio: '', seq: 0, poll: 0, deb: 0, busy: false };
const remote = () => !!(g.Net && g.Net.mode() === 'remote');
const RCV_ST = { PENDING: ['pending', 'info'], APPROVED: ['approved', 'ok'], REJECTED: ['rejected', 'err'] };

function trap(e, root) {
  if (e.key !== 'Tab') return; const f = qa('button:not([disabled]),input,a[href]', root).filter(x => x.offsetParent !== null); if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
}
function msg(text, kind) { const m = $('rcvMsg'); m.textContent = text || ''; m.className = 'msg ' + (kind || 'err'); m.hidden = !text; }

/* статус последней заявки; ответы приходят не по порядку — учитывается только последний запрос */
async function status() {
  const el = $('rcvStat'); if (!el) return; const q = $('rcvUser').value.trim(), my = ++S.seq;
  let r = null; if (q) { try { r = await DB().requestStatus(q); } catch (e) { r = null; } }
  if (my !== S.seq) return;
  const k = r && r.ok ? RCV_ST[r.status] : null;
  if (!k) { el.hidden = true; el.textContent = ''; delete el.dataset.st; return; }
  const key = r.status === 'APPROVED' && r.used ? 'used' : k[0], text = T('rcv.st.' + key);
  el.dataset.st = key; el.className = 'msg ' + (key === 'used' ? 'info' : k[1]); if (el.textContent !== text) el.textContent = text; el.hidden = false;
}
function stopTimer() { clearInterval(S.timer); S.timer = 0; }
function open() {
  g.dispatchEvent(new CustomEvent('abai:auth-close', { detail: { by: 'rcv' } })); if (g.QRJury) g.QRJury.toggle(false);
  const hit = DB().find($('loginUser').value); $('rcvUser').value = hit ? hit.login : $('loginUser').value.trim();
  msg(''); $('rcvLimit').hidden = true; $('rcvSent').hidden = true; stopTimer(); $('rcvSend').disabled = false; status();
  rcv.hidden = false; if ('inert' in $('stage')) $('stage').inert = true; setTimeout(() => $('rcvUser').focus(), 40);
  clearInterval(S.poll); if (remote()) S.poll = setInterval(status, 6000);
}
function close(silent) {
  if (rcv.hidden) return; rcv.hidden = true; stopTimer(); clearInterval(S.poll); S.poll = 0; if ('inert' in $('stage')) $('stage').inert = false; if (!silent) $('rcvLink').focus();
}
function showLimit(r) {
  $('rcvLimit').hidden = false; S.next = r.nextAt; S.fio = r.fio; const span = $('rcvLimit').querySelector('span');
  span.textContent = T('rcv.limit', { fio: r.fio });
  const upd = () => {
    const left = Math.max(0, S.next - Date.now()); $('rcvTimer').textContent = DB().formatClock(left); $('rcvBar').style.transform = 'scaleX(' + (left / DB().RESET_LIMIT_MS).toFixed(5) + ')';
    if (left <= 0) { stopTimer(); $('rcvLimit').hidden = true; msg(T('rcv.unlocked'), 'ok'); }
  };
  stopTimer(); upd(); S.timer = setInterval(upd, 1000);
}
function showSent(r) {
  msg(''); $('sentTo').textContent = r.to; $('sentSubj').textContent = r.subject; $('sentBody').textContent = r.body; $('sentMailto').href = r.mailto;       // письмо администратору предприятия остаётся на русском
  $('rcvReq').textContent = T('rcv.req', { id: r.request.id }); $('rcvSent').hidden = false; $('rcvLimit').hidden = true; stopTimer(); status();
}

$('rcvLink').addEventListener('click', open);
$('rcvUser').addEventListener('input', () => { clearTimeout(S.deb); S.deb = setTimeout(status, remote() ? 350 : 0); const m = $('rcvMsg'); if (!m.hidden) msg(''); });
$('rcvClose').addEventListener('click', () => close()); $('rcvBack').addEventListener('click', () => close());
rcv.addEventListener('mousedown', e => { if (e.target === rcv) close(); });
rcv.addEventListener('keydown', e => trap(e, rcv));
$('rcvForm').addEventListener('submit', async e => {
  e.preventDefault(); const q = $('rcvUser').value.trim();
  if (!q) { msg(T('rcv.err.empty'), 'err'); $('rcvUser').focus(); return; }
  if (S.busy) return; S.busy = true; $('rcvSend').disabled = true;
  let r; try { r = await DB().requestReset(q); } catch (err) { r = { ok: false, reason: 'ERROR' }; }
  S.busy = false; $('rcvSend').disabled = false;
  if (r.ok) return showSent(r);
  if (r.reason === 'LIMIT') { msg(''); return showLimit(r); }
  $('rcvLimit').hidden = true; msg(T(r.reason === 'NETWORK' ? 'auth.err.net' : 'auth.err.nouser'), 'err');
  g.AuthApp.shakeEl(rcv.querySelector('.modal'));
});
$('sentCopy').addEventListener('click', () => {
  const txt = T('rcv.to') + ': ' + $('sentTo').textContent + '\n' + T('rcv.subj') + ': ' + $('sentSubj').textContent + '\n\n' + $('sentBody').textContent, b = $('sentCopy').querySelector('span');
  const done = ok => { const o = b.textContent; b.textContent = T(ok ? 'rcv.copied' : 'rcv.copyfail'); setTimeout(() => { b.textContent = o; }, 1400); };
  try { navigator.clipboard.writeText(txt).then(() => done(true), () => done(false)); } catch (err) { done(false); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !rcv.hidden) close(); });
g.addEventListener('abai:auth-close', e => { if (!e.detail || e.detail.by !== 'rcv') close(true); });
g.addEventListener('abai:lang', () => {
  if (S.timer && !$('rcvLimit').hidden && S.fio) $('rcvLimit').querySelector('span').textContent = T('rcv.limit', { fio: S.fio });
  if (!rcv.hidden) status();
});
g.addEventListener('abai:pwdsync', () => { if (!rcv.hidden) status(); });                      // локальный режим: заявку одобрили в другой вкладке
g.addEventListener('abai:pwdused', () => { if (!rcv.hidden) status(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !rcv.hidden) status(); });
})(window);
