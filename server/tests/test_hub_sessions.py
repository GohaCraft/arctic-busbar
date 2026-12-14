# -*- coding: utf-8 -*-
import time
import unittest

from tests.helpers import ServerCase, new_dev

OPER = '1073820'


class TestEvents(ServerCase):
    def setUp(self):
        self.app.hub.leases.clear()

    def test_long_poll_wakes_immediately(self):
        a, o = self.admin('tabA0001'), self.oper('tabO0001')
        since = self.call('GET', '/events?since=-1', tok=o)[1]['seq']
        t0 = time.time()
        th, out = self.in_thread(lambda: self.call('GET', '/events?since=%d&wait=10' % since, tok=o))
        time.sleep(0.3)
        self.call('PUT', '/docs/thr', {'patch': {'T_max': 88}}, tok=a)
        th.join(5)
        st, r = out['r']
        self.assertLess(time.time() - t0, 3)
        self.assertEqual(r['events'][0]['data']['val']['T_max'], 88.0)

    def test_poll_times_out_empty(self):
        o = self.oper('tabO0002')
        head = self.call('GET', '/events?since=-1', tok=o)[1]['seq']
        t0 = time.time()
        st, r = self.call('GET', '/events?since=%d&wait=1' % head, tok=o)
        self.assertGreaterEqual(time.time() - t0, 0.9)
        self.assertEqual(r['events'], [])

    def test_cursor_from_future_means_reset(self):
        o = self.oper('tabO0003')
        st, r = self.call('GET', '/events?since=99999999&wait=0', tok=o)
        self.assertTrue(r['reset'])

    def test_events_require_auth_and_valid_query(self):
        self.assertEqual(self.call('GET', '/events?since=0&wait=0')[0], 401)
        o = self.oper('tabO0004')
        self.assertEqual(self.call('GET', '/events?since=abc', tok=o)[0], 400)

    def test_session_events_are_addressed(self):
        a = self.admin('tabA0003')
        o1 = self.login('disp.smena', 'operator123', cid='tabO0005')
        o2 = self.login('disp.smena', 'operator123', cid='tabO0006')
        since = self.call('GET', '/events?since=-1', tok=o2['token'])[1]['seq']
        self.assertEqual(self.call('DELETE', '/sessions/' + o1['sid'], tok=o2['token'])[0], 200)    # свою другую сессию завершить можно
        st, r = self.call('GET', '/events?since=%d&wait=0' % since, tok=o2['token'])
        self.assertFalse(any(e['topic'] == 'session' for e in r['events']))                        # приказ «выйти» — не чужим
        st, r = self.call('GET', '/me', tok=o1['token'])
        self.assertEqual((st, r['reason']), (401, 'REVOKED'))

    def test_kicked_session_gets_event_and_is_cut_off(self):
        a = self.admin('tabA0004')
        v = self.login('disp.smena', 'operator123', cid='tabV0001')
        since = self.call('GET', '/events?since=-1', tok=v['token'])[1]['seq']
        th, out = self.in_thread(lambda: self.call('GET', '/events?since=%d&wait=8' % since, tok=v['token']))
        time.sleep(0.3)
        self.assertEqual(self.call('DELETE', '/sessions/' + v['sid'], tok=a)[0], 200)               # администратор «кикает» чужую сессию
        th.join(5)
        ev = [e for e in out['r'][1]['events'] if e['topic'] == 'session']
        self.assertEqual(len(ev), 1)
        self.assertEqual(ev[0]['data'], {'op': 'revoked', 'sid': v['sid'], 'reason': 'kick'})
        self.assertEqual(self.call('GET', '/state', tok=v['token'])[1]['reason'], 'REVOKED')

    def test_new_login_and_logout_notify_own_devices_and_admins(self):
        a = self.admin('tabA0007')
        o1 = self.login('disp.smena', 'operator123', cid='tabO0007')
        s_o = self.call('GET', '/events?since=-1', tok=o1['token'])[1]['seq']
        s_a = self.call('GET', '/events?since=-1', tok=a)[1]['seq']
        o2 = self.login('disp.smena', 'operator123', cid='tabO0008')                              # тот же сотрудник входит с другого устройства
        ev_o = [e for e in self.call('GET', '/events?since=%d&wait=0' % s_o, tok=o1['token'])[1]['events'] if e['topic'] == 'sessions']
        ev_a = [e for e in self.call('GET', '/events?since=%d&wait=0' % s_a, tok=a)[1]['events'] if e['topic'] == 'sessions']
        self.assertEqual([e['data'] for e in ev_o], [{'uid': OPER}])                               # свой список обновляется сам
        self.assertEqual([e['data'] for e in ev_a], [{'uid': OPER}])                               # администратор видит вход чужого сотрудника
        s_o = self.call('GET', '/events?since=-1', tok=o1['token'])[1]['seq']
        self.assertEqual(self.call('POST', '/auth/logout', tok=o2['token'])[0], 200)
        ev_o = [e for e in self.call('GET', '/events?since=%d&wait=0' % s_o, tok=o1['token'])[1]['events'] if e['topic'] == 'sessions']
        self.assertEqual(len(ev_o), 1)                                                             # выход другого устройства тоже заметен

    def test_other_staff_do_not_get_foreign_sessions_events(self):
        o = self.oper('tabO0009')
        s_o = self.call('GET', '/events?since=-1', tok=o)[1]['seq']
        self.admin('tabA0008')                                                                     # вошёл администратор
        ev = [e for e in self.call('GET', '/events?since=%d&wait=0' % s_o, tok=o)[1]['events'] if e['topic'] == 'sessions']
        self.assertEqual(ev, [])


