"""Impostazioni dell'applicazione, salvate in un file JSON."""
from .errors import ValidationError

import json
from urllib.parse import urlsplit
import tempfile
import os
import re
from .web_search import validate_settings
from pathlib import Path

APP_NAME = "ia_locale"


def config_dir():
    base = os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")
    return Path(base) / APP_NAME


def data_dir():
    base = os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")
    return Path(base) / APP_NAME


DEFAULTS = {
    "ollama_url": "http://localhost:11434",
    "default_model": "llama3.1:8b",
    "provider_profiles": [],
    "web_search": validate_settings({}),
    "web_warning": True,
    "system_prompt": (
        "Rispondi in italiano, in modo chiaro e conciso. "
        "Se non sei sicuro di un'informazione, dillo invece di inventarla."
    ),
    "num_ctx": 8192,
    "smart_context": True,
    "memory_enabled": True,
    "external_memory": False,
    "memory_suggestions": False,
    "attachment_mode": "auto",
    "temperature": 0.7,
    "top_p": 0.9,
    "max_tokens": 0,          # 0 = nessun limite
    "repeat_penalty": 1.1,
    "think": "spento",
    "keep_alive": "predefinito",
    "save_mode": "download",
    "save_dir": "",
    "theme": "system",
    "temporary_layout": "both",
    "temporary_ram_mib": 0,
    "thinking_display": "collapse",
    "message_map": "auto",
    "sidebar_left_width": 260,
    "sidebar_right_width": 300,
    "browser": "", "profile_full_name": "", "profile_photo": "",
    "profile_name": "",
    "profile_avatar": "user",
    "font_size": 15,
    "color_accent": "",       # i tre colori del tema personalizzato ("" = predefinito del tema)
    "color_bg": "",
    "color_text": "",
    "font_family": "",        # "" = carattere di sistema; serif / mono
    "custom_css": "",         # Archivio inerte per compatibilità con i backup
    "line_numbers": False,    # numeri di riga accanto al codice
    "send_key": "enter",      # enter = Invio invia; ctrl_enter = Ctrl+Invio invia, Invio va a capo
    "compact": False,         # interfaccia più fitta
    "column_width": 820,      # larghezza della colonna della chat, in pixel
}

THINK_VALUES = ("spento", "acceso")
# Per quanto tenere il modello in RAM dopo l'ultima risposta. «predefinito» = non dico nulla a
# Ollama, che usa i suoi 5 minuti (o il valore di OLLAMA_KEEP_ALIVE se l'utente l'ha impostato).
# Dove vanno i file salvati dai blocchi di codice: nella cartella dei download, in una cartella scelta
# dall'utente, oppure «Salva con nome» ogni volta.
SAVE_MODES = ("download", "custom", "ask")
KEEP_ALIVE_VALUES = {"predefinito": None, "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h",
                     "4h": "4h", "sempre": -1, "immediato": 0}
THEME_VALUES = ("dark", "light", "custom", "system")
SEND_KEYS = ("enter", "ctrl_enter")      # Invio invia / Ctrl+Invio invia (Invio va a capo)
FONT_FAMILY_VALUES = ("", "serif", "mono")
COLOR_KEYS = ("color_accent", "color_bg", "color_text")
MAX_CUSTOM_CSS = 20000

# chiave -> (tipo, minimo, massimo)
LIMITS = {
    "num_ctx": (int, 512, 1048576),
    "temporary_ram_mib": (int, 0, 2048),
    "temperature": (float, 0.0, 2.0),
    "top_p": (float, 0.0, 1.0),
    "max_tokens": (int, 0, 32768),
    "repeat_penalty": (float, 0.5, 2.0),
    "font_size": (int, 12, 20),
    "column_width": (int, 560, 1400),
    "sidebar_left_width": (int, 200, 420),
    "sidebar_right_width": (int, 240, 460),
}

