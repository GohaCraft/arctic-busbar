# -*- coding: utf-8 -*-
"""Шлюз уведомлений — действие встроенного плагина TG-WEBHOOK-GATE: тревоги подстанции уходят на вебхук (в Telegram, Slack, Discord и т. п.).

Почему на сервере, а не в браузере.
  • Адрес вебхука содержит секрет (у Telegram токен бота стоит прямо в пути). Если держать его в общем документе плагина, его увидел бы каждый, у кого
    открыт сайт жюри. Здесь адрес лежит только в server/config.json (лучше — в переменной окружения ABAI_WEBHOOK_URL) и в интерфейс не попадает вовсе.
  • Устройств несколько (ПК, телефоны жюри, стенд). Из браузеров сообщение ушло бы столько раз, сколько вкладок открыто; сервер видит каждую запись журнала один раз.
  • Браузеру мешает CORS: большинство вебхуков не отвечают на «предварительный» запрос страницы.

Что делается. Сервер принял запись журнала от ВЕДУЩЕЙ подстанции (физику считает одна вкладка; запись обычного сотрудника не считается) →
  если плагин включён (документ plugins, TG-WEBHOOK-GATE.on) и ключ записи — тревога (параметр events: «alarm» — аварии, обесточивание, шоковая
  заморозка; «all» — ещё помехи датчика, АВР, ДГУ, тревоги плагинов) → строка текста встаёт в очередь → фоновый поток раз в min_interval_s отправляет
  одно сообщение (несколько записей за это время склеиваются: «шторм» не превращается в лавину сообщений).
Отправка: POST JSON {<field>: текст, …extra} (для Telegram: url …/sendMessage, extra {"chat_id": "…"}). Перенаправления не выполняются, ответ не читается дальше
4 КБ, адрес в журнал и в сообщения об ошибках не попадает. Не удалось отправить → счётчик failed и ОДНА запись журнала «ошибка плагина» раз в 10 минут.
Проверка настройки без аварии: python3 abai_server.py --webhook-test."""
import collections
import http.client
import json
import re
import ssl
import threading
import time
import urllib.parse

from . import SERVER_VERSION

PLUGIN_ID = 'TG-WEBHOOK-GATE'
SYS = {'id': 'SYS', 'fio': 'PINN-Core', 'role': 'system'}
ALARM_KEYS = ('ev.alarm.heat', 'ev.alarm.false', 'ev.blackout', 'ev.ekf.on')
ALL_KEYS = ALARM_KEYS + ('ev.spoof', 'ev.ats.auto', 'ev.dgu.start', 'ev.plugin.alarm')
PARAMS = {'events': ('alarm', 'all'), 'lang': ('ru', 'en')}          # единственные параметры плагина, которые хранятся в общем документе (адрес — НЕ среди них)
MAX_LINES = 6                                                        # строк в одном сообщении; остальное — «…и ещё N»
ERR_EVERY_S = 600                                                    # запись об ошибке отправки в журнал — не чаще раза в 10 минут

TEXT = {
    'ru': {
        'ev.alarm.heat': 'АВАРИЯ: растёт сопротивление контакта. Стык {node}, температура {nw}',
        'ev.alarm.false': 'Тревога по показанию датчика {node}: {nw}. Возможна помеха, проверьте стык',
        'ev.blackout': 'ПОДСТАНЦИЯ ОБЕСТОЧЕНА: напряжение {nw} (было {old})',
        'ev.ekf.on': 'Шоковая заморозка датчика {node}: подключён резерв EKF, оценка {nw}',
        'ev.spoof': 'Помеха датчика {node} отсеяна: показание {old}, принято {nw}',
        'ev.ats.auto': 'АВР: автоматический переход на резервный ввод',
        'ev.dgu.start': 'ДГУ запущен',
        'ev.plugin.alarm': 'Плагин {node}: {nw}',
        'more': '…и ещё {n}',
        'test': 'Проверка связи: уведомления подстанции настроены',
    },
    'en': {
        'ev.alarm.heat': 'ALARM: contact resistance is rising. Joint {node}, temperature {nw}',
        'ev.alarm.false': 'Alarm on sensor {node}: {nw}. Possible interference, check the joint',
        'ev.blackout': 'SUBSTATION DE-ENERGIZED: voltage {nw} (was {old})',
        'ev.ekf.on': 'Shock freeze of sensor {node}: EKF reserve connected, estimate {nw}',
        'ev.spoof': 'Sensor {node} interference rejected: reading {old}, accepted {nw}',
        'ev.ats.auto': 'ATS: automatic transfer to the reserve feeder',
        'ev.dgu.start': 'Diesel generator started',
        'ev.plugin.alarm': 'Plugin {node}: {nw}',
        'more': '…and {n} more',
        'test': 'Connection check: substation notifications are set up',
    },
}


def clean(v, n=120):
    """Одна строка без управляющих символов и переводов строки: оператор вправе вписать в «узел» что угодно, а сообщение уходит наружу."""
    return re.sub(r'\s+', ' ', re.sub(r'[\x00-\x1f\x7f]', ' ', str(v if v is not None else ''))).strip()[:n]


def sanitize_params(params):
    """Из параметров плагина остаются только известные и допустимые: адреса и ключи в общем документе не хранятся."""
    return {k: v for k, v in (params or {}).items() if k in PARAMS and v in PARAMS[k]}


