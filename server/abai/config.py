# -*- coding: utf-8 -*-
"""Конфигурация сервера: значения по умолчанию ← server/config.json ← переменные окружения ABAI_*.

Правило: всё, что меняется между стендом, сервером предприятия и тестами, лежит ЗДЕСЬ, а не в коде и не в интерфейсе.
Относительные пути (data_dir, static_dir, backup.dir) считаются от папки файла конфигурации.
"""
import copy
import json
import os
import pathlib
import re

DEFAULTS = {
    'host': '0.0.0.0',
    'port': 8787,
    'data_dir': 'data',                 # база SQLite, ключ сервера, резервные копии
    'demo': True,                       # DEMO: демо-учётки, PIN жюри, посев журнала; false = боевой режим
    'public_url': '',                   # адрес сайта жюри для QR (например https://user.github.io/repo/); '' = адрес, откуда пришёл запрос
    'static_dir': '',                   # '' = клиент не раздаётся; '..' = раздавать папку проекта с этого же сервера
    'cors_origins': ['*'],              # только Bearer-токены, cookie не используются: '*' безопасен; боевой режим — список адресов сайта
    'tls': {'cert': '', 'key': ''},     # оба заданы → HTTPS
    'trust_proxy': False,               # true — сервер за обратным прокси: IP клиента берётся из X-Forwarded-For
    'session_ttl_s': 28800,
    'qr_ttl_s': 90,
    'lead_ttl_s': 3.0,                  # «ведущий» теряет роль, если не подтверждал её дольше этого срока
    'events_ring': 4000,                # сколько событий помнит сервер для догоняющих клиентов
    'poll_max_s': 25,                   # предел ожидания длинного опроса
    'max_body': 1048576,                # предел тела запроса, байт
    'max_conns': 1024,                  # одновременных соединений (поток на каждое; длинный опрос — одно соединение на устройство); лишним — 503
    'io_timeout_s': 30,                 # молчащее соединение (ни байта) отключается через столько секунд
    'request_timeout_s': 15,            # общий срок на приём запроса с его первого байта: «капающий» по байту клиент обрывается, даже если пауз нет
    'relay_max_bytes': 262144,          # предел одного сообщения relay (состояние подстанции)
    'audit_serve': 500,                 # сколько последних записей журнала отдаётся клиенту
    'rate': {
        'login_device': 5,              # неудач подряд с одного устройства → блокировка (30 с, дальше ×2, до 5 мин)
        'login_ip': 20,                 # неудач подряд с одного адреса на один аккаунт → блокировка
        'login_ip_all': 60,             # неудач с одного адреса за 10 мин → блокировка 5 мин
        'write_per_s': 40,              # запросов записи в секунду на сессию (пик ×3)
        'audit_per_min': 120            # записей журнала в минуту на сессию
    },
    'webhook': {                        # шлюз уведомлений (плагин TG-WEBHOOK-GATE): адрес и ключ — ТОЛЬКО здесь или в ABAI_WEBHOOK_URL, в интерфейс не попадают
        'url': '',                      # пусто = ничего не отправляется. Telegram: https://api.telegram.org/bot<токен>/sendMessage
        'extra': {},                    # постоянные поля тела запроса; Telegram: {"chat_id": "-100…"} (или ABAI_WEBHOOK_EXTRA='{"chat_id":"…"}')
        'field': 'text',                # поле тела с текстом сообщения (Discord: "content")
        'prefix': 'ARCTIC BUSBAR AI',   # начало каждого сообщения
        'lang': 'ru',                   # язык сообщений по умолчанию: ru | en (плагин может переопределить)
        'timeout_s': 5,                 # сколько ждать ответ получателя
        'min_interval_s': 3             # окно склейки и минимальный промежуток между сообщениями: за это время несколько записей уходят одним сообщением
    },
    'backup': {
        'enabled': True,
        'interval_h': 24,               # автоматическая резервная копия раз в N часов; кнопки в интерфейсе нет
        'keep': 14,                     # сколько копий хранить
        'dir': 'backups',
        'git': {                        # адаптер «репозиторий»: после копии — JSON-выгрузка в рабочую копию git и commit (+ push)
            'enabled': False, 'repo_dir': '', 'remote': 'origin', 'branch': 'main', 'push': False,
            'message': 'ABAI auto-backup {ts}'
        }
    }
}


class Cfg(dict):
    """dict с доступом через точку: cfg.backup.interval_h"""
    __getattr__ = dict.get

    def __setattr__(self, k, v):
        self[k] = v


