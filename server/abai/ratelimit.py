# -*- coding: utf-8 -*-
"""Защита от подбора паролей и от заваливания запросами (всё в памяти процесса; перезапуск сбрасывает счётчики)."""
import threading
import time

LOCK_BASE_S, LOCK_CAP_S = 30, 300
MAX_KEYS = 20000                                       # предел записей счётчиков неудач: перебор с тысячами выдуманных устройств и логинов не должен съедать память сервера


class LoginGuard:
    """Три независимых счётчика неудач:
      • (аккаунт, устройство)  — как прежняя блокировка вкладки: N неудач подряд → 30 с, дальше ×2 до 5 мин;
      • (аккаунт, адрес)       — подбор с подменой идентификатора устройства упирается в более высокий порог;
      • адрес целиком          — не больше M неудач за 10 минут (перебор логинов)."""

    def __init__(self, n_dev=5, n_ip=20, n_all=60):
        self.n_dev, self.n_ip, self.n_all = n_dev, n_ip, n_all
        self.lock = threading.Lock()
        self.c = {}
        self.win = {}

    def _keys(self, dev, ip, acct):
        return (('d', dev, acct, self.n_dev), ('i', ip, acct, self.n_ip))

    def left(self, dev, ip, acct):
        """→ мс до конца блокировки (0 = можно пробовать)."""
        now = time.time()
        with self.lock:
            until = max([self.c.get(k[:3], (0, 0, 0))[1] for k in self._keys(dev, ip, acct)] + [self.win.get(ip, (0, 0))[1]])
        return max(0, int((until - now) * 1000))

    def fail(self, dev, ip, acct):
        now = time.time()
        with self.lock:
            for k in self._keys(dev, ip, acct):
                n, until, _ = self.c.get(k[:3], (0, 0, 0))
                n += 1
                if n % k[3] == 0:
                    until = now + min(LOCK_CAP_S, LOCK_BASE_S * 2 ** (n // k[3] - 1))
                self.c[k[:3]] = (n, until, now)
            arr, until = self.win.get(ip, ([], 0))
            arr = [t for t in arr if now - t < 600] + [now]
            if len(arr) >= self.n_all:
                until, arr = now + LOCK_CAP_S, []
            self.win[ip] = (arr, until)
            if len(self.c) > MAX_KEYS or len(self.win) > MAX_KEYS:
                self._gc(now)

    def _gc(self, now):
        """Сначала забываем тех, кто давно не подбирал и не заблокирован; если всё свежее — оставляем самых новых (заблокированных — в первую очередь)."""
        self.c = {k: v for k, v in self.c.items() if v[1] > now or now - v[2] < 3600}
        if len(self.c) > MAX_KEYS:
            self.c = dict(sorted(self.c.items(), key=lambda kv: (kv[1][1] > now, kv[1][2]), reverse=True)[:MAX_KEYS * 3 // 4])
        self.win = {ip: v for ip, v in self.win.items() if v[1] > now or any(now - t < 600 for t in v[0])}
        if len(self.win) > MAX_KEYS:
            self.win = dict(sorted(self.win.items(), key=lambda kv: (kv[1][1] > now, kv[1][0][-1] if kv[1][0] else 0), reverse=True)[:MAX_KEYS * 3 // 4])

    def ok(self, dev, ip, acct):
        with self.lock:
            for k in self._keys(dev, ip, acct):
                self.c.pop(k[:3], None)

    def reset(self):
        with self.lock:
            self.c.clear()
            self.win.clear()


class Buckets:
    """Ведро токенов: rate запросов в секунду, пик burst."""

    def __init__(self):
        self.lock = threading.Lock()
        self.b = {}

    def allow(self, key, rate, burst, cost=1.0):
        now = time.time()
        with self.lock:
            tokens, ts = self.b.get(key, (burst, now))
            tokens = min(burst, tokens + (now - ts) * rate)
            if tokens < cost:
                self.b[key] = (tokens, now)
                return False
            self.b[key] = (tokens - cost, now)
            if len(self.b) > 5000:
                for k in [k for k, (t, s) in self.b.items() if now - s > 120]:
                    del self.b[k]
            return True
