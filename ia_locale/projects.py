"""Validazione e configurazione dei progetti, senza dipendenze esterne."""
from .errors import ValidationError
from .config import Config

COLORS = ('#39ac7e','#638bd9','#a084d0','#d9a14d','#d17171','#8d959f','#d48ab9','#50a9b5')
ICONS = ('folder','code','book','briefcase','lightbulb','study','flask','palette','globe','cpu','file','terminal')
PARAMETERS = ('num_ctx','temperature','top_p','repeat_penalty','max_tokens','think')
MODES = ('isolated','combined','disabled')
DEFAULT = dict(name='', color=COLORS[0], icon='folder', instructions='', model='', parameters={}, memory_mode='isolated', rag_enabled=True)


def validate(values):
    if not isinstance(values, dict) or set(values)-set(DEFAULT):
        raise ValidationError('Configurazione progetto non valida.')
    p = {**DEFAULT, **values}
    if type(p["rag_enabled"]) is not bool: raise ValidationError("RAG non valido.")
    for key, limit in [('name',80),('instructions',12000),('model',220)]:
        if not isinstance(p[key], str) or len(p[key])>limit or '\x00' in p[key]:
            raise ValidationError(f'Campo {key} non valido (massimo {limit} caratteri).')
        p[key] = p[key].strip()
    if not p['name']: raise ValidationError('Il nome del progetto è obbligatorio.')
    if p['color'] not in COLORS or p['icon'] not in ICONS or p['memory_mode'] not in MODES:
        raise ValidationError('Colore, icona o modalità memoria non validi.')
    if not isinstance(p['parameters'],dict) or set(p['parameters'])-set(PARAMETERS):
        raise ValidationError('Parametri progetto non validi.')
    if any(type(v) is bool for v in p['parameters'].values()): raise ValidationError('Parametro non valido.')
    p['parameters'] = {k:Config._coerce(k,v) for k,v in p['parameters'].items()}
    return p
