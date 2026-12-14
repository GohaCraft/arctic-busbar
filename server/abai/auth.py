# -*- coding: utf-8 -*-
"""Вход: пароль, QR / ссылка, 6-значный PIN, вход жюри (DEMO). Один и тот же порядок везде: защита от подбора → проверка → сессия → запись AUTH в журнал."""
import re
import time

from . import passwords
from . import users as U
from .errors import ApiError
from .sessions import clean_cid, clean_dev, clean_name, guess_name

# через какой канал вошли → как это называется в журнале (совпадает с прежними именами клиента)
VIA_LOG = {'password': 'password', 'qr': 'session-link', 'code': 'session-code', 'qr-jury': 'jury-link', 'code-jury': 'jury-code', 'test-jury': 'jury-test'}
TOKEN_RE = re.compile(r'(qr1\.[A-Za-z0-9_-]{16,40}|jq1\.\d{10,14}\.[A-Za-z0-9_-]{4,16}\.[0-9a-f]{32})')


class Auth:
    def __init__(self, app):
        self.a = app

    # ------------------------------------------------------------------
    def _start(self, urow, via, body, ip, ua, tmp_used=None):
        a = self.a
        dev = body.get('device') if isinstance(body.get('device'), dict) else {}
        tok, sid, exp = a.sessions.create(urow, via, dev.get('id'), dev.get('name'), ua, ip)
        user = U.public(a.db, urow)
        row = a.sessions.get(sid)
        a.audit.add_server({'id': user['id'], 'fio': user['fio'], 'role': user['role']}, 'AUTH', 'ev.login', {}, '', '', VIA_LOG.get(via, via), dev=row['dev'])
        res = {'ok': True, 'user': user, 'token': tok, 'sid': sid, 'via': via, 'iat': int(row['created'] * 1000), 'exp': int(exp * 1000), 'device': row['dev'], 'deviceName': row['dev_name']}
        self.sessions_changed(user['id'])
        if tmp_used:
            res['tmpUsed'] = tmp_used['id']
        return res

    def sessions_changed(self, uid, src=''):
        """Список устройств изменился (вход / выход): сам сотрудник и администраторы видят это в «Устройствах» сразу, без обновления страницы."""
        hub = self.a.hub
        hub.publish('sessions', {'uid': uid}, aud={'uid': uid}, src=src)
        hub.publish('sessions', {'uid': uid}, aud={'role': ['admin']}, src=src)

    def _dev(self, body):
        d = body.get('device') if isinstance(body.get('device'), dict) else {}
        return clean_dev(d.get('id')) or 'anon'

    def _locked(self, body, ip, acct):
        left = self.a.guard.left(self._dev(body), ip, acct)
        if left > 0:
            raise ApiError(429, 'LOCKED', retryMs=left)

    # ------------------------------------------------------------------
    def login(self, body, ip, ua):
        a = self.a
        q, pw = str(body.get('login', '')).strip(), str(body.get('password', ''))
        if not q or not pw or len(q) > 80 or len(pw) > 200:
            raise ApiError(400, 'EMPTY')
        acct = U.norm(q)[:40] or 'x'
        self._locked(body, ip, acct)
        u = U.find(a.db, q)
        tmp = a.pwd.hash_for(u['id']) if u else ''
        h = tmp or (u['hash'] if u else passwords.DUMMY_HASH)
        ok = passwords.verify_password(pw, h)
        if not u or not ok:
            a.guard.fail(self._dev(body), ip, acct)
            raise ApiError(401, 'BAD_CREDENTIALS')                                  # одна причина и для «нет такого», и для «неверный пароль»
        a.guard.ok(self._dev(body), ip, acct)
        used = a.pwd.mark_used(u['id']) if tmp else None
        return self._start(u, 'password', body, ip, ua, used)

    def _fail_token(self, body, ip, reason, status=401):
        self.a.guard.fail(self._dev(body), ip, 'token')
        raise ApiError(status, reason)

    def qr_redeem(self, body, ip, ua):
        a = self.a
        text = str(body.get('token', ''))[:2200]
        if re.search(r'[?&](qr_auth|code)=', text) and not TOKEN_RE.search(text):
            raise ApiError(400, 'LEGACY')
        m = TOKEN_RE.search(text)
        if not m:
            raise ApiError(400, 'FORMAT')
        self._locked(body, ip, 'token')
        tok = m.group(1)
        if tok.startswith('jq1.'):
            if not a.cfg.demo:
                raise ApiError(403, 'DISABLED')
            st = a.otp.jury_token_ok(tok)
            if st != 'OK':
                self._fail_token(body, ip, 'EXPIRED' if st == 'EXPIRED' else 'BAD')
            urow = a.db.one("SELECT * FROM users WHERE role='jury' AND active=1 ORDER BY id LIMIT 1")
            a.guard.ok(self._dev(body), ip, 'token')
            r = self._start(urow, 'qr-jury', body, ip, ua)
            r['kind'] = 'jury'
            return r
        uid, reason = a.otp.qr_redeem(tok)
        if not uid:
            self._fail_token(body, ip, reason)
        urow = U.by_id(a.db, uid)
        if not urow:
            self._fail_token(body, ip, 'NO_USER')
        a.guard.ok(self._dev(body), ip, 'token')
        r = self._start(urow, 'qr', body, ip, ua)
        r['kind'] = 'personal'
        return r

    def pin_redeem(self, body, ip, ua):
        a = self.a
        code = ''.join(ch for ch in str(body.get('code', '')) if ch.isdigit())
        uid = str(body.get('uid') or '')
        if len(code) != 6:
            self._locked(body, ip, 'pin')
            a.guard.fail(self._dev(body), ip, 'pin')
            raise ApiError(401, 'BAD')
        self._locked(body, ip, 'pin')
        if not uid and a.otp.jury_verify(code):
            urow = a.db.one("SELECT * FROM users WHERE role='jury' AND active=1 ORDER BY id LIMIT 1")
            a.guard.ok(self._dev(body), ip, 'pin')
            r = self._start(urow, 'code-jury', body, ip, ua)
            r['kind'] = 'jury'
            return r
        cands = [U.by_id(a.db, uid)] if uid else list(a.db.q('SELECT * FROM users WHERE active=1 ORDER BY id'))
        for urow in cands:
            if urow and a.otp.pin_verify(urow['id'], code):
                a.guard.ok(self._dev(body), ip, 'pin')
                r = self._start(urow, 'code', body, ip, ua)
                r['kind'] = 'personal'
                return r
        a.guard.fail(self._dev(body), ip, 'pin')
        raise ApiError(401, 'BAD')

    def jury_login(self, body, ip, ua):
        a = self.a
        if not a.cfg.demo:
            raise ApiError(403, 'DISABLED')
        urow = a.db.one("SELECT * FROM users WHERE role='jury' AND active=1 ORDER BY id LIMIT 1")
        r = self._start(urow, 'test-jury', body, ip, ua)
        r['kind'] = 'jury'
        return r

    def jury_current(self):
        a = self.a
        if not a.cfg.demo:
            raise ApiError(404, 'DISABLED')
        w = a.otp.win()
        return {'ok': True, 'win': w, 'code': a.otp.jury_code(), 'token': a.otp.jury_token(), 'leftMs': int(((w + 1) * 30 - time.time()) * 1000), 'stepMs': 30000,
                'devices': a.db.one("SELECT COUNT(DISTINCT dev) AS c FROM sessions WHERE via LIKE '%jury%'")['c']}

    def logout(self, ident):
        a = self.a
        if a.sessions.revoke(ident.sid, ident.uid, 'logout'):
            a.audit.add_server(ident.actor(), 'AUTH', 'ev.logout', {}, '', '', '', dev=ident.dev)
        a.hub.drop_sid(ident.sid)
        a.hub.publish('session', {'op': 'revoked', 'sid': ident.sid, 'reason': 'logout'}, aud={'sid': ident.sid}, src=ident.cid)
        self.sessions_changed(ident.uid, ident.cid)
        return {'ok': True}
