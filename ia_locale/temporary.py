"""Separate volatile SQLite storage. All routing occurs under the shared lock."""
from .errors import ValidationError
import time
from contextlib import contextmanager
from .storage import Storage

TABLES = ('conversations', 'messages', 'attachments')

class SessionStorage:
    def __init__(self, permanent):
        self.permanent = permanent
        self.lock = permanent.lock
        self.ram = self._new_ram()
        self.last_seen = {}
        self.counters = {t: permanent.db.execute(f'SELECT coalesce(max(id),0) FROM {t}').fetchone()[0] for t in TABLES}
        permanent.allocate_id = self.ram.allocate_id = self._allocate

    def _new_ram(self):
        ram=Storage(':memory:')
        ram.db.execute('PRAGMA temp_store=MEMORY')
        ram.db.execute('PRAGMA secure_delete=ON')
        ram.db.execute('PRAGMA journal_mode=MEMORY')
        ram.lock=self.lock
        ram.allocate_id=self._allocate
        with ram.db: ram.db.execute('DELETE FROM personas')
        return ram

    def _allocate(self, table):
        # Also accommodate low-level writes through the original Storage instance.
        with self.lock:
            n = max(self.counters[table], *(db.execute(f'SELECT coalesce(max(id),0) FROM {table}').fetchone()[0] for db in (self.permanent.db,self.ram.db))) + 1
            self.counters[table] = n
            return n

    def __getattr__(self, name):
        return getattr(self.permanent, name)

    def _store(self, table, ident):
        return self.ram if self.ram.db.execute(f'SELECT 1 FROM {table} WHERE id=?',(ident,)).fetchone() else self.permanent

    def _persona(self, pid):
        if pid is None: return
        row = self.permanent.db.execute('SELECT * FROM personas WHERE id=?',(pid,)).fetchone()
        if row:
            with self.ram.write_scope():
                self.ram.db.execute('INSERT INTO personas(id,name,prompt) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET prompt=excluded.prompt,name=excluded.name',(pid,'Persona '+str(pid),row['prompt']))

    @contextmanager
    def initial_send(self, temporary):
        # Caller holds the session lock. Nested writes share this transaction.
        store=self.ram if temporary else self.permanent
        seen=dict(self.last_seen)
        store.sending=True
        try:
            with store.db:
                store.db.execute("BEGIN IMMEDIATE")
                yield
        except BaseException:
            self.last_seen=seen
            raise
        finally:
            store.sending=False

    def create_conversation(self, title, model='', system_prompt='', persona_id=None, temporary=False, project_id=None):
        if not temporary: return self.permanent.create_conversation(title,model,system_prompt,persona_id,False,project_id)
        if project_id is not None: raise ValidationError('Le chat temporanee sono indipendenti.')
        self._persona(persona_id)
        cid=self.ram.create_conversation(title,model,system_prompt,persona_id,True)
        self.last_seen[cid]=time.monotonic()
        return cid

    def get_conversation(self, cid):
        return self._store('conversations',cid).get_conversation(cid)

    def list_conversations(self, search='', archived=False, project_id=None):
        rows=self.permanent.list_conversations(search,archived,project_id)
        if project_id is None: rows+=self.ram.list_conversations(search,archived)
        return sorted(rows,key=lambda c:(c['pinned'],c['updated_at'],c['id']),reverse=True)

    def temporary_ids(self): return self.ram.temporary_ids()
    def archived_count(self): return self.permanent.archived_count()+self.ram.archived_count()
    def bytes_used(self):
        return self.ram.db.execute('PRAGMA page_count').fetchone()[0]*self.ram.db.execute('PRAGMA page_size').fetchone()[0]

    def compact(self):
        # VACUUM is RAM-only, frees SQLite pages after explicit discard.
        try:
            if not self.ram.temporary_ids():
                old=self.ram;self.ram=self._new_ram();old.close();return
            self.ram.db.execute('VACUUM')
            self.ram.db.execute('PRAGMA shrink_memory')
        except Exception:
            # Deletion already committed; compaction is best effort.
            pass

    def delete_temporary(self):
        old=self.permanent.delete_temporary() # cleanup legacy version on startup
        n=self.ram.delete_temporary(); self.last_seen.clear()
        if n: self.compact()
        return n+old

    def delete_conversation(self,cid):
        store=self._store('conversations',cid)
        store.delete_conversation(cid)
        if store is self.ram:
            self.last_seen.pop(cid,None); self.compact()

    def update_conversation(self,cid,**fields):
        store=self._store('conversations',cid)
        if store is self.permanent:
            if fields.get('temporary'): raise ValidationError('Apri una nuova chat temporanea.')
            return store.update_conversation(cid,**fields)
        if 'persona_id' in fields: self._persona(fields['persona_id'])
        if fields.get('temporary') is False:
            # Preserve IDs, timestamps, statistics, attachments, artifact versions. One disk transaction.
            fields.pop('temporary')
            if fields: store.update_conversation(cid,**fields)
            dst=self.permanent.db; src=self.ram.db
            with dst:
                row=dict(src.execute('SELECT * FROM conversations WHERE id=?',(cid,)).fetchone())
                row['temporary']=0
                if row['persona_id'] is not None and not dst.execute('SELECT 1 FROM personas WHERE id=?',(row['persona_id'],)).fetchone(): row['persona_id']=None
                self._insert(dst,'conversations',row)
                for w in src.execute('SELECT * FROM web_preferences WHERE conversation_id=?',(cid,)):
                    self._insert(dst,'web_preferences',dict(w))
                for m in src.execute('SELECT * FROM messages WHERE conversation_id=? ORDER BY id',(cid,)):
                    self._insert(dst,'messages',dict(m))
                    for table in ('attachments','artifact_revisions','web_reports'):
                        for r in src.execute(f'SELECT * FROM {table} WHERE message_id=?',(m['id'],)):
                            self._insert(dst,table,dict(r))
            self.delete_conversation(cid)
            return
        return store.update_conversation(cid,**fields)

    @staticmethod
    def _insert(db,table,row):
        if table == 'messages' and row.get('model') is None:
            # Older archives declared messages.model NOT NULL DEFAULT ''.
            model_col = next((c for c in db.execute('PRAGMA table_info(messages)') if c['name'] == 'model'), None)
            if model_col is not None and model_col['notnull']:
                row = dict(row, model='')
        db.execute(f'INSERT INTO {table} ({",".join(row)}) VALUES ({",".join("?" for _ in row)})',tuple(row.values()))

    def duplicate_conversation(self,cid):
        if self._store('conversations',cid) is self.ram: raise ValidationError('Salva esplicitamente la chat temporanea prima di duplicarla.')
        return self.permanent.duplicate_conversation(cid)

    def move_conversations(self,ids,pid):
        if any(self._store('conversations',i) is self.ram for i in ids): raise ValidationError('Salva prima le chat temporanee.')
        return self.permanent.move_conversations(ids,pid)

    def bulk_conversations(self,ids,action):
        ram=[i for i in ids if self._store('conversations',i) is self.ram]
        if ram and action!='delete': raise ValidationError('Salva prima le chat temporanee.')
        n=self.permanent.bulk_conversations([i for i in ids if i not in ram],action)
        for i in set(ram): self.delete_conversation(i); n+=1
        return n

    def delete_persona(self,pid):
        self.permanent.delete_persona(pid)
        self.ram.delete_persona(pid)

    def close_ram(self):
        self.ram.close()
        self.permanent.allocate_id=lambda table:None

# Methods whose first argument is the ID of an existing row.
def _route(table,name):
    def routed(self,ident,*args,**kwargs):
        return getattr(self._store(table,ident),name)(ident,*args,**kwargs)
    return routed
for table,names in {'conversations':('get_messages','add_message','edit_user_message','delete_messages_from','summary','clear_summary','web_preferences','save_web_preferences'),
                    'messages':('add_attachment','delete_message','set_important','set_rating','save_web_report'),
                    'attachments':('get_image','set_attachment_excluded')}.items():
    for name in names: setattr(SessionStorage,name,_route(table,name))
