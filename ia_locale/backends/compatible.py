"""OpenAI-compatible HTTP/SSE adapter; session or environment credentials."""
from ..errors import ValidationError
import base64, hashlib, http.client, json, os, re, socket, threading
from urllib.parse import urlsplit
from .ollama import BackendError
PRESETS={'openai':'https://api.openai.com/v1','lmstudio':'http://127.0.0.1:1234/v1','llamacpp':'http://127.0.0.1:8080/v1','openrouter':'https://openrouter.ai/api/v1','groq':'https://api.groq.com/openai/v1','mistral':'https://api.mistral.ai/v1','deepseek':'https://api.deepseek.com/v1','compatible':''}
LOCAL={'localhost','127.0.0.1','::1'}
MODEL=re.compile(r'[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}\Z')

def validate_profiles(value):
    if not isinstance(value,list) or len(value)>20: raise ValidationError('Massimo 20 collegamenti.')
    result=[]; seen=set()
    for p in value:
        if not isinstance(p,dict) or set(p)-{'id','provider','url','models','auth','sampling','usage','token_field'}: raise ValidationError('Collegamento non valido: non inserire credenziali.')
        pid,kind=p.get('id'),p.get('provider')
        if not isinstance(pid,str) or not re.fullmatch(r'[a-z][a-z0-9_-]{0,29}',pid) or pid in seen or not isinstance(kind,str) or kind not in PRESETS: raise ValidationError('ID o provider non valido/duplicato.')
        seen.add(pid); url=p.get('url') or PRESETS[kind]
        if not isinstance(url,str) or len(url)>250 or re.search(r'[\s\\%]',url): raise ValidationError('URL non valido.')
        url=url.rstrip('/')
        try: u=urlsplit(url); port=u.port
        except ValueError: raise ValidationError('URL o porta non validi.') from None
        if not u.hostname or u.username or u.password or u.query or u.fragment or u.scheme not in ('http','https') or (u.scheme=='http' and u.hostname not in LOCAL): raise ValidationError('HTTPS remoto; HTTP solo loopback. URL senza credenziali/query/frammenti.')
        if port==0: raise ValidationError('Porta non valida.')
        if kind in ('openai','openrouter','groq','mistral','deepseek') and url!=PRESETS[kind]: raise ValidationError('Endpoint ufficiale fisso; per altri URL usa compatible.')
        models=p.get('models',[])
        if not isinstance(models,list) or len(models)>500: raise ValidationError('Elenco modelli non valido.')
        checked={}
        for m in models:
            if isinstance(m,str): m={'id':m}
            if not isinstance(m,dict) or set(m)-{'id','context_length','output_limit','vision'} or not isinstance(m.get('id'),str) or not MODEL.fullmatch(m['id']): raise ValidationError('ID o metadati modello non validi.')
            d={'id':m['id']}
            for k in ('context_length','output_limit'):
                n=m.get(k)
                if n is not None:
                    if type(n) is not int or not 1<=n<=1048576: raise ValidationError('Limite modello non valido.')
                    d[k]=n
            if 'vision' in m:
                if type(m['vision']) is not bool: raise ValidationError('Vision deve essere booleano.')
                d['vision']=m['vision']
            checked[d['id']]=d
        flags={}
        for k,default in [('auth',u.hostname not in LOCAL),('sampling',False),('usage',kind=='openai')]:
            v=p.get(k,default)
            if type(v) is not bool: raise ValidationError('Opzione provider non valida.')
            flags[k]=v
        field=p.get('token_field','max_completion_tokens' if kind=='openai' else 'max_tokens')
        if field not in ('max_tokens','max_completion_tokens'): raise ValidationError('Campo output non valido.')
        result.append(dict(id=pid,provider=kind,url=url,models=list(checked.values()),token_field=field,**flags))
    return result

def identity(p,model): return f"!{p['provider']}:{p['id']}:{model}"
def secret_name(p): return 'IA_LOCALE_API_'+hashlib.sha256((p['provider']+'\0'+p['id']+'\0'+p['url']).encode()).hexdigest()[:16].upper()
def sse(response):
    data=[]
    for raw in response:
        line=raw.decode('utf-8').rstrip('\r\n')
        if not line:
            if data: yield '\n'.join(data); data=[]
        elif line.startswith('data:'): data.append(line[5:].lstrip(' '))
    if data: yield '\n'.join(data)
def image_url(encoded):
    head=base64.b64decode(encoded[:24])
    if head.startswith(b'\x89PNG'): mime='png'
    elif head.startswith(b'\xff\xd8'): mime='jpeg'
    elif head.startswith(b'RIFF') and head[8:12]==b'WEBP': mime='webp'
    else: raise BackendError('Formato immagine non riconosciuto.')
    return 'data:image/'+mime+';base64,'+encoded

