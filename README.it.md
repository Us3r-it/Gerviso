<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="immagini/GV-scuro.svg">
    <img alt="Gerviso" src="immagini/GV-chiaro.svg" width="270">
  </picture>
</h1>

<p align="center"><strong>Linux · 1.0.1 · Interfaccia in italiano</strong><br>
Italiano · <a href="README.md" lang="en">English</a></p>

Gerviso è una chat per Linux che si apre nel browser. Puoi usare Ollama sul tuo computer o collegare un servizio esterno. Nella stessa finestra puoi fare domande sui tuoi documenti, leggere le fonti e modificare i file generati accanto alla conversazione.

## Installazione su Linux

[Requisiti di sistema e funzioni facoltative](REQUIREMENTS.md#italiano)

Se stai aggiornando Gerviso, crea prima un backup da **Impostazioni → Dati e privacy → Backup completo ZIP** e chiudi la versione precedente.

Scarica `Gerviso-1.0.1-Linux.zip` dalla sezione **Releases** di GitHub ed estrailo. Apri un terminale nella cartella che contiene `install.sh` ed esegui il comando senza `sudo`.

```sh
sh install.sh
```

Apri **Gerviso** dal menu delle applicazioni. La chat si apre nel browser senza mostrare il terminale.

## Come ottenere la prima risposta

Gerviso non include modelli. Scegli il percorso che fa per te.

- **Hai già Ollama e un modello.** Avvia Ollama, seleziona il modello nella chat e invia un messaggio.
- **Vuoi usare un modello locale per la prima volta.** Segui le [istruzioni di Ollama per Linux](https://ollama.com/download/linux). Con Ollama in esecuzione, fai clic su **Modelli** nella barra laterale di Gerviso. Nella sezione **Scarica un modello**, incolla il nome completo di un modello locale dal [catalogo di Ollama](https://ollama.com/library) e premi **Scarica**. Al termine seleziona il modello nella chat.
- **Usi un servizio esterno.** Apri **Impostazioni → Modelli e provider** e configura il collegamento. In questo caso Ollama è facoltativo.

Se Gerviso non trova Ollama, controlla che sia in esecuzione e verifica l’indirizzo in **Impostazioni → Modelli e provider**. Il valore predefinito è `http://localhost:11434`.

## Dalla conversazione a una pagina web

> Prepara una pagina HTML per un laboratorio di giardinaggio. Includi il programma della giornata e l’elenco dei materiali.

Apri il file HTML nella risposta. Puoi passare dall’anteprima al codice e chiedere modifiche senza perdere di vista la conversazione.

![Una conversazione in Gerviso con l’anteprima HTML aperta accanto alla chat](immagini/pannello.png)

Ora chiedi al modello di dividere la pagina in tre file. Puoi scaricare HTML, CSS e JavaScript separatamente o salvarli insieme in uno ZIP.

![Tema chiaro con tre file HTML, CSS e JavaScript e il pulsante per scaricarli insieme](immagini/file-chiaro.png)

*Schermate di Gerviso 1.0.1 con un profilo di esempio e risposte simulate. Il risultato dipende dal modello scelto.*

## Documenti, progetti e Web

- **Documenti.** Allega file con il pulsante **+**. Puoi scegliere le pagine di un PDF da leggere. Per estrarre il testo dai PDF serve `pdftotext`, incluso in `poppler-utils`.
- **Progetti.** Riunisci le conversazioni e le istruzioni in un progetto e aggiungi i documenti alla sua biblioteca. Puoi anche cercare tra i messaggi e aprire chat temporanee.
- **Web.** Attivalo per una ricerca o per leggere un indirizzo. Controlla le fonti nella risposta. Con Web spento, Gerviso può riutilizzare estratti già letti nella stessa conversazione.

## Come chiudere Gerviso

Se hai avviato Gerviso dall’icona, chiudi l’ultima scheda. Il server si ferma dopo circa cinque secondi. Per uscire subito da tutte le schede, scegli **Impostazioni → Dati e privacy → Esci da Gerviso** e conferma. Le risposte in corso si interrompono e le chat temporanee vanno perse.

## Prova facoltativa senza installazione

Per provare Gerviso senza aggiungere l’icona al menu, apri un terminale nella cartella estratta che contiene `avvia.sh` ed esegui il comando seguente.

```sh
sh avvia.sh --prova --desktop
```

Le chat e le impostazioni di prova rimangono in `prova-locale/` accanto al programma. Per riprenderle, ripeti lo stesso comando nella stessa cartella.

## Dati e servizi esterni

Il server di Gerviso ascolta su `127.0.0.1`. I modelli remoti possono ricevere la domanda, la cronologia selezionata e gli allegati. Le ricerche Web inviano richieste ai servizi scelti. Alcuni servizi possono avere un costo.

Conserva in privato i backup e la cartella di prova. Esegui JavaScript nell’anteprima solo se ti fidi del codice.

## Compatibilità e limiti conosciuti

Le prove su Linux hanno incluso Python 3.14.4, Chrome e Firefox. L’avvio nativo su Windows non è supportato.

- Nelle sessioni intense la memoria occupata dal server può aumentare.
- In Chrome un clic subito dopo l’attivazione di JavaScript può non raggiungere l’anteprima.
- Se il browser sospende tutte le schede per circa tre minuti, Gerviso può chiudersi.

[Guida completa](Documentazione/Guida.md) · [Note della versione 1.0.1](Documentazione/Versione-1.0.1.md)

## Licenza

Il codice di Gerviso è distribuito con [licenza MIT](LICENSE). Highlight.js mantiene la propria [licenza BSD a tre clausole](THIRD_PARTY_NOTICES.md).
