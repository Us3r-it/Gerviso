"""Esportazione di una conversazione in Markdown."""

import re
from datetime import datetime

ROLE_TITLES = {"user": "Tu", "assistant": "AI"}


def export_markdown(conversation, messages, persona_name=None, web_extracts=False):
    created = datetime.fromtimestamp(conversation["created_at"]).strftime("%d/%m/%Y %H:%M")
    lines = [f"# {conversation['title']}", ""]
    meta = [f"Data: {created}"]
    if conversation.get("model"):
        meta.append(f"Modello: {conversation['model']}")
    if persona_name:
        meta.append(f"Persona: {persona_name}")
    lines.append(" · ".join(meta))
    lines.append("")
    for message in messages:
        title = ROLE_TITLES.get(message["role"])
        if title is None:
            continue
        lines += [f"## {title}", ""]
        names = [d["name"] for d in message.get("attachments") or []]
        if names:
            lines += ["Allegati: " + ", ".join(names), ""]
        lines += [message["content"].strip(), ""]
        web=message.get('web',{})
        if web:
            if web.get('tool'): lines += ['Strumento: '+web['tool'], '']
            if web.get('steps'):
                lines += ['Passaggi Deep Research:', *[f"- {step['status']}: {step['query']}" for step in web['steps']], '']
            lines += ['Fonti web fornite al modello:', '']
            for source in web.get('sources',[]):
                lines += [f"- [{source['id']}] {source['title']} — {source['url']} ({source['kind']}, {source['consulted']})"]
                if web_extracts: lines += ['', *('> '+line for line in source['excerpt'].splitlines()),'']
            lines.append('')
        retrieved=message.get('rag',{})
        if retrieved.get('rag_sources'):
            lines += ['Fonti fornite al modello:', '']
            for source in retrieved['rag_sources']:
                where=f", pagina {source['page']}" if source.get('page') else ''
                available='' if source.get('available') else ' (non più disponibile)'
                # Plain text metadata; the Markdown export does not embed the original or excerpt.
                name=source['name'].replace('\n',' ')
                lines.append(f"- [RAG {source['number']}] {name}{where}, blocco {source['ordinal']}, revisione {source['revision']}{available}")
            lines.append('')
        if retrieved.get('invalid_refs'):
            lines += ['Riferimenti non validi: '+', '.join(map(str,retrieved['invalid_refs'])), '']
    return "\n".join(lines)


def suggested_filename(title):
    slug = re.sub(r"[^\w\-]+", "-", title.strip().lower(), flags=re.UNICODE).strip("-")
    return (slug[:50] or "conversazione") + ".md"
