# -*- coding: utf-8 -*-
"""Единый журнал аудита. Запись имеет серверный номер TX-<n> и серверное время; автор ставится ИЗ СЕССИИ — клиент выбрать его не может.
Записи AUTH (вход, выход, «кик», истечение) и PWD_RESET ведёт сам сервер. Остальные категории принимаются от клиента только при наличии
соответствующего права, поэтому оператор без прав не может «нарисовать» в журнале изменение уставки или плагина.
Откат (ROLLBACK) помечает запись один раз и атомарно: два устройства не откатят одну запись дважды."""
import json
import re
import time

from .db import jdump
from .errors import ApiError
from .users import SYS_USER

CATS = ('AUTH', 'PWD_RESET', 'RBAC', 'SECURITY', 'SENSOR', 'THRESHOLD', 'PINN_TRAIN', 'CRASH_TEST', 'PINN', 'RELAY', 'PLUGIN', 'CONFIG', 'ROLLBACK')
# категория → право (None = любому вошедшему; 'SERVER' = только сам сервер; 'lead' = ведущий подстанции; 'staff' = администратор или оператор)
# ЭТАП 6, краш-тесты на взлом: раньше CONFIG / RELAY / PINN / CRASH_TEST / SECURITY принимались от кого угодно, и наблюдатель жюри мог «нарисовать» в журнале переключение АВР,
# аварию или смену расписания полярной ночи (под своим именем, но с чужим смыслом). Теперь событие стенда записывает ведущий подстанции или сотрудник.
CAT_PERM = {'AUTH': 'SERVER', 'PWD_RESET': 'SERVER', 'RBAC': 'admin', 'SENSOR': ('CAN_EDIT_PINN', 'lead'), 'THRESHOLD': 'CAN_EDIT_PINN',
            'PINN_TRAIN': 'CAN_EDIT_PINN', 'PLUGIN': 'CAN_MANAGE_PLUGINS', 'ROLLBACK': 'CAN_ROLLBACK_LOGS',
            'RELAY': ('staff', 'lead'), 'PINN': ('staff', 'lead'), 'CRASH_TEST': 'staff'}
KEY_PERM = {'ev.cfg.polar': 'admin', 'ev.cfg.reset': 'admin'}                                 # отдельные события категории CONFIG, которые вправе записать только администратор
SERVER_KEYS = ('ev.cfg.autobackup',)                                                          # записи только самого сервера
CLIENT_SECURITY = ('ev.sec.tamper',)                                                          # единственное событие безопасности, о котором вправе сообщить само устройство (подмена его локальных данных)
# «Системным» автором клиент может назвать: подмену своих данных (любой) и события ведущего подстанции — аварии, АВР, датчики, ошибки плагинов. Уставки, настройки, откаты, обучение — только от человека.
SYS_ALLOWED = {'PINN': None, 'RELAY': None, 'SENSOR': None, 'PLUGIN': ('ev.plugin.alarm', 'ev.plugin.error', 'ev.storm')}      # ev.storm — сводная запись «повторы свёрнуты» (клиентский ограничитель шторма событий)
UNDO_KIND = {'THRESHOLD': ('setpoint',), 'PLUGIN': ('plugin', 'pluginParams'), 'PINN_TRAIN': ('pinncal',), 'RBAC': ('rbac',)}   # откат возможен только для записей, которые клиент действительно умеет откатывать
KEY = re.compile(r'^ev\.[A-Za-z0-9_.-]{1,60}$')


def _s(v, n):
    return re.sub(r'[\x00-\x1f\x7f]', ' ', str(v if v is not None else ''))[:n]


def wire(r):
    return {'id': 'TX-%d' % r['n'], 'ts': int(r['ts'] * 1000), 'userId': r['uid'], 'user': r['usr'], 'role': r['role'], 'cat': r['cat'], 'k': r['k'],
            'p': json.loads(r['p']), 'node': r['node'], 'old': r['old'], 'nw': r['nw'], 'undo': json.loads(r['undo']) if r['undo'] else None, 'rb': bool(r['rb'])}


