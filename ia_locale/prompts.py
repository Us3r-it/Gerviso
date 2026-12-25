"""Libreria dei prompt: richieste già pronte da inserire nella casella di scrittura.

Regole di validazione e insieme iniziale. Un prompt non viene mandato da solo: si inserisce nella
casella (digitando «/»), così si può completare prima di inviare.
"""
from .errors import ValidationError

CATEGORIES = ("Programmazione", "Scrittura", "Studio", "Analisi", "Altro")
MAX_TITLE = 80
MAX_TEXT = 4000
MAX_PROMPTS = 300

# I 21 prompt d'esempio che la versione 0.11 inseriva da sola. Dalla 0.12 la libreria parte vuota: questo
# elenco serve soltanto alla migrazione che toglie gli esempi a chi li ha già, ma SOLO se sono ancora
# intatti (mai usati, non preferiti, categoria e testo identici). (titolo, categoria, testo)
SAMPLES_0_11 = [
    ("Spiega questo codice", "Programmazione",
     "Spiega in parole semplici cosa fa questo codice, passo dopo passo:\n\n"),
    ("Trova l’errore", "Programmazione",
     "Trova l’errore in questo codice e spiegami come correggerlo. Mostra poi la versione corretta:\n\n"),
    ("Rivedi il codice", "Programmazione",
     "Fai una revisione di questo codice: segnala errori, casi non gestiti e punti poco chiari, "
     "in ordine di importanza. Non riscriverlo tutto:\n\n"),
    ("Scrivi dei test", "Programmazione",
     "Scrivi dei test automatici per questo codice, compresi i casi limite:\n\n"),
    ("Semplifica il codice", "Programmazione",
     "Semplifica questo codice senza cambiarne il comportamento e spiegami cosa hai cambiato:\n\n"),
    ("Spiega un errore", "Programmazione",
     "Spiegami questo messaggio di errore: qual è la causa più probabile e come si risolve?\n\n"),
    ("Riscrivi più chiaro", "Scrittura",
     "Riscrivi questo testo in modo più chiaro e scorrevole, mantenendo il significato:\n\n"),
    ("Email formale", "Scrittura",
     "Scrivi una email formale e cortese a partire da questi appunti:\n\n"),
    ("Correggi il testo", "Scrittura",
     "Correggi ortografia, grammatica e punteggiatura di questo testo, senza cambiarne lo stile:\n\n"),
    ("Accorcia il testo", "Scrittura",
     "Accorcia questo testo a circa la metà, tenendo le informazioni importanti:\n\n"),
    ("Cinque titoli", "Scrittura",
     "Proponi cinque titoli possibili per questo testo:\n\n"),
    ("Spiegami semplice", "Studio",
     "Spiegami in modo semplice, con un esempio concreto, questo argomento:\n\n"),
    ("Riassunto per studiare", "Studio",
     "Riassumi questo testo per studiarlo: punti principali, parole chiave e definizioni:\n\n"),
    ("Fammi un quiz", "Studio",
     "Preparami cinque domande per verificare se ho capito questo argomento. "
     "Poi correggi le mie risposte:\n\n"),
    ("Schema a punti", "Studio",
     "Trasforma questo testo in uno schema a punti, con i concetti principali e quelli collegati:\n\n"),
    ("Differenze tra due concetti", "Studio",
     "Spiegami le differenze tra questi due concetti, con una piccola tabella:\n\n"),
    ("Punti di forza e di debolezza", "Analisi",
     "Analizza questo testo o questa idea: elenca punti di forza, punti deboli e rischi:\n\n"),
    ("Estrai i dati chiave", "Analisi",
     "Estrai da questo testo date, importi, nomi e scadenze e mettili in una tabella:\n\n"),
    ("Pro e contro", "Analisi",
     "Elenca pro e contro di questa scelta e dimmi cosa conviene valutare prima di decidere:\n\n"),
    ("Confronta due testi", "Analisi",
     "Confronta questi due testi: cosa dicono di uguale, cosa di diverso e cosa manca in ciascuno:\n\n"),
    ("Cosa non è chiaro", "Analisi",
     "Cosa manca o non è chiaro in questo testo? Elenca le domande che farei all’autore:\n\n"),
]


def clean_prompt(title, text, category):
    """Controlla un prompt e lo restituisce (titolo, testo, categoria). ValueError se non va bene."""
    title = " ".join(str(title or "").split())
    text = str(text or "").replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    if not title:
        raise ValidationError("Il prompt ha bisogno di un titolo.")
    if len(title) > MAX_TITLE:
        raise ValidationError(f"Il titolo è troppo lungo (massimo {MAX_TITLE} caratteri).")
    if not text.strip():
        raise ValidationError("Il testo del prompt non può essere vuoto.")
    if len(text) > MAX_TEXT:
        raise ValidationError(f"Il testo è troppo lungo (massimo {MAX_TEXT} caratteri).")
    category = category or "Altro"
    if category not in CATEGORIES:
        raise ValidationError("La categoria deve essere una tra: " + ", ".join(CATEGORIES) + ".")
    return title, text, category
