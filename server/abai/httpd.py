# -*- coding: utf-8 -*-
"""HTTP-слой на стандартной библиотеке: ThreadingHTTPServer (поток на соединение, keep-alive). Длинный опрос держит поток, остальные запросы короткие.

Безопасность транспорта:
  • аутентификация — только заголовок Authorization: Bearer … (cookie не читаются и не выставляются, поэтому CSRF невозможен, а CORS «*» безопасен);
  • тело запроса ограничено max_body, JSON глубокий/битый → 400; ошибки обработчиков наружу без трассировки;
  • статические файлы — только из белого списка (index.html, version.json, scripts/, styles/, assets/): база и сервер рядом не раздаются;
  • X-Forwarded-For учитывается только при trust_proxy=true (за обратным прокси);
  • ЭТАП 6 (краш-тесты на взлом): JSON строгий (NaN / Infinity / 1e999 — отказ: такое число не читается браузером и ломало бы все устройства сразу); Transfer-Encoding и
    нестрогий Content-Length — отказ с закрытием соединения (иначе «тело» разбирается как следующий запрос); предел одновременных соединений max_conns (лишним — 503) и
    таймаут молчащего соединения io_timeout_s и ОБЩИЙ срок на приём запроса request_timeout_s (медленный клиент, шлющий по байту, держал бы поток вечно: таймаут одного
    чтения при этом не срабатывает); предел размера заголовков; заголовки против встраивания в чужие страницы (X-Frame-Options, frame-ancestors); ошибки разбора — тем же JSON;
    закрытие «с задержкой» (без неё отказ 4xx на недочитанное тело терялся бы из-за RST)."""
import json
import mimetypes
import os
import re
import socket
import ssl
import sys
import threading
import time
import traceback
import urllib.parse
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import API_PREFIX
from .api import ROUTES
from .errors import ApiError

STATIC_ALLOW = re.compile(r'^/(index\.html|version\.json|favicon\.ico|(scripts|styles|assets)/([A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*)$')      # имена не начинаются с точки: .git, .env, .hidden не раздаются
MIME = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2'}
WRITE = ('POST', 'PUT', 'PATCH', 'DELETE')
LENGTH = re.compile(r'[0-9]{1,10}')
HEAD_MAX = 49152                                   # все строки заголовков вместе (без строки запроса); у стандартной библиотеки предела нет: 100 строк × 64 КБ на соединение
LINGER_S, LINGER_MAX = 0.25, 1 << 16               # закрытие «с задержкой»: сколько ждать и сколько недочитанного забрать


class HeadTooBig(HTTPException):
    pass


class Reader:
    """Чтение запроса из сокета с ОБЩИМ сроком. Пока запроса нет, соединение ждёт не дольше io_s; с первого байта запроса на заголовки и тело отведено total_s.
    Без этого клиент, шлющий по байту раз в io_s − 1 секунд, держал бы поток сколько угодно (таймаут одного recv не срабатывает)."""

    def __init__(self, sock, io_s, total_s):
        self.sock, self.io, self.total = sock, io_s, total_s
        self.buf = bytearray()
        self.t_end = None
        self.lines = 0
        self.head_left = HEAD_MAX

    def _more(self):
        wait = self.io
        if self.t_end is not None:
            wait = min(self.io, self.t_end - time.monotonic())
            if wait <= 0:
                raise socket.timeout('request deadline')
        self.sock.settimeout(wait)
        try:
            b = self.sock.recv(65536)
        finally:
            self.sock.settimeout(self.io)                                                            # остаток срока относится к чтению; запись ответа ограничена обычным таймаутом
        if not b:
            return False
        if self.t_end is None:
            self.t_end = time.monotonic() + self.total
        self.buf += b
        return True

    def _take(self, k):
        out = bytes(self.buf[:k])
        del self.buf[:k]
        return out

    def readline(self, limit=-1):
        n = limit if limit and limit > 0 else 1 << 62
        while True:
            i = self.buf.find(b'\n', 0, n)
            if i >= 0 or len(self.buf) >= n or not self._more():
                break
        line = self._take(i + 1 if i >= 0 else min(n, len(self.buf)))
        if self.lines:                                                                               # строка запроса не считается, заголовки — да
            self.head_left -= len(line)
            if self.head_left < 0:
                raise HeadTooBig('заголовки больше %d байт' % HEAD_MAX)
        self.lines += 1
        return line

    def read(self, n):
        while len(self.buf) < n and self._more():
            pass
        return self._take(min(n, len(self.buf)))

    def done(self):
        """Запрос обработан: срок следующего отсчитывается с его первого байта (а если он уже пришёл вместе с этим — с этого момента)."""
        self.t_end = time.monotonic() + self.total if self.buf else None
        self.lines = 0
        self.head_left = HEAD_MAX

    def close(self):
        pass


