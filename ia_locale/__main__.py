"""Avvio:  python3 -m ia_locale   (oppure ./avvia.sh)

Apre l'interfaccia nel browser predefinito. Il programma resta un server
locale su 127.0.0.1. I servizi remoti configurati possono ricevere dati.
"""

import argparse
import fcntl
import sqlite3
import time
import shutil
import os
from contextlib import closing
from pathlib import Path
from . import __version__, browsers

from .config import Config, data_dir
from .server import AppServer
from .storage import Storage


def main():
    parser = argparse.ArgumentParser(prog="avvia.sh", description="Gerviso · Chat locale con Ollama")
    parser.add_argument("--version", action="version", version=f"Gerviso {__version__}")
    parser.add_argument("--prova", action="store_true",
                        help="usa configurazione e dati separati nella cartella prova-locale")
    parser.add_argument("--port", type=int, default=0, help="porta locale (di solito casuale)")
    parser.add_argument("--desktop", action="store_true",
                        help="arresta il server quando chiudi l'ultima scheda di Gerviso")
    args = parser.parse_args()

    os.umask(0o077)
    if args.prova:
        root = Path(__file__).resolve().parents[1] / "prova-locale"
        os.environ["XDG_CONFIG_HOME"] = str(root / "config")
        os.environ["XDG_DATA_HOME"] = str(root / "data")
    directory = data_dir()
    directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    directory.chmod(0o700)
    with (directory / 'istanza.lock').open('a+') as guard:
        try:
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            guard.seek(0)
            url = guard.read().strip()
            import re
            if re.fullmatch(r'http://127[.]0[.]0[.]1:[0-9]{1,5}/?', url):
                browsers.launch(url, Config()['browser'])
            print("Gerviso è già aperto su questo archivio.")
            return
        guard.truncate(0)
        try:
            run(args, guard)
        finally:
            guard.truncate(0)


def run(args, guard):
    config = Config()
    db_path = data_dir() / 'ia_locale.db'
    # Backup delle preferenze prima della migrazione del database.
    if db_path.is_file() and config.path.is_file():
        with closing(sqlite3.connect(db_path.resolve().as_uri()+'?mode=ro', uri=True)) as old:
            version=old.execute('PRAGMA user_version').fetchone()[0]
        if 0 < version < 11:
            dest=config.path.with_name(config.path.name+f'.pre-v{8 if version<8 else 9 if version<9 else 10 if version<10 else 11}-{time.time_ns()}.bak')
            fd=os.open(dest,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'wb') as out, config.path.open('rb') as original:
                shutil.copyfileobj(original,out)
    storage = Storage()
    server = AppServer(config, storage, port=args.port)
    server.start()
    guard.write(server.url)
    guard.flush()

    print(f"Gerviso in funzione su {server.url}  (Ctrl+C per uscire)")
    try:
        browsers.launch(server.url, config['browser'])
        server.session.wait(args.desktop)
    except KeyboardInterrupt:
        pass
    finally:
        server.stop()
        with storage.lock:
            storage.close()


if __name__ == "__main__":
    main()
