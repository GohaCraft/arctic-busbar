# -*- coding: utf-8 -*-
"""Сессии и устройства. Токен — случайная непрозрачная строка; в базе лежит только её SHA-256. Права читаются из базы при КАЖДОМ запросе:
изменение RBAC действует немедленно, а «кик» устройства обрывает его сессию на следующем же запросе."""
import hashlib
import re
import secrets
import time

from . import users as U

TOKEN_PREFIX = 'abt1.'


def _hash(tok):
    return hashlib.sha256(tok.encode('utf-8')).hexdigest()


class Identity:
    """Кто делает запрос: проверенная сессия + идентификатор вкладки (cid) из заголовка."""
    __slots__ = ('sid', 'uid', 'user', 'role', 'perms', 'dev', 'dev_name', 'cid', 'via', 'exp', 'ip')

    def __init__(self, row, user, cid, ip):
        self.sid, self.uid, self.role, self.via, self.exp = row['sid'], row['user_id'], user['role'], row['via'], row['exp']
        self.user, self.perms = user, user['perms']
        self.dev, self.dev_name, self.cid, self.ip = row['dev'], row['dev_name'], cid or row['sid'], ip

    def has(self, perm):
        if perm == 'admin':
            return self.role == 'admin'
        if perm == 'staff':
            return self.role in ('admin', 'operator')
        return self.perms.get(perm) is True

    def actor(self):
        return {'id': self.uid, 'fio': self.user['fio'], 'role': self.role, 'login': self.user['login']}


_CID = re.compile(r'^[A-Za-z0-9_-]{4,40}$')
_DEV = re.compile(r'^[A-Za-z0-9_-]{6,40}$')


def clean_cid(s):
    s = str(s or '')
    return s if _CID.match(s) else ''


def clean_dev(s):
    s = str(s or '')
    return s if _DEV.match(s) else ''


def clean_name(s, default=''):
    s = re.sub(r'<[^>]*>', '', str(s or ''))                                  # теги не нужны ни в каком виде
    s = re.sub(r'[\x00-\x1f\x7f<>]', ' ', s).strip()
    s = re.sub(r'\s+', ' ', s)[:40]
    return s or default


def guess_name(ua):
    """«Chrome · Windows» из строки User-Agent (запасное имя устройства; клиент может прислать своё и пользователь — переименовать)."""
    ua = str(ua or '')
    br = next((n for p, n in (('Edg/', 'Edge'), ('OPR/', 'Opera'), ('YaBrowser', 'Яндекс'), ('Firefox/', 'Firefox'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari')) if p in ua), 'Браузер')
    os_ = next((n for p, n in (('Android', 'Android'), ('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Windows', 'Windows'), ('Mac OS X', 'macOS'), ('Linux', 'Linux')) if p in ua), '')
    return br + (' · ' + os_ if os_ else '')


class Sessions:
    def __init__(self, db, ttl_s):
        self.db, self.ttl = db, ttl_s

    def create(self, user_row, via, dev, dev_name, ua, ip):
        """→ (token, sid, exp)"""
        now = time.time()
        tok = TOKEN_PREFIX + secrets.token_urlsafe(32)
        sid = secrets.token_urlsafe(9)
        exp = now + self.ttl
        dev = clean_dev(dev) or 'x' + secrets.token_hex(6)
        self.db.x('INSERT INTO sessions(sid,tok,user_id,via,dev,dev_name,ua,ip,created,seen,exp) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                  (sid, _hash(tok), user_row['id'], via, dev, clean_name(dev_name, guess_name(ua)), str(ua or '')[:200], str(ip or '')[:64], now, now, exp))
        return tok, sid, exp

    def lookup(self, token, cid='', ip='', touch=True):
        """→ Identity | None (нет такой сессии, срок истёк, отозвана, пользователь отключён). reason — через self.last_reason()."""
        self._reason = ''
        if not token or not token.startswith(TOKEN_PREFIX) or len(token) > 120:
            self._reason = 'UNAUTHENTICATED'
            return None
        row = self.db.one('SELECT * FROM sessions WHERE tok=?', (_hash(token),))
        if not row:
            self._reason = 'UNAUTHENTICATED'
            return None
        if row['revoked']:
            self._reason = 'REVOKED'
            return None
        now = time.time()
        if now >= row['exp']:
            self._reason = 'EXPIRED'
            return None
        urow = U.by_id(self.db, row['user_id'])
        if not urow:
            self._reason = 'UNAUTHENTICATED'
            return None
        if touch and now - row['seen'] > 5:
            self.db.x('UPDATE sessions SET seen=? WHERE sid=?', (now, row['sid']))
        return Identity(row, U.public(self.db, urow), clean_cid(cid), ip)

    def last_reason(self):
        return getattr(self, '_reason', 'UNAUTHENTICATED')

    def list(self, uid=None, all_=False):
        sql = 'SELECT s.*, u.fio, u.login FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked IS NULL AND s.exp>?'
        args = [time.time()]
        if not all_:
            sql += ' AND s.user_id=?'
            args.append(uid)
        return self.db.q(sql + ' ORDER BY s.seen DESC', tuple(args))

    def get(self, sid):
        return self.db.one('SELECT * FROM sessions WHERE sid=?', (sid,))

    def revoke(self, sid, by, reason):
        cur = self.db.x('UPDATE sessions SET revoked=?, revoked_by=?, reason=? WHERE sid=? AND revoked IS NULL', (time.time(), by, reason, sid))
        return cur.rowcount > 0

    def revoke_others(self, uid, keep_sid, by, reason):
        rows = self.db.q('SELECT sid FROM sessions WHERE user_id=? AND revoked IS NULL AND exp>? AND sid<>?', (uid, time.time(), keep_sid))
        for r in rows:
            self.revoke(r['sid'], by, reason)
        return [r['sid'] for r in rows]

    def rename(self, sid, name, whole_device=False):
        """Имя устройства в списке «Устройства и сессии». whole_device — переименовать все действующие сессии этого же устройства (один браузер = одно имя)."""
        name = clean_name(name, 'Устройство')
        row = self.db.one('SELECT user_id, dev FROM sessions WHERE sid=?', (sid,)) if whole_device else None
        if row:
            self.db.x('UPDATE sessions SET dev_name=? WHERE user_id=? AND dev=? AND revoked IS NULL AND exp>?', (name, row['user_id'], row['dev'], time.time()))
        else:
            self.db.x('UPDATE sessions SET dev_name=? WHERE sid=?', (name, sid))

    def purge(self):
        """Сессии, закончившиеся больше суток назад, из таблицы убираются."""
        self.db.x('DELETE FROM sessions WHERE (exp<? ) OR (revoked IS NOT NULL AND revoked<?)', (time.time() - 86400, time.time() - 86400))


def wire(row, current_sid=''):
    """Сессия для клиента (токена в ответе нет)."""
    now = time.time()
    return {'sid': row['sid'], 'dev': row['dev'], 'name': row['dev_name'], 'via': row['via'], 'ip': row['ip'], 'ua': row['ua'],
            'created': int(row['created'] * 1000), 'seen': int(row['seen'] * 1000), 'exp': int(row['exp'] * 1000),
            'current': row['sid'] == current_sid, 'online': now - row['seen'] < 45,
            'uid': row['user_id'], 'fio': row['fio'] if 'fio' in row.keys() else '', 'login': row['login'] if 'login' in row.keys() else ''}
