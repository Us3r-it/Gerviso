'use strict';
/* Gerviso — interactions.js */
const Sel = {
  // C'è del testo selezionato dentro `root`?
  any(root) {
    const s = window.getSelection();
    return !!(s && s.rangeCount && !s.isCollapsed && root && root.contains(s.anchorNode));
  },

  // L'utente ha del testo selezionato dentro `el`? Allora non lo ridisegno: perderebbe la selezione.
  holds(el) {
    const s = window.getSelection();
    return !!(s && s.rangeCount && !s.isCollapsed && el.contains(s.anchorNode) && el.contains(s.focusNode));
  },
  // Salva la selezione come (numero del messaggio, caratteri dall'inizio): sopravvive a un ridisegno completo
  save(root) {
    const s = window.getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return null;
    const msgs = [...root.querySelectorAll('.message')];
    const a = this.point(msgs, s.anchorNode, s.anchorOffset), f = this.point(msgs, s.focusNode, s.focusOffset);
    return a && f ? {a, f} : null;
  },
  // Si conta dall'inizio del testo del messaggio, non da quello dell'intero riquadro: durante la
  // scrittura l'intestazione non ha ancora l'orario e le posizioni si sposterebbero.
  // Un estremo fuori dal testo (il triplo clic arriva fino all'inizio del blocco dopo) si ricorda come
  // «prima» o «dopo» il testo, così il ripristino non allarga la selezione.
  point(msgs, node, offset) {
    const msg = msgs.find(m => m.contains(node));
    const body = msg && msg.querySelector('.msg-body');
    if (!body) return null;
    const i = msgs.indexOf(msg);
    if (!body.contains(node)) {
      return {i, w: body.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING ? 'after' : 'before'};
    }
    const r = document.createRange();
    r.selectNodeContents(body); r.setEnd(node, offset);
    return {i, w: 'in', n: r.toString().length};
  },
  restore(root, saved) {
    if (!saved) return;
    const msgs = [...root.querySelectorAll('.message')];
    const a = this.locate(msgs, saved.a), f = this.locate(msgs, saved.f);
    if (!a || !f) return;
    // Conserva anche le selezioni fatte da destra verso sinistra.
    window.getSelection().setBaseAndExtent(a.node, a.offset, f.node, f.offset);
  },
  locate(msgs, p) {
    const msg = msgs[p.i], body = msg && msg.querySelector('.msg-body');
    if (!body) return null;
    const index = el => [...el.parentNode.childNodes].indexOf(el);
    if (p.w === 'before') return {node: msg.parentNode, offset: index(msg)};         // prima del riquadro
    if (p.w === 'after') return {node: body.parentNode, offset: index(body) + 1};    // subito dopo il testo
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let left = p.n, node;
    while ((node = walker.nextNode())) {
      if (left <= node.length) return {node, offset: left};
      left -= node.length;
    }
    return null;
  }
};

const CtxMenu = {
  el: null,

  init() {
    document.addEventListener('contextmenu', e => this.open(e));
    document.addEventListener('mousedown', e => { if (this.el && !this.el.contains(e.target)) this.close(); }, true);
    document.addEventListener('keydown', e => {
      if (this.el && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.close(); }
    }, true);
    window.addEventListener('blur', () => this.close());
    window.addEventListener('resize', () => this.close());
    document.addEventListener('scroll', () => this.close(), true);
  },

  close() { if (this.el) { this.el.remove(); this.el = null; } },

  // Il menu nostro compare solo sui messaggi della chat. Nei campi di testo e altrove resta quello del browser
  // (con il correttore ortografico e le sue voci).
  open(e) {
    this.close();
    if (e.target.closest('textarea,input,[contenteditable=true]')) return;
    const msg = e.target.closest('.message');
    if (!msg) return;
    e.preventDefault();
    const items = [];
    const s = window.getSelection();
    const text = s && s.rangeCount && msg.contains(s.anchorNode) ? s.toString() : '';
    items.push(
      {label: 'Copia', off: !text, run: () => Utils.copy(text).then(() => Toast.show('Copiato', 'success'))},
      {label: 'Copia messaggio', run: () => Chats.copyMessage(msg)},
      {label: 'Seleziona il messaggio', run: () => {
        const r = document.createRange();
        r.selectNodeContents(msg.querySelector('.msg-body') || msg);
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      }});
    const menu = document.createElement('div');
    menu.className = 'chat-menu-popup ctx-menu';
    menu.onmousedown = ev => ev.preventDefault();         // il clic sul menu non deve togliere la selezione
    items.forEach(it => {
      const b = document.createElement('button');
      b.textContent = it.label; b.disabled = !!it.off;
      b.onclick = () => { this.close(); it.run(); };
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - w - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - h - 4)) + 'px';
    this.el = menu;
  }
};

