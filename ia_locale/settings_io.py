"""Esportazione e importazione delle impostazioni.

Il file contiene la configurazione (le chiavi di config.py, tranne CSS storico, avviso Web e consenso alle note esterne) e le persone con
le loro istruzioni. Il CSS storico rimane inattivo. La rinuncia all’avviso resta locale.
NON contiene chat, allegati, note di memoria né prompt. Attenzione: dentro ci sono le «istruzioni di
base» e, se l'hai scelta, il percorso della cartella dei file: va guardato prima di condividerlo.

L'importazione passa dalla stessa validazione delle Impostazioni («tutto o niente»), ignora le
chiavi che non conosce e permette di vedere cosa cambierebbe prima di applicare.
"""
from .errors import ValidationError

import json
from urllib.parse import urlparse

from . import __version__
from .config import DEFAULTS, LABELS

KIND = "ia-locale-impostazioni"
MAX_BYTES = 1_000_000
MAX_PERSONAS = 100
MAX_PERSONA_NAME = 80
MAX_PERSONA_PROMPT = 20_000
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "[::1]"}
# Voci che non si esportano e, se compaiono in un file, non si importano mai.
NEVER_SHARED = ("profile_photo", "profile_full_name", "browser", "custom_css", "web_warning", "external_memory")


def validate_persona(name, prompt):
    name = " ".join(name.split()) if isinstance(name, str) else ""
    if not name or len(name) > MAX_PERSONA_NAME:
        raise ValidationError(f"Indica un nome da 1 a {MAX_PERSONA_NAME} caratteri per la persona.")
    if not isinstance(prompt, str) or len(prompt) > MAX_PERSONA_PROMPT:
        raise ValidationError(f"Riduci le istruzioni di «{name}» a {MAX_PERSONA_PROMPT} caratteri.")
    return name, prompt


def check_capacity(values, personas, version):
    if len(personas) > MAX_PERSONAS:
        raise ValidationError(f"Sono consentite al massimo {MAX_PERSONAS} persone.")
    text = json.dumps({"kind": KIND, "version": version,
            "config": {k: v for k, v in values.items() if k not in NEVER_SHARED},
            "personas": [{"name": p["name"], "prompt": p["prompt"]} for p in personas]},
            ensure_ascii=False, indent=2)
    if len(text.encode('utf-8')) > MAX_BYTES:
        raise ValidationError("Le preferenze superano 1 MB. Riduci le istruzioni o usa il backup ZIP.")
    return text


def export_text(config_values, personas, version):
    """Il testo del file da salvare."""
    text = check_capacity(config_values, personas, version)
    try:
        _, parsed, _ = parse(text)
        if parsed != [(p['name'], p['prompt']) for p in personas]:
            raise ValidationError("Controlla gli spazi nei nomi delle persone.")
    except ValidationError as exc:
        raise ValidationError(f"{exc} Correggi le persone nelle impostazioni oppure usa lo ZIP completo.") from None
    return text


