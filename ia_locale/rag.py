"""Biblioteca RAG locale, senza servizi o modelli aggiuntivi."""
from .errors import ValidationError
import hashlib
import json
import re
import time
import secrets
from pathlib import PurePosixPath
from . import documents
from .topics import follows_topic
from .context_manager import STOP

MAX_DOCS=100
MAX_TOTAL=250*1024*1024
CHUNK=1000
OVERLAP=150
EXTRA_STOP=set("il lo la i gli le un una uno di da in su al ai ad ed e o a is are of to it as by at on do does was were dimmi trova cerca spiegami qual quale quali quale quali quanto quando dove perché perché perche potresti potete documento documenti file progetto riguardo informazioni dice dici testo informazioni presente presenti".split())
SOURCE_EXTENSIONS=documents.TEXT_EXTENSIONS | {".pdf", ".c", ".h", ".cpp", ".hpp", ".cc", ".java", ".kt", ".rs", ".go", ".ts", ".tsx", ".jsx", ".rb", ".php", ".swift", ".cs", ".vue", ".svelte", ".ps1", ".bat", ".fish", ".dockerfile", ".gradle", ".properties", ".ipynb"}
PLAIN_NAMES={"readme","license","copying","makefile","dockerfile","changelog"}
SCHEMA=[
 'ALTER TABLE projects ADD COLUMN rag_enabled INTEGER NOT NULL DEFAULT 1 CHECK(rag_enabled IN (0,1))',
 '''CREATE TABLE IF NOT EXISTS project_documents(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, sha256 TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, original BLOB NOT NULL,
 size INTEGER NOT NULL, kind TEXT NOT NULL, pages INTEGER NOT NULL, text TEXT NOT NULL, updated_at REAL NOT NULL, UNIQUE(project_id,sha256))''',
 '''CREATE TABLE IF NOT EXISTS document_chunks(id INTEGER PRIMARY KEY AUTOINCREMENT, document_id INTEGER NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
 page INTEGER, section TEXT NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL)''',
 'CREATE INDEX IF NOT EXISTS idx_chunks_document ON document_chunks(document_id)',
 "CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text,name,section,tokenize='unicode61 remove_diacritics 2')",
 'CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON document_chunks BEGIN INSERT INTO chunks_fts(rowid,text,name,section) VALUES(new.id,new.text,(SELECT name FROM project_documents WHERE id=new.document_id),new.section); END',
 'CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON document_chunks BEGIN DELETE FROM chunks_fts WHERE rowid=old.id; END',
 'CREATE TABLE IF NOT EXISTS message_rag(message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, metadata TEXT NOT NULL)',
]