const Modals = {
  stack: [],

  get top() { return this.stack.at(-1)?.element; },

  sync() {
    const top = this.top;
    for (const element of document.querySelectorAll('#chatApp, .modal-overlay, .cmd-overlay, .settings-page')) {
      element.inert = !!top && element !== top;
    }
  },

  open(id, initial) {
    const element = document.getElementById(id);
    if (this.stack.some(entry => entry.element === element)) return;
    const origin = document.activeElement;
    this.stack.push({element, origin});
    if (id !== 'settingsModal') element.style.zIndex = String(150 + this.stack.length);
    CtxMenu.close();
    Replies.close();
    UI.closeChatMenu();
    element.classList.add('show');
    this.sync();
    element.tabIndex = -1;
    (initial || element.querySelector('.modal-close') || this.controls(element)[0] || element).focus();
  },

  close(id) {
    const index = this.stack.findIndex(entry => entry.element.id === id);
    if (index < 0) return;
    const wasTop = index === this.stack.length - 1;
    if(id==='settingsModal')document.getElementById('providerKey').value='';
    const [{element, origin}] = this.stack.splice(index, 1);
    if (!wasTop && element.contains(this.stack[index].origin)) this.stack[index].origin = origin;
    element.classList.remove('show');
    element.style.removeProperty('z-index');
    if (id === 'webSourcesModal') $('#webSourcesBody').replaceChildren();
    if (id === 'settingsModal' || id === 'webSettingsModal') WebUI.resetEditor();
    if (id === 'imageModal') $('#imagePreview').removeAttribute('src');
    if (id === 'settingsModal') {
      Settings.restoreAppearance();
      WebUI.mountSettings(false);
    }
    this.sync();
    if (!wasTop) return;
    origin?.focus();
    if (document.activeElement === document.body || (this.top && !this.top.contains(document.activeElement))) {
      (this.top ? this.controls(this.top)[0] || this.top : $('#input')).focus();
    }
  },

  controls(element) {
    return [...element.querySelectorAll('button, input, select, textarea, a[href], summary, iframe, [tabindex]')]
      .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
  },

  keydown(event, element = this.top) {
    if (!element || event.defaultPrevented) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (element.id === 'dlgOverlay') $('#dlgCancel').click();
      else this.close(element.id);
    } else if (event.key === 'Tab') {
      const controls = this.controls(element).filter(control => {
        if (control.type !== 'radio' || !control.name) return true;
        const group = Array.from(element.querySelectorAll('input[type=radio]'))
          .filter(radio => radio.name === control.name && radio.form === control.form && !radio.disabled);
        return (group.find(radio => radio.checked) || group[0]) === control;
      });
      const first = controls[0], last = controls.at(-1), active = document.activeElement;
      if (!controls.length || !controls.includes(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last || element : first || element).focus();
      }
    }
    return true;
  },

  openSettings(tab) {
    if (this.top?.id === 'settingsModal') {
      Settings.selectCategory(tab || 'profile');
      return;
    }
    Settings.open(tab);
    $('#settingsStop').hidden = !App.state.streaming;
    this.open('settingsModal', $('#settingsBack'));
  },

  closeAll() {
    while (this.top) {
      if (this.top.id === 'dlgOverlay') $('#dlgCancel').click();
      else this.close(this.top.id);
    }
  }
};

