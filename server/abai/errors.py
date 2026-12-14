# -*- coding: utf-8 -*-
class ApiError(Exception):
    """Ошибка запроса: HTTP-статус + машинный код причины (клиент по нему выбирает сообщение)."""

    def __init__(self, status, reason, **extra):
        super().__init__(reason)
        self.status, self.reason, self.extra = status, reason, extra

    def body(self):
        d = {'ok': False, 'reason': self.reason}
        d.update(self.extra)
        return d
