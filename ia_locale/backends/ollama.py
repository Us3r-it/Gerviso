"""Comunicazione con Ollama. Nessuna parte grafica: si può usare e provare da sola."""

import http.client
import json
import socket
import threading
import urllib.error
import urllib.request
from urllib.parse import urlparse


class BackendError(Exception):
    """Errore già spiegato in italiano, pronto da mostrare all'utente."""

    def __init__(self, message, kind="other"):
        super().__init__(message)
        self.message = message
        self.kind = kind          # "connection", "model_missing", "memory", "other"


def friendly_error(text, model="", status=None):
    """Trasforma l'errore tecnico di Ollama in un messaggio comprensibile."""
    low = text.lower()
    if status == 401 or "unauthorized" in low or "sign in required" in low:
        hint = (" Sul computer che esegue Ollama, apri il terminale ed esegui ollama signin. Poi riprova."
                if model.endswith((':cloud', '-cloud')) else " Verifica le credenziali del servizio.")
        return BackendError("Ollama richiede l’accesso per questo modello." + hint, "credentials")
    if status == 403:
        return BackendError("Ollama ha negato l’accesso al modello (HTTP 403). Controlla i permessi e, per i modelli cloud, che il cloud sia abilitato.", "credentials")
    if status == 429 or "rate limit" in low:
        return BackendError("È stato raggiunto un limite di utilizzo di Ollama. Attendi prima di riprovare.")
    if "does not support thinking" in low:
        return BackendError(
            f"Il modello «{model}» non supporta il thinking.\n"
            "Seleziona un modello compatibile con Thinking.", "other")
    if "not found" in low and "model" in low:
        return BackendError(
            f"Il modello «{model}» non è installato.\n"
            "Puoi scaricarlo da «Modelli e memoria» (in basso a sinistra, sopra Impostazioni)\n"
            f"oppure da terminale con:  ollama pull {model}", "model_missing")
    if status in (408, 504) or any(t in low for t in ("timeout", "timed out", "deadline exceeded")):
        return BackendError("Tempo di attesa scaduto durante la risposta di Ollama. Verifica la connessione e riprova.", "connection")
    if "more system memory" in low or "out of memory" in low:
        return BackendError(
            f"Memoria insufficiente per far girare «{model}» con questo contesto.\n"
            "Chiudi altri programmi, riduci il contesto nelle Impostazioni o scegli un "
            "modello più piccolo.", "memory")
    if "runner process has terminated" in low:
        return BackendError("Il processo del modello si è interrotto. Riprova e, se succede ancora, controlla il registro di Ollama.")
    if status is not None:
        return BackendError(f"Ollama ha rifiutato la richiesta del modello (HTTP {status}).")
    return BackendError("Ollama ha restituito un errore non riconosciuto.", "other")


def friendly_pull_error(text, model=""):
    """Errori di scaricamento o eliminazione di un modello, spiegati in italiano."""
    low = text.lower()
    if "file does not exist" in low or ("pull model manifest" in low and "not found" in low):
        return BackendError(
            f"Il modello «{model}» non esiste nel catalogo di Ollama.\n"
            "Controlla il nome e l'etichetta (per esempio qwen3:4b) su ollama.com/library.",
            "model_unknown")
    if any(word in low for word in ("no such host", "dial tcp", "i/o timeout", "timeout",
                                    "connection refused", "network is unreachable", "tls")):
        return BackendError(
            "Ollama non riesce a collegarsi a internet per scaricare il modello.\n"
            "Controlla la connessione e riprova.", "network")
    if "no space left" in low:
        return BackendError("Non c'è abbastanza spazio sul disco per questo modello.", "disk")
    if "not found" in low and "model" in low:
        return BackendError(f"Il modello «{model}» non è installato.", "model_missing")
    return BackendError("Ollama ha restituito un errore non riconosciuto.", "other")