class TestSessions(ServerCase):
    def test_list_own_and_current_flag(self):
        d = new_dev()
        r1 = self.login('disp.smena', 'operator123', dev=d, cid='tabS0001')
        r2 = self.login('disp.smena', 'operator123', dev=d, cid='tabS0002')
        st, r = self.call('GET', '/sessions', tok=r1['token'])
        mine = [s for s in r['sessions'] if s['uid'] == OPER]
        self.assertGreaterEqual(len(mine), 2)
        cur = [s for s in mine if s['current']]
        self.assertEqual([s['sid'] for s in cur], [r1['sid']])
        self.assertNotIn('token', mine[0])
        self.assertNotIn('tok', mine[0])
        self.assertTrue(all(s['uid'] == OPER for s in mine))

    def test_non_admin_cannot_see_all_or_kick_foreign(self):
        a = self.admin('tabS0003')
        o = self.login('disp.smena', 'operator123', cid='tabS0004')
        self.assertEqual(self.call('GET', '/sessions?all=1', tok=o['token'])[0], 403)
        sid_admin = self.call('GET', '/me', tok=a)[1]['session']['sid']
        self.assertEqual(self.call('DELETE', '/sessions/' + sid_admin, tok=o['token'])[0], 403)
        self.assertEqual(self.call('GET', '/me', tok=a)[0], 200)
        st, r = self.call('GET', '/sessions?all=1', tok=a)
        self.assertEqual(st, 200)
        self.assertTrue({s['uid'] for s in r['sessions']} >= {'1073819', OPER})

    def test_revoke_others_keeps_current(self):
        d1, d2 = new_dev(), new_dev()
        keep = self.login('jury.qr', 'jury123', dev=d1, cid='tabS0005')
        other = self.login('jury.qr', 'jury123', dev=d2, cid='tabS0006')
        st, r = self.call('POST', '/sessions/revoke-others', tok=keep['token'])
        self.assertGreaterEqual(r['count'], 1)
        self.assertEqual(self.call('GET', '/me', tok=keep['token'])[0], 200)
        self.assertEqual(self.call('GET', '/me', tok=other['token'])[0], 401)

    def test_rename_current_device_and_sanitize(self):
        r = self.login('jury.qr', 'jury123', cid='tabS0007')
        self.assertEqual(self.call('PATCH', '/sessions/current', {'name': '  Планшет <b>жюри</b>\n'}, tok=r['token'])[0], 200)
        s = [x for x in self.call('GET', '/sessions', tok=r['token'])[1]['sessions'] if x['current']][0]
        self.assertEqual(s['name'], 'Планшет жюри')
        self.assertEqual(len(s['name']) <= 40, True)

    def test_rename_whole_device_touches_only_own_sessions_of_that_device(self):
        d1, d2 = new_dev(), new_dev()
        a1 = self.login('jury.qr', 'jury123', dev=d1, cid='tabS0012')
        a2 = self.login('jury.qr', 'jury123', dev=d1, cid='tabS0013')                              # тот же браузер, вторая сессия
        b1 = self.login('jury.qr', 'jury123', dev=d2, cid='tabS0014')                              # другое устройство
        self.assertEqual(self.call('PATCH', '/sessions/' + a1['sid'], {'name': 'Телефон жюри', 'device': True}, tok=a1['token'])[0], 200)
        rows = {x['sid']: x for x in self.call('GET', '/sessions', tok=a1['token'])[1]['sessions']}
        self.assertEqual(rows[a1['sid']]['name'], 'Телефон жюри')
        self.assertEqual(rows[a2['sid']]['name'], 'Телефон жюри')
        self.assertNotEqual(rows[b1['sid']]['name'], 'Телефон жюри')
        self.assertEqual(self.call('PATCH', '/sessions/' + b1['sid'], {'name': 'Другое', 'device': 'yes'}, tok=a1['token'])[0], 200)   # device не True (строка «yes») → меняется только эта сессия
        rows = {x['sid']: x['name'] for x in self.call('GET', '/sessions', tok=a1['token'])[1]['sessions']}
        self.assertEqual((rows[a1['sid']], rows[a2['sid']], rows[b1['sid']]), ('Телефон жюри', 'Телефон жюри', 'Другое'))

    def test_rename_foreign_session_is_refused_even_with_device_flag(self):
        a = self.admin('tabS0015')
        v = self.login('jury.qr', 'jury123', cid='tabS0016')
        self.assertEqual(self.call('PATCH', '/sessions/' + v['sid'], {'name': 'Взлом', 'device': True}, tok=a)[0], 404)
        s = [x for x in self.call('GET', '/sessions', tok=v['token'])[1]['sessions'] if x['current']][0]
        self.assertNotEqual(s['name'], 'Взлом')

    def test_kick_unknown_and_double_kick(self):
        a = self.admin('tabS0008')
        self.assertEqual(self.call('DELETE', '/sessions/nonexistent1', tok=a)[0], 404)
        v = self.login('jury.qr', 'jury123', cid='tabS0009')
        self.assertEqual(self.call('DELETE', '/sessions/' + v['sid'], tok=a)[0], 200)
        self.assertEqual(self.call('DELETE', '/sessions/' + v['sid'], tok=a)[0], 404)

    def test_kick_is_audited_by_server(self):
        a = self.admin('tabS0010')
        v = self.login('jury.qr', 'jury123', cid='tabS0011')
        self.call('DELETE', '/sessions/' + v['sid'], tok=a)
        items = self.call('GET', '/audit?limit=5', tok=a)[1]['items']
        self.assertTrue(any(e['k'] == 'ev.session.kick' and e['userId'] == '1073819' for e in items))

    def test_server_entries_reach_the_acting_tab(self):
        """Запись, которую сделал сам сервер (отключение устройства, «выйти везде», решение по заявке), приходит и той вкладке, что вызвала действие:
        готовой копии у неё нет. Раньше автор видел её только после перезагрузки, а другие устройства — сразу (на телефоне 33 события, на ПК 30)."""
        a = self.admin('tabS0020')
        v = self.login('jury.qr', 'jury123', cid='tabS0021')
        since = self.call('GET', '/events?since=-1', tok=a)[1]['seq']
        self.assertEqual(self.call('DELETE', '/sessions/' + v['sid'], tok=a)[0], 200)
        st, r = self.call('GET', '/events?since=%d&wait=0' % since, tok=a)
        got = [e['data']['entry']['k'] for e in r['events'] if e['topic'] == 'audit' and e['data'].get('op') == 'add']
        self.assertIn('ev.session.kick', got)                                               # автор отключения видит запись сразу
        self.login('eng.rza', 'admin123', cid='tabS0022')                                   # вторая сессия того же аккаунта
        since = r['seq']
        self.assertGreaterEqual(self.call('POST', '/sessions/revoke-others', {}, tok=a)[1]['count'], 1)   # в общей базе набора есть и сессии прежних проверок
        st, r = self.call('GET', '/events?since=%d&wait=0' % since, tok=a)
        got = [e['data']['entry']['k'] for e in r['events'] if e['topic'] == 'audit' and e['data'].get('op') == 'add']
        self.assertIn('ev.session.kickall', got)

    def test_client_entry_is_not_echoed_to_its_author(self):
        """Обратное правило не нарушено: запись клиента автор применяет сам (ответ запроса), событие ему не нужно — иначе двойные строки."""
        a, o = self.admin('tabS0023'), self.oper('tabS0024')
        since_a, since_o = (self.call('GET', '/events?since=-1', tok=t)[1]['seq'] for t in (a, o))
        st, r = self.call('POST', '/audit', {'cat': 'THRESHOLD', 'k': 'ev.setpoint', 'p': {'name': 'U_min'}, 'node': 'LTO-BAT-BUF', 'old': '198 V', 'nw': '199 V'}, tok=a)
        self.assertEqual(st, 200)
        mine = [e for e in self.call('GET', '/events?since=%d&wait=0' % since_a, tok=a)[1]['events'] if e['topic'] == 'audit']
        theirs = [e for e in self.call('GET', '/events?since=%d&wait=0' % since_o, tok=o)[1]['events'] if e['topic'] == 'audit']
        self.assertEqual(len(mine), 0)                                                       # автору — нет
        self.assertEqual([e['data']['entry']['k'] for e in theirs], ['ev.setpoint'])         # остальным — да


