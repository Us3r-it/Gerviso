"""Chiusura dell'istanza locale dopo l'ultima scheda del browser."""
import threading
import time


class BrowserSession:
    # I browser possono diradare i timer delle schede non visibili.
    TIMEOUT = 180
    RELOAD_GRACE = 5

    def __init__(self):
        self.quit = threading.Event()
        self._lock = threading.Lock()
        self._tabs = {}
        self._closed = {}
        self._deadline = time.monotonic() + self.TIMEOUT

    def visit(self, tab, *, restored=False):
        if not tab:
            return
        with self._lock:
            # Una richiesta rimasta in transito non deve riaprire una scheda.
            if restored:
                self._closed.pop(tab, None)
            if tab not in self._closed:
                self._tabs[tab] = time.monotonic() + self.TIMEOUT

    def leave(self, tab):
        with self._lock:
            now = time.monotonic()
            self._closed[tab] = now + self.TIMEOUT
            self._tabs.pop(tab, None)
            if not self._tabs:
                self._deadline = now + self.RELOAD_GRACE

    def expired(self):
        with self._lock:
            now = time.monotonic()
            for group in (self._tabs, self._closed):
                for tab, deadline in list(group.items()):
                    if now >= deadline:
                        del group[tab]
            return not self._tabs and now >= self._deadline

    def wait(self, desktop):
        while not self.quit.wait(0.5 if desktop else 30):
            if self.expired() and desktop:
                return
