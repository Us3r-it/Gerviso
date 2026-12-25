"""Server locale: collega la pagina web all'archivio (SQLite) e a Ollama.

Ascolta solo su 127.0.0.1. Ogni richiesta alle API deve avere il codice segreto
generato a ogni avvio (lo riceve solo la pagina servita da questo programma),
così altri siti aperti nel browser non possono usarlo.
"""
from .errors import ValidationError, internal_error

import json
import base64
import sqlite3
import tempfile
import zipfile
from datetime import date
import shutil
from contextlib import closing, nullcontext
from urllib.parse import quote
import re
import secrets
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import __version__, documents, files, memory, prompts, settings_io, system, context_manager, summaries, projects, rag, vision
from .backends.ollama import BackendError, OllamaClient
from . import browsers
from .backends.providers import create_client, resolve
from .backends.compatible import identity, secret_name, CompatibleClient, validate_profiles, PRESETS
from .context import estimate_conversation, estimate_tokens, usage_level
from .documents import DocumentError
from .export import export_markdown, suggested_filename
from .storage import BULK_ACTIONS
from .temporary import SessionStorage
from .lifecycle import BrowserSession
from . import artifacts, web_search, research
from .text import make_title
from .truncation import fences_open, truncation_reason

WEB_DIR = Path(__file__).parent / "web"
CONTENT_TYPES = {".svg": "image/svg+xml", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8"}
THINK_MAP = {"spento": False, "acceso": True}
MAX_BODY = 5 * 1024 * 1024
# Una chat temporanea sparisce da sola se la pagina resta chiusa (o senza dare segno di vita) per più di
# questi secondi. La pagina «dà segno di vita» a ogni richiesta e con un battito ogni 30 secondi: così un
# ricaricamento accidentale non fa perdere niente, ma chiudere la scheda sì.
TEMP_GRACE = 180.0
REAP_INTERVAL = 15.0
# 'unsafe-inline' serve allo stile scritto dentro la pagina (il tema). Restano comunque
# vietati script esterni, immagini e connessioni verso qualsiasi altro indirizzo.
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline'; "
       "style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; frame-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
       "frame-ancestors 'none'")


class Stream:
    """Una risposta in corso: serve a poterla interrompere dal pulsante Stop."""

    def __init__(self, client, model=None, kind="chat"):
        self.id = uuid.uuid4().hex
        self.client = client
        self.model = model
        self.kind = kind                  # "chat" oppure "pull" (scaricamento di un modello)
        self.stopped = threading.Event()

    def stop(self):
        self.stopped.set()
        self.client.stop()