class TestLeaderRelay(ServerCase):
    def setUp(self):
        self.app.hub.leases.clear()
        self.a = self.admin('tabL0001')
        self.o = self.oper('tabL0002')
        self.j = self.jury('tabL0003')

    def claim(self, tok, pr=1):
        return self.call('POST', '/lead/plant', {'pr': pr}, tok=tok)[1]

    def relay(self, tok, msg):
        return self.call('POST', '/relay', {'topic': 'plant', 'msg': msg}, tok=tok)

    def test_first_claim_wins_then_priority_steals(self):
        r = self.claim(self.o, 0)
        self.assertTrue(r['you'])
        r = self.claim(self.a, 0)
        self.assertFalse(r['you'])                                           # равный приоритет — действующий ведущий остаётся
        r = self.claim(self.a, 2)
        self.assertTrue(r['you'])                                            # живое оборудование (+2) забирает роль
        self.assertFalse(self.claim(self.o, 1)['you'])

    def test_team_outranks_jury_viewers(self):
        self.assertTrue(self.claim(self.j, 3)['you'])                        # в DEMO зритель может вести, пока нет сотрудников смены
        self.assertTrue(self.claim(self.o, 0)['you'])                        # сотрудник смены важнее зрителя при любом pr
        self.assertFalse(self.claim(self.j, 3)['you'])

    def test_lease_expires_without_heartbeat(self):
        self.assertTrue(self.claim(self.a)['you'])
        time.sleep(1.3)                                                      # lead_ttl_s = 1 в тестовой конфигурации
        r = self.claim(self.o, 0)
        self.assertTrue(r['you'])

    def test_release_and_session_kick_drop_lease(self):
        self.claim(self.o)
        self.assertTrue(self.call('DELETE', '/lead/plant', tok=self.o)[1]['ok'])
        self.assertIsNone(self.app.hub.leader('plant'))
        self.claim(self.o)
        sid = self.call('GET', '/me', tok=self.o)[1]['session']['sid']
        self.call('DELETE', '/sessions/' + sid, tok=self.a)
        self.assertIsNone(self.app.hub.leader('plant'))

    def test_only_leader_may_send_state(self):
        for k in ('tick', 'ev', 'full'):
            self.assertEqual(self.relay(self.a, {'k': k, 's': {}})[1]['reason'], 'NOT_LEADER')
        self.claim(self.a)
        since = self.call('GET', '/events?since=-1', tok=self.o)[1]['seq']
        self.assertEqual(self.relay(self.a, {'k': 'tick', 's': {'T': 42}})[0], 200)
        self.assertEqual(self.relay(self.o, {'k': 'tick', 's': {'T': 999}})[1]['reason'], 'NOT_LEADER')     # подделка такта не-ведущим
        ev = self.call('GET', '/events?since=%d&wait=1' % since, tok=self.o)[1]['events']
        self.assertEqual([e['data'].get('s', {}).get('T') for e in ev if e['topic'] == 'plant'], [42])

    def test_cmd_goes_to_leader_only_and_checks_rights(self):
        self.claim(self.o)
        since_a = self.call('GET', '/events?since=-1', tok=self.a)[1]['seq']
        since_o = self.call('GET', '/events?since=-1', tok=self.o)[1]['seq']
        self.assertEqual(self.relay(self.j, {'k': 'cmd', 'c': 'act', 'a': ['transfer']})[0], 403)            # жюри без CAN_SWITCH_RELAY
        self.assertEqual(self.relay(self.a, {'k': 'cmd', 'c': 'act', 'a': ['explode']})[0], 422)
        self.assertEqual(self.relay(self.a, {'k': 'cmd', 'c': 'drop-table'})[0], 422)
        self.assertEqual(self.relay(self.a, {'k': 'cmd', 'c': 'act', 'a': ['transfer']})[0], 200)
        evo = self.call('GET', '/events?since=%d&wait=1' % since_o, tok=self.o)[1]['events']
        cmds = [e['data'] for e in evo if e['topic'] == 'plant']
        self.assertEqual(len(cmds), 1)
        self.assertEqual(cmds[0]['by']['id'], '1073819')                     # автор команды проставлен сервером
        self.assertIn('CAN_SWITCH_RELAY', cmds[0]['by']['pm'])
        eva = self.call('GET', '/events?since=%d&wait=0' % since_a, tok=self.a)[1]['events']
        self.assertEqual([e for e in eva if e['topic'] == 'plant'], [])

    def test_cmd_cannot_forge_author(self):
        self.claim(self.o)
        since = self.call('GET', '/events?since=-1', tok=self.o)[1]['seq']
        self.relay(self.a, {'k': 'cmd', 'c': 'ack', 'a': [], 'by': {'id': '1', 'role': 'admin', 'pm': ['CAN_SWITCH_RELAY']}, 'tok': 'stolen'})
        ev = [e['data'] for e in self.call('GET', '/events?since=%d&wait=1' % since, tok=self.o)[1]['events'] if e['topic'] == 'plant']
        self.assertEqual(ev[0]['by']['id'], '1073819')
        self.assertNotIn('tok', ev[0])

    def test_cmd_without_leader(self):
        self.assertEqual(self.relay(self.a, {'k': 'cmd', 'c': 'ack', 'a': []})[1]['reason'], 'NO_LEADER')

    def test_scenario_demo_only_and_names(self):
        self.claim(self.o)
        self.assertEqual(self.relay(self.j, {'k': 'cmd', 'c': 'scenario', 'a': ['blackout']})[0], 200)
        self.assertEqual(self.relay(self.j, {'k': 'cmd', 'c': 'scenario', 'a': ['rm -rf']})[0], 403)

    def test_hello_is_broadcast_and_big_message_refused(self):
        self.claim(self.o)
        since = self.call('GET', '/events?since=-1', tok=self.o)[1]['seq']
        self.assertEqual(self.relay(self.a, {'k': 'hello'})[0], 200)
        ev = self.call('GET', '/events?since=%d&wait=1' % since, tok=self.o)[1]['events']
        self.assertEqual(ev[0]['data'], {'k': 'hello'})
        big = {'k': 'tick', 'pad': 'x' * 600_000}
        self.assertEqual(self.relay(self.o, big)[0], 413)
        self.assertEqual(self.call('POST', '/relay', {'topic': 'nothing', 'msg': {'k': 'tick'}}, tok=self.o)[0], 422)