def _millis(nanoseconds):
    """Da nanosecondi a millisecondi interi; None se il dato manca o non è un numero."""
    if isinstance(nanoseconds, bool) or not isinstance(nanoseconds, (int, float)) or nanoseconds < 0:
        return None
    return int(nanoseconds / 1e6)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class OllamaClient:
    CONNECT_TIMEOUT = 15
    IDLE_TIMEOUT = 600

    @property
    def remote(self):
        return urlparse(self.base_url).hostname not in ("localhost","127.0.0.1","::1")

    def _destination(self):
        url=urlparse(self.base_url)
        if url.scheme not in ("https","http") or (self.remote and url.scheme!="https"):
            raise BackendError("Ollama remoto richiede HTTPS. Controlla l’indirizzo nelle impostazioni.", "connection")
        return url

    def _open(self, request, timeout):
        self._destination()
        return urllib.request.build_opener(urllib.request.ProxyHandler({}),_NoRedirect()).open(request,timeout=timeout)

    def _stream_connection(self):
        url=self._destination()
        cls=http.client.HTTPSConnection if url.scheme=="https" else http.client.HTTPConnection
        return cls(url.hostname,url.port,timeout=self.CONNECT_TIMEOUT)

    def __init__(self, base_url):
        self.base_url = base_url.rstrip("/")
        self._conn = None
        self._response = None
        self._stopped = threading.Event()

    def _connection_error(self):
        return BackendError(
            "Ollama non risponde all’indirizzo configurato.\n"
            "Verifica che sia attivo:  sudo systemctl status ollama\n"
            "Per avviarlo:  sudo systemctl start ollama", "connection")

    def list_models(self):
        try:
            with self._open(self.base_url + "/api/tags", timeout=5) as resp:
                data = json.load(resp)
        except (urllib.error.URLError, OSError, ValueError):
            raise self._connection_error() from None
        return sorted(m["name"] for m in data.get("models", []))

    def _request(self, method, path, body=None, timeout=10):
        """Una richiesta semplice con risposta JSON. Gli errori escono già spiegati."""
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base_url + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
        try:
            with self._open(req, timeout=timeout) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as exc:
            with exc:
                try: detail=self._error_text(exc.read(65536))
                except (OSError,http.client.HTTPException): detail=''
            model = (body or {}).get("model", "")
            if path == "/api/chat":
                raise friendly_error(detail, model, exc.code) from None
            raise friendly_pull_error(detail, model) from None
        except (urllib.error.URLError, OSError, http.client.HTTPException):
            raise self._connection_error() from None
        try:
            result = json.loads(raw) if raw.strip() else {}
            if not isinstance(result, dict): raise ValueError()
            return result
        except ValueError:
            raise BackendError("Risposta JSON di Ollama non valida.", "connection") from None

    def installed_models(self):
        """Modelli scaricati, con dimensione sul disco (byte) e caratteristiche."""
        data = self._request("GET", "/api/tags", timeout=5)
        models = []
        for item in data.get("models", []):
            details = item.get("details") or {}
            models.append({"name": item.get("name") or item.get("model") or "",
                           "size": int(item.get("size") or 0),
                           "modified_at": item.get("modified_at") or "",
                           "parameter_size": details.get("parameter_size") or "",
                           "quantization": details.get("quantization_level") or ""})
        return sorted((m for m in models if m["name"]), key=lambda m: m["name"])

    def model_details(self, model):
        """Capacità dichiarate da Ollama; None se non esposte dalla sua versione."""
        data = self._request("POST", "/api/show", {"model": model}, timeout=5)
        caps = data.get("capabilities")
        result = {"capabilities": [c for c in caps if isinstance(c, str)] if isinstance(caps, list) else None}
        if data.get('remote_host') or data.get('remote_model'):
            result['cloud'] = True
        info = data.get("model_info") or {}
        arch = info.get("general.architecture") if isinstance(info,dict) else None
        limit = info.get(f"{arch}.context_length") if isinstance(arch,str) else None
        if type(limit) is int and limit > 0: result["context_length"] = limit
        return result

    def running_models(self):
        """Modelli ora in memoria (/api/ps). `size` è tutta la memoria usata, `size_vram` la parte
        sulla scheda video: senza GPU utile è 0 e tutto sta nella RAM."""
        data = self._request("GET", "/api/ps", timeout=5)
        running = []
        for item in data.get("models", []):
            size = int(item["size"]) if item.get("size") is not None else None
            vram = int(item["size_vram"]) if item.get("size_vram") is not None else None
            ram = max(size - vram, 0) if size is not None and vram is not None else None
            running.append({"name": item.get("name") or item.get("model") or "",
                            "size": size, "size_vram": vram, "ram": ram,
                            "expires_at": item.get("expires_at") or "",
                            "context_length": int(item.get("context_length") or 0)})
        return [m for m in running if m["name"]]

    def unload(self, model):
        """Toglie il modello dalla memoria (i file sul disco restano)."""
        self._request("POST", "/api/generate", {"model": model, "keep_alive": 0}, timeout=30)

    def delete(self, model):
        """Elimina il modello dal disco."""
        self._request("DELETE", "/api/delete", {"model": model}, timeout=30)

    def pull_stream(self, model):
        """Scarica un modello. Genera i dizionari di avanzamento di Ollama (status, digest,
        total, completed). Si può interrompere con stop(): Ollama riprende da dove era arrivato."""
        conn = self._stream_connection()
        self._conn = conn
        resp = None
        try:
            if self._stopped.is_set(): return
            try:
                conn.connect()
                if self._stopped.is_set(): return
                conn.sock.settimeout(self.IDLE_TIMEOUT)
                conn.request("POST", "/api/pull", body=json.dumps({"model": model, "stream": True}),
                             headers={"Content-Type": "application/json"})
                if self._stopped.is_set(): return
                resp = conn.getresponse()
                self._response = resp
                if self._stopped.is_set(): return
            except (OSError, http.client.HTTPException):
                raise self._connection_error() from None
            if resp.status != 200:
                raise friendly_pull_error(self._error_text(resp.read(65536)), model)
            try:
                for raw in resp:
                    if self._stopped.is_set(): return
                    raw = raw.strip()
                    if not raw:
                        continue
                    chunk = json.loads(raw)
                    if chunk.get("error"):
                        raise friendly_pull_error(str(chunk["error"]), model)
                    yield chunk
            except (OSError, http.client.HTTPException, ValueError):
                raise BackendError("La connessione con Ollama si è interrotta durante lo "
                                   "scaricamento.", "connection") from None
        finally:
            if resp is not None: resp.close()
            conn.close()
            if self._conn is conn:
                self._conn = None
                self._response = None

    def summarize(self, model, messages, options, keep_alive=None):
        # Same global policy as chat; default leaves Ollama's setting untouched.
        payload = {"model":model,"messages":messages,"stream":False,"options":options}
        if keep_alive is not None: payload["keep_alive"] = keep_alive
        data = self._request("POST", "/api/chat", payload, timeout=180)
        if data.get("done_reason") == "length":
            raise BackendError("Riassunto interrotto dal limite di generazione: riprova con più contesto.")
        return (data.get("message") or {}).get("content", "")

    def chat_stream(self, model, messages, options, think=None, keep_alive=None, tools=None):
        """Genera tuple (tipo, contenuto): 'text', 'thinking' oppure 'stats'."""
        payload = {"model": model, "messages": messages, "stream": True, "options": options}
        if tools is not None:
            payload["tools"] = tools
        if think is not None:
            payload["think"] = think
        if keep_alive is not None:
            payload["keep_alive"] = keep_alive

        conn = self._stream_connection()
        self._conn = conn
        resp = None
        try:
            if self._stopped.is_set(): return
            try:
                conn.connect()
                if self._stopped.is_set(): return
                conn.sock.settimeout(self.IDLE_TIMEOUT)
                conn.request("POST", "/api/chat", body=json.dumps(payload),
                             headers={"Content-Type": "application/json"})
                if self._stopped.is_set(): return
                resp = conn.getresponse()
                self._response = resp
                if self._stopped.is_set(): return
            except TimeoutError:
                raise BackendError("Tempo scaduto in attesa di Ollama. Verifica che il servizio sia raggiungibile.", "connection") from None
            except (OSError, http.client.HTTPException):
                raise self._connection_error() from None
            if resp.status != 200:
                raise friendly_error(self._error_text(resp.read(65536)), model, resp.status)

            terminal = False
            try:
                for raw in resp:
                    if self._stopped.is_set(): return
                    raw = raw.strip()
                    if not raw:
                        continue
                    if terminal: continue
                    chunk = json.loads(raw)
                    if chunk.get("error"):
                        raise friendly_error(str(chunk["error"]), model)
                    message = chunk.get("message", {})
                    if tools is not None and message.get("tool_calls"):
                        yield "tool_calls", message["tool_calls"]
                    if message.get("thinking"):
                        yield "thinking", message["thinking"]
                    if message.get("content"):
                        yield "text", message["content"]
                    if chunk.get("done"):
                        terminal = True
                        count, duration = chunk.get("eval_count"), chunk.get("eval_duration")
                        yield "stats", {
                            "tok_s": count / (duration / 1e9) if count and duration else None,
                            "prompt_tokens": chunk.get("prompt_eval_count"),
                            "eval_tokens": count,
                            # durate in nanosecondi nell'ultimo pezzo (documentazione di Ollama)
                            "total_ms": _millis(chunk.get("total_duration")),
                            "load_ms": _millis(chunk.get("load_duration")),
                            # «stop» = fine normale, «length» = fermata dal limite di lunghezza
                            "finish": chunk.get("done_reason"),
                        }
                        # Drain the normal terminating chunk to avoid resetting a
                        # persistent HTTP connection after Ollama's final event.
                        if not resp.chunked: return
                if not terminal and not self._stopped.is_set():
                    raise BackendError("Streaming Ollama interrotto senza evento finale.", "connection")
            except TimeoutError:
                if terminal: return
                raise friendly_error("timeout", model) from None
            except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError):
                if terminal: return
                raise BackendError(
                    "La connessione con Ollama si è interrotta durante la risposta.",
                    "connection") from None
        finally:
            if resp is not None: resp.close()
            conn.close()
            if self._conn is conn:
                self._conn = None
                self._response = None

    def stop(self):
        """Interrompe la generazione in corso (Ollama smette di calcolare)."""
        self._stopped.set()
        conn = self._conn
        sock = conn.sock if conn is not None else None
        if sock is None and self._response is not None:
            sock = getattr(getattr(getattr(self._response, 'fp', None), 'raw', None), '_sock', None)
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    @staticmethod
    def _error_text(body):
        text = body.decode("utf-8", errors="replace")
        try:
            return str(json.loads(text).get("error", text))
        except (ValueError, AttributeError):
            return text
