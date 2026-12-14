# -*- coding: utf-8 -*-
"""Маршруты REST /api/v1. Обработчик получает (app, rq) и возвращает словарь (200) или бросает ApiError. HTTP-детали (CORS, JSON, коды) — в httpd.py."""
import json
import re
import time

from . import users as U
from .errors import ApiError
from .sessions import wire as session_wire

ROUTES = []


def route(method, pattern, auth=True):
    rx = re.compile('^' + pattern + '$')

    def deco(fn):
        ROUTES.append((method, rx, fn, auth))
        return fn
    return deco


def need_i(ident, perm):
    if not ident.has(perm):
        raise ApiError(403, 'FORBIDDEN', need=perm)


def need(rq, perm):
    need_i(rq.ident, perm)


def body_dict(rq):
    if not isinstance(rq.body, dict):
        raise ApiError(400, 'BODY')
    return rq.body


# ============================== публичные ==============================
@route('GET', '/health', auth=False)
def health(app, rq):
    return app.info()


@route('POST', '/auth/login', auth=False)
def login(app, rq):
    return app.auth.login(body_dict(rq), rq.ip, rq.ua)


@route('POST', '/auth/qr/redeem', auth=False)
def qr_redeem(app, rq):
    return app.auth.qr_redeem(body_dict(rq), rq.ip, rq.ua)


@route('POST', '/auth/pin/redeem', auth=False)
def pin_redeem(app, rq):
    return app.auth.pin_redeem(body_dict(rq), rq.ip, rq.ua)


@route('POST', '/auth/jury/login', auth=False)
def jury_login(app, rq):
    return app.auth.jury_login(body_dict(rq), rq.ip, rq.ua)


@route('GET', '/auth/jury/current', auth=False)
def jury_current(app, rq):
    return app.auth.jury_current()


def _pwd_gate(app, rq):
    if not app.buckets.allow('pwd|' + rq.ip, 0.2, 10):
        raise ApiError(429, 'RATE')


@route('POST', '/auth/pwd/request', auth=False)
def pwd_request(app, rq):
    _pwd_gate(app, rq)
    return app.pwd.request(str(body_dict(rq).get('query', ''))[:80])


@route('GET', '/auth/pwd/status', auth=False)
def pwd_status(app, rq):
    _pwd_gate(app, rq)
    return app.pwd.status(str(rq.query.get('q', ''))[:80])


# ============================== сессия ==============================
@route('GET', '/me')
def me(app, rq):
    i = rq.ident
    row = app.sessions.get(i.sid)
    return {'ok': True, 'user': i.user, 'session': {'sid': i.sid, 'via': i.via, 'iat': int(row['created'] * 1000), 'exp': int(i.exp * 1000), 'dev': i.dev, 'name': i.dev_name},
            'time': int(time.time() * 1000)}


@route('POST', '/auth/logout')
def logout(app, rq):
    return app.auth.logout(rq.ident)


@route('POST', '/auth/qr/issue')
def qr_issue(app, rq):
    tok, exp = app.otp.qr_issue(rq.ident.uid)
    return {'ok': True, 'token': tok, 'exp': int(exp * 1000), 'ttl': app.cfg.qr_ttl_s, 'pin': app.otp.pin_for(rq.ident.uid)}


@route('POST', '/auth/qr/revoke')
def qr_revoke(app, rq):
    return {'ok': app.otp.qr_revoke(str(body_dict(rq).get('token', ''))[:80], rq.ident.uid)}


@route('GET', '/auth/qr/used')
def qr_used(app, rq):
    return {'ok': True, 'used': app.otp.qr_used(str(rq.query.get('token', ''))[:80], rq.ident.uid)}


@route('GET', '/sessions')
def sessions_list(app, rq):
    all_ = rq.query.get('all') == '1'
    if all_:
        need(rq, 'admin')
    rows = app.sessions.list(rq.ident.uid, all_)
    return {'ok': True, 'sessions': [session_wire(r, rq.ident.sid) for r in rows]}


def _target_sid(rq, sid):
    return rq.ident.sid if sid == 'current' else sid


