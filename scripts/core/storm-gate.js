/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/core/storm-gate.js  (ЭТАП 6, Б22: краш-тесты потока оборудования)
   Ограничитель «шторма» автоматических записей журнала.

   Зачем. Сбойный датчик или дребезжащий USB-контакт меняет показание каждый такт: напряжение 0 ↔ 220 В, связь «есть / нет», температура через порог. Каждое такое
   переключение — событие подстанции (блэкаут, потеря и возврат оборудования, резерв EKF, сработавший плагин), а каждое событие — запись в журнале. Без ограничителя
   20 переключений в секунду за минуту вытеснили бы из журнала (в памяти — 500 последних записей) всё, что написали люди, и упёрлись бы в предел записей сервера
   (около 120 в минуту на сессию), после которого настоящие записи отклонялись бы.

   Правило. Для каждого ключа (событие + узел) пропускается не больше MAX записей за окно WIN миллисекунд. Остальные не пишутся, а СЧИТАЮТСЯ; когда окно заканчивается,
   вызывающий код получает счёт (flush(ключ, N)) и пишет ОДНУ сводную запись «повторы свёрнуты: N». Так журнал остаётся читаемым, а потери видны, а не молчаливы.
   Ограничитель применяется только к системным (автоматическим) записям; действия сотрудников под него не попадают: ни одно нажатие человека не может быть «свёрнуто».

   Интерфейс: StormGate.create({ win, max, keys, now }) → { pass(ключ, flush) → true | false, pending(), reset() }
     win   окно, мс (по умолчанию 60 000);  max   записей на ключ в окне (по умолчанию 5);  keys  сколько ключей помнить одновременно (по умолчанию 64);
     now   источник времени (для проверок), по умолчанию Date.now.
   Число ключей ограничено: при переполнении забывается самый старый ключ — память не растёт, даже если узлы называются как угодно. */
(function (g) {
'use strict';

function create(opt) {
  const o = opt || {};
  const WIN = Math.max(1, Math.floor(+o.win) || 60000), MAX = Math.max(1, Math.floor(+o.max) || 5), KEYS = Math.max(4, Math.floor(+o.keys) || 64);
  const clock = typeof o.now === 'function' ? o.now : Date.now;
  const book = new Map();                                                                               // ключ → { t: [метки времени пропущенных записей], muted, timer }

  function finish(key, st, flush) {                                                                     // окно закончилось: сообщить, сколько записей свёрнуто
    st.timer = 0; const n = st.muted; st.muted = 0;
    const now = clock(); st.t = st.t.filter(x => now - x < WIN); if (!st.t.length && book.get(key) === st) book.delete(key);
    if (n > 0 && typeof flush === 'function') { try { flush(key, n); } catch (err) { /* журнал недоступен: сводная запись пропадает, но не ломает поток */ } }
  }
  function pass(key, flush) {
    const k = String(key), now = clock(); let st = book.get(k);
    if (!st) {
      st = { t: [], muted: 0, timer: 0, flush: null }; book.set(k, st);
      if (book.size > KEYS) {                                                                           // самый давний ключ забывается; если за ним числились свёрнутые записи — счёт объявляется сразу
        const old = book.keys().next().value, dead = book.get(old); book.delete(old);
        if (dead) { clearTimeout(dead.timer); const n = dead.muted; dead.muted = 0; if (n > 0 && typeof dead.flush === 'function') { try { dead.flush(old, n); } catch (err) { /* ok */ } } }
      }
    }
    st.t = st.t.filter(x => now - x < WIN);
    if (st.t.length < MAX) { st.t.push(now); return true; }
    st.muted++; st.flush = flush;
    if (!st.timer) st.timer = setTimeout(() => finish(k, st, flush), Math.max(50, WIN - (now - st.t[0])));   // сводная запись — когда освободится первое место в окне
    return false;
  }
  return {
    pass,
    pending: () => { let n = 0; book.forEach(st => { n += st.muted; }); return n; },                    // сколько записей сейчас свёрнуто и ещё не объявлено
    reset: () => { book.forEach(st => clearTimeout(st.timer)); book.clear(); }
  };
}

g.StormGate = Object.freeze({ create });
})(window);
