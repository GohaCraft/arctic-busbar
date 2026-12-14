# -*- coding: utf-8 -*-
"""Начальное наполнение журнала в DEMO-режиме: один раз на сервере (а не на каждом устройстве, как было в клиентском моке) —
поэтому у ПК и телефона одинаковое число событий."""
import json
import time

from .db import jdump

A, O, J = '1073819', '1073820', '1073821'
WHO = {A: ('Левицкий А.Р.', 'admin'), O: ('Соколов И.В.', 'operator'), J: ('Эксперт Жюри', 'jury'), 'SYS': ('PINN-Core', 'system')}
M, D = 60.0, 1440

# [минут назад, пользователь, категория, ключ i18n, параметры, узел, было, стало, undo, метка, откачена] — тот же перечень, что был в клиенте
ROWS = [
    (26 * D, A, 'AUTH', 'ev.login', {}, '', '', 'password'),
    (25 * D + 380, A, 'PLUGIN', 'ev.plugin.on', {'id': 'LWIR-BLIZZARD-FILTER'}, 'LWIR-BLIZZARD-FILTER', 'OFF', 'ON', {'kind': 'plugin', 'data': {'id': 'LWIR-BLIZZARD-FILTER', 'on': False}}),
    (22 * D, A, 'THRESHOLD', 'ev.setpoint', {'name': 'T_max'}, 'MLX90614-IR-01', '75 °C', '80 °C', {'kind': 'setpoint', 'data': {'key': 'T_max', 'value': 75}}),
    (19 * D, A, 'THRESHOLD', 'ev.setpoint', {'name': 'T_max'}, 'MLX90614-IR-01', '80 °C', '85 °C', {'kind': 'setpoint', 'data': {'key': 'T_max', 'value': 80}}),
    (12 * D + 90, 'SYS', 'RELAY', 'ev.ats.test', {}, 'ATS', 'IN1', 'IN2 → IN1'),
    (9 * D, O, 'AUTH', 'ev.login', {}, '', '', 'password'),
    (8 * D + 640, A, 'RBAC', 'ev.rbac.on', {'perm': 'CAN_SWITCH_RELAY', 'who': 'Соколов И.В.'}, 'CAN_SWITCH_RELAY · 1073820', 'OFF', 'ON', {'kind': 'rbac', 'data': {'userId': O, 'perm': 'CAN_SWITCH_RELAY', 'value': False}}),
    (8 * D + 20, A, 'RBAC', 'ev.rbac.off', {'perm': 'CAN_SWITCH_RELAY', 'who': 'Соколов И.В.'}, 'CAN_SWITCH_RELAY · 1073820', 'ON', 'OFF', {'kind': 'rbac', 'data': {'userId': O, 'perm': 'CAN_SWITCH_RELAY', 'value': True}}),
    (7 * D, A, 'THRESHOLD', 'ev.setpoint', {'name': 'A_max'}, 'MPU6050-VIB-01', '0.60 g', '1.00 g', {'kind': 'setpoint', 'data': {'key': 'A_max', 'value': 0.6}}, 'amax1', True),
    (7 * D - 25, A, 'ROLLBACK', 'ev.rollback', {'tx': '@amax1'}, 'A_max', '1.00 g', '0.60 g'),
    (6 * D + 300, A, 'THRESHOLD', 'ev.setpoint', {'name': 'A_max'}, 'MPU6050-VIB-01', '0.60 g', '0.80 g', {'kind': 'setpoint', 'data': {'key': 'A_max', 'value': 0.6}}),
    (5 * D + 200, 'SYS', 'PINN', 'ev.alarm.heat', {'t': '84.6', 'rul': '15'}, 'A-1', '42.4 °C', '84.6 °C'),
    (5 * D + 199, 'SYS', 'RELAY', 'ev.ats.auto', {}, 'ATS', 'IN1', 'IN2'),
    (4 * D + 700, A, 'AUTH', 'ev.login', {}, '', '', 'password'),
    (4 * D + 640, A, 'PLUGIN', 'ev.plugin.off', {'id': 'VOICE-ALARM-TTS'}, 'VOICE-ALARM-TTS', 'ON', 'OFF', {'kind': 'plugin', 'data': {'id': 'VOICE-ALARM-TTS', 'on': True}}),
    (3 * D + 150, O, 'PWD_RESET', 'ev.pwd.req', {'id': 'PW-MH4K2Q'}, 'PW-MH4K2Q', '', 'PENDING'),
    (3 * D + 110, A, 'PWD_RESET', 'ev.pwd.ok', {'id': 'PW-MH4K2Q'}, 'PW-MH4K2Q', 'PENDING', 'APPROVED'),
    (2 * D + 800, A, 'CONFIG', 'ev.cfg.backup', {}, 'backup.json', '', 'OK'),
    (D + 900, J, 'AUTH', 'ev.login', {}, '', '', 'jury-code'),
    (D + 880, J, 'PINN', 'ev.demo', {'name': 'spoof'}, 'MLX90614-IR-01', '', 'SPOOF'),
    (D + 879, 'SYS', 'PINN', 'ev.spoof', {'raw': '78.9', 't': '42.5'}, 'MLX90614-IR-01', '78.9 °C', '42.5 °C'),
    (D + 400, 'SYS', 'PINN', 'ev.blackout', {}, 'SUBSTATION', '110.2 kV', '0 kV'),
    (D + 399, 'SYS', 'RELAY', 'ev.dgu.start', {}, 'DGU', 'STANDBY', 'ACTIVE'),
    (D + 380, A, 'AUTH', 'ev.logout', {}, '', '', ''),
    (18 * 60, O, 'AUTH', 'ev.login', {}, '', '', 'password'),
    (12 * 60, A, 'THRESHOLD', 'ev.setpoint', {'name': 'U_min'}, 'LTO-BAT-BUF', '195 V', '198 V', {'kind': 'setpoint', 'data': {'key': 'U_min', 'value': 195}}),
    (7 * 60, 'SYS', 'PINN', 'ev.spoof', {'raw': '91.7', 't': '42.3'}, 'MLX90614-IR-01', '91.7 °C', '42.3 °C'),
    (4 * 60 + 20, O, 'AUTH', 'ev.logout', {}, '', '', ''),
    (2 * 60 + 10, A, 'AUTH', 'ev.login', {}, '', '', 'password'),
    (55, A, 'PLUGIN', 'ev.plugin.params', {'id': 'PINN-KIRCHHOFF-GUARD'}, 'PINN-KIRCHHOFF-GUARD', '{"hold_s":4}', '{"hold_s":6}',
     {'kind': 'pluginParams', 'data': {'id': 'PINN-KIRCHHOFF-GUARD', 'params': {'max_rate_c_per_s': 1.2, 'hold_s': 4}}}),
]
# метки откатанных записей: индекс строки → метка (в оригинале метка стояла 10-м полем)
TAGS = {8: 'amax1'}
ROLLED = {8}
FIRST_N = 104200