@route('DELETE', r'/sessions/([A-Za-z0-9_-]{6,20}|current)')
def session_kick(app, rq):
    sid = _target_sid(rq, rq.params[0])
    row = app.sessions.get(sid)
    if not row or row['revoked'] or time.time() >= row['exp']:
        raise ApiError(404, 'NOT_FOUND')
    if row['user_id'] != rq.ident.uid:
        need(rq, 'admin')
    if app.sessions.revoke(sid, rq.ident.uid, 'kick'):
        kicked = U.by_id(app.db, row['user_id'])
        app.audit.add_server(rq.ident.actor(), 'AUTH', 'ev.session.kick', {'dev': row['dev_name'], 'who': kicked['fio'] if kicked else ''}, row['dev_name'], '', 'KICK',
                             dev=rq.ident.dev)
        app.hub.drop_sid(sid)
        app.hub.publish('session', {'op': 'revoked', 'sid': sid, 'reason': 'kick'}, aud={'sid': sid})
        app.auth.sessions_changed(row['user_id'], rq.ident.cid)
    return {'ok': True, 'sid': sid}


@route('POST', '/sessions/revoke-others')
def sessions_revoke_others(app, rq):
    i = rq.ident
    sids = app.sessions.revoke_others(i.uid, i.sid, i.uid, 'kick-others')
    for sid in sids:
        app.hub.drop_sid(sid)
        app.hub.publish('session', {'op': 'revoked', 'sid': sid, 'reason': 'kick'}, aud={'sid': sid})
    if sids:
        app.audit.add_server(i.actor(), 'AUTH', 'ev.session.kickall', {'n': str(len(sids)), 'who': i.user['fio']}, str(len(sids)), '', 'KICK', dev=i.dev)
        app.auth.sessions_changed(i.uid, i.cid)
    return {'ok': True, 'count': len(sids)}


@route('PATCH', r'/sessions/([A-Za-z0-9_-]{6,20}|current)')
def session_rename(app, rq):
    sid = _target_sid(rq, rq.params[0])
    row = app.sessions.get(sid)
    if not row or row['user_id'] != rq.ident.uid or row['revoked']:
        raise ApiError(404, 'NOT_FOUND')
    b = body_dict(rq)
    app.sessions.rename(sid, str(b.get('name', '')), b.get('device') is True)
    app.auth.sessions_changed(rq.ident.uid, rq.ident.cid)
    return {'ok': True}


# ============================== общее состояние ==============================
@route('GET', '/state')
def state(app, rq):
    seq = app.hub.head()                                                           # курсор — ДО чтения: событие, опубликованное в процессе, клиент получит повторно (документы применяются по rev)
    docs, acct = app.docs.state(rq.ident)
    return {'ok': True, 'seq': seq, 'time': int(time.time() * 1000), 'epoch': app.epoch, 'docs': docs, 'acct': acct,
            'audit': {'items': app.audit.list(), 'total': app.audit.total()}, 'leader': _lead_info(app, 'plant')}


def _lead_info(app, name):
    l = app.hub.leader(name)
    return {'cid': l['cid'], 'dev': l['dev']} if l else None


@route('GET', '/events')
def events(app, rq):
    q = rq.query
    try:
        since = int(q.get('since', '-1'))
        wait = float(q.get('wait', '0'))
    except ValueError:
        raise ApiError(400, 'QUERY')
    if since < 0:
        return {'ok': True, 'seq': app.hub.head(), 'events': [], 'reset': False, 'time': int(time.time() * 1000)}
    wait = max(0.0, min(wait, app.cfg.poll_max_s))
    r = app.hub.poll(rq.ident, since, wait)
    r['ok'] = True
    r['time'] = int(time.time() * 1000)
    return r


@route('PUT', r'/docs/([a-z]{3,12})')
def doc_put(app, rq):
    return app.docs.put(rq.ident, rq.params[0], body_dict(rq), acct=False)


@route('PUT', r'/acct/([a-z]{3,12})')
def acct_put(app, rq):
    return app.docs.put(rq.ident, rq.params[0], body_dict(rq), acct=True)


