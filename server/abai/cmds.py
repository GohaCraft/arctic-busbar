# -*- coding: utf-8 -*-
"""Команды, переданные ведущему подстанции. Номер команды одноразовый и привязан к вкладке-ведущему: только он может приписать запись журнала автору команды."""
import secrets
import threading
import time

TTL_S = 60.0
MAX = 512


class Cmds:
    def __init__(self):
        self.lock = threading.Lock()
        self.items = {}

    def issue(self, actor, lead_cid):
        cid = secrets.token_urlsafe(9)
        now = time.time()
        with self.lock:
            for k in [k for k, v in self.items.items() if v['exp'] < now]:
                del self.items[k]
            if len(self.items) >= MAX:
                self.items.pop(next(iter(self.items)))
            self.items[cid] = {'actor': dict(actor), 'lead': lead_cid, 'exp': now + TTL_S}
        return cid

    def take(self, cid, lead_cid):
        """→ actor | None. Номер действует TTL_S секунд и только для ведущего, которому команда выдана; одна команда может дать несколько событий — несколько записей журнала."""
        now = time.time()
        with self.lock:
            v = self.items.get(str(cid))
            if not v or v['exp'] < now or v['lead'] != lead_cid:
                return None
            return dict(v['actor'])
