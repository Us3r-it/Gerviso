#!/bin/sh
# Installazione locale per il solo utente corrente.
set -eu
umask 077
if [ "$#" -ne 0 ]; then
    echo "Uso: sh install.sh (senza sudo). Installa Gerviso e aggiorna la voce nel menu Applicazioni."
    case "$1" in --help|-h) exit 0 ;; *) exit 2 ;; esac
fi
command -v python3 >/dev/null || { echo "Per Gerviso serve Python 3." >&2; exit 1; }
cd "$(dirname "$0")"
exec python3 -IB - <<'PY'
from pathlib import Path
import os
import re
import shutil
import subprocess
import tempfile

def install():
    if os.geteuid() == 0:
        raise SystemExit("Esegui install.sh dal tuo account, senza sudo.")
    source = Path.cwd()
    data = Path(os.environ.get("XDG_DATA_HOME") or Path.home()/".local/share")
    if not data.is_absolute() or any(c in str(data) for c in "\n\r\t"):
        raise SystemExit("Percorso dati non valido. Verifica XDG_DATA_HOME.")
    version = subprocess.check_output(["sh", "avvia.sh", "--version"], text=True).strip()
    if not re.fullmatch(r"Gerviso [0-9]+\.[0-9]+\.[0-9]+", version):
        raise SystemExit("Versione del programma non riconosciuta.")
    number = version.split()[1]
    app = data/"gerviso"/number
    menu = data/"applications"/"ia-locale.desktop"
    if menu.is_symlink() or (menu.exists() and not menu.is_file()) or app.is_symlink():
        raise SystemExit("Destinazione non standard. Installazione interrotta per proteggere i file esistenti.")

    # Solo programma e guide. Le cartelle di prova e i profili restano dove sono.
    files = [Path(p) for p in ("avvia.sh", "Documentazione/Guida.md",
                              f"Documentazione/Versione-{number}.md")]
    for path in Path("ia_locale").rglob("*"):
        if "__pycache__" in path.parts or path.is_dir():
            continue
        if path.suffix in {".py", ".js", ".css", ".svg", ".html"} or path.name == "highlight-LICENSE.txt":
            files.append(path)
    docs = [Path(p) for p in (
        "README.md", "README.it.md", "REQUIREMENTS.md", "LICENSE", "THIRD_PARTY_NOTICES.md",
        "immagini/GV-chiaro.svg", "immagini/GV-scuro.svg",
        "immagini/pannello.png", "immagini/file-chiaro.png",
    )]
    icon = Path("ia_locale/web/static/icon.svg")
    for p in files + docs + [icon, Path("ia_locale/web/index.html"), Path("ia_locale/web/static/app.js")]:
        if not p.is_file() or p.resolve() != source/p:
            raise SystemExit(f"File mancante o non valido: {p}. Estrai tutto lo ZIP.")
    app.parent.mkdir(parents=True, exist_ok=True)
    menu.parent.mkdir(parents=True, exist_ok=True)
    if app.exists():
        for p in files:
            dest = app/p
            if dest.is_symlink() or not dest.is_file() or dest.read_bytes() != p.read_bytes():
                raise SystemExit(f"Installazione diversa già presente in {app}. Nessun file sovrascritto.")
        # Le prime copie della 1.0.1 hanno un README diverso. Lascia intatti i documenti locali.
        if any((app/p).is_symlink() or not (app/p).is_file() or
               (app/p).read_bytes() != p.read_bytes() for p in docs):
            print("Programma già installato. Documentazione locale invariata. Le guide aggiornate sono nello ZIP.")
    else:
        with tempfile.TemporaryDirectory(dir=app.parent) as tmp:
            stage = Path(tmp)/"programma"
            for p in files + docs:
                dest = stage/p
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(p, dest)
            (stage/"avvia.sh").chmod(0o755)
            subprocess.run(["sh", str(stage/"avvia.sh"), "--version"], check=True, stdout=subprocess.DEVNULL)
            stage.rename(app)

    # La sintassi di Exec prevede due livelli di escape e i codici con %.
    program = str(app/"avvia.sh").replace("%", "%%")
    program = re.sub(r'(["`$\\])', lambda m: chr(92)+m[0], program).replace(chr(92), chr(92)*2)
    image = str(app/icon).replace(chr(92), chr(92)*2)
    entry = f"""[Desktop Entry]
Type=Application
Name=Gerviso
Comment=Chat personale con modelli locali e servizi compatibili
Exec=sh "{program}" --desktop
Icon={image}
Terminal=false
Categories=Utility;
"""
    if not menu.exists() or menu.read_bytes() != entry.encode():
        with tempfile.TemporaryDirectory(dir=menu.parent) as tmp:
            new = Path(tmp)/menu.name
            new.write_text(entry, encoding="utf-8")
            new.chmod(0o755)
            if menu.exists():
                with tempfile.NamedTemporaryFile(dir=app.parent, prefix="ia-locale-", suffix=".desktop.bak", delete=False) as backup:
                    backup.write(menu.read_bytes())
                print("Collegamento precedente salvato in", backup.name)
            new.replace(menu)
    print(version, "installato in", app)
    print("Cerca Gerviso nel menu delle applicazioni.")

try:
    install()
except (OSError, subprocess.CalledProcessError) as error:
    raise SystemExit(f"Installazione non completata: {error}")
PY
