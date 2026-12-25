"""Registro provider e identità dei modelli. Ollama conserva il percorso nativo."""
from ..errors import ValidationError
from .ollama import OllamaClient, BackendError
from .compatible import CompatibleClient, MODEL, PRESETS


PROVIDERS = {"ollama": lambda config: OllamaClient(config["ollama_url"])}


def create_client(config, provider="ollama"):
    if provider in PRESETS:
        matches=[p for p in config["provider_profiles"] if p["provider"]==provider]
        if len(matches)==1: return CompatibleClient(matches[0])
        raise ValidationError("Seleziona un collegamento univoco.")
    if provider not in PROVIDERS:
        raise ValidationError("Provider non disponibile.")
    return PROVIDERS[provider](config)


def resolve(config, model, ollama_factory):
    if not model.startswith('!'): return ollama_factory(),model
    parts=model[1:].split(':',2)
    if len(parts)!=3 or not MODEL.fullmatch(parts[2]): raise BackendError('Identità modello non valida.')
    kind,pid,mid=parts
    for p in config['provider_profiles']:
        if (p['provider'],p['id'])==(kind,pid) and any(m['id']==mid for m in p['models']): return CompatibleClient(p),mid
    raise BackendError('Collegamento o modello non configurato. Nessun ripiego automatico.')