def seed_audit(db, now=None):
    """Заполняет пустой журнал. Идентификаторы TX-… идут подряд и заканчиваются на TX-104200, дальше — автонумерация сервера."""
    if db.one('SELECT 1 FROM audit LIMIT 1'):
        return 0
    now = now or time.time()
    rows = []
    for i, r in enumerate(ROWS):
        who = WHO[r[1]]
        rows.append({'ts': now - r[0] * M, 'uid': r[1], 'usr': who[0], 'role': who[1], 'cat': r[2], 'k': r[3], 'p': dict(r[4]), 'node': r[5],
                     'old': r[6], 'nw': r[7], 'undo': r[8] if len(r) > 8 else None, 'rb': i in ROLLED, 'tag': TAGS.get(i, '')})
    rows.sort(key=lambda x: x['ts'])
    for i, e in enumerate(rows):
        e['n'] = FIRST_N - len(rows) + 1 + i
    by_tag = {e['tag']: e for e in rows if e['tag']}
    for e in rows:
        tx = e['p'].get('tx')
        if isinstance(tx, str) and tx.startswith('@'):
            t = by_tag.get(tx[1:])
            e['p']['tx'] = 'TX-%d' % t['n'] if t else '—'
    with db.tx() as c:
        for e in rows:
            c.execute('INSERT INTO audit(n,ts,uid,usr,role,cat,k,p,node,old,nw,undo,rb) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                      (e['n'], e['ts'], e['uid'], e['usr'], e['role'], e['cat'], e['k'], json.dumps(e['p'], ensure_ascii=False), e['node'], e['old'], e['nw'],
                       jdump(e['undo']) if e['undo'] else None, 1 if e['rb'] else 0))
    return len(rows)