class AppServer:
    def __init__(self, config, storage, port=0, client_factory=None,
                 temp_grace=TEMP_GRACE, reap_interval=REAP_INTERVAL):
        self.config, self.storage = config, SessionStorage(storage)
        self.temp_grace, self.reap_interval = temp_grace, reap_interval
        self.last_seen = time.monotonic()          # l'ultima volta che la pagina si è fatta sentire
        self.session = BrowserSession()
        self._stop_reaper = threading.Event()
        self.token = secrets.token_urlsafe(24)
        self.client_factory = client_factory or (lambda: create_client(config))
        self.streams = {}
        self.streams_lock = threading.Lock()
        self.config_write_lock = threading.Lock()
        self.generation_lock = threading.Lock()
        self.rag_lock = threading.Lock()
        self.web_cache = web_search.Cache()
        self.web_keys = {}
        self.provider_keys = {}
        self.active_chat = None
        self.staged = {}                  # allegati letti ma non ancora inviati
        self.staged_lock = threading.Lock()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", port), _make_handler(self))
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}/"
        self._thread = None

    def start(self):
        self.discard_temporary()                   # quelle rimaste dall'ultima volta non devono esistere più
        self._thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self._thread.start()
        threading.Thread(target=self._reaper, daemon=True).start()

    def touch(self):
        self.last_seen = time.monotonic()

    def discard_temporary(self):
        with self.storage.lock:
            return self.storage.delete_temporary()

    def _chat_in_corso(self):
        with self.streams_lock:
            return any(s.kind == "chat" for s in self.streams.values())

    def _reaper(self):
        """Scarta le chat temporanee se la pagina non si fa sentire da troppo tempo.

        Si usa l'orologio «monotonic»: se il computer va in sospensione il tempo di sospensione non conta."""
        while not self._stop_reaper.wait(self.reap_interval):
            try:
                self.prune_staged()
                with self.storage.lock:
                    now=time.monotonic()
                    for cid, seen in list(self.storage.last_seen.items()):
                        if cid!=self.active_chat and now-seen>=self.temp_grace:
                            self.storage.delete_conversation(cid)
            except Exception:
                pass

    def stop(self):
        self._stop_reaper.set()
        with self.streams_lock:
            for stream in list(self.streams.values()):
                stream.stop()
        self.httpd.shutdown()
        self.httpd.server_close()
        # Wait for an in-flight generation before closing volatile storage.
        if self.generation_lock.acquire(timeout=2):
            try:
                with self.storage.lock: self.storage.close_ram()
            finally: self.generation_lock.release()

    # ---- funzioni condivise dai percorsi -------------------------------------
    def project_context(self, conv, cfg=None):
        cfg = dict(self.config.values if cfg is None else cfg)
        if conv.get('temporary'):
            cfg.update(memory_enabled=False, memory_suggestions=False)
            return conv, cfg, []
        project = self.storage.get_project(conv.get('project_id'))
        notes = []
        if project:
            cfg.update(project['parameters'])
            conv = {**conv, 'system_prompt':'\n\n'.join(x for x in (conv['system_prompt'],
                ('Istruzioni del progetto:\n'+project['instructions']) if project['instructions'] else '') if x)}
            mode = project['memory_mode']
            if mode != 'disabled': notes = self.storage.list_memories(project['id'])
            if mode == 'combined': notes += self.storage.list_memories()
        else: notes = self.storage.list_memories()
        return conv, cfg, notes

    def system_text(self, conv):
        with self.storage.lock:
            conv,cfg,notes=self.project_context(conv)
            return "\n\n".join(part for part in (conv['system_prompt'],memory.block(notes) if cfg['memory_enabled'] else '') if part)

    def memory_state(self, project_id=None):
        with self.storage.lock:
            notes = self.storage.list_memories(project_id)
            proposals = self.storage.proposals(project_id) if self.config['memory_enabled'] and self.config['memory_suggestions'] else []
        active = [n for n in notes if n['enabled']]
        return {"notes": [{**n, "tokens": memory.note_tokens(n["text"])} for n in notes],
                "active_count": len(active), "active_tokens": estimate_tokens(memory.block(active)),
                "max_notes": memory.MAX_NOTES, "max_chars": memory.MAX_NOTE_CHARS,
                "categories": list(memory.CATEGORIES), "proposals": proposals, 'project_id':project_id}

    def model_client(self, model):
        client, name = resolve(self.config, model, self.client_factory)
        if isinstance(client, CompatibleClient):
            client.session_key = self.provider_keys.get(secret_name(client.profile))
        return client, name

    def model_details(self, model):
        if not model: return {}
        try:
            client, raw = self.model_client(model)
            return client.model_details(raw) or {}
        except (BackendError, AttributeError): return {}

    def resolve_context(self, conv, cfg=None, model=None):
        effective, cfg, notes = self.project_context(conv, cfg)
        project = self.storage.get_project(conv.get('project_id')) if not conv.get('temporary') else None
        model = model or conv.get('model') or (project or {}).get('model') or cfg['default_model']
        details = self.model_details(model) if model else {}
        # Local Ollama can route a cloud model even through a loopback endpoint.
        if model.startswith('!'):
            destination = 'provider'
        elif details.get('cloud') or model.lower().endswith((':cloud','-cloud')):
            destination = 'cloud'
        elif urlparse(cfg['ollama_url']).hostname not in settings_io.LOCAL_HOSTS:
            destination = 'remote'
        else:
            destination = 'local'
        if destination != 'local' and not cfg.get('external_memory'):
            notes = []
        declared = details.get('context_length')
        if type(declared) is not int or declared <= 0: declared = None
        requested = cfg['num_ctx']
        cfg['num_ctx'] = min(requested, declared) if declared is not None else requested
        info = {'model':model, 'destination':destination, 'configured_limit':requested, 'model_limit':declared, **({'output_limit':details.get('output_limit')} if model.startswith('!') else {})}
        return effective, cfg, notes, details, info

    def plan_context(self, conv, messages, use_summary=True, cfg=None, resolved=None, model=None, web_report=None, *, measure_web=False):
        with self.storage.lock:
            summary = self.storage.summary(conv["id"]) if use_summary and conv.get("id") and not conv.get("temporary") else None
            conv,cfg,notes,_,info=resolved or self.resolve_context(conv,cfg,model)
            candidates=None; status=None
            pid=conv.get('project_id')
            if pid is not None and not conv.get('temporary'):
                project=self.storage.get_project(pid)
                if not cfg['smart_context']: status='paused'
                elif not project or not project['rag_enabled']: status='disabled'
                else:
                    try:
                        candidates=rag.retrieve_turn(self.storage.db,pid,messages)
                        status='found' if candidates else 'no_results'
                    except sqlite3.Error: status='error'
            output_cap=info.get('output_limit')
            plan_cfg=cfg
            if output_cap and not cfg['max_tokens'] and output_cap < cfg['num_ctx']//4:
                plan_cfg={**cfg,'max_tokens':output_cap}
            payload, stats = context_manager.plan(conv, messages, notes, plan_cfg, summary,candidates,status,web_report,measure_web=measure_web)
            if output_cap and cfg['max_tokens']>output_cap:
                stats['blocked']='Il limite risposta supera il limite output dichiarato.'
            if info['model'].startswith('!') and not stats.get('smart'):
                reserve=cfg['max_tokens'] or min(cfg['num_ctx']//4,output_cap or cfg['num_ctx']//4)
                stats['reserve']=reserve
                if stats['used']+reserve>cfg['num_ctx']: stats['blocked']='Contesto e output superano il budget stimato.' 
            stats.update(info)
            if cfg['num_ctx'] < 512:
                stats['blocked'] = 'Il limite dichiarato dal modello è inferiore al minimo di 512 token.'
            elif cfg['max_tokens'] >= cfg['num_ctx']:
                stats['blocked'] = 'Il limite risposta non entra nel contesto effettivo. Riducilo nelle impostazioni.'
            elif not cfg['smart_context'] and info['model_limit'] is not None and stats['used'] + cfg['max_tokens'] > cfg['num_ctx']:
                stats['blocked'] = 'La cronologia e il limite risposta superano il contesto effettivo. Usa la gestione intelligente o riduci il contenuto.'
            if conv.get('project_id') is not None:
                stats['memory_details'] = [n for n in notes if n['id'] in stats.get('memory_ids',[])]
            return payload, stats

    def context_for(self, conv, messages, model=None, resolved=None):
        return self.plan_context(conv, messages, model=model, resolved=resolved)[1]

    STAGE_IDLE = 1800

    def prune_staged(self, owner="", active=()):
        with self.staged_lock:
            now=time.monotonic()
            for key, (tab,seen,doc) in list(self.staged.items()):
                if now-seen >= self.STAGE_IDLE:
                    del self.staged[key]
                elif tab==owner and key in active:
                    self.staged[key]=(tab,now,doc)

    def stage(self, doc, owner=""):
        self.prune_staged()
        with self.staged_lock:
            if len(self.staged)>=30 or sum(tab==owner for tab,_,_ in self.staged.values())>=10:
                raise ApiError(429,"Troppi allegati in attesa. Rimuovi un file o completa un invio prima di aggiungerne altri.")
            key="s"+uuid.uuid4().hex[:16]
            self.staged[key]=(owner,time.monotonic(),doc)
            return key

    def get_staged(self, doc_id, owner=""):
        self.prune_staged()
        with self.staged_lock:
            record=self.staged.get(doc_id)
            if record and record[0]==owner:
                self.staged[doc_id]=(owner,time.monotonic(),record[2])
                return record[2]

    def drop_staged(self, doc_ids, owner=""):
        with self.staged_lock:
            for doc_id in doc_ids:
                if doc_id in self.staged and self.staged[doc_id][0]==owner:
                    del self.staged[doc_id]

    def models(self):
        external=[identity(p,m["id"]) for p in self.config["provider_profiles"] for m in p["models"]]
        try:
            return self.client_factory().list_models()+external, None
        except BackendError as exc:
            return external, {"message": exc.message, "kind": exc.kind}

    def manage_state(self):
        """Tutto ciò che serve alla schermata «Modelli e memoria»."""
        state = {"installed": [], "running": [], "error": None, "system": system.memory_info(),
                 "keep_alive": self.config["keep_alive"], "default_model": self.config["default_model"]}
        client = self.client_factory()
        try:
            state["installed"] = client.installed_models()
            state["running"] = client.running_models()
        except BackendError as exc:
            state["error"] = {"message": exc.message, "kind": exc.kind}
        return state

    def prompt_state(self):
        with self.storage.lock:
            return {"items": self.storage.list_prompts(), "categories": list(prompts.CATEGORIES),
                    "max_title": prompts.MAX_TITLE, "max_text": prompts.MAX_TEXT}

    def persona_prompt(self, persona_id):
        """Restituisce (id, istruzioni) della persona, oppure (None, istruzioni predefinite)."""
        for persona in self.storage.list_personas():
            if persona["id"] == persona_id:
                return persona["id"], persona["prompt"]
        return None, self.config["system_prompt"]


def _public_messages(messages):
    """Messaggi per il browser: dei documenti restano nome e dimensioni, non il testo.

    Per le risposte dell'IA c'è anche `truncated`: perché sembra tagliata (o None). Una risposta che
    segue una richiesta «Continua…» riprende dal blocco di codice rimasto aperto prima."""
    out, carry, asked_to_continue = [], False, False
    partial = None
    for m in messages:
        joined = None
        truncated = None
        if m["role"] == "user":
            asked_to_continue = m["content"].strip().lower().startswith("continua")
        else:
            carried = carry and asked_to_continue
            # Ricostruzione per la sola vista. Nessuna riscrittura dello storico.
            if carried and partial and out[-1]["role"] == "user" and out[-1]['content'].strip() == 'Continua da dove ti sei interrotto, senza ripetere ciò che hai già scritto.':
                piece = m['content']
                first = artifacts.FENCE.search(piece)
                if first and (first.group(2) or first.group(3)):
                    carried = False  # il modello ha ricominciato da un blocco nuovo
                elif len(partial.encode()) + len(piece.encode()) <= artifacts.MAX_CODE:
                    joined = partial + piece
            partial = None
            truncated = truncation_reason(m["content"], m.get("finish"), carried)
            carry = fences_open(m["content"], carried)
            if carry:
                text = (joined or m['content']).replace('\r\n','\n').replace('\r','\n')
                last = None
                for segment in artifacts.segments(text):
                    last = segment
                if last and not last[5]:
                    partial = text[last[1]:]
        out.append({**m, "attachments": [{k: v for k, v in d.items() if k not in ("text","image_data")}
                                         for d in m.get("attachments") or []],
                    "truncated": truncated})
        if joined:
            out[-1]['joined_code'] = joined
        if m.get('web'):
            out[-1]['web']={**m['web'],'sources':[{k:v for k,v in source.items() if k!='excerpt'} for source in m['web']['sources']]}
    return out


def reply_stats(model, stats, stopped, failed, elapsed_ms):
    """I dati da salvare insieme a una risposta: modello, token, durate e come è finita.

    `stats` arriva dall'ultimo pezzo di Ollama (assente se la risposta è stata interrotta prima).
    Se manca la durata, si usa quella misurata dal programma."""
    out = {"model": model}
    for key in ("prompt_tokens", "eval_tokens", "tok_s", "total_ms", "load_ms"):
        out[key] = (stats or {}).get(key)
    if out["total_ms"] is None:
        out["total_ms"] = elapsed_ms
    if stopped:
        out["finish"] = "stopped"
    elif failed:
        out["finish"] = "error"
    else:
        out["finish"] = (stats or {}).get("finish") or ("stop" if stats and not model.startswith("!") else None)
    return out


class ApiError(Exception):
    def __init__(self, status, message, kind="other"):
        super().__init__(message)
        self.status, self.message, self.kind = status, message, kind


def _input_int(value):
    try:
        return int(value)
    except (ValueError,TypeError,OverflowError):
        raise ApiError(400,'Valore numerico non valido.') from None


# Le richieste JSON sono comunque limitate a MAX_BODY: questi limiti restano sotto, con margine
MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_ZIP_BYTES = 4 * 1024 * 1024
MAX_ZIP_FILES = files.MAX_ZIP_FILES

MODEL_NAME = re.compile(r"[A-Za-z0-9][\w.\-:/@]{0,199}")


def clean_model_name(raw):
    """Accetta anche il comando incollato per intero («ollama pull qwen3:4b»)."""
    name = re.sub(r"^ollama\s+(pull|run)\s+", "", str(raw or "").strip(), flags=re.IGNORECASE).strip()
    if not MODEL_NAME.fullmatch(name):
        raise ApiError(400, "Scrivi il nome del modello, per esempio qwen3:4b "
                            "(lettere, numeri e i simboli . - _ : /).")
    return name


def _api_error(exc):
    status = {"connection": 503, "model_missing": 404}.get(exc.kind, 400)
    return ApiError(status, exc.message, exc.kind)


def _pull_label(chunk):
    status = (chunk.get("status") or "").lower()
    if status.startswith("pulling manifest"):
        return "Controllo il modello…"
    if chunk.get("total"):
        return "Scaricamento…"
    if status.startswith("verifying"):
        return "Verifica dei file…"
    if status.startswith("writing"):
        return "Salvataggio…"
    if status.startswith("removing"):
        return "Pulizia…"
    if status == "success":
        return "Fatto"
    return "Preparazione…"


def _make_handler(app):
    storage, config = app.storage, app.config

    class Handler(BaseHTTPRequestHandler):
        server_version = "IALocale"

        def log_message(self, *args):
            pass

        # ---- risposte --------------------------------------------------------
        def _headers(self, status, content_type, length=None, extra=()):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            if length is not None:
                self.send_header("Content-Length", str(length))
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store")
            for key, value in extra:
                self.send_header(key, value)
            self.end_headers()

        def _json(self, obj, status=200):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self._headers(status, "application/json; charset=utf-8", len(data))
            self.wfile.write(data)

        def _body(self):
            length = _input_int(self.headers.get("Content-Length") or 0)
            if length < 0: raise ApiError(400,"Dimensione richiesta non valida.")
            if length > MAX_BODY:
                raise ApiError(413, "Richiesta troppo grande.")
            if not length:
                return {}
            try:
                data = json.loads(self.rfile.read(length))
            except ValueError:
                raise ApiError(400, "Richiesta non valida.") from None
            if not isinstance(data, dict):
                raise ApiError(400, "Richiesta non valida.")
            return data

        # ---- sicurezza -------------------------------------------------------
        def _check_origin(self):
            hosts = {f"127.0.0.1:{app.port}", f"localhost:{app.port}"}
            if self.headers.get("Host") not in hosts:
                raise ApiError(403, "Host non consentito.")
            origin = self.headers.get("Origin")
            if origin and origin not in {f"http://{h}" for h in hosts}:
                raise ApiError(403, "Origine non consentita.")

        def _check_token(self):
            sent = self.headers.get("X-IA-Token") or ""
            if not secrets.compare_digest(sent, app.token):
                raise ApiError(403, "Accesso negato.")

        # ---- smistamento -----------------------------------------------------
        def _dispatch(self, method):
            try:
                self._check_origin()
                app.touch()
                path = urlparse(self.path).path
                if method == "GET" and not path.startswith("/api/"):
                    return self._static(path)
                if not path.startswith("/api/"):
                    raise ApiError(404, "Non trovato.")
                self._check_token()
                if path not in ("/api/session/leave", "/api/session/quit"):
                    app.session.visit(self.tab_id())
                for route_method, pattern, handler in ROUTES:
                    match = re.fullmatch(pattern, path)
                    if route_method == method and match:
                        return getattr(self, handler)(*[int(g) if g.isdigit() else g for g in match.groups()])
                raise ApiError(404, "Percorso sconosciuto.")
            except ValidationError as exc:
                self._json({"message":str(exc),"kind":"other"},400)
            except ApiError as exc:
                self._json({"message": exc.message, "kind": exc.kind}, exc.status)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as exc:                          # noqa: BLE001
                self._json({"message": internal_error("api", exc), "kind": "other"}, 500)

        def do_GET(self):
            self._dispatch("GET")

        def do_POST(self):
            self._dispatch("POST")

        def do_PUT(self):
            self._dispatch("PUT")

        def do_PATCH(self):
            self._dispatch("PATCH")

        def do_DELETE(self):
            self._dispatch("DELETE")

        def _emitter(self, stream):
            """Scrive una riga JSON per evento. Se la finestra si chiude ferma l'operazione."""
            alive = [True]

            def emit(obj):
                if not alive[0]:
                    return
                try:
                    self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
                    self.wfile.flush()
                except OSError:                      # finestra chiusa: smetto di calcolare
                    alive[0] = False
                    stream.stop()
            return emit, alive

        # ---- file della pagina -----------------------------------------------
        def _static(self, path):
            if path in ("/", "/index.html"):
                html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
                data = html.replace("__TOKEN__", app.token).encode("utf-8")
                self._headers(200, "text/html; charset=utf-8", len(data))
                self.wfile.write(data)
                return
            match = re.fullmatch(r"/static/([\w.-]+)", path)
            file = WEB_DIR / "static" / match.group(1) if match else None
            if not file or not file.is_file() or file.suffix not in CONTENT_TYPES:
                raise ApiError(404, "Non trovato.")
            data = file.read_bytes()
            self._headers(200, CONTENT_TYPES[file.suffix], len(data))
            self.wfile.write(data)

        # ---- avvio, modelli, impostazioni ------------------------------------
        def bootstrap(self):
            models, error = app.models()
            with storage.lock:
                payload = {
                    "config": dict(config.values), "models": models, "models_error": error,
                    "personas": storage.list_personas(),
                    "memory": app.memory_state(),
                    "downloads": files.display_path(files.downloads_dir()),
                    "conversations": storage.list_conversations(), "projects": storage.list_projects(),
                    "archived_count": storage.archived_count(),
                    "prompts": app.prompt_state(),
                    "browsers": browsers.available(),
                    "data_path": str(storage.path), "version": __version__,
                }
            self._json(payload)

        def models(self):
            models, error = app.models()
            self._json({"models": models, "models_error": error})

        def put_config(self):
            values = self._body()
            with app.config_write_lock:
                self._put_config(values)
                result = {"config": dict(config.values)}
            if not set(values) <= {'web_warning','web_search','think'}:
                result["models"], result["models_error"] = app.models()
            self._json(result)

        def _put_config(self, values):
            acquired=False
            if "provider_profiles" in values or "web_search" in values:
                acquired=app.generation_lock.acquire(blocking=False)
                if not acquired: raise ApiError(409,"Attendi la fine della generazione prima di cambiare collegamenti.")
            before=dict(config.values)
            try:
                config.update(values)
                config.save()
                if "web_search" in values: app.web_cache.clear()
                if "provider_profiles" in values:
                    keep={secret_name(p) for p in config["provider_profiles"] if p["auth"]}
                    app.provider_keys={k:v for k,v in app.provider_keys.items() if k in keep}
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            except OSError as exc:
                config.values=before
                raise ApiError(500, "Salvataggio non riuscito. " + internal_error("save", exc)) from None
            finally:
                if acquired: app.generation_lock.release()

        # ---- personas ----------------------------------------------------------
        def personas_list(self):
            with storage.lock:
                self._json({"personas": storage.list_personas()})

        def persona_save(self, persona_id=None):
            body = self._body()
            try:
                with storage.lock:
                    saved = storage.save_persona(body.get("name"), str(body.get("prompt") or ""),
                                                 persona_id, config_values=config.values)
                    personas = storage.list_personas()
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            self._json({"id": saved, "personas": personas})

        def persona_delete(self, persona_id):
            with storage.lock:
                storage.delete_persona(persona_id)
                personas = storage.list_personas()
            self._json({"personas": personas})

        # ---- file scaricabili ----------------------------------------------------
        def file_name(self):
            """Il nome proposto per salvare un blocco di codice."""
            body = self._body()
            info, title, before = body.get("info", ""), body.get("title", ""), body.get("before", "")
            index, total = body.get("index", 1), body.get("total", 1)
            if not all(isinstance(t, str) for t in (info, title, before)):
                raise ApiError(400, "Richiesta non valida.")
            if not all(isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= 1000 for n in (index, total)):
                raise ApiError(400, "Richiesta non valida.")
            self._json({"filename": files.suggest_filename(info, title, index, total, before)})

        def _save_folder(self):
            folder = config.save_folder()
            if folder is None:
                raise ApiError(409, "Hai scelto di decidere ogni volta dove salvare: si usa «Salva con nome».")
            return folder

        def file_save(self):
            """Scrive un file nella cartella scelta nelle impostazioni (mai sovrascrivendo)."""
            body = self._body()
            name, content = body.get("name"), body.get("content")
            if not isinstance(name, str) or not isinstance(content, str):
                raise ApiError(400, "Richiesta non valida.")
            data = (content if content.endswith("\n") else content + "\n").encode("utf-8")
            if len(data) > MAX_FILE_BYTES:
                raise ApiError(400, "Il file è troppo grande (massimo 4 MB).")
            folder = self._save_folder()
            try:
                path = files.write_unique(folder, files.safe_filename(name), data)
            except OSError as exc:
                raise ApiError(500, "Non riesco a salvare nella cartella scelta. " + internal_error("file_save", exc)) from None
            self._json({"name": path.name, "path": files.display_path(path),
                        "folder": files.display_path(folder)})

        def file_zip(self):
            """Mette in un .zip i blocchi di codice di un messaggio. Con save=true lo scrive nella
            cartella scelta; altrimenti lo restituisce (base64) alla pagina per «Salva con nome»."""
            body = self._body()
            blocks, title, save = body.get("blocks"), body.get("title", ""), body.get("save") is True
            if not isinstance(title, str) or not isinstance(blocks, list) or not 1 <= len(blocks) <= MAX_ZIP_FILES:
                raise ApiError(400, "Richiesta non valida.")
            total = 0
            for block in blocks:
                if not isinstance(block, dict) or not all(isinstance(block.get(k, ""), str)
                                                          for k in ("info", "before", "code")):
                    raise ApiError(400, "Richiesta non valida.")
                total += len(block.get("code", ""))
            if total > MAX_ZIP_BYTES:
                raise ApiError(400, "I file sono troppo grandi per un archivio (massimo 4 MB in tutto).")
            planned = files.plan_zip(blocks, title, include_all=body.get("include_all") is True)
            if body.get("names_only") is True:
                self._json({"names": [item["name"] for item in planned]})
                return
            if not planned:
                raise ApiError(400, "Non ci sono file da salvare.")
            root = files.zip_name(title)
            data = files.build_zip(planned, root)
            result = {"count": len(planned), "names": [f["name"] for f in planned][:12]}
            if save:
                folder = self._save_folder()
                try:
                    path = files.write_unique(folder, root + ".zip", data)
                except OSError as exc:
                    raise ApiError(500, "Non riesco a salvare nella cartella scelta. " + internal_error("file_save", exc)) from None
                result.update(name=path.name, path=files.display_path(path),
                              folder=files.display_path(folder))
            else:
                result.update(filename=root + ".zip", data=files.to_base64(data))
            self._json(result)

        # ---- progetti ---------------------------------------------------------
        def project_list(self):
            with storage.lock: self._json({'projects':storage.list_projects()})

        def project_get(self, pid):
            with storage.lock:
                storage.require_project(pid)
                self._json({'project':storage.get_project(pid), **storage.project_counts(pid)})

        def _project_mutation(self, action):
            if not app.generation_lock.acquire(blocking=False): raise ApiError(409,'Attendi la fine della generazione.')
            try:
                with storage.lock: return action()
            finally: app.generation_lock.release()

        def project_save(self, pid=None):
            body=self._body(); apply_model=body.pop('apply_model',False)
            if type(apply_model) is not bool or (apply_model and pid is None): raise ApiError(400,'Opzione applicazione modello non valida.')
            def apply():
                effective=None
                if apply_model:
                    old=storage.get_project(storage.require_project(pid))
                    chosen=body.get('model',old['model'])
                    if not isinstance(chosen,str): raise ValidationError('Modello non valido.')
                    effective=chosen.strip() or config['default_model']
                    if not effective: raise ValidationError('Scegli un modello predefinito prima di applicarlo alle chat.')
                saved=storage.save_project(body,pid,apply_model=effective)
                return {'project':storage.get_project(saved),'projects':storage.list_projects(),'applied_model':effective}
            self._json(self._project_mutation(apply))

        def project_delete(self,pid):
            body=self._body()
            if type(body.get('delete_chats')) is not bool: raise ApiError(400,'Scegli cosa fare delle conversazioni.')
            def apply():
                storage.require_project(pid)
                if body['delete_chats'] and body.get('confirmation')!=storage.get_project(pid)['name']:
                    raise ApiError(400,'Conferma il nome del progetto.')
                storage.delete_project(pid,body['delete_chats'])
                return {'projects':storage.list_projects()}
            self._json(self._project_mutation(apply))

        # Biblioteca: tutte le operazioni verificano il progetto proprietario.
        def rag_list(self,pid):
            with storage.lock:
                storage.require_project(pid)
                rows=rag.listing(storage.db,pid)
                self._json({'documents':rows,'total_bytes':sum(r['size'] for r in rows),'max_bytes':rag.MAX_TOTAL,'max_docs':rag.MAX_DOCS})

        def rag_upload(self,pid,did=None):
            if not app.rag_lock.acquire(blocking=False): raise ApiError(409,'Un altro documento è in elaborazione.')
            try: self._rag_upload(pid,did)
            finally: app.rag_lock.release()

        def _rag_upload(self,pid,did=None):
            length=_input_int(self.headers.get('Content-Length') or 0)
            if length<=0 or length>documents.MAX_FILE_BYTES: raise ApiError(413,'Dimensione file non valida (massimo 25 MiB).')
            with storage.lock:
                storage.require_project(pid)
                if did is not None: rag.row(storage.db,pid,did)
            data=self.rfile.read(length)
            if len(data)!=length: raise ApiError(400,'Caricamento incompleto.')
            name=unquote(self.headers.get('X-File-Name') or '')
            try: prepared=rag.prepare(name,data)
            except DocumentError as exc: raise ApiError(400,str(exc),'document') from None
            args=parse_qs(urlparse(self.path).query)
            revision=_input_int(args.get('revision',['0'])[0]) if did is not None else None
            def apply():
                storage.require_project(pid)
                saved=rag.store(storage.db,pid,data,prepared,did,revision,args.get('same_name',['0'])[0]=='1')
                return {'document':next(d for d in rag.listing(storage.db,pid) if d['id']==saved)}
            self._json(self._project_mutation(apply))

        def rag_preview(self,pid,did):
            with storage.lock:
                r=rag.row(storage.db,pid,did)
                self._json({'name':r['name'],'text':r['text']})

        def rag_download(self,pid,did):
            with storage.lock:
                r=rag.row(storage.db,pid,did); data=r['original']; name=r['name']
            self._headers(200,'application/octet-stream',len(data),extra=(('Content-Disposition',"attachment; filename*=UTF-8''"+quote(name,safe='')),))
            self.wfile.write(data)

        def rag_delete(self,pid,did):
            def apply():
                rag.row(storage.db,pid,did)
                with storage.db: storage.db.execute('DELETE FROM project_documents WHERE project_id=? AND id=?',(pid,did))
                return {'ok':True}
            self._json(self._project_mutation(apply))

        def rag_reindex(self,pid,did):
            if not app.rag_lock.acquire(blocking=False): raise ApiError(409,'Un altro documento è in elaborazione.')
            try: self._rag_reindex(pid,did)
            finally: app.rag_lock.release()

        def _rag_reindex(self,pid,did):
            with storage.lock:
                r=rag.row(storage.db,pid,did); data=r['original']; name=r['name']; revision=r['revision']
            try: prepared=rag.prepare(name,data)
            except DocumentError as exc: raise ApiError(400,str(exc),'document') from None
            def apply():
                rag.store(storage.db,pid,data,prepared,did,revision)
                return {'ok':True}
            self._json(self._project_mutation(apply))

        def rag_source(self,cid,mid,num):
            token=parse_qs(urlparse(self.path).query).get('token',[''])[0]
            with storage.lock: self._json(rag.source(storage.db,cid,mid,num,token))

        def backup_full(self):
            # SQLite snapshot, not an unbounded JSON/base64 export. Temporary chats excluded.
            with tempfile.TemporaryDirectory() as tmp:
                path=Path(tmp)/'ia_locale.db'; archive=Path(tmp)/'local-ai-backup.zip'
                with app.config_write_lock, storage.lock:
                    with closing(sqlite3.connect(path)) as target:
                        storage.db.backup(target)
                        target.execute('PRAGMA foreign_keys=ON'); target.execute('PRAGMA secure_delete=ON')
                        with target:
                            target.execute('DELETE FROM conversations WHERE temporary=1')
                            storage.permanent.rebuild_indexes(target)
                        target.execute('VACUUM')
                    settings=json.dumps(dict(config.values),ensure_ascii=False,indent=2)
                with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
                    z.write(path,'ia_locale.db'); z.writestr('config.json',settings)
                self._headers(200,'application/zip',archive.stat().st_size,extra=(('Content-Disposition','attachment; filename="local-ai-backup.zip"'),))
                with archive.open('rb') as f: shutil.copyfileobj(f,self.wfile)

        def project_move(self):
            body=self._body(); ids=body.get('ids'); pid=body.get('project_id')
            if 'project_id' not in body or not isinstance(ids,list) or not 1<=len(ids)<=500 or any(type(i) is not int or i<=0 for i in ids):
                raise ApiError(400,'Selezione non valida.')
            self._json(self._project_mutation(lambda:{'count':storage.move_conversations(ids,pid)}))

        def _memory_scope(self):
            raw=parse_qs(urlparse(self.path).query).get('project_id',[''])[0]
            pid=_input_int(raw) if raw else None
            return storage.require_project(pid)

        # ---- memoria personale ---------------------------------------------------
        def memory_list(self):
            self._json(app.memory_state(self._memory_scope()))

        def memory_add(self):
            try:
                with storage.lock:
                    body = self._body()
                    priority = body.get("priority", False)
                    if type(priority) is not bool: raise ValidationError("Priorità non valida.")
                    new_id = storage.add_memory(body.get("text"), body.get("category", "Generale"), priority, self._memory_scope())
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            self._json({"id": new_id, **app.memory_state(self._memory_scope())})

        def memory_update(self, note_id):
            body = self._body()
            text = body.get("text") if "text" in body else None
            enabled = body.get("enabled") if "enabled" in body else None
            if enabled is not None and not isinstance(enabled, bool):
                raise ApiError(400, "«enabled» deve essere vero o falso.")
            if text is not None and not isinstance(text, str):
                raise ApiError(400, "La nota non può essere vuota.")
            try:
                with storage.lock:
                    priority = body.get("priority")
                    if priority is not None and type(priority) is not bool: raise ValidationError("Priorità non valida.")
                    found = storage.update_memory(note_id, text, enabled, body.get("category"), priority, self._memory_scope())
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            if not found:
                raise ApiError(404, "Nota non trovata.")
            self._json(app.memory_state(self._memory_scope()))

        def proposal_resolve(self, proposal_id):
            body=self._body()
            if type(body.get('accept')) is not bool: raise ApiError(400,'Scelta non valida.')
            with storage.lock:
                if not config['memory_enabled'] or not config['memory_suggestions']:
                    raise ApiError(409,'Proposte di memoria disattivate.')
                try:
                    if not storage.resolve_proposal(proposal_id,body['accept'],body.get('text'),self._memory_scope()):
                        raise ApiError(404,'Proposta non trovata.')
                except ValidationError as exc: raise ApiError(400,str(exc)) from None
            self._json(app.memory_state(self._memory_scope()))

        def message_important(self,message_id):
            value=self._body().get('important')
            if type(value) is not bool: raise ApiError(400,'Priorità non valida.')
            with storage.lock:
                if not storage.set_important(message_id,value): raise ApiError(404,'Messaggio non trovato.')
            self._json({'important':value})

        def summary_get(self,conv_id):
            with storage.lock:
                self._conversation(conv_id)
                summary=storage.summary(conv_id)
            self._json({'summary':summary})

        def summary_delete(self,conv_id):
            with storage.lock:
                self._conversation(conv_id)
                storage.clear_summary(conv_id)
            self._json({'summary':None})

        def summary_generate(self,conv_id):
            if not app.generation_lock.acquire(blocking=False): raise ApiError(409,'Attendi la fine della generazione.')
            try:
                with storage.lock:
                    conv=self._conversation(conv_id)
                    if conv['temporary']: raise ApiError(400,'I riassunti persistenti non sono disponibili nelle chat temporanee.')
                    if not config['smart_context']: raise ApiError(400,'Attiva la gestione intelligente del contesto.')
                    messages=storage.get_messages(conv_id)
                    previous=storage.summary(conv_id)
                    summary_body=self._body() if _input_int(self.headers.get('Content-Length') or 0) else {}
                    model_override = str(summary_body.get('model') or '').strip() or None
                    resolved=app.resolve_context(conv,model=model_override)
                    _, cfg, _, _, info=resolved
                    limit=cfg['num_ctx']; model=info['model']
                    if not model: raise ApiError(400,'Seleziona un modello.')
                    if limit<512: raise ApiError(400,'Il limite dichiarato dal modello è inferiore al minimo di 512 token.')
                    try: payload, meta, reserve=summaries.request(messages,previous,limit,info.get("output_limit"))
                    except ValidationError as exc: raise ApiError(400,str(exc)) from None
                    original=summaries.fingerprint(messages)
                try:
                    client, raw=app.model_client(model)
                    if isinstance(client,OllamaClient) and client.remote and summary_body.get("provider_confirm")!=client.base_url:
                        raise ApiError(400,"Conferma il destinatario Ollama del riassunto.")
                    if isinstance(client,CompatibleClient) and summary_body.get("provider_confirm")!=client.profile["url"]:
                        raise ApiError(400,"Conferma il destinatario del riassunto.")
                    if info.get('output_limit') and reserve>info['output_limit']: raise BackendError('Il limite output dichiarato non basta per il riassunto.')
                    summary_options={'num_ctx':limit,'num_predict':reserve,'temperature':0.1}
                    if isinstance(client,OllamaClient):
                        text=client.summarize(raw,payload,summary_options,keep_alive=config.keep_alive())
                    else:
                        text=client.summarize(raw,payload,summary_options)
                except BackendError as exc: raise ApiError(502,exc.message,exc.kind) from None
                if not isinstance(text,str) or not text.strip() or estimate_tokens(text)>reserve*2:
                    raise ApiError(502,'Il modello non ha restituito un riassunto valido.')
                with storage.lock:
                    if not storage.get_conversation(conv_id) or summaries.fingerprint(storage.get_messages(conv_id))!=original or storage.summary(conv_id)!=previous:
                        raise ApiError(409,'La conversazione è cambiata durante il riassunto. Riprova.')
                    meta['text']=text.strip()
                    storage.save_summary(conv_id,meta)
                    context=app.context_for(conv,storage.get_messages(conv_id,include_text=True,context_only=True),resolved=resolved)
                self._json({'summary':meta,'context':context})
            finally: app.generation_lock.release()

        def memory_delete(self, note_id):
            with storage.lock:
                storage.delete_memory(note_id,self._memory_scope())
            self._json(app.memory_state(self._memory_scope()))

        # ---- conversazioni ---------------------------------------------------
        def _conversation(self, conv_id):
            conv = storage.get_conversation(conv_id)
            if conv is None:
                raise ApiError(404, "Conversazione non trovata.")
            return conv

        def conversations_list(self):
            args = parse_qs(urlparse(self.path).query)
            query, archived = args.get("q", [""])[0], args.get("archived", ["0"])[0] == "1"
            pid=args.get("project_id",[None])[0]
            with storage.lock:
                if pid is not None: pid=storage.require_project(_input_int(pid))
                items=storage.list_conversations(query, archived, pid)
                self._json({"conversations": items,
                            "archived_count": storage.archived_count(), "projects":storage.list_projects()})

        def conversation_get(self, conv_id):
            with storage.lock:
                conv = self._conversation(conv_id)
                if conv["temporary"]: storage.last_seen[conv_id]=time.monotonic()
                messages = storage.get_messages(conv_id, include_text=True, context_only=True)
                public = _public_messages(messages)
                by_id = {m['id']: m for m in public}
                db = storage._store('conversations', conv_id).db
                for mid, block, rev in db.execute(
                        "SELECT a.message_id,a.block,MAX(a.revision) FROM artifact_revisions a "
                        "JOIN messages m ON m.id=a.message_id WHERE m.conversation_id=? "
                        "AND a.revision>0 GROUP BY a.message_id,a.block", (conv_id,)):
                    if mid in by_id:
                        by_id[mid].setdefault('revisions', {})[block] = rev
                self._json({"conversation": conv, "messages": public,
                            "context": app.context_for(conv, messages, model=parse_qs(urlparse(self.path).query).get("model", [None])[0])})

        def conversation_patch(self, conv_id):
            body = self._body()
            with storage.lock:
                self._conversation(conv_id)
                if app.generation_lock.locked(): raise ApiError(409,"Attendi la fine della risposta.")
                fields = {}
                if "title" in body:
                    title = make_title(str(body["title"]), 80)
                    if not title:
                        raise ApiError(400, "Il titolo non può essere vuoto.")
                    fields["title"] = title
                if "model" in body:
                    fields["model"] = str(body["model"]).strip()
                if "persona_id" in body:
                    fields["persona_id"], fields["system_prompt"] = app.persona_prompt(body["persona_id"])
                for flag in ("pinned", "archived", "temporary"):
                    if flag in body:
                        if not isinstance(body[flag], bool):
                            raise ApiError(400, f"«{flag}» deve essere vero o falso.")
                        fields[flag] = body[flag]
                web_prefs=web_search.preferences(body["web"]) if "web" in body else None
                if web_prefs is not None and not fields:
                    storage.save_web_preferences(conv_id, web_prefs)
                    self._json({"conversation": storage.get_conversation(conv_id), "context": None})
                    return
                storage.update_conversation(conv_id, **fields)
                if web_prefs is not None: storage.save_web_preferences(conv_id,web_prefs)
                conv = storage.get_conversation(conv_id)
                self._json({"conversation": conv,
                            "context": app.context_for(conv, storage.get_messages(conv_id, include_text=True, context_only=True))})

        def conversation_delete(self, conv_id):
            with storage.lock:
                if app.generation_lock.locked(): raise ApiError(409,"Attendi la fine della risposta.")
                storage.delete_conversation(conv_id)
            self._json({"ok": True})

        def conversations_bulk(self):
            """Elimina, archivia o fissa più chat in una volta (selezione multipla)."""
            body = self._body()
            ids, action = body.get("ids"), body.get("action")
            if action not in BULK_ACTIONS:
                raise ApiError(400, "Azione sconosciuta.")
            if not isinstance(ids, list) or not 1 <= len(ids) <= 500 or not all(
                    isinstance(i, int) and not isinstance(i, bool) for i in ids):
                raise ApiError(400, "Scegli da 1 a 500 chat.")
            with storage.lock:
                if app.generation_lock.locked(): raise ApiError(409,"Attendi la fine della risposta.")
                count = storage.bulk_conversations(ids, action)
                self._json({"count": count, "archived_count": storage.archived_count()})

        def conversation_duplicate(self, conv_id):
            with storage.lock:
                new_id = storage.duplicate_conversation(conv_id)
            if new_id is None:
                raise ApiError(404, "Conversazione non trovata.")
            self._json({"id": new_id})

        def conversation_truncate(self, conv_id):
            """Elimina un messaggio e tutti i successivi (per «Modifica» e «Svuota»)."""
            body = self._body()
            with storage.lock:
                conv = self._conversation(conv_id)
                storage.delete_messages_from(conv_id, _input_int(body.get("from_message_id") or 0))
                messages = storage.get_messages(conv_id, include_text=True, context_only=True)
                self._json({"context": app.context_for(conv, messages)})

        def artifact_get(self, mid, block):
            with storage.lock:
                query=parse_qs(urlparse(self.path).query)
                revision=_input_int(query['revision'][0]) if 'revision' in query else None
                self._json(artifacts.get(storage._store('messages',mid).db,mid,block,metadata='metadata' in query,revision=revision))

        def artifact_convert(self,mid,block):
            with storage.lock:
                if app.generation_lock.locked(): raise ApiError(409,'Attendi la fine della risposta.')
                target=storage._store('messages',mid)
                if target is storage.ram and config['temporary_ram_mib']:
                    data=artifacts.get(target.db,mid,block,revision=0)
                    if storage.bytes_used()+2*len(data['code'].encode('utf-8'))>config['temporary_ram_mib']*1024*1024: raise ApiError(413,'Limite RAM temporanea raggiunto.')
                self._json(artifacts.convert(target.db,mid,block))

        def message_source(self,mid):
            with storage.lock:
                db=storage._store('messages',mid).db
                row=db.execute('SELECT content FROM messages WHERE id=?',(mid,)).fetchone()
                if row is None: raise ApiError(404,'Messaggio non trovato.')
                self._json({'content':artifacts.source_text(db,mid,row['content'])})

        def artifact_save(self, mid, block):
            body=self._body(); code=body.get('code')
            with storage.lock:
                if app.generation_lock.locked(): raise ApiError(409,'Attendi la fine della risposta.')
                target=storage._store('messages',mid)
                if target is storage.ram and config['temporary_ram_mib'] and isinstance(code,str) and storage.bytes_used()+2*len(code.encode('utf-8')) > config['temporary_ram_mib']*1024*1024:
                    raise ApiError(413,'Limite RAM temporanea raggiunto.')
                data=artifacts.save(target.db,mid,block,code)
                if body.get('metadata'): data={**data,'versions':[{k:v for k,v in x.items() if k!='code'} for x in data['versions']]}
                self._json(data)

        def conversation_export(self, conv_id):
            fmt = parse_qs(urlparse(self.path).query).get("format", ["md"])[0]
            with storage.lock:
                conv = self._conversation(conv_id)
                messages = storage.get_messages(conv_id)
                persona = next((p["name"] for p in storage.list_personas()
                                if p["id"] == conv["persona_id"]), None)
            if fmt == "json":
                with storage.lock:
                    target=storage._store("conversations",conv_id)
                    revisions=[dict(r) for r in target.db.execute("SELECT a.* FROM artifact_revisions a JOIN messages m ON m.id=a.message_id WHERE m.conversation_id=?",(conv_id,))]
                content = json.dumps({"conversation": conv, "messages": messages,"artifact_revisions":revisions},
                                     ensure_ascii=False, indent=2)
                name, mime = suggested_filename(conv["title"])[:-3] + ".json", "application/json"
            else:
                with storage.lock:
                    target=storage._store('conversations',conv_id)
                    messages=[{**m,'content':artifacts.source_text(target.db,m['id'],m['content'])} if m['role']=='assistant' else m for m in messages]
                content = export_markdown(conv, messages, persona, web_search.validate_settings(config["web_search"])["export_extracts"])
                name, mime = suggested_filename(conv["title"]), "text/markdown"
            self._json({"filename": name, "content": content, "mime": mime})

        def compact_index(self):
            if self._body().get("confirm") is not True: raise ApiError(400,"Conferma la pulizia.")
            if not app.generation_lock.acquire(False): raise ApiError(409,"Attendi la fine della risposta.")
            try:
                with storage.lock:
                    storage.permanent.clean_index()
            finally:
                app.generation_lock.release()
            self._json({"ok":True})

        def export_file(self):
            self.export_all(raw=True)

        def export_all(self,raw=False):
            # Keep the original API envelope for existing clients.
            with tempfile.TemporaryFile() as output:
                def write(text):
                    if not raw: text=json.dumps(text,ensure_ascii=False)[1:-1]
                    output.write(text.encode("utf-8"))
                def dump(data):
                    write(json.dumps(data,ensure_ascii=False))
                if not raw:
                    output.write(b'{"filename":"ia-locale-backup.json","mime":"application/json","content":"')
                with storage.lock:
                    projects=storage.list_projects()
                    ids=[None]+[p["id"] for p in projects]
                    data={"version":__version__,"personas":storage.list_personas(),"projects":projects,
                          "memory":[n for pid in ids for n in storage.list_memories(pid)],
                          "memory_proposals":[{**n,"project_id":pid} for pid in ids for n in storage.proposals(pid)],
                          "prompts":storage.list_prompts()}
                    write(json.dumps(data,ensure_ascii=False)[:-1]+',"chats":[')
                    first=True
                    for item in storage.list_conversations()+storage.list_conversations(archived=True):
                        if item["temporary"]: continue
                        cid=item["id"]
                        if not first: write(',')
                        first=False
                        write('{"conversation":')
                        dump(storage.get_conversation(cid))
                        write(',"summary":')
                        dump(storage.summary(cid))
                        write(',"artifact_revisions":[')
                        for i,row in enumerate(storage.db.execute("SELECT a.* FROM artifact_revisions a JOIN messages m ON m.id=a.message_id WHERE m.conversation_id=? ORDER BY a.message_id,a.block,a.revision",(cid,))):
                            if i: write(',')
                            dump(dict(row))
                        write('],"messages":[')
                        for i,m in enumerate(storage.get_messages(cid)):
                            if i: write(',')
                            attachments=m.pop("attachments")
                            write(json.dumps(m,ensure_ascii=False)[:-1]+',"attachments":[')
                            for j,doc in enumerate(attachments):
                                if j: write(',')
                                row=storage.db.execute("SELECT text,image_data FROM attachments WHERE id=?",(doc["id"],)).fetchone()
                                doc["text"]=row[0]
                                if doc.get("image_mime"): doc["image_data"]=row[1]
                                dump(doc)
                                doc.clear()
                            write(']}')
                        write(']}')
                    write(']}')
                if not raw: output.write(b'"}')
                extra=(("Content-Disposition","attachment; filename=ia-locale-backup.json"),) if raw else ()
                self._headers(200,"application/json",output.tell(),extra=extra)
                output.seek(0)
                shutil.copyfileobj(output,self.wfile)

        # ---- battito della pagina ----------------------------------------------------
        def tab_id(self):
            return self.headers.get("X-IA-Tab","")[:64]

        def session_leave(self):
            if not self.tab_id():
                raise ApiError(400, "Scheda mancante.")
            app.session.leave(self.tab_id())
            self._json({"ok": True})

        def session_restore(self):
            app.session.visit(self.tab_id(), restored=True)
            self._json({"ok": True})

        def session_quit(self):
            if self._body().get("confirm") is not True:
                raise ApiError(400, "Conferma richiesta.")
            self._json({"ok": True})
            app.session.quit.set()

        def ping(self):
            """La pagina dice «sono qui» e riceve l'elenco delle chat temporanee che esistono ancora."""
            with storage.lock:
                body=self._body()
                pending=body.get("pending",[])
                if isinstance(pending,list): app.prune_staged(self.tab_id(),pending[:10])
                ids=storage.temporary_ids()
                # Legacy clients without a conversation field keep the old heartbeat behaviour.
                active=ids if "conversation_id" not in body else [body["conversation_id"]]
                retained=body.get("retained_ids",[])
                if isinstance(retained,list): active += [cid for cid in retained[:500] if type(cid) is int]
                for cid in active:
                    if cid in ids: storage.last_seen[cid]=time.monotonic()
                self._json({"ok": True, "temporary": ids, "temporary_bytes": storage.bytes_used()})

        # ---- valutazione delle risposte ------------------------------------------
        def message_rating(self, message_id):
            rating = self._body().get("rating")
            if not isinstance(rating, int) or isinstance(rating, bool) or rating not in (-1, 0, 1):
                raise ApiError(400, "La valutazione deve essere -1, 0 oppure 1.")
            with storage.lock:
                if not storage.set_rating(message_id, rating):
                    raise ApiError(404, "Risposta non trovata.")
            self._json({"rating": rating})

        # ---- libreria dei prompt -------------------------------------------------
        def prompts_list(self):
            self._json(app.prompt_state())

        def prompt_save(self, prompt_id=None):
            body = self._body()
            favorite = body.get("favorite") if "favorite" in body else None
            if favorite is not None and not isinstance(favorite, bool):
                raise ApiError(400, "«favorite» deve essere vero o falso.")
            try:
                with storage.lock:
                    if prompt_id is None:
                        saved = storage.add_prompt(body.get("title"), body.get("text"),
                                                   body.get("category") or "Altro", bool(favorite))
                    else:
                        found = storage.update_prompt(
                            prompt_id, body.get("title") if "title" in body else None,
                            body.get("text") if "text" in body else None,
                            body.get("category") if "category" in body else None, favorite)
                        if not found:
                            raise ApiError(404, "Prompt non trovato.")
                        saved = prompt_id
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            self._json({"id": saved, **app.prompt_state()})

        def prompt_delete(self, prompt_id):
            with storage.lock:
                storage.delete_prompt(prompt_id)
            self._json(app.prompt_state())

        def prompt_use(self, prompt_id):
            with storage.lock:
                if not storage.use_prompt(prompt_id):
                    raise ApiError(404, "Prompt non trovato.")
            self._json(app.prompt_state())

        # ---- esportazione e importazione delle impostazioni ----------------------
        def settings_export(self):
            with storage.lock:
                personas = storage.list_personas()
            self._json({"filename": "ia-locale-impostazioni.json", "mime": "application/json",
                        "content": settings_io.export_text(config.values, personas, __version__)})

        def settings_import(self):
            body = self._body()
            with app.config_write_lock:
                result = self._settings_import(body)
            if "config" in result:
                result["models"], result["models_error"] = app.models()
            self._json(result)

        def _settings_import(self, body):
            """Senza apply=true mostra solo cosa cambierebbe; con apply=true lo applica (tutto o niente)."""
            text, apply = body.get("content"), body.get("apply") is True
            if not isinstance(text, str):
                raise ApiError(400, "Richiesta non valida.")
            try:
                with storage.lock:
                    plan = settings_io.make_plan(config, storage.list_personas(), text)
                    if not apply:
                        return {"plan": plan}
                    settings_io.apply(config, storage, text)
                    personas = storage.list_personas()
            except ValidationError as exc:
                raise ApiError(400, str(exc)) from None
            except OSError as exc:
                raise ApiError(500, "Salvataggio non riuscito. " + internal_error("save", exc)) from None
            return {"plan": plan, "config": dict(config.values), "personas": personas}

        # ---- allegati ----------------------------------------------------------
        def attachment_exclude(self, attachment_id):
            """Toglie o rimette un allegato già inviato dal contesto (resta nella chat)."""
            excluded = self._body().get("excluded")
            if not isinstance(excluded, bool):
                raise ApiError(400, "«excluded» deve essere vero o falso.")
            with storage.lock:
                conv_id = storage.set_attachment_excluded(attachment_id, excluded)
                if conv_id is None:
                    raise ApiError(404, "Allegato non trovato.")
                conv = storage.get_conversation(conv_id)
                self._json({"excluded": excluded, "context": app.context_for(
                    conv, storage.get_messages(conv_id, include_text=True, context_only=True))})

        def attachment_upload(self):
            length = _input_int(self.headers.get("Content-Length") or 0)
            if length < 0: raise ApiError(400,"Dimensione richiesta non valida.")
            if length > documents.MAX_FILE_BYTES + 1024:
                raise ApiError(413, "Il file è troppo grande (massimo 25 MB).")
            data = self.rfile.read(length)
            name = unquote(self.headers.get("X-File-Name") or "documento")
            try:
                doc = vision.extract(name,data) if Path(name).suffix.lower() in vision.EXTENSIONS else documents.extract(name, data)
            except DocumentError as exc:
                raise ApiError(400, str(exc), "document") from None
            self._json({"id": app.stage(doc,self.tab_id()), "name": doc["name"], "kind": doc["kind"],
                        "pages": len(doc["pages"]), "chars": sum(len(p) for p in doc["pages"]),
                        "page_tokens": [vision.estimate(doc)] if doc["kind"]=="image" else documents.page_tokens(doc),
                        **{k:doc[k] for k in ("image_mime","image_width","image_height") if k in doc}})

        def attachment_image(self, attachment_id):
            with storage.lock:
                doc=storage.get_image(attachment_id)
                if not doc: raise ApiError(404,'Immagine non trovata.')
                self._json(doc)

        def attachment_binary(self, attachment_id):
            with storage.lock:
                doc=storage.get_image(attachment_id)
            if not doc or doc["image_mime"] not in ("image/png","image/jpeg","image/webp"): raise ApiError(404,"Immagine non trovata.")
            data=base64.b64decode(doc["image_data"],validate=True)
            self._headers(200,doc["image_mime"],len(data))
            self.wfile.write(data)

        def attachment_delete(self, doc_id):
            app.drop_staged([doc_id],self.tab_id())
            self._json({"ok": True})

        # ---- modelli e memoria -------------------------------------------------
        def model_details(self):
            model = parse_qs(urlparse(self.path).query).get("model", [""])[0]
            if model.startswith("!"):
                self._json(app.model_details(model)); return
            names, error = app.models()
            if error or model not in names:
                self._json({"capabilities": None})
                return
            try:
                result = app.client_factory().model_details(model)
            except (BackendError, AttributeError):
                result = {"capabilities": None}
            self._json(result)

        def provider_key(self):
            body=self._body()
            key=body.get("key")
            if not isinstance(key,str) or not re.fullmatch(r"[!-~]{0,4096}",key):
                raise ApiError(400,"Chiave non valida.")
            with app.config_write_lock:
                p=next((x for x in config["provider_profiles"] if x["id"]==body.get("id")),None)
                if not p or not p["auth"] or p["url"]!=body.get("url") or p["provider"]!=body.get("provider"):
                    raise ApiError(400,"Controlla il collegamento salvato.")
                if key:
                    app.provider_keys[secret_name(p)]=key
                else:
                    app.provider_keys.pop(secret_name(p),None)
            self._json({"session_key":bool(key)})

        def provider_catalog(self):
            pid=self._body().get('id')
            profile=next((p for p in config['provider_profiles'] if p['id']==pid),None)
            if profile is None: raise ApiError(400,'Collegamento non configurato.')
            client=CompatibleClient(profile)
            client.session_key=app.provider_keys.get(secret_name(profile))
            try: names=client.list_models()
            except BackendError as exc: raise _api_error(exc) from None
            self._json({'models':names,'credential_env':secret_name(profile)})

        def provider_info(self):
            self._json({'presets':PRESETS,'connections':[{'id':p['id'],'credential_env':secret_name(p),'session_key':secret_name(p) in app.provider_keys} for p in config['provider_profiles']]})

        def models_manage(self):
            self._json(app.manage_state())

        def models_unload(self):
            """Toglie dalla RAM un modello (o tutti quelli caricati). I file restano sul disco."""
            model = str(self._body().get("model") or "").strip()
            if model.startswith("!"): raise ApiError(400,"Gestione RAM disponibile solo per Ollama.")
            with app.streams_lock:
                busy = any(s.kind == "chat" and (not model or s.model == model)
                           for s in app.streams.values())
            if busy:
                raise ApiError(409, "L'IA sta rispondendo: aspetta la fine della risposta "
                                    "(o premi Stop) prima di liberare la memoria.")
            client = app.client_factory()
            try:
                names = [model] if model else [m["name"] for m in client.running_models()]
                for name in names:
                    client.unload(name)
                # Ollama scarica in modo asincrono: aspetto un attimo che l'elenco si aggiorni
                deadline = time.monotonic() + 3
                while names and time.monotonic() < deadline:
                    if not {m["name"] for m in client.running_models()} & set(names):
                        break
                    time.sleep(0.2)
            except BackendError as exc:
                raise _api_error(exc) from None
            self._json(app.manage_state())

        def models_delete(self):
            name = clean_model_name(self._body().get("model"))
            with app.streams_lock:
                busy = any(s.model == name for s in app.streams.values())
            if busy:
                raise ApiError(409, f"«{name}» è in uso in questo momento: aspetta che finisca.")
            try:
                app.client_factory().delete(name)
            except BackendError as exc:
                raise _api_error(exc) from None
            self._json(app.manage_state())

        def models_pull(self):
            """Scarica un modello da Ollama, con l'avanzamento in diretta (una riga JSON per evento)."""
            name = clean_model_name(self._body().get("model"))
            with app.streams_lock:
                if any(s.kind == "pull" for s in app.streams.values()):
                    raise ApiError(409, "Sto già scaricando un altro modello: aspetta che finisca "
                                        "oppure annullalo.")
                stream = Stream(app.client_factory(), model=name, kind="pull")
                app.streams[stream.id] = stream
            self._headers(200, "application/x-ndjson", extra=(("Connection", "close"),))
            self.close_connection = True
            emit, alive = self._emitter(stream)
            emit({"type": "start", "stream_id": stream.id, "model": name})

            layers, error, complete = {}, None, False      # layers: digest -> [totale, scaricato]
            last_label, last_sent = None, 0.0
            try:
                for chunk in stream.client.pull_stream(name):
                    if chunk.get("digest") and chunk.get("total"):
                        layers[chunk["digest"]] = [int(chunk["total"]), int(chunk.get("completed") or 0)]
                    label = _pull_label(chunk)
                    complete = label == "Fatto"
                    now = time.monotonic()
                    if label != last_label or now - last_sent >= 0.25:
                        emit({"type": "progress", "status": label,
                              "total": sum(v[0] for v in layers.values()),
                              "completed": sum(v[1] for v in layers.values())})
                        last_label, last_sent = label, now
                    if not alive[0]:
                        break
            except BackendError as exc:
                if not stream.stopped.is_set():
                    error = exc
            except Exception as exc:                  # noqa: BLE001
                error = BackendError(internal_error("stream", exc))
            finally:
                with app.streams_lock:
                    app.streams.pop(stream.id, None)

            if error:
                emit({"type": "error", "message": error.message, "kind": error.kind})
            else:
                emit({"type": "done", "model": name, "complete": complete,
                      "stopped": stream.stopped.is_set()})

        # ---- chat in diretta -------------------------------------------------
        def chat_stop(self):
            stream_id = self._body().get("stream_id")
            with app.streams_lock:
                stream = app.streams.get(stream_id)
            if stream:
                stream.stop()
            self._json({"ok": stream is not None})

        def web_excerpt(self,cid,mid,num):
            with storage.lock:
                self._conversation(cid)
                target=storage._store('conversations',cid)
                row=target.db.execute('SELECT w.data FROM web_reports w JOIN messages m ON m.id=w.message_id WHERE w.message_id=? AND m.conversation_id=?',(mid,cid)).fetchone()
                if not row: raise ApiError(404,'Fonte non disponibile.')
                report=json.loads(row[0]); source=next((x for x in report['sources'] if x['id']=='W'+str(num)),None)
                if source is None: raise ApiError(404,'Fonte non disponibile.')
                self._json({'excerpt':source['excerpt']})

        def _web_config(self):
            settings=web_search.validate_settings(config['web_search'])
            for row in settings['connections']:
                row['_key']=app.web_keys.get((row['id'],row['engine']))
            return settings

        def web_settings(self):
            settings=self._web_config()
            for row in settings['connections']:
                row['session_key']=bool(row.pop('_key'))
                row['configured']=row['engine'] in web_search.FREE or row['session_key'] or bool(os.environ.get(web_search.secret_env(row)))
            self._json(settings)

        def web_key(self):
            body=self._body()
            settings=web_search.validate_settings(config['web_search'])
            connection=next((r for r in settings['connections'] if r['id']==body.get('id') and r['engine']==body.get('engine')),None)
            if not connection or connection['engine'] in web_search.FREE:
                raise ApiError(400,'Scegli un motore con chiave API.')
            key=body.get('key')
            if not isinstance(key,str) or not re.fullmatch(r'[!-~]{0,4096}',key):
                raise ApiError(400,'Chiave non valida.')
            ident=(connection['id'],connection['engine'])
            if key:
                app.web_keys[ident]=key
            else:
                app.web_keys.pop(ident,None)
            self.web_settings()

        def web_clear_cache(self):
            if not app.generation_lock.acquire(blocking=False): raise ApiError(409,'Attendi la fine della ricerca.')
            try: app.web_cache.clear(); self._json({'ok':True})
            finally: app.generation_lock.release()

        def web_test(self):
            body=self._body(); settings=self._web_config()
            connection=next((x for x in settings['connections'] if x['id']==body.get('engine')),None)
            if not connection or body.get('confirm') is not True: raise ApiError(400,'Seleziona e conferma il motore da provare.')
            query = body.get('query', 'SQLite documentation')
            if not isinstance(query, str) or not query.strip() or len(query)>32000:
                raise ApiError(400,'Inserisci le parole da cercare (massimo 32.000 caratteri).')
            if not app.generation_lock.acquire(blocking=False): raise ApiError(409,'Attendi la fine della ricerca.')
            try:
                started=time.monotonic()
                prefs=web_search.preferences({'operation':'search','engine':connection['id']})
                report=web_search.acquire(query,prefs,settings,threading.Event(),refresh=True)
                _,stats=context_manager.plan({'system_prompt':''},[{'role':'user','content':query}],
                                             [],dict(config.values),web_report=report)
                sources=stats.get('web_sources',[])
                self._json({'ok':bool(sources),'results':report['found'],'query':report['search_query'],
                            'sources':sources,'reason':'' if sources else web_search.no_sources_reason(report),
                            'elapsed_ms':round((time.monotonic()-started)*1000)})
            except web_search.WebError as exc:
                raise ApiError(400,str(exc),'web') from None
            finally: app.generation_lock.release()

        def chat(self):
            if not app.generation_lock.acquire(blocking=False): raise ApiError(409,"Attendi la fine della generazione.")
            self._web_stream=None; self._web_emit=None; self._web_restore=None; self._web_new=False
            self._chat_emit=None; self._chat_stream=None
            try: self._chat()
            except (ApiError,ValidationError) as exc:
                if self._chat_emit:
                    self._chat_emit({'type':'error','message':str(getattr(exc,'message',exc)), 'kind':getattr(exc,'kind','other'),'restore_text':None,'conversation_deleted':False})
                    return
                if not self._web_emit: raise
                self._web_emit({'type':'error','message':str(getattr(exc,'message',exc)), 'kind':getattr(exc,'kind','web'),'restore_text':self._web_restore,'conversation_deleted':self._web_new})
            except Exception as exc:
                if self._chat_emit:
                    self._chat_emit({'type':'error','message':internal_error('chat_finalize',exc),'kind':'other','restore_text':None,'conversation_deleted':False})
                    return
                if not self._web_emit: raise
                internal_error("web", exc)
                self._web_emit({'type':'error','message':'Errore nella fase web.','kind':'web','restore_text':self._web_restore,'conversation_deleted':self._web_new})
            finally:
                with app.streams_lock:
                    for active_stream in (self._web_stream,self._chat_stream):
                        if active_stream: app.streams.pop(active_stream.id,None)
                with storage.lock:
                    if app.active_chat in storage.last_seen:
                        storage.last_seen[app.active_chat]=time.monotonic()
                    app.active_chat=None
                app.generation_lock.release()

        def _chat(self):
            body = self._body()
            started=time.monotonic()
            keep_alive = config.keep_alive()
            cfg = dict(config.values)
            text = str(body.get("text") or "").strip()
            regenerate = bool(body.get("regenerate"))
            mode=body.get('artifact_mode','legacy')
            if mode=='auto': mode='off'
            if mode not in ('legacy','force','off'): raise ApiError(400,'Modalità artefatti non valida.')
            target_request=body.get('artifact_target')
            target_artifact=None; artifact_task=False; instruction=''; edit_source='' 
            edit_id = body.get("edit_message_id")
            if edit_id is not None:
                if (type(edit_id) is not int or edit_id <= 0 or not regenerate
                        or body.get("conversation_id") is None or not isinstance(body.get("text"), str) or not text):
                    raise ApiError(400, "Modifica messaggio non valida.")
                if app._chat_in_corso():
                    raise ApiError(409, "Attendi la fine della risposta.")
            model = str(body.get("model") or "").strip()
            conv_id, created, user_msg_id = body.get("conversation_id"), False, None
            if conv_id is not None: app.active_chat=_input_int(conv_id)

            attachments, staged_ids = [], []
            if not regenerate:
                for item in list(body.get("attachments") or [])[:5]:
                    doc = app.get_staged(str(item.get("id")),self.tab_id())
                    if doc is None:
                        raise ApiError(400, "Un allegato non è più disponibile: caricalo di nuovo.")
                    chosen, count = documents.select_pages(doc, item.get("first"), item.get("last"))
                    attachments.append({"name":doc["name"],"text":chosen,"pages":count,**{k:doc[k] for k in ("image_data","image_mime","image_width","image_height") if k in doc}})
                    staged_ids.append(str(item.get("id")))
            typed = text                              # quello che l'utente ha scritto davvero
            title_source = text if text or not attachments else (('Immagine: ' if attachments[0].get('image_mime') else 'Documento: ') + attachments[0]['name'])
            if attachments and not text:
                text = "Descrivi le immagini allegate." if any(d.get("image_mime") for d in attachments) else documents.DEFAULT_QUESTION

            web_report=None; persisted_web=None; web_cfg=None
            # Preflight before storing or deleting anything (including editing/regeneration).
            with storage.lock:
                if conv_id is None:
                    _, base = app.persona_prompt(body.get("persona_id"))
                    pid=storage.require_project(body.get('project_id'))
                    if pid is not None and body.get('temporary'): raise ApiError(400,'Le chat temporanee sono indipendenti.')
                    preview_conv = {"system_prompt":base,"temporary":bool(body.get("temporary")),"project_id":pid}
                    preview=[]
                else:
                    preview_conv=self._conversation(_input_int(conv_id))
                    preview=storage.get_messages(preview_conv['id'],include_text=True,context_only=True)
                    if 'project_id' in body and body['project_id']!=preview_conv['project_id']: raise ApiError(400,'Sposta la chat con il comando dedicato.')
                resolved=app.resolve_context(preview_conv,cfg,model)
                _,cfg,_,details,info=resolved
                model=info['model']
                try:
                    if not model: raise ApiError(400,'Seleziona un modello.')
                    selected_client, raw_model=app.model_client(model)
                    if isinstance(selected_client,OllamaClient) and selected_client.remote and body.get("provider_confirm")!=selected_client.base_url:
                        raise ApiError(400,"Conferma il destinatario Ollama della richiesta.")
                    if isinstance(selected_client,CompatibleClient):
                        selected_client.check_ready()
                        if body.get("provider_confirm")!=selected_client.profile["url"]: raise ApiError(400,"Conferma il destinatario della richiesta.")
                except BackendError as exc: raise _api_error(exc) from None
                last_web=preview[-1].get('web') if preview and preview[-1]['role']=='assistant' else None
                received=body.get('web',preview_conv.get('web',{}))
                web_prefs=web_search.preferences(received)
                if 'operation' not in received:
                    web_prefs['operation']=config['web_search']['operation']
                active_prefs=web_prefs
                previous_id = None
                if edit_id is not None:
                    found=next((i for i,m in enumerate(preview) if m['id']==edit_id and m['role']=='user'),None)
                    if found is None: raise ApiError(404,'Messaggio utente non trovato nella conversazione.')
                    preview=preview[:found+1]; preview[-1]={**preview[-1],'content':text}
                elif regenerate:
                    if preview and preview[-1]['role']=='assistant':
                        previous_id = preview.pop()['id']
                if regenerate:
                    if not preview or preview[-1]['role']!='user':
                        raise ApiError(400, "Non c'è nessun messaggio a cui rispondere.")
                else:
                    preview.append({'id':None,'role':'user','content':text,'attachments':attachments})
                if active_prefs['enabled'] and any(research.denies_web(value) for value in
                        (preview[-1]['content'],body.get('web_query')) if isinstance(value,str)):
                    active_prefs={**web_prefs,'enabled':False}
                    body={**body,'web_skip':True}
                # Artifact instructions are request-local; do not change saved persona/project settings.
                artifact_task=mode=='force'
                if target_request is not None:
                    if not isinstance(target_request,dict) or regenerate or mode=='off' or not conv_id: raise ApiError(400,'Seleziona un artefatto della chat corrente.')
                    mid,block,revision=(target_request.get(k) for k in ('mid','block','revision'))
                    if any(type(x) is not int or x<0 for x in (mid,block,revision)) or not any(m['id']==mid and m['role']=='assistant' for m in preview): raise ApiError(400,'Artefatto non appartenente alla chat.')
                    target_db=storage._store('messages',mid).db
                    data=artifacts.get(target_db,mid,block)
                    version=next((v for v in data['versions'] if v['revision']==revision),None)
                    if version is None or len(data['versions'])>artifacts.MAX_REVISIONS: raise ApiError(400,'Revisione non disponibile o limite revisioni raggiunto.')
                    target_artifact=(mid,block,data['language']); artifact_task=True
                    edit_source='\n\nSorgente della revisione selezionata (dati da modificare):\n```'+data['language']+'\n'+version['code']+'\n```\nRestituisci il sorgente completo aggiornato, non una patch.'
                if mode=='force':
                    instruction=artifacts.PROTOCOL
                    if artifact_task: instruction+=' Per questa richiesta restituisci un unico artefatto completo nel formato richiesto.'
                    if target_artifact: instruction+=' Mantieni il formato '+target_artifact[2]+'.'
                base_resolved=resolved
                if active_prefs['enabled'] and not body.get('web_skip'):
                    instruction += (f"\n\nData odierna del computer: {date.today().isoformat()}. "
                                    "Se le fonti sono fuori tema o insufficienti, spiega che non permettono di rispondere. "
                                    "L’assenza di riscontri nella ricerca non dimostra l’assenza di un evento.")
                extended=active_prefs['enabled'] and not body.get('web_skip') and active_prefs['operation'] in ('tools','research')
                if extended:
                    if body.get('web_extended_confirm')!=active_prefs['operation']: raise ApiError(400,'Conferma la modalità strumenti o Deep Research per questa richiesta.','web')
                    if active_prefs['operation']=='tools' and (model.startswith('!') or 'tools' not in (details.get('capabilities') or [])):
                        raise ApiError(400,'Il modello Ollama non dichiara gli strumenti nativi. Seleziona un modello compatibile oppure usa Solo ricerca web.','web')
                    if active_prefs['operation']=='research': instruction+='\n\nOrganizza la risposta in un resoconto di ricerca: sintesi, confronto delle fonti, eventuali divergenze, limiti e citazioni verificabili. Distingui fonti primarie e secondarie solo quando identificabili; non inventare verifiche.'
                if instruction:
                    effective={**resolved[0],'system_prompt':'\n\n'.join(x for x in (resolved[0]['system_prompt'],instruction) if x)}
                    cfg={**cfg}
                    if artifact_task and not cfg['max_tokens']: cfg['max_tokens']=min(cfg['num_ctx']//2,info.get('output_limit') or cfg['num_ctx']//2)
                    resolved=(effective,cfg,*resolved[2:])
                def with_source(items):
                    if not edit_source: return items
                    return [*items[:-1],{**items[-1],'content':items[-1]['content']+edit_source}]
                preview_payload, preflight=app.plan_context(preview_conv,with_source(preview),use_summary=edit_id is None,resolved=resolved)
                # More output is preferable, but mandatory input must still fit.
                if preflight.get('blocked') and artifact_task and not base_resolved[1]['max_tokens']:
                    cfg={**cfg,'max_tokens':0}; resolved=(resolved[0],cfg,*resolved[2:])
                    preview_payload,preflight=app.plan_context(preview_conv,with_source(preview),use_summary=edit_id is None,resolved=resolved)
                if preflight.get('blocked'): raise ApiError(400,preflight['blocked'])
                has_images=any(m.get('images') for m in preview_payload)
                if has_images and 'vision' not in (details.get('capabilities') or []):
                    raise ApiError(400,'Il modello non dichiara il supporto alle immagini (Vision). Seleziona un modello compatibile o escludi le immagini.')
                # No web transmission before model/vision/context preflight.
                if active_prefs['enabled'] and not body.get('web_skip'):
                    if not active_prefs['confirmed']: raise ApiError(400,'Conferma prima la trasmissione web.','web')
                    web_cfg=self._web_config()
                    original=next((m['content'] for m in reversed(preview) if m['role']=='user'),'')
                    query=body.get('web_query',last_web['query'] if regenerate and edit_id is None and last_web and last_web.get('fresh') else original)
                    if not isinstance(query,str) or not query.strip() or len(query)>32000: raise ApiError(400,'Query web vuota o troppo lunga.','web')
                    query=query.strip()
                    stream=Stream(selected_client,model=model)
                    self._web_stream=stream; self._web_restore=typed if not regenerate else None; self._web_new=conv_id is None
                    with app.streams_lock: app.streams[stream.id]=stream
                    self._headers(200,'application/x-ndjson',extra=(('Connection','close'),)); self.close_connection=True
                    emit,alive=self._emitter(stream); self._web_emit=emit
                    emit({'type':'web_start','stream_id':stream.id})
                    def progress(stage,n,total): emit({'type':'web_progress','stage':stage,'completed':n,'total':total})
                    # No storage lock while waiting for the web; generation lock prevents mutations.
                    storage.lock.release()
                    try:
                        cache=None if preview_conv.get('temporary') else app.web_cache
                        if active_prefs['operation']=='smart':
                            previous=research.previous_topic(preview[:-1])
                            plan=research.plan_search(selected_client,raw_model,query,cfg,stream.stopped,progress,
                                keep_alive,previous,thinking='thinking' in (details.get('capabilities') or [])
                                and not isinstance(selected_client,CompatibleClient))
                            if plan:
                                topic,op=plan
                                def retry_empty(candidate):
                                    _,stats=app.plan_context(preview_conv,with_source(preview),
                                        use_summary=edit_id is None,resolved=resolved,web_report=candidate,measure_web=True)
                                    return (not stats.get('blocked') and not stats.get('web_sources')
                                            and stats.get('web_budget',0)>=web_search.minimum_budget())
                                web_report=research.smart_search(topic,op,active_prefs,web_cfg,stream.stopped,
                                    progress,cache,regenerate,retry_empty=retry_empty)
                                web_report.update(query=query,prefs=active_prefs)
                        elif active_prefs['operation']=='tools':
                            choice=research.choose(selected_client,raw_model,query,cfg,stream.stopped,progress,keep_alive)
                            if choice:
                                name,op=choice
                                tool_query=' '.join(web_search.URL_RE.sub(' ',query).split()) if op=='search' else query
                                if not tool_query.strip(): raise web_search.WebError('Query dello strumento vuota dopo esclusione URL.')
                                web_report=web_search.acquire(tool_query,{**active_prefs,'operation':op},web_cfg,stream.stopped,progress,cache=cache,refresh=regenerate)
                                web_report.update(query=query,operation='tools',prefs=active_prefs,tool=name,tool_operation=op)
                            else:
                                # Preserve a visible trace even when the model elected not to contact the web.
                                profile=active_prefs['profile'] or web_cfg['profile']
                                persisted_web={'query':query,'engine':'none','destination':'Nessuna connessione web','operation':'tools','prefs':active_prefs,'tool':'none','profile':profile,'mode':active_prefs['mode'],'sources':[],'results':[],'found':0,'requested':0,'tokens':0,'elapsed_ms':int((time.monotonic()-started)*1000),'fresh':False,'filters':[]}
                        elif active_prefs['operation']=='research':
                            web_report=research.deep(query,active_prefs,web_cfg,stream.stopped,progress,cache=cache,refresh=regenerate)
                        else:
                            web_report=web_search.acquire(query,active_prefs,web_cfg,stream.stopped,progress,cache=cache,refresh=regenerate)
                    except BackendError as exc:
                        if stream.stopped.is_set(): raise ApiError(400,'Ricerca interrotta.','web_stopped') from None
                        raise _api_error(exc) from None
                    except web_search.WebError as exc:
                        if stream.stopped.is_set(): raise ApiError(400,'Ricerca interrotta.','web_stopped') from None
                        raise ApiError(400,str(exc),'web') from None
                    finally: storage.lock.acquire()
                    if stream.stopped.is_set() or not alive[0]: raise ApiError(400,'Ricerca interrotta.','web_stopped')
                    progress('Preparazione contesto',0,0)
                elif not body.get('web_skip'):
                    # Reuse only snapshots from the same chat and relevant to the current question, no network.
                    original=next((m['content'] for m in reversed(preview) if m['role']=='user'),'')
                    words=web_search.words(original); previous=[]; seen=set()
                    for m in reversed(preview):
                        for source in (m.get('web') or {}).get('sources',[]):
                            key=(source['url'],source['excerpt'])
                            if key in seen or not words.intersection(web_search.words(source['title']+' '+source['excerpt'])): continue
                            seen.add(key); previous.append({**source,'text':source['excerpt'],'previous':True})
                    if previous:
                        web_cfg=self._web_config(); profile=web_prefs['profile'] or web_cfg['profile']
                        web_report={'query':original,'engine':'previous','profile':profile,'mode':web_prefs['mode'],'percent':web_cfg['profiles'][profile]['percent'],'sources':previous,'prefs':web_prefs,'found':len(previous),'requested':0,'filters':[],'elapsed_ms':0}
                if web_report:
                    preview_payload,preflight=app.plan_context(preview_conv,with_source(preview),use_summary=edit_id is None,resolved=resolved,web_report=web_report)
                    if preflight.get('blocked'): raise ApiError(400,preflight['blocked'],'web')
                    if not preflight.get('web_sources'):
                        if self._web_stream: raise ApiError(400,web_search.no_sources_reason(web_report),'web')
                        web_report=None
                    else:
                        persisted_web={k:v for k,v in web_report.items() if k!='sources'}
                        missing=web_search.missing_years(web_report,preflight['web_sources'])
                        if missing:
                            warning='Anni non riscontrati negli estratti o nelle date di pubblicazione: '+', '.join(missing)
                            persisted_web['search_error']=' · '.join(filter(None,[persisted_web.get('search_error'),warning]))
                        persisted_web.update(fresh=bool(self._web_stream),sources=preflight['web_sources'],tokens=preflight['web_tokens'],
                            results=[{k:v for k,v in r.items() if k not in ('text','excerpt','snippet')} for r in web_report['sources']])
                if preview_conv.get("temporary") and config["temporary_ram_mib"]:
                    estimate=2*(len(text.encode("utf-8"))+sum(len(d.get("text", "").encode("utf-8"))+len(d.get("image_data", "")) for d in attachments))
                    if persisted_web: estimate+=2*len(json.dumps(persisted_web,ensure_ascii=False).encode())
                    if storage.bytes_used()+estimate > config["temporary_ram_mib"]*1024*1024:
                        raise ApiError(413,"Limite RAM temporanea raggiunto. Salva o scarta una chat, oppure aumenta il limite.")
                if self._web_stream and self._web_stream.stopped.is_set(): raise ApiError(400,'Ricerca interrotta.','web_stopped')
                with (nullcontext() if regenerate else storage.initial_send(preview_conv.get("temporary"))):
                    if conv_id is None:
                        if regenerate or not text:
                            raise ApiError(400, "Scrivi un messaggio.")
                        persona_id, system = app.persona_prompt(body.get("persona_id"))
                        temporary = bool(body.get("temporary"))
                        if temporary:
                            new_title = "Chat temporanea"
                        else:
                            new_title = make_title(title_source)
                        conv_id = storage.create_conversation(new_title, model, system,
                                                              persona_id, temporary=temporary, project_id=preview_conv.get("project_id"))
                        created = True
                    prefs_to_save = web_prefs if 'web' in body or web_prefs['enabled'] else None
                    replacement = None
                    conv = self._conversation(_input_int(conv_id))
                    if regenerate:
                        replacement = (edit_id, text, previous_id, model, prefs_to_save)
                        messages = preview
                    else:
                        if prefs_to_save is not None:
                            storage.save_web_preferences(conv_id, prefs_to_save)
                        messages = storage.get_messages(conv["id"])
                        if not text:
                            raise ApiError(400, "Scrivi un messaggio.")
                        if not messages and not created:
                            storage.update_conversation(conv["id"], title=make_title(title_source))
                        user_msg_id = storage.add_message(conv["id"], "user", text)
                        for doc in attachments:
                            storage.add_attachment(user_msg_id, doc["name"], doc["text"], doc["pages"], image=doc if doc.get("image_mime") else None)
                        messages = storage.get_messages(conv["id"], include_text=True, context_only=True)
                        storage.update_conversation(conv["id"], model=model)
                        conv = storage.get_conversation(conv["id"])
                    resolved=({**conv, "system_prompt":resolved[0]["system_prompt"]}, *resolved[1:])
                    if web_report:
                        api_messages,context=preview_payload,preflight
                    else:
                        api_messages, context = app.plan_context(conv, with_source(messages),use_summary=edit_id is None,resolved=resolved)
                app.active_chat=conv_id
                if web_report and user_msg_id is not None and context.get('message_ids'):
                    context['message_ids']=[user_msg_id if x is None else x for x in context['message_ids']]
                if persisted_web:
                    persisted_web['sources']=context.get('web_sources',[]); persisted_web['tokens']=context.get('web_tokens',0)
                # Source text is persisted with the response, not repeated in streaming UI context.
                context.pop('web_sources',None)
            options = {"num_ctx": cfg["num_ctx"], "temperature": cfg["temperature"],
                       "top_p": cfg["top_p"], "repeat_penalty": cfg["repeat_penalty"]}
            if context.get("smart") or web_report:
                options["num_predict"] = context["reserve"]
            elif cfg["max_tokens"] > 0:
                options["num_predict"] = cfg["max_tokens"]
            elif model.startswith("!"):
                options["num_predict"] = context["reserve"]

            if self._web_stream:
                stream=self._web_stream
            else:
                stream = Stream(selected_client, model=model)
                with app.streams_lock: app.streams[stream.id] = stream
                self._headers(200, "application/x-ndjson", extra=(("Connection", "close"),))
                self.close_connection = True
                emit, alive = self._emitter(stream)

            self._chat_emit=emit; self._chat_stream=stream
            emit({"type": "start", "stream_id": stream.id, "conversation_id": conv["id"],
                  "title": conv["title"], "model": model, "created": created,
                  "user_message_id": user_msg_id, "text": text, "context": context, **({"web_partial":bool(persisted_web.get("search_error")) or any(r.get("kind") in ("failed","snippet","description") for r in persisted_web.get("results",[]))} if persisted_web else {})})

            reply, error, stats = "", None, None
            rendered=""; continuations=0; explicit_limit=base_resolved[1]["max_tokens"]; generation_total=0; prompt_total=0
            last_paint=0.0
            saw_thinking = False
            try:
                request_messages=api_messages; request_options=dict(options)
                while not stream.stopped.is_set():
                    piece=''; pass_stats=None; first_pass=continuations==0
                    for kind,payload in stream.client.chat_stream(raw_model,request_messages,request_options,(THINK_MAP[cfg['think']] if not model.startswith('!') and (details.get('capabilities') is None or 'thinking' in details['capabilities']) else None),keep_alive=keep_alive):
                        if kind=='text':
                            piece+=payload
                            if first_pass: reply+=payload
                            if mode=='legacy' or mode=='off': emit({'type':'text','t':payload})
                            elif time.monotonic()-last_paint>=0.08:
                                # Bound expensive parsing and browser repaint frequency.
                                visible=artifacts.stream_view(reply if first_pass else reply+piece,artifact_task)
                                if visible!=rendered:
                                    rendered=visible; emit({'type':'replace','t':visible})
                                last_paint=time.monotonic()
                            if len(reply if first_pass else reply+piece)>artifacts.MAX_CODE//4 and len((reply if first_pass else reply+piece).encode('utf-8'))>artifacts.MAX_CODE and (artifact_task or artifacts.marked_incomplete(reply)):
                                stream.stop(); break
                        elif kind=='thinking':
                            saw_thinking = True
                            emit({'type':'thinking','t':payload})
                        elif kind=='stats': pass_stats=payload
                        if not alive[0] or stream.stopped.is_set(): break
                    if not first_pass:
                        merged=artifacts.append_continuation(reply,piece)
                        if merged is None or len(merged.encode('utf-8'))>artifacts.MAX_CODE:
                            break
                        reply=merged
                    if mode not in ('legacy','off'):
                        visible=artifacts.stream_view(reply,artifact_task)
                        if visible!=rendered:
                            rendered=visible; emit({'type':'replace','t':visible})
                    if pass_stats:
                        generation_total+=pass_stats.get('eval_tokens') or 0; prompt_total+=pass_stats.get('prompt_tokens') or 0
                        stats={**pass_stats,'eval_tokens':generation_total if pass_stats.get('eval_tokens') is not None else None,
                               'prompt_tokens':prompt_total if pass_stats.get('prompt_tokens') is not None else None}
                        if continuations: stats.update(total_ms=int((time.monotonic()-started)*1000),tok_s=None)
                    if (mode in ('legacy','off') or not (artifact_task or artifacts.marked_incomplete(reply)) or not artifacts.incomplete(reply) or not pass_stats or pass_stats.get('finish')!='length' or continuations>=artifacts.MAX_CONTINUATIONS or not alive[0] or stream.stopped.is_set()): break
                    reserve=options.get('num_predict') or cfg['num_ctx']//2
                    if explicit_limit:
                        if pass_stats.get('eval_tokens') is None: break
                        reserve=min(reserve,explicit_limit-generation_total)
                    if reserve<64: break
                    # Reduce continuation output budget if necessary to retain the original input.
                    request_messages=artifacts.continuation_payload(api_messages,reply,cfg['num_ctx'],reserve,context.get('image_tokens_estimate'))
                    if request_messages is None:
                        reserve=min(reserve,cfg['num_ctx']//4)
                        request_messages=artifacts.continuation_payload(api_messages,reply,cfg['num_ctx'],reserve,context.get('image_tokens_estimate'))
                    if request_messages is None: break
                    request_options={**options,'num_predict':reserve}; continuations+=1
                    emit({'type':'artifact_progress','attempt':continuations})
            except BackendError as exc:
                if continuations and piece:
                    merged=artifacts.append_continuation(reply,piece)
                    if merged and len(merged.encode('utf-8'))<=artifacts.MAX_CODE: reply=merged
                if not stream.stopped.is_set():
                    error = exc
            except Exception as exc:                  # noqa: BLE001
                error = BackendError(internal_error("stream", exc))
            finally:
                with app.streams_lock:
                    app.streams.pop(stream.id, None)
                app.touch()

            stopped = stream.stopped.is_set()
            if saw_thinking and not reply.strip() and not stopped and not error and (stats or {}).get('finish') == 'length':
                hint = "Il modello ha esaurito i token durante il ragionamento. Disattiva Thinking oppure aumenta il limite di risposta e riprova."
                if regenerate:
                    hint += " La conversazione originale è stata conservata."
                error = BackendError(hint)
            message_id, restore_text, conv_deleted, final_context = None, None, False, None
            with storage.lock:
                if regenerate and (error or stopped or not alive[0] or not reply.strip()
                                   or stats is None or stats.get('finish') == 'length'):
                    # Do not let a partial, cancelled or failed stream supersede a saved answer.
                    reply = ""
                    messages = storage.get_messages(conv["id"], include_text=True, context_only=True)
                    if not error and not stopped:
                        error = BackendError("Risposta incompleta. La conversazione originale è stata conservata.")
                if reply.strip():
                    sources=[]
                    if mode=='force' and not error and not stopped and (stats or {}).get('finish')!='length' and not artifacts.incomplete(reply):
                        compact,sources=artifacts.direct_blocks(reply,promote=artifact_task)
                        if target_artifact:
                            mid,block,lang=target_artifact
                            items=list(artifacts.segments(reply))
                            valid=[x for x in items if x[3]==lang and x[5] and x[4].strip() and len(x[4].encode('utf-8'))<=artifacts.MAX_CODE]
                            if len(valid)==1 and len(items)==1:
                                target_db=storage._store('messages',mid).db
                                code=valid[0][4]
                                if conv['temporary'] and config['temporary_ram_mib'] and storage.bytes_used()+2*len(code.encode('utf-8'))>config['temporary_ram_mib']*1024*1024:
                                    reply='Limite RAM temporanea: revisione non salvata. Sorgente recuperabile sotto.\n\n'+reply; sources=[]
                                else:
                                    try:
                                        updated=artifacts.save(target_db,mid,block,code)
                                    except (ValueError,sqlite3.Error):
                                        reply='Revisione non salvata. Il sorgente generato resta disponibile sotto.\n\n'+reply; sources=[]
                                    else:
                                        reply=f'Artefatto aggiornato · versione {updated["versions"][-1]["revision"]}. Apri la scheda originale per visualizzarlo.'; sources=[]
                                        emit({'type':'artifact_updated','mid':mid,'block':block,'revision':updated['versions'][-1]['revision']})
                            else:
                                reply='Revisione non applicata: il modello non ha restituito un unico sorgente compatibile.\n\n'+reply; sources=[]
                        else: reply=compact
                    if persisted_web:
                        ids={x['id'] for x in persisted_web['sources']}; refs=web_search.citation_ids(reply)
                        persisted_web['invalid_refs']=sorted(refs-ids); persisted_web['cited']=sorted(refs&ids)
                    message_id = storage.add_message(
                        conv["id"], "assistant", reply,
                        reply_stats(model, stats, stopped, error is not None,
                                    int((time.monotonic() - started) * 1000)),artifact_sources=sources,web_report=persisted_web,
                        replacement=replacement, rag_context=None if conv["temporary"] else context)
                    messages.append({"id": message_id, "role": "assistant", "content": reply,
                                     "attachments": []})
                elif error and user_msg_id is not None:
                    storage.delete_message(user_msg_id)      # richiesta fallita: annulla
                    messages.pop()
                    restore_text = typed
                    if created:
                        storage.delete_conversation(conv["id"])
                        conv_deleted = True
                if not conv_deleted:
                    if conv["temporary"]: storage.last_seen[conv["id"]]=time.monotonic()
                    if reply.strip() and not error and not stopped and config["memory_enabled"] and config["memory_suggestions"] and not conv["temporary"]:
                        source_id = user_msg_id or next((m["id"] for m in reversed(messages) if m["role"]=="user"),None)
                        if source_id is not None: storage.propose_memory(conv["id"],source_id)
                    final_context = app.context_for(conv, messages,resolved=base_resolved)

            if not (error and restore_text is not None):
                app.drop_staged(staged_ids,self.tab_id())          # se la richiesta è fallita restano disponibili
            if error:
                emit({"type": "error", "message": error.message, "kind": error.kind,
                      "restore_text": restore_text, "conversation_deleted": conv_deleted,
                      "message_id": message_id, "context": final_context, "rag": {k:context[k] for k in ("rag_status","rag_sources","rag_tokens","rag_candidates") if k in context}})
            else:
                emit({"type": "done", "message_id": message_id, "stopped": stopped,
                      "stats": stats, "context": final_context, "rag": {k:context[k] for k in ("rag_status","rag_sources","rag_tokens","rag_candidates") if k in context}})

    ROUTES = [
        ("GET", r"/api/bootstrap", "bootstrap"),
        ("GET", r"/api/web/settings", "web_settings"),
        ("GET", r"/api/conversations/(\d+)/messages/(\d+)/web-sources/(\d+)", "web_excerpt"),
        ("POST", r"/api/web/test", "web_test"),
        ("POST", r"/api/web/key", "web_key"),
        ("POST", r"/api/web/cache/clear", "web_clear_cache"),
        ("GET", r"/api/messages/(\d+)/artifacts/(\d+)", "artifact_get"),
        ("POST", r"/api/messages/(\d+)/artifacts/(\d+)/convert", "artifact_convert"),
        ("GET", r"/api/messages/(\d+)/source", "message_source"),
        ("POST", r"/api/messages/(\d+)/artifacts/(\d+)", "artifact_save"),
        ("GET", r"/api/projects/(\d+)/documents", "rag_list"),
        ("POST", r"/api/projects/(\d+)/documents", "rag_upload"),
        ("PUT", r"/api/projects/(\d+)/documents/(\d+)", "rag_upload"),
        ("GET", r"/api/projects/(\d+)/documents/(\d+)", "rag_preview"),
        ("GET", r"/api/projects/(\d+)/documents/(\d+)/original", "rag_download"),
        ("DELETE", r"/api/projects/(\d+)/documents/(\d+)", "rag_delete"),
        ("POST", r"/api/projects/(\d+)/documents/(\d+)/reindex", "rag_reindex"),
        ("GET", r"/api/conversations/(\d+)/messages/(\d+)/sources/(\d+)", "rag_source"),
        ("GET", r"/api/backup/full", "backup_full"),
        ("GET", r"/api/projects", "project_list"),
        ("GET", r"/api/projects/(\d+)", "project_get"),
        ("POST", r"/api/projects", "project_save"),
        ("PUT", r"/api/projects/(\d+)", "project_save"),
        ("POST", r"/api/projects/(\d+)/delete", "project_delete"),
        ("POST", r"/api/projects/move", "project_move"),
        ("GET", r"/api/models", "models"),
        ("GET", r"/api/providers", "provider_info"),
        ("POST", r"/api/providers/key", "provider_key"),
        ("POST", r"/api/providers/catalog", "provider_catalog"),
        ("GET", r"/api/models/manage", "models_manage"),
        ("GET", r"/api/models/details", "model_details"),
        ("POST", r"/api/models/unload", "models_unload"),
        ("POST", r"/api/models/delete", "models_delete"),
        ("POST", r"/api/models/pull", "models_pull"),
        ("POST", r"/api/models/pull/stop", "chat_stop"),
        ("PUT", r"/api/config", "put_config"),
        ("GET", r"/api/personas", "personas_list"),
        ("POST", r"/api/personas", "persona_save"),
        ("PUT", r"/api/personas/(\d+)", "persona_save"),
        ("DELETE", r"/api/personas/(\d+)", "persona_delete"),
        ("POST", r"/api/files/name", "file_name"),
        ("POST", r"/api/files/save", "file_save"),
        ("POST", r"/api/files/zip", "file_zip"),
        ("GET", r"/api/memory", "memory_list"),
        ("POST", r"/api/memory/proposals/(\d+)", "proposal_resolve"),
        ("PUT", r"/api/messages/(\d+)/important", "message_important"),
        ("GET", r"/api/conversations/(\d+)/summary", "summary_get"),
        ("POST", r"/api/conversations/(\d+)/summary", "summary_generate"),
        ("DELETE", r"/api/conversations/(\d+)/summary", "summary_delete"),
        ("POST", r"/api/memory", "memory_add"),
        ("PUT", r"/api/memory/(\d+)", "memory_update"),
        ("DELETE", r"/api/memory/(\d+)", "memory_delete"),
        ("GET", r"/api/conversations", "conversations_list"),
        ("GET", r"/api/conversations/(\d+)", "conversation_get"),
        ("PATCH", r"/api/conversations/(\d+)", "conversation_patch"),
        ("DELETE", r"/api/conversations/(\d+)", "conversation_delete"),
        ("POST", r"/api/conversations/bulk", "conversations_bulk"),
        ("POST", r"/api/conversations/(\d+)/duplicate", "conversation_duplicate"),
        ("POST", r"/api/conversations/(\d+)/truncate", "conversation_truncate"),
        ("GET", r"/api/conversations/(\d+)/export", "conversation_export"),
        ("POST", r"/api/index/clean", "compact_index"),
        ("GET", r"/api/export/file", "export_file"),
        ("GET", r"/api/export", "export_all"),
        ("POST", r"/api/session/leave", "session_leave"),
        ("POST", r"/api/session/restore", "session_restore"),
        ("POST", r"/api/session/quit", "session_quit"),
        ("POST", r"/api/ping", "ping"),
        ("PUT", r"/api/messages/(\d+)/rating", "message_rating"),
        ("GET", r"/api/prompts", "prompts_list"),
        ("POST", r"/api/prompts", "prompt_save"),
        ("PUT", r"/api/prompts/(\d+)", "prompt_save"),
        ("DELETE", r"/api/prompts/(\d+)", "prompt_delete"),
        ("POST", r"/api/prompts/(\d+)/use", "prompt_use"),
        ("GET", r"/api/settings/export", "settings_export"),
        ("POST", r"/api/settings/import", "settings_import"),
        ("GET", r"/api/attachments/(\d+)/image", "attachment_image"),
        ("GET", r"/api/attachments/(\d+)/binary", "attachment_binary"),
        ("PATCH", r"/api/attachments/(\d+)", "attachment_exclude"),
        ("POST", r"/api/attachments", "attachment_upload"),
        ("DELETE", r"/api/attachments/(s[0-9a-f]+)", "attachment_delete"),
        ("POST", r"/api/chat", "chat"),
        ("POST", r"/api/chat/stop", "chat_stop"),
    ]
    return Handler
