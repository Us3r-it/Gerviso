"""Archivio locale (SQLite): conversazioni, messaggi e personas.

Per le copie manuali chiudere prima il programma. Preferire il backup ZIP.
"""
from .errors import ValidationError

import re
import os
import json
import sqlite3
from contextlib import nullcontext
import secrets
import threading
from contextlib import closing
import time
from pathlib import Path

from . import memory, prompts, projects, rag, settings_io, __version__
from .config import data_dir

DEFAULT_PERSONAS = [
    ("Traduttore",
     "Sei un traduttore professionista. Traduci il testo dell'utente: se è in italiano "
     "traducilo in inglese, altrimenti in italiano. Rispondi solo con la traduzione, "
     "senza commenti."),
    ("Riassuntore",
     "Riassumi il testo che ti viene dato in modo chiaro e fedele. Elenca prima i punti "
     "principali, poi eventuali scadenze, numeri e nomi importanti. Non aggiungere "
     "informazioni che non sono nel testo."),
    ("Programmatore",
     "Sei un assistente di programmazione esperto. Rispondi in italiano con codice "
     "corretto e commentato in modo essenziale. Se mancano informazioni, chiedile "
     "prima di scrivere codice."),
    ("Correttore di bozze",
     "Correggi ortografia, grammatica e punteggiatura del testo mantenendo lo stile "
     "dell'autore. Mostra il testo corretto e poi un breve elenco delle modifiche "
     "principali."),
    ("Spiegami semplice",
     "Spiega i concetti con parole semplici, come a una persona che non conosce "
     "l'argomento. Usa esempi concreti ed evita il gergo; se devi usare un termine "
     "tecnico, spiegalo."),
]

SCHEMA_V1 = """
CREATE TABLE personas (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    prompt TEXT NOT NULL DEFAULT ''
);
CREATE TABLE conversations (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    persona_id INTEGER REFERENCES personas(id) ON DELETE SET NULL,
    model TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL,
    temporary INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, id);
"""

SCHEMA_V2 = """
CREATE TABLE attachments (
    id INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    pages INTEGER NOT NULL DEFAULT 1,
    chars INTEGER NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX idx_attachments_msg ON attachments(message_id);
"""

SCHEMA_V3 = """
CREATE TABLE memories (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
"""

SCHEMA_V4 = """
ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN model TEXT;
ALTER TABLE messages ADD COLUMN prompt_tokens INTEGER;
ALTER TABLE messages ADD COLUMN eval_tokens INTEGER;
ALTER TABLE messages ADD COLUMN tok_s REAL;
ALTER TABLE messages ADD COLUMN total_ms INTEGER;
ALTER TABLE messages ADD COLUMN load_ms INTEGER;
ALTER TABLE messages ADD COLUMN finish TEXT;
ALTER TABLE messages ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attachments ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0;
CREATE TABLE prompts (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Altro',
    favorite INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    last_used_at REAL,
    created_at REAL NOT NULL
);
"""

_EDITABLE = {"title", "model", "system_prompt", "persona_id", "pinned", "archived", "temporary"}
# i dati di una risposta salvati con il messaggio (tutti facoltativi: i messaggi vecchi non li hanno)
STAT_FIELDS = ("model", "prompt_tokens", "eval_tokens", "tok_s", "total_ms", "load_ms", "finish")
BULK_ACTIONS = {"delete", "archive", "unarchive", "pin", "unpin"}


def _escape_like(text):
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _fts_query(search):
    """La ricerca trasformata in una domanda per l'indice FTS5.

    Ogni parola viene messa tra virgolette (così la sintassi di FTS5 — AND, OR, NOT… —
    non può essere usata per sbaglio da chi cerca) e seguita da `*`, perché «proget»
    deve trovare «progetto». Le parole accentate si trovano anche senza accenti
    («citta» trova «città»): a pensarci è chi ha creato l'indice, non noi.
    """
    words = re.findall(r"\w+", search, flags=re.UNICODE)
    return " ".join(f'"{w}"*' for w in words)


# L'indice dei messaggi vive accanto alla tabella: a tenerlo aggiornato sono questi
# tre trigger, così anche le chat eliminate a cascata escono dall'indice.
_FTS_TRIGGERS = (
    ("messages_fts_ai", """
        CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
        END"""),
    ("messages_fts_ad", """
        CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
        END"""),
    ("messages_fts_au", """
        CREATE TRIGGER messages_fts_au AFTER UPDATE OF content ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
            INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
        END"""),
)