def _wrap(o):
    if isinstance(o, dict):
        return Cfg({k: _wrap(v) for k, v in o.items()})
    return o


def _merge(base, extra):
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _merge(base[k], v)
        else:
            base[k] = v
    return base


def _bool(s):
    return str(s).strip().lower() in ('1', 'true', 'yes', 'on')


def load(path=None, overrides=None, env=None):
    """→ Cfg. path — JSON-файл (может отсутствовать), overrides — словарь поверх файла (тесты), env — os.environ."""
    cfg = copy.deepcopy(DEFAULTS)
    base_dir = pathlib.Path(__file__).resolve().parents[1]
    if path:
        p = pathlib.Path(path)
        base_dir = p.resolve().parent
        if p.exists():
            with open(p, encoding='utf-8') as f:
                _merge(cfg, json.load(f))
    env = os.environ if env is None else env
    m = {'ABAI_HOST': ('host', str), 'ABAI_PORT': ('port', int), 'ABAI_DATA_DIR': ('data_dir', str), 'ABAI_DEMO': ('demo', _bool),
         'ABAI_PUBLIC_URL': ('public_url', str), 'ABAI_STATIC_DIR': ('static_dir', str)}
    for name, (key, cast) in m.items():
        if name in env and env[name] != '':
            cfg[key] = cast(env[name])
    if env.get('ABAI_CORS'):
        cfg['cors_origins'] = [x.strip() for x in env['ABAI_CORS'].split(',') if x.strip()]
    if env.get('ABAI_BACKUP_INTERVAL_H'):
        cfg['backup']['interval_h'] = float(env['ABAI_BACKUP_INTERVAL_H'])
    if env.get('ABAI_WEBHOOK_URL'):                                                   # токен бота не нужно хранить в файле, который попадёт в публичный репозиторий
        cfg['webhook']['url'] = env['ABAI_WEBHOOK_URL'].strip()
    if env.get('ABAI_WEBHOOK_EXTRA'):
        try:
            ex = json.loads(env['ABAI_WEBHOOK_EXTRA'])
            if isinstance(ex, dict):
                cfg['webhook']['extra'] = ex
        except ValueError:
            pass
    _merge(cfg, overrides)
    cfg['demo'] = cfg['demo'] is True
    for k in ('session_ttl_s', 'qr_ttl_s', 'lead_ttl_s', 'poll_max_s'):
        cfg[k] = float(cfg[k]) if float(cfg[k]) > 0 else DEFAULTS[k]
    cfg['events_ring'] = max(100, int(cfg['events_ring']))
    cfg['port'] = int(cfg['port'])

    def abs_path(s):
        return str((base_dir / s).resolve()) if s and not os.path.isabs(s) else s
    cfg['data_dir'] = abs_path(cfg['data_dir'])
    if cfg['static_dir']:
        cfg['static_dir'] = abs_path(cfg['static_dir'])
    b = cfg['backup']
    b['dir'] = b['dir'] if os.path.isabs(b['dir']) else str(pathlib.Path(cfg['data_dir']) / b['dir'])
    if b['git'].get('repo_dir'):
        b['git']['repo_dir'] = abs_path(b['git']['repo_dir'])
    _webhook(cfg['webhook'])
    cfg['base_dir'] = str(base_dir)
    return _wrap(cfg)


def _webhook(w):
    """Приводит блок webhook к безопасному виду: неверный адрес = шлюз выключен, числа в пределах, в extra — только простые значения."""
    url = w.get('url') if isinstance(w.get('url'), str) else ''
    w['url'] = url.strip() if re.match(r'^https?://[^/\s?#]+', url.strip()) else ''
    ex = w.get('extra') if isinstance(w.get('extra'), dict) else {}
    w['extra'] = {str(k)[:40]: v for k, v in ex.items() if isinstance(v, (str, int, float, bool)) and len(str(v)) <= 200}
    w['field'] = w['field'] if isinstance(w.get('field'), str) and re.match(r'^[A-Za-z_][A-Za-z0-9_]{0,30}$', w['field']) else 'text'
    w['prefix'] = str(w.get('prefix') or '')[:40]
    w['lang'] = w['lang'] if w.get('lang') in ('ru', 'en') else 'ru'
    for k, lo, hi, dflt in (('timeout_s', 1, 30, 5), ('min_interval_s', 0.2, 600, 3)):
        try:
            v = float(w.get(k))
        except (TypeError, ValueError):
            v = dflt
        w[k] = min(hi, max(lo, v))
