"""File scaricabili: nomi dei file, cartella di destinazione, scrittura sicura e archivi .zip.

Il nome di un blocco di codice viene, in ordine, da: un nome scritto dal modello accanto al
linguaggio (```python app.py); la riga che precede il blocco, se è un'etichetta con un nome file
(«### index.html», «**style.css**», «File: app.js», «Ecco il file index.html:»); il titolo della
chat più l'estensione del linguaggio; «codice» più l'estensione.
"""

import base64
import io
import os
import re
import zipfile
from pathlib import Path

EXTENSIONS = {
    "python": "py", "py": "py", "python3": "py",
    "javascript": "js", "js": "js", "node": "js", "jsx": "jsx",
    "typescript": "ts", "ts": "ts", "tsx": "tsx",
    "bash": "sh", "sh": "sh", "shell": "sh", "zsh": "sh", "console": "sh",
    "powershell": "ps1", "ps1": "ps1", "bat": "bat",
    "html": "html", "css": "css", "scss": "scss",
    "json": "json", "yaml": "yml", "yml": "yml", "toml": "toml", "ini": "ini", "xml": "xml",
    "csv": "csv", "sql": "sql", "markdown": "md", "md": "md",
    "c": "c", "cpp": "cpp", "c++": "cpp", "h": "h", "cs": "cs", "c#": "cs", "csharp": "cs",
    "java": "java", "kotlin": "kt", "kt": "kt", "swift": "swift", "go": "go", "golang": "go",
    "rust": "rs", "rs": "rs", "php": "php", "ruby": "rb", "rb": "rb", "perl": "pl", "lua": "lua",
    "r": "r", "dart": "dart", "scala": "scala", "diff": "diff",
    "text": "txt", "txt": "txt", "plaintext": "txt",
}
SPECIAL_NAMES = {"dockerfile": "Dockerfile", "makefile": "Makefile"}

MAX_NAME = 100
# Un nome file scritto nell'intestazione: «app.py», «title="app.py"», «file: src/app.py»
_FILENAME = re.compile(r"""(?:^|[\s:="'(])((?:[\w.-]+/)*[\w][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,9})(?=$|[\s"')])""")


def safe_filename(name, fallback="codice.txt"):
    """Un nome sicuro: niente cartelle, niente caratteri strani, non nascosto, non lunghissimo."""
    name = str(name or "").replace("\\", "/").split("/")[-1]
    name = re.sub(r"\s+", "_", name.strip())
    name = re.sub(r"[^\w.\-]", "_", name, flags=re.UNICODE).lstrip(".")
    if not re.search(r"[^\W_]", name):               # nessuna lettera o cifra: non è un nome
        return fallback
    if len(name) > MAX_NAME:
        base, dot, ext = name.rpartition(".")
        name = (base[:MAX_NAME - len(ext) - 1] + dot + ext) if dot and len(ext) < 12 else name[:MAX_NAME]
    name = name or fallback
    return name.lower() if name.lower() in ("index.html", "index.htm") else name   # i server vogliono minuscolo


def parse_info(info):
    """Divide ciò che segue i tre apici in (linguaggio, nome file scritto dal modello o None)."""
    info = str(info or "").strip()[:200]
    first = re.split(r"[\s:]", info, maxsplit=1)[0].lower() if info else ""
    hint = None
    found = _FILENAME.search(info)
    if found:
        hint = found.group(1)
        if first == hint.lower():                    # «```app.py»: il linguaggio è l'estensione
            first = hint.rpartition(".")[2].lower()
    return first, hint


def _slug(text):
    slug = re.sub(r"[^\w\-]+", "-", str(text or "").strip().lower(), flags=re.UNICODE).strip("-_")
    return slug[:50].strip("-_")


# ---------------------------------------------------------------------------
# Nome dalla riga che precede il blocco
# ---------------------------------------------------------------------------
# Estensioni che si equivalgono (un blocco «javascript» può essere un file .mjs, e così via)
FAMILIES = {"js": {"mjs", "cjs", "jsx"}, "ts": {"tsx"}, "html": {"htm"}, "yml": {"yaml"},
            "sh": {"bash", "zsh"}, "md": {"markdown"}, "cpp": {"cc", "cxx", "hpp", "h"}, "c": {"h"},
            "py": {"pyw"}, "json": {"jsonc"}, "xml": {"svg", "xsd"}, "ini": {"cfg", "conf"}, "css": {"scss"}}
