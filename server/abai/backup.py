# -*- coding: utf-8 -*-
"""Автоматическая резервная копия: раз в backup.interval_h часов (по умолчанию 24), без кнопки и без участия интерфейса. Настраивается только в config.json.

Что делается за один проход:
  1. согласованная копия базы SQLite (API резервного копирования, сервер не останавливается) → <data>/backups/abai-ГГГГММДД-ЧЧММСС.db;
  2. удаление копий сверх backup.keep;
  3. адаптер «репозиторий» (backup.git.enabled): JSON-выгрузка БЕЗ хешей паролей, токенов, сессий и ключа сервера → рабочая копия git → commit (и push при backup.git.push).
Восстановление — только из командной строки: python3 abai_server.py --restore <файл> [--only settings|prod|all]. Настройки аккаунтов и производственные данные
лежат в разных таблицах, поэтому восстанавливаются независимо (--only settings не трогает журнал, уставки и плагины)."""
import json
import os
import shutil
import sqlite3
import subprocess
import threading
import time

from .db import PROD_TABLES, SETTINGS_TABLES

EXPORT_TABLES = ('docs', 'acct_docs', 'audit', 'rbac')              # хеши паролей, сессии, токены, ключ сервера в выгрузку не входят
SYS = {'id': 'SYS', 'fio': 'PINN-Core', 'role': 'system'}


class Backup:
    def __init__(self, app):
        self.app = app
        self.cfg = app.cfg.backup
        self.stop_ev = threading.Event()
        self.thread = None
        self.lock = threading.Lock()
        self.last_error = ''

    # ---------------------------------------------------------------- один проход
    def run_once(self, reason='auto'):
        with self.lock:
            os.makedirs(self.cfg.dir, exist_ok=True)
            name = 'abai-' + time.strftime('%Y%m%d-%H%M%S', time.localtime()) + '.db'
            dest = os.path.join(self.cfg.dir, name)
            n = 1
            while os.path.exists(dest):                                       # две копии в одну секунду
                dest = os.path.join(self.cfg.dir, name[:-3] + '-%d.db' % n)
                n += 1
            self.app.db.backup_to(dest)
            self.app.db.set_meta('last_backup', str(time.time()))
            self._prune()
            git = self._git(dest) if self.cfg.git.get('enabled') else ''
            self.last_error = git
            try:
                self.app.audit.add_server(SYS, 'CONFIG', 'ev.cfg.autobackup', {}, os.path.basename(dest), '', 'OK' if not git else 'GIT')
            except Exception:
                pass
            return dest

    def _prune(self):
        files = sorted(f for f in os.listdir(self.cfg.dir) if f.startswith('abai-') and f.endswith('.db'))
        for f in files[:max(0, len(files) - int(self.cfg.keep))]:
            try:
                os.remove(os.path.join(self.cfg.dir, f))
            except OSError:
                pass

    def list(self):
        if not os.path.isdir(self.cfg.dir):
            return []
        out = []
        for f in sorted(os.listdir(self.cfg.dir), reverse=True):
            if f.startswith('abai-') and f.endswith('.db'):
                p = os.path.join(self.cfg.dir, f)
                out.append({'name': f, 'size': os.path.getsize(p), 'ts': int(os.path.getmtime(p) * 1000)})
        return out

    # ---------------------------------------------------------------- адаптер репозитория
    def export_json(self, path):
        d = {'app': 'ARCTIC BUSBAR AI', 'ts': int(time.time() * 1000), 'server': self.app.info()['server']}
        for t in EXPORT_TABLES:
            d[t] = [dict(r) for r in self.app.db.q('SELECT * FROM ' + t)]
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False, indent=1)

    def _git(self, db_copy):
        """→ '' при успехе, иначе текст ошибки (резервная копия БД уже сделана — сбой репозитория её не отменяет)."""
        g = self.cfg.git
        repo = g.get('repo_dir')
        if not repo or not os.path.isdir(repo):
            return 'repo_dir не найден'
        try:
            self.export_json(os.path.join(repo, 'abai-backup.json'))
            run = lambda *a: subprocess.run(['git', '-C', repo] + list(a), check=True, capture_output=True, timeout=120)
            run('add', 'abai-backup.json')
            st = subprocess.run(['git', '-C', repo, 'status', '--porcelain'], capture_output=True, timeout=30).stdout
            if st.strip():
                run('commit', '-m', str(g.get('message', 'ABAI auto-backup {ts}')).replace('{ts}', time.strftime('%Y-%m-%d %H:%M:%S')))
                if g.get('push'):
                    run('push', g.get('remote', 'origin'), g.get('branch', 'main'))
            return ''
        except Exception as e:
            return str(e)[:200]

    # ---------------------------------------------------------------- планировщик
    def due_in(self):
        last = float(self.app.db.meta('last_backup', '0') or 0)
        return max(0.0, last + float(self.cfg.interval_h) * 3600 - time.time())

    def start(self):
        if not self.cfg.get('enabled') or float(self.cfg.interval_h) <= 0 or self.thread:
            return
        self.thread = threading.Thread(target=self._loop, name='abai-backup', daemon=True)
        self.thread.start()

    def _loop(self):
        while not self.stop_ev.wait(min(60.0, max(1.0, self.due_in()))):
            if self.due_in() <= 0:
                try:
                    self.run_once('auto')
                except Exception as e:
                    self.last_error = str(e)[:200]
                    self.stop_ev.wait(300)

    def stop(self):
        self.stop_ev.set()


# ------------------------------------------------------------------ восстановление (только из командной строки, сервер остановлен)
def restore(db_path, src, only='all'):
    """Восстановить базу db_path из копии src. only: all — файл целиком; settings — только настройки аккаунтов; prod — всё, кроме настроек."""
    if not os.path.isfile(src):
        raise FileNotFoundError(src)
    if only == 'all':
        shutil.copyfile(src, db_path)
        return ['all']
    tables = SETTINGS_TABLES if only == 'settings' else PROD_TABLES
    c = sqlite3.connect(db_path)
    try:
        c.execute('ATTACH DATABASE ? AS bk', (src,))
        done = []
        for t in tables:
            if c.execute("SELECT 1 FROM bk.sqlite_master WHERE type='table' AND name=?", (t,)).fetchone():
                c.execute('DELETE FROM main.' + t)
                c.execute('INSERT INTO main.%s SELECT * FROM bk.%s' % (t, t))
                done.append(t)
        c.commit()
        return done
    finally:
        c.close()
