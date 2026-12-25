"""Piccole funzioni sui testi."""


def make_title(text, limit=48):
    """Titolo di una chat: le prime parole del primo messaggio."""
    title = " ".join(text.split())
    return title if len(title) <= limit else title[: limit - 1].rstrip() + "…"
