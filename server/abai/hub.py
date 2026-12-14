# -*- coding: utf-8 -*-
"""Шина событий и «ведущий» подстанции.

• События: кольцевой буфер с возрастающим номером seq. Клиент держит длинный опрос GET /events?since=<seq>: сервер отвечает сразу, как только
  появилось что-то новое для этого клиента. Событие может быть адресным (aud): только своему аккаунту, своей сессии, одной вкладке или администраторам.
  Автор события (src — идентификатор вкладки) своё событие не получает: он уже применил изменение у себя.
• Ведущий (lease): физику подстанции считает ОДНА вкладка на всех устройствах. Сервер арбитр: роль держится, пока владелец подтверждает её
  (heartbeat ≤ lead_ttl_s), более приоритетный претендент забирает роль сразу. Сообщения «такт / событие / полный снимок» принимаются только от ведущего.
"""
import threading
import time
from collections import deque


class Event:
    __slots__ = ('seq', 'topic', 'data', 'aud', 'src', 'dev', 'ts')

    def __init__(self, seq, topic, data, aud, src, dev, ts):
        self.seq, self.topic, self.data, self.aud, self.src, self.dev, self.ts = seq, topic, data, aud, src, dev, ts

    def visible(self, ident):
        if self.src and self.src == ident.cid:
            return False
        a = self.aud
        if not a:
            return True
        if 'uid' in a and ident.uid != a['uid']:
            return False
        if 'sid' in a and ident.sid != a['sid']:
            return False
        if 'cid' in a and ident.cid != a['cid']:
            return False
        if 'role' in a and ident.role not in a['role']:
            return False
        return True

    def wire(self):
        return {'seq': self.seq, 'topic': self.topic, 'data': self.data, 'dev': self.dev, 'ts': round(self.ts, 3)}


class Hub:
    def __init__(self, ring=4000, lead_ttl=3.0):
        self.cond = threading.Condition()
        self.ring = deque(maxlen=ring)
        self.seq = 0
        self.lead_ttl = lead_ttl
        self.leases = {}
        self.lead_lock = threading.Lock()
        self.closed = False

    # ---------------- события ----------------
    def publish(self, topic, data, aud=None, src='', dev=''):
        with self.cond:
            self.seq += 1
            self.ring.append(Event(self.seq, topic, data, aud, src, dev, time.time()))
            self.cond.notify_all()
            return self.seq

    def head(self):
        with self.cond:
            return self.seq

    def poll(self, ident, since, wait, limit=400):
        """→ {'seq': курсор, 'events': [...], 'reset': bool}. reset — клиент отстал дальше буфера (или сервер перезапущен): нужна полная синхронизация."""
        deadline = time.time() + max(0.0, wait)
        with self.cond:
            while True:
                if self.closed:
                    return {'seq': self.seq, 'events': [], 'reset': False}
                if since > self.seq or (self.ring and since < self.ring[0].seq - 1 and since > 0):
                    return {'seq': self.seq, 'events': [], 'reset': True}
                evs = []
                for e in self.ring:
                    if e.seq > since and e.visible(ident):
                        evs.append(e.wire())
                        if len(evs) >= limit:
                            break
                if evs:
                    return {'seq': evs[-1]['seq'] if len(evs) >= limit else self.seq, 'events': evs, 'reset': False}
                left = deadline - time.time()
                if left <= 0:
                    return {'seq': self.seq, 'events': [], 'reset': False}
                self.cond.wait(min(left, 1.0))

    def close(self):
        with self.cond:
            self.closed = True
            self.cond.notify_all()

    # ---------------- ведущий ----------------
    def _alive(self, lease, now):
        return lease is not None and now - lease['hb'] <= self.lead_ttl

    def leader(self, name):
        with self.lead_lock:
            l = self.leases.get(name)
            return dict(l) if self._alive(l, time.time()) else None

    def claim(self, name, ident, pr, eligible):
        """Претендент подтверждает / запрашивает роль. → {'leader': cid|None, 'you': bool, 'ttl': с}"""
        now = time.time()
        changed = None
        with self.lead_lock:
            cur = self.leases.get(name)
            if not self._alive(cur, now):
                cur = None
            if eligible:
                if cur is None or cur['cid'] == ident.cid or pr > cur['pr']:
                    if cur is None or cur['cid'] != ident.cid:
                        changed = ident.cid
                        self.leases[name] = {'cid': ident.cid, 'sid': ident.sid, 'uid': ident.uid, 'dev': ident.dev, 'pr': pr, 'since': now, 'hb': now}
                    else:
                        cur['hb'] = now
                        cur['pr'] = pr
                    cur = self.leases[name]
            res = {'leader': cur['cid'] if cur else None, 'you': bool(cur and cur['cid'] == ident.cid), 'ttl': self.lead_ttl,
                   'dev': cur['dev'] if cur else ''}
        if changed:
            self.publish('lead', {'name': name, 'cid': changed, 'dev': ident.dev}, src=ident.cid, dev=ident.dev)
        return res

    def release(self, name, cid):
        with self.lead_lock:
            cur = self.leases.get(name)
            if cur and cur['cid'] == cid:
                del self.leases[name]
                return True
        return False

    def drop_sid(self, sid):
        """Сессия завершена (выход, «кик», истечение срока): её вкладки больше не ведущие."""
        with self.lead_lock:
            for n in [n for n, l in self.leases.items() if l['sid'] == sid]:
                del self.leases[n]

    def is_leader(self, name, ident):
        l = self.leader(name)
        return bool(l and l['cid'] == ident.cid and l['sid'] == ident.sid)
