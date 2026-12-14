# -*- coding: utf-8 -*-
"""Сборка приложения: база, шина, сервисы. Не знает про HTTP — поэтому тестируется и без сети."""
import hashlib
import hmac
import os
import secrets
import time

from . import SERVER_VERSION, seed
from . import users as U
from .audit import Audit
from .auth import Auth
from .backup import Backup
from .cmds import Cmds
from .db import Database
from .docs import Docs
from .hub import Hub
from .notify import Notifier
from .otp import Otp
from .pwdreset import PwdReset
from .ratelimit import Buckets, LoginGuard
from .sessions import Sessions


class App:
    def __init__(self, cfg):
        self.cfg = cfg
        os.makedirs(cfg.data_dir, exist_ok=True)
        self.db = Database(os.path.join(cfg.data_dir, 'abai.db'))
        U.ensure_users(self.db)
        if cfg.demo:
            seed.seed_audit(self.db)
        self.hub = Hub(cfg.events_ring, cfg.lead_ttl_s)
        self.sessions = Sessions(self.db, cfg.session_ttl_s)
        self.otp = Otp(self.db, cfg.demo, cfg.qr_ttl_s)
        self.cmds = Cmds()
        self.audit = Audit(self.db, self.hub, cfg.audit_serve, self.cmds)
        self.docs = Docs(self.db, self.hub, cfg.demo)
        self.notify = Notifier(cfg, self.docs, self.audit)
        self.audit.on_add = self.notify.offer
        self.pwd = PwdReset(self.db, self.hub, self.audit, hmac.new(self.otp.key, b'pwd-plain', hashlib.sha256).digest())
        r = cfg.rate
        self.guard = LoginGuard(r['login_device'], r['login_ip'], r['login_ip_all'])
        self.buckets = Buckets()
        self.auth = Auth(self)
        self.backup = Backup(self)
        self.epoch = secrets.token_hex(4)
        self.started = time.time()

    # ------------------------------------------------------------------
    def info(self):
        """Публичные сведения (без входа): режим, сроки, расписание полярной ночи — экран входа показывает «полярную ночь» так же, как внутренний интерфейс."""
        d = self.docs.get('polar')
        return {'ok': True, 'name': 'ARCTIC BUSBAR AI', 'server': SERVER_VERSION, 'demo': self.cfg.demo, 'time': int(time.time() * 1000), 'epoch': self.epoch,
                'publicUrl': self.cfg.public_url, 'sessionTtlS': self.cfg.session_ttl_s, 'qrTtlS': self.cfg.qr_ttl_s, 'leadTtlS': self.cfg.lead_ttl_s,
                'polar': d['val'] if d and isinstance(d.get('val'), dict) else None, 'webhook': self.notify.configured(),
                'features': ['docs', 'audit', 'events', 'relay', 'lead', 'sessions', 'pwd', 'qr']}

    def reset_demo(self, ident):
        """«Сброс демо-данных» (только DEMO, только администратор): производственные документы, журнал, заявки, права, коды и счётчики подбора — к исходным.
        Настройки аккаунтов и сами сессии не трогаются."""
        self.docs.reset_all(keep_settings=True)
        self.audit.reset(seed.seed_audit)
        self.pwd.reset()
        with self.db.tx() as c:
            c.execute('DELETE FROM rbac')
            c.execute('DELETE FROM tokens')
        self.guard.reset()
        self.audit.add_server(ident.actor(), 'CONFIG', 'ev.cfg.reset', {}, 'demo', '', 'OK', dev=ident.dev)
        self.hub.publish('reset', {'by': ident.uid})

    def close(self):
        self.notify.close()
        self.backup.stop()
        self.hub.close()
        self.db.close()
