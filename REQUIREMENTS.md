# Gerviso 1.0.1

[Italiano](#italiano) · [English](#english)

## Italiano

### Per avviare Gerviso

- Linux con ambiente grafico e shell `sh`.
- Python 3 con il modulo `sqlite3`. Alcune funzioni del codice richiedono almeno Python 3.9. La versione provata è la 3.14.4.
- Un browser con JavaScript attivo. I test sono stati eseguiti con Firefox e Chrome.

Gerviso usa solo la libreria standard di Python. Non occorre installare pacchetti con `pip`.

### Per ricevere risposte

Il pacchetto non include modelli. Scegli una delle due opzioni.

- **Sul computer** — [Ollama per Linux](https://ollama.com/download/linux) in esecuzione e un modello scaricato. La memoria e lo spazio necessari dipendono dal modello.
- **Con un servizio esterno** — Connessione a Internet, indirizzo di un servizio compatibile con le API di OpenAI e chiave API se richiesta dal servizio.

### Funzioni facoltative

- **Lettura dei PDF** — Per estrarre il testo serve `pdftotext`, incluso nel pacchetto `poppler-utils` su Debian e Ubuntu. I PDF composti da sole immagini possono richiedere il riconoscimento del testo (OCR).
- **Ricerca sul Web e download dei modelli** — Serve una connessione a Internet.

[Torna alla guida](README.it.md)

## English

### To run Gerviso

- Linux with a graphical desktop and the `sh` shell.
- Python 3 with the `sqlite3` module. Some features require at least Python 3.9. Testing used Python 3.14.4.
- A browser with JavaScript enabled. Testing covered Firefox and Chrome.

Gerviso uses only the Python standard library. No packages need to be installed with `pip`.

### To get replies

The package does not include models. Choose one of the following options.

- **On your computer** — Run [Ollama for Linux](https://ollama.com/download/linux) with a downloaded model. Memory and storage requirements depend on the model.
- **With a remote service** — You need an internet connection, an OpenAI-compatible API endpoint and an API key if the service requires one.

### Optional features

- **PDF reading** — Text extraction requires `pdftotext`, included in the `poppler-utils` package on Debian and Ubuntu. Image-only PDFs may require optical character recognition (OCR).
- **Web search and model downloads** — An internet connection is required.

[Back to the guide](README.md)
