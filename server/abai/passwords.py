# -*- coding: utf-8 -*-
"""Пароли: PBKDF2-HMAC-SHA256 в формате passlib «$pbkdf2-sha256$раунды$соль$хеш» (adapted base64) — те же хеши, что в клиентском моке."""
import base64
import hashlib
import hmac
import os

ROUNDS = 29000


def _ab64d(s):
    s = s.replace('.', '+')
    return base64.b64decode(s + '=' * (-len(s) % 4))


def _ab64e(b):
    return base64.b64encode(b).decode('ascii').rstrip('=').replace('+', '.')


def hash_password(pw, rounds=ROUNDS):
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac('sha256', pw.encode('utf-8'), salt, rounds, 32)
    return '$pbkdf2-sha256$%d$%s$%s' % (rounds, _ab64e(salt), _ab64e(dk))


def verify_password(pw, h):
    """Сравнение за постоянное время; любой разбор с ошибкой = False."""
    try:
        _, alg, rounds, salt, chk = h.split('$')
        if alg != 'pbkdf2-sha256':
            return False
        rounds = int(rounds)
        if not 1000 <= rounds <= 1000000:
            return False
        want = _ab64d(chk)
        got = hashlib.pbkdf2_hmac('sha256', pw.encode('utf-8'), _ab64d(salt), rounds, len(want))
        return hmac.compare_digest(want, got)
    except Exception:
        return False


# хеш «несуществующего» пароля: неизвестный логин проверяется столько же, сколько неверный пароль (нет тайминговой утечки)
DUMMY_HASH = '$pbkdf2-sha256$29000$EzrfWvACL.1knx1T5UpEyQ$yEsIphXHGjF4mtZF0zN2fhcwmn0eWMZRqyH.na.b.Zo'
