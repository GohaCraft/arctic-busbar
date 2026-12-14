#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ARCTIC BUSBAR AI — сервер синхронизации (только стандартная библиотека Python ≥ 3.9, никаких pip-пакетов).

  python3 server/abai_server.py                       # запуск с server/config.json; в нём static_dir «..» (путь от папки конфигурации) — клиент раздаётся с того же адреса: http://<адрес>:8787/
  python3 server/abai_server.py --port 8788           # другой порт
  python3 server/abai_server.py --static /путь/к/сайту    # раздать другую папку (в командной строке относительный путь считается от ТЕКУЩЕЙ папки, а не от config.json)
  python3 server/abai_server.py --prod                # боевой режим: без демо-данных, PIN жюри и сценариев испытаний
  python3 server/abai_server.py --set-password eng.rza    # задать пароль учётной записи (спросит дважды, без эха)
  python3 server/abai_server.py --backup-now          # разовая резервная копия
  python3 server/abai_server.py --webhook-test        # проверить шлюз уведомлений (плагин TG-WEBHOOK-GATE): отправить тестовое сообщение
  python3 server/abai_server.py --restore data/backups/abai-….db --only settings|prod|all   (сервер остановлен)
"""
import argparse
import getpass
import os
import signal
import socket
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from abai import SERVER_VERSION, config                      # noqa: E402


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))                      # пакет не отправляется: только выбор интерфейса
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return '127.0.0.1'


def main(argv=None):
    ap = argparse.ArgumentParser(description='ARCTIC BUSBAR AI sync server')
    ap.add_argument('--config', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'config.json'))
    ap.add_argument('--host')
    ap.add_argument('--port', type=int)
    ap.add_argument('--data')
    ap.add_argument('--static', help='раздавать клиент из этой папки; относительный путь считается от ТЕКУЩЕЙ папки (по умолчанию — static_dir из config.json: «..» = корень проекта)')
    ap.add_argument('--public-url')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--demo', action='store_true')
    g.add_argument('--prod', action='store_true')
    ap.add_argument('--set-password', metavar='LOGIN')
    ap.add_argument('--backup-now', action='store_true')
    ap.add_argument('--webhook-test', action='store_true')
    ap.add_argument('--restore', metavar='FILE')
    ap.add_argument('--only', choices=('all', 'settings', 'prod'), default='all')
    ap.add_argument('--version', action='store_true')
    ap.add_argument('--quiet', action='store_true')
    a = ap.parse_args(argv)
    if a.version:
        print(SERVER_VERSION)
        return 0
    ov = {}
    if a.host:
        ov['host'] = a.host
    if a.port is not None:
        ov['port'] = a.port
    if a.data:
        ov['data_dir'] = os.path.abspath(a.data)
    if a.static is not None:
        ov['static_dir'] = os.path.abspath(a.static)
    if a.public_url:
        ov['public_url'] = a.public_url
    if a.demo:
        ov['demo'] = True
    if a.prod:
        ov['demo'] = False
    cfg = config.load(a.config, ov)

    if a.restore:
        from abai.backup import restore
        os.makedirs(cfg.data_dir, exist_ok=True)
        done = restore(os.path.join(cfg.data_dir, 'abai.db'), a.restore, a.only)
        print('Восстановлено (%s): %s' % (a.only, ', '.join(done)))
        return 0

    from abai.app import App
    from abai.httpd import make_server
    app = App(cfg)
    if a.set_password:
        from abai import users
        p1 = getpass.getpass('Новый пароль: ')
        if len(p1) < 8 or p1 != getpass.getpass('Повторите: '):
            print('Пароль короче 8 символов или не совпал')
            return 2
        print('Готово' if users.set_password(app.db, a.set_password, p1) else 'Нет такого логина')
        return 0
    if a.backup_now:
        print(app.backup.run_once('manual'))
        return 0
    if a.webhook_test:
        ok, info = app.notify.test_message()
        print(('Отправлено' if ok else 'НЕ отправлено') + ': ' + info + ('' if ok or info != 'NOT_CONFIGURED' else ' — адрес не задан (webhook.url в config.json или ABAI_WEBHOOK_URL)'))
        return 0 if ok else 1

    srv = make_server(app, quiet=a.quiet)
    app.backup.start()
    scheme = 'https' if cfg.tls.get('cert') else 'http'
    port = srv.server_address[1]
    print('ARCTIC BUSBAR AI · сервер синхронизации %s · %s' % (SERVER_VERSION, 'DEMO' if cfg.demo else 'БОЕВОЙ РЕЖИМ'))
    print('  API:     %s://127.0.0.1:%d/api/v1/health' % (scheme, port))
    print('  В сети:  %s://%s:%d/api/v1/health' % (scheme, lan_ip(), port))
    if cfg.static_dir:
        print('  Клиент:  %s://%s:%d/' % (scheme, lan_ip(), port))
        if not os.path.isfile(os.path.join(cfg.static_dir, 'index.html')):
            print('  ВНИМАНИЕ: в папке «%s» нет index.html — страница по адресу / не откроется. Ключ --static считается от ТЕКУЩЕЙ папки; из корня проекта запускайте без него (в server/config.json уже стоит static_dir «..»).' % cfg.static_dir)
    print('  База:    %s   ·   автокопия раз в %s ч → %s' % (os.path.join(cfg.data_dir, 'abai.db'), cfg.backup.interval_h, cfg.backup.dir))
    print('  Уведомления (TG-WEBHOOK-GATE): %s' % ('адрес задан, отправляет только при включённом плагине' if app.notify.configured() else 'адрес не задан — плагин ничего не отправляет'))
    if not cfg.demo:
        from abai import users, passwords
        rows = app.db.q('SELECT login, hash FROM users')
        if any(passwords.verify_password(p, r['hash']) for r in rows for p in ('admin123', 'operator123', 'jury123')):
            print('  ВНИМАНИЕ: у части учётных записей остались демо-пароли — задайте свои: --set-password <логин>')
    stop = threading.Event()

    def bye(*_):
        stop.set()
    signal.signal(signal.SIGINT, bye)
    signal.signal(signal.SIGTERM, bye)
    t = threading.Thread(target=srv.serve_forever, kwargs={'poll_interval': 0.2}, daemon=True)
    t.start()
    stop.wait()
    app.hub.close()
    srv.shutdown()
    app.close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