class TestLeaderProd(ServerCase):
    DEMO = False

    def test_jury_cannot_lead_in_prod(self):
        j = self.jury('tabJ0001')
        r = self.call('POST', '/lead/plant', {'pr': 3}, tok=j)[1]
        self.assertFalse(r['you'])
        o = self.oper('tabO0009')
        self.assertTrue(self.call('POST', '/lead/plant', {'pr': 0}, tok=o)[1]['you'])



class TestCmdAttribution(ServerCase):
    """Запись журнала о ручной команде получает автора команды, а не ведущего; чужой номер команды ничего не даёт."""

    def setUp(self):
        self.app.docs.reset_all()
        self.app.hub.leases.clear()
        self.app.guard.reset()

    def _pair(self):
        a = self.admin('tabAA001')
        o = self.oper('tabOO001')
        self.call('PUT', '/rbac/1073820/CAN_SWITCH_RELAY', {'value': True}, tok=a)
        self.assertTrue(self.call('POST', '/lead/plant', {'pr': 1}, tok=a)[1]['you'])
        return a, o

    def test_leader_logs_event_on_behalf_of_commander(self):
        a, o = self._pair()
        st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'act', 'a': ['transfer']}}, tok=o)
        self.assertEqual(st, 200)
        cid = r['id']
        ev = [e for e in self.call('GET', '/events?since=0&wait=0', tok=a)[1]['events'] if e['topic'] == 'plant' and e['data'].get('k') == 'cmd']
        self.assertEqual(ev[-1]['data']['id'], cid)
        self.assertEqual(ev[-1]['data']['by']['id'], '1073820')
        st, r = self.call('POST', '/audit', {'cat': 'RELAY', 'k': 'ev.ats.manual', 'node': 'ATS', 'old': 'IN1', 'nw': 'IN2', 'cmd': cid}, tok=a)
        self.assertEqual((st, r['entry']['userId'], r['entry']['role']), (200, '1073820', 'operator'))

    def test_foreign_or_unknown_cmd_id_is_ignored(self):
        a, o = self._pair()
        r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'act', 'a': ['transfer']}}, tok=o)[1]
        # не ведущий пытается приписать запись чужой команде: номер знает только ведущий, а запись RELAY не-ведущего просто идёт от его имени
        st, e = self.call('POST', '/audit', {'cat': 'RELAY', 'k': 'ev.ats.manual', 'cmd': r['id']}, tok=o)
        self.assertEqual(e['entry']['userId'], '1073820')
        st, e = self.call('POST', '/audit', {'cat': 'RELAY', 'k': 'ev.ats.manual', 'cmd': 'nope'}, tok=a)
        self.assertEqual(e['entry']['userId'], '1073819')                      # неизвестный номер → автор ведущий (сам вошедший), не «сотрудник по выбору»
        st, e = self.call('POST', '/audit', {'cat': 'THRESHOLD', 'k': 'ev.setpoint', 'cmd': r['id']}, tok=a)
        self.assertEqual(e['entry']['userId'], '1073819')                      # приписывание — только для RELAY / PINN

    def test_cmd_id_is_bound_to_the_leader_tab(self):
        a, o = self._pair()
        r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'ack', 'a': []}}, tok=o)[1]
        other = self.admin('tabAA002')
        st, e = self.call('POST', '/audit', {'cat': 'PINN', 'k': 'ev.ack', 'cmd': r['id']}, tok=other)
        self.assertEqual(e['entry']['userId'], '1073819')


if __name__ == '__main__':
    unittest.main()
