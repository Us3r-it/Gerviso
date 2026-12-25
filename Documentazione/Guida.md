# Guida a Gerviso 1.0.1

## Preparazione

Usa Linux con Python 3, SQLite per Python e un browser. Il collaudo di riferimento è stato eseguito con Python 3.14.4. Per leggere il testo dei PDF serve anche `pdftotext`, incluso in `poppler-utils`. Le immagini di pagine scansionate possono richiedere un riconoscimento del testo separato.

Per usare un modello locale, avvia Ollama con un modello già presente sul computer. Gerviso cerca Ollama all’indirizzo predefinito `http://localhost:11434`. Puoi cambiare indirizzo, modello e servizio in **Impostazioni → Modelli e provider**. Se l’elenco è vuoto, verifica che Ollama sia avviato e che il modello sia disponibile.

## Installare Gerviso per il proprio utente

Se hai già Gerviso, crea un backup e chiudi il programma. Estrai lo ZIP, entra nella cartella che contiene `install.sh` ed esegui `sh install.sh` senza sudo. L'installazione copia il programma in `~/.local/share/gerviso/1.0.1` e crea o aggiorna `~/.local/share/applications/ia-locale.desktop`. Se hai impostato `XDG_DATA_HOME`, la sua cartella sostituisce `~/.local/share`.

Se viene sostituito un collegamento diverso, lo script salva la copia precedente nella cartella `gerviso` e ne mostra il percorso. Puoi ripetere l'installazione della stessa copia. Se la cartella della versione contiene un programma diverso, lo script si ferma.

Cerca **Gerviso** nel menu delle applicazioni per avviarlo con il profilo abituale. L'installazione non avvia il programma, non trasferisce dati di prova e non scarica modelli. Per provare Gerviso separatamente puoi usare direttamente la cartella estratta.

## Avvio e chiusura

Dal menu delle applicazioni Gerviso apre il browser senza terminale. Se la vecchia versione è ancora in esecuzione, termina la sessione precedente con Ctrl+C nel suo terminale prima di riaprire dal menu.

- Chiudi l’ultima scheda di Gerviso per arrestare il server dopo circa cinque secondi. Ricaricare la pagina, passare a un’altra scheda o ridurre la finestra non invia un comando di uscita.
- Per fermare subito il server in tutte le schede, apri **Impostazioni → Dati e privacy → Esci da Gerviso** e conferma. Potrai chiudere le schede rimaste aperte. Le generazioni si interrompono, le bozze non salvate e le chat temporanee vanno perse. Ollama rimane indipendente.
- Se il browser non comunica la chiusura, il server attende fino a circa tre minuti dall’ultimo segnale. Una scheda congelata dal browser per tutto questo periodo può essere considerata chiusa.

Per l’avvio manuale apri un terminale nella cartella che contiene `avvia.sh`.

- Con `sh avvia.sh --desktop` puoi provare la chiusura automatica anche dal terminale. Puoi aggiungere `--prova` per separare i dati.

- Con `sh avvia.sh --prova` le preferenze e le conversazioni sono salvate in `prova-locale` nella stessa cartella del programma. Per ritrovarle riavvia la stessa copia con la stessa opzione.
- Con `sh avvia.sh` Gerviso usa le cartelle personali di Linux. Di norma le preferenze sono in `~/.config/ia_locale/` e l’archivio in `~/.local/share/ia_locale/`. Se hai personalizzato i percorsi XDG, valgono le tue impostazioni.
- Senza `--desktop` la chiusura della scheda lascia il programma in esecuzione. Per fermarlo premi **Ctrl+C** nel terminale o usa il comando di uscita nelle impostazioni.

Il server ascolta su `127.0.0.1`. Se il browser non si apre, usa l’indirizzo mostrato nel terminale. Se Gerviso segnala un’istanza già aperta, chiudi quella precedente prima di cambiare versione.

## Conversazioni e file

Seleziona un modello e apri una nuova chat. Usa il pulsante **+** per allegare documenti. Se un file non è supportato, controlla il messaggio nel compositore. Per raccogliere chat e documenti sullo stesso argomento puoi usare un progetto e la sua biblioteca.

Per rivedere il codice generato apri la scheda del file. Abilita JavaScript nell’anteprima soltanto per contenuti fidati. Se un clic immediato in Chrome sembra non avere effetto, controlla il risultato prima di ripetere l’azione.

Con **Ctrl+,** apri le impostazioni. Con **Ctrl+F** al loro interno puoi cercare un’opzione. In **Profilo** puoi cambiare nome e immagine. In **Aspetto** puoi scegliere il tema.

## Web e dati personali

Quando cambi lo stato di Web, attendi il salvataggio prima dell’invio. Se la bozza rimane nel campo, controlla lo stato e inviala di nuovo. Con Web spento possono riapparire estratti pertinenti già acquisiti nella stessa chat. Il testo della domanda, compresi gli indirizzi, raggiunge il modello selezionato.

La modalità di prova separa i dati di Gerviso. Il browser, i download, Ollama e i servizi configurati restano quelli del computer. Un servizio remoto può ricevere il contesto scelto, compresi gli allegati, e comportare costi.

## Aggiornamento e backup

Prima di aprire i dati abituali con una versione nuova, dalla versione precedente scegli **Impostazioni → Dati e privacy → Backup completo ZIP (documenti inclusi)**. Conserva il file in privato. Le chat temporanee sono escluse. Chiudi la vecchia istanza, estrai il nuovo programma in una cartella separata e verifica l’avvio con `sh avvia.sh --prova`. Per usare il profilo abituale chiudi la prova e usa `sh avvia.sh`.

### Verificare un backup senza sovrascrivere i dati

1. Estrai una seconda copia pulita del programma in una cartella privata.
2. A server fermo crea al suo interno le cartelle `prova-locale/config/ia_locale` e `prova-locale/data/ia_locale`.
3. Dal backup copia `config.json` nella prima e `ia_locale.db` nella seconda.
4. Avvia la seconda copia con `sh avvia.sh --prova`. Verifica preferenze, chat, allegati e documenti.

Condividi soltanto lo ZIP originale del programma. Una cartella già utilizzata può contenere dati personali.