def chunks(doc):
    ordinal=0
    for page,text in enumerate(doc['pages'],1):
        start=0; section=''
        while start<len(text):
            end=min(start+CHUNK,len(text))
            if end<len(text):
                for sep in ('\n\n','\n',' '):
                    cut=text.rfind(sep,start+CHUNK//2,end)
                    if cut>=0:
                        end=cut+len(sep); break
            part=text[start:end].strip()
            if part:
                headings=re.findall(r'^#{1,6}\s+(.+)$',part,re.M)
                if headings: section=headings[-1][:160]
                ordinal+=1
                yield (page if doc['kind']=='pdf' else None,section,ordinal,part)
            if end==len(text): break
            start=max(start+1,end-OVERLAP)

def query(text):
    words=re.findall(r'[^\W_]+',text.casefold())
    words=list(dict.fromkeys(w[:100] for w in words if w not in STOP|EXTRA_STOP and (len(w)>1 or w.isdigit())))[:32]
    # Compound names and versions benefit from exact phrase matches as well as tokens.
    compounds=re.findall(r'[^\W_]+(?:[._-][^\W_]+)+',text.casefold())[:8]
    phrases=[' '.join(re.findall(r'[^\W_]+',c[:100])) for c in compounds]
    return ' OR '.join('"'+w+'"' for w in dict.fromkeys(phrases+words))

def listing(db,pid):
    return [dict(r) for r in db.execute('''SELECT d.id,d.name,d.sha256,d.revision,d.size,d.kind,d.pages,d.updated_at,
    length(d.text) AS chars,(SELECT count(*) FROM document_chunks c WHERE c.document_id=d.id) AS chunks
    FROM project_documents d WHERE d.project_id=? ORDER BY cf(d.name),d.id''',(pid,))]

def row(db,pid,did):
    r=db.execute('SELECT * FROM project_documents WHERE project_id=? AND id=?',(pid,did)).fetchone()
    if r is None: raise ValidationError('Documento non trovato nel progetto.')
    return r

def clean_name(name):
    name=PurePosixPath(name.replace('\\','/')).name.strip()
    if not name or len(name)>240 or any(ord(c)<32 or ord(c)==127 for c in name): raise ValidationError('Nome documento non valido.')
    if PurePosixPath(name).suffix.lower() not in SOURCE_EXTENSIONS and name.casefold() not in PLAIN_NAMES:
        raise ValidationError('Formato non supportato per la biblioteca.')
    return name

def prepare(name,data):
    name=clean_name(name)
    if PurePosixPath(name).suffix.lower() in {'.png','.jpg','.jpeg','.webp','.svg','.gif','.bmp','.tiff'}: raise ValidationError('Le immagini si allegano in chat, non si indicizzano nel RAG testuale.')
    if PurePosixPath(name).suffix.lower() not in {'.pdf','.docx','.odt','.epub'} and b'\x00' in data[:8000]:
        raise ValidationError('Il file sembra binario: formato non supportato.')
    doc=documents.extract(name,data)
    return doc,list(chunks(doc)),hashlib.sha256(data).hexdigest()

def store(db,pid,data,prepared,did=None,expected_revision=None,allow_same_name=False):
    doc,blocks,digest=prepared
    if not blocks: raise ValidationError('Nessun testo indicizzabile.')
    old=row(db,pid,did) if did is not None else None
    if old is not None and expected_revision!=old['revision']: raise ValidationError('Il documento è cambiato: aggiorna la biblioteca.')
    duplicate=db.execute('SELECT id FROM project_documents WHERE project_id=? AND sha256=?',(pid,digest)).fetchone()
    if duplicate and duplicate['id']!=did: raise ValidationError('Documento identico già presente nel progetto.')
    if old is None and not allow_same_name and db.execute('SELECT 1 FROM project_documents WHERE project_id=? AND name=?',(pid,doc['name'])).fetchone():
        raise ValidationError('Nome già presente: usa Sostituisci oppure Importa come nuovo.')
    n,total=db.execute('SELECT count(*),coalesce(sum(size),0) FROM project_documents WHERE project_id=?',(pid,)).fetchone()
    if n+(old is None)>MAX_DOCS or total-(old['size'] if old else 0)+len(data)>MAX_TOTAL:
        raise ValidationError('Limite della biblioteca raggiunto (100 documenti / 250 MiB).')
    text,_=documents.select_pages(doc)
    vals=(doc['name'],digest,data,len(data),doc['kind'],len(doc['pages']),text,time.time())
    # Reindexing identical extraction preserves IDs and thus historical citations.
    if old is not None and old['sha256']==digest and old['name']==doc['name'] and old['text']==text:
        previous=[tuple(r) for r in db.execute('SELECT page,section,ordinal,text FROM document_chunks WHERE document_id=? ORDER BY ordinal',(did,))]
        if previous==blocks:
            with db:
                db.execute('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM document_chunks WHERE document_id=?)',(did,))
                db.execute('INSERT INTO chunks_fts(rowid,text,name,section) SELECT id,text,?,section FROM document_chunks WHERE document_id=?',(doc['name'],did))
            return did
    with db:
        if old is None:
            did=db.execute('INSERT INTO project_documents(project_id,name,sha256,original,size,kind,pages,text,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',(pid,*vals)).lastrowid
        else:
            db.execute('DELETE FROM document_chunks WHERE document_id=?',(did,))
            db.execute('UPDATE project_documents SET name=?,sha256=?,original=?,size=?,kind=?,pages=?,text=?,updated_at=?,revision=revision+1 WHERE id=?',(*vals,did))
        db.executemany('INSERT INTO document_chunks(document_id,page,section,ordinal,text) VALUES (?,?,?,?,?)',((did,*b) for b in blocks))
    return did

def retrieve(db,pid,text):
    q=query(text)
    if not q: return []
    rows=db.execute('''SELECT c.id AS chunk_id,c.text,c.page,c.section,c.ordinal,d.id AS document_id,d.name,d.revision,d.project_id
        FROM chunks_fts JOIN document_chunks c ON c.id=chunks_fts.rowid JOIN project_documents d ON d.id=c.document_id
        WHERE chunks_fts MATCH ? AND d.project_id=? ORDER BY bm25(chunks_fts,1.0,0.2,0.3),c.id LIMIT 15''',(q,pid))
    return [dict(r) for r in rows]

def retrieve_turn(db, pid, messages):
    """Reuse only current chunks from the immediately preceding answer."""
    last = next((i for i in range(len(messages)-1,-1,-1)
                 if messages[i]['role']=='user'), None)
    if last is None:
        return []
    question = messages[last]['content']
    hits = retrieve(db, pid, question)
    if not last or not follows_topic(question):
        return hits
    previous = messages[last-1]
    if previous['role'] != 'assistant':
        return hits
    rows = []
    for ref in (previous.get('rag') or {}).get('rag_sources', [])[:5]:
        if not ref.get('available') or ref.get('project_id') != pid:
            continue
        row = db.execute("""SELECT c.id AS chunk_id,c.text,c.page,c.section,c.ordinal,
            d.id AS document_id,d.name,d.revision,d.project_id
            FROM document_chunks c JOIN project_documents d ON d.id=c.document_id
            WHERE c.id=? AND d.id=? AND d.project_id=? AND d.revision=?""",
            (ref['chunk_id'],ref['document_id'],pid,ref['revision'])).fetchone()
        if row:
            rows.append(dict(row))
    seen = {row['chunk_id'] for row in rows}
    fresh = [hit for hit in hits if hit['chunk_id'] not in seen]
    # Keep room in the five-excerpt budget for newly matched passages.
    return (rows[:2] + fresh + rows[2:])[:15]


def save_message(db,mid,stats,reply=None):
    with db:
        insert_message(db,mid,stats,reply)

def insert_message(db,mid,stats,reply=None):
    """Use the caller's transaction so metadata cannot commit a partial branch."""
    if stats.get('rag_status'):
        metadata={k:stats[k] for k in ('rag_status','rag_tokens','rag_candidates','rag_sources','invalid_refs','cited_refs') if k in stats}
        metadata['source_token']=secrets.token_hex(16)
        if reply is not None:
            refs={int(n) for n in re.findall(r'\[RAG\s+(\d{1,9})\]',reply,re.I)}
            valid={s['number'] for s in metadata.get('rag_sources',[])}
            metadata['invalid_refs']=sorted(refs-valid); metadata['cited_refs']=sorted(refs&valid)
        db.execute('INSERT INTO message_rag(message_id,metadata) VALUES (?,?)',(mid,json.dumps(metadata,ensure_ascii=False)))

def message_data(db,conv_id):
    current=db.execute('SELECT project_id FROM conversations WHERE id=?',(conv_id,)).fetchone()
    result={}
    for r in db.execute('SELECT message_id,metadata FROM message_rag JOIN messages ON messages.id=message_id WHERE conversation_id=?',(conv_id,)):
        meta=json.loads(r['metadata'])
        for s in meta.get('rag_sources',[]):
            s['available']=bool(current and current['project_id']==s['project_id'] and db.execute('''SELECT 1 FROM document_chunks c JOIN project_documents d ON d.id=c.document_id WHERE c.id=? AND d.id=? AND d.revision=? AND d.project_id=?''',(s['chunk_id'],s['document_id'],s['revision'],s['project_id'])).fetchone())
        result[r['message_id']]=meta
    return result

def source(db,conv_id,mid,number,token):
    m=message_data(db,conv_id).get(mid,{})
    if not token or token!=m.get('source_token'): raise ValidationError('La risposta è cambiata: ricarica la conversazione.')
    s=next((x for x in m.get('rag_sources',[]) if x['number']==number),None)
    if not s or not s['available']: raise ValidationError('Fonte non disponibile: rimossa, aggiornata o fuori dal progetto corrente.')
    text=db.execute('SELECT text FROM document_chunks WHERE id=?',(s['chunk_id'],)).fetchone()[0]
    return {**s,'text':text[s.get('start',0):s.get('end',len(text))]}