class CompatibleClient:
    def __init__(self,profile):
        self.session_key=None
        self.profile=profile; self.url=urlsplit(profile['url']); self._conn=None; self._response=None; self._stopped=threading.Event()
    def check_ready(self):
        if self.profile['auth'] and not self.session_key and not os.environ.get(secret_name(self.profile)): raise BackendError('Credenziale del collegamento assente nel backend.','credentials')
    def model_details(self,model):
        m=next((m for m in self.profile['models'] if m['id']==model),{})
        return {'capabilities':(['vision'] if m['vision'] else []) if 'vision' in m else None,**{k:m[k] for k in ('context_length','output_limit') if k in m},'metadata_source':'configuration'}
    def _open(self,method,path,body=None):
        self.check_ready()
        if self._stopped.is_set(): raise BackendError('Richiesta interrotta.','connection')
        cls=http.client.HTTPSConnection if self.url.scheme=='https' else http.client.HTTPConnection
        conn=cls(self.url.hostname,self.url.port,timeout=60); self._conn=conn
        headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'}
        try:
            if self.profile['auth']: headers['Authorization']='Bearer '+(self.session_key or os.environ[secret_name(self.profile)])
            conn.request(method,self.url.path.rstrip('/')+path,body=json.dumps(body).encode() if body is not None else None,headers=headers)
            if self._stopped.is_set(): raise BackendError('Richiesta interrotta.','connection')
            resp=conn.getresponse(); self._response=resp
            if not 200<=resp.status<300: raise BackendError(f'Il provider ha risposto con HTTP {resp.status}.','credentials' if resp.status in (401,403) else 'model_missing' if resp.status==404 else 'other')
            return resp
        except BackendError: self._close(); raise
        except (OSError,http.client.HTTPException,ValueError,KeyError): self._close(); raise BackendError('Connessione al provider non riuscita.','connection') from None
    def _close(self):
        if self._response: self._response.close()
        if self._conn: self._conn.close()
        self._response=self._conn=None
    def list_models(self):
        try:
            data=json.loads(self._open('GET','/models').read(2_000_001))
            return sorted({m['id'] for m in data['data'] if isinstance(m.get('id'),str) and MODEL.fullmatch(m['id'])})[:500]
        except (ValueError,KeyError,TypeError,AttributeError,OSError,http.client.HTTPException): raise BackendError('Catalogo non disponibile o non valido.') from None
        finally: self._close()
    def chat_stream(self,model,messages,options,think=None,keep_alive=None):
        converted=[]
        for m in messages:
            content=m['content']
            if m.get('images'): content=[{'type':'text','text':content}]+[{'type':'image_url','image_url':{'url':image_url(x)}} for x in m['images']]
            converted.append({'role':m['role'],'content':content})
        payload={'model':model,'messages':converted,'stream':True}
        if options.get('num_predict'): payload[self.profile['token_field']]=options['num_predict']
        if self.profile['sampling']: payload.update({k:options[k] for k in ('temperature','top_p') if k in options})
        if self.profile['usage']: payload['stream_options']={'include_usage':True}
        finish=None; usage={}; done=False
        try:
            for raw in sse(self._open('POST','/chat/completions',payload)):
                if self._stopped.is_set(): return
                if raw=='[DONE]': done=True; break
                event=json.loads(raw)
                if 'error' in event: raise BackendError('Il provider ha segnalato un errore durante la risposta.')
                if isinstance(event.get('usage'),dict): usage=event['usage']
                for choice in event.get('choices') or []:
                    if choice.get('index',0)!=0: continue
                    delta=choice.get('delta') or {}
                    for key,kind in [('reasoning_content','thinking'),('reasoning','thinking'),('content','text'),('refusal','text')]:
                        if isinstance(delta.get(key),str) and delta[key]: yield kind,delta[key]
                    if choice.get('finish_reason'): finish=choice['finish_reason']
            if not done and finish is None and not self._stopped.is_set(): raise BackendError('Streaming interrotto senza evento finale.','connection')
            if finish in ('tool_calls','function_call','content_filter'): raise BackendError('Risposta terminata senza completamento testuale normale.')
            yield 'stats',{'finish':finish,'prompt_tokens':usage.get('prompt_tokens') if type(usage.get('prompt_tokens')) is int else None,'eval_tokens':usage.get('completion_tokens') if type(usage.get('completion_tokens')) is int else None}
        except (ValueError,TypeError,AttributeError,OSError,http.client.HTTPException): raise BackendError('Streaming del provider interrotto o non valido.','connection') from None
        finally: self._close()
    def summarize(self,model,messages,options):
        out=[]
        for kind,data in self.chat_stream(model,messages,options):
            if kind=='text': out.append(data)
            if kind=='stats' and data.get('finish')=='length': raise BackendError('Riassunto interrotto dal limite di generazione.')
        return ''.join(out)
    def stop(self):
        self._stopped.set(); conn=self._conn; sock=conn.sock if conn else None
        if sock is None and self._response is not None: sock=getattr(getattr(getattr(self._response,'fp',None),'raw',None),'_sock',None)
        if sock is not None:
            try: sock.shutdown(socket.SHUT_RDWR)
            except OSError: pass
