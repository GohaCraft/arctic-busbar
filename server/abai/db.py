# -*- coding: utf-8 -*-
"""SQLite: одно соединение под общей блокировкой (нагрузка — десятки клиентов, запросы короткие). WAL, внешние ключи, транзакции.

Хранилище разделено по назначению (требование «производственная БД отдельно от настроек»):
  • docs, audit, sessions, users/rbac, pwd_*, tokens — ПРОИЗВОДСТВЕННЫЕ данные;
  • acct_docs — НАСТРОЙКИ АККАУНТОВ (интерфейс, раскладка графа): меняются независимо и могут восстанавливаться отдельно.
"""
import contextlib
import json
import sqlite3
import threading
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, code TEXT NOT NULL, fio TEXT NOT NULL, role TEXT NOT NULL,
  role_label TEXT NOT NULL, hash TEXT NOT NULL, base_perms TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS rbac(
  user_id TEXT NOT NULL, perm TEXT NOT NULL, value INTEGER NOT NULL, ts REAL NOT NULL, by TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(user_id, perm));
CREATE TABLE IF NOT EXISTS sessions(
  sid TEXT PRIMARY KEY, tok TEXT UNIQUE NOT NULL, user_id TEXT NOT NULL, via TEXT NOT NULL, dev TEXT NOT NULL,
  dev_name TEXT NOT NULL, ua TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', created REAL NOT NULL, seen REAL NOT NULL,
  exp REAL NOT NULL, revoked REAL, revoked_by TEXT, reason TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS docs(name TEXT PRIMARY KEY, rev INTEGER NOT NULL, val TEXT NOT NULL, ts REAL NOT NULL, by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS acct_docs(
  uid TEXT NOT NULL, name TEXT NOT NULL, rev INTEGER NOT NULL, val TEXT NOT NULL, ts REAL NOT NULL, PRIMARY KEY(uid, name));
CREATE TABLE IF NOT EXISTS audit(
  n INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, uid TEXT NOT NULL, usr TEXT NOT NULL, role TEXT NOT NULL, cat TEXT NOT NULL,
  k TEXT NOT NULL, p TEXT NOT NULL, node TEXT NOT NULL, old TEXT NOT NULL, nw TEXT NOT NULL, undo TEXT, rb INTEGER NOT NULL DEFAULT 0,
  sid TEXT, dev TEXT, lid TEXT);
CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
CREATE UNIQUE INDEX IF NOT EXISTS audit_lid ON audit(sid, lid) WHERE lid IS NOT NULL AND lid <> '';
CREATE TABLE IF NOT EXISTS pwd_req(
  id TEXT PRIMARY KEY, ts REAL NOT NULL, user_id TEXT NOT NULL, login TEXT NOT NULL, code TEXT NOT NULL, fio TEXT NOT NULL, text TEXT NOT NULL,
  to_addr TEXT NOT NULL, status TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', resolved REAL NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  used_ts REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pwd_last(user_id TEXT PRIMARY KEY, ts REAL NOT NULL);
CREATE TABLE IF NOT EXISTS pwd_tmp(user_id TEXT PRIMARY KEY, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pwd_plain(req_id TEXT PRIMARY KEY, ct TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(jti TEXT PRIMARY KEY, kind TEXT NOT NULL, uid TEXT NOT NULL, exp REAL NOT NULL, used REAL);
"""

# что входит в «настройки» (acct_docs) и «производство» — для раздельного восстановления из резервной копии
PROD_TABLES = ('meta', 'users', 'rbac', 'docs', 'audit', 'pwd_req', 'pwd_last', 'pwd_tmp', 'pwd_plain')
SETTINGS_TABLES = ('acct_docs',)


class Database:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.c = sqlite3.connect(path, timeout=15, isolation_level=None, check_same_thread=False)
        self.c.row_factory = sqlite3.Row
        for p in ('journal_mode=WAL', 'synchronous=NORMAL', 'foreign_keys=ON', 'busy_timeout=15000'):
            self.c.execute('PRAGMA ' + p)
        with self.lock:
            self.c.executescript(SCHEMA)

    def q(self, sql, args=()):
        with self.lock:
            return self.c.execute(sql, args).fetchall()

    def one(self, sql, args=()):
        rows = self.q(sql, args)
        return rows[0] if rows else None

    def x(self, sql, args=()):
        with self.lock:
            return self.c.execute(sql, args)

    @contextlib.contextmanager
    def tx(self):
        """Транзакция с блокировкой записи: либо всё, либо ничего."""
        with self.lock:
            self.c.execute('BEGIN IMMEDIATE')
            try:
                yield self.c
            except BaseException:
                self.c.execute('ROLLBACK')
                raise
            else:
                self.c.execute('COMMIT')

    # ---- meta ----
    def meta(self, k, d=None):
        r = self.one('SELECT v FROM meta WHERE k=?', (k,))
        return r['v'] if r else d

    def set_meta(self, k, v):
        self.x('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', (k, str(v)))

    def backup_to(self, dest):
        """Согласованная копия «на лету» (API резервного копирования SQLite)."""
        with self.lock:
            out = sqlite3.connect(dest)
            try:
                self.c.backup(out)
            finally:
                out.close()

    def close(self):
        with self.lock:
            try:
                self.c.close()
            except Exception:
                pass


def jdump(v):
    return json.dumps(v, ensure_ascii=False, separators=(',', ':'))


def now():
    return time.time()
