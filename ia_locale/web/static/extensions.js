'use strict';
/* Punto di estensione UI per RAG e ricerca. Nessun servizio è registrato o attivo
   nella 0.13: gli strumenti compaiono solo quando un'implementazione reale si registra.
   I gestori futuri dovranno dichiarare e rispettare il confine locale/remoto. */
const ExtensionTools = {
  entries: new Map(),
  register({id, label, action}) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(id) ||
        typeof label !== 'string' || !label.trim() || typeof action !== 'function') {
      throw new TypeError('Estensione non valida');
    }
    this.entries.set(id, {label, action});
    this.render();
  },
  unregister(id) { this.entries.delete(id); this.render(); },
  render() {
    const host = document.getElementById('extensionTools');
    if (!host) return;
    host.replaceChildren();
    for (const {label, action} of this.entries.values()) {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => { Workspace.closeTools(); action(); });
      host.append(button);
    }
    host.hidden = !this.entries.size;
  }
};
