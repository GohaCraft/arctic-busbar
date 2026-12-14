# -*- coding: utf-8 -*-
import json
import os
import socket
import sqlite3
import tempfile
import threading
import time
import unittest

from abai import backup as B
from abai import config
from tests.helpers import ServerCase, new_dev


def raw_http(host, port, data, read=65536, wait=1.0):
    s = socket.create_connection((host, port), timeout=5)
    s.sendall(data)
    s.settimeout(wait)
    out = b''
    try:
        while True:
            b = s.recv(read)
            if not b:
                break
            out += b
            if b'\r\n\r\n' in out:
                break
    except socket.timeout:
        pass
    s.close()
    return out.decode('latin-1')


class TestHttp(ServerCase):
    def test_cors_and_preflight(self):
        st, r = self.call('GET', '/health', headers={'Origin': 'https://user.github.io'})
        self.assertEqual(r['_headers']['access-control-allow-origin'], '*')
        self.assertNotIn('access-control-allow-credentials', r['_headers'])                  # cookie не используются
        self.assertEqual(r['_headers']['cache-control'], 'no-store')
        self.assertEqual(r['_headers']['x-content-type-options'], 'nosniff')
        resp = raw_http(self.host, self.port, b'OPTIONS /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nOrigin: https://a.b\r\nAccess-Control-Request-Method: POST\r\n'
                        b'Access-Control-Request-Headers: authorization,content-type\r\nAccess-Control-Request-Private-Network: true\r\n\r\n')
        self.assertIn('204', resp.split('\r\n')[0])
        low = resp.lower()
        self.assertIn('access-control-allow-headers: authorization', low)
        self.assertIn('access-control-allow-private-network: true', low)

    def test_bad_inputs_never_500(self):
        a = self.admin()
        cases = [
            ('POST', '/auth/login', b'{not json'),
            ('POST', '/auth/login', b'[1,2,3]'),
            ('POST', '/auth/login', b'null'),
            ('POST', '/auth/login', b'"str"'),
            ('POST', '/auth/login', b'\xff\xfe\x00'),
            ('POST', '/auth/login', b'[' * 100000 + b']' * 100000),
            ('POST', '/auth/login', b'{"login": {"a": 1}, "password": [1]}'),
            ('PUT', '/docs/thr', b'{"patch": {"T_max": {"x": 1}}}'),
            ('PUT', '/docs/thr', b'{"patch": [1]}'),
            ('PUT', '/docs/plugins', b'{"patch": {"AB": [1,2]}}'),
            ('PUT', '/docs/plugins', b'{"patch": {"AB": {"params": []}}}'),
            ('PUT', '/docs/sensors', b'{"patch": {"0x5A": "x"}}'),
            ('PUT', '/docs/pinncal', b'{"val": [1]}'),
            ('PUT', '/docs/polar', b'{"val": {"from": 1, "to": 2}}'),
            ('PUT', '/acct/settings', b'{"patch": {"tele": "abc", "fps": [1]}}'),
            ('PUT', '/acct/layout', b'{"val": {"map": {"a": "b", "c": [1], "d": [1e999, 2]}}}'),
            ('POST', '/audit', b'{"cat": ["x"], "k": 5}'),
            ('POST', '/audit', b'{"cat": "PINN", "k": "ev.x", "p": [1], "undo": 5}'),
            ('POST', '/relay', b'{"topic": ["plant"], "msg": 1}'),
            ('POST', '/relay', b'{"topic": "plant", "msg": {"k": ["tick"]}}'),
            ('POST', '/lead/plant', b'{"pr": "x"}'),
            ('PUT', '/rbac/1073820/CAN_EDIT_PINN', b'{"value": [true]}'),
            ('POST', '/pwd/PW-AAAA/resolve', b'{"approve": "yes"}'),
            ('PATCH', '/sessions/current', b'{"name": {"x": 1}}'),
        ]
        for m, p, raw in cases:
            st, r = self.call(m, p, raw=raw, tok=a, headers={'Content-Type': 'application/json'})
            self.assertLess(st, 500, (m, p, raw[:40], st, r))
            self.assertGreaterEqual(st, 200)

    def test_too_big_content_length_refused_early(self):
        resp = raw_http(self.host, self.port, b'POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999\r\nContent-Type: application/json\r\n\r\n')
        self.assertIn('413', resp.split('\r\n')[0])
        resp = raw_http(self.host, self.port, b'POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: -5\r\n\r\n')
        self.assertIn('400', resp.split('\r\n')[0])                                    # этап 6: Content-Length — только цифры; «-5» не длина, а ошибка заголовка (раньше путали с «слишком большим»)
        resp = raw_http(self.host, self.port, b'POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: abc\r\n\r\n')
        self.assertIn('400', resp.split('\r\n')[0])

    def test_methods_and_paths(self):
        self.assertEqual(self.call('DELETE', '/health')[0], 405)
        self.assertEqual(self.call('GET', '/nothing')[0], 404)
        self.assertEqual(self.call('GET', '/')[0], 404)
        self.assertEqual(self.call('GET', '/state/../me')[0], 404)
        self.assertEqual(self.call('GET', '/health', prefix='/api/v2')[0], 404)
        resp = raw_http(self.host, self.port, b'HEAD /api/v1/health HTTP/1.1\r\nHost: x\r\n\r\n')
        self.assertIn('200', resp.split('\r\n')[0])

    def test_sql_injection_and_odd_strings_are_inert(self):
        d = new_dev()
        for q in ("' OR '1'='1", "admin' --", '1; DROP TABLE users', 'eng.rza\x00x', 'A' * 20000):
            st, r = self.call('POST', '/auth/login', {'login': q, 'password': "' OR 1=1 --", 'device': {'id': d}})
            self.assertIn(st, (400, 401, 429), q[:20])
        self.assertEqual(self.app.db.one('SELECT COUNT(*) AS c FROM users')['c'], 3)
        st, r = self.call('GET', "/auth/pwd/status?q=%27%20OR%201%3D1%20--")
        self.assertIn(st, (400, 404, 429))
        self.assertEqual(self.call('GET', "/sessions/x'%20OR%20'1", tok=self.admin())[0], 404)
        self.app.guard.reset()

    def test_parallel_load_keeps_data_consistent(self):
        a = self.admin('tabP0001')
        errs = []

        def work(i):
            try:
                for j in range(8):
                    st, r = self.call('PUT', '/docs/thr', {'patch': {'T_max': 60 + (i * 8 + j) % 50}}, tok=a)
                    if st not in (200, 429):
                        errs.append((st, r))
                    self.call('GET', '/state', tok=a)
            except Exception as e:
                errs.append(e)
        ts = [threading.Thread(target=work, args=(i,)) for i in range(8)]
        [t.start() for t in ts]
        [t.join(60) for t in ts]
        self.assertEqual(errs, [])
        d = self.call('GET', '/state', tok=a)[1]['docs']['thr']
        self.assertTrue(50 <= d['val']['T_max'] <= 120)
        self.assertEqual(d['rev'], self.app.db.one('SELECT rev FROM docs WHERE name=?', ('thr',))['rev'])

    def test_event_flood_is_bounded_and_late_client_is_told_to_resync(self):
        ring = self.app.cfg.events_ring
        a = self.admin('tabF0001')
        since = self.call('GET', '/events?since=-1', tok=self.oper('tabF0002'))[1]['seq']
        for i in range(ring + 50):
            self.app.hub.publish('noise', {'i': i})
        self.assertLessEqual(len(self.app.hub.ring), ring)
        st, r = self.call('GET', '/events?since=%d&wait=0' % since, tok=self.oper('tabF0003'))
        self.assertTrue(r['reset'])

    def test_write_rate_limit(self):
        o = self.oper('tabR0001')
        codes = [self.call('POST', '/lead/plant', {'pr': 0}, tok=o)[0] for _ in range(160)]
        self.assertIn(429, codes)

    def test_reset_demo_wipes_production_not_settings(self):
        a = self.admin('tabD0001')
        self.call('PUT', '/docs/thr', {'patch': {'T_max': 77}}, tok=a)
        self.call('PUT', '/acct/settings', {'patch': {'lang': 'kk'}}, tok=a)
        self.call('PUT', '/rbac/1073820/CAN_EDIT_PINN', {'value': True}, tok=a)
        self.assertEqual(self.call('POST', '/admin/reset-demo', tok=a)[0], 200)
        st = self.call('GET', '/state', tok=a)[1]
        self.assertNotIn('thr', st['docs'])
        self.assertEqual(st['acct']['settings']['val']['lang'], 'kk')
        self.assertFalse(self.login('disp.smena', 'operator123')['user']['perms']['CAN_EDIT_PINN'])
        self.assertTrue(any(e['k'] == 'ev.cfg.reset' for e in st['audit']['items']))


