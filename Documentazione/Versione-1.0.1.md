# Gerviso 1.0.1 · Note di versione

25 dicembre 2026 · Linux

L’icona del menu apre Gerviso senza terminale. Il server tiene conto delle schede aperte e si ferma circa cinque secondi dopo la chiusura dell’ultima. Se il segnale di chiusura manca, attende circa tre minuti senza comunicazioni. Un browser che sospende tutte le schede per più di tre minuti può causare lo stesso effetto.

In **Impostazioni → Dati e privacy** il comando **Esci da Gerviso** richiede conferma e arresta il server per tutte le schede della stessa istanza. Resta disponibile l’avvio manuale con `sh avvia.sh`. Non cambia lo schema dei dati. La versione installata in precedenza rimane disponibile.

## Limiti conosciuti

- **Memoria.** Durante un collaudo intenso della RC9 dev10 con 1.950 invii e risposte simulate, la memoria del server è passata da circa 72 a 415 MiB. In una prova separata parte della memoria è risultata recuperabile. La causa non è stata isolata. La sessione di due ore è stata interrotta e la stabilità su più ore resta da verificare.
- **Anteprima.** In Chrome alcuni clic automatici subito dopo l’attivazione di JavaScript hanno raggiunto il riquadro esterno. Le prove con tastiera sono riuscite. Resta da verificare il caso con un mouse fisico.
- **Compatibilità.** Le verifiche precedenti hanno incluso Chrome, Firefox e modelli locali. Le finestre strette sono state provate al computer. Mancano verifiche su dispositivi fisici e con DeepSeek e altri servizi remoti reali.