LABELS = {
    "ollama_url": "Indirizzo di Ollama",
    "default_model": "Modello predefinito",
    "system_prompt": "Istruzioni di base",
    "num_ctx": "Dimensione del contesto",
    "smart_context": "Gestione intelligente del contesto",
    "memory_enabled": "Memoria personale",
    "external_memory": "Note per modelli esterni",
    "memory_suggestions": "Proposte di memoria",
    "attachment_mode": "Modalità allegati",
    "temperature": "Creatività",
    "top_p": "Varietà delle parole",
    "max_tokens": "Lunghezza massima",
    "repeat_penalty": "Anti-ripetizione",
    "think": "Thinking",
    "web_warning": "Avviso di attivazione Web",
    "keep_alive": "Tempo in memoria",
    "save_mode": "Dove salvare i file",
    "save_dir": "Cartella dei file",
    "theme": "Tema",
    "temporary_layout": "Disposizione chat temporanea",
    "temporary_ram_mib": "Soglia archivio temporaneo (MiB)",
    "thinking_display": "Visualizzazione ragionamento",
    "message_map": "Mappa messaggi",
    "sidebar_left_width": "Larghezza barra sinistra",
    "sidebar_right_width": "Larghezza barra destra",
    "browser": "Browser", "profile_full_name": "Nome completo", "profile_photo": "Foto profilo",
    "profile_name": "Nome profilo locale",
    "profile_avatar": "Avatar locale",
    "font_size": "Dimensione del carattere",
    "color_accent": "Colore accento",
    "color_bg": "Colore sfondo",
    "color_text": "Colore testo",
    "font_family": "Carattere",
    "custom_css": "CSS personalizzato",
    "line_numbers": "Numeri di riga nel codice",
    "send_key": "Tasto per inviare",
    "compact": "Interfaccia compatta",
    "column_width": "Larghezza della colonna",
}