def _no_const(name):
    raise ValueError('JSON: %s — не число' % name)


def _finite(text):
    v = float(text)
    if v != v or v in (float('inf'), float('-inf')):
        raise ValueError('JSON: число вне диапазона')
    return v


def parse_json(raw):
    """Строгий JSON: NaN, Infinity, -Infinity и 1e999 — ошибка (Python по умолчанию их принимает, а JSON.parse в браузере — нет)."""
    return json.loads(raw.decode('utf-8'), parse_constant=_no_const, parse_float=_finite)


class Request:
    __slots__ = ('method', 'path', 'query', 'body', 'ident', 'ip', 'ua', 'params', 'hdr')


def make_handler(app):
    cfg = app.cfg
    quiet = [False]

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        server_version = 'ABAI'
        sys_version = ''
        timeout = cfg.get('io_timeout_s') or 30                                                      # молчащее соединение отключается: поток не держат вечно
        total = cfg.get('request_timeout_s') or 15                                                   # …а запрос, который идёт дольше, — обрывается, даже если байты капают

        def setup(self):
            super().setup()
            self.rfile.close()                                                                       # стандартный буферизованный читатель заменён своим (общий срок, предел заголовков)
            self.rfile = Reader(self.connection, self.timeout, self.total)

        def handle_one_request(self):
            super().handle_one_request()
            self.rfile.done()

        def log_message(self, fmt, *a):
            if not quiet[0]:
                sys.stderr.write('%s %s\n' % (self.address_string(), fmt % a))

        # ---------------------------------------------------------- CORS / ответ
        def _cors(self):
            origin = self.headers.get('Origin')
            allow = cfg.cors_origins
            if '*' in allow:
                self.send_header('Access-Control-Allow-Origin', '*')
            elif origin and origin in allow:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-ABAI-Client')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
            self.send_header('Access-Control-Max-Age', '600')
            if self.headers.get('Access-Control-Request-Private-Network') == 'true':
                self.send_header('Access-Control-Allow-Private-Network', 'true')

        def _send(self, status, body, ctype, extra=None):
            if getattr(self, '_unread', 0):
                self.close_connection = True                                                         # тело запроса не прочитано (отказ раньше разбора): остаток нельзя принимать за новый запрос
            self.send_response(status)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(body)))
            if self.close_connection:
                self.send_header('Connection', 'close')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('X-Frame-Options', 'DENY')                                              # интерфейс администратора нельзя встроить в чужую страницу и «кликнуть» за него
            self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
            self.send_header('Referrer-Policy', 'no-referrer')
            self._cors()
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)

        def _json(self, status, obj):
            self._send(status, json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), 'application/json; charset=utf-8', {'Cache-Control': 'no-store'})

        def send_error(self, code, message=None, explain=None):
            """Ошибки разбора запроса (слишком длинная строка или заголовок, кривая версия) — тем же JSON, что и остальные ответы, с закрытием соединения."""
            self.close_connection = True
            body = json.dumps({'ok': False, 'reason': 'HTTP_%d' % code}).encode('utf-8')
            try:
                self.send_response(code)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.send_header('Connection', 'close')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.end_headers()
                if self.command != 'HEAD' and code >= 200 and code not in (204, 304):
                    self.wfile.write(body)
            except OSError:
                pass

        # ---------------------------------------------------------- вход
        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header('Content-Length', '0')
            self._cors()
            self.end_headers()

        def _ip(self):
            if cfg.get('trust_proxy'):
                xf = self.headers.get('X-Forwarded-For', '')
                if xf:
                    return xf.split(',')[0].strip()[:64]
            return self.client_address[0]

        def _framing(self):
            """Границы тела запроса. Transfer-Encoding не поддерживается, а Content-Length — только одно значение из цифр: иначе тело, которое мы не прочитали,
            разобралось бы как СЛЕДУЮЩИЙ запрос (HTTP request smuggling). → число байт тела, которое осталось прочитать."""
            if self.headers.get('Transfer-Encoding') is not None:
                self.close_connection = True
                raise ApiError(411, 'LENGTH')
            cl = self.headers.get_all('Content-Length')
            if not cl:
                return 0
            if len(cl) != 1 or not LENGTH.fullmatch(cl[0].strip()):
                self.close_connection = True
                raise ApiError(400, 'LENGTH')
            return int(cl[0])

        def _read_body(self):
            n = self._unread
            if not self.headers.get('Content-Length'):
                return None
            if n > cfg.max_body:
                self.close_connection = True
                raise ApiError(413, 'TOO_BIG', max=cfg.max_body)
            raw = self.rfile.read(n) if n else b''
            self._unread = 0
            if not raw:
                return {}
            try:
                return parse_json(raw)
            except (ValueError, RecursionError):                                                     # UnicodeDecodeError и JSONDecodeError — потомки ValueError
                raise ApiError(400, 'JSON')

        def handle_any(self):
            self._unread = 0
            try:
                self._unread = self._framing()
                u = urllib.parse.urlsplit(self.path)
                path = u.path
                if path.startswith(API_PREFIX + '/') or path == API_PREFIX:
                    return self._api(path[len(API_PREFIX):] or '/', u.query)
                if cfg.static_dir and self.command in ('GET', 'HEAD'):
                    return self._static(path)
                self._json(404, {'ok': False, 'reason': 'NOT_FOUND'})
            except ApiError as e:
                self._json(e.status, e.body())
            except socket.timeout:                                                                       # клиент не дослал заявленное тело в срок
                self.close_connection = True
                try:
                    self._json(408, {'ok': False, 'reason': 'TIMEOUT'})
                except Exception:
                    pass
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
            except Exception:
                sys.stderr.write(traceback.format_exc())
                try:
                    self._json(500, {'ok': False, 'reason': 'SERVER'})
                except Exception:
                    self.close_connection = True

        # ---------------------------------------------------------- API
        def _api(self, path, query):
            method = 'GET' if self.command == 'HEAD' else self.command
            hit, params = None, ()
            for m, rx, fn, auth in ROUTES:
                mm = rx.match(path)
                if mm and m == method:
                    hit, params = (fn, auth), mm.groups()
                    break
            if not hit:
                if any(rx.match(path) for _, rx, _, _ in ROUTES):
                    raise ApiError(405, 'METHOD')
                raise ApiError(404, 'NOT_FOUND')
            fn, auth = hit
            rq = Request()
            rq.method, rq.path, rq.params, rq.ip, rq.ua, rq.hdr = method, path, params, self._ip(), self.headers.get('User-Agent', '')[:200], self.headers
            rq.query = {k: v[0] for k, v in urllib.parse.parse_qs(query, keep_blank_values=True).items()}
            rq.body = self._read_body() if method in WRITE else None
            rq.ident = None
            if auth:
                h = self.headers.get('Authorization', '')
                tok = h[7:].strip() if h[:7].lower() == 'bearer ' else ''
                rq.ident = app.sessions.lookup(tok, self.headers.get('X-ABAI-Client', ''), rq.ip)
                if not rq.ident:
                    raise ApiError(401, app.sessions.last_reason())
                if method in WRITE:
                    r = cfg.rate['write_per_s']
                    if not app.buckets.allow('w|' + rq.ident.sid, r, r * 3):
                        raise ApiError(429, 'RATE')
            self._json(200, fn(app, rq))

        # ---------------------------------------------------------- статика (необязательно: клиент можно раздавать и с GitHub Pages)
        def _static(self, path):
            if path in ('', '/'):
                path = '/index.html'
            if '..' in path or not STATIC_ALLOW.match(path):
                return self._json(404, {'ok': False, 'reason': 'NOT_FOUND'})
            full = os.path.realpath(os.path.join(cfg.static_dir, path.lstrip('/')))
            root = os.path.realpath(cfg.static_dir)
            rel = '/' + os.path.relpath(full, root).replace(os.sep, '/') if full.startswith(root + os.sep) else ''
            if not STATIC_ALLOW.match(rel) or not os.path.isfile(full):                                # белый список применяется и к настоящему пути: символическая ссылка не выведет за его пределы
                return self._json(404, {'ok': False, 'reason': 'NOT_FOUND'})
            with open(full, 'rb') as f:
                data = f.read()
            ext = os.path.splitext(full)[1].lower()
            ctype = MIME.get(ext) or mimetypes.guess_type(full)[0] or 'application/octet-stream'
            cache = 'no-cache' if ext in ('.html', '.json') else 'public, max-age=300'
            self._send(200, data, ctype, {'Cache-Control': cache})

    Handler.do_GET = Handler.do_POST = Handler.do_PUT = Handler.do_PATCH = Handler.do_DELETE = Handler.do_HEAD = Handler.handle_any
    Handler.quiet = quiet
    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128

    def __init__(self, addr, handler, max_conns=1024):
        super().__init__(addr, handler)
        self.slots = threading.BoundedSemaphore(max(1, int(max_conns)))

    def process_request(self, request, client_address):
        """Поток на соединение: без предела тысяча «молчащих» соединений держала бы тысячу потоков. Лишнему — быстрый отказ 503, а не очередь."""
        if not self.slots.acquire(blocking=False):
            try:
                request.sendall(b'HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: 28\r\nRetry-After: 2\r\nConnection: close\r\n\r\n'
                                b'{"ok":false,"reason":"BUSY"}\n')
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()                                                                     # поток не запустился (нет ресурсов) — слот не должен пропасть
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def shutdown_request(self, request):
        """Закрытие «с задержкой»: закрытый сокет с непрочитанными данными шлёт RST, и клиент теряет уже отправленный ответ (отказ 4xx выглядел бы обрывом связи).
        Поэтому: FIN, затем короткое чтение остатка и только потом close."""
        try:
            request.shutdown(socket.SHUT_WR)
            end, left = time.monotonic() + LINGER_S, LINGER_MAX                                     # и срок, и объём ограничены: клиент, шлющий по байту, не растянет закрытие
            while left > 0 and end > time.monotonic():
                request.settimeout(max(0.01, end - time.monotonic()))
                b = request.recv(min(left, 16384))
                if not b:
                    break
                left -= len(b)
        except (OSError, ValueError):
            pass
        self.close_request(request)

    def handle_error(self, request, client_address):
        """Клиент, оборвавший соединение (закрытая вкладка, обрыв сети), — штатная ситуация, а не ошибка сервера."""
        exc = sys.exc_info()[1]
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, ssl.SSLError)):
            return
        super().handle_error(request, client_address)


def make_server(app, quiet=False):
    h = make_handler(app)
    h.quiet[0] = quiet
    srv = Server((app.cfg.host, app.cfg.port), h, app.cfg.get('max_conns') or 1024)
    t = app.cfg.tls
    if t and t.get('cert') and t.get('key'):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(t['cert'], t['key'])
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    return srv


def serve_in_thread(app, quiet=True):
    """Для тестов: сервер на свободном порту; → (server, base_url)."""
    app.cfg.port = 0
    srv = make_server(app, quiet)
    th = threading.Thread(target=srv.serve_forever, kwargs={'poll_interval': 0.1}, daemon=True)
    th.start()
    port = srv.server_address[1]
    return srv, 'http://127.0.0.1:%d' % port