def parse(text):
    """Legge il file: restituisce (valori della configurazione, [(nome, istruzioni), …], voci scartate).

    Le voci di NEVER_SHARED vengono tolte dai valori e restituite a parte (per dirlo all'utente).

    Solleva ValueError, con un messaggio già in italiano, se il file non è di Gerviso."""
    if not isinstance(text, str) or not text.strip():
        raise ValidationError("Il file è vuoto.")
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise ValidationError("Il file è troppo grande per essere un file di impostazioni.")
    try:
        data = json.loads(text)
    except ValueError:
        raise ValidationError("Il file non è un JSON valido: scegli un file di impostazioni esportato "
                         "da Gerviso.") from None
    if not isinstance(data, dict) or data.get("kind") != KIND:
        raise ValidationError("Questo non sembra un file di impostazioni di Gerviso. "
                         "Scegli un file creato da «Esporta le impostazioni».")
    values = data.get("config", {})
    if not isinstance(values, dict):
        raise ValidationError("Il file è rovinato: la parte «config» non è valida.")
    raw = data.get("personas", [])
    if not isinstance(raw, list):
        raise ValidationError("Il file è rovinato: la parte «personas» non è valida.")
    if len(raw) > MAX_PERSONAS:
        raise ValidationError(f"Il file ha troppe persone (massimo {MAX_PERSONAS}).")
    personas, seen = [], set()
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) \
                or not isinstance(item.get("prompt", ""), str):
            raise ValidationError("Il file è rovinato: una persona non ha nome o istruzioni validi.")
        name, prompt = validate_persona(item['name'], item.get('prompt', ''))
        if name in seen:
            raise ValidationError(f"Nel file la persona «{name}» compare due volte.")
        seen.add(name)
        personas.append((name, prompt))
    blocked = sorted(k for k in values if k in NEVER_SHARED)
    values = {k: v for k, v in values.items() if k not in NEVER_SHARED}
    return values, personas, blocked


def _show(value):
    if isinstance(value, bool):
        return "sì" if value else "no"
    text = " ".join(str(value).split())
    if not text:
        return "(vuoto)"
    return text if len(text) <= 60 else text[:57] + "…"


def make_plan(config, current_personas, text):
    """Cosa cambierebbe importando questo file. Non applica nulla.

    Solleva ValueError se il file o un valore non vanno bene (e allora non si applica niente)."""
    values, personas, blocked = parse(text)
    checked = config.check(values, preview=True)
    changes = [{"key": k, "label": LABELS.get(k, k), "old": _show(config.values[k]), "new": _show(v)}
               for k, v in checked.items() if v != config.values[k]]
    existing = {p["name"]: p["prompt"] for p in current_personas}
    aliases = {" ".join(n.split()) for n in existing if n != " ".join(n.split())}
    if any(n in aliases for n,_ in personas):
        raise ValidationError("Correggi gli spazi nei nomi delle persone già salvate prima di importare.")
    merged = {**existing, **dict(personas)}
    check_capacity({**config.values, **checked},
                   [dict(name=n, prompt=t) for n,t in merged.items()], __version__)
    new = [n for n, _ in personas if n not in existing]
    changed = [n for n, prompt in personas if n in existing and existing[n] != prompt]
    warnings = []
    if "provider_profiles" in checked and checked["provider_profiles"] != config.values["provider_profiles"]:
        warnings.append("I collegamenti provider cambieranno: verifica gli endpoint e il destinatario prima di generare. Le credenziali non sono incluse.")
    if "web_search" in checked and checked["web_search"] != config.values["web_search"]:
        warnings.append("Cambiano i collegamenti di ricerca web: verifica destinazioni e condizioni prima di attivare il web. Le chiavi non sono incluse.")
    url = checked.get("ollama_url")
    if url and url != config.values["ollama_url"] and (urlparse(url).hostname or "") not in LOCAL_HOSTS:
        warnings.append("L’indirizzo di Ollama non è su questo computer: le tue conversazioni "
                        "verrebbero mandate a quell’indirizzo. Importa solo se lo conosci e ti fidi.")
    return {"changes": changes, "unchanged": len(checked) - len(changes),
            "ignored": sorted(k for k in values if k not in DEFAULTS), "blocked": blocked,
            "personas_new": new, "personas_changed": changed,
            "personas_same": len(personas) - len(new) - len(changed),
            "warnings": warnings, "empty": not (changes or new or changed)}


def apply(config, storage, text):
    """Applica il file. Prima controlla tutto; se il salvataggio fallisce rimette com'era."""
    values, personas, _blocked = parse(text)
    checked = config.check(values)
    before = dict(config.values)
    config.values.update(checked)
    try:
        config.save()
        storage.merge_personas(personas)
    except Exception:
        config.values = before
        try:
            config.save()
        except OSError:
            pass
        raise