# ============================== журнал ==============================
@route('GET', '/audit')
def audit_list(app, rq):
    try:
        n = int(rq.query.get('limit', app.cfg.audit_serve))
    except ValueError:
        raise ApiError(400, 'QUERY')
    return {'ok': True, 'items': app.audit.list(n), 'total': app.audit.total()}


@route('POST', '/audit')
def audit_add(app, rq):
    i = rq.ident
    if not app.buckets.allow('aud|' + i.sid, app.cfg.rate['audit_per_min'] / 60.0, app.cfg.rate['audit_per_min'] / 4.0):
        raise ApiError(429, 'RATE')
    entry, fresh = app.audit.add(i, body_dict(rq))
    return {'ok': True, 'entry': entry, 'fresh': fresh}


@route('POST', r'/audit/(TX-\d{1,9})/rollback')
def audit_rollback(app, rq):
    return {'ok': True, 'entry': app.audit.mark_rolled(rq.ident, rq.params[0])}


# ============================== relay подстанции и ведущий ==============================
ACTS = ('transfer', 'return', 'dgu.start', 'dgu.stop')
SCENARIOS = ('heat', 'spoof', 'blackout', 'reset')
TOPICS = ('plant',)


def _lead_pr(app, ident, pr):
    """Приоритет ведущего: сотрудники смены всегда важнее зрителей (жюри); внутри группы — по подсказке клиента (живое оборудование +2, видимая вкладка +1)."""
    pr = max(0, min(3, int(pr))) if isinstance(pr, (int, float)) and not isinstance(pr, bool) else 0
    return pr + (10 if ident.role in ('admin', 'operator') else 0)


def _lead_ok(app, ident):
    return ident.role in ('admin', 'operator') or app.cfg.demo


@route('POST', r'/lead/([a-z]{3,12})')
def lead_claim(app, rq):
    name = rq.params[0]
    if name not in TOPICS:
        raise ApiError(404, 'NO_TOPIC')
    b = body_dict(rq)
    r = app.hub.claim(name, rq.ident, _lead_pr(app, rq.ident, b.get('pr')), _lead_ok(app, rq.ident))
    r['ok'] = True
    return r


@route('DELETE', r'/lead/([a-z]{3,12})')
def lead_release(app, rq):
    return {'ok': app.hub.release(rq.params[0], rq.ident.cid)}


def _check_cmd(app, ident, msg):
    c, a = msg.get('c'), msg.get('a', [])
    if not isinstance(a, list) or len(a) > 4 or not all(isinstance(x, str) and len(x) < 24 for x in a):
        raise ApiError(422, 'CMD')
    if c == 'act':
        if not a or a[0] not in ACTS:
            raise ApiError(422, 'CMD')
        need_i(ident, 'CAN_SWITCH_RELAY')
    elif c == 'ack':
        need_i(ident, 'CAN_SWITCH_RELAY')
    elif c == 'scenario':
        if not a or a[0] not in SCENARIOS or not app.cfg.demo:                        # испытания стенда существуют только в DEMO
            raise ApiError(403, 'DEMO_ONLY')
    elif c == 'reset':
        if not (app.cfg.demo or ident.has('staff')):
            raise ApiError(403, 'FORBIDDEN')
    else:
        raise ApiError(422, 'CMD')
    return {'k': 'cmd', 'c': c, 'a': a, 'by': dict(ident.actor(), pm=[p for p, v in ident.perms.items() if v])}


def _issue_cmd(app, ident, lead_cid, out):
    """Команда получает одноразовый номер: ведущий укажет его в записи журнала, и автором станет тот, кто отдал команду (подделать нельзя — номер знает только ведущий)."""
    cid = app.cmds.issue(ident.actor(), lead_cid)
    out['id'] = cid
    return out


