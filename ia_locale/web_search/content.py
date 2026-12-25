"""Recognise readable HTML text and distinguish it from page/video descriptions."""
import re
from html import unescape
from urllib.parse import urlsplit


def video_page(url):
    p = urlsplit(url)
    host = (p.hostname or '').lower().removeprefix('www.')
    if host == 'youtu.be':
        return bool(p.path.strip('/'))
    if host in ('youtube.com', 'm.youtube.com', 'youtube-nocookie.com'):
        return p.path == '/watch' or p.path.startswith(('/shorts/', '/embed/', '/live/'))
    return host in ('vimeo.com', 'player.vimeo.com') and p.path.rstrip('/').split('/')[-1].isdigit()


# Footers often concatenate adjacent links without any spaces. Remove a line
# only if these labels account for the entire line, keeping prose about privacy.
_UI_LABEL = re.compile(
    r'terms of service|terms of use|terms|termini (?:di servizio|di utilizzo)|termini|'
    r'privacy policy|privacy|norme e sicurezza|policy\s*&\s*safety|'
    r'how youtube works|come funziona youtube|test new features|prova (?:le )?nuove funzionalità|'
    r'nfl sunday ticket|google llc|all rights reserved|tutti i diritti riservati|'
    r'about|informazioni|press|stampa|copyright|contact us|contattaci|'
    r'creators?|advertise|pubblicità|developers?|sviluppatori|'
    r'accetta tutti(?: i cookie)?|rifiuta tutti(?: i cookie)?|accetta tutto|rifiuta tutto|'
    r'accept all(?: cookies)?|reject all(?: cookies)?|manage cookies|gestisci (?:i )?cookie|'
    r'sign in|log in|accedi|registrati|iscriviti|subscribe|'
    r'watch (?:later|now|on youtube)|guarda (?:più tardi|ora|su youtube)|'
    r'share|condividi|skip navigation|salta navigazione', re.I)
_GENERIC_VIDEO = re.compile(
    r'^(?:enjoy the videos and music you love[, ]+upload original content|'
    r'share your videos with friends, family, and the world|'
    r'condividi i tuoi video con amici,? familiari e il mondo)', re.I)
_JS_NOTICE = re.compile(
    r'(?:please |you (?:need to|must) )?enable javascript(?: and cookies)?'
    r'(?: to (?:continue|run this app|view (?:this|the) (?:page|site)))?[.!]?|'
    r'(?:abilita|attiva) javascript(?: per continuare)?[.!]?|'
    r'(?:loading|caricamento(?: in corso)?|please wait|just a moment|attendere)[. …!]*', re.I)
_PLATFORM_NOTICE = re.compile(
    r'terms of service|termini (?:di servizio|di utilizzo)|privacy|cookies?\b|'
    r'how youtube works|come funziona youtube|before you continue|prima di continuare|'
    r'copyright|creators?\s*(?:advertise|pubblicità)|sign in to youtube', re.I)


def clean_line(line):
    line = line.strip()
    if not line or len(line) > 1200:
        return line
    if _GENERIC_VIDEO.match(line) or _JS_NOTICE.fullmatch(line):
        return ''
    if _UI_LABEL.match(line.lstrip('©0123456789 ·|-')):
        rest = _UI_LABEL.sub('', line)
        if not re.search(r'[^\W\d_]', rest):
            return ''
    return line


def useful_text(text, title):
    """A heading alone is not an excerpt."""
    if not text:
        return False
    if len(text) > 4000:
        return True
    plain = ' '.join(text.split()).casefold()
    heading = ' '.join(title.split()).casefold()
    if plain == heading:
        return False
    return bool(plain)


def video_text(text, title, terms):
    heading = title.casefold().removesuffix(' - youtube').strip()
    topic = terms | set(re.findall(r'[^\W\d_]{3,}', heading))
    topic = {t for t in topic if len(t) >= 4} - {'youtube','video','vimeo','della','delle','come','with','this','that','from'}
    lines = []
    for line in text.splitlines():
        line = clean_line(line)
        rest = line.casefold()
        if heading:
            rest = rest.replace(heading, ' ')
        if not clean_line(rest.strip(' -–—|')):
            continue
        if _PLATFORM_NOTICE.search(rest):
            extra = _UI_LABEL.sub(' ', rest)
            if not topic.intersection(re.findall(r'\w+', extra)):
                continue
        if useful_text(line, title) and rest.strip() not in ('youtube','vimeo','- youtube'):
            lines.append(line)
    return '\n'.join(lines)


def summary_text(value, title, *, video=False):
    # Search APIs sometimes wrap matches in <b> or <span> tags.
    value = unescape(re.sub(r'</?(?:b|em|strong|span|mark)\b[^>]*>', '', value, flags=re.I))
    text = '\n'.join(filter(None, (clean_line(line) for line in value.splitlines())))
    if video:
        text = video_text(text, title, set())
    return text if useful_text(text, title) else ''
