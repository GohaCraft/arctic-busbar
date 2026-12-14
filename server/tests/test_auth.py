# -*- coding: utf-8 -*-
import time
import unittest

from tests.helpers import ServerCase, new_dev

OPER, ADMIN_ID = '1073820', '1073819'


class TestLogin(ServerCase):
    def test_health_open(self):
        st, r = self.call('GET', '/health', tok=None)
        self.assertEqual(st, 200)
        self.assertTrue(r['ok'] and r['demo'])
        self.assertIn('time', r)

    def test_login_ok_and_shape(self):
        r = self.login()
        self.assertEqual(r['user']['login'], 'eng.rza')
        self.assertEqual(r['user']['role'], 'admin')
        self.assertTrue(all(r['user']['perms'].values()))
        self.assertTrue(r['token'].startswith('abt1.') and len(r['token']) > 40)
        self.assertGreater(r['exp'], r['iat'])

    def test_same_reason_for_unknown_and_wrong_password(self):
        d = new_dev()
        a = self.call('POST', '/auth/login', {'login': 'nobody', 'password': 'x1', 'device': {'id': d}})
        b = self.call('POST', '/auth/login', {'login': 'eng.rza', 'password': 'wrong', 'device': {'id': d}})
        self.assertEqual(a[0], 401)
        self.assertEqual(b[0], 401)
        self.assertEqual(a[1]['reason'], 'BAD_CREDENTIALS')
        self.assertEqual(b[1]['reason'], 'BAD_CREDENTIALS')

    def test_empty_fields(self):
        st, r = self.call('POST', '/auth/login', {'login': '', 'password': ''})
        self.assertEqual((st, r['reason']), (400, 'EMPTY'))

    def test_login_by_code_and_fio(self):
        for q in ('1073819', 'Левицкий А.Р.', 'ENG.RZA', 'eng rza'):
            st, r = self.call('POST', '/auth/login', {'login': q, 'password': 'admin123', 'device': {'id': new_dev()}})
            self.assertEqual(st, 200, q)

    def test_lockout_per_device_then_other_device_free(self):
        d = new_dev()
        for i in range(5):
            st, r = self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': 'bad%d' % i, 'device': {'id': d}})
            self.assertEqual(st, 401)
        st, r = self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': 'operator123', 'device': {'id': d}})
        self.assertEqual((st, r['reason']), (429, 'LOCKED'))
        self.assertGreater(r['retryMs'], 20000)
        st, r = self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': 'operator123', 'device': {'id': new_dev()}})
        self.assertEqual(st, 200)

    def test_lockout_cannot_be_bypassed_by_rotating_device_ids(self):
        ok = 0
        for i in range(30):
            st, r = self.call('POST', '/auth/login', {'login': 'jury.qr', 'password': 'bad', 'device': {'id': new_dev()}})
            ok += st == 401
        st, r = self.call('POST', '/auth/login', {'login': 'jury.qr', 'password': 'jury123', 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (429, 'LOCKED'))
        self.app.guard.reset()

    def test_wrong_password_never_returns_token(self):
        st, r = self.call('POST', '/auth/login', {'login': 'eng.rza', 'password': 'admin124', 'device': {'id': new_dev()}})
        self.assertNotIn('token', r)


class TestTokens(ServerCase):
    def test_no_token_and_garbage(self):
        self.assertEqual(self.call('GET', '/me')[0], 401)
        for t in ('abt1.', 'abt1.' + 'A' * 43, 'x' * 500, "abt1.' OR 1=1 --", 'Bearer'):
            st, r = self.call('GET', '/me', tok=t)
            self.assertEqual(st, 401, t)

    def test_me_and_logout_revokes(self):
        tok = self.login()['token']
        st, r = self.call('GET', '/me', tok=tok)
        self.assertEqual((st, r['user']['id']), (200, ADMIN_ID))
        self.assertEqual(self.call('POST', '/auth/logout', tok=tok)[0], 200)
        st, r = self.call('GET', '/me', tok=tok)
        self.assertEqual((st, r['reason']), (401, 'REVOKED'))

    def test_expired_session(self):
        r = self.login()
        self.app.db.x('UPDATE sessions SET exp=? WHERE sid=?', (time.time() - 5, r['sid']))
        st, j = self.call('GET', '/me', tok=r['token'])
        self.assertEqual((st, j['reason']), (401, 'EXPIRED'))

    def test_token_is_stored_hashed(self):
        r = self.login()
        rows = self.app.db.q('SELECT tok FROM sessions WHERE sid=?', (r['sid'],))
        self.assertNotEqual(rows[0]['tok'], r['token'])
        self.assertEqual(len(rows[0]['tok']), 64)

    def test_rbac_change_applies_at_once_without_relogin(self):
        a, o = self.admin(), self.login('disp.smena', 'operator123')
        self.assertFalse(o['user']['perms']['CAN_EDIT_PINN'])
        st, r = self.call('PUT', '/docs/thr', {'patch': {'T_max': 90}}, tok=o['token'])
        self.assertEqual(st, 403)
        self.grant(a, OPER, 'CAN_EDIT_PINN', True)
        st, r = self.call('PUT', '/docs/thr', {'patch': {'T_max': 90}}, tok=o['token'])
        self.assertEqual(st, 200, r)
        self.grant(a, OPER, 'CAN_EDIT_PINN', False)
        st, r = self.call('PUT', '/docs/thr', {'patch': {'T_max': 91}}, tok=o['token'])
        self.assertEqual(st, 403)

    def test_only_admin_can_set_rbac_and_jury_cannot_get_perms(self):
        o = self.oper()
        st, r = self.call('PUT', '/rbac/%s/CAN_EDIT_PINN' % OPER, {'value': True}, tok=o)
        self.assertEqual(st, 403)
        a = self.admin()
        st, r = self.call('PUT', '/rbac/1073821/CAN_EDIT_PINN', {'value': True}, tok=a)
        self.assertEqual((st, r['reason']), (422, 'BAD_ARGS'))
        st, r = self.call('PUT', '/rbac/%s/CAN_EVIL' % OPER, {'value': True}, tok=a)
        self.assertEqual(st, 422)
        st, r = self.call('PUT', '/rbac/%s/CAN_EDIT_PINN' % OPER, {'value': 'yes'}, tok=a)
        self.assertEqual(st, 422)


class TestQrPin(ServerCase):
    def test_qr_issue_redeem_once(self):
        a = self.admin()
        st, q = self.call('POST', '/auth/qr/issue', tok=a)
        self.assertEqual(st, 200)
        link = 'https://x.github.io/repo/#abai-qr=%s&abai-srv=xx' % q['token']
        st, r = self.call('POST', '/auth/qr/redeem', {'token': link, 'device': {'id': new_dev()}})
        self.assertEqual((st, r['kind'], r['user']['id']), (200, 'personal', ADMIN_ID))
        st, r = self.call('POST', '/auth/qr/redeem', {'token': q['token'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (401, 'USED'))
        self.assertTrue(self.call('GET', '/auth/qr/used?token=' + q['token'], tok=a)[1]['used'])

    def test_qr_revoke_and_foreign_revoke(self):
        a, o = self.admin(), self.oper()
        q = self.call('POST', '/auth/qr/issue', tok=a)[1]
        self.assertFalse(self.call('POST', '/auth/qr/revoke', {'token': q['token']}, tok=o)[1]['ok'])
        self.assertTrue(self.call('POST', '/auth/qr/revoke', {'token': q['token']}, tok=a)[1]['ok'])
        st, r = self.call('POST', '/auth/qr/redeem', {'token': q['token'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (401, 'USED'))

    def test_qr_expired_garbage_legacy(self):
        a = self.admin()
        q = self.call('POST', '/auth/qr/issue', tok=a)[1]
        self.app.db.x('UPDATE tokens SET exp=? WHERE jti=?', (time.time() - 1, q['token'][4:]))
        st, r = self.call('POST', '/auth/qr/redeem', {'token': q['token'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (401, 'EXPIRED'))
        self.assertEqual(self.call('POST', '/auth/qr/redeem', {'token': 'нет токена', 'device': {'id': new_dev()}})[1]['reason'], 'FORMAT')
        self.assertEqual(self.call('POST', '/auth/qr/redeem', {'token': 'https://x/?qr_auth=1&code=123456', 'device': {'id': new_dev()}})[1]['reason'], 'LEGACY')
        st, r = self.call('POST', '/auth/qr/redeem', {'token': 'qr1.' + 'A' * 22, 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (401, 'BAD'))

    def test_pin_personal_and_wrong(self):
        a = self.admin()
        pin = self.call('POST', '/auth/qr/issue', tok=a)[1]['pin']
        st, r = self.call('POST', '/auth/pin/redeem', {'code': pin, 'uid': ADMIN_ID, 'device': {'id': new_dev()}})
        self.assertEqual((st, r['kind']), (200, 'personal'))
        self.assertEqual(self.call('POST', '/auth/pin/redeem', {'code': '000000' if pin != '000000' else '111111', 'uid': ADMIN_ID, 'device': {'id': new_dev()}})[0], 401)
        self.assertEqual(self.call('POST', '/auth/pin/redeem', {'code': '12ab', 'device': {'id': new_dev()}})[0], 401)

    def test_jury_universal_pin_and_rolling_code_in_demo(self):
        st, r = self.call('POST', '/auth/pin/redeem', {'code': '261126', 'device': {'id': new_dev()}})
        self.assertEqual((st, r['kind'], r['user']['role']), (200, 'jury', 'jury'))
        cur = self.call('GET', '/auth/jury/current')[1]
        self.assertEqual(len(cur['code']), 6)
        st, r = self.call('POST', '/auth/pin/redeem', {'code': cur['code'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r['kind']), (200, 'jury'))
        st, r = self.call('POST', '/auth/qr/redeem', {'token': cur['token'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r['kind']), (200, 'jury'))
        bad = cur['token'][:-1] + ('0' if cur['token'][-1] != '0' else '1')               # подпись изменена на один символ
        st, r = self.call('POST', '/auth/qr/redeem', {'token': bad, 'device': {'id': new_dev()}})
        self.assertEqual((st, r['reason']), (401, 'BAD'))
        self.assertEqual(self.call('POST', '/auth/jury/login', {'device': {'id': new_dev()}})[0], 200)

    def test_jury_observer_has_no_privileges(self):
        j = self.jury()
        self.assertEqual(self.call('PUT', '/docs/thr', {'patch': {'T_max': 90}}, tok=j)[0], 403)
        self.assertEqual(self.call('GET', '/users', tok=j)[0], 403)
        self.assertEqual(self.call('POST', '/admin/reset-demo', tok=j)[0], 403)


class TestProdMode(ServerCase):
    DEMO = False

    def test_no_demo_surfaces(self):
        self.assertFalse(self.call('GET', '/health')[1]['demo'])
        self.assertEqual(self.call('GET', '/auth/jury/current')[0], 404)
        self.assertEqual(self.call('POST', '/auth/jury/login', {'device': {'id': new_dev()}})[0], 403)
        st, r = self.call('POST', '/auth/pin/redeem', {'code': '261126', 'device': {'id': new_dev()}})
        self.assertEqual(st, 401)
        a = self.admin()
        self.assertEqual(self.call('POST', '/admin/reset-demo', tok=a)[0], 403)
        self.assertEqual(self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'scenario', 'a': ['heat']}}, tok=a)[0], 409)

    def test_audit_not_seeded_in_prod(self):
        st, r = self.call('GET', '/audit', tok=self.admin())
        self.assertLessEqual(r['total'], 5)


class TestPwdReset(ServerCase):
    def test_full_flow(self):
        st, r = self.call('POST', '/auth/pwd/request', {'query': 'Соколов'})
        self.assertEqual(st, 200, r)
        rid = r['request']['id']
        self.assertEqual(r['request']['status'], 'PENDING')
        self.assertIn('mailto:', r['mailto'])
        st, r2 = self.call('POST', '/auth/pwd/request', {'query': 'disp.smena'})
        self.assertEqual((st, r2['reason']), (429, 'LIMIT'))
        self.assertGreater(r2['remainingMs'], 3600 * 1000)
        self.assertEqual(self.call('GET', '/auth/pwd/status?q=disp.smena')[1]['status'], 'PENDING')
        o = self.oper()
        self.assertEqual(self.call('GET', '/pwd/requests', tok=o)[0], 403)
        a = self.admin()
        self.assertEqual(len(self.call('GET', '/pwd/requests', tok=a)[1]['requests']), 1)
        st, res = self.call('POST', '/pwd/%s/resolve' % rid, {'approve': True}, tok=a)
        self.assertEqual(st, 200)
        tmp = res['tempPassword']
        self.assertTrue(tmp.startswith('Tmp-'))
        self.assertEqual(self.call('GET', '/pwd/%s/temp' % rid, tok=a)[1]['password'], tmp)
        self.assertEqual(self.call('POST', '/pwd/%s/resolve' % rid, {'approve': True}, tok=a)[0], 404)
        self.assertEqual(self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': 'operator123', 'device': {'id': new_dev()}})[0], 401)
        st, lg = self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': tmp, 'device': {'id': new_dev()}})
        self.assertEqual((st, lg['tmpUsed']), (200, rid))
        self.assertEqual(self.call('GET', '/pwd/%s/temp' % rid, tok=a)[1]['password'], '')
        s = self.call('GET', '/auth/pwd/status?q=disp.smena')[1]
        self.assertEqual((s['status'], s['used']), ('APPROVED', True))

    def test_unknown_user_and_audit_written_by_server(self):
        self.assertEqual(self.call('POST', '/auth/pwd/request', {'query': 'призрак'})[0], 404)
        items = self.call('GET', '/audit', tok=self.admin())[1]['items']
        self.assertTrue(any(e['cat'] == 'PWD_RESET' and e['k'] == 'ev.pwd.req' for e in items))


if __name__ == '__main__':
    unittest.main()
