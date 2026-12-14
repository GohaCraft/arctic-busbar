# -*- coding: utf-8 -*-
import json
import unittest

from tests.helpers import ServerCase, new_dev

OPER = '1073820'


class TestDocs(ServerCase):
    def setUp(self):
        self.app.docs.reset_all(keep_settings=False)
        self.app.hub.leases.clear()
        self.a = self.admin('tabA0001')
        self.o = self.oper('tabO0001')

    def put(self, name, body, tok=None, acct=False):
        return self.call('PUT', ('/acct/' if acct else '/docs/') + name, body, tok=tok or self.a)

    def test_thr_merge_range_and_permission(self):
        st, r = self.put('thr', {'patch': {'U_min': 199}})
        self.assertEqual(st, 200, r)
        self.assertEqual(r['val']['U_min'], 199.0)
        st, r = self.put('thr', {'patch': {'T_max': 90}})
        self.assertEqual(r['val'], {'U_min': 199.0, 'T_max': 90.0})                  # слияние: U_min не затёрт
        self.assertEqual(self.put('thr', {'patch': {'T_max': 500}})[0], 422)
        self.assertEqual(self.put('thr', {'patch': {'T_max': True}})[0], 422)
        self.assertEqual(self.put('thr', {'patch': {'T_max': float('nan')}})[0], 400)                # NaN — не JSON: отказ ещё на разборе запроса (этап 6), документ не затрагивается
        self.assertEqual(self.put('thr', {'patch': {'EVIL': 1}})[0], 422)
        self.assertEqual(self.put('thr', {'patch': {'T_max': 91}}, tok=self.o)[0], 403)
        self.assertEqual(self.put('thr', {'patch': 'x'})[0], 422)

    def test_same_value_does_not_bump_rev_or_publish(self):
        self.put('thr', {'patch': {'I_max': 1300}})
        r1 = self.put('thr', {'patch': {'I_max': 1300}})[1]
        self.assertTrue(r1.get('same'))
        before = self.app.hub.head()
        self.put('thr', {'patch': {'I_max': 1300}})
        self.assertEqual(self.app.hub.head(), before)

    def test_event_reaches_other_tab_not_author(self):
        st, r = self.call('GET', '/events?since=-1', tok=self.o, cid='tabO0001')
        since = r['seq']
        self.assertEqual(self.put('thr', {'patch': {'A_max': 0.9}})[0], 200)
        st, ev = self.call('GET', '/events?since=%d&wait=2' % since, tok=self.o, cid='tabO0001')
        self.assertEqual([e['topic'] for e in ev['events']], ['doc'])
        self.assertEqual(ev['events'][0]['data']['name'], 'thr')
        st, own = self.call('GET', '/events?since=%d&wait=0' % since, tok=self.a, cid='tabA0001')
        self.assertEqual(own['events'], [])                                         # автор своё событие не получает

    def test_plugins_builtin_cannot_carry_code(self):
        st, r = self.put('plugins', {'patch': {'LWIR-BLIZZARD-FILTER': {'on': False, 'params': {'window': 7}}}})
        self.assertEqual(st, 200, r)
        self.assertFalse(r['val']['LWIR-BLIZZARD-FILTER']['on'])
        self.assertEqual(self.put('plugins', {'patch': {'LWIR-BLIZZARD-FILTER': {'on': True, 'code': 'fetch("//evil")'}}})[0], 422)
        self.assertEqual(self.put('plugins', {'patch': {'LWIR-BLIZZARD-FILTER': None}})[0], 422)
        self.assertEqual(self.put('plugins', {'patch': {'x': {'on': True}}})[0], 422)               # id короче 2
        self.assertEqual(self.put('plugins', {'patch': {'MY-GUARD': {'on': True, 'lang': 'js', 'code': 'x' * 200000}}})[0], 422)
        self.assertEqual(self.put('plugins', {'patch': {'MY-GUARD': {'on': True, 'files': [{'path': '../etc/passwd', 'text': ''}]}}})[0], 422)
        st, r = self.put('plugins', {'patch': {'MY-GUARD': {'on': True, 'lang': 'js', 'code': 'self.onmessage=()=>{}', 'params': {'k': 1}}}})
        self.assertEqual(st, 200, r)
        self.assertFalse(r['val']['MY-GUARD']['builtin'])
        self.assertEqual(self.put('plugins', {'patch': {'MY-GUARD': None}})[0], 200)
        self.assertEqual(self.put('plugins', {'patch': {'MY-GUARD': {'on': True}}}, tok=self.o)[0], 403)

    def test_sensors_and_limits(self):
        rec = {'addr': '0x5A', 'model': 'MLX90614', 'role': 'ir', 'nodes': ['joint'], 'sensor': 'MLX90614-IR-01', 'formula': 'f_ir', 'src': 'demo', 'by': 'x'}
        st, r = self.put('sensors', {'patch': {'0x5A': rec}})
        self.assertEqual(st, 200, r)
        self.assertEqual(self.put('sensors', {'patch': {'0x5Z': rec}})[0], 422)
        self.assertEqual(self.put('sensors', {'patch': {'0x5A': dict(rec, addr='0x40')}})[0], 422)
        self.assertEqual(self.put('sensors', {'patch': {'0x5A': dict(rec, nodes=[])}})[0], 422)
        self.assertEqual(self.put('sensors', {'patch': {'0x5A': rec}}, tok=self.o)[0], 403)

    def test_pinncal_range_and_replace(self):
        good = {'v': 1, 'vals': {'Rth': 7.2, 'h1': 3.9, 'kirTol': 6}, 'meta': {'by': 'x', 'src': 'file', 'records': 100}}
        st, r = self.put('pinncal', {'val': good})
        self.assertEqual(st, 200, r)
        self.assertEqual(r['val']['vals']['Rth'], 7.2)
        self.assertEqual(self.put('pinncal', {'val': dict(good, vals={'Rth': 99, 'h1': 1, 'kirTol': 1})})[0], 422)
        self.assertEqual(self.put('pinncal', {'val': {'vals': {}}})[0], 422)
        self.assertEqual(self.put('pinncal', {'val': good}, tok=self.o)[0], 403)

    def test_polar_admin_only_and_dates(self):
        ok = {'enabled': True, 'yearly': True, 'from': '12-02', 'to': '01-11'}
        st, r = self.put('polar', {'val': ok})
        self.assertEqual(st, 200, r)
        self.assertEqual(self.put('polar', {'val': ok}, tok=self.o)[0], 403)
        self.assertEqual(self.put('polar', {'val': dict(ok, **{'from': '13-02'})})[0], 422)
        self.assertEqual(self.put('polar', {'val': dict(ok, **{'to': '02-30'})})[0], 422)
        self.assertEqual(self.put('polar', {'val': {'enabled': True, 'yearly': False, 'from': '2027-01-11', 'to': '2026-12-02'}})[0], 422)
        self.assertEqual(self.put('polar', {'val': {'enabled': True, 'yearly': False, 'from': '2026-12-02', 'to': '2027-01-11'}})[0], 200)

    def test_settings_are_per_account_and_validated(self):
        st, r = self.put('settings', {'patch': {'lang': 'en', 'theme': 'light', 'polar': True, 'junk': 1}}, acct=True)
        self.assertEqual(st, 200, r)
        self.assertEqual(r['val'], {'lang': 'en', 'theme': 'light'})                # polar и неизвестные ключи отброшены
        self.assertEqual(self.put('settings', {'patch': {'lang': 'xx'}}, acct=True)[0], 422)
        self.assertEqual(self.put('settings', {'patch': {'tele': 7}}, acct=True)[0], 422)
        self.assertEqual(self.put('settings', {'patch': {'anim': 'yes'}}, acct=True)[0], 422)
        self.assertEqual(self.put('settings', {'patch': {'accent': 'red'}}, acct=True)[0], 422)
        st, r = self.put('settings', {'patch': {'accent': '#AABBCC', 'tele': 10, 'fps': 30, 'mode': 'engineer', 'tour': True}}, acct=True)
        self.assertEqual(st, 200, r)
        mine = self.call('GET', '/state', tok=self.a)[1]['acct']['settings']['val']
        self.assertEqual(mine['lang'], 'en')
        theirs = self.call('GET', '/state', tok=self.o)[1]['acct'].get('settings')
        self.assertTrue(theirs is None or theirs['val'].get('lang') != 'en')          # чужие настройки не видны
        st, ev = self.call('GET', '/events?since=-1', tok=self.o, cid='tabO0001')
        since = ev['seq']
        self.put('settings', {'patch': {'theme': 'dark'}}, acct=True)
        st, ev = self.call('GET', '/events?since=%d&wait=0' % since, tok=self.o, cid='tabO0001')
        self.assertEqual(ev['events'], [])                                            # событие настроек только своему аккаунту

    def test_mode_can_be_unset_by_null(self):
        self.assertEqual(self.put('settings', {'patch': {'mode': 'glance'}}, acct=True)[1]['val']['mode'], 'glance')
        st, r = self.put('settings', {'patch': {'mode': None}}, acct=True)
        self.assertEqual(st, 200, r)
        self.assertNotIn('mode', r['val'])                                            # None в слиянии = поле удалено: «не выбран», режим по умолчанию зависит от роли
        self.assertEqual(self.put('settings', {'patch': {'mode': 'expert'}}, acct=True)[0], 422)
        self.assertEqual(self.put('settings', {'patch': {'lang': None}}, acct=True)[0], 422)   # None разрешён только для mode и accent

    def test_health_publishes_polar_schedule_without_a_session(self):
        self.assertIsNone(self.call('GET', '/health')[1]['polar'])
        ok = {'enabled': True, 'yearly': True, 'from': '11-30', 'to': '01-13'}
        self.put('polar', {'val': ok})
        pub = self.call('GET', '/health')[1]['polar']
        self.assertEqual((pub['from'], pub['to'], pub['enabled']), ('11-30', '01-13', True))   # экран входа видит расписание, но не права и не настройки

    def test_settings_sync_between_two_tabs_of_one_account(self):
        a2 = self.login('eng.rza', 'admin123', cid='tabA0002')['token']
        since = self.call('GET', '/events?since=-1', tok=a2, cid='tabA0002')[1]['seq']
        self.put('settings', {'patch': {'bg': 'mesh'}}, acct=True)
        st, ev = self.call('GET', '/events?since=%d&wait=2' % since, tok=a2, cid='tabA0002')
        self.assertEqual(ev['events'][0]['topic'], 'acct')
        self.assertEqual(ev['events'][0]['data']['val']['bg'], 'mesh')

    def test_layout_normalised(self):
        big = {('n%d' % i): [i, i, 1] for i in range(100)}
        big['bad id!'] = [1, 2]
        big['nan'] = ['x', 1]
        st, r = self.put('layout', {'val': {'map': big}}, acct=True)
        self.assertEqual(st, 200, r)
        self.assertEqual(len(r['val']['map']), 64)
        self.assertNotIn('bad id!', r['val']['map'])
        self.assertEqual(self.put('layout', {'val': 'x'}, acct=True)[0], 422)

    def test_unknown_doc_and_kind_mismatch(self):
        self.assertEqual(self.put('nothing', {'val': 1})[0], 404)
        self.assertEqual(self.put('settings', {'patch': {'lang': 'en'}})[0], 404)           # settings — только через /acct
        self.assertEqual(self.put('thr', {'patch': {'T_max': 90}}, acct=True)[0], 404)

    def test_plant_anchor_only_from_leader(self):
        anchor = {'v': 1, 'ts': 1, 's': {'a': 1}}
        self.assertEqual(self.put('plant', {'val': anchor})[0], 403)
        self.assertTrue(self.call('POST', '/lead/plant', {'pr': 1}, tok=self.a, cid='tabA0001')[1]['you'])
        self.assertEqual(self.put('plant', {'val': anchor})[0], 200)
        self.assertEqual(self.put('plant', {'val': {'v': 2}})[0], 422)
        self.call('DELETE', '/lead/plant', tok=self.a, cid='tabA0001')


