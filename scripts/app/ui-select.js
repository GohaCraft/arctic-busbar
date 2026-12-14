/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/ui-select.js  (ЭТАП 6: выпадающий список в стиле приложения вместо системного <select>)
   Зачем: системный список нельзя оформить (углы, высота, полоса прокрутки, перенос длинных названий) и он по-разному выглядит на ПК и телефоне. Здесь:
   • кнопка + всплывающий список со скруглёнными краями (стекло), видно не больше N строк (по умолчанию 5,5 — чтобы было понятно, что список прокручивается), прокрутка колесом мыши и пальцем,
     тонкая полоса прокрутки в цвет темы, длинные названия переносятся по словам, выбранное значение отмечено галочкой;
   • клавиатура: ↑ ↓ Home End, Enter / Пробел — выбрать, Esc — закрыть, буква — перейти к строке на эту букву; список закрывается при клике снаружи, прокрутке страницы и смене размера окна;
   • телефон (≤ 820 px): список открывается нижней шторкой с затемнением, строки крупнее (но без «липких» зон: высота строки 44 px);
   • исходный <select> остаётся в DOM (скрыт, но доступен): код приложения и тесты по-прежнему читают .value и слушают событие change.
   Список сам перестраивается, когда меняются <option> (MutationObserver); если значение .value выставлено кодом — вызовите UISelect.sync(select).
   API: window.UISelect = { attach(select, {rows}), sync(select), closeAll() }. Зависит от ui-kit.js. */