const Commands = {
  items: [],
  selected: 0,
  filtered: [],

  base: [],

  // Tutte le voci (di base e quelle che dipendono da cosa è aperto): le usa la palette e la sezione «Comandi» del menu «/»
  all() { return this.base.concat(this.dynamic()); },

  // Voci che dipendono da cosa c'è aperto in questo momento (la chat, i suoi allegati, l'ultima risposta)
  dynamic() {
    const st = App.state, chat = st.current, out = [];
    if (chat && chat.id) {
      if (!chat.archived) out.push({label: chat.pinned ? 'Non fissare più la chat' : 'Fissa la chat in alto', icon: 'pin', action: () => Chats.pin(chat.id), shortcut: ''});
      out.push({label: chat.archived ? 'Ripristina la chat dall’archivio' : 'Archivia la chat', icon: 'archive', action: () => Chats.archive(chat.id), shortcut: ''});
    }
    out.push({label: st.chatView === 'archive' ? 'Torna alle chat recenti' : 'Mostra le chat archiviate', icon: 'archive', action: () => Chats.toggleArchiveView(), shortcut: ''});
    out.push({label: 'Seleziona più chat (per archiviare o eliminare)', icon: 'check', action: () => Chats.startSelect(), shortcut: ''});
    const lastAi = chat && [...chat.messages].reverse().find(m => m.role === 'ai' && typeof m.id === 'number');
    if (lastAi) {
      if (lastAi.truncated && chat.messages[chat.messages.length - 1] === lastAi) {
        out.push({label: 'Continua la risposta tagliata', icon: 'insert', action: () => Chats.continueReply(), shortcut: ''});
      }
    }
    if (chat) chat.messages.forEach(m => (m.attachments || []).forEach(a => {
      if (a.id) out.push({label: `${a.excluded ? 'Rimetti nel contesto' : 'Escludi dal contesto'}: ${a.name}`, icon: a.excluded ? 'eye' : 'eyeoff',
                          action: () => Chats.toggleAttachment(a.id), shortcut: ''});
    }));
    return out;
  },

  init() {
    this.base = [
      {label:'Menu «/» (prompt, persone, modelli, comandi)', icon:'insert', action: () => Slash.fromPalette(), shortcut:'/', noSlash: true},
      {label:'Libreria dei prompt (preferiti, cerca, modifica)', icon:'pencil', action: () => Modals.openSettings('prompts'), shortcut:''},
      {label:'Cronologia dei prompt usati', icon:'refresh', action: () => { Modals.openSettings('prompts'); Prompts.showRecent(); }, shortcut:''},
      {label:'Esporta le impostazioni', icon:'download', action: () => Settings.exportSettings(), shortcut:''},
      {label:'Importa le impostazioni…', icon:'download', action: () => Settings.importSettings(), shortcut:''},
      {label:'Nuova chat', icon:'plus', action: () => Chats.new(), shortcut:'Ctrl+N'},
      {label:'Impostazioni', icon:'cog', action: () => Modals.openSettings(), shortcut:'Ctrl+,'},
      {label:'Persone (istruzioni salvate)', icon:'pencil', action: () => Modals.openSettings('personas'), shortcut:''},
      {label:'Memoria personale (note)', icon:'pencil', action: () => Modals.openSettings('memory'), shortcut:''},
      {label:'Modelli e memoria (RAM)', icon:'cpu', action: () => Models.open(), shortcut:''},
      {label:'Cambia tema', icon:'sun', action: () => UI.toggleTheme(), shortcut:''},
      {label:'Cerca nei tuoi messaggi della chat', icon:'search', action: () => Workspace.toggleMapSearch(true), shortcut:'Ctrl+F'},
      {label:'Cerca nelle chat', icon:'search', action: () => $('#chatSearch').focus(), shortcut:''},
      {label:'Esporta chat corrente', icon:'download', action: () => App.currentId && Chats.export(App.currentId, 'md'), shortcut:''},
      {label:'Svuota chat corrente', icon:'trash', action: () => Chats.clearCurrent(), shortcut:''},
      {label:'Rigenera ultima risposta', icon:'refresh', action: () => Chats.regenerate(), shortcut:''},
      {label:'Mostra/nascondi barra laterale', icon:'menu', action: () => UI.toggleSidebar(), shortcut:'Ctrl+B'},
      {label:'Vai alla casella di scrittura', icon:'pencil', action: () => $('#input').focus(), shortcut:''},
      {label:'Copia tutta la conversazione', icon:'copy', action: () => Chats.copyText(App.currentId), shortcut:''},
      {label:'Messaggio precedente', icon:'up', action: () => Nav.step(-1), shortcut:'Alt+↑'},
      {label:'Messaggio successivo', icon:'down', action: () => Nav.step(1), shortcut:'Alt+↓'},
      {label:'Vai all’ultimo messaggio', icon:'down', action: () => Nav.toEnd(), shortcut:''},
      {label:'Azioni sull’ultima risposta (riscrivi, traduci, trasforma…)', icon:'wand', action: () => Replies.openLast(), shortcut:''},
      {label:'Modello successivo', icon:'cpu', action: () => UI.cycleModel(1), shortcut:'Ctrl+Maiusc+M'},
      {label:'Modello precedente', icon:'cpu', action: () => UI.cycleModel(-1), shortcut:''},
      {label:'Interfaccia compatta: attiva/disattiva', icon:'menu', action: () => UI.toggleCompact(), shortcut:''},
      {label:'Schermo intero', icon:'full', action: () => UI.toggleFullscreen(), shortcut:'F11'},
    ];
    this.items = this.base;
  },

  open() {
    Modals.closeAll();
    this.items = this.all();
    const input = document.getElementById('cmdInput');
    input.value = '';
    this.selected = 0;
    this.filter('');
    Modals.open('cmdOverlay', input);
  },

  close() {
    Modals.close('cmdOverlay');
  },

  filter(q) {
    const lower = q.toLowerCase();
    this.filtered = this.items.filter(i => i.label.toLowerCase().includes(lower));
    if (this.filtered.length === 0) this.filtered = this.items;
    this.selected = 0;
    this.render();
  },

  render() {
    const icons = {
      plus: '<path d="M12 5v14M5 12h14"/>',
      cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
      search: '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>',
      download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
      trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>',
      refresh: '<path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
      mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/>',
      cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
      menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
      pencil: '<path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
      copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
      wand: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M17.8 6.2L19 5M12.2 6.2L11 5M3 21l9-9M12.2 11.8L11 13"/>',
      full: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
      up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
      down: '<path d="M12 5v14M5 12l7 7 7-7"/>',
      pin: ICON.pin, archive: ICON.archive, check: ICON.check, thumbup: ICON.thumbup, thumbdown: ICON.thumbdown,
      eye: ICON.eye, eyeoff: ICON.eyeoff, insert: ICON.insert
    };
    document.getElementById('cmdList').innerHTML = this.filtered.map((i, idx) => `
      <div class="cmd-item ${idx===this.selected?'selected':''}" onclick="Commands.run(${idx})" onmouseenter="Commands.selected=${idx};Commands.render()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${icons[i.icon] || icons.plus}</svg>
        <span class="cmd-label">${Utils.esc(i.label)}</span>
        ${i.shortcut ? `<span class="cmd-shortcut">${i.shortcut}</span>` : ''}
      </div>
    `).join('');
  },

  run(idx) {
    const cmd = this.filtered[idx];
    if (cmd) {
      this.close();
      setTimeout(() => cmd.action(), 100);
    }
  },

  navigate(dir) {
    this.selected = (this.selected + dir + this.filtered.length) % this.filtered.length;
    this.render();
    const el = document.querySelectorAll('.cmd-item')[this.selected];
    if (el) el.scrollIntoView({block:'nearest'});
  }
};


/* ============================================================
   SCORCIATOIE
   ============================================================ */
