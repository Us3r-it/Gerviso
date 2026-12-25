"""Stima di quanto contesto sta usando la conversazione.

È una stima (circa 3,3 caratteri per token in italiano): il conteggio esatto
dipende dal modello, ma basta per avvisare prima che il contesto si riempia.
"""

CHARS_PER_TOKEN = 3.3
WARN_RATIO = 0.75
HIGH_RATIO = 0.90


def estimate_tokens(text):
    return int(len(text) / CHARS_PER_TOKEN) + 1 if text else 0


def estimate_conversation(messages):
    """messages: lista di dict con la chiave 'content'."""
    return sum(estimate_tokens(m["content"]) + 4 + m.get("_image_tokens",0) for m in messages)


def usage_level(used, limit):
    if limit <= 0:
        return "ok"
    ratio = used / limit
    if ratio >= HIGH_RATIO:
        return "high"
    if ratio >= WARN_RATIO:
        return "warn"
    return "ok"