_TEXTY = {"", "text", "txt", "plaintext"}
_NAME_TOKEN = re.compile(r"^(?:[\w.-]+/)*[\w][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,9}$")
_LABEL_WORDS = {"file", "nome", "filename", "percorso", "path", "ecco", "il", "lo", "la", "contenuto", "di",
                "del", "dello", "codice", "per", "crea", "salva", "come", "in", "chiamato", "un", "uno",
                "questo", "questa", "finale", "completo", "seguente", "step", "passo", "passaggio"}


def compatible(lang, filename):
    """Il nome file è plausibile per questo linguaggio? Evita che «Installa Express.js:» dia il nome
    a un blocco bash. Con linguaggio assente o testuale va bene qualsiasi nome."""
    lang = (lang or "").lower()
    if lang in _TEXTY:
        return True
    want = EXTENSIONS.get(lang)
    if want is None:
        return True
    have = filename.rpartition(".")[2].lower()
    return have == want or have in FAMILIES.get(want, set())


def _clean_token(token):
    token = token.strip("`*#>~()[]{}:;,\"'“”«»!?")
    if len(token) > 2 and token.startswith("_") and token.endswith("_"):
        token = token.strip("_")
    return token.rstrip(".")


def filename_from_line(line, lang=""):
    """Il nome file scritto in una riga-etichetta prima di un blocco di codice, oppure None.

    Accetta etichette come «### index.html», «**style.css**», «`app.js`», «File: app.js»,
    «1. index.html», «Ecco il file index.html:». Il nome deve essere l'ultima parola e la riga deve
    sembrare un'etichetta (formattata, oppure finire con i due punti, oppure contenere solo il nome)."""
    raw = str(line or "").strip()
    if not raw or len(raw) > 100:
        return None
    raw_no_emoji = re.sub(r"^[^\w`*#>~(\[]+", "", raw)
    tokens = [t for t in (_clean_token(t) for t in raw_no_emoji.split()) if t]
    if not tokens:
        return None
    last = tokens[-1]
    special = SPECIAL_NAMES.get(last.lower())
    name = special or (last if _NAME_TOKEN.match(last) else None)
    if not name or "://" in raw or name.lower().startswith("www."):
        return None
    words = [t.rstrip(":").lower() for t in tokens[:-1]]
    if len(words) > 6 or any(_NAME_TOKEN.match(t) for t in tokens[:-1]):      # un solo nome file nella riga
        return None
    numbering = re.compile(r"^\d+[.)]?$")
    filler = [w for w in words if not numbering.match(w) and w not in _LABEL_WORDS]
    formatted = bool(re.match(r"^(#{1,6}\s|\*\*|__|`|>|[-*]\s|\d+[.)]\s)", raw_no_emoji)) or raw != raw_no_emoji
    label_like = raw.rstrip().endswith(":") or formatted or not words or not filler
    if filler and not raw.rstrip().endswith(":") and not formatted:
        return None                                       # una frase qualsiasi, non un'etichetta
    if not label_like or not compatible(lang, name):
        return None
    return name


def suggest_filename(info="", title="", index=1, total=1, before=""):
    """Il nome proposto per un blocco di codice. `index` e `total` contano i blocchi del messaggio;
    `before` è la riga di testo che precede il blocco."""
    lang, hint = parse_info(info)
    if hint:
        return safe_filename(hint)
    if lang in SPECIAL_NAMES:
        return SPECIAL_NAMES[lang]
    labelled = filename_from_line(before, lang)
    if labelled:
        return safe_filename(labelled)
    ext = EXTENSIONS.get(lang, "txt")
    base = _slug(title) or "codice"
    if total > 1:
        base += f"-{index}"
    return safe_filename(f"{base}.{ext}")


def explicit_name(info="", before=""):
    """Il nome scritto dal modello (accanto al linguaggio o nella riga prima), con eventuale
    percorso ripulito; None se il modello non ne ha scritto uno."""
    lang, hint = parse_info(info)
    if not hint:
        hint = filename_from_line(before, lang)
    if not hint and lang in SPECIAL_NAMES:
        hint = SPECIAL_NAMES[lang]
    return clean_relative_path(hint) if hint else None


