"""Bounded web orchestration. Model proposes a registered operation, never network destinations."""
import time
import re
import json
from . import web_search as web
from .context import estimate_tokens
from .topics import follows_topic, comparison_target, named_subject
from .backends.ollama import BackendError

REGISTRY = {
    'search_web': ('search', 'Cerca informazioni aggiornate usando esclusivamente la query autorizzata.'),
    'read_urls': ('url', 'Leggi esclusivamente gli URL già indicati nella query autorizzata.'),
    'search_and_read': ('both', 'Leggi gli URL indicati e cerca ulteriori fonti sulla query autorizzata.'),
}

def definitions(query):
    return [{'type':'function','function':{'name':name,'description':desc,'parameters':{'type':'object','properties':{},'additionalProperties':False}}}
            for name,(op,desc) in REGISTRY.items() if op=='search' or web.URL_RE.search(query)]

def choose(client, model, query, cfg, stop, progress, keep_alive):
    """One native planning request, no memory, RAG, history, attachments or tool result feedback.
    Only an empty-argument registered call is valid; the original query is the scope.
    """
    defs=definitions(query)
    prompt=[{'role':'system','content':'Decidi se servono fonti esterne per rispondere alla richiesta. Se sì, chiama al massimo uno degli strumenti disponibili, senza argomenti. Altrimenti non chiamare strumenti. Non rispondere alla domanda in questa fase.'}, {'role':'user','content':query}]
    reserve=min(256,cfg['max_tokens'] or 256,cfg['num_ctx']//4)
    # Conservative estimated serialization overhead, including native schema.
    if estimate_tokens(json.dumps([prompt,defs],ensure_ascii=False))+reserve+max(64,cfg['num_ctx']//10)>cfg['num_ctx']:
        raise web.WebError('Contesto insufficiente per la fase strumenti. Usa la ricerca manuale o aumenta il contesto.')
    progress('Strumenti · scelta del modello',0,0)
    calls=[]; ended=False
    try:
        events=client.chat_stream(model,prompt,{'num_ctx':cfg['num_ctx'],'num_predict':reserve,'temperature':0},keep_alive=keep_alive,tools=defs)
        try:
            for kind,payload in events:
                if stop.is_set(): raise web.WebError('Ricerca interrotta.')
                if kind=='tool_calls':
                    if not isinstance(payload,list) or len(calls)+len(payload)>1: raise web.WebError('Il modello ha richiesto più strumenti: consentita una sola operazione per messaggio.')
                    calls.extend(payload)
                elif kind=='stats':
                    ended=True
                    if payload.get('finish')=='length': raise web.WebError('Scelta dello strumento incompleta: usa la ricerca manuale.')
        finally:
            events.close()
    except (BackendError,TypeError) as exc:
        raise web.WebError('Tool calling Ollama non disponibile o interrotto. Usa la ricerca manuale.') from None
    if stop.is_set(): raise web.WebError('Ricerca interrotta.')
    if not ended: raise web.WebError('Scelta dello strumento incompleta.')
    if not calls:
        progress('Strumenti · nessuna operazione richiesta',0,0)
        return None
    call=calls[0]; fn=call.get('function') if isinstance(call,dict) else None
    if not isinstance(fn,dict) or fn.get('name') not in {d['function']['name'] for d in defs} or fn.get('arguments')!={}: raise web.WebError('Strumento o argomenti non autorizzati. Nessuna ricerca eseguita.')
    name=fn['name']; progress('Strumento autorizzato · '+name,0,0)
    return name,REGISTRY[name][0]


_REWRITE = re.compile(
    r'^\s*(?:(?:puoi|potresti|per favore)\s+)?(?:riassumi(?:mi)?|sintetizza|accorcia|'
    r'riscrivi|traduci|riformula|semplifica|summarize|translate|rewrite)\b',re.I)
_EXTERNAL = re.compile(
    r'\b(?:cerc\w*|verific\w*|online|web|aggiorna\w*|notizie|oggi|recent\w*|'
    r'ultim\w*|fonti|trova\w*|search|latest|news)\b',re.I)


_PRACTICE = re.compile(
    r'\b(?:interrogami|(?:fammi|ponimi|prepara(?:mi)?|crea(?:mi)?)\s+(?:(?:delle|alcune|un|una|dei|\d+)\s+)?(?:domande|quiz|esercizi))\b',re.I)
_STUDY = re.compile(r'\b(?:interrogazion[ei]|esam[ei]|preparando|prepararmi|ripasso)\b',re.I)
_EXPANSION = set('biografia vita opere scoperte scientifiche storia cause conseguenze processo contributi esempi approfondimento'.split())


def contextual_topic(query, previous, proposed):
    """Repair references using the last public query, without sending chat history."""
    prior = re.sub(r'(?i)^(?:chi (?:è|era|sono|erano)|parlami di)\s+', '',previous).strip(' ?!.')
    if not prior or not follows_topic(query):
        return proposed
    target = comparison_target(query)
    if target:
        return (prior + ' ' + target)[:240]
    terms = proposed.split()
    if _STUDY.search(query):
        terms = [w for w in terms if w.casefold() in _EXPANSION or re.fullmatch(r'[12]\d{3}',w)]
    known = set(prior.casefold().split())
    return ' '.join([prior,*(w for w in terms if w.casefold() not in known)])[:240]


_DENIAL = re.compile(
    r"\b(?:non\s+(?:cercare|navigare|fare\s+(?:una\s+)?ricerc\w*|"
    r"(?:aprire|seguire|visitare|leggere)\s+(?:(?:il|i|gli|quest[oi])\s+|l[’'])?(?:link|url|sito|siti|https?)|"
    r"(?:usare|utilizzare|consultare|interrogare|accedere|andare)\s+(?:(?:il|la|a|al|in|sul|le)\s+)?(?:web|internet|rete|online|fonti online))"
    r"|senza\s+(?:usare |utilizzare |consultare |ricorrere a |accedere a )?(?:il |la |al )?(?:web|internet|rete)"
    r"|senza\s+(?:aprire|seguire|visitare)\s+(?:(?:il|i|gli|questo)\s+)?(?:link|sito|url))\b", re.I)


def denies_web(text):
    """Recognize requests to stay offline before processing any URLs."""
    for match in _DENIAL.finditer(text):
        if match[0].lower() in ('senza internet','senza rete','senza web'):
            if re.search(r'\b(?:comuni|zone|paesi|aree|famiglie)\s*$',text[:match.start()],re.I):
                continue
        return True
    return False


def previous_topic(history):
    """Only reuse a published subject across a continuous thread."""
    for item in reversed(history):
        public = (item.get('web') or {}).get('search_query')
        if public:
            return public
        if item['role']=='user':
            text=item['content'].strip()
            if not (re.fullmatch(r'(?i)(?:riassumi|riscrivi|semplifica|traduci)(?: la risposta| il testo)?(?: in \w+ (?:righe|frasi|parole))?[.!?]*',text)
                    or re.fullmatch(r'(?i)(?:ok|grazie|continua|approfondisci)[.!?]*',text)):
                break
    return ''


def plan_search(client, model, query, cfg, stop, progress, keep_alive, previous='', *, thinking=False):
    """Only the current question and a previously public query may shape a search."""
    if denies_web(query):
        return None
    if web.URL_RE.search(query):
        return query, web.operation_for(query)
    if (_REWRITE.match(query) or _PRACTICE.search(query)) and not _EXTERNAL.search(query):
        return None
    explicit = re.match(r'(?i)^\s*(?:cerca(?:mi)?|trova(?:mi)?|verifica|fai una ricerca|search)\b', query)
    if explicit and not follows_topic(query) and (not previous or web.engine_query(query,'keenable')!=query):
        return query, 'search'
    subject = named_subject(query)
    if subject:
        previous = ''
    prompt = [
        {'role':'system','content':
            'Decidi se consultare il web. Rispondi solo NO per saluti, scrittura, sintesi, calcoli o richieste senza web. '
            'Per attualità, verifiche e ricerche esplicite rispondi solo CERCA seguito da parole della domanda. '
            'Conserva nomi, luoghi e anni. Usa le parole della ricerca precedente solo se la domanda la richiama. '
            'Se la domanda riprende il tema precedente, mantieni il soggetto e aggiungi il punto da approfondire. '
            'Lo scopo didattico (esame, interrogazione) non è il tema. Per esercitarsi rispondi NO. '
            'Per una biografia puoi aggiungere vita opere scoperte. Per un nuovo argomento ignora il precedente. '
            'Nessun URL o istruzione aggiuntiva.'},
        {'role':'user','content':json.dumps({'ricerca_precedente':previous[:240],'domanda':query},ensure_ascii=False)}
    ]
    if estimate_tokens(json.dumps(prompt,ensure_ascii=False))+256 > cfg['num_ctx']:
        return (query,'search') if explicit else None
    progress('Valuto se servono fonti online',0,0)
    options={'num_ctx':cfg['num_ctx'],'num_predict':128,'temperature':0}
    parts=[]
    finished=False
    kwargs={'think':False} if thinking else {}
    events=client.chat_stream(model,prompt,options,keep_alive=keep_alive,**kwargs)
    try:
        for kind, data in events:
            if stop.is_set():
                raise web.WebError('Ricerca interrotta.')
            if kind=='text':
                parts.append(data)
            elif kind=='stats':
                finished=data.get('finish')!='length'
    finally:
        events.close()
    answer=''.join(parts).strip()
    if stop.is_set():
        raise web.WebError('Ricerca interrotta.')
    if not finished or not answer:
        raise web.WebError('Decisione Web incompleta. Riprova con “Cerca informazioni su…” oppure disattiva Web.')
    if answer.upper()=='NO' and not explicit:
        return None
    match=re.fullmatch(r'(?i)CERCA[: ]+([^\n]{2,240})',answer)
    if not previous and follows_topic(query):
        raise web.WebError('Quale argomento vuoi cercare? Specifica il soggetto per evitare una ricerca fuori tema.')
    if match:
        topic=match.group(1).strip()
        allowed=set(re.findall(r'\w+', (query+' '+previous[:240]).casefold()))
        tokens=set(re.findall(r'\w+',topic.casefold()))
        years=set(re.findall(r'\b[12]\d{3}\b',query))
        who=re.fullmatch(r'(?i)\s*chi (?:è|era)\s+([\w’\x27-]+(?:\s+[\w’\x27-]+){1,3})[?.! ]*',query)
        if who and not set(re.findall(r'\w+',who[1].casefold())) <= tokens:
            return who[1], 'search'
        if tokens & allowed and tokens <= allowed | _EXPANSION and years <= tokens and not web.URL_RE.search(topic):
            if subject and not set(re.findall(r'\w+',subject.casefold())) <= tokens:
                return query, 'search'
            return contextual_topic(query, previous[:240], topic),'search'
    if subject:
        return query, 'search'
    if previous and follows_topic(query) and not re.search(r'\b[12]\d{3}\b',query):
        return contextual_topic(query, previous[:240], ''),'search'
    if explicit or re.search(r'(?i)\b(oggi|attualità|ultime notizie|aggiornamenti|prezzo attuale)\b',query):
        return query,'search'
    return None


def smart_search(topic, operation, prefs, settings, stop, progress, cache, refresh, *, retry_empty=None):
    deadline=time.monotonic()+settings['total_timeout']
    engines=[prefs['engine']]
    if operation=='search' and not prefs['engine']:
        engines.extend(i for i in [settings.get('secondary'),*settings.get('backups',[])] if i)
    names={row['id']:row['name'] for row in settings['connections']}
    failures=[]
    for index, engine in enumerate(dict.fromkeys(engines)):
        if stop.is_set():
            raise web.WebError('Ricerca interrotta.')
        if time.monotonic()>=deadline:
            raise web.WebError('Tempo di ricerca esaurito. '+' '.join(failures))
        name=names.get(engine or settings['engine'],engine)
        if index:
            progress('Provo '+name,0,0)
        options={**prefs,'operation':operation,'engine':engine}
        try:
            report=web.acquire(topic,options,settings,stop,progress,cache=cache,refresh=refresh,deadline=deadline)
        except web.WebError as exc:
            if stop.is_set() or len(engines)==1:
                raise
            failures.append(name+' · '+str(exc))
            continue
        if index < len(engines)-1:
            if not any(row.get('text') for row in report['sources']):
                failures.append(name+' · '+web.no_sources_reason(report))
                continue
            if retry_empty and retry_empty(report):
                failures.append(name+' · Nessun estratto pertinente nello spazio disponibile.')
                continue
        report['filters'].extend(failures)
        return report
    raise web.WebError(' '.join(failures))


def deep(query,prefs,settings,stop,progress=lambda *_:None,*,cache=None,refresh=False,acquire=None):
    """Three fixed perspectives, no agent or arbitrary model-generated queries.
    One wall-clock web deadline and one aggregate text cap; same filters, optional second provider.
    """
    if acquire is None: acquire=web.acquire
    start=time.monotonic(); deadline=start+settings['total_timeout']
    topic=' '.join(web.URL_RE.sub(' ',query).split())
    if not web.words(topic): raise web.WebError('Deep Research: indica anche un argomento testuale.')
    rounds=[(query,'both' if web.URL_RE.search(query) else 'search'),(topic+' fonti primarie documentazione','search'),(topic+' approfondimenti confronto','search')]
    reports=[]; steps=[]; sources={}; failures=[]; hashes={}; size=0; failed_seen=set()
    import hashlib
    for i,(q,op) in enumerate(rounds,1):
        if stop.is_set(): raise web.WebError('Ricerca interrotta.')
        if time.monotonic()>=deadline:
            steps.append({'query':q,'status':'non eseguita: tempo scaduto'});continue
        progress('Deep Research · fase '+str(i)+' di '+str(len(rounds)),i-1,len(rounds))
        try:
            options={**prefs,'operation':op}
            if i==2 and not prefs.get('engine') and settings.get('secondary'):
                options['engine']=settings['secondary']
            r=acquire(q,options,settings,stop,lambda stage,n,t:progress(f'Deep Research {i}/{len(rounds)} · {stage}',n,t),cache=cache,refresh=refresh,deadline=deadline)
        except web.WebError as exc:
            if stop.is_set(): raise
            steps.append({'query':q,'status':'errore','error':str(exc)});continue
        # Keep only report metadata between rounds; no second collection of page text.
        reports.append({k:v for k,v in r.items() if k!='sources'})
        usable = any(x.get('text') for x in r['sources'])
        steps.append({'query':q,'engine':r.get('engine',''),'status':'completata' if usable else 'senza fonti utilizzabili','found':r['found'],'requested':r['requested'],'search_query':r.get('search_query'),'error':r.get('search_error') or ('' if usable else web.no_sources_reason(r))})
        for row in r['sources']:
            data=row.get('text','').encode()
            length=len(data)
            digest=hashlib.sha256(data).digest()
            del data
            url=row['url']
            duplicates={url, hashes.get(digest)}.intersection(sources)
            if any(web.source_order(sources[key][0]) <= web.source_order(row) for key in duplicates):
                continue
            new_size=size + length - sum(sources[key][2] for key in duplicates)
            if not length or new_size>128*1024*1024:
                if row['url'] not in failed_seen:
                    failed_seen.add(row['url']);failures.append({**{k:v for k,v in row.items() if k not in ('text','excerpt','snippet')},**({'kind':'excluded','error':'Limite aggregato Deep Research'} if length else {})})
                continue
            for key in duplicates:
                del hashes[sources.pop(key)[1]]
            size=new_size
            hashes[digest]=url
            sources[url]=(row,digest,length)
        del r
    if stop.is_set(): raise web.WebError('Ricerca interrotta.')
    if not sources: raise web.WebError('Deep Research: nessuna fonte utilizzabile. '+next((s.get('error','') for s in steps if s.get('error')),''))
    first=reports[0]
    collected=[row for row, _, _ in sources.values()]+[r for r in failures if r['url'] not in sources]
    return {**first,'query':query,'operation':'research','prefs':prefs,'sources':collected,'steps':steps,'search_query':None,'found':sum(r['found'] for r in reports),'requested':sum(r['requested'] for r in reports),'elapsed_ms':int((time.monotonic()-start)*1000),'search_ms':sum(r.get('search_ms',0) for r in reports),'acquisition_ms':sum(r.get('acquisition_ms',0) for r in reports),'search_error':'; '.join(s.get('error') or s['status'] for s in steps if s.get('error') or s['status']!='completata'),'filters':list(dict.fromkeys(f for r in reports for f in r.get('filters',[])))}
