# -*- coding: utf-8 -*-
"""Версионируемые документы общего состояния.

  Производственные (таблица docs, меняют все, у кого есть право):
    thr      уставки T_max / I_max / A_max / U_min            — CAN_EDIT_PINN        (слияние по ключам)
    plugins  плагины (включение, параметры, пользовательский код) — CAN_MANAGE_PLUGINS (слияние по id; встроенным код не подсунуть)
    sensors  реестр обнаруженных I²C-датчиков                  — CAN_EDIT_PINN или ведущий (слияние по адресу)
    pinncal  коэффициенты PINN (результат калибровки)          — CAN_EDIT_PINN        (замена)
    polar    расписание полярной ночи (даты «с» и «по»)         — администратор        (замена)
    plant    якорь состояния подстанции (для холодного старта)   — только ведущий       (замена, событий не рассылает)
  Настройки аккаунтов (таблица acct_docs, видит и меняет только владелец):
    settings язык, тема, акцент, фон, анимации, пояс, частота телеметрии, режим «жюри / инженер»  (слияние по ключам)
    layout   раскладка графа (узел → [x, y, закреплён])                                          (замена)

Каждая запись проверяется схемой (типы, диапазоны, размеры): клиентскому JS сервер не доверяет. rev растёт на 1 при каждом изменении;
запись, не меняющая значение, ревизию не поднимает и никому не рассылается (нет эха и «штормов»).
"""
import json
import math
import re
import time

from .db import jdump
from .errors import ApiError
from .notify import PLUGIN_ID as WEBHOOK_PLUGIN, sanitize_params

THR = {'T_max': (50, 120), 'I_max': (600, 2500), 'A_max': (0.2, 2), 'U_min': (150, 215)}
CAL = {'Rth': (1, 30), 'h1': (0, 20), 'kirTol': (0.5, 25)}
BUILTIN_PLUGINS = ('IEC61850-RX-TAP', 'PINN-KIRCHHOFF-GUARD', 'LWIR-BLIZZARD-FILTER', 'ATS-AUTO-TRANSFER', 'LTO-DGU-STARTER', 'EXPORT-XLSX-PDF',
                   'VOICE-ALARM-TTS', 'TG-WEBHOOK-GATE', 'NANOCAD-PASSPORT')
ENUM = {'lang': ('ru', 'en', 'zh', 'kk', 'be', 'uk'), 'theme': ('dark', 'amber', 'light'), 'bg': ('waves', 'aurora', 'contour', 'mesh', 'plain'),
        'tz': ('utc3', 'utc7', 'utc8', 'utc0'), 'tele': (2, 4, 10), 'fps': (30, 60), 'mode': ('glance', 'engineer')}