def _params(p):
    if p is None:
        return {}
    if not isinstance(p, dict) or len(p) > 12:
        raise ApiError(422, 'PARAMS')
    out = {}
    for k, v in p.items():
        if not isinstance(k, str) or len(k) > 24:
            raise ApiError(422, 'PARAMS')
        if isinstance(v, float) and v != v or isinstance(v, float) and v in (float('inf'), float('-inf')):
            v = 0
        out[k] = v if isinstance(v, (int, float, bool)) else _s(v, 200)
    return out


def _undo(u):
    if u is None:
        return None
    if not isinstance(u, dict) or not isinstance(u.get('kind'), str) or len(u['kind']) > 24 or not isinstance(u.get('data', {}), dict) or len(jdump(u.get('data', {}))) > 2048:
        raise ApiError(422, 'UNDO')
    return {'kind': u['kind'], 'data': u.get('data', {})}


class Audit:
    def __init__(self, db, hub, serve=500, cmds=None):
        self.db, self.hub, self.serve, self.cmds = db, hub, serve, cmds
        self.on_add = None                                                                    # fn(запись, от_ведущего): уведомления (notify.py); сбой подписчика журнал не ломает

    def list(self, limit=None):
        n = max(1, min(int(limit or self.serve), 2000))
        return [wire(r) for r in self.db.q('SELECT * FROM audit ORDER BY n DESC LIMIT ?', (n,))]

    def total(self):
        return self.db.one('SELECT COUNT(*) AS c FROM audit')['c']

    def _insert(self, c, actor, e, sid='', dev='', lid=''):
        cur = c.execute('INSERT INTO audit(ts,uid,usr,role,cat,k,p,node,old,nw,undo,rb,sid,dev,lid) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                        (time.time(), actor['id'], actor['fio'], actor['role'], e['cat'], e['k'], jdump(e['p']), e['node'], e['old'], e['nw'],
                         jdump(e['undo']) if e['undo'] else None, 0, sid or None, dev or None, lid or None))
        return c.execute('SELECT * FROM audit WHERE n=?', (cur.lastrowid,)).fetchone()

    def _norm(self, body):
        cat, k = body.get('cat'), body.get('k')
        if cat not in CATS:
            raise ApiError(422, 'CAT')
        if not isinstance(k, str) or not KEY.match(k):
            raise ApiError(422, 'KEY')
        undo = _undo(body.get('undo'))
        if undo and undo['kind'] not in UNDO_KIND.get(cat, ()):
            raise ApiError(422, 'UNDO')                                                       # «откатить» подложную запись мог бы ничего не подозревающий администратор
        return {'cat': cat, 'k': k, 'p': _params(body.get('p')), 'node': _s(body.get('node'), 80), 'old': _s(body.get('old'), 200),
                'nw': _s(body.get('nw'), 200), 'undo': undo}

    def add(self, ident, body):
        """Запись от клиента. → wire-запись. Повтор того же (сессия, lid) возвращает прежнюю запись (ответ мог потеряться)."""
        e = self._norm(body)
        lid = _s(body.get('lid'), 40)
        leader = self.hub.is_leader('plant', ident)
        actor = ident.actor()
        if e['k'] in SERVER_KEYS or (e['cat'] == 'SECURITY' and e['k'] not in CLIENT_SECURITY):
            raise ApiError(403, 'SERVER_ONLY')
        if body.get('sys') is True and self._sys_ok(e, leader):
            actor = {'id': SYS_USER['id'], 'fio': SYS_USER['fio'], 'role': SYS_USER['role']}
        if leader and self.cmds and body.get('cmd') and e['cat'] in ('RELAY', 'PINN'):               # событие вызвано командой сотрудника: автор — тот, кто её отдал
            who = self.cmds.take(body.get('cmd'), ident.cid)
            if who:
                actor = {'id': who['id'], 'fio': who['fio'], 'role': who['role']}
        need = KEY_PERM.get(e['k'], CAT_PERM.get(e['cat']))
        if need == 'SERVER':
            raise ApiError(403, 'SERVER_ONLY')
        if need is not None and actor['id'] != SYS_USER['id']:
            ok = False
            for p in (need if isinstance(need, tuple) else (need,)):
                ok = ok or (leader if p == 'lead' else ident.has(p))
            if not ok:
                raise ApiError(403, 'FORBIDDEN', need=need if isinstance(need, str) else list(need))
        with self.db.tx() as c:
            if lid:
                old = c.execute('SELECT * FROM audit WHERE sid=? AND lid=?', (ident.sid, lid)).fetchone()
                if old:
                    return wire(old), False
            row = self._insert(c, actor, e, ident.sid, ident.dev, lid)
        w = wire(row)
        self.hub.publish('audit', {'op': 'add', 'entry': w}, src=ident.cid, dev=ident.dev)
        if self.on_add:
            try:
                self.on_add(w, leader)
            except Exception:
                pass
        return w, True

    @staticmethod
    def _sys_ok(e, leader):
        if e['cat'] == 'SECURITY':
            return True                                                                       # ключ уже проверен: только ev.sec.tamper
        if not leader or e['cat'] not in SYS_ALLOWED:
            return False
        keys = SYS_ALLOWED[e['cat']]
        return keys is None or e['k'] in keys

    def add_server(self, actor, cat, k, p=None, node='', old='', nw='', undo=None, dev=''):
        """Запись, которую делает сам сервер (вход, выход, отключение устройства, заявки). actor: {'id','fio','role'}.
        Событие получает КАЖДАЯ вкладка, в том числе та, что вызвала действие: у неё готовой копии нет (в отличие от записи клиента, которую автор уже применил
        сам и поэтому её не получает). Раньше автор отключения устройства или решения по заявке не видел своей записи в журнале до перезагрузки,
        а другие устройства видели сразу — отсюда «33 события на телефоне и 30 на ПК». Повтор безопасен: клиент складывает записи по номеру."""
        e = {'cat': cat, 'k': k, 'p': p or {}, 'node': _s(node, 80), 'old': _s(old, 200), 'nw': _s(nw, 200), 'undo': undo}
        with self.db.tx() as c:
            row = self._insert(c, actor, e)
        w = wire(row)
        self.hub.publish('audit', {'op': 'add', 'entry': w}, dev=dev)
        return w

    def mark_rolled(self, ident, tx):
        m = re.match(r'^TX-(\d{1,9})$', str(tx))
        if not m:
            raise ApiError(422, 'ID')
        if not ident.has('CAN_ROLLBACK_LOGS'):
            raise ApiError(403, 'FORBIDDEN', need='CAN_ROLLBACK_LOGS')
        n = int(m.group(1))
        with self.db.tx() as c:
            row = c.execute('SELECT * FROM audit WHERE n=?', (n,)).fetchone()
            if not row:
                raise ApiError(404, 'NOT_FOUND')
            if row['rb']:
                raise ApiError(409, 'DONE')
            if not row['undo']:
                raise ApiError(409, 'NO_UNDO')
            c.execute('UPDATE audit SET rb=1 WHERE n=?', (n,))
            row = c.execute('SELECT * FROM audit WHERE n=?', (n,)).fetchone()
        w = wire(row)
        self.hub.publish('audit', {'op': 'upd', 'entry': w}, src=ident.cid, dev=ident.dev)
        return w

    def reset(self, seed_fn):
        with self.db.tx() as c:
            c.execute('DELETE FROM audit')
            c.execute("DELETE FROM sqlite_sequence WHERE name='audit'")
        seed_fn(self.db)