class TestAudit(ServerCase):
    def setUp(self):
        self.app.hub.leases.clear()
        self.a = self.admin('tabA0001')
        self.o = self.oper('tabO0001')

    def add(self, tok, **e):
        base = {'cat': 'THRESHOLD', 'k': 'ev.setpoint', 'p': {'name': 'U_min'}, 'node': 'LTO-BAT-BUF', 'old': '198 V', 'nw': '199 V'}
        base.update(e)
        return self.call('POST', '/audit', base, tok=tok)

    def test_author_comes_from_session_not_from_client(self):
        st, r = self.add(self.a, user='Эксперт Жюри', userId='1073821', role='jury', uid='x')
        self.assertEqual(st, 200, r)
        e = r['entry']
        self.assertEqual((e['userId'], e['user'], e['role']), ('1073819', 'Левицкий А.Р.', 'admin'))
        self.assertRegex(e['id'], r'^TX-\d+$')

    def test_sequential_ids_and_server_time(self):
        e1 = self.add(self.a, ts=1)[1]['entry']
        e2 = self.add(self.a)[1]['entry']
        self.assertEqual(int(e2['id'][3:]), int(e1['id'][3:]) + 1)
        self.assertGreater(e1['ts'], 1.7e12)                                         # клиентское ts игнорируется

    def test_category_permissions(self):
        self.assertEqual(self.add(self.o)[0], 403)                                   # THRESHOLD без CAN_EDIT_PINN
        self.assertEqual(self.add(self.o, cat='PLUGIN', k='ev.plugin.on')[0], 403)
        self.assertEqual(self.add(self.o, cat='RBAC', k='ev.rbac.on')[0], 403)
        self.assertEqual(self.add(self.a, cat='AUTH', k='ev.login')[1]['reason'], 'SERVER_ONLY')
        self.assertEqual(self.add(self.a, cat='PWD_RESET', k='ev.pwd.ok')[0], 403)
        self.assertEqual(self.add(self.a, cat='NOPE')[1]['reason'], 'CAT')
        self.assertEqual(self.add(self.a, k='bad key')[1]['reason'], 'KEY')
        self.assertEqual(self.add(self.o, cat='PINN', k='ev.demo')[0], 200)

    def test_system_author_only_for_leader_or_security(self):
        e = self.add(self.o, cat='PINN', k='ev.spoof', sys=True)[1]['entry']
        self.assertEqual(e['user'], 'Соколов И.В.')                                  # не ведущий: «PINN-Core» подделать нельзя
        e = self.add(self.o, cat='SECURITY', k='ev.sec.tamper', sys=True)[1]['entry']
        self.assertEqual(e['user'], 'PINN-Core')
        self.call('POST', '/lead/plant', {'pr': 1}, tok=self.o, cid='tabO0001')
        e = self.add(self.o, cat='PINN', k='ev.spoof', sys=True)[1]['entry']
        self.assertEqual((e['user'], e['role']), ('PINN-Core', 'system'))
        e = self.add(self.o, cat='RBAC', k='ev.rbac.on', sys=True)
        self.assertEqual(e[0], 403)                                                  # sys не обходит проверку права
        self.call('DELETE', '/lead/plant', tok=self.o, cid='tabO0001')

    def test_storm_summary_is_a_system_entry_in_every_event_category(self):
        # клиентский ограничитель «шторма» событий пишет ОДНУ сводную запись «повторы свёрнуты: N» в категории свёрнутого события — ведущая вкладка может сделать это от имени системы
        self.call('POST', '/lead/plant', {'pr': 1}, tok=self.o, cid='tabO0001')
        for cat in ('PINN', 'RELAY', 'SENSOR', 'PLUGIN'):
            st, r = self.add(self.o, cat=cat, k='ev.storm', sys=True, p={'n': 7}, node='X-1', old='', nw='×7')
            self.assertEqual(st, 200, (cat, r))
            self.assertEqual((r['entry']['user'], r['entry']['role']), ('PINN-Core', 'system'), cat)
        self.call('DELETE', '/lead/plant', tok=self.o, cid='tabO0001')
        st, r = self.add(self.o, cat='PLUGIN', k='ev.storm', sys=True)
        self.assertEqual(st, 403, r)                                                 # ведомая вкладка «системой» не назовётся, а право на категорию «Плагины» у оператора нет

    def test_lid_is_idempotent(self):
        e1 = self.add(self.a, lid='abc123')[1]
        e2 = self.add(self.a, lid='abc123')[1]
        self.assertEqual(e1['entry']['id'], e2['entry']['id'])
        self.assertFalse(e2['fresh'])

    def test_rollback_once_and_permission(self):
        undo = {'kind': 'setpoint', 'data': {'key': 'U_min', 'value': 198}}
        tx = self.add(self.a, undo=undo)[1]['entry']['id']
        self.assertEqual(self.call('POST', '/audit/%s/rollback' % tx, tok=self.o)[0], 403)
        st, r = self.call('POST', '/audit/%s/rollback' % tx, tok=self.a)
        self.assertEqual((st, r['entry']['rb']), (200, True))
        st, r = self.call('POST', '/audit/%s/rollback' % tx, tok=self.a)
        self.assertEqual((st, r['reason']), (409, 'DONE'))
        tx2 = self.add(self.a)[1]['entry']['id']
        self.assertEqual(self.call('POST', '/audit/%s/rollback' % tx2, tok=self.a)[1]['reason'], 'NO_UNDO')
        self.assertEqual(self.call('POST', '/audit/TX-999999/rollback', tok=self.a)[0], 404)

    def test_payload_limits_and_rate(self):
        st, r = self.add(self.a, p={'a' * 30: 1})
        self.assertEqual(st, 422)
        st, r = self.add(self.a, p={'k': 'x' * 5000})
        self.assertEqual(r['entry']['p']['k'], 'x' * 200)
        st, r = self.add(self.a, undo={'kind': 'k', 'data': {'x': 'y' * 5000}})
        self.assertEqual(st, 422)
        t = self.admin('tabR0001')
        codes = [self.add(t, cat='PINN', k='ev.demo')[0] for _ in range(60)]
        self.assertIn(429, codes)

    def test_all_devices_see_the_same_log(self):
        self.add(self.a)
        other = self.login('eng.rza', 'admin123', cid='tabP0001')['token']
        a = self.call('GET', '/state', tok=self.a)[1]['audit']
        b = self.call('GET', '/state', tok=other)[1]['audit']
        self.assertEqual(a['total'], b['total'])
        self.assertEqual([e['id'] for e in a['items']], [e['id'] for e in b['items']])
        self.assertEqual(len(a['items']), min(a['total'], 500))

    def test_login_and_logout_written_by_server(self):
        r = self.login('disp.smena', 'operator123', cid='tabL0001')
        items = self.call('GET', '/audit?limit=5', tok=self.a)[1]['items']
        mine = [e for e in items if e['cat'] == 'AUTH' and e['userId'] == OPER and e['k'] == 'ev.login']
        self.assertTrue(mine)
        self.assertEqual(mine[0]['nw'], 'password')
        self.call('POST', '/auth/logout', tok=r['token'])
        items = self.call('GET', '/audit?limit=3', tok=self.a)[1]['items']
        self.assertTrue(any(e['k'] == 'ev.logout' and e['userId'] == OPER for e in items))


if __name__ == '__main__':
    unittest.main()


class TestDirectory(ServerCase):
    def test_directory_is_public_fields_only_and_needs_a_session(self):
        self.assertEqual(self.call('GET', '/directory')[0], 401)
        st, r = self.call('GET', '/directory', tok=self.jury())
        self.assertEqual(st, 200)
        self.assertEqual(len(r['users']), 3)
        for u in r['users']:
            self.assertEqual(sorted(u.keys()), ['code', 'fio', 'id', 'role', 'roleLabel'])
