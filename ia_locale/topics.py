"""Recognize short Italian references without passing private history to Web."""
import re

_REFERENCE = re.compile(
    r'\b(?:quest[oa] (?:argomento|tema|personaggio|punto)|su[oaie]|suoi|di lui|di lei|parlamene|approfondiscilo)\b',re.I)
_SUBJECT = re.compile(
    r'^\s*(?:(?:ora|invece|adesso|e|puoi)\s+)*(?:(?:parlami|raccontami)\s+di\s+|'
    r'chi (?:è|era)\s+|(?:cerca|spiegami|descrivi)\s+(?:informazioni su\s+)?)'
    r'(.+?)(?:\s+e|,)\s+(?:(?:il|la|i|le|del|della|dei|delle|sul|sulla|sui|sulle)\s+)?(?:su[oaie]|suoi)\b', re.I)
_COMPARE = re.compile(r'^\s*(?:confrontalo|confrontala|paragonalo|paragonala)\s+con\s+(.+)',re.I)


def named_subject(question):
    match = _SUBJECT.match(question)
    return match.group(1).strip() if match else ''


def comparison_target(question):
    match = _COMPARE.match(question)
    return match.group(1).strip(' ?!.') if match else ''


def follows_topic(question):
    return not named_subject(question) and bool(
        _REFERENCE.search(question) or comparison_target(question) or
        re.fullmatch(r'(?i)\s*(?:puoi )?approfondisci(?: ancora| meglio)?[?.! ]*', question))
