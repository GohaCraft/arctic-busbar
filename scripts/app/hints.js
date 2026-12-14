/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/hints.js  (ЭТАП 6: значки «?» — «переводчик с энергетического на человеческий»)
   Любой элемент с атрибутом data-hint="<ключ>" получает рядом значок «?» (кнопку, а не title: работает на телефоне). Текст подсказки — словарь i18n, ключ h.<ключ>, ОДНА фраза простыми словами
   (например, «Число Био = 0,0012 — доказывает, что шина прогревается равномерно насквозь»). Параметры в тексте ({t}, {bi}) подставляет функция, зарегистрированная через Hints.provide(ключ, fn).
   • ПК: подсказка появляется при наведении и при фокусе с клавиатуры; щелчок «закрепляет» её.   • Телефон: касание открывает, касание в другом месте или Esc закрывают.
   • Значок вставляется ПОСЛЕ элемента (а не внутрь), поэтому I18N.apply, переписывающий textContent у [data-i18n], его не стирает. Динамически добавленные элементы подхватывает MutationObserver.
   • Не требует сети и внешних ресурсов: все тексты лежат в словаре (шесть языков).
   API: window.Hints = { scan(root), provide(key, fn), text(key), close() }. Зависит от ui-kit.js и i18n.js. */
(function (g) {
'use strict';
const D = g.document, T = g.UI.T;
const P = {};                                                                      // ключ → () => параметры подстановки
let pop = null, cur = null, pinned = false, hideT = 0;

function text(key) {
  let p = {}; try { p = P[key] ? P[key]() || {} : {}; } catch (e) { p = {}; }
  return T('h.' + key, p);
}
function make(key) {
  const b = D.createElement('button'); b.type = 'button'; b.className = 'qh'; b.dataset.hk = key; b.textContent = '?';
  b.setAttribute('aria-label', T('hint.aria')); b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-haspopup', 'true'); return b;
}
function scan(root) {
  const r = root || D; if (!r.querySelectorAll) return;
  const list = Array.prototype.slice.call(r.querySelectorAll('[data-hint]'));
  if (r.matches && r.matches('[data-hint]')) list.unshift(r);
  list.forEach(el => { if (el.dataset.hdone === '1') return; el.dataset.hdone = '1'; el.insertAdjacentElement('afterend', make(el.dataset.hint)); });
}

/* ---------- всплывающая подсказка ---------- */
function ensure() {
  if (pop) return pop;
  pop = D.createElement('div'); pop.className = 'hint-pop float'; pop.setAttribute('role', 'tooltip'); pop.id = 'hintPop'; pop.hidden = true; D.body.appendChild(pop); return pop;
}
function place() {
  if (!cur || !pop || pop.hidden) return;
  const r = cur.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = g.innerWidth, vh = g.innerHeight;
  let top = r.bottom + 8; if (top + h > vh - 8) top = Math.max(8, r.top - h - 8);
  pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8)) + 'px'; pop.style.top = top + 'px';
}
function show(btn, pin) {
  clearTimeout(hideT); if (cur && cur !== btn) cur.setAttribute('aria-expanded', 'false');
  cur = btn; pinned = !!pin; const p = ensure(); p.textContent = text(btn.dataset.hk); p.hidden = false; btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-describedby', 'hintPop'); place();
}
function close() {
  clearTimeout(hideT); if (cur) { cur.setAttribute('aria-expanded', 'false'); cur.removeAttribute('aria-describedby'); } cur = null; pinned = false; if (pop) pop.hidden = true;
}
const finePointer = () => g.matchMedia && g.matchMedia('(hover:hover) and (pointer:fine)').matches;

D.addEventListener('mouseover', e => { const b = e.target.closest && e.target.closest('.qh'); if (b && finePointer() && !pinned) show(b, false); });
D.addEventListener('mouseout', e => { const b = e.target.closest && e.target.closest('.qh'); if (b && !pinned) { clearTimeout(hideT); hideT = setTimeout(close, 120); } });
D.addEventListener('focusin', e => { const b = e.target.closest && e.target.closest('.qh'); if (b && !pinned) show(b, false); });
D.addEventListener('focusout', e => { const b = e.target.closest && e.target.closest('.qh'); if (b && !pinned) close(); });
D.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('.qh');
  if (b) { e.preventDefault(); e.stopPropagation(); if (cur === b && pinned) close(); else show(b, true); return; }
  if (pop && !pop.hidden && !e.target.closest('#hintPop')) close();
}, true);
D.addEventListener('keydown', e => { if (e.key === 'Escape' && pop && !pop.hidden) close(); });                 /* фокус не трогаем: иначе возврат фокуса на «?» тут же открыл бы подсказку заново */
g.addEventListener('resize', place); g.addEventListener('scroll', () => { if (cur) place(); }, true);
g.addEventListener('abai:lang', () => { D.querySelectorAll('.qh').forEach(b => b.setAttribute('aria-label', T('hint.aria'))); if (cur && pop && !pop.hidden) pop.textContent = text(cur.dataset.hk); });

/* динамические узлы (карточки, окна) */
function watch() {
  if (!g.MutationObserver) return;
  new g.MutationObserver(ms => { ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) scan(n); })); }).observe(D.body, { childList: true, subtree: true });
}
function init() { scan(D); watch(); }
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();

g.Hints = Object.freeze({ scan, provide: (key, fn) => { if (typeof fn === 'function') P[key] = fn; }, text, close });
})(window);
