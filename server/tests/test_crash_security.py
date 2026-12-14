# -*- coding: utf-8 -*-
"""КРАШ-ТЕСТЫ НА ВЗЛОМ (этап 6, п. 21). Каждый тест — это ПОПЫТКА АТАКИ на настоящий HTTP-сервер: обойти вход, подделать токен, поднять себе права, подменить автора
журнала, отравить документы и события числами NaN/Infinity, спрятать запрос внутри чужого, завалить сервер соединениями. Ожидание одно: сервер отвечает отказом
(4xx) и продолжает работать; ответ 500, зависание и данные, испорченные для остальных устройств, — провал теста.
Запуск:  cd server && python3 -W error::ResourceWarning -m unittest tests.test_crash_security"""
import json
import os
import random
import re
import shutil
import socket
import tempfile
import time
import unittest
import urllib.parse

from abai import api
from tests.helpers import ServerCase, new_dev

HOST_HDR = 'Host: 127.0.0.1\r\n'


def strict(txt):
    """Разбор JSON так, как его разбирает браузер: NaN / Infinity — ошибка."""
    def bad(c):
        raise ValueError(c)
    return json.loads(txt, parse_constant=bad)


class Raw:
    """Запрос «как есть» через сокет: тест сам решает, что отправить и сколько ждать."""

    @staticmethod
    def talk(host, port, data, wait=3.0, read_all=True):
        s = socket.create_connection((host, port), timeout=wait)
        out = b''
        try:
            try:
                s.sendall(data)
            except (BrokenPipeError, ConnectionResetError):                  # сервер уже ответил отказом и закрыл соединение — ответ всё равно читаем
                pass
            end = time.time() + wait
            while time.time() < end:
                s.settimeout(max(0.05, end - time.time()))
                try:
                    b = s.recv(65536)
                except socket.timeout:
                    break
                except ConnectionResetError:
                    break
                if not b:
                    break
                out += b
                if not read_all:
                    break
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            s.close()
        return out


def statuses(blob):
    return [int(m) for m in re.findall(rb'HTTP/1\.[01] (\d{3})', blob)]


class Base(ServerCase):
    def alive(self):
        st, r = self.call('GET', '/health')
        self.assertEqual(st, 200, 'сервер перестал отвечать после атаки')
        return r

    def raw(self, data, **kw):
        return Raw.talk(self.host, self.port, data, **kw)

    def become_leader(self, tok, pr=3):
        """Ведущий — именно эта сессия: прошлые тесты класса могли оставить аренду другой сессии с тем же идентификатором вкладки."""
        with self.app.hub.lead_lock:
            self.app.hub.leases.clear()
        st, r = self.call('POST', '/lead/plant', {'pr': pr}, tok=tok)
        self.assertEqual((st, r.get('you')), (200, True), r)

    def me(self, tok):
        return self.call('GET', '/me', tok=tok)[1]['user']


