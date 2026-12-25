"""Memoria personale: note scritte dall'utente, aggiunte alle istruzioni di ogni chat.

Le note selezionate entrano nel messaggio di sistema. Per i modelli esterni serve
il consenso nelle preferenze locali. Le chat temporanee non usano le note.
"""
from .errors import ValidationError

from .context import estimate_tokens

MAX_NOTES = 300
MAX_NOTE_CHARS = 1000

HEADER = ("Note personali dell'utente (le ha scritte lui perché tu le tenga presenti: "
          "usale solo quando servono e non citarle se non è utile):")


def clean_note(text):
    """Una nota è una sola riga: gli a capo diventano spazi, così non può spezzare l'elenco."""
    if not isinstance(text, str):
        raise ValidationError("La nota non può essere vuota.")
    text = " ".join(text.split())
    if not text:
        raise ValidationError("La nota non può essere vuota.")
    if len(text) > MAX_NOTE_CHARS:
        raise ValidationError(f"La nota è troppo lunga: {len(text)} caratteri su un massimo di {MAX_NOTE_CHARS}.")
    return text


def block(notes):
    """Il testo da aggiungere alle istruzioni, dalle sole note attive. Vuoto se non ce ne sono."""
    lines = [f"- {n['text']}" for n in notes if n.get("enabled", True)]
    return "\n".join([HEADER, *lines]) if lines else ""


def note_tokens(text):
    return estimate_tokens(f"- {text}\n")


CATEGORIES = ("Generale", "Preferenze", "Competenze", "Progetti", "Altro")

def category(value):
    if value not in CATEGORIES: raise ValidationError("Categoria non valida.")
    return value

def proposal(text):
    """Extract explicit durable preferences only; never infer or auto-save."""
    import re
    for line in re.split(r"[\n.!?]+", text):
        line = line.strip()
        if 12 <= len(line) <= 300 and re.match(r"(?i)^(preferisco|mi piace usare|di solito uso|vorrei che tu|ricorda che preferisco)\b", line):
            return clean_note(line)
    return None
