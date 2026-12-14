# -*- coding: utf-8 -*-
"""Общие помощники серверных тестов: настоящий HTTP-сервер на свободном порту, временная база, тонкий клиент."""
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from abai import config                      # noqa: E402
from abai.app import App                     # noqa: E402
from abai.httpd import serve_in_thread       # noqa: E402

PREFIX = '/api/v1'
_dev = [0]


def new_dev():
    _dev[0] += 1
    return 'dev%06d' % _dev[0]


class ServerCase(unittest.TestCase):
    DEMO = True
    OVERRIDES = {}

    cids = {}

    @classmethod
    def setUpClass(cls):
        cls.cids = {}
        cls.dir = tempfile.mkdtemp(prefix='abai-test-')
        ov = {'data_dir': cls.dir, 'demo': cls.DEMO, 'lead_ttl_s': 1.0, 'backup': {'enabled': False}}
        ov.update(cls.OVERRIDES)
        cls.cfg = config.load(None, ov, env={})
        cls.app = App(cls.cfg)
        cls.srv, cls.base = serve_in_thread(cls.app)
        cls.host, cls.port = '127.0.0.1', cls.srv.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.app.hub.close()
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.app.close()
        shutil.rmtree(cls.dir, ignore_errors=True)

    # ------------------------------------------------------------------
    def call(self, method, path, body=None, tok=None, cid=None, headers=None, raw=None, prefix=PREFIX, timeout=40):
        if cid is None:
            cid = self.cids.get(tok, 'tab00001')
        c = http.client.HTTPConnection(self.host, self.port, timeout=timeout)
        h = dict(headers or {})
        if tok:
            h['Authorization'] = 'Bearer ' + tok
        if cid:
            h['X-ABAI-Client'] = cid
        data = raw
        if body is not None and raw is None:
            data = json.dumps(body).encode('utf-8')
            h['Content-Type'] = 'application/json'
        if method in ('POST', 'PUT', 'PATCH', 'DELETE') and data is None:
            data = b'{}'
            h['Content-Type'] = 'application/json'
        try:
            c.request(method, prefix + path, body=data, headers=h)
            r = c.getresponse()
            txt = r.read().decode('utf-8', 'replace')
            try:
                j = json.loads(txt)
            except ValueError:
                j = {'_raw': txt}
            j['_headers'] = {k.lower(): v for k, v in r.getheaders()}
            return r.status, j
        finally:
            c.close()

    def login(self, login='eng.rza', pw='admin123', dev=None, cid='tab00001'):
        st, r = self.call('POST', '/auth/login', {'login': login, 'password': pw, 'device': {'id': dev or new_dev(), 'name': ''}}, cid=cid)
        self.assertEqual(st, 200, r)
        self.cids[r['token']] = cid
        return r

    def admin(self, cid='tab00001'):
        return self.login('eng.rza', 'admin123', cid=cid)['token']

    def oper(self, cid='tab00002'):
        return self.login('disp.smena', 'operator123', cid=cid)['token']

    def jury(self, cid='tab00003'):
        return self.login('jury.qr', 'jury123', cid=cid)['token']

    def grant(self, admin_tok, uid, perm, value=True):
        st, r = self.call('PUT', '/rbac/%s/%s' % (uid, perm), {'value': value}, tok=admin_tok)
        self.assertEqual(st, 200, r)

    def in_thread(self, fn):
        out = {}

        def run():
            out['r'] = fn()
        t = threading.Thread(target=run, daemon=True)
        t.start()
        return t, out