# ======================================================================================= 1. РАЗБОР ЗАПРОСА И JSON
class CrashFraming(Base):
    def test_nan_infinity_and_overflow_numbers_are_refused(self):
        """Python принимает NaN / Infinity / 1e999, а браузер такой JSON не прочтёт: одно такое число в документе ломало бы все устройства сразу."""
        a = self.admin()
        for lit in ('NaN', 'Infinity', '-Infinity', '1e999', '-1e999'):
            cases = [('PUT', '/docs/thr', '{"patch":{"U_min":%s}}' % lit), ('PUT', '/acct/settings', '{"patch":{"tele":%s}}' % lit), ('PUT', '/docs/pinncal', '{"val":{"k":%s}}' % lit),
                     ('POST', '/audit', '{"cat":"CONFIG","k":"ev.cfg.x","p":{"a":%s}}' % lit), ('POST', '/lead/plant', '{"pr":%s}' % lit),
                     ('POST', '/relay', '{"topic":"plant","msg":{"k":"tick","s":{"T":%s}}}' % lit)]
            for m, p, body in cases:
                st, r = self.call(m, p, raw=body.encode(), headers={'Content-Type': 'application/json'}, tok=a)
                self.assertEqual((st, r.get('reason')), (400, 'JSON'), '%s %s с %s принят: %s' % (m, p, lit, r))
        st, r = self.call('GET', '/state', tok=a)
        self.assertEqual(st, 200)
        strict(json.dumps({k: v for k, v in r.items() if k != '_headers'}))
        self.alive()

    def test_deeply_nested_json_is_a_400_not_a_crash(self):
        a = self.admin()
        bomb = b'[' * 150000 + b']' * 150000
        for m, p in (('PUT', '/docs/thr'), ('POST', '/audit'), ('POST', '/relay'), ('POST', '/auth/login')):
            st, r = self.call(m, p, raw=bomb, tok=a if p != '/auth/login' else None)
            self.assertIn(st, (400, 413), (m, p, st, r))
        self.alive()

    def test_chunked_body_cannot_smuggle_a_second_request(self):
        """Transfer-Encoding: chunked не поддерживается, а если его молча проигнорировать, «тело» разберётся как СЛЕДУЮЩИЙ запрос (рассинхронизация, как у обратных прокси)."""
        smuggled = b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + b'\r\n'
        body = ('%x\r\n' % len(smuggled)).encode() + smuggled + b'\r\n0\r\n\r\n'
        req = b'POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR.encode() + b'Transfer-Encoding: chunked\r\nContent-Type: application/json\r\n\r\n' + body
        out = self.raw(req, wait=2.0)
        got = statuses(out)
        self.assertEqual(len(got), 1, 'ответов больше одного — тело chunked разобрано как второй запрос: %r' % out[:300])
        self.assertIn(got[0], (400, 411, 501))
        self.alive()

    def test_conflicting_or_malformed_content_length(self):
        for cl in ('-1', 'abc', '1e3', '5, 5', '+5', ' 5', '1_0', '0x10', '99999999999999999999', '٥'):
            req = ('POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR + 'Content-Length: %s\r\nContent-Type: application/json\r\n\r\n{"a":1}' % cl).encode('utf-8')
            out = self.raw(req, wait=1.5)
            got = statuses(out)
            self.assertTrue(got and got[0] in (400, 411, 413), 'Content-Length %r → %r' % (cl, out[:120]))
        two = b'POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR.encode() + b'Content-Length: 7\r\nContent-Length: 70\r\n\r\n{"a":1}'
        out = self.raw(two, wait=1.5)
        self.assertTrue(statuses(out) and statuses(out)[0] in (400, 411), 'два разных Content-Length приняты: %r' % out[:120])
        self.alive()

    def test_header_flood_giant_header_and_garbage_request_line(self):
        flood = b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + b''.join(b'X-F%d: 1\r\n' % i for i in range(5000)) + b'\r\n'
        self.assertIn((statuses(self.raw(flood, wait=2.0)) or [0])[0], (400, 431, 0))
        giant = b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + b'X-Big: ' + b'a' * 70000 + b'\r\n\r\n'
        self.assertIn((statuses(self.raw(giant, wait=2.0)) or [0])[0], (400, 431, 0))
        for junk in (b'\x00\x01\x02\xff\xfe garbage\r\n\r\n', b'GET\r\n\r\n', b'GET / HTTP/9.9\r\n\r\n', b'\r\n\r\n\r\n', b'A' * 100000 + b'\r\n\r\n', b'GET /' + b'a' * 70000 + b' HTTP/1.1\r\n\r\n'):
            out = self.raw(junk, wait=1.2)
            self.assertTrue(not statuses(out) or statuses(out)[0] in (400, 414, 431, 505), (junk[:30], out[:100]))
        self.alive()

    def test_odd_methods_and_paths_never_succeed(self):
        for m in ('TRACE', 'CONNECT', 'PROPFIND', 'PURGE', 'FOO'):
            out = self.raw(('%s /api/v1/me HTTP/1.1\r\n' % m + HOST_HDR + '\r\n').encode(), wait=1.2)
            self.assertTrue(not statuses(out) or statuses(out)[0] in (400, 405, 501), (m, out[:100]))
        for p in ('/api/v1/../v1/me', '/api/v1//me', '/api/v1/me/', '/api/v1/ME', '/api/v1/me;x=1', '/api/v1/me%00', '/api/v1/%6de', '/api'):
            st, r = self.call('GET', '', prefix=p)
            self.assertIn(st, (401, 404, 405), (p, st, r))
        self.alive()

    def test_pipelined_and_split_requests_are_parsed_correctly(self):
        """Своё чтение запроса (общий срок, предел заголовков) не должно ломать обычное: несколько запросов в одном пакете и тело, пришедшее кусками."""
        one = b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + b'\r\n'
        last = b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + b'Connection: close\r\n\r\n'
        self.assertEqual(statuses(self.raw(one * 3 + last, wait=2.0)), [200, 200, 200, 200])
        body = json.dumps({'login': 'eng.rza', 'password': 'wrong-password', 'device': {'id': new_dev()}}).encode()
        head = b'POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR.encode() + b'Content-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' % len(body)
        s = socket.create_connection((self.host, self.port), timeout=5)
        try:
            for part in (head[:20], head[20:], body[:10], body[10:30], body[30:]):
                s.sendall(part)
                time.sleep(0.15)
            out = b''
            while True:
                b = s.recv(65536)
                if not b:
                    break
                out += b
        finally:
            s.close()
        self.assertEqual(statuses(out), [401], out[:200])
        self.alive()

    def test_declared_oversize_body_is_refused_with_a_readable_answer(self):
        req = b'POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR.encode() + b'Content-Type: application/json\r\nContent-Length: 2000000\r\n\r\n' + b'{"a":"' + b'x' * 5000
        out = self.raw(req, wait=2.0)
        self.assertEqual((statuses(out) or [0])[0], 413, out[:200])
        self.alive()

    def test_security_headers_on_api_answers(self):
        st, r = self.call('GET', '/health')
        h = r['_headers']
        self.assertEqual(h.get('x-frame-options'), 'DENY')
        self.assertIn("frame-ancestors 'none'", h.get('content-security-policy', ''))
        self.assertEqual(h.get('x-content-type-options'), 'nosniff')
        self.assertEqual(h.get('referrer-policy'), 'no-referrer')
        st, r = self.call('GET', '', prefix='/api/v1/nope')
        self.assertEqual(st, 404)
        self.assertEqual(r['_headers'].get('x-frame-options'), 'DENY')


# ======================================================================================= 1б. РАЗДАЧА ФАЙЛОВ
class CrashStatic(Base):
    """Сервер может раздавать клиент сам (--static). Настоящая папка с «секретами» рядом: наружу отдаётся только белый список."""

    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix='abai-static-')
        files = {'index.html': '<!doctype html><title>x</title>', 'version.json': '{"v":"t"}', 'scripts/a.js': 'var a=1;', 'scripts/sub/b.js': 'var b=2;', 'scripts/.hidden': 'SECRET',
                 'scripts/sub/.git/config': 'SECRET', 'server/config.json': '{"secret":1}', 'data/abai.db': 'SECRET', 'HANDOFF.md': 'SECRET', 'tests/e2e.js': 'SECRET'}
        for rel, txt in files.items():
            fp = os.path.join(cls.root, rel)
            os.makedirs(os.path.dirname(fp), exist_ok=True)
            with open(fp, 'w') as f:
                f.write(txt)
        os.symlink(os.path.join(cls.root, 'server', 'config.json'), os.path.join(cls.root, 'scripts', 'link.js'))      # ссылка внутри папки, но на файл вне белого списка
        os.symlink('/etc/passwd', os.path.join(cls.root, 'scripts', 'passwd.js'))                                      # ссылка за пределы папки
        os.symlink(os.path.join(cls.root, 'scripts', 'a.js'), os.path.join(cls.root, 'scripts', 'ok.js'))             # ссылка на разрешённый файл — работает
        cls.OVERRIDES = dict(cls.OVERRIDES, static_dir=cls.root)
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(cls.root, ignore_errors=True)

    def get(self, path):
        return self.call('GET', '', prefix=path)

    def test_allowed_files_are_served_with_safe_headers(self):
        for p in ('/', '/index.html', '/version.json', '/scripts/a.js', '/scripts/sub/b.js', '/scripts/ok.js'):
            st, r = self.get(p)
            self.assertEqual(st, 200, p)
            self.assertEqual(r['_headers'].get('x-frame-options'), 'DENY', p)
            self.assertEqual(r['_headers'].get('x-content-type-options'), 'nosniff', p)

    def test_everything_else_is_not_found(self):
        for p in ('/server/config.json', '/data/abai.db', '/.git/config', '/HANDOFF.md', '/tests/e2e.js', '/scripts/.hidden', '/scripts/sub/.git/config', '/scripts/link.js', '/scripts/passwd.js',
                  '/scripts/', '/scripts', '/scripts//a.js', '/scripts/../server/config.json', '/scripts/sub/../../server/config.json', '/%2e%2e/%2e%2e/etc/passwd', '/scripts/%2e%2e/server/config.json',
                  '//etc/passwd', '/index.html%00.png', '/scripts/..%5c..%5cserver%5cconfig.json', '/scripts/a.js%00', '/scripts/a.js/', '/scripts/A.JS', '/scripts/a.js;x', '/scripts/a%2ejs'):
            st, r = self.get(p)
            self.assertIn(st, (404, 400), '%s отдан: %s %s' % (p, st, str(r)[:80]))
            self.assertNotIn('SECRET', json.dumps(r), p)
        for m in ('POST', 'PUT', 'DELETE', 'PATCH'):
            st, r = self.call(m, '', prefix='/index.html')
            self.assertEqual(st, 404, m)
        self.alive()


# ======================================================================================= 1в. МЕДЛЕННЫЕ КЛИЕНТЫ
class CrashSlowClients(Base):
    OVERRIDES = {'io_timeout_s': 5, 'request_timeout_s': 2}

    def test_trickling_request_is_cut_by_the_total_deadline(self):
        """Slowloris: байт раз в 0,1 с. Каждое чтение укладывается в io_timeout_s, но запрос в целом обязан оборваться через request_timeout_s."""
        s = socket.create_connection((self.host, self.port), timeout=5)
        t0, closed = time.time(), False
        try:
            data = b'GET /api/v1/health HTTP/1.1\r\nHost: x\r\nX-Pad: ' + b'a' * 400
            for ch in data:
                try:
                    s.sendall(bytes([ch]))
                    time.sleep(0.1)
                    s.settimeout(0.01)
                    b = s.recv(100)
                except socket.timeout:
                    continue
                except OSError:
                    closed = True
                    break
                if b == b'' or b' 408 ' in b:
                    closed = True
                    break
                if time.time() - t0 > 8:
                    break
        finally:
            s.close()
        took = time.time() - t0
        self.assertTrue(closed, 'медленный запрос не оборван за %.1f с' % took)
        self.assertLess(took, 4.5, 'срок на запрос — 2 с, оборван через %.1f с' % took)
        self.alive()

    def test_stalled_body_gets_408_not_a_hanging_thread(self):
        req = b'POST /api/v1/auth/login HTTP/1.1\r\n' + HOST_HDR.encode() + b'Content-Type: application/json\r\nContent-Length: 100\r\n\r\n{"login":"x"'
        t0 = time.time()
        out = self.raw(req, wait=5.0)
        self.assertLess(time.time() - t0, 4.5)
        self.assertTrue(statuses(out) in ([408], []), out[:120])
        self.alive()

    def test_header_block_is_limited_in_total_size(self):
        """Стандартная библиотека разрешает 100 заголовков по 64 КБ — шесть мегабайт на соединение. Здесь предел общий."""
        hdrs = b''.join(b'X-H%d: ' % i + b'a' * 900 + b'\r\n' for i in range(70))
        out = self.raw(b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + hdrs + b'\r\n', wait=2.0)
        self.assertEqual((statuses(out) or [0])[0], 431, out[:160])
        ok = b''.join(b'X-H%d: ' % i + b'a' * 300 + b'\r\n' for i in range(20))                # обычные заголовки браузера укладываются с большим запасом
        self.assertEqual((statuses(self.raw(b'GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR.encode() + ok + b'Connection: close\r\n\r\n', wait=2.0)) or [0])[0], 200)
        self.alive()

    def test_many_slow_clients_do_not_starve_the_server(self):
        """Тридцать молчащих соединений (предела по умолчанию 1024 хватает с запасом): настоящие запросы проходят, молчащие отключаются сами."""
        idle = [socket.create_connection((self.host, self.port), timeout=3) for _ in range(30)]
        try:
            for _ in range(5):
                self.assertEqual(self.call('GET', '/health')[0], 200)
            time.sleep(5.6)
            for s in idle:
                s.settimeout(1.0)
                try:
                    self.assertEqual(s.recv(10), b'', 'молчащее соединение не отключено по io_timeout_s')
                except socket.timeout:
                    self.fail('молчащее соединение не отключено по io_timeout_s')
        finally:
            for s in idle:
                s.close()
        self.alive()


# ======================================================================================= 2. ЗАВАЛ СОЕДИНЕНИЯМИ
class CrashConnections(Base):
    OVERRIDES = {'max_conns': 12, 'io_timeout_s': 2, 'request_timeout_s': 3}

    def test_connection_cap_and_idle_timeout(self):
        """Тысяча «молчащих» соединений держала бы тысячу потоков. Предел: лишние получают 503 сразу, молчащие — отключаются по таймауту."""
        idle = []
        try:
            for _ in range(12):
                s = socket.create_connection((self.host, self.port), timeout=3)
                s.sendall(b'GET /api/v1/he')                         # половина запроса и тишина
                idle.append(s)
            time.sleep(0.4)
            out = self.raw(('GET /api/v1/health HTTP/1.1\r\n' + HOST_HDR + 'Connection: close\r\n\r\n').encode(), wait=2.0)
            self.assertEqual((statuses(out) or [0])[0], 503, 'сверх предела соединений нужен быстрый отказ 503: %r' % out[:100])
            time.sleep(2.8)
            for s in idle:
                s.settimeout(1.5)
                try:
                    data = s.recv(100)
                except socket.timeout:
                    self.fail('молчащее соединение не закрыто по таймауту')
                self.assertTrue(data == b'' or b' 408 ' in data or b' 400 ' in data, data[:80])
        finally:
            for s in idle:
                s.close()
        for _ in range(10):
            st, r = self.call('GET', '/health')
            if st == 200:
                break
            time.sleep(0.3)
        self.assertEqual(st, 200, 'после таймаута сервер снова принимает соединения')


# ======================================================================================= 3. ВХОД, ТОКЕНЫ, ПОДБОР
class CrashTokens(Base):
    def test_forged_and_mangled_tokens_never_work(self):
        t = self.admin()
        cands = [t[:-1], t + 'a', t[:-1] + ('a' if t[-1] != 'a' else 'b'), t.upper(), t.lower() if t.lower() != t else t + 'x', t[::-1], t[:20], 'A' * 48, '', ' ', 'null', 'undefined',
                 "' OR '1'='1", t + t, 'Bearer ' + t, t + ' ' + t, '\t' + t[:10], 'abt1.' + 'A' * 43, 'abt1.' + 'a' * 3000]
        for c in cands:
            st, r = self.call('GET', '/me', headers={'Authorization': 'Bearer ' + c})
            self.assertEqual(st, 401, (c[:30], st, r))
        giant = b'GET /api/v1/me HTTP/1.1\r\n' + HOST_HDR.encode() + b'Authorization: Bearer ' + b'a' * 100000 + b'\r\n\r\n'      # заголовок длиннее предела — отказ ещё до разбора
        got = statuses(self.raw(giant, wait=2.0))
        self.assertTrue(not got or got[0] in (400, 401, 431), got)
        self.assertEqual(self.call('GET', '/me', tok=t)[0], 200)

    def test_token_is_taken_only_from_the_authorization_header(self):
        t = self.admin()
        for path, hdr in (('/me?token=' + t, {}), ('/me?access_token=' + t, {}), ('/me', {'Cookie': 'token=' + t + '; abai.s.tok=' + t}), ('/me', {'X-Auth-Token': t}),
                          ('/me', {'Authorization': 'Basic ' + t}), ('/me', {'Authorization': 'Token ' + t}), ('/me', {'Authorization': t}), ('/me', {'X-ABAI-Token': t})):
            st, r = self.call('GET', '', prefix='/api/v1' + path, headers=hdr)
            self.assertEqual(st, 401, (path, hdr, st))

    def test_token_dies_with_logout_and_with_kick(self):
        a = self.login('eng.rza', 'admin123', cid='tab11111')['token']
        o = self.login('eng.rza', 'admin123', cid='tab22222')['token']
        self.assertEqual(self.call('GET', '/me', tok=a)[0], 200)
        self.assertEqual(self.call('POST', '/auth/logout', tok=a)[0], 200)
        self.assertEqual(self.call('GET', '/me', tok=a)[0], 401, 'токен продолжает работать после выхода')
        self.assertEqual(self.call('POST', '/auth/logout', tok=a)[0], 401)
        self.assertEqual(self.call('PUT', '/docs/thr', {'patch': {'U_min': 99}}, tok=a)[0], 401, 'запись по токену после выхода')
        b = self.login('eng.rza', 'admin123', cid='tab33333')['token']
        st, r = self.call('POST', '/sessions/revoke-others', tok=o)
        self.assertEqual(st, 200)
        self.assertEqual(self.call('GET', '/me', tok=o)[0], 200)
        self.assertEqual(self.call('GET', '/me', tok=b)[0], 401, 'токен «выкинутого» устройства продолжает работать')

    def test_extra_fields_cannot_raise_privileges_at_login(self):
        st, r = self.call('POST', '/auth/login', {'login': 'jury.qr', 'password': 'jury123', 'role': 'admin', 'perms': {'CAN_EDIT_PINN': True}, 'user': {'role': 'admin'}, 'isAdmin': True,
                                                   'device': {'id': new_dev(), 'role': 'admin'}})
        self.assertEqual(st, 200)
        self.assertEqual(r['user']['role'], 'jury')
        self.assertFalse(any(r['user']['perms'].values()), r['user']['perms'])
        self.assertEqual(self.call('PUT', '/docs/thr', {'patch': {'U_min': 190}}, tok=r['token'])[0], 403)

    def test_device_fields_are_sanitised(self):
        evil = {'id': '<img src=x onerror=alert(1)>', 'name': '<script>alert(1)</script>' + 'x' * 500 + '\x00\x1b[31m'}
        st, r = self.call('POST', '/auth/login', {'login': 'disp.smena', 'password': 'operator123', 'device': evil})
        self.assertEqual(st, 200)
        self.assertRegex(r['device'], r'^[A-Za-z0-9_-]{4,40}$')
        self.assertLessEqual(len(r['deviceName']), 60)
        self.assertNotRegex(r['deviceName'], r'[\x00-\x1f\x7f]')
        st, r2 = self.call('PATCH', '/sessions/current', {'name': '\x00' + 'z' * 400 + '\n'}, tok=r['token'])
        self.assertIn(st, (200, 400, 422))
        if st == 200:
            self.assertLessEqual(len(json.dumps(r2)), 4000)

    def test_qr_tokens_cannot_be_forged_or_replayed(self):
        a = self.admin()
        st, q = self.call('POST', '/auth/qr/issue', tok=a)
        self.assertEqual(st, 200)
        tok = q['token']
        last = 'A' if tok[-1] != 'A' else 'B'
        fakes = ['qr1.' + 'A' * 22, 'qr1.' + tok[4:][::-1], 'qr1.' + tok[4:-1] + last, 'qr1.' + tok[4:12], tok.replace('qr1.', 'QR1.'), 'jq1.9999999999999.abcdef.' + '0' * 32,
                 'jq1.%d.abcdef.%s' % (int(time.time() * 1000) + 10 ** 9, 'f' * 32), 'qr1.' + 'A' * 5000, '?qr_auth=0123456789abcdef', '', 'null', '{"a":1}']
        for f in fakes:
            st, r = self.call('POST', '/auth/qr/redeem', {'token': f, 'device': {'id': new_dev()}})
            self.assertIn(st, (400, 401, 403, 429), (f[:40], st, r))
            self.assertNotIn('token', r, 'выдан токен сессии по подделке %r' % f[:30])
        self.app.guard.reset()
        link = 'https://example.org/app/#abai-qr=' + tok                    # приложение передаёт адрес целиком: токен ищется внутри и гасится ровно один раз
        st, r = self.call('POST', '/auth/qr/redeem', {'token': link, 'device': {'id': new_dev()}})
        self.assertEqual(st, 200, r)
        st, r = self.call('POST', '/auth/qr/redeem', {'token': tok, 'device': {'id': new_dev()}})
        self.assertEqual((st, r.get('reason')), (401, 'USED'), 'повторное использование QR должно быть отказом')
        self.app.guard.reset()
        st, q2 = self.call('POST', '/auth/qr/issue', tok=a)
        self.assertEqual(self.call('POST', '/auth/qr/revoke', {'token': q2['token']}, tok=a)[0], 200)
        st, r = self.call('POST', '/auth/qr/redeem', {'token': q2['token'], 'device': {'id': new_dev()}})
        self.assertEqual((st, r.get('reason')), (401, 'USED'), 'отозванный QR всё ещё принимается')

    def test_password_reset_never_reveals_secrets(self):
        st, r = self.call('POST', '/auth/pwd/request', {'query': 'eng.rza'})
        self.assertEqual(st, 200)
        blob = json.dumps(r)
        for needle in ('hash', 'Tmp-', 'pbkdf', 'scrypt', 'password'):
            self.assertNotIn(needle, blob.replace('"password"', ''), needle)
        st, r = self.call('GET', '', prefix='/api/v1/auth/pwd/status?q=eng.rza')
        self.assertEqual(st, 200)
        self.assertNotIn('Tmp-', json.dumps(r))
        o = self.oper()
        rid = self.call('GET', '/pwd/requests', tok=self.admin())[1]['requests'][0]['id']
        self.assertEqual(self.call('POST', '/pwd/%s/resolve' % rid, {'approve': True}, tok=o)[0], 403)
        self.assertEqual(self.call('GET', '/pwd/%s/temp' % rid, tok=o)[0], 403)
        self.assertEqual(self.call('GET', '/pwd/%s/temp' % rid, tok=self.jury())[0], 403)
        self.assertEqual(self.call('GET', '/pwd/%s/temp' % rid)[0], 401)

    def test_password_reset_requests_are_rate_limited(self):
        got = [self.call('POST', '/auth/pwd/request', {'query': 'nobody%d' % i})[0] for i in range(40)]
        self.assertIn(429, got, 'массовые заявки на сброс пароля должны упираться в ограничение')


class CrashBruteForcePin(Base):
    def test_pin_guessing_is_locked_even_with_rotating_devices(self):
        codes = ['%06d' % random.randint(0, 999999) for _ in range(60)]
        locked_at = None
        for i, c in enumerate(codes):
            st, r = self.call('POST', '/auth/pin/redeem', {'code': c, 'device': {'id': new_dev()}})
            self.assertNotIn(st, (200, 500), (i, st, r))
            if st == 429:
                locked_at = i
                break
        self.assertIsNotNone(locked_at, 'перебор PIN с подменой устройства не остановлен')
        self.assertLessEqual(locked_at, 25)
        st, r = self.call('POST', '/auth/pin/redeem', {'code': '261126', 'device': {'id': new_dev()}})
        self.assertEqual(st, 429, 'в блокировке не принимается даже верный код')


class CrashBruteForceSpray(Base):
    def test_password_spraying_over_many_accounts_is_stopped_per_address(self):
        got = []
        for i in range(80):
            st, r = self.call('POST', '/auth/login', {'login': 'user%03d' % i, 'password': 'Winter2026!', 'device': {'id': new_dev()}})
            got.append(st)
            self.assertNotEqual(st, 500)
        self.assertIn(429, got, 'перебор логинов с одного адреса не остановлен')
        self.assertLess(got.index(429), 70)


class CrashGuardMemory(unittest.TestCase):
    def test_login_guard_does_not_grow_without_bound(self):
        from abai.ratelimit import LoginGuard
        g = LoginGuard(5, 20, 60)
        t0 = time.time()
        for i in range(60000):
            g.fail('dev%06d' % i, '10.%d.%d.%d' % (i % 250, (i // 250) % 250, i % 7), 'acct%06d' % i)
        self.assertLess(time.time() - t0, 20)
        self.assertLessEqual(len(g.c), 30000, 'счётчики неудач растут без предела: %d записей' % len(g.c))
        self.assertLessEqual(len(g.win), 30000)


# ======================================================================================= 4. ПРАВА И ПОДМЕНА ДАННЫХ
SAMPLES = [(r'\(\[A-Za-z0-9_-\]\{6,20\}\|current\)', 'abcdefgh'), (r'\(TX-\\d\{1,9\}\)', 'TX-1'), (r'\(\\d\{3,12\}\)', '1073819'), (r'\(CAN_\[A-Z_\]\{3,30\}\)', 'CAN_EDIT_PINN'),
           (r'\(PW-\[A-Z0-9\]\{4,12\}\)', 'PW-ABCDEF'), (r'\(\[a-z\]\{3,12\}\)', 'thr')]
PUBLIC = {('GET', '/health'), ('POST', '/auth/login'), ('POST', '/auth/qr/redeem'), ('POST', '/auth/pin/redeem'), ('POST', '/auth/jury/login'), ('GET', '/auth/jury/current'),
          ('POST', '/auth/pwd/request'), ('GET', '/auth/pwd/status')}
ADMIN_ONLY = [('GET', '/users', None), ('PUT', '/rbac/1073819/CAN_EDIT_PINN', {'value': False}), ('GET', '/pwd/requests', None), ('POST', '/pwd/PW-ABCDEF/resolve', {'approve': True}),
              ('GET', '/pwd/PW-ABCDEF/temp', None), ('POST', '/admin/reset-demo', {}), ('POST', '/admin/backup', {}), ('GET', '/admin/backups', None),
              ('PUT', '/docs/polar', {'val': {'v': 1, 'enabled': True, 'yearly': True, 'from': '01-01', 'to': '12-31'}})]


def sample_path(rx):
    p = rx.pattern[1:-1]
    for pat, rep in SAMPLES:
        p = re.sub(pat, rep, p)
    return p.replace('\\', '')


class CrashAuthorisation(Base):
    def test_route_table_has_no_accidentally_public_endpoints(self):
        public = {(m, sample_path(rx)) for m, rx, _fn, auth in api.ROUTES if not auth}
        self.assertEqual(public, PUBLIC, 'список открытых маршрутов изменился — проверьте, что так и задумано')
        for m, rx, _fn, auth in api.ROUTES:
            if not auth:
                continue
            p = sample_path(rx)
            st, r = self.call(m, p, {} if m != 'GET' else None)
            self.assertEqual(st, 401, '%s %s без токена: %s %s' % (m, p, st, r))

    def test_admin_only_endpoints_refuse_operator_and_observer(self):
        for tok in (self.oper(), self.jury()):
            for m, p, body in ADMIN_ONLY:
                st, r = self.call(m, p, body, tok=tok)
                self.assertEqual(st, 403, '%s %s пустили не-администратора: %s %s' % (m, p, st, r))
        st, r = self.call('GET', '/sessions?all=1', tok=self.oper())
        self.assertTrue(st == 403 or all(s.get('uid') == self.call('GET', '/me', tok=self.oper())[1]['user']['id'] for s in r.get('sessions', [])), 'оператор увидел чужие сессии')

    def test_observer_is_read_only_everywhere(self):
        j = self.jury()
        writes = [('PUT', '/docs/thr', {'patch': {'U_min': 190}}), ('PUT', '/docs/plugins', {'patch': {'IEC61850-RX-TAP': {'id': 'IEC61850-RX-TAP', 'on': False}}}),
                  ('PUT', '/docs/sensors', {'patch': {'90': {'addr': 90, 'model': 'X'}}}), ('PUT', '/docs/pinncal', {'val': {'k': 1}}), ('POST', '/audit', {'cat': 'THRESHOLD', 'k': 'ev.setpoint'}),
                  ('POST', '/audit', {'cat': 'PLUGIN', 'k': 'ev.plugin.on'}), ('POST', '/audit', {'cat': 'RBAC', 'k': 'ev.rbac.set'}), ('POST', '/audit/TX-1/rollback', {})]
        for m, p, body in writes:
            st, r = self.call(m, p, body, tok=j)
            self.assertEqual(st, 403, '%s %s: наблюдатель жюри смог записать: %s %s' % (m, p, st, r))
        self.app.hub.claim('plant', type('I', (), {'cid': 'leadX', 'sid': 'sidX', 'dev': 'd', 'uid': '1', 'role': 'admin', 'actor': lambda s: {'id': '1', 'fio': 'x', 'role': 'admin'}})(), 12, True)
        st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'act', 'a': ['transfer']}}, tok=j)
        self.assertIn(st, (403, 409), (st, r))

    def test_account_documents_cannot_be_written_for_somebody_else(self):
        a, o = self.admin(), self.oper()
        me_a = self.me(a)['id']
        self.assertEqual(self.call('PUT', '/acct/layout', {'val': {'map': {'bus1': [1, 2, 0]}}}, tok=a)[0], 200)
        self.assertEqual(self.call('PUT', '/acct/settings', {'patch': {'theme': 'dark'}}, tok=a)[0], 200)
        before = self.call('GET', '/state', tok=a)[1]['acct']
        self.assertTrue(before.get('layout') and before.get('settings'), before)
        for body in ({'val': {'map': {'bus1': [999, 999, 1]}}, 'uid': me_a}, {'val': {'map': {'bus1': [999, 999, 1]}}, 'user_id': me_a, 'id': me_a}, {'val': {'map': {'bus1': [999, 999, 1]}}, 'userId': me_a}):
            self.call('PUT', '/acct/layout', body, tok=o)
        for body in ({'patch': {'theme': 'amber'}, 'uid': me_a}, {'patch': {'theme': 'amber'}, 'userId': me_a, 'user_id': me_a, 'id': me_a}):
            self.assertEqual(self.call('PUT', '/acct/settings', body, tok=o)[0], 200)
        after = self.call('GET', '/state', tok=a)[1]['acct']
        self.assertEqual(before, after, 'оператор изменил документы аккаунта администратора')
        self.assertIn('amber', json.dumps(self.call('GET', '/state', tok=o)[1]['acct'].get('settings')), 'свои настройки оператор сохранить должен')

    def test_foreign_sessions_cannot_be_touched(self):
        a, o = self.admin(), self.oper()
        sid_admin = self.call('GET', '/me', tok=a)[1]['session']['sid']
        for m, body in (('DELETE', None), ('PATCH', {'name': 'hacked'})):
            st, r = self.call(m, '/sessions/' + sid_admin, body, tok=o)
            self.assertIn(st, (403, 404), (m, st, r))
        self.assertEqual(self.call('GET', '/me', tok=a)[0], 200)

    def test_path_parameters_are_matched_strictly(self):
        a = self.admin()
        for p in ("/sessions/' OR 1=1--", '/sessions/../../me', '/audit/TX-1;DROP TABLE audit/rollback', '/rbac/1073819/CAN_EDIT_PINN%27', '/docs/thr/../polar', '/lead/plant%00',
                  '/pwd/PW-AAAA%27/resolve', '/docs/' + 'a' * 5000):
            p = urllib.parse.quote(p, safe="/;'=-%")
            st, r = self.call('GET', '', prefix='/api/v1' + p, tok=a)
            self.assertIn(st, (404, 405, 400), (p[:40], st))
            st, r = self.call('DELETE', '', prefix='/api/v1' + p, tok=a)
            self.assertIn(st, (404, 405, 400), (p[:40], st))
        self.alive()


class CrashAuditForgery(Base):
    def post(self, tok, **kw):
        kw.setdefault('cat', 'CONFIG')
        kw.setdefault('k', 'ev.cfg.polar')
        return self.call('POST', '/audit', kw, tok=tok)

    def test_observer_cannot_write_fake_events_into_the_journal(self):
        """Любой вошедший (даже наблюдатель жюри) мог записать в журнал «изменено расписание полярной ночи» или «АВР переключён»: ложная запись под своим именем, но с чужим смыслом."""
        j = self.jury()
        for cat, k in (('CONFIG', 'ev.cfg.polar'), ('CONFIG', 'ev.cfg.reset'), ('RELAY', 'ev.ats.manual'), ('RELAY', 'ev.dgu.start'), ('PINN', 'ev.alarm.heat'), ('PINN', 'ev.blackout'),
                       ('CRASH_TEST', 'ev.pinn.crashtest'), ('SECURITY', 'ev.sec.lockdown')):
            st, r = self.post(j, cat=cat, k=k, old='OK', nw='HACKED')
            self.assertEqual(st, 403, '%s %s: наблюдатель записал в журнал: %s %s' % (cat, k, st, r))

    def test_system_author_cannot_be_claimed_by_a_client(self):
        o = self.oper()
        st, r = self.post(o, cat='SECURITY', k='ev.sec.lockdown', sys=True, nw='ВЗЛОМ ОТБИТ')
        self.assertNotEqual(st, 200, 'клиент записал «системную» запись безопасности с произвольным текстом')
        st, r = self.post(o, cat='SECURITY', k='ev.sec.tamper', sys=True, node='abai.thresholds', nw='RESET')
        self.assertEqual(st, 200)
        self.assertEqual(r['entry']['role'], 'system')
        st, r = self.post(o, cat='CONFIG', k='ev.cfg.backup', sys=True, nw='OK')
        self.assertEqual(st, 200)
        self.assertNotEqual(r['entry']['role'], 'system', 'не ведущий выдал себя за систему')

    def test_author_and_time_come_from_the_session(self):
        o = self.oper()
        me = self.call('GET', '/me', tok=o)[1]['user']
        st, r = self.post(o, cat='CONFIG', k='ev.cfg.backup', nw='OK', user='Левицкий А.Р.', userId='1073819', usr='x', role='admin', fio='Левицкий А.Р.', ts=1, id='TX-1', n=1)
        self.assertEqual(st, 200)
        e = r['entry']
        self.assertEqual((e['userId'], e['role']), (me['id'], 'operator'))
        self.assertNotEqual(e['id'], 'TX-1')
        self.assertGreater(e['ts'], 1700000000000)

    def test_idempotency_key_is_private_to_the_session(self):
        a, o = self.admin(), self.oper()
        st, ra = self.post(a, cat='CONFIG', k='ev.cfg.backup', nw='ADMIN', lid='shared-lid-1')
        st, ro = self.post(o, cat='CONFIG', k='ev.cfg.backup', nw='OPER', lid='shared-lid-1')
        self.assertEqual(st, 200)
        self.assertNotEqual(ra['entry']['id'], ro['entry']['id'], 'чужая запись возвращена по совпавшему lid')
        self.assertEqual(ro['entry']['nw'], 'OPER')

    def test_audit_text_is_cleaned_and_bounded(self):
        a = self.admin()
        st, r = self.post(a, cat='CONFIG', k='ev.cfg.backup', node='<img src=x onerror=1>' + 'n' * 500, old='\x00\x01' + 'o' * 900, nw='\r\nX-Evil: 1' + 'w' * 900, p={'a': '\x00' * 400, 'b': {'x': 1}})
        self.assertIn(st, (200, 422), (st, r))
        if st == 200:
            e = r['entry']
            self.assertLessEqual(len(e['node']), 80)
            self.assertLessEqual(len(e['old']), 200)
            self.assertLessEqual(len(e['nw']), 200)
            self.assertNotRegex(e['old'] + e['nw'] + json.dumps(e['p']), r'[\x00-\x08\x0b-\x1f]')

    def test_audit_flood_is_rate_limited(self):
        a = self.admin()
        got = [self.post(a, cat='CONFIG', k='ev.cfg.backup', nw=str(i))[0] for i in range(220)]
        self.assertIn(429, got, 'поток записей журнала не ограничен')


class CrashRelayForgery(Base):
    def test_only_the_leader_may_publish_plant_state(self):
        a, o = self.admin(), self.oper()
        self.become_leader(a)
        for k in ('tick', 'ev', 'full'):
            st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': k, 's': {'T': 999}}}, tok=o)
            self.assertEqual((st, r.get('reason')), (403, 'NOT_LEADER'), (k, st, r))

    def test_commands_cannot_forge_author_or_oversize(self):
        a, o = self.admin(), self.oper()
        self.become_leader(a)
        me_o = self.me(o)
        forged = {'k': 'cmd', 'c': 'act', 'a': ['transfer'], 'by': {'id': '1073819', 'fio': 'Левицкий А.Р.', 'role': 'admin'}}
        st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': forged}, tok=o)
        self.assertEqual((st, r.get('reason')), (403, 'FORBIDDEN'), 'оператор без права CAN_SWITCH_RELAY отправил команду АВР: %s %s' % (st, r))
        self.grant(a, me_o['id'], 'CAN_SWITCH_RELAY', True)
        try:
            head = self.call('GET', '/events?since=-1', tok=a)[1]['seq']
            st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': forged}, tok=o)
            self.assertEqual(st, 200, r)
            st, ev = self.call('GET', '/events?since=%d&wait=2' % head, tok=a)
            cmds = [e['data'] for e in ev['events'] if (e['data'] or {}).get('k') == 'cmd']
            self.assertEqual(len(cmds), 1, ev)
            self.assertEqual((cmds[0]['by']['id'], cmds[0]['by']['role']), (me_o['id'], 'operator'), 'автор команды подменён полем by из запроса: %s' % cmds[0]['by'])
            for msg in ({'k': 'cmd', 'c': 'act', 'a': ['x' * 5000]}, {'k': 'cmd', 'c': '__proto__', 'a': []}, {'k': 'cmd', 'c': 'scenario', 'a': ['rm -rf']}, {'k': 'cmd', 'c': 'act', 'a': 'transfer'},
                        {'k': 'cmd', 'c': 'act', 'a': [1, 2, 3]}, {'k': 'cmd', 'c': 'act', 'a': ['transfer', 'a', 'b', 'c', 'd']}, {'k': 'cmd', 'c': 'act', 'a': []}, {'k': 'cmd', 'c': ['act']}):
                st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': msg}, tok=o)
                self.assertIn(st, (403, 422), 'принята лишняя команда %r: %s %s' % (msg, st, r))
        finally:
            self.grant(a, me_o['id'], 'CAN_SWITCH_RELAY', False)
        big = {'topic': 'plant', 'msg': {'k': 'tick', 's': 'x' * 300000}}
        self.assertEqual(self.call('POST', '/relay', big, tok=a)[0], 413)
        self.assertEqual(self.call('POST', '/relay', {'topic': 'nope', 'msg': {'k': 'tick'}}, tok=a)[0], 422)
        self.assertEqual(self.call('POST', '/relay', {'topic': 'plant', 'msg': 'str'}, tok=a)[0], 422)

    def test_published_state_stays_strict_json_for_every_follower(self):
        a, o = self.admin(), self.oper()
        self.become_leader(a)
        head = self.call('GET', '/events?since=-1', tok=o)[1]['seq']
        st, r = self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'tick', 's': {'T': 55.5, 'name': '<script>x</script>', 'deep': {'a': {'b': {'c': [1, 2, 3]}}}}}}, tok=a)
        self.assertEqual(st, 200, r)
        st, r = self.call('GET', '/events?since=%d&wait=2' % head, tok=o)
        self.assertEqual(st, 200)
        ticks = [e for e in r['events'] if e['topic'] == 'plant' and (e['data'] or {}).get('k') == 'tick']
        self.assertEqual(len(ticks), 1, r)
        strict(json.dumps(r['events']))                                       # браузерный разбор: NaN / Infinity в потоке сломали бы все устройства сразу


class CrashFuzz(Base):
    """Случайные тела на каждый записывающий маршрут: любые типы, вложенность, огромные и пограничные числа. Допустимы 200 / 4xx; 500 и «упавший» сервер — нет."""
    def values(self, rnd, depth=0):
        pool = [None, True, False, 0, -1, 2 ** 31, 2 ** 70, 1.5, -0.0, 1e300, 'x', '', 'ü' * 50, '<b>', "'; DROP TABLE users;--", '\x00', [], {}, 'a' * 3000]
        if depth < 3 and rnd.random() < 0.35:
            return [self.values(rnd, depth + 1) for _ in range(rnd.randint(0, 4))] if rnd.random() < 0.5 else {rnd.choice(['id', 'on', 'k', 'val', 'patch', 'map', 'cat', 'p', '__proto__', 'constructor', 'U_min', 'theme']): self.values(rnd, depth + 1) for _ in range(rnd.randint(0, 4))}
        return rnd.choice(pool)

    def test_random_bodies_never_produce_500(self):
        rnd = random.Random(20261208)
        a = self.admin()
        routes = [('PUT', '/docs/%s' % d) for d in ('thr', 'plugins', 'sensors', 'pinncal', 'polar', 'plant', 'nope')] + [('PUT', '/acct/settings'), ('PUT', '/acct/layout'), ('POST', '/audit'),
                  ('POST', '/relay'), ('POST', '/lead/plant'), ('PATCH', '/sessions/current'), ('PUT', '/rbac/1073819/CAN_EDIT_PINN'), ('POST', '/auth/qr/revoke'), ('POST', '/pwd/PW-ABCDEF/resolve')]
        bad = []
        for i in range(600):
            m, p = rnd.choice(routes)
            body = self.values(rnd) if rnd.random() < 0.5 else {k: self.values(rnd) for k in rnd.sample(['val', 'patch', 'cat', 'k', 'p', 'node', 'old', 'nw', 'undo', 'topic', 'msg', 'pr', 'name', 'device', 'value', 'lid', 'sys', 'cmd'], rnd.randint(1, 6))}
            st, r = self.call(m, p, raw=json.dumps(body).encode(), tok=a, headers={'Content-Type': 'application/json'})
            if st >= 500:
                bad.append((m, p, json.dumps(body)[:160], st, r))
            if self.call('GET', '/health')[0] != 200:
                self.fail('сервер упал на %s %s %s' % (m, p, json.dumps(body)[:200]))
        self.assertEqual(bad, [], 'ответы 500 на случайные тела: %s' % bad[:3])
        st, r = self.call('GET', '/state', tok=a)
        self.assertEqual(st, 200)
        strict(json.dumps({k: v for k, v in r.items() if k != '_headers'}))


class CrashProduction(Base):
    DEMO = False

    def test_demo_back_doors_are_closed_in_production(self):
        st, r = self.call('POST', '/auth/pin/redeem', {'code': '261126', 'device': {'id': new_dev()}})
        self.assertEqual(st, 401, 'универсальный PIN жюри работает в боевом режиме')
        self.assertEqual(self.call('POST', '/auth/jury/login', {'device': {'id': new_dev()}})[0], 403)
        self.assertEqual(self.call('GET', '/auth/jury/current')[0], 404)
        st, r = self.call('POST', '/auth/qr/redeem', {'token': 'jq1.9999999999999.abcdef.' + '0' * 32, 'device': {'id': new_dev()}})
        self.assertIn(st, (401, 403))
        a = self.admin()
        self.assertEqual(self.call('POST', '/admin/reset-demo', {}, tok=a)[0], 403)
        self.call('POST', '/lead/plant', {'pr': 1}, tok=a)
        self.assertEqual(self.call('POST', '/relay', {'topic': 'plant', 'msg': {'k': 'cmd', 'c': 'scenario', 'a': ['blackout']}}, tok=self.oper())[0] in (403, 409), True)
        j = self.jury()
        st, r = self.call('POST', '/lead/plant', {'pr': 3}, tok=j)
        self.assertFalse(r.get('you'), 'наблюдатель стал ведущим подстанции в боевом режиме')


if __name__ == '__main__':
    unittest.main()
