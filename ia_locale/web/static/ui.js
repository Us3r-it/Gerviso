'use strict';
/* Gerviso — ui.js */
const ICON = {
  back: '<path d="M19 12H5m7 7-7-7 7-7"/>',
  folder:'<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  code:'<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  book:'<path d="M12 5c-3-3-7-3-10-2v16c4-1 7 0 10 2 3-2 6-3 10-2V3c-3-1-7-1-10 2v16"/>',
  briefcase:'<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V3h8v4M3 12h18"/>',
  lightbulb:'<path d="M9 18h6m-5 3h4M8 15a7 7 0 1 1 8 0l-1 2H9z"/>',
  study:'<path d="m2 9 10-5 10 5-10 5zM6 11v6l6 3 6-3v-6m4-2v8"/>',
  flask:'<path d="M9 3h6m-5 0v7L4 20a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1l-6-10V3M7 15h10"/>',
  clip:'<path d="m20 11-8.8 8.8a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.4-8.4"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  terminal:'<rect x="2" y="3" width="20" height="18" rx="2"/><path d="m6 8 4 4-4 4m7 0h5"/>',
  pin: '<path d="M12 17v5"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24z"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  thumbup: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
  thumbdown: '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/>',
  star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/>',
  insert: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  dots: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  wand: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M17.8 6.2L19 5M12.2 6.2L11 5M3 21l9-9M12.2 11.8L11 13"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 3a9 9 0 1 0 0 18h1.5a1.5 1.5 0 0 0 0-3 1.5 1.5 0 0 1 0-3H16a5 5 0 0 0 5-5c0-4-4-7-9-7z"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z"/>',
  ghost: '<path d="M9 10h.01M15 10h.01M3 20V10a9 9 0 0 1 18 0v10l-3-3-3 3-3-3-3 3-3-3z"/>',
  gerviso: '<path fill="currentColor" stroke="none" transform="translate(0 1.6) scale(.06936)" d="M0 104 69 0H225L189 54H96L61 104 90 157H142L113 99H185L220 210 284 90H346L228 300H213.5L169.5 212H60Z"/>',
  orbit: '<circle cx="12" cy="12" r="3"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M7 3a10 10 0 0 1 14 14M17 21A10 10 0 0 1 3 7"/>',
  panelright: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  panelleft: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  maximize: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/>',
  minimize: '<path d="M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5"/>',
  library: '<path d="M4 6v14M9 4v16m5-15v15m3-14 4 13"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3m6-3v3M9 20v3m6-3v3M1 9h3m-3 6h3m16-6h3m-3 6h3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a7 7 0 0 1 16 0v2"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  leaf: '<path d="M20 4c-9 0-15 5-15 11a5 5 0 0 0 5 5c6 0 11-6 10-16ZM4 21l10-10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  slash: '<path d="m7 21 10-18"/>',
  brain: '<path d="M12 18V5a3 3 0 0 0-6-1 4 4 0 0 0-3 6 4 4 0 0 0 2 7 4 4 0 0 0 7 1Zm0 0V5a3 3 0 0 1 6-1 4 4 0 0 1 3 6 4 4 0 0 1-2 7 4 4 0 0 1-7 1Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
  moon: '<path d="M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'
};
const svg = (name, size = 14) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const UI = {
  toggleSidebar() {
    const sb = $('#sidebar'), ov = $('#overlayBg');
    if (window.innerWidth <= 900) { sb.classList.toggle('open'); ov.classList.toggle('show'); }
    else sb.classList.toggle('collapsed');
    this.syncSidebarFocus();
    if (window.innerWidth <= 900 && sb.classList.contains('open'))
      sb.querySelector('.sb-header button').focus({preventScroll:true});
  },

  // Apre la barra laterale se è chiusa (serve alla selezione multipla e all'archivio, anche dalla palette)
  showSidebar() {
    const sb = $('#sidebar');
    if (window.innerWidth <= 900) { if (!sb.classList.contains('open')) this.toggleSidebar(); }
    else sb.classList.remove('collapsed');
    this.syncSidebarFocus();
  },

  syncSidebarFocus() {
    const sidebar = $('#sidebar'), toggle = $('#collapseBtn');
    const open = !document.body.classList.contains('workspace-hide-left') && (window.innerWidth <= 900
      ? sidebar.classList.contains('open') : !sidebar.classList.contains('collapsed'));
    if (!open && sidebar.contains(document.activeElement)) toggle.focus();
    sidebar.inert = !open;
    toggle.setAttribute('aria-expanded', String(open));
  },

  toggleTheme() { this.setTheme((document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme === 'custom' && Utils.luminance(App.state.settings.color_bg || '#101010') < .5)) ? 'light' : 'dark', true); },

  setTheme(theme, persist) {
    document.documentElement.dataset.theme = theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
    App.state.settings.theme = theme;
    if (theme === 'custom') {
      this.applyCustomTheme();
    } else {
      this.clearCustomVars();
      $('#hljsTheme').href = `/static/hl-${document.documentElement.dataset.theme}.css`;
    }
    const sel = $('#settingTheme'); if (sel) sel.value = theme;
    const group = $('#customColorsGroup'); if (group) group.style.display = theme === 'custom' ? '' : 'none';
    Workspace.updateThemeIcon();
    if (persist) Settings.persist({theme});
  },

  // Le variabili CSS che il tema personalizzato imposta: servirebbe ricordarsi di toglierle
  // quando si torna a un tema normale, perché valgono più di ogni regola del foglio di stile.
  customVars: ['--bg', '--bg2', '--sidebar', '--hover', '--active', '--text', '--text2', '--text3',
               '--border', '--border2', '--input', '--accent', '--accent-h', '--on-accent', '--on-accent-h', '--user-bubble', '--code-bg'],
  clearCustomVars() {
    this.customVars.forEach(v => document.documentElement.style.removeProperty(v));
  },

  // Dallo sfondo, dal testo e dall'accento nasce tutta la tavolozza: le altre variabili
  // si calcolano mescolando i tre colori con il bianco o il nero, secondo la luminosità.
  applyCustomTheme() {
    const s = App.state.settings;
    const bg = s.color_bg || '#101010', text = s.color_text || '#f5f5f5', accent = s.color_accent || '#60a5fa';
    const dark = Utils.luminance(bg) < 0.5, far = dark ? '#ffffff' : '#000000', near = dark ? '#000000' : '#ffffff';
    // Il testo sul colore scelto usa il contrasto maggiore tra bianco e nero.
    const foreground = hex => {
      const [r,g,b] = Utils.hexRgb(hex).map(channel => {
        const c = channel / 255;
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
      });
      const y = .2126*r + .7152*g + .0722*b;
      return (y+.05)/.05 >= 1.05/(y+.05) ? '#000000' : '#ffffff';
    };
    const hoverAccent = Utils.mix(accent, near, 0.12);
    const vars = {
      '--bg': bg,
      '--bg2': Utils.mix(bg, near, 0.06),
      '--sidebar': Utils.mix(bg, near, 0.06),
      '--hover': Utils.mix(bg, far, 0.10),
      '--active': Utils.mix(bg, far, 0.16),
      '--text': text,
      '--text2': Utils.mix(text, bg, 0.30),
      '--text3': Utils.mix(text, bg, 0.45),
      '--border': Utils.mix(text, bg, 0.82),
      '--border2': Utils.mix(text, bg, 0.70),
      '--input': Utils.mix(bg, far, 0.06),
      '--accent': accent,
      '--accent-h': hoverAccent,
      '--on-accent': foreground(accent),
      '--on-accent-h': foreground(hoverAccent),
      '--user-bubble': Utils.mix(bg, far, 0.10),
      '--code-bg': Utils.mix(bg, near, 0.20),
    };
    const root = document.documentElement;
    Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
    $('#hljsTheme').href = `/static/hl-${dark ? 'dark' : 'light'}.css`;
  },

  setCustomColor(key, value) {
    App.state.settings[key] = value;
    if (App.state.settings.theme === 'custom') { this.applyCustomTheme(); Workspace.updateThemeIcon(); }
  },

  setFontFamily(family, persist) {
    App.state.settings.font_family = family;
    const root = document.documentElement;
    if (family) root.style.setProperty('--font', `var(--${family === 'serif' ? 'serif' : 'mono'})`);
    else root.style.removeProperty('--font');
    const sel = $('#settingFontFamily'); if (sel) sel.value = family;
    if (persist) Settings.persist({font_family: family});
  },



  setFontSize(px, persist) {
    px = Number(px);
    document.documentElement.style.setProperty('--fs', px + 'px');
    $('#fsValue').textContent = px + 'px';
    App.state.settings.font_size = px;
    if (persist) Settings.persist({font_size: px});
  },

  // Interfaccia compatta e larghezza della colonna (impostazioni salvate; la larghezza si può anche provare dal cursore)
  applyLayout() {
    const s = App.state.settings;
    document.body.classList.toggle('compact', !!s.compact);
    this.setColumnWidth(s.column_width || 820, false);
    Workspace.applyPreferences();
  },

  setColumnWidth(px, persist) {
    px = Number(px);
    document.documentElement.style.setProperty('--col', px + 'px');
    const label = $('#colValue'); if (label) label.textContent = px + 'px';
    App.state.settings.column_width = px;
    if (persist) Settings.persist({column_width: px});
  },

  toggleCompact() {
    const compact = !App.state.settings.compact;
    App.state.settings.compact = compact;
    document.body.classList.toggle('compact', compact);
    Settings.persist({compact});
  },

  // Testo della casella di scrittura e del pulsante Invia secondo il tasto scelto per inviare
  updateKeyHints() {
    const ctrl = App.state.settings.send_key === 'ctrl_enter';
    const hint=ctrl?'Ctrl+Invio per inviare':'Maiusc+Invio per andare a capo';
    const input=$('#input');
    input.title=hint;
    input.placeholder=window.matchMedia('(max-width: 600px)').matches
      ? 'Scrivi un messaggio…' : 'Scrivi un messaggio…  ('+hint+')';
    this.updateSendBtn();
  },

  // Passa al modello successivo (dir = 1) o precedente (dir = -1) tra quelli installati
  cycleModel(dir = 1) {
    const st = App.state, sel = $('#modelSelect');
    if (st.streaming) { Toast.show('Aspetta la fine della risposta per cambiare modello.', 'warn'); return; }
    const installed = [...sel.options].map(o => o.value).filter(v => v && st.models.includes(v));
    if (installed.length < 2) {
      Toast.show(installed.length ? 'C’è un solo modello installato.' : 'Nessun modello installato.', 'warn');
      return;
    }
    const next = Utils.nextItem(installed, sel.value, dir);
    sel.value = next; Workspace.modelChanged();
    Toast.show('Modello selezionato · '+Workspace.providerLabel(next), 'info', 3500);
  },

  // Sceglie un modello per nome (dal menu «/»)
  setModel(name) {
    const st = App.state, sel = $('#modelSelect');
    if (st.streaming) { Toast.show('Aspetta la fine della risposta per cambiare modello.', 'warn'); return; }
    if (![...sel.options].some(o => o.value === name)) return;
    sel.value = name; Workspace.modelChanged();
    Toast.show('Modello selezionato · '+Workspace.providerLabel(name), 'info', 3500);
  },

  // Sceglie una persona (null = Predefinito), come dal menu in alto
  async setPersona(id) {
    const st = App.state;
    if (st.streaming) { Toast.show('Aspetta la fine della risposta per cambiare persona.', 'warn'); return; }
    $('#personaSelect').value = id === null ? '' : String(id);
    await this.onPersonaChange();
    if (!(st.current && st.current.id)) {
      const p = st.personas.find(x => x.id === id);
      Toast.show(`Persona: ${p ? p.name : 'Predefinito'}`, 'info');
    }
  },

  // Schermo intero: lo fa il browser stesso
  toggleFullscreen() {
    const root = document.documentElement;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (!root.requestFullscreen) { Toast.show('Questo browser non permette lo schermo intero.', 'warn'); return; }
    Promise.resolve(root.requestFullscreen()).catch(() => Toast.show('Schermo intero non disponibile.', 'warn'));
  },

  autoResize() {
    const input = $('#input');
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 220) + 'px';
    this.updateSendBtn();
    this.updateContext();
    WebUI.render();
  },

  updateSendBtn() {
    Chats.updateDraftButton();
    const btn = $('#sendBtn'), st = App.state;
    const settingsStop = $('#settingsStop');
    if (!st.streaming && document.activeElement === settingsStop) $('#settingsBack').focus();
    settingsStop.hidden = !st.streaming;
    if (st.streaming) {
      btn.disabled = false; btn.classList.add('stop'); btn.title = Chats.activeView()?'Interrompi (Esc)':'Interrompi la generazione nell’altra chat (Esc)';
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
    } else {
      btn.classList.remove('stop');
      btn.title = App.state.settings.send_key === 'ctrl_enter' ? 'Invia (Ctrl+Invio)' : 'Invia (Invio)';
      btn.disabled = !this.selectedModel() || ($('#input').value.trim() === '' && !Attach.payload().length) || Attach.busy();
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
    }
    if(!st.streaming&&!this.selectedModel())btn.title='Seleziona un modello';
    else if(!st.streaming && !st.models.includes(this.selectedModel())){
      btn.disabled=true;
      btn.title='Modello non disponibile. Aggiorna l’elenco o scegli un altro modello.';
    }
    btn.setAttribute('aria-label', btn.title);
  },

  updateGenerationClock(){
    const g=App.state.generation,el=$('#generationClock');if(!el)return;el.hidden=!g||g.finishing;if(!g||g.finishing){el.textContent='';return;}
    const sec=Math.floor((performance.now()-g.started)/1000),time=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
    el.textContent=(Chats.activeView()?'':'Altra chat · ')+time;
  },

  setInfo(text) {
    $('#modelInfo').textContent = text || 'L’IA può commettere errori. Verifica le informazioni importanti.';
  },

  /* ---- menu del modello e della persona ---- */
  selectedModel() { return $('#modelSelect').value; },
  selectedPersona() { const v = $('#personaSelect').value; return v ? Number(v) : null; },

  renderModelSelect(refresh=false) {
    const st = App.state, sel = $('#modelSelect');
    const manual = refresh ? sel.value : '';
    const wanted = manual || (st.current && st.current.model) || Projects.current()?.model || st.settings.default_model;
    const models = [...st.models];
    if (wanted && !models.includes(wanted)) models.unshift(wanted);
    if (!models.length) { sel.innerHTML = '<option value="">Nessun modello</option>'; Workspace.modelChanged(); return; }
    sel.innerHTML = models.map(m => {
      const missing = !st.models.includes(m);
      return `<option value="${Utils.esc(m)}">${Utils.esc(Workspace.providerLabel(m))}${missing ? ' (non disponibile)' : ''}</option>`;
    }).join('');
    if (!wanted) sel.prepend(new Option('Seleziona un modello',''));
    sel.value = wanted || ''; Workspace.modelChanged();
  },

  renderPersonaSelect() {
    const st = App.state, sel = $('#personaSelect');
    const keep = st.current ? String(st.current.persona_id || '') : sel.value;
    sel.innerHTML = '<option value="">Predefinito</option>' +
      st.personas.map(p => `<option value="${p.id}">${Utils.esc(p.name)}</option>`).join('');
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
    Workspace.updatePersonaIcon();
  },

  async onPersonaChange() {
    const chat = App.state.current;
    if (chat && chat.id && !App.state.streaming) {
      try {
        const r = await Net.patch(`/api/conversations/${chat.id}`, {persona_id: UI.selectedPersona()});
        chat.persona_id = r.conversation.persona_id; App.state.context = r.context; App.state.lastContext=null;
        if(r.context?.model!==UI.selectedModel())await Notes.refreshContext();
        Toast.show('Persona cambiata: vale dal prossimo messaggio', 'info');
      } catch (e) { $('#personaSelect').value=String(chat.persona_id || ''); Toast.show(e.message, 'error'); }
    }
    Workspace.updatePersonaIcon();
    this.updateContext();
  },

  /* ---- indicatore del contesto ---- */
  updateContext() {
    const st = App.state, configured=Projects.effective().num_ctx || 8192, name=UI.selectedModel();
    const matching=st.context?.model===name && st.context?.configured_limit===configured;
    const cap=matching?st.context.model_limit:(Workspace.contextLimits?.get(name)??null);
    const limit=cap==null?configured:Math.min(configured,cap);
    let used;
    const project=Projects.current();
    const target=Workspace.destination(name);
    const excluded=Workspace.isTemporary() || !st.settings.memory_enabled ||
      (target && !st.settings.external_memory) || project?.memory_mode==='disabled';
    const indicator=$('#destinationInfo');
    if(indicator){
      indicator.hidden=!target || !name;
      indicator.textContent=target+(excluded?' · Note escluse':' · Note consentite');
      indicator.title='Puoi modificare questa scelta in Impostazioni → Memoria';
    }
    const memory = excluded || (project && project.memory_mode!=="combined") ? 0 : (st.memory && st.memory.active_tokens) || 0;
    if (st.current && st.current.id && st.context) used = st.context.used;      // il server conta già le note
    else {
      const p = st.personas.find(x => String(x.id) === $('#personaSelect').value);
      used = Utils.estimateTokens(p ? p.prompt : st.settings.system_prompt) + memory + Utils.estimateTokens(project?.instructions||"");
    }
    used += Utils.estimateTokens($('#input').value) + Attach.pendingTokens();
    const pct = Math.round(used * 100 / limit), el = $('#ctxInfo');
    Workspace.context = {...(matching?st.context:{}),used,limit,pct,configured_limit:configured,model_limit:cap}; Workspace.renderSession();
    el.textContent = `Contesto ~${Utils.fmt(used)} / ${Utils.fmt(limit)} (${pct}%)`;
    el.title = 'Stima di quanto testo sta usando la chat rispetto al limite del contesto' +
      (cap==null?' (limite modello non verificato)':limit<configured?' (ridotto rispetto al contesto configurato: '+Utils.fmt(configured)+')':'') +
      (st.current?.id&&st.context&&!matching?' (stima precedente, in attesa di una nuova pianificazione)':'') +
      (memory ? ` (memoria attiva totale: circa ${Utils.fmt(memory)} token, non necessariamente tutti inclusi)` : '');
    el.className = 'ctx' + (pct >= 90 ? ' high' : pct >= 75 ? ' warn' : '');
  },

  /* ---- barra laterale ---- */
  renderChatList() {
    this.closeChatMenu(true);
    const list = $('#chatList'), st = App.state, archive = st.chatView === 'archive';
    $('#listLabel').textContent = archive ? 'Archiviate' : st.search ? 'Risultati' : Projects.filterId ? 'Nel progetto' : 'Recenti';
    $('#chatCount').textContent = st.chats.length || '';
    const toggle = $('#archiveToggle');
    toggle.hidden = !(archive || st.archivedCount > 0);
    toggle.textContent = archive ? '← Recenti' : `Archivio (${st.archivedCount})`;
    $('#selBar').hidden = !st.selecting;
    $('#selCount').textContent = st.selected.size === 1 ? '1 selezionata' : `${st.selected.size} selezionate`;
    $('#selArchive').textContent = archive ? 'Ripristina' : 'Archivia';
    list.classList.toggle('selecting', !!st.selecting);
    const focused = document.activeElement.closest('.chat-item');
    const focusedId = focused?.dataset.id;
    const focusedMenu = document.activeElement.classList.contains('chat-menu');
    const row = c => {
      const on=st.selected.has(c.id);
      const project=Projects.get(c.project_id);
      return `<div class="chat-item ${c.id===App.currentId?'active':''}${on?' picked':''}${c.temporary?' temp':''}" onclick="Chats.onItemClick(${c.id})" data-id="${c.id}">
        <button class="chat-open" ${st.selecting ? 'aria-pressed="' + on + '"' : c.id === App.currentId ? 'aria-current="true"' : ''}>
          ${st.selecting ? svg(on ? 'check' : 'circle', 16) : svg(c.temporary?'clock':c.pinned?'pin':'chat',16)}
          <span class="chat-title">${Utils.esc(c.title)}${st.generation?.chat.id===c.id?' <small class="chat-project-label">· Generazione…</small>':''}${(st.search||archive)&&project?`<small class="chat-project-label">${Utils.esc(project.name)}</small>`:''}</span>
        </button>
        ${st.selecting?'':`<button class="chat-menu" aria-label="Opzioni di ${Utils.esc(c.title)}" aria-expanded="false" title="Opzioni" onclick="event.stopPropagation();UI.showChatMenu(${c.id}, this)">${svg('dots')}</button>`}</div>`;
    };
    $('#projectList').innerHTML=Projects.sidebar(row);
    $('#projectList').classList.toggle('selecting',!!st.selecting);
    let html='';
    const normal=(archive||st.search||Projects.filterId) ? st.chats : st.chats.filter(c=>!c.project_id);
    $('#chatCount').textContent=normal.length||'';
    const groups={}; normal.forEach(c=>{(groups[c.temporary?'Temporanee':c.pinned?'Fissate':Utils.dateGroup(c.updated_at*1000)]||=[]).push(c);});
    const rank=n=>n==='Temporanee'?0:n==='Fissate'?1:2;
    Object.entries(groups).sort((a,b)=>rank(a[0])-rank(b[0])).forEach(([g,chats])=>{html+=`<div class="group-label">${Utils.esc(g)}</div>`+chats.map(row).join('');});
    if(!normal.length)html+=`<div class="empty-state">${st.search?'Nessun risultato':archive?'Nessuna chat archiviata':'Nessuna chat'}</div>`;
    list.innerHTML=html;
    if (focusedId) document.querySelector(`.chat-item[data-id="${focusedId}"] ${focusedMenu ? '.chat-menu' : '.chat-open'}`)?.focus({preventScroll: true});
  },

  filterChats(q) { App.state.search = q.trim(); Chats.refreshList(); },

  showChatMenu(id, btn) {
    this.closeChatMenu();
    const c = Chats.flags(id) || {};
    const rect = btn.getBoundingClientRect(), popup = document.createElement('div');
    popup.className = 'chat-menu-popup';
    popup.style.top = (rect.bottom + 4) + 'px';
    popup.style.right = (window.innerWidth - rect.right) + 'px';
    const item = (act, icon, label, cls = '') =>
      `<button class="${cls}" onclick="event.stopPropagation();UI.closeChatMenu(true);Chats.${act}">${svg(icon)} ${label}</button>`;
    if (c.temporary) {
      popup.innerHTML = item(`untemp(${id})`, 'check', 'Salva (non più temporanea)') +
        item(`rename(${id})`, 'edit', 'Rinomina') +
        item(`copyText(${id})`, 'copy', 'Copia il testo') +
        item(`export(${id},'md')`, 'download', 'Esporta Markdown') + item(`export(${id},'json')`, 'download', 'Esporta JSON') +
        item(`delete(${id})`, 'trash', 'Elimina', 'danger');
    } else {
      popup.innerHTML = item(`rename(${id})`, 'edit', 'Rinomina') +
        (c.archived ? '' : item(`pin(${id})`, 'pin', c.pinned ? 'Non fissare più' : 'Fissa in alto')) +
        item(`archive(${id})`, 'archive', c.archived ? 'Ripristina dall’archivio' : 'Archivia') +
        item(`duplicate(${id})`, 'copy', 'Duplica') + item(`copyText(${id})`, 'copy', 'Copia il testo') +
        item(`export(${id},'md')`, 'download', 'Esporta Markdown') + item(`export(${id},'json')`, 'download', 'Esporta JSON') +
        `<button onclick="event.stopPropagation();UI.closeChatMenu(true);Projects.move([${id}])">${svg('folder')} Sposta nel progetto / fuori</button>` + item(`startSelect(${id})`, 'check', 'Seleziona più chat') +
        item(`delete(${id})`, 'trash', 'Elimina', 'danger');
    }
    btn.after(popup);
    popup.addEventListener('click', event => event.stopPropagation());
    popup.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.closeChatMenu(true);
    });
    this.chatMenu = {popup, btn};
    btn.setAttribute('aria-expanded', 'true');
    popup.querySelector('button').focus();
    const h = popup.offsetHeight;                       // il menu ora è più alto: resta dentro la finestra
    popup.style.top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - h - 8)) + 'px';
    popup.addEventListener('focusout', event => {
      if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== btn) this.closeChatMenu();
    });
    setTimeout(() => document.addEventListener('click', () => {
      if (this.chatMenu?.popup === popup) this.closeChatMenu();
    }, {once: true}), 0);
  },

  closeChatMenu(restore = false) {
    if (!this.chatMenu) return;
    const {popup, btn} = this.chatMenu;
    this.chatMenu = null;
    popup.remove();
    btn.setAttribute('aria-expanded', 'false');
    if (restore) btn.focus();
  },

  updateTopbar() {
    const chat = App.state.current;
    $('#topbarTitle').textContent = chat ? chat.title : 'Nuova chat';
    Projects.updateScope();
    WebUI.render();
    Workspace.syncLayout(); Workspace.renderSession();
    const btn = document.getElementById('saveTempBtn');
    if (btn) btn.hidden = !(chat && chat.temporary);
  },

  /* ---- messaggi ---- */
  resetGreeting(){this.greetingHour=new Date().getHours();this.greetingVariant=Math.random();},
  greeting(name, hour=this.greetingHour, variant=this.greetingVariant) {
    if(hour===undefined||variant===undefined){this.resetGreeting();hour=this.greetingHour;variant=this.greetingVariant;}
    const timed = hour>=5 && hour<12 ? ['Buongiorno!', 'Buona giornata!']
      : hour>=12 && hour<18 ? ['Buon pomeriggio!', 'Buona continuazione!']
      : hour>=18 && hour<23 ? ['Buonasera!', 'Buona serata!']
      : ['Buonasera!', 'Facciamo una pausa creativa?'];
    const messages = [...timed, 'Ciao!', 'Come posso aiutarti?', 'Da dove iniziamo?',
      'Che cosa hai in mente?', 'Cosa vuoi scoprire?', 'Su cosa lavoriamo?',
      'Facciamo il punto?', 'Partiamo da un’idea?', 'Che cosa vuoi creare?',
      'Mettiamoci al lavoro!', 'Iniziamo insieme!'];
    const text=messages[Math.min(messages.length-1,Math.floor(Math.max(0,variant)*messages.length))];
    const user=name?.trim();
    return user ? text.slice(0,-1)+', '+user+text.slice(-1) : text;
  },
  welcomeHTML() {
    const project=Projects.current();
    if(Workspace.isTemporary()) return `<div class="welcome" id="welcome">
      <div class="welcome-logo">${svg('ghost',36)}</div>
      <h1>Chat temporanea</h1>
      <p>La conversazione non resta nella cronologia, a meno che tu non la salvi.</p></div>`;
    if(project) return Projects.welcome(project);
    const greeting=this.greeting(App.state.settings.profile_name);
    return `<div class="welcome" id="welcome">
      <h1 class="greeting"><span class="greeting-mark" aria-hidden="true"></span><span class="greeting-text">${Utils.esc(greeting)}</span></h1>
      <p>${greeting.endsWith('?')?'Scrivi un messaggio o allega un documento.':'Come posso aiutarti oggi?'}</p></div>`;
  },

  noticeHTML() {
    const n = App.state.notice;
    return n ? `<div class="notice ${n.type}">${Utils.esc(n.text)}</div>` : '';
  },

  rememberThinking(summary) {
    const id=summary.closest('.message').dataset.id;
    const message=App.state.current?.messages.find(m=>String(m.id)===id);
    // Il clic nativo (anche da tastiera) cambia open dopo questo gestore.
    if(message) message.thinkingOpen=!summary.parentElement.open;
  },

  bodyInner(m) {
    let h = '';
    if (m.thinking) {
      h += `<details class="thinking"${(m.thinkingOpen ?? ((m.streaming && !m.content) || App.state.settings.thinking_display === 'expand')) ? ' open' : ''}><summary onclick="UI.rememberThinking(this)">Ragionamento</summary><div>${Utils.esc(m.thinking)}</div></details>`;
    }
    if (m.streaming && !m.content && !m.thinking) h += '<div class="typing"><span></span><span></span><span></span></div>';
    else h += Markdown.render(m.joinedCode || m.content || '', true, !!m.streaming, m.role!=='user' && !m.joinedCode);
    if (m.streaming && m.content) h += '<span class="cursor"></span>';
    return h;
  },

  // Un allegato già inviato: con il pulsante per toglierlo dal contesto (solo dopo il salvataggio, quando ha un id)
  attachmentHTML(a) {
    const toggle = a.id ? `<button class="att-toggle" title="${a.excluded ? 'Rimetti nel contesto' : 'Escludi dal contesto'}" onclick="Chats.toggleAttachment(${a.id})">${svg(a.excluded ? 'eye' : 'eyeoff', 14)}</button>` : '';
    if(a.image_mime){const preview=a.id?`<button class="image-thumb vision-saved-thumb" data-image-id="${a.id}" data-image-width="${a.image_width}" data-image-height="${a.image_height}" aria-label="Apri immagine" title="Apri immagine" onclick="Attach.savedPreview(${a.id})"><span>Apri immagine</span><img hidden alt="${Utils.esc(a.name)}"></button>`:a.preview?`<img class="vision-inline" src="${Utils.esc(a.preview)}" alt="${Utils.esc(a.name)}">`:'';return `<div class="msg-attachment-file${a.excluded?' excluded':''}">${preview}<span class="att-name" title="${Utils.esc(a.name)}" dir="auto">${Utils.esc(a.name)}</span><span class="meta">${a.excluded?'fuori dal contesto':a.image_width+'×'+a.image_height}</span>${toggle}</div>`;}
    const meta = a.excluded ? 'fuori dal contesto' : `${a.pages > 1 ? a.pages + ' pagine · ' : ''}~${Utils.fmt(Math.ceil(a.chars / 3.3))} token`;
    return `<div class="msg-attachment-file${a.excluded ? ' excluded' : ''}">${Markdown.fileIcon(a.name)}<span class="att-name" title="${Utils.esc(a.name)}" dir="auto">${Utils.esc(a.name)}</span><span class="meta">${meta}</span>${toggle}</div>`;
  },

  messageHTML(m, isLast) {
    const isUser = m.role === 'user';
    const act = (js, icon, label) => `<button onclick="${js}">${svg(icon)} ${label}</button>`;
    const note = !isUser && !m.streaming && isLast && m.truncated
      ? `<div class="trunc-note"><span>${Utils.esc(Utils.truncNote(m.truncated))}</span><button onclick="Chats.continueReply()">Continua</button></div>` : '';
    const metaText = !isUser && !m.streaming ? Utils.replyMeta(m) : '';
    const meta = metaText ? `<div class="msg-meta">${Utils.esc(metaText)}</div>` : '';
    const actions = m.streaming ? '' : `<div class="msg-actions">${
      (isUser ? act(`Chats.editMessage(this.closest('.message').dataset.id)`, 'edit', 'Modifica') : '') +
      act('Chats.copyMessage(this)', 'copy', 'Copia') +
      (Number.isInteger(m.id)?`<button title="${m.important?'Rimuovi priorità':'Messaggio importante'}" aria-pressed="${!!m.important}" onclick="Workspace.pinMessage(${m.id})">${svg('pin')} ${m.important?'Importante':'Fissa'}</button>`:'') +
      (!isUser && isLast ? act('Chats.regenerate()', 'refresh', 'Rigenera') : '') +
      (!isUser && isLast ? `<button class="reply-btn" title="Riscrivi, traduci, trasforma…" onclick="Replies.menu(this)">${svg('wand')} Azioni</button>` : '')}</div>`;
    const files = isUser && m.attachments && m.attachments.length
      ? `<div class="msg-attachments">${m.attachments.map(a => this.attachmentHTML(a)).join('')}</div>`
      : '';
    const body = isUser
      ? `${files}<div class="msg-body user-text">${Utils.esc(m.content)}</div>`
      : `<div class="msg-body${m.streaming ? ' streaming' : ''}">${this.bodyInner(m)}</div>`;
    return `<div class="message ${isUser ? 'user' : ''}${isLast ? ' last' : ''}" data-id="${m.id}">
      <div class="avatar ${isUser ? (App.state.settings.profile_photo ? 'user has-photo' : 'user') : 'ai'}">${isUser && App.state.settings.profile_photo ? '<img alt="" class="user-photo" src="data:image/png;base64,'+Utils.esc(App.state.settings.profile_photo)+'">' : svg(isUser ? (App.state.settings.profile_avatar || 'user') : 'gerviso', 19)}</div>
      <div class="msg-content">
        <div class="msg-header">${isUser ? Utils.esc(App.state.settings.profile_name || App.state.settings.profile_full_name || 'Tu') : 'Assistente'} ${m.ts ? `<span class="msg-time">${Utils.time(m.ts)}</span>` : ''}</div>
        ${body}${!isUser&&!m.streaming?RagUI.message(m)+WebUI.message(m):''}${note}${actions}${meta}
      </div></div>`;
  },

  // Ridisegna un solo messaggio (senza scorrere la chat): per i messaggi dell'utente, che non hanno codice
  rerenderMessage(m) {
    const chat = App.state.current, el = document.querySelector(`.message[data-id="${m.id}"]`);
    if (!chat || !el) return;
    el.outerHTML = this.messageHTML(m, chat.messages.indexOf(m) === chat.messages.length - 1);
    Attach.hydrateThumbnails();
    Workspace.renderMap();
  },

  // Mantieni solo i messaggi già visualizzati e identici alla copia del server.
  // Anche il turno precedente può cambiare quando scompare il ragionamento transitorio.
  unchangedPrefix(inner, generation, chat) {
    const old = generation.chat, next = chat.messages;
    if (generation !== App.state.generation || old !== this.renderedChat ||
        old.id !== chat.id || this.renderedTitle !== chat.title ||
        next.length !== old.messages.length || old.messages.at(-1)?.id !== 'tmp-a' ||
        !inner.querySelector(':scope > .message.last[data-id="tmp-a"] .streaming')) return 0;
    let i = 0;
    for (; i < next.length - 1; i++) {
      const before = old.messages[i], after = next[i];
      if (before.id !== after.id || inner.children[i]?.dataset.id !== String(before.id)) break;
      // Confronto diretto per il testo, strutturale per allegati e fonti ricaricati.
      if (Object.keys(before).length !== Object.keys(after).length ||
          Object.keys(after).some(key => before[key] !== after[key] &&
            (typeof after[key] !== 'object' || JSON.stringify(before[key]) !== JSON.stringify(after[key])))) break;
    }
    return i;
  },

  renderMessages(generation = null) {
    const inner = $('#chatInner'), chat = App.state.current;
    if(typeof Artifacts!=='undefined') Artifacts.sync();
    Workspace.cancelEdit();
    const msgs = chat ? chat.messages : [];
    inner.closest(".main").classList.toggle("is-empty", !msgs.length);
    const saved = Sel.save(inner);
    const previous=inner.querySelector('.msg-body.streaming');
    const current=msgs.at(-1);
    const finishing=previous && current?.role==='ai' && App.state.generation?.final?.messages.at(-1)?.id===current.id;
    const focused=finishing && previous.querySelector('.thinking summary')===document.activeElement;
    const expanded=finishing?[...previous.querySelectorAll('pre.file-card')].map(card=>
      card.classList.contains('code-expanded')?card.dataset.info:null):[];
    const container=$('#chatContainer');
    const keepScroll=finishing && container.scrollHeight-container.scrollTop-container.clientHeight>=160;
    const scroll=container.scrollTop;
    const start = finishing && generation ? this.unchangedPrefix(inner, generation, chat) : 0;
    const changed = start ? msgs.slice(start) : msgs;
    const html = (msgs.length
      ? changed.map((m, i) => this.messageHTML(m, i === changed.length - 1)).join('')
      : this.welcomeHTML()) + this.noticeHTML();
    if (start) {
      // Rimuovi anche l'eventuale avviso della generazione.
      while (inner.children.length > start) inner.lastElementChild.remove();
      inner.insertAdjacentHTML('beforeend', html);
    } else {
      inner.innerHTML = html;
    }
    this.renderedChat = chat;
    this.renderedTitle = chat?.title;
    Attach.hydrateThumbnails();
    if(finishing){
      inner.querySelectorAll('.message.last pre.file-card').forEach((card,i)=>{
        if(card.dataset.info===expanded[i] && !card.dataset.direct) Markdown.toggleCode(card.querySelector('.code-toggle'));
        if(Artifacts.state?.sourceOnly && Artifacts.state.mid===current.id && Artifacts.state.block===i)
          Artifacts.opener=card.querySelector('.file-main');
      });
      if(focused)inner.querySelector('.message.last .thinking summary')?.focus({preventScroll:true});
    }
    const roots = start ? changed.map((_, i) => inner.children[start + i]) : [inner];
    for (const root of roots) {
      Markdown.nameFiles(root);
      Markdown.highlight(root);
      Markdown.decorate(root);
    }
    WebUI.decorate(inner, changed);
    Sel.restore(inner, saved);
    Workspace.renderMap(); Workspace.renderSession();
    if(keepScroll)container.scrollTop=scroll;
    else this.scrollToBottom(true);
  },

  updateStreamingMessage(m) {
    const el = document.querySelector(`.message[data-id="${m.id}"] .msg-body`);
    if (!el || Sel.holds(el)) return;      // se l'utente sta selezionando qui, aggiorno alla fine
    const c = $('#chatContainer');
    const stick = c.scrollHeight - c.scrollTop - c.clientHeight < 160;
    const thinking=el.querySelector('details.thinking');
    if(thinking){
      const text=thinking.querySelector('div');
      if(text.textContent!==m.thinking) text.textContent=m.thinking;
      if(!m.content && !thinking.nextElementSibling) return this.followThinking(c,stick,thinking);
    }
    const next=document.createElement('template');
    next.innerHTML=this.bodyInner(thinking?{...m,thinking:''}:m);
    // Mantieni in posizione i nodi già completati, inclusi i comandi sotto il puntatore.
    let cursor=thinking?thinking.nextSibling:el.firstChild;
    for(const node of [...next.content.childNodes]){
      if(cursor?.isEqualNode(node)){cursor=cursor.nextSibling;continue;}
      if(node.matches?.('.file-group') && cursor?.matches?.('.file-group')){
        const rows=[...cursor.children];
        const fresh=[...node.children];
        fresh.forEach((row,i)=>{
          const old=rows[i];
          if(!old)cursor.append(row);
          else if(!old.querySelector('.code-toggle') || !row.querySelector('.code-toggle') ||
                  old.dataset.info!==row.dataset.info)old.replaceWith(row);
        });
        rows.slice(fresh.length).forEach(row=>row.remove());
        cursor=cursor.nextSibling;
        continue;
      }
      if(cursor){const after=cursor.nextSibling;cursor.replaceWith(node);cursor=after;}
      else el.append(node);
    }
    while(cursor){const after=cursor.nextSibling;cursor.remove();cursor=after;}
    if(thinking && !m.content) return this.followThinking(c,stick,thinking);
    if (stick) c.scrollTop = c.scrollHeight;
  },

  followThinking(container,stick,details){
    if(stick && details.open && details.offsetHeight<container.clientHeight-45)
      container.scrollTop=container.scrollHeight;
  },

  openCommandPalette() { Commands.open(); },

  scrollToBottom(force) {
    setTimeout(() => { const c = $('#chatContainer'); c.scrollTop = c.scrollHeight; }, force ? 0 : 30);
  }
};

/* ============================================================
   IMPOSTAZIONI E PERSONAS
   ============================================================ */
/* ============================================================
   AZIONI SULLE RISPOSTE
   Ogni voce manda al modello una richiesta già scritta sulla sua ultima risposta.
   L'elenco è tutto qui: per aggiungere o cambiare una voce basta modificare questi dati.
   ============================================================ */
// col: in quale delle due colonne del menu sta il gruppo
