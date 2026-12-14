# -*- coding: utf-8 -*-
"""Забытый пароль: 1 заявка в 24 часа на аккаунт; администратор одобряет (временный пароль) или отклоняет. Хеш временного пароля — в pwd_tmp,
его открытая копия для администратора — в pwd_plain, зашифрованная ключом сервера, и стирается при первом входе с этим паролем."""
import hashlib
import hmac
import secrets
import time
import urllib.parse

from . import passwords
from . import users as U
from .errors import ApiError

ADMIN_EMAIL = 'security-rza@nornickel-arctic.ru'
SUBJECT = 'ARCTIC BUSBAR AI: запрос на смену пароля'
BODY = 'Здравствуйте, {who} забыл пароль, измените пароль.'
LIMIT_S = 86400
ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'          # без похожих символов


def _stream(key, nonce, n):
    out = b''
    c = 0
    while len(out) < n:
        out += hmac.new(key, ('enc|%s|%d' % (nonce, c)).encode(), hashlib.sha256).digest()
        c += 1
    return out[:n]


def _enc(key, text):
    nonce = secrets.token_hex(8)
    b = text.encode('utf-8')
    return nonce + '.' + bytes(x ^ y for x, y in zip(b, _stream(key, nonce, len(b)))).hex()


def _dec(key, s):
    try:
        nonce, h = s.split('.')
        b = bytes.fromhex(h)
        return bytes(x ^ y for x, y in zip(b, _stream(key, nonce, len(b)))).decode('utf-8')
    except Exception:
        return ''


def wire(r):
    return {'id': r['id'], 'ts': int(r['ts'] * 1000), 'userId': r['user_id'], 'login': r['login'], 'code': r['code'], 'fio': r['fio'], 'text': r['text'],
            'to': r['to_addr'], 'status': r['status'], 'by': r['by'], 'resolvedTs': int(r['resolved'] * 1000), 'used': bool(r['used']), 'usedTs': int(r['used_ts'] * 1000)}