(function (g) {
'use strict';
const D = document, U = g.UI, esc = U.esc, ico = U.ico, T = U.T;
const inst = new Map();                                                         // <select> → экземпляр
let cur = null;                                                                 // открытый сейчас список
const phone = () => g.matchMedia('(max-width:820px)').matches;

function optionsOf(sel) { return Array.prototype.filter.call(sel.options, o => !o.hidden && !o.disabled).map(o => ({ v: o.value, t: o.textContent.trim() })); }

function attach(sel, opts) {
  if (!sel || sel.tagName !== 'SELECT') return null; if (inst.has(sel)) return inst.get(sel);
  const rows = (opts && opts.rows) || 5.5;
  const root = D.createElement('div'); root.className = 'dd'; if (sel.dataset.ddClass) root.className += ' ' + sel.dataset.ddClass;
  const btn = D.createElement('button'); btn.type = 'button'; btn.className = 'dd-btn inp'; btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span class="dd-val"></span>' + ico('chev', 'dd-chev');
  const paintLabel = () => { const l = sel.getAttribute('aria-label'); if (l) { if (btn.getAttribute('aria-label') !== l) btn.setAttribute('aria-label', l); } else btn.removeAttribute('aria-label'); };   // подпись кнопки следует за подписью select: при смене языка она не остаётся русской
  paintLabel();
  const pop = D.createElement('div'); pop.className = 'dd-pop float'; pop.hidden = true; pop.style.setProperty('--dd-rows', rows);
  const list = D.createElement('div'); list.className = 'dd-list'; list.setAttribute('role', 'listbox'); list.tabIndex = -1; pop.appendChild(list);
  const back = D.createElement('div'); back.className = 'dd-back'; back.hidden = true;
  sel.parentNode.insertBefore(root, sel); root.appendChild(btn); root.appendChild(sel); sel.classList.add('dd-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
  D.body.appendChild(back); D.body.appendChild(pop);
  const it = { sel, root, btn, pop, list, back, act: -1, items: [], typed: '', typedAt: 0, mo: null, q: 0 };
  inst.set(sel, it);

  const paintBtn = () => { const o = sel.options[sel.selectedIndex]; const t = o ? o.textContent.trim() : ''; const v = btn.querySelector('.dd-val'); if (v.textContent !== t) v.textContent = t; v.title = t; };
  const build = () => {
    it.items = optionsOf(sel); const sig = sel.value + '\u0001' + it.items.map(o => o.v + '\u0002' + o.t).join('\u0003');
    paintLabel(); paintBtn(); btn.disabled = sel.disabled;
    if (sig === it.sig) return;                                                    // ничего не изменилось: не перерисовываем (иначе открытый список «прыгал» бы к началу при каждом новом событии журнала)
    it.sig = sig; const top = list.scrollTop;
    list.innerHTML = it.items.map((o, i) => '<div class="dd-opt" role="option" id="' + (sel.id || 'dd') + '-o' + i + '" data-i="' + i + '" aria-selected="' + (o.v === sel.value ? 'true' : 'false') + '"><span>' + esc(o.t) + '</span>' + ico('check', 'dd-ck') + '</div>').join('');
    list.scrollTop = top; if (cur === it && it.act >= 0) U.qa('.dd-opt', list).forEach((e, k) => e.classList.toggle('act', k === it.act));
  };
  it.build = build; it.paintBtn = paintBtn;
  const mark = i => {
    it.act = i; U.qa('.dd-opt', list).forEach((e, k) => e.classList.toggle('act', k === i)); const e = list.children[i];
    if (e) { btn.setAttribute('aria-activedescendant', e.id); const top = e.offsetTop, h = e.offsetHeight; if (top < list.scrollTop) list.scrollTop = top - 4; else if (top + h > list.scrollTop + list.clientHeight) list.scrollTop = top + h - list.clientHeight + 4; }
  };
  const place = () => {
    const r = btn.getBoundingClientRect();
    if (phone()) { pop.style.cssText = '--dd-rows:' + rows + ';'; return; }
    const w = Math.max(r.width, 220), below = g.innerHeight - r.bottom, want = Math.min(rows * 40 + 8, 320), up = below < want + 16 && r.top > below;
    pop.style.cssText = '--dd-rows:' + rows + ';left:' + Math.max(8, Math.min(r.left, g.innerWidth - w - 8)) + 'px;width:' + w + 'px;' + (up ? 'bottom:' + (g.innerHeight - r.top + 6) + 'px;top:auto' : 'top:' + (r.bottom + 6) + 'px;bottom:auto');
    pop.dataset.up = up ? '1' : '0';
  };
  const open = () => {
    if (btn.disabled || cur === it) return; closeAll(); build(); if (!it.items.length) return; cur = it;
    pop.hidden = false; back.hidden = !phone(); place(); btn.setAttribute('aria-expanded', 'true'); root.dataset.open = '1';
    requestAnimationFrame(() => { pop.dataset.open = '1'; }); const i = Math.max(0, it.items.findIndex(o => o.v === sel.value)); mark(i);
    const e = list.children[i]; if (e) list.scrollTop = Math.max(0, e.offsetTop - list.clientHeight / 2 + e.offsetHeight / 2);
  };
  const close = focus => {
    if (cur !== it) return; cur = null; delete pop.dataset.open; pop.hidden = true; back.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.removeAttribute('aria-activedescendant'); delete root.dataset.open;
    if (focus) btn.focus({ preventScroll: true });
  };
  const choose = i => {
    const o = it.items[i]; if (!o) return; const changed = sel.value !== o.v; sel.value = o.v; paintBtn(); close(true);
    if (changed) { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  it.close = close;
  btn.addEventListener('click', () => (cur === it ? close(true) : open()));
  btn.addEventListener('keydown', e => {
    const n = it.items.length, k = e.key;
    if (cur !== it) { if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') { e.preventDefault(); open(); } return; }
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (k === 'ArrowDown') { e.preventDefault(); mark(Math.min(n - 1, it.act + 1)); }
    else if (k === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, it.act - 1)); }
    else if (k === 'Home') { e.preventDefault(); mark(0); } else if (k === 'End') { e.preventDefault(); mark(n - 1); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(it.act); }
    else if (k === 'Tab') close(false);
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {                         // перейти к строке, начинающейся с набранных букв
      const now = Date.now(); it.typed = (now - it.typedAt > 700 ? '' : it.typed) + k.toLowerCase(); it.typedAt = now;
      const j = it.items.findIndex(o => o.t.toLowerCase().indexOf(it.typed) === 0); if (j >= 0) mark(j);
    }
  });
  list.addEventListener('click', e => { const o = e.target.closest('.dd-opt'); if (o) choose(+o.dataset.i); });
  list.addEventListener('pointermove', e => { const o = e.target.closest('.dd-opt'); if (o && +o.dataset.i !== it.act) mark(+o.dataset.i); });
  back.addEventListener('pointerdown', () => close(false));
  it.mo = new MutationObserver(() => { if (it.q) return; it.q = 1; Promise.resolve().then(() => { it.q = 0; build(); if (cur === it) place(); }); });
  it.mo.observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'label', 'aria-label'] });
  sel.addEventListener('change', paintBtn);
  it.place = place; build(); return it;
}
function sync(sel) { const it = inst.get(sel); if (it) { it.build(); if (cur === it) it.place(); } }
function closeAll(focus) { if (cur) cur.close(!!focus); }

D.addEventListener('pointerdown', e => { if (cur && !e.target.closest('.dd-pop') && !e.target.closest('.dd')) cur.close(false); }, true);
g.addEventListener('resize', () => { if (cur) { if (phone() !== !cur.back.hidden) cur.close(false); else cur.place(); } });
D.addEventListener('scroll', e => { if (cur && !(e.target.closest && e.target.closest('.dd-pop'))) cur.close(false); }, true);          // прокрутка страницы под списком — список закрывается
g.addEventListener('abai:wnd', () => closeAll(false));
g.addEventListener('abai:view', () => closeAll(false));
g.addEventListener('abai:lang', () => inst.forEach(it => { Promise.resolve().then(() => it.build()); }));

g.UISelect = Object.freeze({ attach, sync, closeAll });
})(window);
