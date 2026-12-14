/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/auth/auth-demo.js  (меню тестовых аккаунтов [?] на экране входа; ТОЛЬКО DEMO_MODE)
   Собирается из demo-data.js (window.ABAI_DEMO) и в боевом режиме в DOM не существует вообще: кнопки [?] и список аккаунтов не создаются, а не прячутся.
   «Демо» здесь = UsersDB.DEMO: в серверном режиме это И настройка клиента (ABAI_CONFIG.DEMO_MODE), И настройка сервера (server/config.json: demo).
   Заодно подписывает кнопку QR под режим: DEMO — код с экрана ПК, боевой режим — личный PIN из профиля.
   Слушает: abai:auth-ready (режим работы известен), abai:auth-close (закрыть меню). Зависит от auth.js (AuthApp). */
(function (g) {
'use strict';
const $ = id => document.getElementById(id), qa = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
const DB = () => g.UsersDB, coarse = () => g.matchMedia('(pointer:coarse)').matches;
let pop = null, hb = null, built = false;

function closePop(focus) { if (!pop || pop.hidden) return; pop.hidden = true; hb.setAttribute('aria-expanded', 'false'); if (focus) hb.focus(); }
function openPop() { pop.hidden = false; hb.setAttribute('aria-expanded', 'true'); const f = qa('.acct', pop)[0]; if (f && !coarse()) f.focus(); }

function build() {
  const A = g.ABAI_DEMO; if (!A || !A.accounts) return;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  hb = document.createElement('button'); hb.type = 'button'; hb.className = 'help'; hb.id = 'helpBtn'; hb.textContent = '?';
  hb.setAttribute('aria-haspopup', 'menu'); hb.setAttribute('aria-expanded', 'false'); hb.setAttribute('aria-controls', 'acctPop'); hb.setAttribute('data-i18n-title', 'auth.help'); hb.setAttribute('data-i18n-aria', 'auth.help');
  pop = document.createElement('div'); pop.className = 'pop'; pop.id = 'acctPop'; pop.setAttribute('role', 'menu'); pop.setAttribute('data-i18n-aria', 'auth.help'); pop.hidden = true;
  pop.innerHTML = '<div class="pop-h"><span data-i18n="auth.pop.h1">Тестовые аккаунты</span><span data-i18n="auth.pop.h2">клик = автоподстановка</span></div>' + A.accounts.map(a =>
    '<button type="button" class="acct" role="menuitem" data-u="' + esc(a.login) + '" data-p="' + esc(a.pass) + '"><b><span data-i18n="role.' + a.role + '"></span><small>' + esc(a.badge) + '</small></b><span>' + esc(a.login) + ' · ' + esc(a.id) + ' · ' +
    (a.role === 'jury' ? '<span data-i18n="name.jury"></span>' : esc(a.fio)) + '</span><i>' + esc(a.pass) + '</i></button>').join('');
  const card = $('card'); card.appendChild(hb); card.appendChild(pop);
  hb.addEventListener('click', e => { e.stopPropagation(); pop.hidden ? openPop() : closePop(); });
  pop.addEventListener('click', e => {
    const a = e.target.closest('.acct'); if (!a) return;
    $('loginUser').value = a.dataset.u; $('loginPass').value = a.dataset.p; g.AuthApp.msg(''); closePop(); $('loginBtn').focus();
  });
  pop.addEventListener('keydown', e => {
    const items = qa('.acct', pop), i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== hb) closePop(); });
  g.I18N.apply(card);
}

/* подписи кнопки QR и подсказки в панели — по режиму: DEMO — код с экрана ПК; боевой режим — личный PIN из профиля */
function labelQr(demo) {
  const qb = $('qrBtn'); if (qb) { const t = demo ? 'auth.qr.t' : 'auth.qr2.t'; qb.setAttribute('data-i18n-title', t); qb.setAttribute('data-i18n-aria', t); }
  const en = qa('#drawer .tp-phone > .dim')[0]; if (en) en.setAttribute('data-i18n', demo ? 'qr.enter' : 'qr.pin');
  g.I18N.apply($('card')); g.I18N.apply($('drawer'));
}

g.addEventListener('abai:auth-ready', () => {
  if (built) return; built = true;
  const demo = !!(DB() && DB().DEMO); labelQr(demo); if (demo) build();
});
g.addEventListener('abai:auth-close', e => { if (!e.detail || e.detail.by !== 'demo') closePop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(true); });
g.AuthDemo = Object.freeze({ built: () => built, close: closePop });
})(window);
