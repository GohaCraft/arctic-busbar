#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ARCTIC BUSBAR AI: tools/release.py  (ЭТАП 6) — выпуск версии для сайта на GitHub Pages и для приложения.

Зачем. Сайт жюри открывается по QR с телефонов, а команда работает в приложении на ПК. Браузеры кэшируют скрипты и стили, поэтому после выкладки новой сборки
на одном устройстве может оказаться «смесь» старых и новых файлов, а версия в подписи — не соответствовать реальному коду. Этот инструмент делает выпуск проверяемым:

  1. версия записывается ОДИН раз и разносится везде, где она нужна (scripts/core/config.js, запасное значение в scripts/core/store.js, version.json,
     заголовки файлов «ARCTIC BUSBAR AI vX:», версия сервера server/abai/__init__.py — без суффикса «-prod»);
  2. к каждому скрипту и стилю в index.html добавляется штамп ?v=<хеш содержимого файла>: изменился файл — изменился адрес — браузер берёт свежий, не смешивает;
  3. в index.html и version.json пишется общий «отпечаток сборки» (<meta name="abai-build">): клиент (scripts/core/update-watcher.js) раз в UPDATE_CHECK_S секунд
     читает version.json и предлагает обновиться, если версия выше ИЛИ при той же версии отличается отпечаток.

Использование:
  python3 tools/release.py                                  показать состояние, ничего не менять
  python3 tools/release.py 2.5.1-prod --notes "что нового"  поставить версию, пересчитать штампы, записать version.json
  python3 tools/release.py --stamp                          пересчитать штампы и отпечаток (после любой правки файлов, перед упаковкой)
  python3 tools/release.py --check                          проверка согласованности; код возврата 1, если что-то расходится (для тестов и CI)