class Storage:
    def __init__(self, path=None):
        path = Path(path) if str(path) == ":memory:" else (Path(path) if path else data_dir() / "ia_locale.db")
        self.path = path
        if str(path) != ":memory:":
            path.parent.mkdir(mode=0o700,parents=True, exist_ok=True)
            if path.parent==data_dir(): path.parent.chmod(0o700)
            if not path.exists():
                os.close(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600))
            if not path.is_symlink(): path.chmod(0o600)
        # il server usa più thread: l'accesso va protetto con `with storage.lock:`
        self.lock = threading.RLock()
        self.allocate_id = lambda table: None
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        # confronto senza distinguere maiuscole/minuscole, anche per le lettere accentate
        self.db.create_function("cf", 1, lambda s: (s or "").casefold(), deterministic=True)
        # Copia SQLite consistente anche con eventuale WAL; mai sovrascrivere il backup.
        version = self.db.execute("PRAGMA user_version").fetchone()[0]
        if 0 < version < 12 and str(path) != ':memory:':
            backup = path.with_name(path.name + f'.pre-v{8 if version<8 else 9 if version<9 else 10 if version<10 else 11 if version<11 else 12}-{time.time_ns()}.bak')
            try:
                # Crea il file con permessi privati prima di scrivere dati.
                fd=os.open(backup,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
                os.close(fd)
                with closing(sqlite3.connect(str(backup))) as target:
                    self.db.backup(target)
                    if 'temporary' in self._table_columns('conversations') and target.execute('SELECT count(*) FROM conversations WHERE temporary=1').fetchone()[0]:
                        target.execute('PRAGMA foreign_keys=ON')
                        target.execute('PRAGMA secure_delete=ON')
                        with target:
                            target.execute('DELETE FROM conversations WHERE temporary=1')
                            if self._table_exists('messages_fts'):
                                target.execute("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')")
                        target.execute('VACUUM')
            except Exception:
                backup.unlink(missing_ok=True)
                self.db.close()
                raise
        self._migrate()

    def close(self):
        try:
            self.db.close()
        except sqlite3.Error:
            pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False

    def __del__(self):
        # Evita la ResourceWarning su connessioni non chiuse esplicitamente.
        try:
            self.close()
        except sqlite3.Error:
            pass

    def _migrate(self):
        version = self.db.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            self.db.executescript(SCHEMA_V1)
            with self.db:
                self.db.executemany(
                    "INSERT INTO personas (name, prompt) VALUES (?, ?)", DEFAULT_PERSONAS)
            self.db.execute("PRAGMA user_version = 1")
        if version < 2:
            self.db.executescript(SCHEMA_V2)
            self.db.execute("PRAGMA user_version = 2")
        if version < 3:
            self.db.executescript(SCHEMA_V3)
            self.db.execute("PRAGMA user_version = 3")
        # Uno schema può portare il numero di versione giusto ma essere incompleto
        # (per esempio un aggiornamento interrotto o un ripristino strano): lo riparo
        # solo se manca una delle colonne o tabelle introdotte da questa versione.
        if version < 4 or not self._v4_complete():
            self._migrate_v4()
        if version < 5 or not self._fts_complete():
            self._migrate_v5()
        if version < 6:
            self._migrate_v6()
        if version < 7 or "important" not in self._table_columns("messages") or not {"category", "priority"}.issubset(self._table_columns("memories")) or not self._table_exists("chat_summaries") or not self._table_exists("memory_proposals"):
            self._migrate_v7()
        if version < 8:
            self._migrate_v8()
        if version < 9:
            self._migrate_v9()
        if version < 10:
            self._migrate_v10()
        if version < 11 or not self._table_exists("artifact_revisions"):
            with self.db:
                self.db.execute("CREATE TABLE IF NOT EXISTS artifact_revisions (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, block INTEGER NOT NULL, revision INTEGER NOT NULL, code TEXT NOT NULL, created_at REAL NOT NULL, PRIMARY KEY(message_id,block,revision))")
                self.db.execute(f"PRAGMA user_version={max(11,version)}")

        with self.db:
            self.db.execute("CREATE TABLE IF NOT EXISTS web_preferences (conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, data TEXT NOT NULL)")
            self.db.execute("CREATE TABLE IF NOT EXISTS web_reports (message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, data TEXT NOT NULL)")
            self.db.execute(f"PRAGMA user_version={max(12,version)}")

    def web_preferences(self,cid):
        row=self.db.execute('SELECT data FROM web_preferences WHERE conversation_id=?',(cid,)).fetchone()
        if not row: return {}
        data=json.loads(row[0])
        if data.get('operation','auto') == 'auto':
            data.update(operation='search', enabled=False, confirmed=False)
        return data

    @staticmethod
    def rebuild_indexes(db):
        db.execute("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')")
        db.execute("INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')")

    def clean_index(self):
        with self.db:
            self.rebuild_indexes(self.db)
        self.db.execute("VACUUM")

    def write_scope(self):
        return nullcontext() if getattr(self,"sending",False) else self.db

    def save_web_preferences(self,cid,settings):
        with self.write_scope(): self.db.execute('INSERT OR REPLACE INTO web_preferences VALUES (?,?)',(cid,json.dumps(settings,ensure_ascii=False)))

    def save_web_report(self,mid,report):
        with self.db: self.db.execute('INSERT OR REPLACE INTO web_reports VALUES (?,?)',(mid,json.dumps(report,ensure_ascii=False)))

    def _table_columns(self, table):
        try:
            return {row[1] for row in self.db.execute(f"PRAGMA table_info({table})")}
        except sqlite3.Error:
            return set()

    def _table_exists(self, table):
        return self.db.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone() is not None

    def _prompts_complete(self):
        required = {"id", "title", "text", "category", "favorite", "uses",
                    "last_used_at", "created_at"}
        return required.issubset(self._table_columns("prompts"))

    def _v4_complete(self):
        required_messages = {"model", "prompt_tokens", "eval_tokens", "tok_s",
                             "total_ms", "load_ms", "finish", "rating"}
        required_conversations = {"pinned", "archived", "temporary"}
        if not required_messages.issubset(self._table_columns("messages")):
            return False
        if not required_conversations.issubset(self._table_columns("conversations")):
            return False
        if "excluded" not in self._table_columns("attachments"):
            return False
        return self._prompts_complete()

    def _migrate_v4(self):
        """Fissate, archivio, dati di ogni risposta, allegati esclusi e libreria dei prompt."""
        try:
            self.db.execute("BEGIN IMMEDIATE")
            conversations = self._table_columns("conversations")
            if "pinned" not in conversations:
                self.db.execute("ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
            if "archived" not in conversations:
                self.db.execute("ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")

            if "temporary" not in conversations:
                self.db.execute("ALTER TABLE conversations ADD COLUMN temporary INTEGER NOT NULL DEFAULT 0")

            messages = self._table_columns("messages")
            additions = [
                ("model", "TEXT"),
                ("prompt_tokens", "INTEGER"),
                ("eval_tokens", "INTEGER"),
                ("tok_s", "REAL"),
                ("total_ms", "INTEGER"),
                ("load_ms", "INTEGER"),
                ("finish", "TEXT"),
                ("rating", "INTEGER NOT NULL DEFAULT 0"),
            ]
            for column, definition in additions:
                if column not in messages:
                    self.db.execute(f"ALTER TABLE messages ADD COLUMN {column} {definition}")
                    messages.add(column)

            if "duration_ms" in self._table_columns("messages") and "total_ms" in messages:
                self.db.execute("UPDATE messages SET total_ms = duration_ms WHERE total_ms IS NULL")
            if "load_duration_ms" in self._table_columns("messages") and "load_ms" in messages:
                self.db.execute("UPDATE messages SET load_ms = load_duration_ms WHERE load_ms IS NULL")

            attachments = self._table_columns("attachments")
            if "excluded" not in attachments:
                self.db.execute("ALTER TABLE attachments ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0")

            if not self._prompts_complete():
                if self._table_exists("prompts"):
                    # Una tabella «prompts» con altre colonne (per esempio di un altro programma): non si
                    # cancella e non si usa. Si mette da parte con un altro nome e se ne crea una nuova.
                    name, n = "prompts_vecchia", 1
                    while self._table_exists(name):
                        n += 1
                        name = f"prompts_vecchia_{n}"
                    self.db.execute(f"ALTER TABLE prompts RENAME TO {name}")
                self.db.execute("""CREATE TABLE prompts (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Altro',
    favorite INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    last_used_at REAL,
    created_at REAL NOT NULL
)""")

            # il numero di versione non si abbassa mai (riparare un database già alla 5 non lo riporta a 4)
            current = self.db.execute("PRAGMA user_version").fetchone()[0]
            self.db.execute(f"PRAGMA user_version = {max(4, current)}")
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def _trigger_exists(self, name):
        return self.db.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?", (name,)).fetchone() is not None

    def _fts_complete(self):
        return (self._table_exists("messages_fts")
                and all(self._trigger_exists(t) for t, _ in _FTS_TRIGGERS))

    def _migrate_v5(self):
        """L'indice FTS5 dei messaggi: cercare nel testo resta veloce anche con molti anni di chat."""
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if not self._table_exists("messages_fts"):
                # L'indice guarda la tabella messages così com'è («contenuto esterno»):
                # non duplica il testo, lo legge da lì e lo tiene in ordine alfabetico.
                self.db.execute("""CREATE VIRTUAL TABLE messages_fts USING fts5(
    content, content=messages, content_rowid=id,
    tokenize = "unicode61 remove_diacritics 2")""")
                self.db.execute("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')")
            for name, sql in _FTS_TRIGGERS:
                if not self._trigger_exists(name):
                    self.db.execute(sql)
            current = self.db.execute("PRAGMA user_version").fetchone()[0]
            self.db.execute(f"PRAGMA user_version = {max(5, current)}")
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def _migrate_v6(self):
        """Toglie i prompt d'esempio della 0.11, ma solo quelli ancora intatti (una volta sola).

        Un prompt che hai usato, messo tra i preferiti o modificato resta dov'è."""
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if self._table_exists("prompts") and self._prompts_complete():
                self.db.executemany(
                    "DELETE FROM prompts WHERE title = ? AND category = ? AND text = ?"
                    " AND uses = 0 AND favorite = 0 AND last_used_at IS NULL", prompts.SAMPLES_0_11)
            current = self.db.execute("PRAGMA user_version").fetchone()[0]
            self.db.execute(f"PRAGMA user_version = {max(6, current)}")
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def _migrate_v7(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            for table, name, definition in [("messages", "important", "INTEGER NOT NULL DEFAULT 0"),
                    ("memories", "category", "TEXT NOT NULL DEFAULT 'Generale'"),
                    ("memories", "priority", "INTEGER NOT NULL DEFAULT 0")]:
                if name not in self._table_columns(table):
                    self.db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
            self.db.execute("CREATE TABLE IF NOT EXISTS chat_summaries (conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, text TEXT NOT NULL, ids TEXT NOT NULL, fingerprint TEXT NOT NULL)")
            self.db.execute("CREATE TABLE IF NOT EXISTS memory_proposals (id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE, text TEXT NOT NULL, dismissed INTEGER NOT NULL DEFAULT 0)")
            self.db.execute(f"PRAGMA user_version = {max(7,self.db.execute('PRAGMA user_version').fetchone()[0])}")

    def _migrate_v8(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.db.execute("""CREATE TABLE IF NOT EXISTS projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL,
                icon TEXT NOT NULL, instructions TEXT NOT NULL, model TEXT NOT NULL,
                parameters TEXT NOT NULL, memory_mode TEXT NOT NULL,
                created_at REAL NOT NULL, updated_at REAL NOT NULL)""")
            for table, action in [('conversations','SET NULL'),('memories','CASCADE'),('memory_proposals','CASCADE')]:
                if 'project_id' not in self._table_columns(table):
                    self.db.execute(f'ALTER TABLE {table} ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE {action}')
                self.db.execute(f'CREATE INDEX IF NOT EXISTS idx_{table}_project ON {table}(project_id)')
            self.db.execute('PRAGMA user_version = 8')

    def _migrate_v9(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            for i, sql in enumerate(rag.SCHEMA):
                if i == 0 and "rag_enabled" in self._table_columns("projects"): continue
                self.db.execute(sql)
            self.db.execute("PRAGMA user_version=9")

    def _migrate_v10(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            for col, definition in [('image_data','TEXT'),('image_mime','TEXT'),('image_width','INTEGER'),('image_height','INTEGER')]:
                if col not in self._table_columns('attachments'):
                    self.db.execute(f'ALTER TABLE attachments ADD COLUMN {col} {definition}')
            self.db.execute('PRAGMA user_version=10')

    @staticmethod
    def _project(row):
        if row is None: return None
        p = dict(row); p['parameters'] = json.loads(p['parameters']); p['rag_enabled']=bool(p['rag_enabled'])
        if p['parameters'].get('think') == 'auto': p['parameters']['think']='spento'
        return p

    def get_project(self, project_id):
        return self._project(self.db.execute('SELECT * FROM projects WHERE id=?',(project_id,)).fetchone())

    def list_projects(self):
        return [self._project(r) for r in self.db.execute('SELECT * FROM projects ORDER BY cf(name), id')]

    def require_project(self, project_id):
        if project_id is None: return None
        if type(project_id) is not int or project_id <= 0 or not self.get_project(project_id):
            raise ValidationError('Progetto non trovato.')
        return project_id

    def save_project(self, values, project_id=None, apply_model=None):
        old = self.get_project(project_id) if project_id is not None else None
        if project_id is not None and old is None: raise ValidationError('Progetto non trovato.')
        data = projects.validate({**({k:old[k] for k in projects.DEFAULT} if old else {}), **values})
        if apply_model is not None and (not old or not isinstance(apply_model,str) or not apply_model.strip()): raise ValidationError('Modello da applicare non valido.')
        data['parameters'] = json.dumps(data['parameters']); now=time.time()
        with self.db:
            if old:
                self.db.execute('UPDATE projects SET '+', '.join(k+'=?' for k in data)+', updated_at=? WHERE id=?',(*data.values(),now,project_id))
                if apply_model is not None:
                    self.db.execute('UPDATE conversations SET model=? WHERE project_id=? AND temporary=0',(apply_model,project_id))
            else:
                project_id=self.db.execute('INSERT INTO projects ('+','.join(data)+',created_at,updated_at) VALUES ('+','.join('?' for _ in range(len(data)+2))+')',(*data.values(),now,now)).lastrowid
        return project_id

    def project_counts(self, project_id):
        self.require_project(project_id)
        return {key:self.db.execute(f'SELECT count(*) FROM {table} WHERE project_id=?',(project_id,)).fetchone()[0]
                for key,table in [('chats','conversations'),('notes','memories'),('documents','project_documents')]}

    def delete_project(self, project_id, delete_chats=False):
        self.require_project(project_id)
        with self.db:
            if delete_chats: self.db.execute('DELETE FROM conversations WHERE project_id=?',(project_id,))
            self.db.execute('DELETE FROM projects WHERE id=?',(project_id,))

    def move_conversations(self, ids, project_id):
        self.require_project(project_id)
        ids=sorted(set(ids)); marks=','.join('?' for _ in ids)
        if not ids: return 0
        rows=self.db.execute(f'SELECT id,temporary,project_id FROM conversations WHERE id IN ({marks})',ids).fetchall()
        if len(rows)!=len(ids) or any(r['temporary'] for r in rows):
            raise ValidationError('Le chat devono esistere e non essere temporanee.')
        changed=[r['id'] for r in rows if r['project_id']!=project_id]
        with self.db:
            for cid in changed:
                # Non trasferire proposte non approvate al nuovo ambito.
                self.db.execute('DELETE FROM memory_proposals WHERE message_id IN (SELECT id FROM messages WHERE conversation_id=?) AND dismissed=0',(cid,))
                self.db.execute('UPDATE conversations SET project_id=? WHERE id=?',(project_id,cid))
        return len(changed)

    def summary(self, conv_id):
        from .summaries import valid
        r = self.db.execute("SELECT text,ids,fingerprint FROM chat_summaries WHERE conversation_id=?", (conv_id,)).fetchone()
        if r is None: return None
        data = dict(r); data['ids'] = json.loads(data['ids'])
        return valid(data,self.get_messages(conv_id))

    def save_summary(self, conv_id, data):
        if not self.get_conversation(conv_id) or self.get_conversation(conv_id)['temporary']:
            raise ValidationError('Riassunti persistenti non disponibili per chat temporanee.')
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO chat_summaries VALUES (?,?,?,?)", (conv_id,data['text'],json.dumps(data['ids']),data['fingerprint']))

    def clear_summary(self,conv_id):
        with self.db: self.db.execute("DELETE FROM chat_summaries WHERE conversation_id=?", (conv_id,))

    def set_important(self, message_id, value):
        with self.db:
            cur=self.db.execute("UPDATE messages SET important=? WHERE id=?", (int(value),message_id))
        return bool(cur.rowcount)

    def propose_memory(self, conv_id, message_id):
        conv=self.get_conversation(conv_id)
        if not conv or conv['temporary']: return
        pid=conv['project_id']
        if pid is not None and self.get_project(pid)['memory_mode']=='disabled': return
        row=self.db.execute("SELECT content FROM messages WHERE id=? AND conversation_id=? AND role='user'",(message_id,conv_id)).fetchone()
        if not row: return
        text=memory.proposal(row['content'])
        if not text or any(n['text'].casefold()==text.casefold() for n in self.list_memories(pid)): return
        with self.db:
            if self.db.execute("SELECT count(*) FROM memory_proposals WHERE dismissed=0 AND project_id IS ?",(pid,)).fetchone()[0]>=30: return
            if self.db.execute("SELECT 1 FROM memory_proposals WHERE cf(text)=? AND project_id IS ?",(text.casefold(),pid)).fetchone(): return
            self.db.execute("INSERT OR IGNORE INTO memory_proposals(message_id,text,project_id) VALUES (?,?,?)",(message_id,text,pid))

    def proposals(self, project_id=None):
        return [dict(r) for r in self.db.execute("SELECT id,text FROM memory_proposals WHERE dismissed=0 AND project_id IS ? ORDER BY id DESC",(project_id,))]

    def resolve_proposal(self, proposal_id, accept, text=None, project_id=None):
        row=self.db.execute("SELECT text FROM memory_proposals WHERE id=? AND dismissed=0 AND project_id IS ?",(proposal_id,project_id)).fetchone()
        if row is None: return False
        if accept: self.add_memory(row['text'] if text is None else text, 'Preferenze', project_id=project_id)
        with self.db: self.db.execute("UPDATE memory_proposals SET dismissed=1, text='' WHERE id=?",(proposal_id,))
        return True

    # ---- conversazioni -------------------------------------------------------
    def create_conversation(self, title, model="", system_prompt="", persona_id=None, temporary=False, project_id=None):
        self.require_project(project_id)
        if temporary and project_id is not None: raise ValidationError('Le chat temporanee sono indipendenti.')
        now = time.time()
        with self.write_scope():
            cur = self.db.execute(
                "INSERT INTO conversations (id, title, persona_id, model, system_prompt,"
                " created_at, updated_at, temporary, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (self.allocate_id("conversations"), title, persona_id, model, system_prompt, now, now, 1 if temporary else 0, project_id))
        return cur.lastrowid

    def get_conversation(self, conv_id):
        row = self.db.execute("SELECT * FROM conversations WHERE id = ?", (conv_id,)).fetchone()
        return {**self._flags(dict(row)), **({"web": self.web_preferences(conv_id)} if self.web_preferences(conv_id) else {})} if row else None

    def list_conversations(self, search="", archived=False, project_id=None):
        """Le chat della vista scelta (recenti oppure archiviate); le fissate vengono prima."""
        search = (search or "").strip()
        cols = "c.id, c.title, c.created_at, c.updated_at, c.pinned, c.archived, c.temporary, c.project_id"
        order = " ORDER BY c.pinned DESC, c.updated_at DESC, c.id DESC"
        flag = 1 if archived else 0
        scope = " AND c.project_id = ?" if project_id is not None else ""
        args = (flag,project_id) if scope else (flag,)
        if not search:
            rows = self.db.execute(
                f"SELECT {cols} FROM conversations c WHERE c.archived = ?{scope}{order}", args)
        else:
            like = f"%{_escape_like(search.casefold())}%"
            # Nel titolo si cerca dentro la parola; nel testo dei messaggi decide l'indice
            # FTS5, che trova parole intere o il loro inizio («proget» → «progetto») e
            # ignora gli accenti. Un confronto tra insiemi: niente JOIN, niente DISTINCT
            # da ordinare due volte.
            fts = _fts_query(search)
            if fts:
                rows = self.db.execute(
                    f"SELECT {cols} FROM conversations c WHERE c.archived = ?{scope} AND ("
                    " cf(c.title) LIKE ? ESCAPE '\\'"
                    " OR c.id IN (SELECT m.conversation_id FROM messages m"
                    "  JOIN messages_fts ON messages_fts.rowid = m.id"
                    "  WHERE messages_fts MATCH ?)"
                    " OR c.id IN (SELECT m.conversation_id FROM messages m JOIN artifact_revisions a ON a.message_id=m.id WHERE a.revision=0 AND cf(a.code) LIKE ? ESCAPE '\\'))"
                    + order, (*args, like, fts, like))
            else:
                rows = self.db.execute(
                    f"SELECT {cols} FROM conversations c"
                    f" WHERE c.archived = ?{scope} AND cf(c.title) LIKE ? ESCAPE '\\'"
                    + order, (*args, like))
        return [self._flags(dict(r)) for r in rows]

    @staticmethod
    def _flags(conv):
        conv["pinned"], conv["archived"] = bool(conv.get("pinned")), bool(conv.get("archived"))
        conv["temporary"] = bool(conv.get("temporary"))
        return conv

    def temporary_ids(self):
        return [r[0] for r in self.db.execute("SELECT id FROM conversations WHERE temporary = 1")]

    def delete_temporary(self):
        """Scarta tutte le chat temporanee (con messaggi e allegati). Restituisce quante erano."""
        with self.db:
            cur = self.db.execute("DELETE FROM conversations WHERE temporary = 1")
        return cur.rowcount

    def archived_count(self):
        return self.db.execute("SELECT COUNT(*) FROM conversations WHERE archived = 1").fetchone()[0]

    def update_conversation(self, conv_id, **fields):
        fields = {k: v for k, v in fields.items() if k in _EDITABLE}
        for flag in ("pinned", "archived", "temporary"):
            if flag in fields:
                fields[flag] = 1 if fields[flag] else 0
        if fields.get('temporary') and self.get_conversation(conv_id)['project_id'] is not None:
            raise ValidationError('Rimuovi prima la chat dal progetto.')
        if fields.get("archived"):
            fields["pinned"] = 0                  # una chat archiviata non resta fissata
        if not fields:
            return
        sets = ", ".join(f"{k} = ?" for k in fields)
        with self.write_scope():
            self.db.execute(f"UPDATE conversations SET {sets} WHERE id = ?",
                            (*fields.values(), conv_id))

    def duplicate_conversation(self, conv_id):
        """Una sola transazione: nessun helper che conferma scritture intermedie.

        Come prima, la copia ha nuovi ID e date di creazione, non è fissata né
        archiviata e non eredita riassunti/proposte di memoria. Le revisioni
        mantengono le loro date; il token RAG è nuovo per ciascuna risposta.
        """
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            with self.db:
                if self.db.execute("SELECT 1 FROM conversations WHERE id=?", (conv_id,)).fetchone() is None:
                    return None
                now = time.time()
                cur = self.db.execute("""INSERT INTO conversations
                    (id,title,persona_id,model,system_prompt,created_at,updated_at,project_id)
                    SELECT ?,title || ' (copia)',persona_id,model,system_prompt,?,?,project_id
                    FROM conversations WHERE id=?""",
                    (self.allocate_id("conversations"), now, now, conv_id))
                if not cur.rowcount:
                    return None
                new_id = cur.lastrowid
                self.db.execute("INSERT INTO web_preferences SELECT ?,data FROM web_preferences WHERE conversation_id=?", (new_id, conv_id))
                for (mid,) in self.db.execute("SELECT id FROM messages WHERE conversation_id=? ORDER BY id", (conv_id,)).fetchall():
                    now = time.time()
                    fields = ",".join(STAT_FIELDS)
                    cur = self.db.execute(f"""INSERT INTO messages
                        (id,conversation_id,role,content,created_at,rating,important,{fields})
                        SELECT ?,?,role,content,?,rating,important,{fields} FROM messages WHERE id=?""",
                        (self.allocate_id("messages"), new_id, now, mid))
                    new_mid = cur.lastrowid
                    self.db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, new_id))
                    self.db.execute("INSERT INTO artifact_revisions SELECT ?,block,revision,code,created_at FROM artifact_revisions WHERE message_id=?", (new_mid, mid))
                    self.db.execute("INSERT INTO web_reports SELECT ?,data FROM web_reports WHERE message_id=?", (new_mid, mid))
                    row = self.db.execute("SELECT metadata FROM message_rag WHERE message_id=?", (mid,)).fetchone()
                    if row is not None:
                        meta = json.loads(row[0])
                        meta['source_token'] = secrets.token_hex(16)
                        self.db.execute("INSERT INTO message_rag VALUES (?,?)", (new_mid, json.dumps(meta, ensure_ascii=False)))
                    for (aid,) in self.db.execute("SELECT id FROM attachments WHERE message_id=? ORDER BY id", (mid,)).fetchall():
                        self.db.execute("""INSERT INTO attachments
                            (id,message_id,name,text,pages,chars,created_at,excluded,image_data,image_mime,image_width,image_height)
                            SELECT ?,?,name,text,pages,chars,?,excluded,image_data,image_mime,image_width,image_height
                            FROM attachments WHERE id=?""", (self.allocate_id("attachments"), new_mid, time.time(), aid))
                return new_id

    def delete_conversation(self, conv_id):
        with self.db:
            self.db.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))

    def bulk_conversations(self, ids, action):
        """Applica la stessa azione a più chat in una volta sola. Restituisce quante ne ha toccate."""
        if action not in BULK_ACTIONS:
            raise ValidationError("Azione sconosciuta.")
        ids = sorted({int(i) for i in ids})
        if not ids:
            return 0
        marks = ",".join("?" * len(ids))
        with self.db:
            if action == "delete":
                cur = self.db.execute(f"DELETE FROM conversations WHERE id IN ({marks})", ids)
            elif action == "archive":
                cur = self.db.execute(
                    f"UPDATE conversations SET archived = 1, pinned = 0 WHERE id IN ({marks})", ids)
            elif action == "unarchive":
                cur = self.db.execute(f"UPDATE conversations SET archived = 0 WHERE id IN ({marks})", ids)
            else:
                cur = self.db.execute(
                    f"UPDATE conversations SET pinned = ? WHERE archived = 0 AND id IN ({marks})",
                    [1 if action == "pin" else 0, *ids])
        return cur.rowcount

    # ---- messaggi ------------------------------------------------------------
    def add_message(self, conv_id, role, content, stats=None, rating=0, artifact_sources=(), web_report=None, *, replacement=None, rag_context=None):
        """Salva un messaggio. `stats` (facoltativo) sono i dati della risposta: modello, durata, token…"""
        now = time.time()
        stats = {k: v for k, v in (stats or {}).items() if k in STAT_FIELDS}
        cols = ["id", "conversation_id", "role", "content", "created_at", "rating", *stats]
        with self.write_scope():
            if replacement is not None:
                # The old branch stays readable until the entire replacement commits.
                edit_id, text, previous_id, model, prefs = replacement
                if edit_id is not None:
                    if not self._edit_user_message(conv_id, edit_id, text):
                        raise ValidationError("Messaggio da modificare non disponibile.")
                elif previous_id is not None:
                    self._delete_message(previous_id)
                self.db.execute("UPDATE conversations SET model=? WHERE id=?", (model, conv_id))
                if prefs is not None:
                    self.db.execute("INSERT OR REPLACE INTO web_preferences VALUES (?,?)",
                                    (conv_id, json.dumps(prefs, ensure_ascii=False)))
            cur = self.db.execute(
                f"INSERT INTO messages ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                (self.allocate_id("messages"), conv_id, role, content, now, rating, *stats.values()))
            if rag_context is not None:
                rag.insert_message(self.db, cur.lastrowid, rag_context, content)
            if web_report is not None:
                self.db.execute("INSERT INTO web_reports VALUES (?,?)",(cur.lastrowid,json.dumps(web_report,ensure_ascii=False)))
            for block,code in artifact_sources:
                self.db.execute("INSERT INTO artifact_revisions VALUES (?,?,?,?,?)", (cur.lastrowid,block,0,code,now))
            self.db.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (now, conv_id))
        return cur.lastrowid

    def edit_user_message(self, conv_id, message_id, text):
        """Edit only an existing user message; preserve its attachments, remove successors."""
        if not isinstance(text, str) or not text.strip():
            raise ValidationError("Scrivi un messaggio.")
        with self.db:
            return self._edit_user_message(conv_id, message_id, text)

    def _edit_user_message(self, conv_id, message_id, text):
        cur = self.db.execute(
            "UPDATE messages SET content = ? WHERE conversation_id = ? AND id = ? AND role = 'user'",
            (text.strip(), conv_id, message_id))
        if not cur.rowcount:
            return False
        self.db.execute("DELETE FROM messages WHERE conversation_id = ? AND id > ?", (conv_id, message_id))
        self.db.execute("DELETE FROM memory_proposals WHERE message_id=?", (message_id,))
        self.db.execute("DELETE FROM chat_summaries WHERE conversation_id=?", (conv_id,))
        self.db.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (time.time(), conv_id))
        return True

    def set_rating(self, message_id, rating):
        """Valutazione di una risposta dell'IA: -1, 0 (nessuna) o 1. False se il messaggio non c'è."""
        if rating not in (-1, 0, 1) or isinstance(rating, bool):
            raise ValidationError("La valutazione deve essere -1, 0 oppure 1.")
        with self.db:
            cur = self.db.execute(
                "UPDATE messages SET rating = ? WHERE id = ? AND role = 'assistant'", (rating, message_id))
        return cur.rowcount > 0

    def get_messages(self, conv_id, include_text=False, context_only=False):
        """Messaggi della chat, ciascuno con l'elenco degli allegati.

        Il testo dei documenti si legge solo con include_text=True (è pesante)."""
        rows = self.db.execute(
            "SELECT id, role, content, created_at, model, prompt_tokens, eval_tokens, tok_s,"
            " total_ms, load_ms, finish, rating, important FROM messages WHERE conversation_id = ? ORDER BY id",
            (conv_id,))
        messages = [dict(r) for r in rows]
        columns = "id, message_id, name, pages, chars, excluded, image_mime, image_width, image_height" + (", text, image_data" if include_text else "")
        if include_text and context_only:
            columns=columns.removesuffix(", text, image_data") + ", CASE WHEN NOT excluded THEN text ELSE '' END AS text, CASE WHEN NOT excluded THEN image_data END AS image_data"
        found = self.db.execute(
            f"SELECT {columns} FROM attachments WHERE message_id IN "
            "(SELECT id FROM messages WHERE conversation_id = ?) ORDER BY id", (conv_id,))
        by_message = {}
        for row in found:
            doc = dict(row)
            doc["excluded"] = bool(doc["excluded"])
            if not doc.get("image_mime"):
                for key in ("image_mime","image_width","image_height","image_data"): doc.pop(key,None)
            by_message.setdefault(doc.pop("message_id"), []).append(doc)
        web_data={r[0]:json.loads(r[1]) for r in self.db.execute("SELECT w.message_id,w.data FROM web_reports w JOIN messages m ON m.id=w.message_id WHERE m.conversation_id=?",(conv_id,))}
        rag_data=rag.message_data(self.db,conv_id)
        for message in messages:
            if message["id"] in web_data: message["web"]=web_data[message["id"]]
            if message["id"] in rag_data: message["rag"]=rag_data[message["id"]]
            message["attachments"] = by_message.get(message["id"], [])
        return messages

    def add_attachment(self, message_id, name, text, pages=1, excluded=False, image=None):
        with self.write_scope():
            cur = self.db.execute(
                "INSERT INTO attachments (id, message_id, name, text, pages, chars, created_at, excluded, image_data, image_mime, image_width, image_height)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (self.allocate_id("attachments"), message_id, name, text, pages, len(text), time.time(), 1 if excluded else 0,
                 *[(image or {}).get(k) for k in ('image_data','image_mime','image_width','image_height')]))
        return cur.lastrowid

    def get_image(self, attachment_id):
        row=self.db.execute('SELECT name,image_data,image_mime,image_width,image_height FROM attachments WHERE id=? AND image_data IS NOT NULL',(attachment_id,)).fetchone()
        return dict(row) if row else None

    def set_attachment_excluded(self, attachment_id, excluded):
        """Toglie (o rimette) un allegato dal contesto. Restituisce l'id della chat, o None se non c'è."""
        row = self.db.execute(
            "SELECT m.conversation_id FROM attachments a JOIN messages m ON m.id = a.message_id"
            " WHERE a.id = ?", (attachment_id,)).fetchone()
        if row is None:
            return None
        with self.db:
            self.db.execute("UPDATE attachments SET excluded = ? WHERE id = ?",
                            (1 if excluded else 0, attachment_id))
            self.db.execute("DELETE FROM chat_summaries WHERE conversation_id=?",(row[0],))
        return row[0]

    def delete_message(self, message_id):
        with self.db:
            return self._delete_message(message_id)

    def _delete_message(self, message_id):
        row = self.db.execute("SELECT conversation_id FROM messages WHERE id=?",(message_id,)).fetchone()
        if row:
            summary = self.summary(row[0])
            if summary and message_id in summary["ids"]: self.db.execute("DELETE FROM chat_summaries WHERE conversation_id=?",(row[0],))
        self.db.execute("DELETE FROM messages WHERE id = ?", (message_id,))

    def delete_messages_from(self, conv_id, first_message_id):
        """Elimina il messaggio indicato e tutti quelli successivi."""
        with self.db:
            self.db.execute("DELETE FROM chat_summaries WHERE conversation_id=?",(conv_id,))
            self.db.execute("DELETE FROM messages WHERE conversation_id = ? AND id >= ?",
                            (conv_id, first_message_id))

    # ---- memoria personale ---------------------------------------------------
    def list_memories(self, project_id=None):
        rows = self.db.execute("SELECT id, text, enabled, category, priority, project_id FROM memories WHERE project_id IS ? ORDER BY id",(project_id,))
        return [{"id": r["id"], "text": r["text"], "enabled": bool(r["enabled"]), "category":r["category"], "priority":bool(r["priority"]), **({"project_id":r["project_id"]} if r["project_id"] is not None else {})} for r in rows]

    def _check_new_text(self, text, memory_id=None, project_id=None):
        text = memory.clean_note(text)
        for note in self.list_memories(project_id):
            if note["id"] != memory_id and note["text"].casefold() == text.casefold():
                raise ValidationError("Questa nota esiste già.")
        return text

    def add_memory(self, text, category="Generale", priority=False, project_id=None):
        self.require_project(project_id)
        category = memory.category(category)
        text = self._check_new_text(text, project_id=project_id)
        if len(self.list_memories(project_id)) >= memory.MAX_NOTES:
            raise ValidationError(f"Hai già {memory.MAX_NOTES} note: elimina quelle che non servono più.")
        now = time.time()
        with self.db:
            cur = self.db.execute(
                "INSERT INTO memories (text, enabled, created_at, updated_at, category, priority, project_id) VALUES (?, 1, ?, ?, ?, ?, ?)",
                (text, now, now, category, int(priority), project_id))
        return cur.lastrowid

    def update_memory(self, memory_id, text=None, enabled=None, category=None, priority=None, project_id=None):
        """Modifica il testo e/o attiva/disattiva una nota. False se la nota non esiste."""
        if not any(n["id"] == memory_id for n in self.list_memories(project_id)):
            return False
        sets, values = [], []
        if text is not None:
            sets.append("text = ?")
            values.append(self._check_new_text(text, memory_id, project_id))
        if enabled is not None:
            sets.append("enabled = ?")
            values.append(1 if enabled else 0)
        if category is not None:
            sets.append("category = ?"); values.append(memory.category(category))
        if priority is not None:
            sets.append("priority = ?"); values.append(int(priority))
        if sets:
            with self.db:
                self.db.execute(f"UPDATE memories SET {', '.join(sets)}, updated_at = ? WHERE id = ?",
                                (*values, time.time(), memory_id))
        return True

    def delete_memory(self, memory_id, project_id=None):
        with self.db:
            self.db.execute("DELETE FROM memories WHERE id = ? AND project_id IS ?", (memory_id,project_id))

    # ---- personas ------------------------------------------------------------
    def list_personas(self):
        rows = self.db.execute("SELECT id, name, prompt FROM personas ORDER BY id")
        return [dict(r) for r in rows]

    def save_persona(self, name, prompt, persona_id=None, *, config_values=None):
        name, prompt = settings_io.validate_persona(name, prompt)
        current = self.list_personas()
        others = [p for p in current if p['id'] != persona_id]
        if any(" ".join(p['name'].split()) == name for p in others):
            raise ValidationError("Esiste già una persona con questo nome.")
        try:
            settings_io.check_capacity(config_values or {}, others + [dict(name=name, prompt=prompt)], __version__)
        except ValidationError:
            # Oversized older profiles must still be editable one record at a time.
            old = next((p for p in current if p['id']==persona_id), None)
            if not old or len(json.dumps([name,prompt],ensure_ascii=False).encode()) >= len(json.dumps([old['name'],old['prompt']],ensure_ascii=False).encode()):
                raise
        try:
            with self.db:
                if persona_id is None:
                    cur = self.db.execute(
                        "INSERT INTO personas (name, prompt) VALUES (?, ?)", (name, prompt))
                    return cur.lastrowid
                self.db.execute("UPDATE personas SET name = ?, prompt = ? WHERE id = ?",
                                (name, prompt, persona_id))
                return persona_id
        except sqlite3.IntegrityError:
            raise ValidationError("Esiste già una persona con questo nome.") from None

    def delete_persona(self, persona_id):
        with self.db:
            self.db.execute("DELETE FROM personas WHERE id = ?", (persona_id,))

    # ---- libreria dei prompt -------------------------------------------------
    @staticmethod
    def _prompt(row):
        item = dict(row)
        item["favorite"] = bool(item["favorite"])
        return item

    def list_prompts(self):
        rows = self.db.execute(
            "SELECT id, title, text, category, favorite, uses, last_used_at FROM prompts ORDER BY id")
        return [self._prompt(r) for r in rows]

    def add_prompt(self, title, text, category="Altro", favorite=False):
        title, text, category = prompts.clean_prompt(title, text, category)
        if self.db.execute("SELECT COUNT(*) FROM prompts").fetchone()[0] >= prompts.MAX_PROMPTS:
            raise ValidationError(f"Hai già {prompts.MAX_PROMPTS} prompt: elimina quelli che non servono più.")
        with self.db:
            cur = self.db.execute(
                "INSERT INTO prompts (title, text, category, favorite, created_at) VALUES (?, ?, ?, ?, ?)",
                (title, text, category, 1 if favorite else 0, time.time()))
        return cur.lastrowid

    def update_prompt(self, prompt_id, title=None, text=None, category=None, favorite=None):
        """Modifica un prompt (solo i campi indicati). False se il prompt non esiste."""
        row = self.db.execute("SELECT title, text, category FROM prompts WHERE id = ?",
                              (prompt_id,)).fetchone()
        if row is None:
            return False
        title, text, category = prompts.clean_prompt(
            row["title"] if title is None else title, row["text"] if text is None else text,
            row["category"] if category is None else category)
        sets, values = ["title = ?", "text = ?", "category = ?"], [title, text, category]
        if favorite is not None:
            sets.append("favorite = ?")
            values.append(1 if favorite else 0)
        with self.db:
            self.db.execute(f"UPDATE prompts SET {', '.join(sets)} WHERE id = ?", (*values, prompt_id))
        return True

    def use_prompt(self, prompt_id):
        """Registra che il prompt è stato usato (serve alla cronologia). False se non esiste."""
        with self.db:
            cur = self.db.execute(
                "UPDATE prompts SET uses = uses + 1, last_used_at = ? WHERE id = ?", (time.time(), prompt_id))
        return cur.rowcount > 0

    def delete_prompt(self, prompt_id):
        with self.db:
            self.db.execute("DELETE FROM prompts WHERE id = ?", (prompt_id,))

    # ---- persone: importazione ---------------------------------------------------
    def merge_personas(self, items):
        """Aggiunge le persone nuove e aggiorna quelle con lo stesso nome, tutto in un colpo solo.

        `items` è una lista di (nome, istruzioni) già controllata. Non cancella mai nulla."""
        with self.db:
            existing = {r["name"]: r["id"] for r in self.db.execute("SELECT id, name FROM personas")}
            for name, prompt in items:
                if name in existing:
                    self.db.execute("UPDATE personas SET prompt = ? WHERE id = ?", (prompt, existing[name]))
                else:
                    self.db.execute("INSERT INTO personas (name, prompt) VALUES (?, ?)", (name, prompt))
