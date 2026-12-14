# -*- coding: utf-8 -*-
"""Шлюз уведомлений (плагин TG-WEBHOOK-GATE): настоящий сервер, настоящий приёмник вебхука на свободном порту.

Проверяется весь путь: ведущий пишет запись журнала → сервер принимает → плагин включён? → очередь → фоновая отправка → приёмник получил JSON.
Отдельно — то, что обязано НЕ происходить: отправка при выключенном плагине, из записи обычного сотрудника, по не-тревожному ключу, перенаправление
на чужой адрес, утечка адреса в /health и в сообщения об ошибках."""
import http.server
import json
import socket
import threading
import time
import unittest

from tests.helpers import ServerCase
from abai import config
from abai.notify import ALARM_KEYS, ALL_KEYS, TEXT, clean, sanitize_params

PLUG = 'TG-WEBHOOK-GATE'


class Receiver:
    """Приёмник вебхука: запоминает запросы, отвечает заданным кодом (и умеет перенаправлять)."""

    def __init__(self):
        self.hits = []
        self.status = 200
        self.location = ''
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(n)
                outer.hits.append({'path': self.path, 'ctype': self.headers.get('Content-Type'), 'ua': self.headers.get('User-Agent'), 'body': body})
                self.send_response(outer.status)
                if outer.location:
                    self.send_header('Location', outer.location)
                self.send_header('Content-Length', '2')
                self.end_headers()
                self.wfile.write(b'ok')

        self.srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.srv.daemon_threads = True
        self.port = self.srv.server_address[1]
        self.t = threading.Thread(target=self.srv.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.t.start()

    def url(self, path='/bot123:SECRET-TOKEN/sendMessage'):
        return 'http://127.0.0.1:%d%s' % (self.port, path)

    def texts(self):
        return [json.loads(h['body'].decode('utf-8')) for h in self.hits]

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.t.join(timeout=2)


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def wait_for(fn, timeout=6.0, step=0.05):
    end = time.time() + timeout
    while time.time() < end:
        if fn():
            return True
        time.sleep(step)
    return fn()


class TestNotify(ServerCase):
    @classmethod
    def setUpClass(cls):
        cls.rcv = Receiver()
        cls.OVERRIDES = {'webhook': {'url': cls.rcv.url(), 'extra': {'chat_id': '-1001'}, 'min_interval_s': 0.3, 'timeout_s': 2}}
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        cls.rcv.close()

    def setUp(self):
        self.app.docs.reset_all(keep_settings=False)
        self.app.hub.leases.clear()
        self.rcv.hits.clear()
        self.rcv.status, self.rcv.location = 200, ''
        self.app.notify._q.clear()
        self.app.notify.sent = self.app.notify.failed = self.app.notify.dropped = 0
        self.app.notify._err_at = 0.0
        self.a = self.admin('tabA0001')
        self.o = self.oper('tabO0001')
        self.lead(self.o, 'tabO0001')

    def lead(self, tok, cid):
        self.assertTrue(self.call('POST', '/lead/plant', {'pr': 1}, tok=tok, cid=cid)[1]['you'])

    def plugin(self, on=True, params=None):
        body = {'on': on}
        if params is not None:
            body['params'] = params
        st, r = self.call('PUT', '/docs/plugins', {'patch': {PLUG: body}}, tok=self.a)
        self.assertEqual(st, 200, r)

    def alarm(self, k='ev.alarm.heat', tok=None, cid=None, **e):
        base = {'cat': 'PINN', 'k': k, 'p': {}, 'node': 'A-1', 'old': '42.4 °C', 'nw': '91.5 °C', 'sys': True}
        base.update(e)
        if tok is None:
            self.lead(self.o, 'tabO0001')                                             # в тестах аренда «ведущего» живёт 1 с: настоящая вкладка продлевает её раз в секунду
        return self.call('POST', '/audit', base, tok=tok or self.o, cid=cid or 'tabO0001')

    # ------------------------------------------------------------------ настройка
    def test_config_url_validation_env_and_limits(self):
        c = config.load(None, {'data_dir': self.dir, 'webhook': {'url': 'ftp://x/y', 'timeout_s': 999, 'min_interval_s': 'abc', 'field': 'bad field', 'extra': {'a': [1], 'b': 'ok', 'c': 5}}}, env={})
        w = c.webhook
        self.assertEqual(w.url, '')                                                   # чужая схема = шлюз выключен
        self.assertEqual((w.timeout_s, w.min_interval_s, w.field), (30, 3, 'text'))
        self.assertEqual(dict(w.extra), {'b': 'ok', 'c': 5})                          # список в extra отброшен
        c = config.load(None, {'data_dir': self.dir}, env={'ABAI_WEBHOOK_URL': ' https://api.telegram.org/bot1:T/sendMessage ', 'ABAI_WEBHOOK_EXTRA': '{"chat_id":"-100"}'})
        self.assertEqual(c.webhook.url, 'https://api.telegram.org/bot1:T/sendMessage')
        self.assertEqual(dict(c.webhook.extra), {'chat_id': '-100'})
        c = config.load(None, {'data_dir': self.dir}, env={'ABAI_WEBHOOK_EXTRA': '[1,2'})
        self.assertEqual(dict(c.webhook.extra), {})                                   # битый JSON в окружении не роняет запуск

    def test_health_says_only_whether_configured_never_the_address(self):
        st, r = self.call('GET', '/health', tok=None)
        self.assertEqual((st, r['webhook']), (200, True))
        raw = json.dumps(r)
        self.assertNotIn('SECRET-TOKEN', raw)
        self.assertNotIn(str(self.rcv.port), raw)
        st, r = self.call('GET', '/state', tok=self.a)
        self.assertNotIn('SECRET-TOKEN', json.dumps(r))

    def test_params_in_shared_document_are_sanitized_address_never_stored(self):
        self.plugin(True, {'url': 'http://evil.example/steal', 'method': 'GET', 'events': 'all', 'lang': 'fr', 'token': 'x'})
        st, r = self.call('GET', '/state', tok=self.a)
        p = r['docs']['plugins']['val'][PLUG]
        self.assertEqual(p['params'], {'events': 'all'})                              # известное и допустимое осталось, остальное — нет
        self.assertNotIn('evil', json.dumps(r))
        self.assertEqual(sanitize_params({'events': 'alarm', 'lang': 'en', 'url': 'x'}), {'events': 'alarm', 'lang': 'en'})
        self.assertEqual(sanitize_params(None), {})

    # ------------------------------------------------------------------ путь тревоги
    def test_plugin_off_by_default_sends_nothing(self):
        self.assertEqual(self.alarm()[0], 200)
        time.sleep(0.9)
        self.assertEqual(self.rcv.hits, [])
        self.plugin(False)
        self.alarm('ev.blackout', node='SUBSTATION', old='110.2 kV', nw='0 kV')
        time.sleep(0.9)
        self.assertEqual(self.rcv.hits, [])

    def test_alarm_goes_out_once_as_json_with_extra_and_path(self):
        self.plugin(True)
        self.assertEqual(self.alarm()[0], 200)
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) == 1))
        h = self.rcv.hits[0]
        self.assertEqual(h['path'], '/bot123:SECRET-TOKEN/sendMessage')                # путь (с токеном) дошёл до получателя целиком
        self.assertTrue(h['ctype'].startswith('application/json'))
        self.assertTrue(h['ua'].startswith('ARCTIC-BUSBAR-AI/'))
        j = self.rcv.texts()[0]
        self.assertEqual(j['chat_id'], '-1001')
        self.assertTrue(j['text'].startswith('ARCTIC BUSBAR AI: АВАРИЯ'), j)
        self.assertIn('A-1', j['text'])
        self.assertIn('91.5 °C', j['text'])
        time.sleep(0.8)
        self.assertEqual(len(self.rcv.hits), 1)                                      # не дублируется
        self.assertEqual(self.app.notify.stats()['sent'], 1)

    def test_events_filter_alarm_vs_all(self):
        self.plugin(True, {'events': 'alarm'})
        self.alarm('ev.spoof', node='MLX90614-IR-01', old='-58 °C', nw='42 °C')
        self.alarm('ev.ats.auto', cat='RELAY', node='ATS', old='IN1', nw='IN2')
        time.sleep(0.9)
        self.assertEqual(self.rcv.hits, [], 'помеха и АВР — не тревоги при events=alarm')
        self.plugin(True, {'events': 'all'})
        self.alarm('ev.spoof', node='MLX90614-IR-01', old='-58 °C', nw='42 °C')
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) == 1))
        self.assertIn('Помеха датчика MLX90614-IR-01 отсеяна', self.rcv.texts()[0]['text'])
        self.assertTrue(set(ALARM_KEYS) < set(ALL_KEYS))

    def test_every_alarm_key_has_text_in_both_languages(self):
        for lang in ('ru', 'en'):
            for k in ALL_KEYS:
                self.assertIn(k, TEXT[lang], (lang, k))
            self.assertIn('{n}', TEXT[lang]['more'])
        self.plugin(True, {'events': 'all', 'lang': 'en'})
        self.alarm('ev.ekf.on', node='MLX90614-IR-01', old='-58 °C', nw='42 °C')
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) == 1))
        self.assertIn('EKF reserve connected', self.rcv.texts()[0]['text'])

    def test_not_an_alarm_key_never_goes_out(self):
        self.plugin(True, {'events': 'all'})
        self.call('POST', '/audit', {'cat': 'PINN', 'k': 'ev.demo', 'p': {'name': 'heat'}, 'node': 'MLX90614-IR-01', 'old': '', 'nw': 'HEAT'}, tok=self.o, cid='tabO0001')
        self.call('POST', '/audit', {'cat': 'THRESHOLD', 'k': 'ev.setpoint', 'p': {}, 'node': 'LTO-BAT-BUF', 'old': '198 V', 'nw': '199 V'}, tok=self.a, cid='tabA0001')
        time.sleep(0.9)
        self.assertEqual(self.rcv.hits, [])

    def test_only_the_leader_can_trigger_a_notification(self):
        """Запись «АВАРИЯ» от обычного сотрудника (не ведущего) принимается журналом, но наружу не уходит: иначе любой с правом записи в PINN рассылал бы тревоги."""
        self.plugin(True)
        self.app.hub.leases.clear()
        st, r = self.alarm(tok=self.a, cid='tabA0001', sys=False, userId='x')
        time.sleep(0.9)
        self.assertEqual(self.rcv.hits, [], (st, r))
        self.lead(self.o, 'tabO0001')
        self.assertEqual(self.alarm()[0], 200)
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) == 1))

    def test_jury_cannot_forge_an_alarm_at_all(self):
        self.plugin(True)
        j = self.jury('tabJ0001')
        st, r = self.alarm(tok=j, cid='tabJ0001')
        self.assertEqual(st, 403, r)                                                # категорию PINN наблюдателю не записать — уведомление даже не рассматривается
        time.sleep(0.8)
        self.assertEqual(self.rcv.hits, [])

    # ------------------------------------------------------------------ шторм, сбои
    def test_storm_is_coalesced_into_few_messages(self):
        self.plugin(True)
        for i in range(10):
            self.alarm('ev.alarm.false', node='MLX90614-IR-01', nw='%d.0 °C' % (80 + i))
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) >= 1))
        time.sleep(1.2)
        self.assertLessEqual(len(self.rcv.hits), 3, 'десять записей → не десять сообщений')
        allt = '\n'.join(j['text'] for j in self.rcv.texts())
        self.assertIn('…и ещё', allt)                                                 # потери не молчаливы
        self.assertLessEqual(max(len(j['text'].split('\n')) for j in self.rcv.texts()), 7)

    def test_text_is_one_clean_line_per_event_even_if_node_is_hostile(self):
        self.plugin(True)
        self.alarm(node='A-1\r\n/start\x00\x1b[31m' + 'ж' * 500, nw='9\n9 °C')
        self.assertTrue(wait_for(lambda: len(self.rcv.hits) == 1))
        t = self.rcv.texts()[0]['text']
        self.assertEqual(len(t.split('\n')), 1, t)
        self.assertTrue(all(ord(ch) >= 32 and ord(ch) != 127 for ch in t))
        self.assertLess(len(t), 400)
        self.assertEqual(clean('a\n\n b\t\x00c', 10), 'a b c')

    def test_receiver_error_is_counted_logged_once_and_server_survives(self):
        self.plugin(True)
        self.rcv.status = 500
        for i in range(3):
            self.alarm('ev.blackout', node='SUBSTATION', old='110 kV', nw='0 kV')
            self.assertTrue(wait_for(lambda: self.app.notify.stats()['failed'] >= i + 1))
        st = self.app.notify.stats()
        self.assertEqual((st['sent'], st['failed'], st['last_error']), (0, 3, 'HTTP 500'))
        errs = [e for e in self.app.audit.list() if e['k'] == 'ev.plugin.error' and e['node'] == PLUG]
        self.assertEqual(len(errs), 1, 'в журнал — одна запись об ошибке, не три')
        self.assertEqual(errs[0]['role'], 'system')
        self.assertNotIn('SECRET-TOKEN', json.dumps(errs))
        self.rcv.status = 200
        self.alarm('ev.blackout', node='SUBSTATION', old='110 kV', nw='0 kV')
        self.assertTrue(wait_for(lambda: self.app.notify.stats()['sent'] == 1))
        self.assertEqual(self.call('GET', '/health', tok=None)[0], 200)

    def test_redirect_is_not_followed(self):
        other = Receiver()
        try:
            self.plugin(True)
            self.rcv.status, self.rcv.location = 302, other.url('/steal')
            self.alarm()
            self.assertTrue(wait_for(lambda: self.app.notify.stats()['failed'] == 1))
            time.sleep(0.4)
            self.assertEqual(other.hits, [], 'перенаправление не выполняется: сообщение не уходит на чужой адрес')
            self.assertEqual(self.app.notify.stats()['last_error'], 'HTTP 302')
        finally:
            other.close()

    def test_unreachable_receiver_fails_quickly_and_hides_the_address(self):
        n = self.app.notify
        old = n.cfg['url']
        n.cfg['url'] = 'http://127.0.0.1:%d/bot9:HIDDEN-TOKEN/send' % free_port()
        try:
            t0 = time.time()
            ok, info = n.test_message()
            self.assertFalse(ok)
            self.assertLess(time.time() - t0, 4)
            self.assertNotIn('HIDDEN-TOKEN', info)
            self.assertNotIn('/bot9', info)
            n.cfg['url'] = 'http://127.0.0.1:%d/bot9:HIDDEN-TOKEN/send' % self.rcv.port
            self.rcv.status = 404
            ok, info = n.test_message()
            self.assertEqual((ok, info), (False, 'HTTP 404'))
        finally:
            n.cfg['url'] = old

    def test_test_message_and_not_configured(self):
        ok, info = self.app.notify.test_message()
        self.assertEqual((ok, info), (True, 'OK'))
        self.assertIn('Проверка связи', self.rcv.texts()[-1]['text'])
        n = self.app.notify
        old = n.cfg['url']
        n.cfg['url'] = ''
        try:
            self.assertEqual(n.test_message(), (False, 'NOT_CONFIGURED'))
            self.assertFalse(n.configured())
            self.plugin(True)
            self.alarm()
            time.sleep(0.8)
            self.assertEqual(len(self.rcv.hits), 1, 'без адреса плагин ничего не отправляет (только тестовое сообщение выше)')
        finally:
            n.cfg['url'] = old

    def test_close_stops_the_worker_thread(self):
        from abai.notify import Notifier
        n = Notifier(self.cfg, self.app.docs, None)
        n.offer({'k': 'ev.alarm.heat', 'node': 'A', 'old': '', 'nw': '1'}, True)                  # плагин выключен: поток не создаётся
        self.assertIsNone(n._thread)
        self.plugin(True)
        n.offer({'k': 'ev.alarm.heat', 'node': 'A', 'old': '', 'nw': '1'}, True)
        self.assertIsNotNone(n._thread)
        t = n._thread
        n.close()
        self.assertFalse(t.is_alive())
        n.offer({'k': 'ev.alarm.heat', 'node': 'A', 'old': '', 'nw': '1'}, True)                  # после close новых потоков нет
        self.assertTrue(n._stop)
        self.assertTrue(wait_for(lambda: not t.is_alive()))


class TestNotifyOff(ServerCase):
    """Адрес не задан (штатный случай): плагин можно включить, но он молчит, а сервер этого не скрывает."""

    def test_nothing_is_sent_and_health_says_false(self):
        self.assertFalse(self.app.notify.configured())
        st, r = self.call('GET', '/health', tok=None)
        self.assertEqual((st, r['webhook']), (200, False))
        a = self.admin('tabA0001')
        self.call('PUT', '/docs/plugins', {'patch': {PLUG: {'on': True}}}, tok=a)
        o = self.oper('tabO0001')
        self.assertTrue(self.call('POST', '/lead/plant', {'pr': 1}, tok=o, cid='tabO0001')[1]['you'])
        self.call('POST', '/audit', {'cat': 'PINN', 'k': 'ev.alarm.heat', 'p': {}, 'node': 'A-1', 'old': '', 'nw': '90 °C', 'sys': True}, tok=o, cid='tabO0001')
        time.sleep(0.5)
        self.assertEqual(self.app.notify.stats(), {'configured': False, 'sent': 0, 'failed': 0, 'dropped': 0, 'last_error': ''})
        self.assertIsNone(self.app.notify._thread)


if __name__ == '__main__':
    unittest.main()
