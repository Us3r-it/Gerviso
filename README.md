<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="immagini/GV-scuro.svg">
    <img alt="Gerviso" src="immagini/GV-chiaro.svg" width="270">
  </picture>
</h1>

<p align="center"><strong>Linux · 1.0.1 · Italian interface</strong><br>
<a href="README.it.md" lang="it">Italiano</a> · English</p>

Gerviso is a Linux chat app that opens in your browser. You can run Ollama on your computer or connect to a remote service. Ask questions about your documents, check sources and edit generated files alongside the conversation.

## Install on Linux

[System requirements and optional features](REQUIREMENTS.md#english)

If you’re upgrading, first create a backup under **Impostazioni → Dati e privacy → Backup completo ZIP** (Settings → Data and privacy → Full ZIP backup) and close the previous version.

Download `Gerviso-1.0.1-Linux.zip` from **Releases** on GitHub and extract it. Open a terminal in the folder containing `install.sh` and run the following command without `sudo`.

```sh
sh install.sh
```

Open **Gerviso** from the applications menu. The chat opens in your browser without a terminal window.

## Get your first reply

Gerviso does not include models. Choose the option that fits your setup.

- **You already have Ollama and a model.** Start Ollama, select the model in the chat and send a message.
- **This is your first local model.** Follow the [Ollama instructions for Linux](https://ollama.com/download/linux). With Ollama running, click **Modelli** (Models) in the Gerviso sidebar. Under **Scarica un modello** (Download a model), paste the full name of a local model from the [Ollama library](https://ollama.com/library) and click **Scarica** (Download). When the download finishes, select the model in the chat.
- **You use a remote service.** Configure the connection under **Impostazioni → Modelli e provider** (Settings → Models and providers). In this case, Ollama is optional.

If Gerviso can’t find Ollama, check that it’s running and verify the address under **Impostazioni → Modelli e provider**. The default is `http://localhost:11434`.

## From a conversation to a web page

> Create an HTML page for a gardening workshop. Include a schedule for the day and a list of materials.

Open the HTML file in the reply. Switch between the preview and the code, then ask for changes while keeping the conversation in view.

![A Gerviso conversation with an HTML preview open beside it](immagini/pannello.png)

Now ask the model to split the page into three files. You can download the HTML, CSS and JavaScript individually or save them together as a ZIP.

![Gerviso in light mode with individual HTML, CSS and JavaScript downloads and a ZIP option](immagini/file-chiaro.png)

*Screenshots from Gerviso 1.0.1 with a sample profile and simulated replies. Results depend on the model you choose.*

## Documents, projects and Web

- **Documents.** Attach files with the **+** button. You can choose which PDF pages to read. PDF text extraction requires `pdftotext` from `poppler-utils`.
- **Projects.** Group chats, instructions and a document library in a project. You can also search your messages and start temporary chats.
- **Web.** Turn it on to search or read a URL. Check the sources in the reply. With Web off, Gerviso can reuse excerpts already retrieved in the same conversation.

## Quit Gerviso

If you launched Gerviso from the menu, close the last tab. The server stops after about five seconds. To quit immediately across all tabs, choose **Impostazioni → Dati e privacy → Esci da Gerviso** (Settings → Data and privacy → Quit Gerviso) and confirm. This interrupts active replies and discards temporary chats.

## Optional trial without installation

To try Gerviso without adding a menu icon, open a terminal in the extracted folder containing `avvia.sh` and run the following command.

```sh
sh avvia.sh --prova --desktop
```

Trial settings and chats stay in `prova-locale/` next to the app. To resume, run the same command in the same folder.

## Your data and external services

The Gerviso server listens on `127.0.0.1`. Remote models may receive your prompt, selected conversation history and attachments. Web searches send requests to the services you choose. Some services may charge fees.

Keep backups and your trial folder private. Only run JavaScript in the preview if you trust the code.

## Compatibility and known limitations

Linux testing included Python 3.14.4, Chrome and Firefox. Native Windows startup is unsupported.

- Server memory use can increase during heavy sessions.
- In Chrome, a click immediately after enabling JavaScript may miss the preview.
- If the browser suspends every tab for about three minutes, Gerviso may shut down.

[Full guide in Italian](Documentazione/Guida.md) · [1.0.1 release notes in Italian](Documentazione/Versione-1.0.1.md)

## License

Gerviso’s code is distributed under the [MIT License](LICENSE). Highlight.js retains its [BSD 3-Clause License](THIRD_PARTY_NOTICES.md).
