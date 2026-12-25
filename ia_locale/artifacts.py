"""Artifact sources are inert text. Only the browser preview explicitly runs code."""
from .errors import ValidationError
import re
import time
from .context import estimate_tokens, estimate_conversation

MAX_CODE = 1_000_000
MAX_REVISIONS = 30
LANGUAGES = {'html':'html','htm':'html','svg':'svg','md':'markdown','markdown':'markdown','mermaid':'mermaid'}


def blocks(text):
    lines=text.replace('\r\n','\n').replace('\r','\n').split('\n')
    out=[]; i=0
    while i<len(lines):
        match=re.fullmatch(r'\s*```([\w+#.:/-]*)(?:[ \t]+([^`]*?))?\s*',lines[i])
        if not match:
            i+=1; continue
        first=match.group(1).split(':')[0]
        if re.search(r'\.[A-Za-z]\w{0,9}$',first): first=first.rsplit('.',1)[-1]
        i+=1; start=i
        while i<len(lines) and not re.fullmatch(r'\s*```\s*',lines[i]): i+=1
        # Open fences may be displayed as code, but cannot become a persistent artifact.
        out.append((LANGUAGES.get(first.lower()),'\n'.join(lines[start:i]),i<len(lines)))
        i+=1
    return out


def _original(db,mid,block):
    row=db.execute('SELECT role,content FROM messages WHERE id=?',(mid,)).fetchone()
    if not row or row['role']!='assistant': raise ValidationError('Risposta non disponibile.')
    items=blocks(row['content'])
    if not 0<=block<len(items) or not items[block][0] or not items[block][2]: raise ValidationError('Blocco non disponibile o incompleto.')
    lang,code,_=items[block]
    if len(code.encode('utf-8'))>MAX_CODE: raise ValidationError('Artefatto troppo grande (massimo 1 MB).')
    return lang,code


def get(db,mid,block,metadata=False,revision=None):
    lang,code=_original(db,mid,block)
    if revision is not None:
        row=db.execute('SELECT revision,code,created_at FROM artifact_revisions WHERE message_id=? AND block=? AND revision=?',(mid,block,revision)).fetchone()
        if row: return dict(row)
        if revision==0:return {'revision':0,'code':code}
        raise ValidationError('Revisione non disponibile.')
    columns='revision,created_at' if metadata else 'revision,code,created_at'
    revs=[dict(r) for r in db.execute(f'SELECT {columns} FROM artifact_revisions WHERE message_id=? AND block=? ORDER BY revision',(mid,block))]
    if not revs or revs[0]['revision']!=0: revs.insert(0,{'revision':0} if metadata else {'revision':0,'code':code})
    return {'language':lang,'versions':revs}


def save(db,mid,block,code):
    if not isinstance(code,str) or len(code.encode('utf-8'))>MAX_CODE: raise ValidationError('Codice non valido o troppo grande (massimo 1 MB).')
    data=get(db,mid,block)
    versions=data['versions']
    if len(versions)>MAX_REVISIONS: raise ValidationError('Limite di 30 revisioni raggiunto. Scarica il codice per conservarne altre.')
    if code==versions[-1]['code']: return data
    with db:
        db.execute('INSERT INTO artifact_revisions VALUES (?,?,?,?,?)',(mid,block,versions[-1]['revision']+1,code,time.time()))
    return get(db,mid,block)


MARKER = '[Artefatto separato]'
MARK_INFO = 'local-ai-artifact'
MAX_CONTINUATIONS = 2
PROTOCOL = ('Per un risultato visualizzabile richiesto dall’utente (applicazione, grafico, sito, '
            'diagramma), usa un blocco delimitato da tre backtick con linguaggio html, svg, '
            'markdown o mermaid seguito dalla parola artifact, per esempio ```html artifact. '
            'Scrivi un sorgente completo e autosufficiente, poi chiudi il blocco con tre backtick. '
            'Per semplici esempi di codice usa blocchi normali. Non usare servizi esterni.')
FENCE = re.compile(r'^([ \t]*```([\w+#.:/-]*)(?:[ \t]+([^`]*?))?[ \t]*)$', re.M)


def segments(text):
    """Return fence spans with stable ordinal, even for unsupported/unclosed blocks."""
    text=text.replace('\r\n','\n').replace('\r','\n')
    matches=list(FENCE.finditer(text)); i=0; ordinal=0
    while i<len(matches):
        start=matches[i]; first=start.group(2).split(':')[0]
        if re.search(r'\.[A-Za-z]\w{0,9}$',first): first=first.rsplit('.',1)[-1]
        j=i+1
        while j<len(matches) and (matches[j].group(2) or matches[j].group(3)): j+=1
        end=matches[j] if j<len(matches) else None
        code=text[start.end():end.start() if end else len(text)]
        if code.startswith('\n'): code=code[1:]
        if end and code.endswith('\n'): code=code[:-1]
        yield ordinal,start.start(),end.end() if end else len(text),LANGUAGES.get(first.lower()),code,bool(end),start.group(3) or ''
        ordinal+=1; i=j+1


