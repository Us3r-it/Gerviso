"""Lettura dei documenti allegati: PDF (con poppler) e file di testo."""

import io
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from .context import estimate_tokens

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_CHARS = 3_000_000
PDF_TIMEOUT = 120
DEFAULT_QUESTION = ("Leggi il documento allegato e fammi un riassunto chiaro: punti principali, "
                    "scadenze, importi e cose da fare.")

TEXT_EXTENSIONS = {
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log", ".xml", ".html", ".htm", ".css",
    ".js", ".py", ".sh", ".sql", ".yaml", ".yml", ".ini", ".cfg", ".conf", ".toml", ".tex", ".rst",
    ".rtf", ".docx", ".odt", ".epub",
}


class DocumentError(Exception):
    """Errore già spiegato in italiano, pronto da mostrare all'utente."""


def extract(filename, data):
    """Legge un file. Restituisce {"name", "kind", "pages": [testo di ogni pagina]}."""
    name = Path(filename or "").name or "documento"
    if not data:
        raise DocumentError(f"«{name}» è vuoto.")
    if len(data) > MAX_FILE_BYTES:
        raise DocumentError(f"«{name}» è troppo grande (massimo 25 MB).")

    extension = Path(name).suffix.lower()
    if extension == ".pdf" or data[:5] == b"%PDF-":
        kind, pages = "pdf", _pdf_pages(name, data)
    elif extension == ".docx":
        kind, pages = "text", [_docx_text(name, data)]
    elif extension == ".odt":
        kind, pages = "text", [_odt_text(name, data)]
    elif extension == ".rtf":
        kind, pages = "text", [_rtf_text(data)]
    elif extension == ".epub":
        kind, pages = "text", [_epub_text(name, data)]
    elif extension in TEXT_EXTENSIONS or b"\x00" not in data[:8000]:
        kind, pages = "text", [_decode(data)]
    else:
        raise DocumentError(f"«{name}»: formato non supportato. Puoi allegare PDF, file di testo, DOCX, ODT, RTF ed EPUB.")

    pages = [_clean(page) for page in pages]
    if not any(page.strip() for page in pages):
        if kind == "pdf":
            raise DocumentError(
                f"«{name}» non contiene testo selezionabile: probabilmente è una scansione "
                "(un'immagine). Per ora non so leggere le scansioni.")
        raise DocumentError(f"«{name}» non contiene testo.")
    if sum(len(page) for page in pages) > MAX_CHARS:
        raise DocumentError(f"«{name}» è troppo lungo (oltre 3 milioni di caratteri).")
    return {"name": name, "kind": kind, "pages": pages}


def page_tokens(doc):
    """Stima dei token di ogni pagina (compresa l'intestazione «Pagina N» nei PDF)."""
    extra = 6 if doc["kind"] == "pdf" and len(doc["pages"]) > 1 else 0
    return [estimate_tokens(page) + extra for page in doc["pages"]]


def select_pages(doc, first=None, last=None):
    """Testo delle pagine da `first` a `last` (numerate da 1, estremi inclusi).

    Restituisce (testo, numero di pagine scelte)."""
    total = len(doc["pages"])
    first = max(1, min(int(first or 1), total))
    last = max(first, min(int(last or total), total))
    chosen = doc["pages"][first - 1:last]
    if doc["kind"] == "pdf" and total > 1:
        text = "\n\n".join(f"--- Pagina {first + i} ---\n{page.strip()}" for i, page in enumerate(chosen))
    else:
        text = "\n\n".join(page.strip() for page in chosen)
    return text, len(chosen)


def compose_prompt(message):
    """Contenuto di un messaggio dell'utente come lo vede il modello: documenti + testo."""
    docs = message.get("attachments") or []
    if not docs or "text" not in docs[0]:
        return message["content"]
    docs = [d for d in docs if not d.get("excluded") and not d.get("image_mime") and "text" in d]      # gli allegati esclusi restano fuori dal contesto
    if not docs:
        return message["content"]
    blocks = [f"[Documento allegato: {d['name']}]\n{d['text']}\n[Fine del documento]" for d in docs]
    return "\n\n".join(blocks) + "\n\n" + message["content"]