class PwdReset:
    def __init__(self, db, hub, audit, key):
        self.db, self.hub, self.audit, self.key = db, hub, audit, key

    def request(self, query):
        u = U.find(self.db, query)
        if not u:
            raise ApiError(404, 'NO_USER')
        now = time.time()
        last = self.db.one('SELECT ts FROM pwd_last WHERE user_id=?', (u['id'],))
        if last and now - last['ts'] < LIMIT_S:
            left = LIMIT_S - (now - last['ts'])
            raise ApiError(429, 'LIMIT', userId=u['id'], fio=u['fio'], remainingMs=int(left * 1000), nextAt=int((now + left) * 1000))
        who = '%s (ID %s)' % (u['fio'], u['code'])
        body = BODY.replace('{who}', who)
        rid = 'PW-' + secrets.token_hex(3).upper()
        with self.db.tx() as c:
            c.execute('INSERT INTO pwd_req(id,ts,user_id,login,code,fio,text,to_addr,status) VALUES(?,?,?,?,?,?,?,?,?)', (rid, now, u['id'], u['login'], u['code'], u['fio'], body, ADMIN_EMAIL, 'PENDING'))
            c.execute('INSERT INTO pwd_last(user_id,ts) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET ts=excluded.ts', (u['id'], now))
        req = wire(self.db.one('SELECT * FROM pwd_req WHERE id=?', (rid,)))
        self.audit.add_server({'id': u['id'], 'fio': u['fio'], 'role': u['role']}, 'PWD_RESET', 'ev.pwd.req', {'id': rid}, rid, '', 'PENDING')
        self.hub.publish('pwd', {'op': 'new', 'request': req}, aud={'role': ['admin']})
        mailto = 'mailto:%s?subject=%s&body=%s' % (ADMIN_EMAIL, urllib.parse.quote(SUBJECT, safe=''), urllib.parse.quote(body, safe=''))
        return {'ok': True, 'request': req, 'to': ADMIN_EMAIL, 'subject': SUBJECT, 'body': body, 'mailto': mailto, 'nextAt': int((now + LIMIT_S) * 1000)}

    def status(self, query):
        u = U.find(self.db, query)
        if not u:
            raise ApiError(404, 'NO_USER')
        r = self.db.one('SELECT * FROM pwd_req WHERE user_id=? ORDER BY ts DESC LIMIT 1', (u['id'],))
        if not r:
            return {'ok': True, 'userId': u['id'], 'status': 'NONE', 'used': False}
        return {'ok': True, 'userId': u['id'], 'status': r['status'], 'used': bool(r['used']), 'id': r['id'], 'ts': int(r['ts'] * 1000), 'resolvedTs': int(r['resolved'] * 1000)}

    def list(self):
        return [wire(r) for r in self.db.q('SELECT * FROM pwd_req ORDER BY ts DESC LIMIT 200')]

    def resolve(self, ident, rid, approve):
        tmp = None
        with self.db.tx() as c:
            r = c.execute("SELECT * FROM pwd_req WHERE id=? AND status='PENDING'", (rid,)).fetchone()
            if not r:
                raise ApiError(404, 'NOT_FOUND')
            c.execute('UPDATE pwd_req SET status=?, by=?, resolved=? WHERE id=?', ('APPROVED' if approve else 'REJECTED', ident.user['fio'], time.time(), rid))
            if approve:
                tmp = 'Tmp-' + ''.join(ALPHABET[b % len(ALPHABET)] for b in secrets.token_bytes(6))
                c.execute('INSERT INTO pwd_tmp(user_id,hash) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash', (r['user_id'], passwords.hash_password(tmp)))
                for o in c.execute("SELECT id FROM pwd_req WHERE user_id=? AND id<>?", (r['user_id'], rid)).fetchall():
                    c.execute('DELETE FROM pwd_plain WHERE req_id=?', (o['id'],))                # прежние временные пароли больше не действуют
                c.execute('INSERT INTO pwd_plain(req_id,ct) VALUES(?,?) ON CONFLICT(req_id) DO UPDATE SET ct=excluded.ct', (rid, _enc(self.key, tmp)))
            row = c.execute('SELECT * FROM pwd_req WHERE id=?', (rid,)).fetchone()
        req = wire(row)
        self.audit.add_server(ident.actor(), 'PWD_RESET', 'ev.pwd.ok' if approve else 'ev.pwd.no', {'id': rid}, rid, 'PENDING', 'APPROVED' if approve else 'REJECTED', dev=ident.dev)
        self.hub.publish('pwd', {'op': 'resolved', 'request': req}, aud={'role': ['admin']}, src=ident.cid, dev=ident.dev)
        return {'ok': True, 'request': req, 'tempPassword': tmp}

    def temp_for(self, rid):
        r = self.db.one('SELECT * FROM pwd_req WHERE id=?', (rid,))
        if not r or r['status'] != 'APPROVED' or r['used']:
            return ''
        p = self.db.one('SELECT ct FROM pwd_plain WHERE req_id=?', (rid,))
        return _dec(self.key, p['ct']) if p else ''

    def hash_for(self, uid):
        r = self.db.one('SELECT hash FROM pwd_tmp WHERE user_id=?', (uid,))
        return r['hash'] if r else ''

    def mark_used(self, uid):
        """Вход состоялся по временному паролю: заявка → used, открытая копия стирается (хеш остаётся до следующего сброса)."""
        with self.db.tx() as c:
            r = c.execute("SELECT * FROM pwd_req WHERE user_id=? AND status='APPROVED' AND used=0 ORDER BY ts DESC LIMIT 1", (uid,)).fetchone()
            if not r:
                return None
            c.execute('UPDATE pwd_req SET used=1, used_ts=? WHERE id=?', (time.time(), r['id']))
            c.execute('DELETE FROM pwd_plain WHERE req_id=?', (r['id'],))
            row = c.execute('SELECT * FROM pwd_req WHERE id=?', (r['id'],)).fetchone()
        req = wire(row)
        self.hub.publish('pwd', {'op': 'used', 'request': req}, aud={'role': ['admin']})
        return req

    def reset(self):
        with self.db.tx() as c:
            for t in ('pwd_req', 'pwd_last', 'pwd_tmp', 'pwd_plain'):
                c.execute('DELETE FROM ' + t)
