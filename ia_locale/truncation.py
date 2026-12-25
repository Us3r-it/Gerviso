"""Riconosce le risposte che sembrano tagliate a metà."""

import re

# Stessa regola della pagina (Markdown.render): l’apertura di un blocco è una riga che inizia con ```
_FENCE = re.compile(r"^\s*```", re.MULTILINE)


def fences_open(content, carried_open=False):
    """True se alla fine del testo c'è un blocco di codice aperto.

    `carried_open`: il testo continua un blocco rimasto aperto nella risposta precedente."""
    return (len(_FENCE.findall(content or "")) + (1 if carried_open else 0)) % 2 == 1


def truncation_reason(content, finish, carried_open=False):
    """Perché una risposta sembra incompleta: 'length', 'open_code' oppure None.

    `finish` è il motivo di fine registrato quando la risposta è stata salvata:
    'length' = Ollama si è fermato per il limite di lunghezza (o di contesto);
    'stop' = fine normale; 'stopped' = fermata dall'utente (non è un taglio: l'ha voluto lui);
    None = messaggio vecchio, senza informazioni (non si dice niente).
    Con una fine normale, un blocco di codice rimasto aperto vuol dire che la risposta è tagliata.
    Dopo un «Continua» la risposta chiude il blocco aperto prima: per questo conta `carried_open`."""
    if finish == "length":
        return "length"
    if finish == "stop" and fences_open(content, carried_open):
        return "open_code"
    return None