def marker_header(text, start, lang):
    from .files import parse_info
    _, name = parse_info(text[start:].split('\n', 1)[0].strip()[3:])
    return f'```{lang} {MARK_INFO}' + (' ' + name if name else '')


def direct_blocks(text, promote=False):
    """Compact complete artifact blocks; source stored as revision zero in same transaction."""
    text=text.replace('\r\n','\n').replace('\r','\n'); out=[]; sources=[]; pos=0
    for n,start,end,lang,code,closed,info in segments(text):
        if lang and closed and code.strip() and len(code.encode('utf-8'))<=MAX_CODE and (promote or re.search(r'\bartifact\b',info,re.I)):
            out.extend((text[pos:start],f'{marker_header(text, start, lang)}\n{MARKER}\n```')); pos=end
            sources.append((n,code))
    out.append(text[pos:]); return ''.join(out),sources


def incomplete(text):
    items=list(segments(text)); return bool(items and items[-1][3] and not items[-1][5])


def continuation_payload(original, partial, ctx, reserve, image_tokens=None):
    """Keep the initial request (including images); use only a bounded source tail if needed."""
    instruction='Continua ESATTAMENTE dal punto in cui il blocco di codice è stato interrotto. Non ripetere il codice, non aprire un nuovo blocco, chiudilo con tre backtick soltanto quando completo.'
    budget=ctx-reserve-max(16,ctx//10)
    # Use a conservative image allowance; base64 itself is not a text token estimate.
    image_tokens=image_tokens if image_tokens is not None else sum(1024*len(m.get('images',[])) for m in original)
    base=estimate_conversation(original)+image_tokens+estimate_tokens(instruction)+8
    remaining=budget-base
    if remaining<96: return None
    tail=partial[-max(0,int(remaining*2.5)):]
    if tail!=partial: tail='[Inizio già generato, segue la coda da continuare]\n'+tail
    result=[*original,{'role':'assistant','content':tail},{'role':'user','content':instruction}]
    return result if estimate_conversation(result)+image_tokens<=budget else None


def append_continuation(partial, piece):
    if not piece.strip(): return None
    # A model restarting a fenced file is not a continuation. Preserve original instead.
    if re.search(r'(?m)^\s*```[\w+#.:/-]+',piece): return None
    for n in range(min(len(partial),len(piece),4096),23,-1):
        if partial.endswith(piece[:n]): return partial+piece[n:]
    if piece.strip() in partial: return None
    return partial+piece


def source_text(db,mid,text,latest=False):
    """Resolve direct references for exports, or the selected source for an explicit edit."""
    out=[]; pos=0
    for n,start,end,lang,code,closed,info in segments(text):
        if lang and closed and info.split(" ",1)[0]==MARK_INFO and code==MARKER:
            row=db.execute('SELECT code FROM artifact_revisions WHERE message_id=? AND block=? ORDER BY revision '+('DESC' if latest else 'ASC')+' LIMIT 1',(mid,n)).fetchone()
            if row:
                out.extend((text[pos:start],f'```{lang}\n{row[0]}\n```')); pos=end
    out.append(text[pos:]);return ''.join(out)


def marked_incomplete(text):
    return any(lang and not closed and re.search(r'\bartifact\b',info,re.I) for _,_,_,lang,_,closed,info in segments(text))


def stream_view(text,promote=False):
    text=text.replace('\r\n','\n').replace('\r','\n'); out=[]; pos=0
    for n,start,end,lang,code,closed,info in segments(text):
        if lang and (promote or re.search(r'\bartifact\b',info,re.I)):
            out.extend((text[pos:start],f'{marker_header(text, start, lang)}\n{MARKER}\n```'));pos=end
    out.append(text[pos:]);return ''.join(out)


def convert(db,mid,block):
    lang,code=_original(db,mid,block)
    row=db.execute('SELECT content FROM messages WHERE id=?',(mid,)).fetchone()
    text=row['content'].replace('\r\n','\n').replace('\r','\n')
    segment=next((x for x in segments(text) if x[0]==block),None)
    if segment is None or not segment[5] or not code.strip(): raise ValidationError('Blocco incompleto o vuoto.')
    if segment[6].split(" ",1)[0]==MARK_INFO and code==MARKER: return get(db,mid,block,metadata=True)
    _,start,end,*_=segment
    compact=text[:start]+f'{marker_header(text, start, lang)}\n{MARKER}\n```'+text[end:]
    with db:
        db.execute('INSERT OR IGNORE INTO artifact_revisions VALUES (?,?,?,?,?)',(mid,block,0,code,time.time()))
        db.execute('UPDATE messages SET content=? WHERE id=?',(compact,mid))
        db.execute('DELETE FROM chat_summaries WHERE conversation_id=(SELECT conversation_id FROM messages WHERE id=?)',(mid,))
    return get(db,mid,block,metadata=True)