class TestStatic(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        for p, t in (('index.html', '<h1>ok</h1>'), ('scripts/core/a.js', 'var a=1'), ('styles/app/s.css', 'a{}'), ('secret.txt', 'SECRET'), ('server/data/abai.db', 'DB'), ('.env', 'K=1')):
            full = os.path.join(self.root, p)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'w') as fh:
                fh.write(t)
        self.data = tempfile.mkdtemp()
        from abai.app import App
        from abai.httpd import serve_in_thread
        self.app = App(config.load(None, {'data_dir': self.data, 'static_dir': self.root, 'backup': {'enabled': False}}, env={}))
        self.srv, self.base = serve_in_thread(self.app)
        self.port = self.srv.server_address[1]

    def tearDown(self):
        self.app.hub.close()
        self.srv.shutdown()
        self.srv.server_close()
        self.app.close()

    def get(self, path):
        r = raw_http('127.0.0.1', self.port, ('GET %s HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n' % path).encode(), wait=0.8)
        return r.split('\r\n')[0], r

    def test_whitelist_only(self):
        self.assertIn('200', self.get('/')[0])
        self.assertIn('200', self.get('/index.html')[0])
        self.assertIn('200', self.get('/scripts/core/a.js')[0])
        self.assertIn('text/javascript', self.get('/scripts/core/a.js')[1])
        self.assertIn('200', self.get('/styles/app/s.css')[0])
        for p in ('/secret.txt', '/server/data/abai.db', '/.env', '/../secret.txt', '/%2e%2e/secret.txt', '/scripts/../secret.txt', '/scripts/%2e%2e/secret.txt',
                  '/scripts/core/', '/scripts//core/a.js/../../../secret.txt', '/index.html%00.js', '/%2fetc%2fpasswd', '/scripts/core/..%2f..%2fsecret.txt'):
            self.assertIn('404', self.get(p)[0], p)

    def test_api_still_works_next_to_static(self):
        r = raw_http('127.0.0.1', self.port, b'GET /api/v1/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
        self.assertIn('200', r.split('\r\n')[0])


class TestBackup(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.mkdtemp()
        from abai.app import App
        self.cfg = config.load(None, {'data_dir': self.data, 'backup': {'keep': 3, 'interval_h': 24}}, env={})
        self.app = App(self.cfg)

    def tearDown(self):
        self.app.close()

    def test_run_once_prune_and_audit(self):
        for _ in range(5):
            B_path = self.app.backup.run_once()
            time.sleep(1.05)
        files = self.app.backup.list()
        self.assertEqual(len(files), 3)
        con = sqlite3.connect(os.path.join(self.cfg.backup.dir, files[0]['name']))
        self.assertGreater(con.execute('SELECT COUNT(*) FROM audit').fetchone()[0], 20)
        con.close()
        self.assertTrue(any(e['k'] == 'ev.cfg.autobackup' for e in self.app.audit.list()))
        self.assertGreater(self.app.backup.due_in(), 23 * 3600)

    def test_interval_comes_from_config_and_env(self):
        self.assertEqual(self.cfg.backup.interval_h, 24)
        c = config.load(None, {'data_dir': self.data}, env={'ABAI_BACKUP_INTERVAL_H': '6', 'ABAI_PORT': '9999', 'ABAI_DEMO': '0'})
        self.assertEqual((c.backup.interval_h, c.port, c.demo), (6.0, 9999, False))

    def test_due_after_interval(self):
        self.app.db.set_meta('last_backup', str(time.time() - 25 * 3600))
        self.assertEqual(self.app.backup.due_in(), 0)

    def test_git_export_has_no_secrets(self):
        out = os.path.join(self.data, 'exp.json')
        self.app.backup.export_json(out)
        with open(out, encoding='utf-8') as fh:
            text = fh.read()
        self.assertNotIn('pbkdf2', text)
        self.assertNotIn('secret', json.loads(text).keys())
        self.assertIn('audit', json.loads(text))

    def test_restore_settings_only_keeps_production(self):
        dbp = os.path.join(self.data, 'abai.db')
        self.app.db.x("INSERT INTO acct_docs(uid,name,rev,val,ts) VALUES('1073819','settings',1,'{\"lang\":\"en\"}',1)")
        snap = self.app.backup.run_once()
        self.app.db.x("UPDATE acct_docs SET val='{\"lang\":\"zh\"}' WHERE uid='1073819'")
        self.app.db.x("DELETE FROM audit WHERE n > 104195")
        done = B.restore(dbp, snap, 'settings')
        self.assertEqual(done, ['acct_docs'])
        con = sqlite3.connect(dbp)
        self.assertEqual(json.loads(con.execute("SELECT val FROM acct_docs WHERE uid='1073819'").fetchone()[0])['lang'], 'en')
        self.assertLess(con.execute('SELECT COUNT(*) FROM audit').fetchone()[0], 30)          # журнал не откатывался
        con.close()


if __name__ == '__main__':
    unittest.main()