BOOLS = ('anim', 'fx', 'tour')
NULLABLE = ('mode',)
PLUGIN_ID = re.compile(r'^[A-Za-z0-9._-]{2,40}$')
VERSION = re.compile(r'^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$')
ADDR = re.compile(r'^0x[0-9A-F]{2}$')
IDENT = re.compile(r'^[A-Za-z][A-Za-z0-9_-]{0,23}$')
NODE_ID = re.compile(r'^[A-Za-z0-9_.-]{1,40}$')
PATH = re.compile(r'^[A-Za-z0-9._\- /]{1,120}$')
MD = re.compile(r'^(\d{2})-(\d{2})$')
YMD = re.compile(r'^(\d{4})-(\d{2})-(\d{2})$')
DAYS = (31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def bad(reason, **kw):
    return ApiError(422, reason, **kw)


def _num(v, lo=-math.inf, hi=math.inf):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < lo or v > hi:
        return None
    return v


def _clip(v, n):
    return re.sub(r'[\x00-\x1f\x7f]', ' ', str(v if v is not None else ''))[:n]


# ----------------------------- валидаторы ---------------------------------
def v_thr(patch, ctx):
    out = {}
    for k, v in patch.items():
        if k not in THR:
            raise bad('KEY', key=str(k)[:20])
        n = _num(v, *THR[k])
        if n is None:
            raise bad('RANGE', key=k, min=THR[k][0], max=THR[k][1])
        out[k] = round(float(n), 3)
    return out


def _plugin(pid, p, ctx):
    if not PLUGIN_ID.match(pid):
        raise bad('ID')
    if not isinstance(p, dict):
        raise bad('PLUGIN')
    out = {'id': pid, 'on': p.get('on') is True}
    params = p.get('params', {})
    if not isinstance(params, dict) or len(jdump(params)) > 8192:
        raise bad('PARAMS')
    out['params'] = sanitize_params(params) if pid == WEBHOOK_PLUGIN else params                # адрес вебхука в общий документ не кладётся: он только в config.json сервера
    if pid in BUILTIN_PLUGINS:
        if any(k in p for k in ('code', 'files', 'entry', 'lang')) and (p.get('code') or p.get('files')):
            raise bad('BUILTIN')
        out['builtin'] = True
        return out
    out['builtin'] = False
    lang = p.get('lang')
    out['lang'] = 'py' if lang == 'py' else 'js'
    out['ver'] = p.get('ver') if isinstance(p.get('ver'), str) and VERSION.match(p['ver']) else '0.1.0'
    out['lat'] = _num(p.get('lat'), 0, 100000) or 1
    out['cat'] = 'p.custom'
    entry = p.get('entry') or ('worker.py' if out['lang'] == 'py' else 'worker.js')
    if not isinstance(entry, str) or not PATH.match(entry) or '..' in entry:
        raise bad('ENTRY')
    out['entry'] = entry
    code = p.get('code', '')
    if not isinstance(code, str) or len(code) > 131072:
        raise bad('FILE_BIG')
    out['code'] = code
    files = p.get('files')
    if files is not None:
        if not isinstance(files, list) or len(files) > 24:
            raise bad('FILES_LIMIT')
        total, seen, fl = 0, set(), []
        for f in files:
            if not isinstance(f, dict) or not isinstance(f.get('path'), str) or not PATH.match(f['path']) or '..' in f['path'].split('/') or not isinstance(f.get('text', ''), str):
                raise bad('PATH')
            if f['path'] in seen:
                continue
            seen.add(f['path'])
            total += len(f.get('text', ''))
            if len(f.get('text', '')) > 131072 or total > 524288:
                raise bad('FILES_LIMIT')
            fl.append({'path': f['path'], 'text': f.get('text', '')})
        out['files'] = fl
    return out


def v_plugins(patch, ctx):
    out = {}
    for pid, p in patch.items():
        pid = str(pid)
        if p is None:
            if pid in BUILTIN_PLUGINS:
                raise bad('BUILTIN')
            out[pid] = None
        else:
            out[pid] = _plugin(pid, p, ctx)
    return out


def v_sensors(patch, ctx):
    out = {}
    for addr, r in patch.items():
        if not ADDR.match(str(addr)):
            raise bad('ADDR')
        if r is None:
            out[addr] = None
            continue
        if not isinstance(r, dict) or str(r.get('addr', '')).upper().replace('0X', '0x') != addr:
            raise bad('SENSOR')
        nodes = [str(x) for x in (r.get('nodes') if isinstance(r.get('nodes'), list) else []) if IDENT.match(str(x))][:4]
        model, role = _clip(r.get('model'), 40), str(r.get('role', ''))
        if not nodes or not model or not IDENT.match(role):
            raise bad('SENSOR')
        src = 'hw' if r.get('src') == 'hw' else 'demo'
        if src == 'demo' and not ctx['demo']:
            raise bad('DEMO_ONLY')
        out[addr] = {'addr': addr, 'model': model, 'role': role, 'nodes': nodes, 'sensor': str(r.get('sensor', '')) if IDENT.match(str(r.get('sensor', ''))) else '',
                     'formula': str(r.get('formula', '')) if IDENT.match(str(r.get('formula', ''))) else '', 'src': src, 'by': _clip(r.get('by'), 24),
                     'ts': int(r['ts']) if _num(r.get('ts'), 1) else int(time.time() * 1000)}
    return out


def v_pinncal(val, ctx):
    if not isinstance(val, dict) or not isinstance(val.get('vals'), dict):
        raise bad('BAD')
    vals = {}
    for k, (lo, hi) in CAL.items():
        n = _num(val['vals'].get(k), lo, hi)
        if n is None:
            raise bad('RANGE', key=k, min=lo, max=hi)
        vals[k] = round(float(n), 4)
    m = val.get('meta')
    meta = None
    if isinstance(m, dict):
        def pct(x):
            return round(float(x), 2) if _num(x, 0, 100) is not None else None
        meta = {'ts': int(m['ts']) if _num(m.get('ts'), 0) is not None else 0, 'by': _clip(m.get('by'), 40), 'src': m.get('src') if m.get('src') in ('file', 'ref5y') else '',
                'name': _clip(m.get('name'), 60), 'records': max(0, min(10 ** 7, int(m['records']))) if _num(m.get('records'), 0) is not None else 0,
                'accBefore': pct(m.get('accBefore')), 'accAfter': pct(m.get('accAfter')), 'accCtrl': pct(m.get('accCtrl'))}
    return {'v': 1, 'vals': vals, 'meta': meta}


def _date_ok(month, day):
    mo, d = int(month), int(day)
    return 1 <= mo <= 12 and 1 <= d <= DAYS[mo - 1]


def v_polar(val, ctx):
    if not isinstance(val, dict):
        raise bad('BAD')
    yearly = val.get('yearly') is True
    a, b = str(val.get('from', '')), str(val.get('to', ''))
    for s in (a, b):
        m = (MD if yearly else YMD).match(s)
        if not m or not _date_ok(m.group(1) if yearly else m.group(2), m.group(2) if yearly else m.group(3)):
            raise bad('DATE', value=s[:12])
    if not yearly and a > b:
        raise bad('ORDER')
    return {'v': 1, 'enabled': val.get('enabled') is True, 'yearly': yearly, 'from': a, 'to': b}


def v_plant(val, ctx):
    if not isinstance(val, dict) or val.get('v') != 1 or not isinstance(val.get('s'), dict) or _num(val.get('ts'), 0) is None:
        raise bad('BAD')
    return val


def v_settings(patch, ctx):
    out = {}
    for k, v in patch.items():
        if k in NULLABLE and v is None:                                          # mode: None = «не выбран» (режим по умолчанию зависит от роли)
            out[k] = None
        elif k in ENUM:
            vv = v
            if k in ('tele', 'fps'):
                vv = v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
                vv = int(vv) if vv is not None and float(vv).is_integer() else None
            if vv not in ENUM[k]:
                raise bad('VALUE', key=k)
            out[k] = vv
        elif k in BOOLS:
            if not isinstance(v, bool):
                raise bad('VALUE', key=k)
            out[k] = v
        elif k == 'accent':
            if v is not None and not (isinstance(v, str) and re.match(r'^#[0-9a-fA-F]{6}$', v)):
                raise bad('VALUE', key=k)
            out[k] = v.lower() if v else None
        # прочие ключи (например устаревший polar) молча отбрасываются: у расписания полярной ночи теперь свой документ
    return out


def v_layout(val, ctx):
    m = val.get('map') if isinstance(val, dict) else None
    if not isinstance(m, dict):
        raise bad('BAD')
    out = {}
    for nid, v in m.items():
        if len(out) >= 64:
            break
        if not NODE_ID.match(str(nid)) or not isinstance(v, (list, tuple)) or len(v) < 2:
            continue
        x, y = _num(v[0], -1e5, 1e5), _num(v[1], -1e5, 1e5)
        if x is None or y is None:
            continue
        out[str(nid)] = [round(float(x), 1), round(float(y), 1), 1 if len(v) > 2 and v[2] else 0]
    return {'map': out}


class Spec:
    def __init__(self, perm, mode, fn, size, quiet=False, acct=False):
        self.perm, self.mode, self.fn, self.size, self.quiet, self.acct = perm, mode, fn, size, quiet, acct


SPECS = {
    'thr': Spec('CAN_EDIT_PINN', 'merge', v_thr, 2048),
    'plugins': Spec('CAN_MANAGE_PLUGINS', 'merge', v_plugins, 1 << 20),
    'sensors': Spec(('CAN_EDIT_PINN', 'lead'), 'merge', v_sensors, 32768),
    'pinncal': Spec('CAN_EDIT_PINN', 'replace', v_pinncal, 4096),
    'polar': Spec('admin', 'replace', v_polar, 512),
    'plant': Spec('lead', 'replace', v_plant, 524288, quiet=True),
    'settings': Spec(None, 'merge', v_settings, 2048, acct=True),
    'layout': Spec(None, 'replace', v_layout, 16384, acct=True),
}


class Docs:
    def __init__(self, db, hub, demo):
        self.db, self.hub, self.demo = db, hub, demo

    # ---- чтение ----
    def get(self, name):
        r = self.db.one('SELECT rev,val,ts,by FROM docs WHERE name=?', (name,))
        return {'rev': r['rev'], 'val': json.loads(r['val']), 'ts': int(r['ts'] * 1000), 'by': r['by']} if r else None

    def get_acct(self, uid, name):
        r = self.db.one('SELECT rev,val,ts FROM acct_docs WHERE uid=? AND name=?', (uid, name))
        return {'rev': r['rev'], 'val': json.loads(r['val']), 'ts': int(r['ts'] * 1000)} if r else None

    def state(self, ident):
        docs = {}
        for r in self.db.q('SELECT name,rev,val,ts,by FROM docs'):
            docs[r['name']] = {'rev': r['rev'], 'val': json.loads(r['val']), 'ts': int(r['ts'] * 1000), 'by': r['by']}
        acct = {}
        for r in self.db.q('SELECT name,rev,val,ts FROM acct_docs WHERE uid=?', (ident.uid,)):
            acct[r['name']] = {'rev': r['rev'], 'val': json.loads(r['val']), 'ts': int(r['ts'] * 1000)}
        return docs, acct

    # ---- запись ----
    def _allowed(self, ident, perm):
        if perm is None:
            return True
        for p in (perm if isinstance(perm, tuple) else (perm,)):
            if p == 'lead':
                if self.hub.is_leader('plant', ident):
                    return True
            elif ident.has(p):
                return True
        return False

    def put(self, ident, name, body, acct=False):
        spec = SPECS.get(name)
        if not spec or spec.acct != acct:
            raise ApiError(404, 'NO_DOC')
        if not self._allowed(ident, spec.perm):
            raise ApiError(403, 'FORBIDDEN', need=spec.perm if isinstance(spec.perm, str) else list(spec.perm))
        ctx = {'demo': self.demo}
        if spec.mode == 'merge':
            patch = body.get('patch')
            if not isinstance(patch, dict) or len(patch) > 256:
                raise bad('PATCH')
            clean = spec.fn(patch, ctx)
        else:
            if 'val' not in body:
                raise bad('VAL')
            clean = spec.fn(body['val'], ctx)
        with self.db.tx() as c:
            if acct:
                row = c.execute('SELECT rev,val FROM acct_docs WHERE uid=? AND name=?', (ident.uid, name)).fetchone()
            else:
                row = c.execute('SELECT rev,val FROM docs WHERE name=?', (name,)).fetchone()
            cur = json.loads(row['val']) if row else None
            rev = row['rev'] if row else 0
            if spec.mode == 'merge':
                new = dict(cur) if isinstance(cur, dict) else {}
                for k, v in clean.items():
                    if v is None:
                        new.pop(k, None)
                    else:
                        new[k] = v
                if name == 'sensors' and len(new) > 16:
                    raise bad('LIMIT')
            else:
                new = clean
            text = jdump(new)
            if len(text) > spec.size:
                raise ApiError(413, 'TOO_BIG', max=spec.size)
            if row and cur == new:
                return {'ok': True, 'rev': rev, 'val': new, 'same': True}
            rev += 1
            now = time.time()
            if acct:
                c.execute('INSERT INTO acct_docs(uid,name,rev,val,ts) VALUES(?,?,?,?,?) ON CONFLICT(uid,name) DO UPDATE SET rev=excluded.rev,val=excluded.val,ts=excluded.ts',
                          (ident.uid, name, rev, text, now))
            else:
                c.execute('INSERT INTO docs(name,rev,val,ts,by) VALUES(?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET rev=excluded.rev,val=excluded.val,ts=excluded.ts,by=excluded.by',
                          (name, rev, text, now, ident.uid))
        if acct:
            self.hub.publish('acct', {'name': name, 'rev': rev, 'val': new}, aud={'uid': ident.uid}, src=ident.cid, dev=ident.dev)
        elif not spec.quiet:
            self.hub.publish('doc', {'name': name, 'rev': rev, 'val': new, 'by': {'id': ident.uid, 'fio': ident.user['fio']}}, src=ident.cid, dev=ident.dev)
        return {'ok': True, 'rev': rev, 'val': new}

    def reset_all(self, keep_settings=True):
        with self.db.tx() as c:
            c.execute('DELETE FROM docs')
            if not keep_settings:
                c.execute('DELETE FROM acct_docs')