class Notifier:
    def __init__(self, cfg, docs, audit=None):
        self.cfg = cfg.webhook
        self.docs, self.audit = docs, audit
        self.sent = self.failed = self.dropped = 0
        self.last_error = ''
        self._err_at = 0.0
        self._q = collections.deque(maxlen=50)
        self._cv = threading.Condition()
        self._stop = False
        self._thread = None

    # ---------------------------------------------------------------- состояние
    def configured(self):
        return bool(self.cfg.get('url'))

    def stats(self):
        return {'configured': self.configured(), 'sent': self.sent, 'failed': self.failed, 'dropped': self.dropped, 'last_error': self.last_error}

    def _plugin(self):
        """→ (включён, events, lang). Плагин выключен, пока в документе plugins нет его записи с on=true (по умолчанию он выключен)."""
        d = self.docs.get('plugins')
        p = d['val'].get(PLUGIN_ID) if d and isinstance(d.get('val'), dict) else None
        if not isinstance(p, dict) or p.get('on') is not True:
            return False, 'alarm', self.cfg.get('lang', 'ru')
        prm = sanitize_params(p.get('params') if isinstance(p.get('params'), dict) else {})
        return True, prm.get('events', 'alarm'), prm.get('lang', self.cfg.get('lang', 'ru'))

    def compose(self, entry, lang):
        t = TEXT.get(lang) or TEXT['ru']
        tpl = t.get(entry.get('k'))
        if not tpl:
            return ''
        return tpl.format(node=clean(entry.get('node'), 60), old=clean(entry.get('old'), 40), nw=clean(entry.get('nw'), 60))

    # ---------------------------------------------------------------- приём записей журнала
    def offer(self, entry, leader=False):
        """Вызывается после приёма НОВОЙ записи журнала от клиента. Никогда не бросает исключений: журнал важнее уведомлений."""
        try:
            if not leader or not self.configured() or entry.get('k') not in ALL_KEYS:
                return
            on, events, lang = self._plugin()
            if not on or (events != 'all' and entry['k'] not in ALARM_KEYS):
                return
            line = self.compose(entry, lang)
            if not line:
                return
            with self._cv:
                if len(self._q) == self._q.maxlen:
                    self.dropped += 1
                self._q.append((lang, line))
                if self._thread is None and not self._stop:
                    self._thread = threading.Thread(target=self._run, name='abai-notify', daemon=True)
                    self._thread.start()
                self._cv.notify()
        except Exception:
            pass

    # ---------------------------------------------------------------- фоновая отправка
    def _run(self):
        gap = float(self.cfg.get('min_interval_s', 3))
        while True:
            with self._cv:
                while not self._q and not self._stop:
                    self._cv.wait()
                if self._stop:
                    return
            with self._cv:
                self._cv.wait_for(lambda: self._stop, timeout=gap)                           # накопиться «пачке»: всё, что пришло за gap секунд, уйдёт одним сообщением
                if self._stop:
                    return
                items = list(self._q)
                self._q.clear()
            if not items:
                continue
            lang = items[0][0]
            lines = [x[1] for x in items]
            if len(lines) > MAX_LINES:
                extra = len(lines) - MAX_LINES
                lines = lines[:MAX_LINES] + [(TEXT.get(lang) or TEXT['ru'])['more'].format(n=extra)]
            self._deliver('\n'.join(lines))

    def _deliver(self, text):
        err = self._post(self.cfg.get('prefix', 'ARCTIC BUSBAR AI') + ': ' + text)
        if not err:
            self.sent += 1
            return None
        self.failed += 1
        self.last_error = err
        now = time.time()
        if self.audit is not None and now - self._err_at >= ERR_EVERY_S:
            self._err_at = now
            try:
                self.audit.add_server(SYS, 'PLUGIN', 'ev.plugin.error', {'id': PLUGIN_ID}, PLUGIN_ID, '', err[:80])
            except Exception:
                pass
        return err

    def _post(self, text):
        """→ '' при успехе, иначе короткое описание ошибки (адрес в него не попадает)."""
        url = self.cfg.get('url', '')
        try:
            u = urllib.parse.urlsplit(url)
            if u.scheme not in ('http', 'https') or not u.hostname:
                return 'BAD_URL'
            body = json.dumps(dict(self.cfg.get('extra') or {}, **{self.cfg.get('field', 'text'): text}), ensure_ascii=False).encode('utf-8')
            timeout = float(self.cfg.get('timeout_s', 5))
            if u.scheme == 'https':
                conn = http.client.HTTPSConnection(u.hostname, u.port, timeout=timeout, context=ssl.create_default_context())
            else:
                conn = http.client.HTTPConnection(u.hostname, u.port, timeout=timeout)
            try:
                path = (u.path or '/') + ('?' + u.query if u.query else '')
                conn.request('POST', path, body, {'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'ARCTIC-BUSBAR-AI/' + SERVER_VERSION})
                r = conn.getresponse()
                r.read(4096)
                return '' if 200 <= r.status < 300 else 'HTTP %d' % r.status             # 3xx не выполняется: перенаправление могло бы увести сообщение на чужой адрес
            finally:
                conn.close()
        except Exception as e:
            msg = '%s: %s' % (type(e).__name__, e)
            for secret in (url, urllib.parse.urlsplit(url).path):
                if secret and len(secret) > 1:
                    msg = msg.replace(secret, '<url>')
            return clean(msg, 100)

    def test_message(self):
        """Синхронная проверка (--webhook-test и тесты): → (успех, описание)."""
        if not self.configured():
            return False, 'NOT_CONFIGURED'
        lang = self.cfg.get('lang', 'ru')
        err = self._post(self.cfg.get('prefix', 'ARCTIC BUSBAR AI') + ': ' + (TEXT.get(lang) or TEXT['ru'])['test'])
        return (not err), (err or 'OK')

    def close(self):
        with self._cv:
            self._stop = True
            self._cv.notify_all()
        t = self._thread
        if t is not None and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=3)