Зависимостей нет (только стандартная библиотека Python 3.8+)."""
import hashlib
import json
import os
import re
import sys
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SEMVER = re.compile(r'^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$')
HEADER = re.compile(r'ARCTIC BUSBAR AI v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?:')
CFG = 'scripts/core/config.js'
STORE = 'scripts/core/store.js'
INDEX = 'index.html'
VJSON = 'version.json'
SRV = 'server/abai/__init__.py'
SKIP_DIRS = {'node_modules', '__pycache__', 'out', 'data', 'backups', '.git'}
HEADER_EXT = ('.js', '.css', '.html', '.py', '.md', '.psv', '.json', '.sh')
ASSET = re.compile(r'(<(?:script|link)\b[^>]*?\b(?:src|href)=")((?:scripts|styles|assets)/[^"?#]+\.(?:js|css|svg|png|webp|woff2?))(?:\?v=[0-9a-f]+)?(")')
META = re.compile(r'<meta name="abai-build" content="[0-9a-f]*">')


def read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


def write(rel, text):
    with open(os.path.join(ROOT, rel), 'w', encoding='utf-8', newline='') as f:
        f.write(text)


def sha(rel):
    with open(os.path.join(ROOT, rel), 'rb') as f:
        return hashlib.sha1(f.read()).hexdigest()[:8]


def walk():
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            if name.endswith(HEADER_EXT):
                yield os.path.relpath(os.path.join(base, name), ROOT).replace(os.sep, '/')


def current_version():
    m = re.search(r"VERSION:\s*'([^']+)'", read(CFG))
    return m.group(1) if m else None


def assets_of(html):
    return [m.group(2) for m in ASSET.finditer(html)]


def build_stamp(html):
    h = hashlib.sha1()
    for rel in assets_of(html):
        h.update(rel.encode() + b':' + sha(rel).encode() + b';')
    return h.hexdigest()[:10]


def stamp_index():
    """Штампы ?v= у ресурсов + <meta name="abai-build">. Возвращает отпечаток сборки."""
    html = read(INDEX)
    html = ASSET.sub(lambda m: m.group(1) + m.group(2) + '?v=' + sha(m.group(2)) + m.group(3), html)
    fp = build_stamp(html)
    tag = '<meta name="abai-build" content="%s">' % fp
    html = META.sub(tag, html) if META.search(html) else html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + tag, 1)
    write(INDEX, html)
    return fp


def set_version(ver, notes):
    cfg = read(CFG)
    cfg2 = re.sub(r"(VERSION:\s*')[^']+(')", lambda m: m.group(1) + ver + m.group(2), cfg, count=1)
    write(CFG, cfg2)
    st = read(STORE)
    write(STORE, re.sub(r"(\(g\.ABAI_CONFIG && g\.ABAI_CONFIG\.VERSION\) \|\| ')[^']+(')", lambda m: m.group(1) + ver + m.group(2), st, count=1))
    base = ver.split('-')[0]
    if os.path.exists(os.path.join(ROOT, SRV)):
        s = read(SRV)
        write(SRV, re.sub(r"(SERVER_VERSION = ')[^']+(')", lambda m: m.group(1) + base + m.group(2), s, count=1))
    n = 0
    for rel in walk():
        if rel == VJSON:
            continue
        text = read(rel)
        new = HEADER.sub('ARCTIC BUSBAR AI v%s:' % ver, text)
        if new != text:
            write(rel, new)
            n += 1
    return n


def write_version_json(ver, fp, notes):
    prev = {}
    if os.path.exists(os.path.join(ROOT, VJSON)):
        try:
            prev = json.loads(read(VJSON))
        except ValueError:
            prev = {}
    doc = {'app': 'ARCTIC BUSBAR AI', 'version': ver, 'build': fp, 'date': time.strftime('%Y-%m-%d'),
           'notes': notes if notes is not None else prev.get('notes', '')}
    write(VJSON, json.dumps(doc, ensure_ascii=False, indent=2) + '\n')
    return doc


def check():
    bad = []
    ver = current_version()
    if not ver or not SEMVER.match(ver):
        bad.append('config.js: VERSION не найдена или не X.Y.Z[-метка]')
        return bad
    st = read(STORE)
    if ("|| '%s'" % ver) not in st:
        bad.append('store.js: запасное значение версии не совпадает с config.js (%s)' % ver)
    try:
        vj = json.loads(read(VJSON))
    except (OSError, ValueError):
        vj = None
        bad.append('version.json отсутствует или повреждён')
    html = read(INDEX)
    fp = build_stamp(html)
    m = re.search(r'<meta name="abai-build" content="([0-9a-f]*)">', html)
    if not m:
        bad.append('index.html: нет <meta name="abai-build">')
    elif m.group(1) != fp:
        bad.append('index.html: отпечаток сборки устарел (%s ≠ %s): запустите tools/release.py --stamp' % (m.group(1), fp))
    for mm in ASSET.finditer(html):
        got = re.search(r'\?v=([0-9a-f]+)', mm.group(0))
        if not got or got.group(1) != sha(mm.group(2)):
            bad.append('index.html: устарел штамп у %s' % mm.group(2))
    if vj:
        if vj.get('version') != ver:
            bad.append('version.json: версия %s ≠ %s' % (vj.get('version'), ver))
        if m and vj.get('build') != m.group(1):
            bad.append('version.json: отпечаток %s ≠ index.html %s' % (vj.get('build'), m.group(1)))
    if os.path.exists(os.path.join(ROOT, SRV)):
        sv = re.search(r"SERVER_VERSION = '([^']+)'", read(SRV))
        if not sv or sv.group(1) != ver.split('-')[0]:
            bad.append('server/abai/__init__.py: SERVER_VERSION не совпадает с %s' % ver.split('-')[0])
    for rel in walk():
        if rel == VJSON:
            continue
        for h in HEADER.findall(read(rel)):
            if h != 'ARCTIC BUSBAR AI v%s:' % ver:
                bad.append('%s: заголовок «%s» не совпадает с версией %s' % (rel, h, ver))
                break
    return bad


def main(argv):
    notes = None
    if '--notes' in argv:
        i = argv.index('--notes')
        notes = argv[i + 1] if i + 1 < len(argv) else ''
        del argv[i:i + 2]
    if '--check' in argv:
        bad = check()
        for b in bad:
            print('✗ ' + b)
        print('согласовано' if not bad else 'расхождений: %d' % len(bad))
        return 1 if bad else 0
    if '--stamp' in argv:
        ver = current_version()
        fp = stamp_index()
        write_version_json(ver, fp, notes)
        print('версия %s, отпечаток сборки %s, ресурсов со штампом: %d' % (ver, fp, len(assets_of(read(INDEX)))))
        return 0
    pos = [a for a in argv if not a.startswith('--')]
    if not pos:
        print('версия: %s; version.json: %s' % (current_version(), json.loads(read(VJSON)) if os.path.exists(os.path.join(ROOT, VJSON)) else 'нет'))
        bad = check()
        print('согласовано' if not bad else '\n'.join('✗ ' + b for b in bad))
        return 1 if bad else 0
    ver = pos[0]
    if not SEMVER.match(ver):
        print('версия должна быть вида 2.5.1 или 2.5.1-prod')
        return 2
    n = set_version(ver, notes)
    fp = stamp_index()
    doc = write_version_json(ver, fp, notes)
    print('версия %s, заголовков файлов обновлено: %d, отпечаток %s, version.json записан (%s)' % (ver, n, fp, doc['date']))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