# ---------------------------------------------------------------------------
# Cartella di destinazione e scrittura sicura
# ---------------------------------------------------------------------------
def downloads_dir(home=None, config_file=None):
    """La cartella dei download dell'utente. Su Ubuntu in italiano si chiama «Scaricati», non
    «Download»: si legge da ~/.config/user-dirs.dirs, con ripiego sui nomi più comuni."""
    home = Path(home) if home else Path.home()
    config_file = Path(config_file) if config_file else home / ".config" / "user-dirs.dirs"
    try:
        for line in config_file.read_text(encoding="utf-8", errors="replace").splitlines():
            found = re.match(r'\s*XDG_DOWNLOAD_DIR\s*=\s*"?([^"\n]+)"?', line)
            if found:
                path = Path(found.group(1).replace("$HOME", str(home)).replace("${HOME}", str(home)))
                if path.is_dir() and path != home:
                    return path
    except OSError:
        pass
    for name in ("Downloads", "Scaricati", "Download"):
        if (home / name).is_dir():
            return home / name
    return home


def save_directory(save_mode, save_dir, home=None, config_file=None):
    """La cartella in cui salvare, o None se si deve chiedere ogni volta."""
    if save_mode == "ask":
        return None
    if save_mode == "custom" and save_dir:
        return Path(os.path.expanduser(save_dir))
    return downloads_dir(home, config_file)


def display_path(path):
    """Il percorso come lo scrive un utente: con ~ al posto della cartella personale."""
    path, home = str(path), str(Path.home())
    return "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path


def write_unique(folder, name, data):
    """Scrive `data` (byte) in `folder/name` senza mai sovrascrivere: se il nome c'è già aggiunge
    « (1)», « (2)»… Restituisce il percorso scritto."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    stem, dot, ext = safe_filename(name).rpartition(".")
    if not dot:
        stem, ext = ext, ""
    for n in range(1000):
        candidate = folder / (f"{stem} ({n}).{ext}" if n and ext else f"{stem} ({n})" if n else
                              f"{stem}.{ext}" if ext else stem)
        try:
            with open(candidate, "xb") as handle:                  # «x»: fallisce se esiste già
                handle.write(data)
            return candidate
        except FileExistsError:
            continue
    raise OSError("Troppi file con lo stesso nome nella cartella.")


# ---------------------------------------------------------------------------
# Archivi .zip
# ---------------------------------------------------------------------------
MAX_ZIP_FILES = 60


def clean_relative_path(name):
    """Un percorso relativo sicuro per dentro lo zip: ogni parte ripulita, niente «..» né radice."""
    parts = [p for p in str(name or "").replace("\\", "/").split("/") if p not in ("", ".", "..")]
    cleaned = [safe_filename(p, fallback="") for p in parts[:-1]] + [safe_filename(parts[-1] if parts else "")]
    return "/".join(p for p in cleaned if p)


def plan_zip(blocks, title="", *, include_all=False):
    """Da una lista di blocchi [{info, before, code}] ai file dello zip [{name, content}].

    Se almeno due blocchi hanno un nome scritto dal modello, solo quelli finiscono nello zip (gli
    altri sono di solito comandi da terminale); altrimenti vanno tutti. I nomi doppi si distinguono."""
    named = [explicit_name(b.get("info", ""), b.get("before", "")) for b in blocks]
    only_named = not include_all and sum(1 for n in named if n) >= 2
    chosen = [(b, n) for b, n in zip(blocks, named) if n or not only_named]
    out, used = [], set()
    for index, (block, name) in enumerate(chosen, start=1):
        if not name:
            info = block.get("info", "")
            defaults = {"html": "index.html", "htm": "index.htm", "css": "style.css",
                        "js": "script.js", "javascript": "script.js", "svg": "immagine.svg",
                        "mermaid": "diagramma.mmd", "tsv": "dati.tsv"}
            name = defaults.get(parse_info(info)[0]) if include_all else None
            name = name or suggest_filename(info, title, index, len(chosen))
        base, dot, ext = name.rpartition(".")
        candidate, n = name, 1
        while candidate.lower() in used:
            n += 1
            candidate = f"{base}-{n}.{ext}" if dot else f"{name}-{n}"
        used.add(candidate.lower())
        out.append({"name": candidate, "content": str(block.get("code", ""))})
    return out


def build_zip(files, root):
    """L'archivio (byte) con i file dentro una cartella `root`, così estraendolo non si
    spargono file nella cartella corrente. I file non sono mai eseguibili."""
    root = safe_filename(root, fallback="progetto").removesuffix(".zip")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for item in files:
            content = item["content"] if item["content"].endswith("\n") else item["content"] + "\n"
            info = zipfile.ZipInfo(f"{root}/{item['name']}", date_time=(2000, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, content.encode("utf-8"))
    return buffer.getvalue()


def zip_name(title):
    return (_slug(title) or "progetto")[:50]


def to_base64(data):
    return base64.b64encode(data).decode("ascii")
