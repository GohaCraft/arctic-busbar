# -*- coding: utf-8 -*-
"""Учётные записи и матрица прав (RBAC). Форма «публичного» пользователя совпадает с клиентской: {id, login, code, fio, role, roleLabel, perms}."""
import json
import re
import time

from . import passwords
from .db import jdump

PERMS = ('CAN_SWITCH_RELAY', 'CAN_EDIT_PINN', 'CAN_ROLLBACK_LOGS', 'CAN_MANAGE_PLUGINS')
ROLES = ('admin', 'operator', 'jury')


def _mk(a, b, c, d):
    return {'CAN_SWITCH_RELAY': a, 'CAN_EDIT_PINN': b, 'CAN_ROLLBACK_LOGS': c, 'CAN_MANAGE_PLUGINS': d}


# те же табельные номера, логины и хеши, что в клиентском моке (пароли для показа — только в demo-data.js при DEMO_MODE)
SEED_USERS = (
    ('1073819', 'eng.rza', '1073819', 'Левицкий А.Р.', 'admin', 'Главный Инженер РЗА (Admin)', _mk(True, True, True, True),
     '$pbkdf2-sha256$29000$gITUVIS3NzQLgop7yeRL8A$/h6h3u/JqQWmO9yTYlzVvUHoh.JUGEGhE3XIuCI2Tt4'),
    ('1073820', 'disp.smena', '1073820', 'Соколов И.В.', 'operator', 'Диспетчер смены (Operator)', _mk(False, False, False, False),
     '$pbkdf2-sha256$29000$OWnsdDejBFiYSgRg0ugHbw$P4wizDsDp6bIgJ6a/SJsZVE/z02tLGJ3Wu2xQjvLtB0'),
    ('1073821', 'jury.qr', '1073821', 'Эксперт Жюри', 'jury', 'Эксперт Жюри (Observer)', _mk(False, False, False, False),
     '$pbkdf2-sha256$29000$iE1TzOhPYWYWyhnCNwEsKA$lpBdN5m5cuH6mLsJMCWV2xVK5RBW0LHmcxTg.N1FwiQ'),
)
SYS_USER = {'id': 'SYS', 'fio': 'PINN-Core', 'role': 'system'}


def ensure_users(db):
    if db.one('SELECT 1 FROM users LIMIT 1'):
        return False
    with db.tx() as c:
        for u in SEED_USERS:
            c.execute('INSERT INTO users(id,login,code,fio,role,role_label,hash,base_perms,active) VALUES(?,?,?,?,?,?,?,?,1)',
                      (u[0], u[1], u[2], u[3], u[4], u[5], u[7], jdump(u[6])))
    return True


def perms_of(db, row):
    base = json.loads(row['base_perms'])
    over = {r['perm']: bool(r['value']) for r in db.q('SELECT perm,value FROM rbac WHERE user_id=?', (row['id'],))}
    return {p: (over[p] if p in over else base.get(p) is True) for p in PERMS}


def public(db, row, perms=None):
    return {'id': row['id'], 'login': row['login'], 'code': row['code'], 'fio': row['fio'], 'role': row['role'],
            'roleLabel': row['role_label'], 'perms': perms if perms is not None else perms_of(db, row)}


def by_id(db, uid):
    return db.one('SELECT * FROM users WHERE id=? AND active=1', (str(uid),))


def by_login(db, login):
    return db.one('SELECT * FROM users WHERE login=? AND active=1', (str(login),))


_NORM = re.compile(r'[^a-z0-9а-я]')


def norm(s):
    return _NORM.sub('', str(s or '').lower().replace('ё', 'е'))


def find(db, q):
    """Логин / табельный код / ФИО (регистр, точки, пробелы, ё/е не важны) — как на клиенте."""
    n = norm(q)
    if not n:
        return None
    for r in db.q('SELECT * FROM users WHERE active=1'):
        if norm(r['login']) == n or norm(r['code']) == n or norm(r['fio']) == n:
            return r
        if len(n) >= 5 and re.search('[а-я]', n) and norm(r['fio']).startswith(n):
            return r
    return None


def list_public(db):
    return [public(db, r) for r in db.q('SELECT * FROM users WHERE active=1 ORDER BY id')]


def set_perm(db, uid, perm, value, by):
    """→ (ok, old, reason). Жюри права не получает; поддерживаются только известные права."""
    row = by_id(db, uid)
    if not row or perm not in PERMS or row['role'] == 'jury':
        return False, None, 'BAD_ARGS'
    old = perms_of(db, row)[perm]
    with db.tx() as c:
        c.execute('INSERT INTO rbac(user_id,perm,value,ts,by) VALUES(?,?,?,?,?) ON CONFLICT(user_id,perm) DO UPDATE SET value=excluded.value, ts=excluded.ts, by=excluded.by',
                  (row['id'], perm, 1 if value else 0, time.time(), by))
    return True, old, ''


def set_password(db, login, password):
    row = by_login(db, login)
    if not row:
        return False
    db.x('UPDATE users SET hash=? WHERE id=?', (passwords.hash_password(password), row['id']))
    return True