class Config:
    def __init__(self, path=None):
        self.path = Path(path) if path else config_dir() / "config.json"
        if path is None:
            self.path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            self.path.parent.chmod(0o700)
        if self.path.is_file() and not self.path.is_symlink():
            self.path.chmod(0o600)
        self.values = dict(DEFAULTS)
        self.load()

    def __getitem__(self, key):
        return self.values[key]

    def load(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not isinstance(data, dict):
            return
        for key, value in data.items():
            if key in DEFAULTS:
                try:
                    self.values[key] = self._coerce(key, value)
                except ValueError:
                    pass  # valore rovinato: resta quello predefinito

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.path.parent,delete=False) as f:
            tmp=Path(f.name)
        try:
            tmp.write_text(json.dumps(self.values, indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.path)
        finally:
            tmp.unlink(missing_ok=True)

    def check(self, new_values, *, preview=False):
        """Controlla tutti i valori senza applicarli. Restituisce quelli validi (le chiavi sconosciute
        si ignorano); se uno è sbagliato solleva ValueError."""
        checked = {k: self._coerce(k, v) for k, v in new_values.items() if k in DEFAULTS}
        if not preview and "ollama_url" in checked:
            url=urlsplit(checked["ollama_url"])
            if url.scheme!="https" and url.hostname not in ("localhost","127.0.0.1","::1"):
                raise ValidationError("Ollama remoto richiede HTTPS con porta esplicita.")
        merged = {**self.values, **checked}
        if merged["save_mode"] == "custom" and not merged["save_dir"]:
            raise ValidationError("Per «Un'altra cartella» scrivi o scegli la cartella.")
        return checked

    def update(self, new_values):
        """Controlla tutti i valori prima di applicarli: o tutto o niente."""
        self.values.update(self.check(new_values))

    def save_folder(self):
        """La cartella in cui salvare i file generati (None = chiedere ogni volta)."""
        from .files import save_directory
        return save_directory(self.values["save_mode"], self.values["save_dir"])

    def keep_alive(self):
        """Il valore da mandare a Ollama (None = non mandare nulla)."""
        return KEEP_ALIVE_VALUES[self.values["keep_alive"]]

    def reset(self):
        self.values = dict(DEFAULTS)

    @staticmethod
    def _coerce(key, value):
        if key == "web_search":
            from .web_search import validate_settings
            return validate_settings(value)
        if key == "provider_profiles":
            from .backends.compatible import validate_profiles
            return validate_profiles(value)
        label = LABELS.get(key, key)
        if key in LIMITS:
            kind, low, high = LIMITS[key]
            try:
                if isinstance(value, str):
                    value = value.strip().replace(",", ".")
                number = float(value)
                if kind is int:
                    number = int(number)
            except (TypeError, ValueError, OverflowError):
                raise ValidationError(f"«{label}» deve essere un numero.") from None
            if not low <= number <= high:
                raise ValidationError(f"«{label}» deve essere tra {str(low).replace('.', ',')} e {str(high).replace('.', ',')}.")
            return number
        if key == "think":
            if value == "auto": return "spento"
            if value not in THINK_VALUES:
                raise ValidationError("«Thinking» deve essere spento o acceso.")
            return value
        if key == "save_mode":
            if value not in SAVE_MODES:
                raise ValidationError("«Dove salvare i file» deve essere uno tra: " + ", ".join(SAVE_MODES) + ".")
            return value
        if key == "save_dir":
            text = str(value or "").strip()
            if len(text) > 500:
                raise ValidationError("«Cartella dei file» è troppo lunga.")
            if text and not os.path.isabs(os.path.expanduser(text)):
                raise ValidationError("«Cartella dei file» deve essere un percorso completo, "
                                 "per esempio /home/nome/Documenti.")
            return text
        if key == "keep_alive":
            if value not in KEEP_ALIVE_VALUES:
                raise ValidationError("«Tempo in memoria» deve essere uno tra: "
                                 + ", ".join(KEEP_ALIVE_VALUES) + ".")
            return value
        choices = {"attachment_mode": ("auto", "full", "relevant"), "temporary_layout": ("both", "left", "none"),
                   "thinking_display": ("collapse", "expand"),
                   "message_map": ("auto", "hover", "off"),
                   "profile_avatar": ("user", "circle", "star", "orbit", "leaf")}
        if key in choices:
            if value not in choices[key]:
                raise ValidationError(f"Valore non valido per «{label}».")
            return value
        if key == "browser":
            from .browsers import BROWSERS
            if not isinstance(value, str) or (value and value not in BROWSERS):
                raise ValidationError("Browser non riconosciuto.")
            return value
        if key == "profile_photo":
            import base64
            from .vision import _dimensions
            if value == "":
                return ""
            try:
                if not isinstance(value, str) or len(value)>100000:
                    raise ValueError()
                if _dimensions(base64.b64decode(value, validate=True), 'image/png') != (112,112):
                    raise ValueError()
            except ValueError:
                raise ValidationError("Foto del profilo non valida.") from None
            return value
        if key in ("profile_name","profile_full_name"):
            if not isinstance(value, str) or len(value) > 60:
                raise ValidationError("Il nome deve contenere al massimo 60 caratteri.")
            return value.strip()
        if key == "theme":
            if value not in THEME_VALUES:
                raise ValidationError("«Tema» deve essere dark, light, system o custom.")
            return value
        if key in COLOR_KEYS:
            text = str(value or "").strip().lower()
            if not text:
                return ""
            if not re.fullmatch(r"#[0-9a-f]{6}", text):
                raise ValidationError(f"«{label}» deve essere un colore nella forma #rrggbb, per esempio #10a37f.")
            return text
        if key == "font_family":
            if value not in FONT_FAMILY_VALUES:
                raise ValidationError("«Carattere» deve essere quello di sistema, serif o mono.")
            return value
        if key == "custom_css":
            text = str(value or "")
            if len(text) > MAX_CUSTOM_CSS:
                raise ValidationError(f"«CSS personalizzato» è troppo lungo (massimo {MAX_CUSTOM_CSS} caratteri).")
            return text
        if key == "send_key":
            if value not in SEND_KEYS:
                raise ValidationError("«Tasto per inviare» deve essere enter o ctrl_enter.")
            return value
        if key in ("web_warning", "external_memory", "line_numbers", "compact", "smart_context", "memory_enabled", "memory_suggestions"):
            if not isinstance(value, bool):
                raise ValidationError(f"«{label}» deve essere acceso o spento.")
            return value
        text = str(value).strip()
        if key == "default_model" and value != "" and not text: raise ValidationError("Modello non valido.")
        if key == "ollama_url":
            text = text.rstrip("/")
            try:
                u=urlsplit(text)
                if (not u.hostname or u.scheme not in ("http","https") or u.username is not None
                        or u.path or u.query or u.fragment or u.port==0 or any(c.isspace() for c in text)
                        or chr(92) in text or (u.scheme=="https" and u.port is None)):
                    raise ValueError()
            except ValueError:
                raise ValidationError("Indica protocollo, indirizzo e porta di Ollama, senza percorsi.") from None
        if key == "ollama_url" and not text:
            raise ValidationError(f"«{label}» non può essere vuoto.")
        return text
