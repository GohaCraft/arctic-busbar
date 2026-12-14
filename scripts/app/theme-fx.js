/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/theme-fx.js  (ЭТАП 6, Б14: плавная смена темы)
   Тему меняет Store — синхронно: атрибут data-theme на <html>, а палитра холстов (граф, графики) читается из CSS-переменных сразу. Этот модуль только показывает переход:
   поверх экрана на миг встаёт «занавес» цвета фона ПРЕЖНЕЙ темы и за ~0,4 с растворяется, открывая новую. Работает при любой смене — и по клику в «Настройках»,
   и когда тему сменили на другом устройстве аккаунта (общая синхронизация настроек), поэтому при показе жюри смена на ПК плавно видна на телефоне.
   Не играет: если у аккаунта выключены анимации (настройка «anim»), если в системе включено «Уменьшить анимацию», если вкладка не на экране, если фон не изменился.
   Занавес не перехватывает касания (pointer-events: none) и скрыт от скринридеров. API: window.ThemeFx = { veil }. */
(function (g) {
'use strict';
const D = g.document, R = D.documentElement;
const reduced = () => !!(g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches);
const bgNow = () => g.getComputedStyle(R).getPropertyValue('--background').trim();
let bg = bgNow(), timer = 0;
function veil(from) {
  const old = D.getElementById('themeVeil'); if (old) old.remove();
  const v = D.createElement('div'); v.id = 'themeVeil'; v.className = 'theme-veil'; v.setAttribute('aria-hidden', 'true'); v.style.background = from; D.body.appendChild(v);
  void v.offsetWidth; v.classList.add('out');                                                      // принудительный пересчёт стиля: переход стартует сразу, не дожидаясь кадров
  clearTimeout(timer); timer = setTimeout(() => v.remove(), 560);
}
g.addEventListener('abai:settings', e => {
  if (!e.detail || e.detail.key !== 'theme') return;
  const from = bg; bg = bgNow();
  if (!D.body || !from || from === bg || D.visibilityState !== 'visible' || reduced() || D.body.classList.contains('no-animations')) return;
  veil(from);
});
g.ThemeFx = Object.freeze({ veil });
})(window);