# ---- dettagli interni -----------------------------------------------------------------
def _pdf_pages(name, data):
    exe = shutil.which("pdftotext")
    if not exe:
        raise DocumentError("Per leggere i PDF serve il pacchetto poppler-utils.\n"
                            "Installalo con:  sudo apt install poppler-utils")
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "documento.pdf")
        with open(path, "wb") as handle:
            handle.write(data)
        try:
            result = subprocess.run([exe, "-layout", "-enc", "UTF-8", path, "-"],
                                    capture_output=True, timeout=PDF_TIMEOUT, check=False)
        except subprocess.TimeoutExpired:
            raise DocumentError(f"«{name}» ha richiesto troppo tempo per essere letto.") from None
    if result.returncode != 0:
        if b"password" in result.stderr.lower():
            raise DocumentError(f"«{name}» è protetto da password.")
        raise DocumentError(f"Non riesco a leggere «{name}»: il file sembra danneggiato.")
    pages = result.stdout.decode("utf-8", errors="replace").split("\f")
    if pages and not pages[-1].strip():
        pages.pop()                       # pdftotext chiude l'ultima pagina con un \f
    return pages or [""]




# Un file DOCX, ODT o EPUB è un archivio compresso: un file piccolo può contenere centinaia di megabyte di
# testo («bomba di decompressione») e riempire la memoria. Il testo che si accetta, una volta aperto, ha un
# tetto; la dimensione dichiarata dall'archivio non basta, quindi si conta quello che si legge davvero.
MAX_ARCHIVE_TEXT = 40 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 5000


def _too_big(name):
    return DocumentError(f"«{name}» una volta aperto è troppo grande (oltre {MAX_ARCHIVE_TEXT // 1048576} MB di "
                         "testo): non lo leggo, per non riempire la memoria del computer.")


def _open_archive(name, data, kind):
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise DocumentError(f"Non riesco a leggere «{name}»: file {kind} non valido.") from None
    if len(archive.infolist()) > MAX_ARCHIVE_MEMBERS:
        raise DocumentError(f"«{name}» contiene troppi file per essere un {kind} normale.")
    return archive


def _read_member(archive, member, name, budget):
    """Legge un file dentro l'archivio. `budget` è una lista con i byte ancora ammessi."""
    try:
        info = archive.getinfo(member)
    except KeyError:
        raise
    if info.file_size > budget[0]:
        raise _too_big(name)
    with archive.open(info) as handle:
        content = handle.read(budget[0] + 1)
    if len(content) > budget[0]:
        raise _too_big(name)
    budget[0] -= len(content)
    return content


def _parse_xml(xml, name, kind):
    if re.search(rb"<!ENTITY", xml):                 # definizioni di entità: servono solo ad attacchi
        raise DocumentError(f"Non riesco a leggere «{name}»: il file {kind} contiene definizioni non ammesse.")
    try:
        return ET.fromstring(xml)
    except ET.ParseError:
        raise DocumentError(f"Non riesco a leggere «{name}»: file {kind} danneggiato.") from None


def _docx_text(name, data):
    with _open_archive(name, data, "DOCX") as archive:
        try:
            xml = _read_member(archive, "word/document.xml", name, [MAX_ARCHIVE_TEXT])
        except KeyError:
            raise DocumentError(f"Non riesco a leggere «{name}»: file DOCX non valido.") from None
    root = _parse_xml(xml, name, "DOCX")
    paragraphs = []
    for paragraph in root.iter():
        if not paragraph.tag.endswith("}p"):
            continue
        text = "".join(node.text or "" for node in paragraph.iter() if node.tag.endswith("}t"))
        if text.strip():
            paragraphs.append(text)
    return "\n".join(paragraphs)


def _odt_text(name, data):
    with _open_archive(name, data, "ODT") as archive:
        try:
            xml = _read_member(archive, "content.xml", name, [MAX_ARCHIVE_TEXT])
        except KeyError:
            raise DocumentError(f"Non riesco a leggere «{name}»: file ODT non valido.") from None
    root = _parse_xml(xml, name, "ODT")
    paragraphs = []
    for node in root.iter():
        if node.tag.endswith("}p") or node.tag.endswith("}h"):
            text = _odt_paragraph(node)
            if text.strip():
                paragraphs.append(text)
    return "\n".join(paragraphs)


def _odt_paragraph(node):
    """Il testo di un paragrafo ODT: quello del paragrafo, dei suoi «span» e dei suoi segni speciali
    (<text:s/> = spazi ripetuti, <text:tab/>, <text:line-break/>)."""
    parts = [node.text or ""]
    for child in node:
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "s":
            count = next((v for k, v in child.attrib.items() if k.endswith("}c")), "1")
            parts.append(" " * (int(count) if count.isdigit() else 1))
        elif tag == "tab":
            parts.append("\t")
        elif tag == "line-break":
            parts.append("\n")
        else:
            parts.append(_odt_paragraph(child))
        parts.append(child.tail or "")
    return "".join(parts)


# ---- RTF -------------------------------------------------------------------------------
# Gruppi che non contengono testo del documento (tabelle dei font e dei colori, stili, intestazioni…).
_RTF_SKIP = {"fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "headerl", "headerr",
             "headerf", "footerl", "footerr", "footerf", "object", "themedata", "colorschememapping",
             "datastore", "latentstyles", "listtable", "listoverridetable", "rsidtbl", "generator",
             "xmlnstbl", "fldinst", "bkmkstart", "bkmkend"}
