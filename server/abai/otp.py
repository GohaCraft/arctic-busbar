# -*- coding: utf-8 -*-
"""Одноразовые коды и ссылки входа: TOTP (HMAC-SHA256, окно 30 с), код и QR жюри (только DEMO), личный QR «Подключить телефон» (одноразовый)."""
import hashlib
import hmac
import secrets
import time

STEP_S = 30
UNIVERSAL_PIN = '261126'                     # только DEMO: показ жюри


def _hotp(secret, counter, digits=6):
    mac = hmac.new(secret, int(counter).to_bytes(8, 'big'), hashlib.sha256).digest()
    o = mac[-1] & 15
    return str((int.from_bytes(mac[o:o + 4], 'big') & 0x7fffffff) % (10 ** digits)).zfill(digits)


class Otp:
    def __init__(self, db, demo, qr_ttl_s):
        sec = db.meta('secret')
        if not sec:
            sec = secrets.token_hex(32)
            db.set_meta('secret', sec)
        self.key, self.db, self.demo, self.ttl = bytes.fromhex(sec), db, demo, qr_ttl_s

    def _scoped(self, scope):
        return hmac.new(self.key, ('otp|' + scope).encode('utf-8'), hashlib.sha256).digest()

    @staticmethod
    def win(now=None):
        return int((now if now is not None else time.time()) // STEP_S)

    def code_at(self, scope, w):
        return _hotp(self._scoped(scope), w)

    def _near(self, scope, code, offsets):
        w = self.win()
        return any(hmac.compare_digest(code, self.code_at(scope, w + o)) for o in offsets)

    # ---- код жюри (DEMO) ----
    def jury_code(self):
        return self.code_at('jury', self.win()) if self.demo else ''

    def jury_verify(self, code):
        code = ''.join(ch for ch in str(code) if ch.isdigit())
        if not self.demo or len(code) != 6:
            return False
        return hmac.compare_digest(code, UNIVERSAL_PIN) or self._near('jury', code, (0, -1, 1))

    def jury_token(self):
        """Подписанный токен жюри: «jq1.<exp_мс>.<случайность>.<подпись>»; проверяется без базы и годен многим телефонам, пока не истёк."""
        if not self.demo:
            return ''
        exp = int((time.time() + self.ttl) * 1000)
        rnd = secrets.token_urlsafe(6)
        sig = hmac.new(self.key, ('jury|%d|%s' % (exp, rnd)).encode(), hashlib.sha256).hexdigest()[:32]
        return 'jq1.%d.%s.%s' % (exp, rnd, sig)

    def jury_token_ok(self, tok):
        try:
            tag, exp, rnd, sig = tok.split('.')
            if tag != 'jq1' or not self.demo:
                return 'BAD'
            want = hmac.new(self.key, ('jury|%s|%s' % (exp, rnd)).encode(), hashlib.sha256).hexdigest()[:32]
            if not hmac.compare_digest(want, sig):
                return 'BAD'
            return 'OK' if time.time() * 1000 < int(exp) else 'EXPIRED'
        except Exception:
            return 'BAD'

    # ---- личный PIN (код следующего окна, принимаются окна −2…+1: живёт не меньше QR_TTL и не дольше ~2 минут) ----
    def pin_for(self, uid):
        return self.code_at('pin|' + str(uid), self.win() + 1)

    def pin_verify(self, uid, code):
        code = ''.join(ch for ch in str(code) if ch.isdigit())
        return len(code) == 6 and self._near('pin|' + str(uid), code, (-2, -1, 0, 1))

    # ---- личный QR: одноразовый токен в базе ----
    def qr_issue(self, uid):
        jti = secrets.token_urlsafe(16)
        exp = time.time() + self.ttl
        self.db.x('INSERT INTO tokens(jti,kind,uid,exp,used) VALUES(?,?,?,?,NULL)', (jti, 'qr', str(uid), exp))
        return 'qr1.' + jti, exp

    def qr_redeem(self, tok):
        """→ (uid | None, reason). Погашение атомарно: два телефона не войдут по одному QR."""
        if not tok.startswith('qr1.'):
            return None, 'FORMAT'
        jti = tok[4:]
        row = self.db.one('SELECT * FROM tokens WHERE jti=? AND kind=?', (jti, 'qr'))
        if not row:
            return None, 'BAD'
        if time.time() >= row['exp']:
            return None, 'EXPIRED'
        cur = self.db.x('UPDATE tokens SET used=? WHERE jti=? AND used IS NULL', (time.time(), jti))
        if cur.rowcount != 1:
            return None, 'USED'
        return row['uid'], ''

    def qr_revoke(self, tok, uid):
        if not tok.startswith('qr1.'):
            return False
        cur = self.db.x('UPDATE tokens SET used=? WHERE jti=? AND uid=? AND used IS NULL', (time.time(), tok[4:], str(uid)))
        return cur.rowcount > 0

    def qr_used(self, tok, uid):
        if not tok.startswith('qr1.'):
            return False
        row = self.db.one('SELECT used FROM tokens WHERE jti=? AND uid=?', (tok[4:], str(uid)))
        return bool(row and row['used'])

    def purge(self):
        self.db.x('DELETE FROM tokens WHERE exp<?', (time.time() - 3600,))