@route('POST', '/relay')
def relay(app, rq):
    i, b = rq.ident, body_dict(rq)
    topic, msg = b.get('topic'), b.get('msg')
    if topic not in TOPICS or not isinstance(msg, dict):
        raise ApiError(422, 'RELAY')
    k = msg.get('k')
    if len(json.dumps(msg, separators=(',', ':'))) > app.cfg.relay_max_bytes:
        raise ApiError(413, 'TOO_BIG', max=app.cfg.relay_max_bytes)
    if k in ('tick', 'ev', 'full'):
        if not app.hub.is_leader(topic, i):
            raise ApiError(403, 'NOT_LEADER')
        app.hub.publish(topic, msg, src=i.cid, dev=i.dev)
        return {'ok': True}
    if k == 'hello':
        app.hub.publish(topic, {'k': 'hello'}, src=i.cid, dev=i.dev)
        return {'ok': True}
    if k == 'cmd':
        lead = app.hub.leader(topic)
        if not lead:
            raise ApiError(409, 'NO_LEADER')
        out = _check_cmd(app, i, msg)
        if lead['cid'] == i.cid:
            raise ApiError(409, 'SELF_LEADER')
        out = _issue_cmd(app, i, lead['cid'], out)
        app.hub.publish(topic, out, aud={'cid': lead['cid']}, src=i.cid, dev=i.dev)
        return {'ok': True, 'id': out['id']}
    raise ApiError(422, 'RELAY')


# ============================== права и заявки ==============================
@route('GET', '/users')
def users_list(app, rq):
    need(rq, 'admin')
    return {'ok': True, 'users': U.list_public(app.db)}


@route('GET', '/directory')
def directory(app, rq):
    """Список сотрудников для интерфейса (фильтр журнала «Все сотрудники», имена авторов): только публичные поля, без логинов и прав."""
    return {'ok': True, 'users': [{'id': u['id'], 'code': u['code'], 'fio': u['fio'], 'role': u['role'], 'roleLabel': u['roleLabel']} for u in U.list_public(app.db)]}


@route('PUT', r'/rbac/(\d{3,12})/(CAN_[A-Z_]{3,30})')
def rbac_set(app, rq):
    need(rq, 'admin')
    value = body_dict(rq).get('value')
    if not isinstance(value, bool):
        raise ApiError(422, 'VALUE')
    ok, old, reason = U.set_perm(app.db, rq.params[0], rq.params[1], value, rq.ident.uid)
    if not ok:
        raise ApiError(422, reason)
    app.hub.publish('rbac', {'userId': rq.params[0], 'perm': rq.params[1], 'value': value}, src=rq.ident.cid, dev=rq.ident.dev)
    app.hub.publish('session', {'op': 'perms'}, aud={'uid': rq.params[0]})
    return {'ok': True, 'userId': rq.params[0], 'perm': rq.params[1], 'old': old, 'value': value}


@route('GET', '/pwd/requests')
def pwd_requests(app, rq):
    need(rq, 'admin')
    return {'ok': True, 'requests': app.pwd.list()}


@route('POST', r'/pwd/(PW-[A-Z0-9]{4,12})/resolve')
def pwd_resolve(app, rq):
    need(rq, 'admin')
    approve = body_dict(rq).get('approve')
    if not isinstance(approve, bool):
        raise ApiError(422, 'VALUE')
    return app.pwd.resolve(rq.ident, rq.params[0], approve)


@route('GET', r'/pwd/(PW-[A-Z0-9]{4,12})/temp')
def pwd_temp(app, rq):
    need(rq, 'admin')
    return {'ok': True, 'password': app.pwd.temp_for(rq.params[0])}


# ============================== служебные (администратор) ==============================
@route('POST', '/admin/reset-demo')
def admin_reset(app, rq):
    need(rq, 'admin')
    if not app.cfg.demo:
        raise ApiError(403, 'DEMO_ONLY')
    app.reset_demo(rq.ident)
    return {'ok': True}


@route('POST', '/admin/backup')
def admin_backup(app, rq):
    need(rq, 'admin')
    return {'ok': True, 'file': app.backup.run_once('manual').split('/')[-1]}


@route('GET', '/admin/backups')
def admin_backups(app, rq):
    need(rq, 'admin')
    return {'ok': True, 'backups': app.backup.list(), 'nextInS': int(app.backup.due_in()), 'intervalH': app.cfg.backup.interval_h, 'lastError': app.backup.last_error}