_RTF_SYMBOLS = {"emdash": "—", "endash": "–", "lquote": "‘", "rquote": "’", "ldblquote": "“",
                "rdblquote": "”", "bullet": "•", "emspace": " ", "enspace": " ", "qmspace": " "}
_RTF_WORD = re.compile(r"([a-zA-Z]+)(-?\d+)? ?")


def _rtf_text(data):
    """Testo di un file RTF: salta tabelle e stili, capisce le lettere accentate (\'e8) e l'unicode (\\u232?)."""
    if isinstance(data, str):
        data = data.encode("utf-8")
    try:
        raw = data.decode("utf-8") if max(data, default=0) > 127 else data.decode("latin-1")
    except UnicodeDecodeError:
        raw = data.decode("latin-1")
    codepage = "cp1252"
    found = re.search(r"\\ansicpg(\d+)", raw[:4000])
    if found:
        try:
            "x".encode(f"cp{found.group(1)}")
            codepage = f"cp{found.group(1)}"
        except LookupError:
            pass
    out, stack = [], []
    skip, uc, pending = False, 1, 0               # pending: caratteri di ripiego da saltare dopo \uN
    i, n = 0, len(raw)
    while i < n:
        c = raw[i]
        if c == "{":
            stack.append((skip, uc))
            i += 1
            if raw.startswith("\\*", i):
                skip = True
            elif raw.startswith("\\", i):
                word = _RTF_WORD.match(raw, i + 1)
                if word and word.group(1) in _RTF_SKIP:
                    skip = True
        elif c == "}":
            skip, uc = stack.pop() if stack else (False, 1)
            i += 1
        elif c == "\\":
            i += 1
            if i >= n:
                break
            d = raw[i]
            if d in "\\{}":
                if not skip:
                    if pending:
                        pending -= 1
                    else:
                        out.append(d)
                i += 1
            elif d == "'":
                hexa = raw[i + 1:i + 3]
                i += 3
                if not skip:
                    if pending:
                        pending -= 1
                    else:
                        try:
                            out.append(bytes([int(hexa, 16)]).decode(codepage, errors="replace"))
                        except ValueError:
                            pass
            elif d == "~":
                if not skip:
                    out.append(" ")
                i += 1
            elif d.isalpha():
                word = _RTF_WORD.match(raw, i)
                name, param = word.group(1), word.group(2)
                i = word.end()
                if name == "uc" and param is not None:
                    uc = int(param)
                elif name == "u" and param is not None:
                    if not skip:
                        code = int(param)
                        out.append(chr(code + 65536 if code < 0 else code))
                        pending = uc
                elif not skip:
                    if name in ("par", "line", "sect", "page"):
                        out.append("\n")
                    elif name in ("tab", "cell"):
                        out.append("\t")
                    elif name == "row":
                        out.append("\n")
                    elif name in _RTF_SYMBOLS:
                        out.append(_RTF_SYMBOLS[name])
            else:
                i += 1                              # altri simboli di controllo (\-, \_, \* …)
        elif c in "\r\n":
            i += 1
        else:
            if not skip:
                if pending:
                    pending -= 1
                else:
                    out.append(c)
            i += 1
    text = "".join(out)
    try:                                         # \uN per i caratteri fuori dal piano base arriva a coppie di metà
        text = text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    except UnicodeError:
        pass
    return text


def _epub_text(name, data):
    chunks, budget = [], [MAX_ARCHIVE_TEXT]
    with _open_archive(name, data, "EPUB") as archive:
        names = [n for n in archive.namelist() if n.lower().endswith((".xhtml", ".html", ".htm"))]
        for item in names:
            content = _read_member(archive, item, name, budget).decode("utf-8", errors="replace")
            content = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", content, flags=re.IGNORECASE | re.DOTALL)
            content = re.sub(r"<br\s*/?>", "\n", content, flags=re.IGNORECASE)
            content = re.sub(r"</p>|</div>|</li>", "\n", content, flags=re.IGNORECASE)
            content = re.sub(r"<[^>]+>", " ", content)
            content = re.sub(r"[ \t\r\f\v]+", " ", content)               # gli a capo dei paragrafi si tengono
            content = "\n".join(line.strip() for line in content.split("\n") if line.strip())
            if content:
                chunks.append(content)
    return "\n\n".join(chunks)


def _decode(data):
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _clean(text):
    """Toglie caratteri inutili che sprecano contesto (spazi in eccesso, righe vuote)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    lines = [re.sub(r"[ \t]{3,}", "  ", line).rstrip() for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip("\n")
